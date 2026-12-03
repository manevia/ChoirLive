// WebRTC inbound audio jitter-buffer delay. RTCStats counters are cumulative.
// Comparing two samples reports an interval average for frames emitted from the
// browser's receive jitter buffers. It is NOT microphone-to-speaker latency.
const valid=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
export function averageJitterBufferDelay(previous,current){
 if(!previous||!current)return null;
 const currentDelay=current.totalDelaySeconds,priorDelay=previous.totalDelaySeconds;
 const currentCount=current.emittedCount,priorCount=previous.emittedCount;
 if(![currentDelay,priorDelay,currentCount,priorCount].every(valid))return null;
 const deltaCount=currentCount-priorCount;
 const deltaDelay=currentDelay-priorDelay;
 if(deltaCount<=0||deltaDelay<0)return null;
 const milliseconds=(deltaDelay/deltaCount)*1000;
 // Reject nonsensical / corrupt stats; lack of support stays unavailable.
 return Number.isFinite(milliseconds)&&milliseconds<=10000
  ?Math.round(milliseconds*10)/10:null;
}
