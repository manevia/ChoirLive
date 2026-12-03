#!/usr/bin/env node
// Controlled two-channel acoustic/electrical loopback calibration.
// This tool does NOT estimate latency from WebRTC counters or device clocks.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function decodeStereoPcm16Wav(buffer) {
  if (buffer.toString('ascii',0,4)!=='RIFF' || buffer.toString('ascii',8,12)!=='WAVE') throw Error('Expected RIFF/WAVE');
  let format, data;
  for(let pos=12;pos+8<=buffer.length;) {
    const id=buffer.toString('ascii',pos,pos+4), size=buffer.readUInt32LE(pos+4), start=pos+8;
    if(start+size>buffer.length) throw Error('Malformed WAV chunk');
    if(id==='fmt ') {
      if(size<16)throw Error('Malformed fmt chunk');
      format={pcm:buffer.readUInt16LE(start),channels:buffer.readUInt16LE(start+2),rate:buffer.readUInt32LE(start+4),align:buffer.readUInt16LE(start+12),bits:buffer.readUInt16LE(start+14)};
    }
    if(id==='data')data={start,size};
    pos=start+size+(size%2);
  }
  if(!format || !data || format.pcm!==1 || format.channels!==2 || format.bits!==16 || format.align!==4 || format.rate<8000 || format.rate>192000) throw Error('Requires stereo, uncompressed 16-bit PCM WAV (8–192 kHz)');
  if(data.size%4)throw Error('Misaligned data chunk');
  const frames=data.size/4, ref=new Float32Array(frames), output=new Float32Array(frames);
  for(let i=0;i<frames;i++){ref[i]=buffer.readInt16LE(data.start+i*4)/32768;output[i]=buffer.readInt16LE(data.start+i*4+2)/32768;}
  return {rate:format.rate,reference:ref,output};
}

export function measureLoopback({rate,reference,output}, {markerMs=40,maxDelayMs=1000,minCorrelation=0.55}={}) {
  if(!Number.isFinite(rate)||rate<=0||!reference||!output||reference.length!==output.length) throw Error('Invalid two-channel recording');
  const width=Math.round(markerMs*rate/1000), maxLag=Math.round(maxDelayMs*rate/1000);
  if(width<32 || maxLag<0 || reference.length<width+maxLag+1)throw Error('Recording too short for marker and delay search');
  // Pick the loudest marker-sized section of the electrical reference.
  let sum=0,bestEnergy=-1,start=0;
  for(let i=0;i<reference.length;i++){
    sum+=reference[i]*reference[i];
    if(i>=width)sum-=reference[i-width]*reference[i-width];
    if(i>=width-1&&sum>bestEnergy){bestEnergy=sum;start=i-width+1;}
  }
  if(bestEnergy/width<0.0001)throw Error('Reference marker is silent or too weak');
  if(start+width+maxLag>output.length)throw Error('Insufficient recording after marker to search full delay window');
  const score=(lag)=>{
    let dot=0,aa=0,bb=0;
    for(let k=0;k<width;k++){const a=reference[start+k],b=output[start+k+lag];dot+=a*b;aa+=a*a;bb+=b*b;}
    return bb>0?dot/Math.sqrt(aa*bb):0;
  };
  const stride=Math.max(1,Math.floor(width/64));
  let bestLag=0,bestScore=-Infinity;
  for(let lag=0;lag<=maxLag;lag+=stride){const s=score(lag);if(s>bestScore){bestScore=s;bestLag=lag;}}
  for(let lag=Math.max(0,bestLag-stride);lag<=Math.min(maxLag,bestLag+stride);lag++){
    const s=score(lag);if(s>bestScore){bestScore=s;bestLag=lag;}
  }
  if(bestScore<minCorrelation)throw Error('No reliable output match; check routing, clipping, noise and input recording');
  return {delayMs:Math.round(bestLag/rate*100000)/100,correlation:Math.round(bestScore*1000)/1000,sampleRateHz:rate,markerStartMs:Math.round(start/rate*1000),method:'same-recording two-channel cross-correlation',scope:'physical-path calibration only'};
}

function main(){
 const args=process.argv.slice(2);
 if(args.length!==1)throw Error('Usage: node tools/audio-loopback-calibration.mjs stereo-capture.wav');
 const result=measureLoopback(decodeStereoPcm16Wav(readFileSync(args[0])));
 console.log(JSON.stringify(result,null,2));
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]){
 try{main();}catch(err){console.error(err.message);process.exitCode=1;}
}
