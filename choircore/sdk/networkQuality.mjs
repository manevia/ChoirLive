// Heuristic WebRTC quality advisory, not a one-way latency or musical-sync measurement.
// RTCStats packet counters are cumulative; grade packet loss only from successive samples.
const isValid = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export function networkQuality(previous, current) {
 const rtt = isValid(current?.roundTripMs) ? current.roundTripMs : null;
 const jitter = isValid(current?.jitterMs) ? current.jitterMs : null;
 const lost = current?.packetsLost;
 const received = current?.packetsReceived;
 let lossPercent = null;
 if (previous && [lost,received,previous.packetsLost,previous.packetsReceived].every(isValid)) {
  const lostDelta=lost-previous.packetsLost, receivedDelta=received-previous.packetsReceived;
  if(lostDelta>=0 && receivedDelta>=0 && lostDelta+receivedDelta>0)
   lossPercent=100*lostDelta/(lostDelta+receivedDelta);
 }
 const severe=(rtt!==null&&rtt>=300)||(jitter!==null&&jitter>=50)||(lossPercent!==null&&lossPercent>=8);
 const degraded=(rtt!==null&&rtt>=150)||(jitter!==null&&jitter>=20)||(lossPercent!==null&&lossPercent>=3);
 const level=severe?'poor':degraded?'fair':rtt!==null||jitter!==null||lossPercent!==null?'good':'unknown';
 const advice=level==='poor'?'Connection quality is poor. Try wired Internet or a stronger connection, close downloads, and use headphones.'
  :level==='fair'?'Connection quality is reduced. Consider moving closer to your router and stopping downloads.'
  :level==='unknown'?'Waiting for enough incoming audio and connection measurements.':'Connection indicators are within the advisory thresholds.';
 return {level,lossPercent,roundTripMs:rtt,jitterMs:jitter,advice};
}
