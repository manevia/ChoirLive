import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeCalibrationTrials} from '../tools/audio-calibration-report.mjs';

test('reports sorted median and interpolated 95th percentile',()=>{
 const trials=[100,200,300,400,500].map(delayMs=>({delayMs,correlation:0.9}));
 const result=summarizeCalibrationTrials(trials);
 assert.equal(result.trials,5);
 assert.equal(result.medianMs,300);
 assert.equal(result.p95Ms,480);
 assert.equal(result.minMs,100);
 assert.equal(result.maxMs,500);
 assert.equal(result.failures,0);
 assert.equal(result.sufficientTrialCount,false);
});
test('reports measurement failures separately from valid latency results',()=>{
 const result=summarizeCalibrationTrials([{delayMs:42,correlation:0.8},{error:'No signal'},null,{delayMs:-2,correlation:0.9}]);
 assert.equal(result.successes,1);
 assert.equal(result.failures,3);
 assert.equal(result.medianMs,42);
 assert.equal(result.failureDetails[0].index,2);
});
test('never invents statistics when all measurements fail',()=>{
 const result=summarizeCalibrationTrials([{error:'No match'}]);
 assert.equal(result.medianMs,null);
 assert.equal(result.p95Ms,null);
 assert.equal(result.minMs,null);
 assert.equal(result.maxMs,null);
});
test('requires at least twenty valid trials to mark trial count sufficient',()=>{
 const valid=Array.from({length:20},(_,i)=>({delayMs:50+i,correlation:0.95}));
 assert.equal(summarizeCalibrationTrials(valid).sufficientTrialCount,true);
 assert.equal(summarizeCalibrationTrials([...valid.slice(1),{error:'Missing signal'}]).sufficientTrialCount,false);
});
test('rejects empty and oversized trial collections',()=>{
 assert.throws(()=>summarizeCalibrationTrials([]),/At least one/);
 assert.throws(()=>summarizeCalibrationTrials(Array(101).fill({delayMs:50,correlation:0.9})),/Maximum 100/);
});
