#!/usr/bin/env node
/**
 * Offline, manifest-driven physical-path latency session report.
 * Audio never leaves this computer. No changes to ChoirCore server or web app.
 */
import {readFileSync} from 'node:fs';
import {resolve,dirname,isAbsolute,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {decodeStereoPcm16Wav,measureLoopback} from './audio-loopback-calibration.mjs';
import {summarizeCalibrationTrials} from './audio-calibration-report.mjs';

const required=['sessionId','capturedAt','route','senderDevice','receiverDevice','recordingInterface','network','participantCount','consentConfirmed','recordings'];
const textFields=['sessionId','capturedAt','route','senderDevice','receiverDevice','recordingInterface','network'];
const allowedNetworks=new Set(['lan','wifi','cellular','mixed','other']);
const hasOwn=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);

export function validateSessionManifest(m) {
 if(!m||typeof m!=='object'||Array.isArray(m))throw Error('Manifest must be an object');
 for(const key of required)if(!hasOwn(m,key))throw Error('Missing manifest field: '+key);
 for(const key of textFields)if(typeof m[key]!=='string'||m[key].trim().length<1||m[key].length>200)throw Error('Invalid manifest field: '+key);
 if(!/^[-_a-zA-Z0-9]{3,64}$/.test(m.sessionId))throw Error('Invalid sessionId');
 if(!Number.isFinite(Date.parse(m.capturedAt)))throw Error('Invalid capturedAt');
 if(!allowedNetworks.has(m.network))throw Error('network must be lan, wifi, cellular, mixed or other');
 if(!Number.isSafeInteger(m.participantCount)||m.participantCount<2||m.participantCount>10000)throw Error('participantCount must be at least two');
 if(m.consentConfirmed!==true)throw Error('Recording consent must be confirmed before processing');
 if(!Array.isArray(m.recordings)||m.recordings.length<1||m.recordings.length>100)throw Error('Provide 1–100 recordings');
 if(m.recordings.some(p=>typeof p!=='string'||!p.trim()||p.length>500))throw Error('Recording paths must be nonempty strings');
 if(m.recordings.some(p=>isAbsolute(p)||/^[A-Za-z]:/.test(p)||p.includes('\\\\')||p.split('/').some(part=>part==='..'||part==='.')||p.startsWith('/')))throw Error('Recording paths must stay relative to session folder');
 if(m.notes!==undefined&&(typeof m.notes!=='string'||m.notes.length>2000))throw Error('Invalid notes');
 return m;
}

export function runCalibrationSession(manifest,{baseDirectory='.',readAudio=readFileSync}={}) {
 validateSessionManifest(manifest);
 const base=resolve(baseDirectory);
 const trials=manifest.recordings.map((filename)=>{
   try{
     const target=resolve(base,filename);
     const rel=relative(base,target);
     if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Recording path outside session folder');
     const bytes=readAudio(target);
     const measurement=measureLoopback(decodeStereoPcm16Wav(bytes));
     return {...measurement,sha256:createHash('sha256').update(bytes).digest('hex')};
   }catch(e){return {error:e instanceof Error?e.message:String(e)};}
 });
 const summary=summarizeCalibrationTrials(trials);
 return {
   reportVersion:1,
   session:{
     id:manifest.sessionId,
     capturedAt:manifest.capturedAt,
     route:manifest.route,
     senderDevice:manifest.senderDevice,
     receiverDevice:manifest.receiverDevice,
     recordingInterface:manifest.recordingInterface,
     network:manifest.network,
     participantCount:manifest.participantCount,
     notes:manifest.notes??'',
     consentConfirmed:true
   },
   summary,
   integrity:{
     measurementFiles:trials.map((trial,index)=>({
       trial:index+1,
       sha256:trial.sha256??null,
       sampleRateHz:trial.sampleRateHz??null,
       error:trial.error??null
     }))
   },
   cautions:[
     'These are physical-path measurements, not synchronized choir performance guarantees.',
     'The manifest asserts consent; the tool cannot independently verify it.',
     'The reference and measured audio must be captured on one synchronized interface.',
     'No automatic latency compensation or production readiness is inferred.'
   ]
 };
}

function main(){
 const args=process.argv.slice(2);
 if(args.length!==1)throw Error('Usage: node tools/audio-calibration-session.mjs session.json');
 const manifestPath=resolve(args[0]);
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
 const report=runCalibrationSession(manifest,{baseDirectory:dirname(manifestPath)});
 console.log(JSON.stringify(report,null,2));
 if(report.summary.successes===0)process.exitCode=1;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 try{main();}catch(e){console.error(e.message);process.exitCode=1;}
}
