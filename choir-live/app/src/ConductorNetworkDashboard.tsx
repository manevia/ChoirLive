import {useEffect,useState} from 'react';
import {ChoirCoreClient} from '../../../choircore/sdk/index.mjs';
type Quality={level:string;roundTripMs?:number;jitterMs?:number;lossPercent?:number;bufferDelayMs?:number;updatedAt:number};
type Clock={probeRttMs:number;updatedAt:number};
type Member={id:string;name:string;role:string;section:string;quality?:Quality|null;clockQuality?:Clock|null};
const view=(value?:number|null,suffix='ms')=>typeof value==='number'?Math.round(value*10)/10+' '+suffix:'—';
export default function ConductorNetworkDashboard({client}:{client:ChoirCoreClient}){
 const [members,setMembers]=useState<Member[]>([]);
 const [observedAt,setObservedAt]=useState(0);
 const [error,setError]=useState('');
 const [visible,setVisible]=useState(true);
 useEffect(()=>{
  let alive=true,inFlight=false;
  const refresh=async()=>{
   if(inFlight)return;
   inFlight=true;
   try{
    const snapshot=await client.networkDashboard();
    if(alive){setMembers(snapshot.participants);setObservedAt(snapshot.observedAt);setError('');}
   }catch{
    if(alive)setError('Room metrics temporarily unavailable; existing audio is unaffected.');
   }finally{inFlight=false;}
  };
  void refresh();
  const timer=window.setInterval(()=>void refresh(),5000);
  return()=>{alive=false;clearInterval(timer);};
 },[client]);
 return <section className="choir-panel choir-quality-dashboard" aria-label="Conductor network dashboard">
  <h3>Conductor network dashboard</h3>
  <p className="choir-hint">Live rehearsal diagnostics only. RTT is a network round trip, not audio delay. Packet loss is computed between consecutive browser samples. Receive buffering estimates the average time completed audio frames spent in the browser jitter buffer during the last statistics interval. It is not total microphone-to-ear delay. Clock probe RTT reflects measurement uncertainty, not clock offset.</p>
  <button onClick={()=>setVisible(x=>!x)}>{visible?'Hide participants':'Show participants'}</button>
  {error&&<p className="choir-hint" role="status">{error}</p>}
  {visible&&<div className="choir-quality-scroll"><table className="choir-quality-table">
   <thead><tr><th scope="col">Participant</th><th scope="col">Quality</th><th scope="col">RTT</th><th scope="col">Jitter</th><th scope="col">Receive buffer</th><th scope="col">Loss</th><th scope="col">Clock probe</th><th scope="col">Freshness</th></tr></thead>
   <tbody>{members.map(m=>{
    const age=m.quality?Math.max(0,observedAt-m.quality.updatedAt):Infinity;
    const clockAge=m.clockQuality?Math.max(0,observedAt-m.clockQuality.updatedAt):Infinity;
    const stale=age>15000;
    return <tr key={m.id}>
     <th scope="row">{m.name} <span className="choir-hint">({m.role==='conductor'?'Conductor':m.role==='engineer'?'Engineer':m.section})</span></th>
     <td>{!m.quality?'Awaiting report':stale?'Stale':m.quality.level}</td>
     <td>{stale?'—':view(m.quality?.roundTripMs)}</td>
     <td>{stale?'—':view(m.quality?.jitterMs)}</td>
     <td>{stale?'—':view(m.quality?.bufferDelayMs)}</td>
     <td>{stale?'—':view(m.quality?.lossPercent,'%')}</td>
     <td>{clockAge>90000?'—':view(m.clockQuality?.probeRttMs)}</td>
     <td>{!m.quality?'No report':stale?'Over 15 s old':Math.round(age/1000)+' s ago'}</td>
    </tr>;
   })}</tbody>
  </table></div>}
  <p className="choir-hint">{members.length} connected participant(s). Metrics are not recorded in the choir database.</p>
 </section>;
}
