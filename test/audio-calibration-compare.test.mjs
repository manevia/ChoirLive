import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCalibrationReports,validateCalibrationReport} from '../tools/audio-calibration-compare.mjs';
import {summarizeCalibrationTrials} from '../tools/audio-calibration-report.mjs';
function make(id,network,participants,delays,route='sender input to receiver wired output'){
 const summary=summarizeCalibrationTrials(delays.map(delayMs=>({delayMs,correlation:0.95})));
 return {reportVersion:1,session:{id,network,participantCount:participants,route,consentConfirmed:true},summary};
}
test('groups same physical route and network using individual trials, not averaged medians',()=>{
 const a=make('test_one','wifi',2,[100,200]);
 const b=make('test_two','wifi',2,[300]);
 const out=compareCalibrationReports([a,b]);
 assert.equal(out.groups.length,1);
 assert.equal(out.groups[0].medianMs,200);
 assert.equal(out.groups[0].p95Ms,290);
 assert.equal(out.groups[0].successful,3);
 assert.equal(out.groups[0].sessions,2);
});
test('keeps different physical routes, choir sizes and networks distinct',()=>{
 const a=make('test_one','wifi',2,[90]);
 const b=make('test_two','cellular',2,[120]);
 const c=make('test_three','wifi',10,[150]);
 const d=make('test_four','wifi',2,[180],'sender input to receiver bluetooth output');
 const out=compareCalibrationReports([a,b,c,d]);
 assert.equal(out.groups.length,4);
 assert.equal(out.sessionCount,4);
});
test('refuses fabricated report summary metrics',()=>{
 const a=make('test_one','wifi',2,[55,65]);
 a.summary.p95Ms=5000;
 assert.throws(()=>validateCalibrationReport(a),/Inconsistent p95Ms/);
});
test('preserves failed trial counts without fabricating missing metrics',()=>{
 const a=make('test_one','wifi',2,[80]);
 a.summary=summarizeCalibrationTrials([{delayMs:80,correlation:0.9},{error:'No output'}]);
 const out=compareCalibrationReports([a]);
 assert.equal(out.groups[0].trials,2);
 assert.equal(out.groups[0].failed,1);
 assert.equal(out.groups[0].medianMs,80);
});
test('rejects duplicate sessions and inconsistent trial indices',()=>{
 const a=make('test_one','wifi',2,[85]);
 assert.throws(()=>compareCalibrationReports([a,a]),/Duplicate/);
 const b=make('test_two','wifi',2,[85,95]);
 b.summary.results[1].index=1;
 assert.throws(()=>validateCalibrationReport(b),/Invalid successful trial/);
});
test('handles all-failure sessions without inventing delay',()=>{
 const a=make('test_one','wifi',2,[75]);
 a.summary=summarizeCalibrationTrials([{error:'missing'}]);
 const out=compareCalibrationReports([a]);
 assert.equal(out.groups[0].medianMs,null);
 assert.equal(out.groups[0].p95Ms,null);
});
