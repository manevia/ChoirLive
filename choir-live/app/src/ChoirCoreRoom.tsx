import { useEffect, useRef, useState } from 'react';
import { ChoirCoreClient } from '../../../choircore/sdk/index.mjs';
import { networkQuality } from '../../../choircore/sdk/networkQuality.mjs';
import type {ChoirCoreNetworkStats} from '../../../choircore/sdk/networkQuality.mjs';
import { recoveryDelayMs, retryableJoinError, MAX_RECONNECT_ATTEMPTS } from '../../../choircore/sdk/reconnectPolicy.mjs';
import './ChoirRoom.css';
import type {Invitation} from './sessionInvitations';
import MicrophoneTest from './MicrophoneTest';
import RehearsalReactions from './RehearsalReactions';
import RehearsalRecorder,{RecordingNotice} from './RehearsalRecorder';
import SynchronizationPanel from './SynchronizationPanel';
import ConductorNetworkDashboard from './ConductorNetworkDashboard';

type Remote = {producerId:string;name:string;section:string};
type Participant = {id:string;name:string;role:'singer'|'conductor'|'engineer';section:string};
const sections=['Soprano','Alto','Tenor','Bass','Other'];
type AudioMode='speakerphone'|'choir';
const microphoneProcessing=(mode:AudioMode):MediaTrackConstraints=>({
 echoCancellation:mode==='speakerphone',
 noiseSuppression:mode==='speakerphone',
 autoGainControl:mode==='speakerphone'
});

export default function ChoirCoreRoom({invitation}:{invitation?:Invitation}={}){
 const [name,setName]=useState('');
 const [room,setRoom]=useState(invitation?.room||'CHOIR-101');
 const [secret,setSecret]=useState(invitation?.token||'');
 const [role,setRole]=useState<string>(invitation?.role||'singer');
 const [section,setSection]=useState('Soprano');
 const [status,setStatus]=useState('Disconnected');
 const [joined,setJoined]=useState(false);
 const [showCheck,setShowCheck]=useState(false);
 const [connecting,setConnecting]=useState(false);
 const [muted,setMuted]=useState(false);
 const [audioMode,setAudioMode]=useState<AudioMode>('speakerphone');
 const [changingMode,setChangingMode]=useState(false);
 const [modeNotice,setModeNotice]=useState('');
 const [cue,setCue]=useState('');
 const [lastCue,setLastCue]=useState('');
 const [remotes,setRemotes]=useState<Remote[]>([]);
 const [participants,setParticipants]=useState<Participant[]>([]);
 const [network,setNetwork]=useState('Network measurements pending');
 const [quality,setQuality]=useState('unknown');
 const client=useRef<ChoirCoreClient|null>(null);
 const mic=useRef<MediaStream|null>(null);
 const producer=useRef<{replaceTrack:(options:{track:MediaStreamTrack})=>Promise<void>}|null>(null);
 const audio=useRef<Map<string,HTMLAudioElement>>(new Map());
 const attempt=useRef(0);
 const mounted=useRef(true);
 const joinedRef=useRef(false);
 const reconnectTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const reconnectAttempts=useRef(0);
 const reconnectAllowed=useRef(false);
 const joiningAgain=useRef(false);
 const joinRef=useRef<()=>Promise<void>>(async()=>{});

 const clearAudio=()=>{
  audio.current.forEach(element=>{element.pause();element.srcObject=null;element.remove();});
  audio.current.clear();
  setRemotes([]);
  setParticipants([]);
 };
 const disconnect=(recovering=false)=>{
  // Invalidate asynchronous connects before tearing down.
  attempt.current++;
  if(!recovering){
   reconnectAllowed.current=false;reconnectAttempts.current=0;joiningAgain.current=false;
   if(reconnectTimer.current!==null){clearTimeout(reconnectTimer.current);reconnectTimer.current=null;}
  }
  client.current?.close();client.current=null;
  producer.current=null;
  mic.current?.getTracks().forEach(track=>track.stop());mic.current=null;
  joinedRef.current=false;
  clearAudio();setJoined(false);setConnecting(false);setMuted(false);
  setQuality('unknown');setNetwork('Network measurements pending');
 };
 const leave=()=>{disconnect();setStatus('Disconnected');};
 const scheduleReconnect=()=>{
  if(!mounted.current||!reconnectAllowed.current)return;
  const delay=recoveryDelayMs(reconnectAttempts.current);
  if(delay===null){
   reconnectAllowed.current=false;joiningAgain.current=false;
   setStatus('Reconnection unsuccessful after three attempts. Select Join / Rejoin room to try again.');
   return;
  }
  reconnectAttempts.current++;
  joiningAgain.current=true;
  setStatus(`Connection interrupted. Rejoining in ${delay/1000} seconds (attempt ${reconnectAttempts.current}/${MAX_RECONNECT_ATTEMPTS})…`);
  if(reconnectTimer.current!==null)clearTimeout(reconnectTimer.current);
  reconnectTimer.current=setTimeout(()=>{
   reconnectTimer.current=null;
   if(mounted.current&&reconnectAllowed.current)void joinRef.current();
  },delay);
 };
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;disconnect();}},[]);

 const changeAudioMode=async(mode:AudioMode)=>{
  if(mode===audioMode||changingMode)return;
  const track=mic.current?.getAudioTracks()[0];
  if(!joined||!track){
   setAudioMode(mode);setModeNotice('');return;
  }
  // Reflect the selection promptly while processing; roll back on failure.
  setAudioMode(mode);
  setChangingMode(true);
  try{
   try{
    await track.applyConstraints(microphoneProcessing(mode));
   }catch{
    // Some browsers cannot reconfigure echo cancellation on an active track.
    // Replace just the outgoing producer track; keep the rehearsal, other
    // participants and incoming streams connected.
    const originalStream=mic.current;
    const activeProducer=producer.current;
    if(!activeProducer||!originalStream||!navigator.mediaDevices?.getUserMedia)throw Error('Microphone track replacement unavailable');
    const nextStream=await navigator.mediaDevices.getUserMedia({audio:microphoneProcessing(mode),video:false});
    const nextTrack=nextStream.getAudioTracks()[0];
    try{
     if(!mounted.current||!joinedRef.current||mic.current!==originalStream)throw Error('Rehearsal changed during audio mode switch');
     nextTrack.enabled=track.enabled;
     await activeProducer.replaceTrack({track:nextTrack});
     mic.current=nextStream;
     originalStream.getTracks().forEach(old=>old.stop());
    }catch(error){
     nextStream.getTracks().forEach(t=>t.stop());
     throw error;
    }
   }
   if(!mounted.current||!joinedRef.current)return;
   setAudioMode(mode);
   const settings=mic.current?.getAudioTracks()[0]?.getSettings();
   const wanted=mode==='speakerphone';
   const supported=(['echoCancellation','noiseSuppression','autoGainControl'] as const).filter(key=>
    typeof settings?.[key]==='boolean');
   const disagree=supported.filter(key=>settings?.[key]!==wanted);
   setModeNotice(disagree.length
    ?'Mode requested, but this browser did not confirm all processing settings. Use headphones to prevent echo.'
    :mode==='speakerphone'
      ?'Speakerphone protection requested. Lower the speaker volume if you still hear echo.'
      :'High-fidelity choir mode enabled. Headphones are strongly recommended.');
  }catch(error){
   if(mounted.current){setAudioMode(audioMode);setModeNotice('Microphone mode could not be changed. Your existing audio remains active. '+String(error));}
  }finally{if(mounted.current)setChangingMode(false);}
 };
 const join=async()=>{
  if(!name.trim()||!room.trim()||!secret){setStatus('Enter name, room and access code');return;}
  if(connecting||joined)return;
  setShowCheck(false);
  if(!joiningAgain.current){reconnectAttempts.current=0;}
  reconnectAllowed.current=true;
  const id=++attempt.current;
  setConnecting(true);setStatus('Connecting to ChoirCore…');
  const c=new ChoirCoreClient(import.meta.env.VITE_CHOIRCORE_URL||'ws://localhost:8090');
  client.current=c;
  let stream:MediaStream|null=null;
  try{
   c.on('track',({track,producerId,name,section})=>{
    if(id!==attempt.current||!mounted.current)return;
    const existing=audio.current.get(producerId);
    existing?.pause();existing?.remove();
    const element=document.createElement('audio');
    element.autoplay=true;element.srcObject=new MediaStream([track]);
    document.body.appendChild(element);audio.current.set(producerId,element);
    void element.play().catch(()=>setStatus('Click Enable playback to hear singers'));
    setRemotes(current=>[...current.filter(x=>x.producerId!==producerId),{producerId,name,section}]);
   });
   c.on('trackClosed',({producerId})=>{
    const element=audio.current.get(producerId);
    element?.pause();element?.remove();audio.current.delete(producerId);
    if(mounted.current)setRemotes(current=>current.filter(x=>x.producerId!==producerId));
   });
   c.on('participantList',({participants})=>{if(id===attempt.current&&mounted.current)setParticipants(participants);});
   c.on('cue',({message})=>{if(mounted.current)setLastCue(message);});
   c.on('error',error=>{if(id===attempt.current&&mounted.current)setStatus('Audio connection issue: '+String(error));});
   c.on('mediaInterrupted',()=>{if(id===attempt.current&&mounted.current)setStatus('Audio transport interrupted. Waiting for network recovery…');});
   c.on('mediaRestored',()=>{if(id===attempt.current&&mounted.current&&joinedRef.current)setStatus('Connected — wear headphones');});
   c.on('mediaFailed',()=>{
    if(id!==attempt.current||!mounted.current)return;
    disconnect(true);
    scheduleReconnect();
   });
   c.on('disconnected',()=>{
    if(id!==attempt.current||!mounted.current)return;
    disconnect(true);
    scheduleReconnect();
   });
   await c.connect({room:room.trim(),name:name.trim(),secret,role,section});
   if(id!==attempt.current)throw new Error('Join canceled');
   setStatus('Signaling connected. Requesting microphone permission…');
   if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone unavailable in this browser');
   stream=await navigator.mediaDevices.getUserMedia({audio:microphoneProcessing(audioMode),video:false});
   if(id!==attempt.current)throw new Error('Join canceled');
   mic.current=stream;
   setStatus('Microphone ready. Connecting media transport…');
   const outgoing=await c.publish(stream.getAudioTracks()[0],section) as {replaceTrack:(options:{track:MediaStreamTrack})=>Promise<void>;close:()=>void};
   if(id!==attempt.current){outgoing.close();throw new Error('Join canceled');}
   producer.current=outgoing;
   reconnectAttempts.current=0;joiningAgain.current=false;
   joinedRef.current=true;
   setJoined(true);setConnecting(false);setStatus('Connected — wear headphones');
  }catch(error){
   stream?.getTracks().forEach(track=>track.stop());
   c.close();
   if(id===attempt.current&&mounted.current){
    const retry=joiningAgain.current&&reconnectAllowed.current&&retryableJoinError(error);
    disconnect(retry);
    if(retry)scheduleReconnect();
    else setStatus('Connection failed: '+String(error));
   }
  }
 };
 joinRef.current=join;
 useEffect(()=>{
  if(!joined)return;
  let active=true;
  let previous:ChoirCoreNetworkStats|null=null;
  const measure=async()=>{
   try{
    const result=await client.current?.getNetworkStats();
    if(result&&active){
     const report=networkQuality(previous,result);
     previous=result;
     setQuality(report.level);
     void client.current?.reportNetworkQuality({level:report.level,roundTripMs:report.roundTripMs,jitterMs:report.jitterMs,lossPercent:report.lossPercent,bufferDelayMs:result.bufferDelayMs}).catch(()=>{});
     setNetwork(`Quality: ${report.level.toUpperCase()} · RTT: ${report.roundTripMs===null?'unavailable':report.roundTripMs+' ms'} · jitter: ${report.jitterMs===null?'unavailable':report.jitterMs+' ms'} · interval packet loss: ${report.lossPercent===null?'collecting':report.lossPercent.toFixed(1)+'%'} · receive buffering: ${result.bufferDelayMs===null?'unavailable':result.bufferDelayMs+' ms'} (not total audio delay) · ${report.advice}`);
    }
   }catch{if(active)setNetwork('Network measurements unavailable');}
  };
  void measure();const timer=window.setInterval(()=>void measure(),5000);
  return()=>{active=false;window.clearInterval(timer);};
 },[joined]);

 const makeMix=async()=>{
  if(role!=='conductor'||!joined||!mic.current)throw Error('Conductor recording requires a connected microphone');
  const ctx=new AudioContext();
  try{
   await ctx.resume();
   const dst=ctx.createMediaStreamDestination();
   const tracks=[...mic.current.getAudioTracks(),...Array.from(audio.current.values()).flatMap(element=>element.srcObject instanceof MediaStream?element.srcObject.getAudioTracks():[])];
   const amp=ctx.createGain();amp.gain.value=1/Math.sqrt(Math.max(1,tracks.length));amp.connect(dst);
   for(const track of tracks)ctx.createMediaStreamSource(new MediaStream([track])).connect(amp);
   return {stream:dst.stream,release:()=>{dst.stream.getTracks().forEach(t=>t.stop());if(ctx.state!=='closed')void ctx.close().catch(()=>{});}};
  }catch(e){if(ctx.state!=='closed')void ctx.close().catch(()=>{});throw e;}
 };
 return <section className="choir-app" id="choircore-room"><div className="choir-shell">
  <div className="choir-top"><div><span className="choir-kicker"><img src={`${import.meta.env.BASE_URL}choir-mark.svg`} alt="" className="inline-block w-6 h-6 align-middle mr-2" />CHOIRCORE · INDEPENDENT ENGINE</span><h2>{role==='conductor'?'Conductor rehearsal room':'Singer rehearsal room'}</h2><p>Self-hosted WebRTC · headphones recommended</p></div><span className="choir-pill">{joined?'● CONNECTED':connecting?'◌ CONNECTING':'○ OFFLINE'}</span></div>
  <fieldset className="choir-audio-modes" aria-label="Microphone audio mode" disabled={connecting||changingMode}>
   <legend>Microphone audio mode</legend>
   <label><input type="radio" name="choir-audio-mode" value="speakerphone" checked={audioMode==='speakerphone'} onChange={()=>void changeAudioMode('speakerphone')}/> Speakerphone · echo protection</label>
   <label><input type="radio" name="choir-audio-mode" value="choir" checked={audioMode==='choir'} onChange={()=>void changeAudioMode('choir')}/> Choir / headphones · high fidelity</label>
   <p className="choir-hint">Speakerphone mode requests browser echo cancellation for open phone speakers. Choir mode preserves natural singing but requires headphones to avoid feedback. Browser support varies; neither mode removes network delay.</p>
   {modeNotice&&<p className="choir-hint" role="status">{modeNotice}</p>}
  </fieldset>
  {!joined?<div className="choir-form">
   <label>Your name<input maxLength={64} autoComplete="name" value={name} disabled={connecting} onChange={e=>setName(e.target.value)}/></label>
   <label>Room<input maxLength={64} value={room} disabled={connecting||!!invitation} onChange={e=>setRoom(e.target.value)}/></label>
   {invitation?<p className="choir-hint">Session invitation: authorization included in your link.</p>:<label>Access code<input type="password" value={secret} disabled={connecting} onChange={e=>setSecret(e.target.value)}/></label>}
   {invitation?<p className="choir-hint">Role: {role==='conductor'?'Conductor':'Singer'}</p>:<label>Role<select value={role} disabled={connecting} onChange={e=>setRole(e.target.value)}><option value="singer">Singer</option><option value="conductor">Conductor</option></select></label>}
   <label>Section<select value={section} disabled={connecting} onChange={e=>setSection(e.target.value)}>{sections.map(s=><option key={s}>{s}</option>)}</select></label>
   <div className="choir-actions"><button disabled={connecting} onClick={()=>void join()}>{connecting?'Connecting…':'Join / Rejoin room'}</button>{connecting&&<button onClick={leave}>Cancel connection</button>}</div>
   <button disabled={connecting} onClick={()=>setShowCheck(x=>!x)}>{showCheck?'Close microphone check':'Check microphone levels'}</button>
   <p className="choir-hint">Joining enables your microphone. You can check microphone levels before joining. If a network disconnect occurs, use Rejoin room.</p>
  </div>:<div className="choir-panel">
   <h3>Rehearsal attendance ({participants.length})</h3>
   {participants.map(participant=><p key={participant.id}>{participant.name} — {participant.role==='engineer'?'Sound engineer':participant.role==='conductor'?'Conductor':participant.section}</p>)}
   <p className="choir-hint">Attendance includes connected participants who have not yet activated a microphone. Receiving {remotes.length} audio track(s).</p>
   <div className="choir-actions"><button onClick={()=>{mic.current?.getAudioTracks().forEach(t=>t.enabled=muted);setMuted(!muted);}}>{muted?'Unmute microphone':'Mute microphone'}</button>
   <button onClick={()=>audio.current.forEach(element=>void element.play().catch(()=>setStatus('Browser blocked audio playback')))}>Enable playback</button>
   <button onClick={leave}>Leave room</button></div>
   {role==='conductor'&&<div><label>Conductor cue<input value={cue} maxLength={120} onChange={e=>setCue(e.target.value)}/></label><button disabled={!cue.trim()} onClick={()=>void client.current?.cue(cue).catch(error=>setStatus(String(error)))}>Broadcast cue</button></div>}
   {lastCue&&<p role="status">Conductor: {lastCue}</p>}
   {client.current&&<SynchronizationPanel client={client.current} role={role}/>}
   {client.current&&role==='conductor'&&<ConductorNetworkDashboard client={client.current}/>}
   {client.current&&<RehearsalReactions client={client.current}/>}
   {client.current&&(role==='conductor'?<RehearsalRecorder client={client.current} room={room} makeMix={makeMix}/>:<RecordingNotice client={client.current}/>)}
   <p className="choir-hint" role="status" aria-label={`Network quality: ${quality}`}>{network}</p>
   <p className="choir-hint">RTT and jitter are network indicators, not guaranteed choir synchronization or end-to-end audio latency.</p>
  </div>}
  {!joined&&!connecting&&showCheck&&<MicrophoneTest/>}
  <p role="status" className="choir-status">{status}</p>
 </div></section>;
}
