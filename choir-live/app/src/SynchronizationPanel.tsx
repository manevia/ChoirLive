import {useEffect,useRef,useState} from 'react';
import {ChoirCoreClient} from '../../../choircore/sdk/index.mjs';

type CountIn={kind:'countIn';beats:number;bpm:number;startsAt:number;from:string};
type Clock={offsetMs:number;roundTripMs:number;sampleCount:number;offsetSpreadMs:number;measuredAt:number};
const CLOCK_STALE_MS=90000;

// Optional device-local cue, enabled by a user gesture. No microphone stream or
// remote participant audio is connected to the metronome output.
export default function SynchronizationPanel({client,role}:{client:ChoirCoreClient;role:string}){
 const [clock,setClock]=useState<Clock|null>(null);
 const clockRef=useRef<Clock|null>(null);
 const [clockError,setClockError]=useState('');
 const [tempo,setTempo]=useState(80);
 const [active,setActive]=useState<CountIn|null>(null);
 const [now,setNow]=useState(()=>Date.now());
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [soundEnabled,setSoundEnabled]=useState(false);
 const [soundMessage,setSoundMessage]=useState('');
 const soundContext=useRef<AudioContext|null>(null);
 const scheduled=useRef<OscillatorNode[]>([]);
 const stopScheduled=()=>{
  for(const osc of scheduled.current){try{osc.stop();}catch{}try{osc.disconnect();}catch{}}
  scheduled.current=[];
 };
 const disableSound=()=>{
  stopScheduled();
  const context=soundContext.current;soundContext.current=null;
  if(context)void context.close().catch(()=>{});
  setSoundEnabled(false);
 };
 const enableSound=async()=>{
  // AudioContext must be created in the direct button click on mobile devices.
  if(soundEnabled){disableSound();return;}
  if(typeof AudioContext==='undefined'){setSoundMessage('This browser does not support local metronome audio.');return;}
  try{
   const ctx=new AudioContext();
   await ctx.resume();
   if(ctx.state!=='running')throw Error('Audio output is not running');
   soundContext.current=ctx;setSoundEnabled(true);
   setSoundMessage('Local cue sounds enabled. Use headphones to avoid microphone feedback.');
  }catch{
   setSoundMessage('Unable to enable audio. Use the visual count-in or check browser audio permissions.');
   disableSound();
  }
 };
 const scheduleCountIn=(signal:CountIn)=>{
  stopScheduled();
  const ctx=soundContext.current;
  const syncedClock=clockRef.current;
  // Avoid presenting a falsely synchronized audible cue when clock estimates
  // are missing, stale or the signaling message arrives too late.
  if(!ctx||ctx.state!=='running'||!syncedClock||
    Date.now()-syncedClock.measuredAt>CLOCK_STALE_MS||
    syncedClock.roundTripMs>400){return;}
  const delaySeconds=(signal.startsAt-Date.now()-syncedClock.offsetMs)/1000;
  if(delaySeconds<0.15)return;
  for(let i=0;i<signal.beats;i++){
   const time=ctx.currentTime+delaySeconds+i*60/signal.bpm;
   const oscillator=ctx.createOscillator();
   const gain=ctx.createGain();
   oscillator.type='sine';
   oscillator.frequency.value=i===0?880:660;
   gain.gain.setValueAtTime(0.0001,time);
   gain.gain.exponentialRampToValueAtTime(i===0?0.07:0.045,time+0.008);
   gain.gain.exponentialRampToValueAtTime(0.0001,time+0.09);
   oscillator.connect(gain);gain.connect(ctx.destination);
   oscillator.start(time);oscillator.stop(time+0.1);
   oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
   scheduled.current.push(oscillator);
  }
 };
 useEffect(()=>{
  let alive=true;
  const calibrate=async()=>{
   try{
    const result=await client.syncClock(5);
    if(alive){
     const estimate={...result,measuredAt:Date.now()};
     clockRef.current=estimate;
     setClock(estimate);setClockError('');
     void client.reportClockQuality(result.roundTripMs).catch(()=>{});
    }
   }catch{if(alive)setClockError('Clock estimate unavailable; timing is approximate.');}
  };
  void calibrate();
  const timer=window.setInterval(()=>void calibrate(),30000);
  const off=client.on('countIn',(signal:CountIn)=>{
   if(signal.kind==='countIn'&&signal.beats===4&&Number.isFinite(signal.startsAt)&&Number.isInteger(signal.bpm)&&signal.bpm>=40&&signal.bpm<=220){
    setActive(signal);setMessage('');
    scheduleCountIn(signal);
   }
  });
  return()=>{alive=false;window.clearInterval(timer);off();stopScheduled();const ctx=soundContext.current;soundContext.current=null;if(ctx)void ctx.close().catch(()=>{});};
 },[client]);
 useEffect(()=>{
  if(!active)return;
  const timer=window.setInterval(()=>{
   const timestamp=Date.now();
   setNow(timestamp);
   if(timestamp+(clockRef.current?.offsetMs||0)>active.startsAt+4*60000/active.bpm+2000)setActive(null);
  },75);
  return()=>window.clearInterval(timer);
 },[active]);
 const send=async()=>{
  if(busy||role!=='conductor')return;
  setBusy(true);setMessage('');
  try{await client.countIn(tempo,4);setMessage('Four-beat count-in sent to connected participants.');}
  catch(error){setMessage('Could not send count-in: '+String(error));}
  finally{setBusy(false);}
 };
 const clockStale=!clock||now-clock.measuredAt>CLOCK_STALE_MS;
 const elapsed=active?now+(clock?.offsetMs||0)-active.startsAt:0;
 const beatDuration=active?60000/active.bpm:0;
 const beat=active&&elapsed>=0?Math.min(active.beats,Math.floor(elapsed/beatDuration)+1):0;
 const completed=!!active&&elapsed>=active.beats*beatDuration;
 return <div className="choir-panel choir-sync-panel" aria-label="Rehearsal synchronization">
  <h3>Conductor-led timing</h3>
  <p className="choir-hint">Visual count-ins use approximate server-clock alignment. They cannot guarantee simultaneous singing or remove audio/network delays.</p>
  <p className="choir-hint" role="status">{clock?`Clock probe RTT: ${clock.roundTripMs} ms · estimated server offset: ${Math.round(clock.offsetMs)} ms`:clockError||'Measuring server clock…'}</p>
  {clock&&<p className="choir-hint">Clock estimate: {clockStale?'stale':clock.roundTripMs>200||clock.offsetSpreadMs>100?'limited':'usable for approximate cues'} · {clock.sampleCount} probes · offset variation {Math.round(clock.offsetSpreadMs)} ms. Probe RTT and variation are indicators, not a bound on actual synchronization error.</p>}
  <div className="choir-sync-controls">
   <button type="button" onClick={()=>void enableSound()}>{soundEnabled?'Disable local cue sounds':'Enable local cue sounds (headphones)'}</button>
  </div>
  {soundMessage&&<p className="choir-hint" role="status">{soundMessage}</p>}
  {role==='conductor'&&<div className="choir-sync-controls">
   <label>Tempo (beats/minute)<input type="number" min={40} max={220} step={1} value={tempo} onChange={e=>setTempo(Number(e.target.value))}/></label>
   <button disabled={busy||!Number.isInteger(tempo)||tempo<40||tempo>220} onClick={()=>void send()}>Send four-beat count-in</button>
  </div>}
  {active&&<div className="choir-sync-count" role="status" aria-live="off">
   <p>{active.from} · {active.bpm} BPM · four beats</p>
   <strong>{elapsed<0?`Get ready · ${Math.max(0,Math.ceil(-elapsed/1000))}s`:completed?'GO':`Beat ${beat} of ${active.beats}`}</strong>
   {clockStale&&<p>Clock estimate is stale; visual timing may drift.</p>}
  </div>}
  {message&&<p className="choir-hint" role="status">{message}</p>}
 </div>;
}
