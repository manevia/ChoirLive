import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import * as mediasoup from 'mediasoup';
import {createAccounts} from './accounts.mjs';
import {createApplicationAdmission,APP_ROOM_PREFIX,APPLICATION_ACTIONS} from './applicationAdmission.mjs';
import {createApplicationLedger} from './applicationLedger.mjs';
import {selectPublicationSource,preferredVideoLayers} from './mediaPolicy.mjs';
const accounts=createAccounts();
const port = Number(process.env.PORT || 8090);
const singerCode = process.env.CHOIRCORE_SINGER_CODE;
const conductorCode = process.env.CHOIRCORE_CONDUCTOR_CODE;
const engineerCode = process.env.CHOIRCORE_ENGINEER_CODE;
const adminCode=process.env.CHOIRCORE_ADMIN_CODE||'';
if(adminCode&&(adminCode.length<24||[singerCode,conductorCode,engineerCode].includes(adminCode)))throw Error('Set a distinct CHOIRCORE_ADMIN_CODE of at least 24 characters');
if (!singerCode || singerCode.length < 12 || !conductorCode || conductorCode.length < 12 || !engineerCode || engineerCode.length < 12 || new Set([singerCode,conductorCode,engineerCode]).size!==3) throw new Error('Set three distinct CHOIRCORE_SINGER_CODE, CHOIRCORE_CONDUCTOR_CODE and CHOIRCORE_ENGINEER_CODE secrets (12+ chars)');
const announcedAddress = process.env.ANNOUNCED_IP;
if (!announcedAddress) throw new Error('Set ANNOUNCED_IP to the public IP or reachable DNS name');
const worker = await mediasoup.createWorker({rtcMinPort:40000,rtcMaxPort:40100,logLevel:'warn'});
worker.on('died',()=>process.exit(1));
const rooms = new Map();
const sessions = new Map(accounts.restoreRehearsals());
const pendingRooms = new Map();
// If a client closes before an asynchronous room join completes, allow other
// concurrent admissions to finish before cleaning the orphaned empty router.
const orphanCleanup = setInterval(() => {
 for (const [name,room] of rooms) {
  if (room.peers.size===0 && !pendingRooms.has(name)) {
   room.router.close();
   rooms.delete(name);
  }
 }
}, 60000);
orphanCleanup.unref();
const mediaCodecs = [{kind:'audio',mimeType:'audio/opus',clockRate:48000,channels:2,parameters:{useinbandfec:1}}];
const applicationVideoEnabled=process.env.CHOIRCORE_ENABLE_APPLICATION_VIDEO==='1';
const videoCodecs=[{kind:'video',mimeType:'video/VP8',clockRate:90000},{kind:'video',mimeType:'video/H264',clockRate:90000,parameters:{'packetization-mode':1,'level-asymmetry-allowed':1,'profile-level-id':'42e01f'}}];
let controlWindow=Date.now(),controlRequests=0;
const choirMark = readFileSync(new URL('./choir-mark.svg', import.meta.url));
const server = http.createServer((req,res)=>{
 const pathname = new URL(req.url || '/', 'http://localhost').pathname;
 if ((req.method === 'GET' || req.method === 'HEAD') && ['/favicon.ico', '/favicon.svg', '/choir-mark.svg'].includes(pathname)) {
  res.writeHead(200, {'content-type':'image/svg+xml','cache-control':'public, max-age=3600','content-length':choirMark.length});
  res.end(req.method === 'HEAD' ? undefined : choirMark);return;
 }
 if (req.method === 'GET' && (pathname === '/health' || pathname === '/ready')) {
  res.writeHead(200, {'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify({service:'ChoirCore',status:'ok'}));return;
 }
 if(req.method==='POST'&&pathname==='/v1/control/revoke'){
  const now=Date.now();
  if(now-controlWindow>=10000){controlWindow=now;controlRequests=0;}
  const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
  if(++controlRequests>100){send(429,{error:'Control service busy'});return;}
  // Server-to-server only. No URL parameters, request body, or browser credentials.
  const authorization=req.headers.authorization;
  if(req.url!=='/v1/control/revoke'||req.headers.origin||req.headers['transfer-encoding']||(req.headers['content-length']&&req.headers['content-length']!=='0')||
     typeof authorization!=='string'||!authorization.startsWith('Bearer ')||authorization.length>4103){send(401,{error:'Unauthorized'});return;}
  try{
   const revoked=applicationAdmission.revoke(authorization.slice(7));
   const room=rooms.get(revoked.room);
   if(room?.application)for(const participant of [...room.peers]){
    if(participant.memberId===revoked.subject){closePeer(participant);participant.ws.close(1008,'Application membership revoked');}
   }
   send(200,{ok:true});
  }catch{send(401,{error:'Unauthorized'});}
  return;
 }
 res.writeHead(404, {'content-type':'application/json','cache-control':'no-store'});
 res.end(JSON.stringify({error:'Not found'}));
});
// Limit abusive signaling traffic and idle sockets before allocating media resources.
const MAX_CONNECTIONS = Number(process.env.MAX_CONNECTIONS || 100);
const MAX_MESSAGES_PER_10S = Number(process.env.MAX_MESSAGES_PER_10S || 80);
const MAX_PEERS_PER_ROOM = Number(process.env.MAX_PEERS_PER_ROOM || 32);
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 20);
if (![port,MAX_CONNECTIONS,MAX_MESSAGES_PER_10S,MAX_PEERS_PER_ROOM,MAX_ROOMS].every(Number.isSafeInteger) ||
    port < 1 || port > 65535 || MAX_CONNECTIONS < 1 || MAX_MESSAGES_PER_10S < 1 ||
    MAX_PEERS_PER_ROOM < 1 || MAX_ROOMS < 1) throw new Error('Invalid ChoirCore server capacity configuration');
const allowedOrigins = new Set((process.env.CHOIRCORE_ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean));
if (process.env.NODE_ENV === 'production' && allowedOrigins.size === 0) {
 throw new Error('CHOIRCORE_ALLOWED_ORIGINS must be configured in production');
}
const applicationAdmission=createApplicationAdmission(process.env.CHOIRCORE_APPLICATIONS_JSON,allowedOrigins,{allowTestLoopback:process.env.NODE_ENV==='test',ledger:createApplicationLedger()});
// Rate limits are based on the actual TCP peer, not an untrusted forwarded header.
const MAX_AUTH_FAILURES = Number(process.env.MAX_AUTH_FAILURES || 10);
const AUTH_WINDOW_MS = 60000;
if (!Number.isSafeInteger(MAX_AUTH_FAILURES) || MAX_AUTH_FAILURES < 1) throw new Error('Invalid MAX_AUTH_FAILURES');
const authFailures = new Map();
const signupAttempts=new Map();
const authSweep = setInterval(() => {
 const now = Date.now();
 for (const [address,record] of authFailures) if (now - record.start >= AUTH_WINDOW_MS) authFailures.delete(address);
 for(const [address,record] of signupAttempts)if(now-record.start>=AUTH_WINDOW_MS)signupAttempts.delete(address);
},AUTH_WINDOW_MS);
authSweep.unref();
function failedAuth(ip) {
 const now=Date.now();
 let record=authFailures.get(ip);
 if (!record || now - record.start >= AUTH_WINDOW_MS) record={start:now,count:0};
 record.count++;
 authFailures.set(ip,record);
 return record.count >= MAX_AUTH_FAILURES;
}
function authBlocked(ip) {
 const record=authFailures.get(ip);
 if (!record) return false;
 if (Date.now()-record.start >= AUTH_WINDOW_MS) { authFailures.delete(ip); return false; }
 return record.count >= MAX_AUTH_FAILURES;
}
const wss = new WebSocketServer({
 server, maxPayload:16384,
 verifyClient: ({origin}, cb) => {
  // Browser Origin restrictions supplement authentication, not replace it.
  if (!allowedOrigins.size || (origin && allowedOrigins.has(origin))) cb(true);
  else cb(false, 403, 'Origin not allowed');
 }
});
const heartbeat = setInterval(() => {
 for (const ws of wss.clients) {
  if (ws.isAlive === false) { ws.terminate(); continue; }
  ws.isAlive = false; ws.ping();
 }
}, 30000);
heartbeat.unref();
function reply(ws,id,data,error){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id,...(error?{error:String(error)}:{data})}));}
function notify(ws,event,data){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({event,data}));}
function safeId(s){return typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s)}
// Room IDs and human-readable display names have distinct validation rules.
function displayName(value) {
 if(typeof value !== 'string') return null;
 const name=value.normalize('NFC').trim();
 return name.length<=64 && /[\p{L}\p{N}]/u.test(name) && /^[\p{L}\p{M}\p{N} .,'’_\-]+$/u.test(name) ? name : null;
}
const SESSION_PREFIX='CL-SESSION-';
const sessionRoles=['singer','conductor','engineer'];
const token=()=>crypto.randomBytes(32).toString('base64url');
const digest=value=>crypto.createHash('sha256').update(value).digest();
function matches(value,expected){
 return typeof value==='string' && value.length<=256 && crypto.timingSafeEqual(digest(value),expected);
}
function endSession(room,status='ended') {
 const session=sessions.get(room);
 if(!session)return;
 accounts.closeRehearsal(room,status,status==='expired'?session.expiresAt:Date.now());
 sessions.delete(room);
 const active=rooms.get(room);
 if(active)for(const participant of [...active.peers]){
  closePeer(participant);
  participant.ws.close(1000,'Rehearsal ended');
 }
}
const sessionSweep=setInterval(()=>{
 for(const [room,session] of sessions)if(session.expiresAt<=Date.now()){
  try{endSession(room,'expired');}catch{console.error('Could not persist rehearsal expiry; will retry');}
 }
},1000);
sessionSweep.unref();
const historySweep=setInterval(()=>{try{accounts.expireRehearsals();}catch{console.error('Could not perform rehearsal history maintenance');}},3600000);
historySweep.unref();
async function getRoom(name,applicationMedia='voice') {
 const existing = rooms.get(name);
 if (existing) return existing;
 if (pendingRooms.has(name)) return pendingRooms.get(name);
 if (rooms.size + pendingRooms.size >= MAX_ROOMS) throw Error('Room limit reached');
 const application=name.startsWith(APP_ROOM_PREFIX), videoEnabled=application&&applicationVideoEnabled&&applicationMedia==='video';
 const opening = worker.createRouter({mediaCodecs:videoEnabled?[...mediaCodecs,...videoCodecs]:mediaCodecs}).then(router => {
  const room = {router, peers:new Set(),application,videoEnabled,applicationMedia};
  rooms.set(name, room);
  return room;
 }).finally(() => pendingRooms.delete(name));
 pendingRooms.set(name, opening);
 return opening;
}
const reactions=new Set(['👍','👏','❤️','🎵','🙋','✅','⏳','🔇']);
function roomRoster(room){
 return [...room.peers].map(p=>({id:p.memberId,name:p.name,role:p.role,section:p.section}));
}
function sendRoster(room){
 const participants=roomRoster(room);
 for(const p of room.peers)notify(p.ws,'participantList',{participants});
}
function sendRecordingState(room,reason=''){
 for(const p of room.peers)notify(p.ws,'recordingState',{active:!!room.recorder,by:room.recorder?.name||'',own:room.recorder===p,reason,revision:room.revision||0});
}
function producerDescriptor(peer,prod){return {producerId:prod.id,name:peer.name,section:peer.section,participantId:peer.memberId,kind:prod.kind,source:prod.appData.source};}
function removePublication(peer,producerId,close=true){
 const prod=peer.producers.get(producerId);
 if(!prod)return;
 peer.producers.delete(producerId);
 if(close&&!prod.closed)prod.close();
 if(peer.room)for(const participant of peer.room.peers)if(participant!==peer)notify(participant.ws,'producerClosed',{producerId});
}
function closePeer(peer){
 if(!peer.room)return;
 const r=peer.room;
 for(const id of [...peer.producers.keys()])removePublication(peer,id);
 for(const t of peer.transports.values())t.close();
 peer.transports.clear();peer.producers.clear();peer.consumers.clear();peer.publishing.clear();peer.consuming.clear();
 r.peers.delete(peer);
 sendRoster(r);
 r.revision=(r.revision||0)+1;
 if(r.recorder)r.recorder=null;
 sendRecordingState(r,'Participants changed; confirm consent again before recording');
 if(r.peers.size===0){r.router.close();if(rooms.get(peer.roomName)===r)rooms.delete(peer.roomName);}
 peer.room=null;peer.roomName=null;
}
wss.on('connection',(ws,req)=>{
 const origin=req.headers.origin;
 const applicationOrigin=applicationAdmission.hasOrigin(origin);
 if (wss.clients.size > MAX_CONNECTIONS) { ws.close(1013, 'Server busy'); return; }
 ws.isAlive = true;
 ws.on('pong', () => { ws.isAlive = true; });
 let windowStart = Date.now(), messageCount = 0;
 let joining = false;
 let socketClosed = false;
 const remoteAddress = ws._socket?.remoteAddress || 'unknown';
 const peer={ws,memberId:crypto.randomUUID(),room:null,roomName:null,transports:new Map(),producers:new Map(),consumers:new Map(),publishing:new Set(),consuming:new Set()};
 ws.on('message',async raw=>{
  const now = Date.now();
  if (now - windowStart >= 10000) { windowStart = now; messageCount = 0; }
  if (++messageCount > MAX_MESSAGES_PER_10S) { ws.close(1008, 'Rate limit exceeded'); return; }
  let msg;try{msg=JSON.parse(raw.toString());}catch{return;}const {id,action,data={}}=msg;try{
  if(applicationOrigin && action!=='join' && (!peer.room || !APPLICATION_ACTIONS.has(action)))throw Error('Action unavailable in application rooms');
  if(action==='registerAccount'||action==='loginAccount'){
   if(authBlocked(remoteAddress))throw Error('Too many authorization attempts. Try again later');
   if(peer.room||joining)throw Error('Leave the rehearsal before managing accounts');
   if(action==='registerAccount'){
    // Bound signup attempts as well as failed logins.
    const now=Date.now();let signup=signupAttempts.get(remoteAddress);
    if(!signup||now-signup.start>=AUTH_WINDOW_MS)signup={start:now,count:0};
    signupAttempts.set(remoteAddress,signup);
    if(++signup.count>10)throw Error('Registration temporarily limited; try again later');
    reply(ws,id,await accounts.register(data));return;
   }
   const signedIn=await accounts.login(data);
   if(!signedIn){failedAuth(remoteAddress);throw Error('Email or password incorrect');}
   reply(ws,id,signedIn);return;
  }
  if(action==='logoutAccount'){accounts.logout(data.authToken);reply(ws,id,{ok:true});return;}
  if(action==='createActivationLink'){
   if(authBlocked(remoteAddress))throw Error('Too many authorization attempts. Try again later');
   if(!adminCode)throw Error('Workspace activation is not configured');
   if(!matches(data.adminCode,digest(adminCode))){failedAuth(remoteAddress);throw Error('Administrator authorization failed');}
   // Privileged operator must have independently verified the organization.
   const issued=accounts.createActivationLink(data.workspaceId);
   reply(ws,id,issued);return;
  }
  if(action==='redeemActivationLink'){
   if(authBlocked(remoteAddress))throw Error('Too many authorization attempts. Try again later');
   try{
    const activated=accounts.activateWithLink(data.authToken,data.token);
    reply(ws,id,activated);return;
   }catch(error){failedAuth(remoteAddress);throw error;}
  }
  if(action==='approveWorkspace'){
   if(authBlocked(remoteAddress))throw Error('Too many authorization attempts. Try again later');
   if(!adminCode)throw Error('Workspace activation is not configured');
   if(!matches(data.adminCode,digest(adminCode))){failedAuth(remoteAddress);throw Error('Administrator authorization failed');}
   if(!accounts.approve(data.workspaceId))throw Error('Workspace not found');
   reply(ws,id,{ok:true});return;
  }
  if(action==='workspace'||action==='listSessions'||action==='rehearsalHistory'){
   const account=accounts.authenticate(data.authToken);
   if(!account)throw Error('Sign in to your workspace');
   if(action==='workspace'){
    reply(ws,id,{email:account.email,workspaceId:account.workspaceId,workspaceName:account.workspaceName,active:account.active});return;
   }
   if(action==='rehearsalHistory'){reply(ws,id,accounts.rehearsalHistory(account.workspaceId));return;}
   reply(ws,id,[...sessions.entries()].filter(([,s])=>s.workspaceId===account.workspaceId&&s.expiresAt>Date.now()).map(([room,s])=>({room,title:s.title,startsAt:s.startsAt,expiresAt:s.expiresAt,status:s.startsAt>Date.now()?'scheduled':'active'})));return;
  }
  if(action==='createSession'){
   if(peer.room || joining)throw Error('Leave the rehearsal before creating another session');
   const account=accounts.authenticate(data.authToken);
   if(data.authToken!==undefined){
    if(!account)throw Error('Sign in to your workspace');
    if(!account.active)throw Error('Workspace requires administrator activation');
    if([...sessions.values()].filter(s=>s.workspaceId===account.workspaceId&&s.expiresAt>Date.now()).length>=3)throw Error('Workspace active rehearsal limit reached');
   }else if(authBlocked(remoteAddress)||!matches(data.hostCode,digest(conductorCode))){
    failedAuth(remoteAddress);throw Error('Host authorization failed');
   }
   const title=displayName(data.title);
   const minutes=data.minutes;
   if(!title||!Number.isInteger(minutes)||minutes<15||minutes>480)throw Error('Enter a session title and duration of 15–480 minutes');
   const createdAt=Date.now();
   const startsAt=data.startsAt===undefined||data.startsAt===null?createdAt:data.startsAt;
   if(!Number.isSafeInteger(startsAt)||startsAt<createdAt-60000||startsAt>createdAt+30*86400000)throw Error('Schedule rehearsals up to 30 days in advance');
   if(sessions.size>=MAX_ROOMS)throw Error('Session limit reached');
   const room=SESSION_PREFIX+crypto.randomBytes(12).toString('hex');
   const invitations=Object.fromEntries(sessionRoles.map(role=>[role,token()]));
   const managerToken=token();
   const expiresAt=startsAt+minutes*60000;
   const session={title,createdAt,startsAt,expiresAt,workspaceId:account?.workspaceId||null,manager:digest(managerToken),roles:Object.fromEntries(sessionRoles.map(role=>[role,digest(invitations[role])]))};
   accounts.saveRehearsal(room,session);sessions.set(room,session);
   reply(ws,id,{room,title,startsAt,expiresAt,invitations,...(account?{}:{managerToken})});return;
  }
  if(action==='endSession'||action==='rotateInvitations'){
   const session=sessions.get(data.room);
   const account=accounts.authenticate(data.authToken);
   if(!session||session.expiresAt<=Date.now())throw Error('Rehearsal expired or ended');
   const authorized=session.workspaceId?account?.workspaceId===session.workspaceId:matches(data.managerToken,session.manager);
   if(!authorized)throw Error('Session management authorization failed');
   if(action==='rotateInvitations'){
    if(!account||!session.workspaceId)throw Error('Workspace ownership required');
    const invitations=Object.fromEntries(sessionRoles.map(role=>[role,token()]));
    const roles=Object.fromEntries(sessionRoles.map(role=>[role,digest(invitations[role])]));
    accounts.rotateRehearsal(data.room,roles);session.roles=roles;
    reply(ws,id,{room:data.room,title:session.title,startsAt:session.startsAt,expiresAt:session.expiresAt,invitations});return;
   }
   endSession(data.room,session.startsAt>Date.now()?'cancelled':'ended');reply(ws,id,{ok:true});return;
  }
  if(action==='join'){
   if(peer.room || joining)throw Error('Already joining or joined');
   joining = true;
   try {
   if(authBlocked(remoteAddress)) throw Error('Too many failed access-code attempts. Try again later');
   if(!safeId(data.room))throw Error('Invalid room ID: use 1–64 letters, numbers, hyphens or underscores');
   let application=null, name, role, isSession=false, session=null;
   if(applicationOrigin){
    try { application=applicationAdmission.admit({origin,room:data.room,token:data.token}); }
    catch { failedAuth(remoteAddress); throw Error('Unauthorized application admission'); }
    name=displayName(application.name);
    role=application.role;
   }else{
    // Application room names are reserved even when integration is disabled.
    if(data.room.startsWith(APP_ROOM_PREFIX)||data.token!==undefined)throw Error('Unauthorized application admission');
    name=displayName(data.name);
    role=['singer','conductor','engineer'].includes(data.role)?data.role:'singer';
    isSession=data.room.startsWith(SESSION_PREFIX);
    session=isSession?sessions.get(data.room):null;
    if(isSession&&(!session||session.expiresAt<=Date.now()))throw Error('This rehearsal invitation has expired or ended');
    const expected=isSession?session.roles[role]:digest(role==='conductor'?conductorCode:role==='engineer'?engineerCode:singerCode);
    if(!matches(data.secret,expected)){failedAuth(remoteAddress);throw Error('Unauthorized');}
    if(isSession&&session.startsAt>Date.now())throw Error('This rehearsal has not started yet. Return at the scheduled time.');
   }
   if(!name)throw Error('Invalid display name: use 1–64 letters, numbers, spaces or common name punctuation');
   if(application?.media==='video'&&!applicationVideoEnabled)throw Error('Application video unavailable');
   const selectedRoom = await getRoom(data.room,application?.media);
   if(application&&selectedRoom.applicationMedia!==application.media)throw Error('Application room media mismatch');
   if (socketClosed || ws.readyState !== WebSocket.OPEN) throw Error('Connection closed');
   if(isSession&&(sessions.get(data.room)!==session||session.expiresAt<=Date.now()))throw Error('This rehearsal invitation has expired or ended');
   if(application&&applicationAdmission.isRevoked(application.issuer,data.room,application.subject))throw Error('Unauthorized application admission');
   if (selectedRoom.peers.size >= MAX_PEERS_PER_ROOM) throw Error('Room at capacity');
   if(application && [...selectedRoom.peers].some(p=>p.memberId===application.subject))throw Error('Participant already connected');
   if(application)peer.memberId=application.subject;
   peer.roomName=data.room;peer.name=name;peer.role=role;peer.section=!application&&['Soprano','Alto','Tenor','Bass','Other'].includes(data.section)?data.section:'Other';peer.room=selectedRoom;peer.room.peers.add(peer);
   selectedRoom.revision=(selectedRoom.revision||0)+1;
   sendRoster(selectedRoom);
   if(selectedRoom.recorder)selectedRoom.recorder=null;
   sendRecordingState(selectedRoom,'Participants changed; confirm consent again before recording');
   reply(ws,id,{role,mediaMode:peer.room.application?(peer.room.videoEnabled?'application-video':'application-audio'):'choir-audio',routerRtpCapabilities:peer.room.router.rtpCapabilities,existingProducers:[...peer.room.peers].filter(p=>p!==peer).flatMap(p=>[...p.producers.values()].map(x=>producerDescriptor(p,x))) });return;
   } finally { joining = false; }
  }
  if(!peer.room)throw Error('Join first');
  // Time sync is scoped to authenticated rehearsal members. A midpoint-based
  // client estimate is useful for visual guidance, NOT sample-accurate audio.
  if(action==='timeSync'){
   reply(ws,id,{serverTime:Date.now()});return;
  }
  if(action==='countIn'){
   if(peer.role!=='conductor')throw Error('Conductor only');
   const beats=data.beats===4?4:null;
   const bpm=data.bpm;
   if(!beats||!Number.isInteger(bpm)||bpm<40||bpm>220)throw Error('Choose four beats and a tempo between 40–220 BPM');
   if(Date.now()-(peer.lastCountIn||0)<3000)throw Error('Wait before sending another count-in');
   peer.lastCountIn=Date.now();
   // Give mobile listeners time to receive the event and schedule locally.
   const startsAt=Date.now()+4000;
   const signal={kind:'countIn',beats,bpm,startsAt,from:peer.name};
   for(const member of peer.room.peers)notify(member.ws,'countIn',signal);
   reply(ws,id,{startsAt,beats,bpm});return;
  }
  if(action==='reportNetworkQuality'){
   if(now-(peer.lastQualityReport||0)<2000)throw Error('Quality updates are limited to one every two seconds');
   const allowedLevel=['good','fair','poor','unknown'];
   const level=allowedLevel.includes(data.level)?data.level:'unknown';
   const numeric=(value,limit)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=limit?Math.round(value*10)/10:null;
   const update={level,roundTripMs:numeric(data.roundTripMs,10000),jitterMs:numeric(data.jitterMs,10000),lossPercent:numeric(data.lossPercent,100),bufferDelayMs:numeric(data.bufferDelayMs,10000)};
   peer.quality={...peer.quality,...Object.fromEntries(Object.entries(update).filter(([_,value])=>value!==null)),updatedAt:Date.now()};
   peer.lastQualityReport=now;
   reply(ws,id,{ok:true});return;
  }
  if(action==='reportClockQuality'){
   if(now-(peer.lastClockReport||0)<15000)throw Error('Clock updates are limited to once every fifteen seconds');
   const valid=typeof data.probeRttMs==='number'&&Number.isFinite(data.probeRttMs)&&data.probeRttMs>=0&&data.probeRttMs<=10000;
   if(!valid)throw Error('Invalid clock probe');
   peer.clockQuality={probeRttMs:Math.round(data.probeRttMs),updatedAt:Date.now()};
   peer.lastClockReport=now;
   reply(ws,id,{ok:true});return;
  }
  if(action==='networkDashboard'){
   if(peer.role!=='conductor')throw Error('Conductor only');
   if(now-(peer.lastDashboardRequest||0)<2000)throw Error('Dashboard polling is limited to once every two seconds');
   peer.lastDashboardRequest=now;
   reply(ws,id,{observedAt:Date.now(),participants:[...peer.room.peers].map(member=>({
    id:member.memberId,name:member.name,role:member.role,section:member.section,
    quality:member.quality||null,clockQuality:member.clockQuality||null
   }))});return;
  }
  if(action==='participants'){reply(ws,id,{participants:roomRoster(peer.room)});return;}
  if(action==='createTransport'){
   if(peer.transports.size >= 4)throw Error('Transport limit reached');
   const t=await peer.room.router.createWebRtcTransport({listenInfos:[{protocol:'udp',ip:'0.0.0.0',announcedAddress},{protocol:'tcp',ip:'0.0.0.0',announcedAddress}],enableUdp:true,enableTcp:true,preferUdp:true,initialAvailableOutgoingBitrate:300000});
   peer.transports.set(t.id,t);reply(ws,id,{id:t.id,iceParameters:t.iceParameters,iceCandidates:t.iceCandidates,dtlsParameters:t.dtlsParameters});return;
  }
  if(action==='connectTransport'){
   const t=peer.transports.get(data.transportId);if(!t)throw Error('Unknown transport');await t.connect({dtlsParameters:data.dtlsParameters});reply(ws,id,{ok:true});return;
  }
  if(action==='produce'){
   const room=peer.room;
   const source=selectPublicationSource({application:room.application,videoEnabled:room.videoEnabled,role:peer.role,kind:data.kind,source:data.source,occupied:[...peer.publishing,...[...peer.producers.values()].map(p=>p.appData.source)]});
   const t=peer.transports.get(data.transportId);if(!t)throw Error('Unknown transport');
   peer.publishing.add(source);
   try{
    const prod=await t.produce({kind:data.kind,rtpParameters:data.rtpParameters,appData:{section:peer.section,source}});
    if(peer.room!==room||socketClosed||prod.closed){if(!prod.closed)prod.close();throw Error('Publication ended');}
    peer.producers.set(prod.id,prod);
    prod.on('transportclose',()=>removePublication(peer,prod.id,false));
    reply(ws,id,{id:prod.id});
    for(const p of room.peers)if(p!==peer)notify(p.ws,'newProducer',producerDescriptor(peer,prod));
   }finally{peer.publishing.delete(source);}
   return;
  }
  if(action==='closeProducer'){
   if(!peer.room.application)throw Error('Action unavailable in rehearsal rooms');
   if(!peer.producers.has(data.producerId))throw Error('Unknown publication');
   removePublication(peer,data.producerId);reply(ws,id,{ok:true});return;
  }
  if(action==='consume'){
   const room=peer.room, limit=MAX_PEERS_PER_ROOM*(room.videoEnabled?3:1);
   if(peer.consumers.size+peer.consuming.size>=limit)throw Error('Consumer limit reached');
   if(peer.consuming.has(data.producerId)||[...peer.consumers.values()].some(c=>c.producerId===data.producerId))throw Error('Already consuming publication');
   const t=peer.transports.get(data.transportId);if(!t)throw Error('Unknown transport');
   if(![...room.peers].some(p=>p!==peer&&p.producers.has(data.producerId))||!room.router.canConsume({producerId:data.producerId,rtpCapabilities:data.rtpCapabilities}))throw Error('Cannot consume');
   peer.consuming.add(data.producerId);
   try{
    const c=await t.consume({producerId:data.producerId,rtpCapabilities:data.rtpCapabilities,paused:true});
    if(peer.room!==room||socketClosed||c.closed){if(!c.closed)c.close();throw Error('Subscription ended');}
    peer.consumers.set(c.id,c);
    const remove=()=>peer.consumers.delete(c.id);
    c.on('transportclose',remove);c.on('producerclose',remove);
    reply(ws,id,{id:c.id,producerId:c.producerId,kind:c.kind,rtpParameters:c.rtpParameters});
   }finally{peer.consuming.delete(data.producerId);}
   return;
  }
  if(action==='setVideoQuality'){
   if(!peer.room.videoEnabled)throw Error('Video unavailable');
   const c=peer.consumers.get(data.consumerId);if(!c||c.kind!=='video')throw Error('Unknown video subscription');
   const layers=preferredVideoLayers(data.spatialLayer,data.temporalLayer);
   if(!['simulcast','svc'].includes(c.type)){reply(ws,id,{applied:false});return;}
   await c.setPreferredLayers(layers);reply(ws,id,{applied:true});return;
  }
  if(action==='resumeConsumer'){const c=peer.consumers.get(data.consumerId);if(!c)throw Error('Unknown consumer');await c.resume();reply(ws,id,{ok:true});return;}
  if(action==='reaction'){
   if(!reactions.has(data.emoji))throw Error('Choose a supported reaction');
   if(Date.now()-(peer.lastReaction||0)<800)throw Error('Please wait before sending another reaction');
   peer.lastReaction=Date.now();
   for(const p of peer.room.peers)notify(p.ws,'reaction',{emoji:data.emoji,from:peer.name,role:peer.role});
   reply(ws,id,{ok:true});return;
  }
  if(action==='startRecording'||action==='stopRecording'){
   if(!['conductor','engineer'].includes(peer.role))throw Error('Only the conductor or sound engineer may record');
   const room=peer.room;
   if(action==='startRecording'){
    if(data.consentConfirmed!==true||data.revision!==(room.revision||0))throw Error('Confirm consent for the current participants before recording');
    if(room.recorder&&room.recorder!==peer)throw Error('Another authorized participant is recording');
    room.recorder=peer;sendRecordingState(room);reply(ws,id,{ok:true});return;
   }
   if(room.recorder===peer){room.recorder=null;sendRecordingState(room,'Recording stopped');}
   reply(ws,id,{ok:true});return;
  }
  if(action==='cue'){if(peer.role!=='conductor')throw Error('Conductor only');const message=String(data.message||'').slice(0,120);for(const p of peer.room.peers)notify(p.ws,'cue',{message,from:peer.name});reply(ws,id,{ok:true});return;}
  if(action==='leave'){closePeer(peer);reply(ws,id,{ok:true});return;}
  throw Error('Unknown action');
 }catch(e){reply(ws,id,null,e.message);}});
 ws.on('close',()=>{socketClosed=true;closePeer(peer);});
 ws.on('error',()=>{socketClosed=true;closePeer(peer);});
});
server.listen(port,'0.0.0.0',()=>console.log(`ChoirCore signaling listening on ${port}`));
