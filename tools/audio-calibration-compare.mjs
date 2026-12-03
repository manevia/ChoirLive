#!/usr/bin/env node
// Offline comparison of independently measured ChoirCore physical-path sessions.
// Never substitute network RTT or browser jitter buffering for acoustic delay.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const networks=new Set(['lan','wifi','cellular','mixed','other']);
const nonNegative=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const percentile=(sorted,p)=>{
  if(!sorted.length)return null;
  const x=(sorted.length-1)*p,lo=Math.floor(x),hi=Math.ceil(x);
  return Math.round((sorted[lo]+(sorted[hi]-sorted[lo])*(x-lo))*100)/100;
};
export function validateCalibrationReport(report) {
  if(!report||report.reportVersion!==1||!report.session||!report.summary)throw Error('Unsupported calibration report version');
  const {session:s,summary:m}=report;
  if(typeof s.id!=='string'||!/^[a-zA-Z0-9_-]{3,64}$/.test(s.id)||typeof s.route!=='string'||!s.route.trim()||s.route.length>200)throw Error('Invalid session identity or route');
  if(!networks.has(s.network)||!Number.isSafeInteger(s.participantCount)||s.participantCount<2||s.consentConfirmed!==true)throw Error('Invalid network, participants or consent');
  if(!Number.isSafeInteger(m.trials)||m.trials<1||m.trials>100||!Number.isSafeInteger(m.successes)||!Number.isSafeInteger(m.failures)||m.successes+m.failures!==m.trials)throw Error('Invalid trial counts');
  if(!Array.isArray(m.results)||!Array.isArray(m.failureDetails)||m.results.length!==m.successes||m.failureDetails.length!==m.failures)throw Error('Inconsistent trial results');
  const indices=new Set();
  for(const r of m.results){
    if(!Number.isSafeInteger(r.index)||r.index<1||r.index>m.trials||indices.has(r.index)||!nonNegative(r.delayMs)||!nonNegative(r.correlation)||r.correlation>1)throw Error('Invalid successful trial');
    indices.add(r.index);
  }
  for(const r of m.failureDetails){
    if(!Number.isSafeInteger(r.index)||r.index<1||r.index>m.trials||indices.has(r.index))throw Error('Invalid failed trial');
    indices.add(r.index);
  }
  const sorted=m.results.map(r=>r.delayMs).sort((a,b)=>a-b);
  const expected={minMs:sorted.length?sorted[0]:null,medianMs:percentile(sorted,0.5),p95Ms:percentile(sorted,0.95),maxMs:sorted.length?sorted.at(-1):null};
  for(const [key,value] of Object.entries(expected)){
    if(!nonNegative(m[key])&&m[key]!==null)throw Error('Invalid '+key);
    if(m[key]!==value)throw Error('Inconsistent '+key+'; recalculate from individual trials');
  }
  return report;
}
export function compareCalibrationReports(reports) {
  if(!Array.isArray(reports)||!reports.length||reports.length>100)throw Error('Provide 1–100 session reports');
  reports.forEach(validateCalibrationReport);
  const ids=new Set();
  for(const report of reports){if(ids.has(report.session.id))throw Error('Duplicate session ID: '+report.session.id);ids.add(report.session.id);}
  const sessions=reports.map(report=>{
    const {session:s,summary:m}=report;
    return {
      id:s.id,network:s.network,participants:s.participantCount,route:s.route,
      trials:m.trials,successful:m.successes,failed:m.failures,
      minMs:m.minMs,medianMs:m.medianMs,p95Ms:m.p95Ms,maxMs:m.maxMs,
      sufficientTrials:m.successes>=20,
      measurement:'physical-path loopback'
    };
  });
  // Pool individual successes, not per-session medians; keep routes separate.
  const grouped=new Map();
  for(const report of reports){
    const {session:s,summary:m}=report;
    const key=JSON.stringify([s.network,s.participantCount,s.route]);
    const group=grouped.get(key)??{network:s.network,participants:s.participantCount,route:s.route,sessions:0,trials:0,failed:0,delays:[]};
    group.sessions++;group.trials+=m.trials;group.failed+=m.failures;
    group.delays.push(...m.results.map(x=>x.delayMs));
    grouped.set(key,group);
  }
  const groups=Array.from(grouped.values()).map(g=>{
    const sorted=g.delays.sort((a,b)=>a-b);
    return {network:g.network,participants:g.participants,route:g.route,sessions:g.sessions,
      trials:g.trials,successful:sorted.length,failed:g.failed,
      medianMs:percentile(sorted,0.5),p95Ms:percentile(sorted,0.95),
      minMs:sorted.length?sorted[0]:null,maxMs:sorted.length?sorted.at(-1):null};
  });
  return {comparisonVersion:1,measurement:'physical-path loopback only',sessionCount:sessions.length,
    sessions,groups,
    cautions:['Different routes or devices are not directly comparable as network-only effects.',
      'Percentiles summarize measured trials, not proof of simultaneous choir singing.',
      'A report is operator-supplied; this tool validates internal consistency, not authenticity of audio captures.',
      'Not for automatic latency compensation or production readiness decisions.']};
}
function main(){
  const paths=process.argv.slice(2);
  if(!paths.length||paths.length>100)throw Error('Usage: node tools/audio-calibration-compare.mjs report1.json [report2.json ...]');
  const reports=paths.map(path=>JSON.parse(readFileSync(path,'utf8')));
  console.log(JSON.stringify(compareCalibrationReports(reports),null,2));
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  try{main();}catch(e){console.error(e.message);process.exitCode=1;}
}
