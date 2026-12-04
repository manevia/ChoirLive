import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import { chromium } from 'playwright';

const codeSinger='integration-singer-secret-123';
const codeEngineer='integration-engineer-secret-789';
const serverPort=18100;
const sitePort=5178;
const server=spawn(process.execPath,['../../choircore/server/index.mjs'],{
 cwd:process.cwd(),
 env:{...process.env,PORT:String(serverPort),ANNOUNCED_IP:'127.0.0.1',
 CHOIRCORE_SINGER_CODE:codeSinger,
 CHOIRCORE_CONDUCTOR_CODE:'integration-conductor-secret-456',
 CHOIRCORE_ENGINEER_CODE:codeEngineer,
 CHOIRCORE_ADMIN_CODE:'disposable-platform-admin-code-for-ci-tests',
 CHOIRCORE_ALLOWED_ORIGINS:`http://127.0.0.1:${sitePort}`},
 stdio:['ignore','pipe','pipe']
});
const vite=spawn('node',['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(sitePort),'--strictPort'],{
 cwd:process.cwd(),env:{...process.env,VITE_CHOIRCORE_URL:`ws://127.0.0.1:${serverPort}`},stdio:['ignore','pipe','pipe']
});
let logs='';
for(const [label,child] of [['server',server],['vite',vite]]) {
 child.stdout.on('data',d=>{logs+=`[${label}] ${d}`;});
 child.stderr.on('data',d=>{logs+=`[${label} ERR] ${d}`;});
}
let browser;
const stop=()=>{vite.kill('SIGTERM');server.kill('SIGTERM');};
const watchdog=setTimeout(()=>{console.error('Browser media check exceeded 90 seconds',logs);stop();process.exit(1)},90000);
try{
 let ready=false;
 for(let i=0;i<100;i++){
  if(server.exitCode!==null||vite.exitCode!==null)throw Error('A test process stopped early: '+logs);
  try{
   const [h,page]=await Promise.all([
    fetch(`http://127.0.0.1:${serverPort}/health`),
    fetch(`http://127.0.0.1:${sitePort}/media-test.html`)
   ]);
   if(h.ok&&page.ok){ready=true;break;}
  }catch{}
  await sleep(200);
 }
 if(!ready)throw Error('Servers not ready: '+logs);
 browser=await chromium.launch({headless:true,args:[
  '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
  '--autoplay-policy=no-user-gesture-required','--no-sandbox'
 ]});
 const singer=await browser.newPage();
 const receiver=await browser.newPage();
 const engineer=await browser.newPage();
 const pages=[singer,receiver,engineer];
 for(const p of pages){
  p.on('pageerror',error=>console.error('[browser]',error.message));
  await p.goto(`http://127.0.0.1:${sitePort}/media-test.html`);
  await p.waitForFunction(()=>window.choirMediaTest?.ready,{timeout:20000});
 }
 const wsUrl=`ws://127.0.0.1:${serverPort}`;
 // Join three browsers before publishing, to test newProducer subscription
 // from both singers and ensure the receive-only desk hears both tracks.
 await Promise.all([
  singer.evaluate(args=>window.choirMediaTest.join(args),{url:wsUrl,room:'BROWSER',name:'Mogana S. Flomo, Jr.',secret:codeSinger,publish:false}),
  receiver.evaluate(args=>window.choirMediaTest.join(args),{url:wsUrl,room:'BROWSER',name:'Amélie O’Connor',secret:codeSinger,publish:false}),
  engineer.evaluate(args=>window.choirMediaTest.join(args),{url:wsUrl,room:'BROWSER',name:'Sound Engineer',secret:codeEngineer,role:'engineer',publish:false})
 ]);
 await Promise.all([
  singer.evaluate(()=>window.choirMediaTest.publishMic()),
  receiver.evaluate(()=>window.choirMediaTest.publishMic())
 ]);
 await Promise.all([
  singer.waitForFunction(()=>window.choirMediaTest.receivedTrackCount>=1,{timeout:20000}),
  receiver.waitForFunction(()=>window.choirMediaTest.receivedTrackCount>=1,{timeout:20000}),
  engineer.waitForFunction(()=>window.choirMediaTest.receivedTrackCount>=2,{timeout:20000})
 ]);
 const deadline=Date.now()+22000;
 let one, two, desk;
 while(Date.now()<deadline){
  [one,two,desk]=await Promise.all(pages.map(page=>page.evaluate(()=>window.choirMediaTest.stats())));
  if(one.packetsReceived>=30&&two.packetsReceived>=30&&desk.packetsReceived>=60)break;
  await sleep(500);
 }
 if(!one||!two||!desk||one.packetsReceived<30||two.packetsReceived<30||desk.packetsReceived<60)
  throw Error('Bidirectional RTP under threshold: '+JSON.stringify({one,two,desk}));
 // UI route checks use only disposable, syntactically valid fixture invitations.
 const ui=await browser.newPage();
 const base='http://127.0.0.1:'+sitePort;
 for(const [role,heading] of [['singer','Singer rehearsal room'],['conductor','Conductor rehearsal room'],['engineer','Native ChoirCore Sound Desk']]){
  const fragment=new URLSearchParams({room:'CL-SESSION-'+'a'.repeat(24),role,invite:'b'.repeat(43)});
  await ui.goto(base+'/?view='+role+'#'+fragment);
  await ui.getByRole('heading',{name:heading,exact:true}).waitFor({timeout:15000});
  if(await ui.getByRole('heading',{name:'Create or sign into your choir workspace'}).count())throw Error('Workspace leaked onto '+role+' page');
  if(await ui.getByRole('heading',{name:'Microphone level check'}).count())throw Error('Unexpected audio check panel');
  if(await ui.getByRole('button',{name:'Start recording',exact:true}).count())throw Error('Recording control visible before role was authenticated');
 }
 // Phase 2: signed-in rehearsal members can probe the server clock;
 // a singer cannot command a timed count-in, while the conductor can.
 const timing=await ui.evaluate(async({url})=>{
  const open=()=>new Promise((resolve,reject)=>{
   const ws=new WebSocket(url);
   ws.onopen=()=>resolve(ws);
   ws.onerror=()=>reject(Error('Timing test socket failed'));
  });
  const request=(ws,id,action,data={})=>new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Timing request timeout: '+action)),10000);
   const listener=e=>{
    const result=JSON.parse(e.data);
    if(result.id!==id)return;
    ws.removeEventListener('message',listener);
    clearTimeout(timer);
    result.error?reject(Error(result.error)):resolve(result.data);
   };
   ws.addEventListener('message',listener);
   ws.send(JSON.stringify({id,action,data}));
  });
  const singer=await open(),conductor=await open();
  try{
   const base={room:'PHASE2',name:'Timing Tester',section:'Alto'};
   await request(singer,1,'join',{...base,role:'singer',secret:'integration-singer-secret-123'});
   await request(conductor,2,'join',{...base,name:'Test Conductor',role:'conductor',secret:'integration-conductor-secret-456'});
   const start=Date.now();
   const clock=await request(singer,3,'timeSync');
   const end=Date.now();
   if(!Number.isFinite(clock?.serverTime)||Math.abs(clock.serverTime-(start+end)/2)>1500)throw Error('Clock sync response invalid');
   let rejected=false;
   try{await request(singer,4,'countIn',{beats:4,bpm:80});}catch(e){rejected=/Conductor only/.test(String(e));}
   if(!rejected)throw Error('Singer could send conductor count-in');
   const delivered=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Timed count-in was not broadcast')),6000);
    const listener=e=>{
     const m=JSON.parse(e.data);
     if(m.event!=='countIn')return;
     singer.removeEventListener('message',listener);clearTimeout(timer);resolve(m.data);
    };
    singer.addEventListener('message',listener);
   });
   const response=await request(conductor,5,'countIn',{beats:4,bpm:88});
   const cue=await delivered;
   if(cue.kind!=='countIn'||cue.beats!==4||cue.bpm!==88||cue.startsAt!==response.startsAt||cue.startsAt<Date.now()+2000)throw Error('Count-in schedule invalid');
   // Network reporting is scoped to the authenticated room, and only the
   // conductor is authorized to read the complete roster's diagnostics.
   let blocked=false;
   try{await request(singer,6,'networkDashboard');}catch(e){blocked=/Conductor only/.test(String(e));}
   if(!blocked)throw Error('Singer accessed the conductor network dashboard');
   await request(singer,7,'reportNetworkQuality',{level:'fair',roundTripMs:125,jitterMs:14,lossPercent:2.3,bufferDelayMs:28.5});
   await request(singer,8,'reportClockQuality',{probeRttMs:130});
   const dashboard=await request(conductor,9,'networkDashboard');
   const metric=dashboard.participants.find(p=>p.name==='Timing Tester');
   if(!metric||metric.quality?.level!=='fair'||metric.quality?.roundTripMs!==125||metric.quality?.bufferDelayMs!==28.5||metric.clockQuality?.probeRttMs!==130)throw Error('Expected scoped singer diagnostics were not present in the conductor dashboard');
   if(dashboard.participants.length!==2)throw Error('Conductor dashboard leaked participants from other rooms');
   return {rttMs:end-start,beats:cue.beats,bpm:cue.bpm,diagnostics:true};
  }finally{singer.close();conductor.close();}
 },{url:wsUrl});
 console.log('PHASE 2 TIMING PASS: conductor-only timed count-in broadcast and clock probe',timing);
 // Verify that a registered choir owner can activate with an administrator-issued
 // single-use link after signing in, without ever entering a platform secret.
 const registrationPage=await browser.newPage();
 await registrationPage.goto(base+'/?view=workspace');
 await registrationPage.getByRole('button',{name:'Create an account'}).click();
 await registrationPage.getByLabel('Email').fill('activation-owner@example.test');
 await registrationPage.getByLabel('Password').fill('disposable-activation-owner-password');
 await registrationPage.getByLabel('Choir or organization name').fill('Activation Test Choir');
 await registrationPage.getByRole('button',{name:'Register workspace'}).click();
 const idText=await registrationPage.getByText(/^Workspace ID:/).textContent({timeout:15000});
 const workspaceId=idText?.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/)?.[0];
 if(!workspaceId)throw Error('Workspace ID not shown after registration: '+idText);
 const activation=await registrationPage.evaluate(async({url,id})=>new Promise((resolve,reject)=>{
  const ws=new WebSocket(url);
  const timer=setTimeout(()=>{ws.close();reject(Error('Approval link timed out'));},8000);
  ws.onopen=()=>ws.send(JSON.stringify({id:1,action:'createActivationLink',data:{workspaceId:id,adminCode:'disposable-platform-admin-code-for-ci-tests'}}));
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id!==1)return;clearTimeout(timer);ws.close();m.error?reject(Error(m.error)):resolve(m.data);};
  ws.onerror=()=>{clearTimeout(timer);reject(Error('Approval link request failed'));};
 }),{url:wsUrl,id:workspaceId});
 if(!activation?.token)throw Error('No one-use activation link returned');
 const activationHash=new URLSearchParams({activate:activation.token,workspace:workspaceId}).toString();
 await registrationPage.close();
 // Use a fresh page instead of reloading a fragment-only SPA navigation.
 // The application must remove the private fragment before authentication.
 const ownerPage=await browser.newPage();
 await ownerPage.goto(base+'/?view=workspace#'+activationHash);
 await ownerPage.getByLabel('Email').waitFor({timeout:10000});
 await ownerPage.waitForFunction(()=>window.location.hash==='',null,{timeout:8000});
 await ownerPage.getByLabel('Email').fill('activation-owner@example.test');
 await ownerPage.getByLabel('Password').fill('disposable-activation-owner-password');
 await ownerPage.getByRole('button',{name:'Sign in',exact:true}).click();
 await ownerPage.getByText('Hosting activated').waitFor({timeout:18000});
 await ownerPage.getByRole('button',{name:'Create session & invitations'}).waitFor({timeout:8000});
 if((await ownerPage.evaluate(()=>window.location.hash))!=='')throw Error('Activation secret remained in the browser URL');
 await ownerPage.close();
 console.log('WORKSPACE ACTIVATION LINK PASS: registered owner redeemed a one-use link after signing in');
 // Exercise the actual singer page's automatic recovery after an unexpected
 // signaling disconnect, rather than testing just the retry policy in isolation.
 const recovery=await browser.newPage();
 await recovery.addInitScript(()=>{
  const NativeWebSocket=window.WebSocket;
  window.WebSocket=class extends NativeWebSocket {
   constructor(...args){super(...args);(window.__testSockets??=[]).push(this);}
  };
 });
 // Role pages intentionally require valid invitations; create a disposable
 // rehearsal through the real signaling API before opening the singer view.
 await recovery.goto(base+'/?view=audio');
 const invite=await recovery.evaluate(async ({url,code})=>{
  return await new Promise((resolve,reject)=>{
   const ws=new WebSocket(url);
   const timeout=setTimeout(()=>{ws.close();reject(Error('Invitation setup timed out'));},6000);
   ws.onopen=()=>ws.send(JSON.stringify({id:77,action:'createSession',data:{hostCode:code,title:'Recovery test',minutes:15}}));
   ws.onmessage=event=>{
    const message=JSON.parse(event.data);
    if(message.id!==77)return;
    clearTimeout(timeout);ws.close();
    if(message.error)reject(Error(message.error));
    else resolve({room:message.data.room,token:message.data.invitations.singer});
   };
   ws.onerror=()=>{clearTimeout(timeout);reject(Error('Invitation setup failed'));};
  });
 },{url:wsUrl,code:'integration-conductor-secret-456'});
 const fragment=new URLSearchParams({room:invite.room,role:'singer',invite:invite.token});
 await recovery.goto(base+'/?view=singer#'+fragment);
 await recovery.getByRole('radio',{name:/Speakerphone/}).waitFor({timeout:10000});
 if(!await recovery.getByRole('radio',{name:/Speakerphone/}).isChecked())throw Error('Speakerphone must be the default audio mode');
 await recovery.getByRole('radio',{name:/Choir \/ headphones/}).check();
 if(!await recovery.getByRole('radio',{name:/Choir \/ headphones/}).isChecked())throw Error('High-fidelity mode could not be selected before joining');
 await recovery.getByRole('radio',{name:/Speakerphone/}).check();
 await recovery.getByLabel('Your name').fill('Recovery Singer');
 await recovery.getByRole('button',{name:'Join / Rejoin room'}).click();
 try { await recovery.getByText('Connected — wear headphones').waitFor({timeout:20000}); }
 catch(error){
  const diagnostic=await recovery.evaluate(()=>({
   heading:document.querySelector('h2')?.textContent,
   status:document.querySelector('.choir-status')?.textContent,
   body:document.body.innerText.slice(-1300),
   signalingUrls:(window.__testSockets||[]).map(ws=>({url:ws.url,state:ws.readyState}))
  }));
  throw Error('Singer connection did not establish: '+JSON.stringify(diagnostic)+'; '+String(error));
 }
 // Verify opt-in local metronome, and ensure only conductors can send a cue.
 await recovery.getByRole('button',{name:'Enable local cue sounds (headphones)'}).click();
 await recovery.getByRole('button',{name:'Disable local cue sounds'}).waitFor({timeout:5000});
 await recovery.getByRole('button',{name:'Disable local cue sounds'}).click();
 await recovery.getByRole('button',{name:'Enable local cue sounds (headphones)'}).waitFor({timeout:5000});
 if(await recovery.getByRole('button',{name:'Send four-beat count-in'}).count())throw Error('Singer could see conductor timing control');
 // Exercise changing microphone constraints while the singer remains connected.
 await recovery.getByRole('radio',{name:/Choir \/ headphones/}).check();
 await recovery.getByRole('radio',{name:/Speakerphone/}).check();
 if(!await recovery.getByRole('radio',{name:/Speakerphone/}).isChecked())throw Error('Speakerphone mode did not recover after live mode changes');
 await recovery.evaluate(()=>{
  const sockets=window.__testSockets||[];
  const live=sockets.findLast(socket=>socket.readyState===WebSocket.OPEN);
  if(!live)throw Error('Could not locate the singer signaling socket');
  live.close(1000,'Test interruption');
 });
 await recovery.getByText(/Rejoining in 2 seconds/).waitFor({timeout:7000});
 await recovery.getByText('Connected — wear headphones').waitFor({timeout:20000});
 await recovery.getByRole('button',{name:'Leave room'}).click();
 await recovery.getByText('Disconnected',{exact:true}).last().waitFor({timeout:5000});
 await sleep(2400);
 if(await recovery.getByText('Connected — wear headphones').count())throw Error('Manual leave triggered unwanted reconnection');
 await recovery.close();
 console.log('SIGNALING RECONNECT PASS: forced disconnect recovered; manual leave remained final');
 await ui.goto(base+'/?view=audio');
 await ui.getByRole('heading',{name:'Microphone level check',exact:true}).waitFor({timeout:15000});
 if(await ui.getByRole('button',{name:'Start recording',exact:true}).count())throw Error('Public audio check can record');
 await ui.close();
 console.log('ROLE PAGE ISOLATION PASS');
 console.log('BIDIRECTIONAL AUDIO PASS: singer A=',one.packetsReceived,'singer B=',two.packetsReceived,'sound engineer=',desk.packetsReceived);
 for(const p of pages)await p.evaluate(()=>window.choirMediaTest.leave());
}catch(error){console.error('BROWSER AUDIO FAILED:',error,logs);process.exitCode=1;}
finally{
 await browser?.close();
 stop();
 clearTimeout(watchdog);
 // mediasoup native workers may keep open handles after the test child exits.
 await sleep(350);
 process.exit(process.exitCode||0);
}
