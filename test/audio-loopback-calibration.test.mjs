import test from 'node:test';
import assert from 'node:assert/strict';
import {measureLoopback,decodeStereoPcm16Wav} from '../tools/audio-loopback-calibration.mjs';

function fixture(delayMs=180, {weak=false}={}) {
 const rate=8000, n=rate*3, reference=new Float32Array(n), output=new Float32Array(n), start=4000, lag=Math.round(delayMs*rate/1000);
 let seed=1234567;
 for(let i=0;i<320;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const value=((seed/4294967296)*2-1)*(weak?0.001:0.8);reference[start+i]=value;output[start+i+lag]=value*0.65;}
 return {rate,reference,output};
}
function wav(f) {
 const n=f.reference.length, b=Buffer.alloc(44+n*4);
 b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(f.rate,24);b.writeUInt32LE(f.rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*4,40);
 for(let i=0;i<n;i++){b.writeInt16LE(Math.round(f.reference[i]*32767),44+i*4);b.writeInt16LE(Math.round(f.output[i]*32767),46+i*4);}return b;
}
test('measures known physical-path delay from aligned channels',()=>{
 const result=measureLoopback(fixture(180));assert.equal(result.delayMs,180);assert.ok(result.correlation>0.99);assert.match(result.scope,/physical-path/);
});
test('measures a second known delay rather than treating network receive buffering as total delay',()=>{assert.equal(measureLoopback(fixture(55)).delayMs,55);});
test('round trips stereo PCM16 WAV before measuring',()=>{
 const decoded=decodeStereoPcm16Wav(wav(fixture(180)));assert.equal(measureLoopback(decoded).delayMs,180);
});
test('rejects silence and unsupported WAV formats',()=>{
 assert.throws(()=>measureLoopback(fixture(180,{weak:true})),/weak/);
 assert.throws(()=>decodeStereoPcm16Wav(Buffer.from('not wav')),/RIFF/);
 const b=wav(fixture());b.writeUInt16LE(1,22);assert.throws(()=>decodeStereoPcm16Wav(b),/stereo/);
});
test('rejects missing output match, instead of reporting fabricated latency',()=>{
 const f=fixture();f.output.fill(0);assert.throws(()=>measureLoopback(f),/reliable output match/);
});
