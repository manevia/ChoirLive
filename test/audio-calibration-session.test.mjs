import test from 'node:test';
import assert from 'node:assert/strict';
import {runCalibrationSession,validateSessionManifest} from '../tools/audio-calibration-session.mjs';

function session(){
 return {
  sessionId:'test_session_01',capturedAt:'2026-12-03T13:00:00Z',route:'wired electrical reference to remote receiver output',
  senderDevice:'Sender A',receiverDevice:'Receiver B',recordingInterface:'Stereo synchronized ADC',
  network:'wifi',participantCount:2,consentConfirmed:true,recordings:['trial01.wav']
 };
}
function createWav(delayMs=100){
 const rate=8000,n=24000,b=Buffer.alloc(44+n*4);
 b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
 b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);
 b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*4,40);
 const lag=Math.round(delayMs*rate/1000);let seed=3456789;
 for(let k=0;k<320;k++){
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   const v=Math.round(((seed/4294967296)*2-1)*20000);
   b.writeInt16LE(v,44+(4000+k)*4);
   b.writeInt16LE(Math.round(v*0.7),46+(4000+k+lag)*4);
 }
 return b;
}
test('reports one measured session with provenance and no raw audio content',()=>{
 const f=createWav(100);
 const report=runCalibrationSession(session(),{readAudio:(p)=>{assert.match(p,/trial01.wav$/);return f;}});
 assert.equal(report.reportVersion,1);
 assert.equal(report.session.id,'test_session_01');
 assert.equal(report.summary.medianMs,100);
 assert.equal(report.summary.successes,1);
 assert.match(report.integrity.measurementFiles[0].sha256,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(report).includes('trial01.wav'),false);
});
test('captures unreadable WAV failures while preserving successful measurements',()=>{
 const m=session();m.recordings=['good.wav','missing.wav'];
 const report=runCalibrationSession(m,{readAudio:p=>p.endsWith('good.wav')?createWav(160):(()=>{throw Error('Not found')})()});
 assert.equal(report.summary.successes,1);assert.equal(report.summary.failures,1);
 assert.equal(report.summary.medianMs,160);
 assert.equal(report.integrity.measurementFiles[1].sha256,null);
});
test('requires explicit consent, valid participant count and session identity',()=>{
 let m=session();m.consentConfirmed=false;
 assert.throws(()=>validateSessionManifest(m),/consent/);
 m=session();m.participantCount=1;
 assert.throws(()=>validateSessionManifest(m),/at least two/);
 m=session();m.sessionId='../bad';
 assert.throws(()=>validateSessionManifest(m),/sessionId/);
});
test('rejects unsupported network type, absent recordings, invalid date',()=>{
 let m=session();m.network='satellite';assert.throws(()=>validateSessionManifest(m),/network/);
 m=session();m.recordings=[];assert.throws(()=>validateSessionManifest(m),/recordings/);
 m=session();m.capturedAt='not a date';assert.throws(()=>validateSessionManifest(m),/capturedAt/);
});

test('rejects attempts to read outside the session folder',()=>{
  for(const filename of ['../outside.wav','/tmp/audio.wav','C:/private/audio.wav','sub/../outside.wav','sub\\\\outside.wav']){
    const m=session();m.recordings=[filename];
    assert.throws(()=>validateSessionManifest(m),/relative/);
  }
  const m=session();m.recordings=['sub/trial01.wav'];
  assert.equal(validateSessionManifest(m),m);
});
