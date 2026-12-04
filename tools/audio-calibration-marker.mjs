#!/usr/bin/env node
/**
 * Deterministic, low-level, isolated reference stimulus for supervised
 * ChoirCore physical-path latency tests. Not music, not a live transport.
 */
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function generateCalibrationMarker({sampleRate=16000,durationSeconds=3,markerStartSeconds=0.5,markerDurationMs=40,peak=0.2,seed=23177}={}) {
 if(!Number.isSafeInteger(sampleRate)||sampleRate<8000||sampleRate>48000)throw Error('Sample rate must be 8000–48000 Hz');
 if(!Number.isFinite(durationSeconds)||durationSeconds<2||durationSeconds>10)throw Error('Duration must be between 2 and 10 seconds');
 if(!Number.isFinite(markerStartSeconds)||markerStartSeconds<0.25||markerStartSeconds>durationSeconds-1.5)throw Error('Marker must leave adequate trailing silence');
 if(!Number.isFinite(markerDurationMs)||markerDurationMs<20||markerDurationMs>80)throw Error('Marker duration must be 20–80 ms');
 if(!Number.isFinite(peak)||peak<=0||peak>0.25)throw Error('Peak level limited to 0.25 of full scale');
 if(!Number.isSafeInteger(seed)||seed<=0||seed>0xffffffff)throw Error('Invalid seed');
 const frames=Math.round(sampleRate*durationSeconds),offset=Math.round(sampleRate*markerStartSeconds);
 const markerLength=Math.round(sampleRate*markerDurationMs/1000);
 if(offset+markerLength>frames)throw Error('Marker must fit the recording');
 const out=Buffer.alloc(44+frames*2);
 out.write('RIFF',0);out.writeUInt32LE(out.length-8,4);
 out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);
 out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);
 out.writeUInt32LE(sampleRate,24);out.writeUInt32LE(sampleRate*2,28);
 out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);
 out.write('data',36);out.writeUInt32LE(frames*2,40);
 let state=seed>>>0;
 for(let i=0;i<markerLength;i++){
  // Deterministic, nonperiodic signal; smooth envelope avoids hard edge clicks.
  state=(Math.imul(1664525,state)+1013904223)>>>0;
  const noise=(state/4294967296)*2-1;
  const envelope=Math.sin(Math.PI*(i+0.5)/markerLength)**2;
  const sample=Math.round(32767*peak*noise*envelope);
  out.writeInt16LE(sample,44+(offset+i)*2);
 }
 return out;
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const path=process.argv[2];
 if(!path||process.argv.length!==3){console.error('Usage: node tools/audio-calibration-marker.mjs output-marker.wav');process.exitCode=1;}
 else{
  try{writeFileSync(path,generateCalibrationMarker(),{flag:'wx'});console.log('Generated 3-second mono PCM16 WAV at 16 kHz; marker begins 0.5 seconds in. Playback only at a controlled, low level.');}
  catch(e){console.error(e.message);process.exitCode=1;}
 }
}
