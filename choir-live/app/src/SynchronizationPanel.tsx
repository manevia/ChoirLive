import {useEffect,useState} from 'react';
import {ChoirCoreClient} from '../../../choircore/sdk/index.mjs';

type CountIn={kind:'countIn';beats:number;bpm:number;startsAt:number;from:string};
type Clock={offsetMs:number;roundTripMs:number;measuredAt:number};
export default function SynchronizationPanel({client,role}:{client:ChoirCoreClient;role:string}){
 const [clock,setClock]=useState<Clock|null>(null);
 const [clockError,setClockError]=useState('');
 const [tempo,setTempo]=useState(80);
 const [active,setActive]=useState<CountIn|null>(null);
 const [now,setNow]=useState(()=>Date.now());
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 useEffect(()=>{
  let alive=true;
  const calibrate=async()=>{
   try{
    const result=await client.syncClock();
    if(alive){setClock({...result,measuredAt:Date.now()});setClockError('');void client.reportClockQuality(result.roundTripMs).catch(()=>{});}
   }catch{
    if(alive)setClockError('Clock estimate unavailable; scheduled cues are approximate.');
   }
  };
  void calibrate();
  const timer=window.setInterval(()=>void calibrate(),30000);
  const off=client.on('countIn',(signal:CountIn)=>{
   if(signal.kind==='countIn'&&signal.beats===4&&Number.isFinite(signal.startsAt)&&Number.isInteger(signal.bpm)&&signal.bpm>=40&&signal.bpm<=220){
    setActive(signal);setMessage('');
   }
  });
  return()=>{alive=false;clearInterval(timer);off();};
 },[client]);
 useEffect(()=>{
  if(!active)return;
  const timer=window.setInterval(()=>{
   const timestamp=Date.now();
   setNow(timestamp);
   if(timestamp+(clock?.offsetMs||0)>active.startsAt+4*60000/active.bpm+2000)setActive(null);
  },75);
  return()=>window.clearInterval(timer);
 },[active,clock]);
 const send=async()=>{
  if(busy||role!=='conductor')return;
  setBusy(true);setMessage('');
  try{await client.countIn(tempo,4);setMessage('Four-beat count-in sent to connected participants.');}
  catch(error){setMessage('Could not send count-in: '+String(error));}
  finally{setBusy(false);}
 };
 const elapsed=active?now+(clock?.offsetMs||0)-active.startsAt:0;
 const beatDuration=active?60000/active.bpm:0;
 const beat=active&&elapsed>=0?Math.min(active.beats,Math.floor(elapsed/beatDuration)+1):0;
 const completed=!!active&&elapsed>=active.beats*beatDuration;
 return <div className="choir-panel choir-sync-panel" aria-label="Rehearsal synchronization">
  <h3>Conductor-led timing</h3>
  <p className="choir-hint">Visual count-in cues use an approximate server-clock alignment. They do not synchronize individual audio samples or eliminate network, speaker or microphone delay.</p>
  <p className="choir-hint" role="status">{clock?`Clock probe RTT: ${clock.roundTripMs} ms · estimated server offset: ${Math.round(clock.offsetMs)} ms`:clockError||'Measuring server clock…'}</p>
  {clock&&<p className="choir-hint">Clock confidence: {clock.roundTripMs<=80?'better':clock.roundTripMs<=200?'moderate':'limited'} (probe RTT {Math.round(clock.roundTripMs)} ms; lower is preferable). The one-way timing error is not directly measured.</p>}
  {role==='conductor'&&<div className="choir-sync-controls">
   <label>Tempo (beats/minute)<input type="number" min={40} max={220} step={1} value={tempo} onChange={e=>setTempo(Number(e.target.value))}/></label>
   <button disabled={busy||!Number.isInteger(tempo)||tempo<40||tempo>220} onClick={()=>void send()}>Send four-beat count-in</button>
  </div>}
  {active&&<div className="choir-sync-count" role="status" aria-live="off">
   <p>{active.from} · {active.bpm} BPM · four beats</p>
   <strong>{elapsed<0?`Get ready · ${Math.max(0,Math.ceil(-elapsed/1000))}s`:completed?'GO':`Beat ${beat} of ${active.beats}`}</strong>
  </div>}
  {message&&<p className="choir-hint" role="status">{message}</p>}
 </div>;
}
