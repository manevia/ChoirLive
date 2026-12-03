import test from 'node:test';
import assert from 'node:assert/strict';
import {generateCalibrationMarker} from '../tools/audio-calibration-marker.mjs';
import {decodeStereoPcm16Wav,measureLoopback} from '../tools/audio-loopback-calibration.mjs';

test('reference stimulus reproducible and correctly encoded',()=>{
 const one=generateCalibrationMarker(),two=generateCalibrationMarker();
 assert.deepEqual(one,two);
 assert.equal(one.toString('ascii',0,4),'RIFF');
 assert.equal(one.toString('ascii',8,12),'WAVE');
 assert.equal(one.readUInt16LE(22),1);
 assert.equal(one.readUInt32LE(24),16000);
 assert.equal(one.readUInt32LE(40),96000);
 assert.equal(one.length,96044);
});
test('marker has low-level nonzero content only at expected position',()=>{
 const b=generateCalibrationMarker();
 const sr=16000,start=8000,end=start+640;
 for(let i=0;i<start;i++)assert.equal(b.readInt16LE(44+i*2),0);
 for(let i=end;i<16000*3;i++)assert.equal(b.readInt16LE(44+i*2),0);
 let peak=0,energy=0;
 for(let i=start;i<end;i++){const v=b.readInt16LE(44+i*2);peak=Math.max(peak,Math.abs(v));energy+=v*v;}
 assert.ok(peak>500);
 assert.ok(peak<=Math.ceil(32767*0.2));
 assert.ok(energy>0);
});
test('reference marker remains measurable through simulated 120 ms physical path',()=>{
 const mono=generateCalibrationMarker({sampleRate:8000});
 const frames=mono.readUInt32LE(40)/2,rate=8000,lag=960;
 const stereo=Buffer.alloc(44+frames*4);
 stereo.write('RIFF',0);stereo.writeUInt32LE(stereo.length-8,4);
 stereo.write('WAVEfmt ',8);stereo.writeUInt32LE(16,16);
 stereo.writeUInt16LE(1,20);stereo.writeUInt16LE(2,22);
 stereo.writeUInt32LE(rate,24);stereo.writeUInt32LE(rate*4,28);
 stereo.writeUInt16LE(4,32);stereo.writeUInt16LE(16,34);
 stereo.write('data',36);stereo.writeUInt32LE(frames*4,40);
 for(let i=0;i<frames;i++){
  const v=mono.readInt16LE(44+i*2);
  stereo.writeInt16LE(v,44+i*4);
  if(i+lag<frames)stereo.writeInt16LE(Math.round(v*0.8),46+(i+lag)*4);
 }
 const measurement=measureLoopback(decodeStereoPcm16Wav(stereo));
 assert.equal(measurement.delayMs,120);
 assert.ok(measurement.correlation>0.99);
});
test('rejects unsafe amplitude and invalid positions',()=>{
 assert.throws(()=>generateCalibrationMarker({peak:1}),/Peak level/);
 assert.throws(()=>generateCalibrationMarker({durationSeconds:1}),/Duration/);
 assert.throws(()=>generateCalibrationMarker({markerStartSeconds:2.5}),/Marker/);
});
