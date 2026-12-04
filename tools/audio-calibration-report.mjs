#!/usr/bin/env node
// Summarize repeated *independent* physical-path calibration recordings.
// Each WAV must contain simultaneously sampled reference (left) and return (right).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeStereoPcm16Wav, measureLoopback } from './audio-loopback-calibration.mjs';

export function summarizeCalibrationTrials(trials) {
  if (!Array.isArray(trials) || trials.length===0) throw Error('At least one trial required');
  if (trials.length>100) throw Error('Maximum 100 trials per report');
  const failures=[], passed=[];
  for(const [index,trial] of trials.entries()){
    if(trial && Number.isFinite(trial.delayMs) && trial.delayMs>=0 &&
      Number.isFinite(trial.correlation) && trial.correlation>=0 && trial.correlation<=1){
      passed.push({index:index+1,delayMs:trial.delayMs,correlation:trial.correlation});
    } else {
      failures.push({index:index+1,reason:String(trial?.error ?? 'Missing or invalid measurement').slice(0,200)});
    }
  }
  const delays=passed.map(t=>t.delayMs).sort((a,b)=>a-b);
  const quantile=(p)=>{
    if(!delays.length)return null;
    const pos=(delays.length-1)*p,lo=Math.floor(pos),hi=Math.ceil(pos);
    return Math.round((delays[lo]+(delays[hi]-delays[lo])*(pos-lo))*100)/100;
  };
  return {
    measurement:'physical-path loopback delay (not network RTT or end-to-end singing synchronization)',
    trials:trials.length,successes:passed.length,failures:failures.length,
    minMs:delays.length?delays[0]:null,
    medianMs:quantile(0.5),p95Ms:quantile(0.95),
    maxMs:delays.length?delays.at(-1):null,
    recommendedMinTrials:20,
    sufficientTrialCount:trials.length>=20 && passed.length>=20,
    failureDetails:failures,
    results:passed
  };
}

function main() {
  const paths=process.argv.slice(2);
  if(paths.length<1 || paths.length>100)throw Error('Usage: node tools/audio-calibration-report.mjs trial1.wav [trial2.wav ... trial100.wav]');
  const trials=paths.map(path=>{
    try{return measureLoopback(decodeStereoPcm16Wav(readFileSync(path)));}
    catch(error){return {error:error instanceof Error?error.message:String(error)};}
  });
  console.log(JSON.stringify(summarizeCalibrationTrials(trials),null,2));
  if(trials.every(t=>t.error))process.exitCode=1;
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]){
  try{main();}catch(error){console.error(error.message);process.exitCode=1;}
}
