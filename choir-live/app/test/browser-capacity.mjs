import {spawn,execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

// Local-only synthetic acceptance. No external host, credentials, or real
// camera/display is accepted by this fixture. Increase only in a dedicated lab.
const size=5,serverPort=18102,sitePort=5180,origin='http://127.0.0.1:'+sitePort;
const url='ws://127.0.0.1:'+serverPort,room='APP-matee-capacity-five';
const keys=generateKeyPairSync('ed25519');
const config=JSON.stringify([{issuer:'matee',origin,publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')}]);
const server=spawn(process.execPath,['../../choircore/server/index.mjs'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(serverPort),ANNOUNCED_IP:'127.0.0.1',CHOIRCORE_ACCOUNT_DB:':memory:',CHOIRCORE_SINGER_CODE:'disposable-capacity-singer-1234',CHOIRCORE_CONDUCTOR_CODE:'disposable-capacity-conductor-1234',CHOIRCORE_ENGINEER_CODE:'disposable-capacity-engineer-1234',CHOIRCORE_ALLOWED_ORIGINS:origin,CHOIRCORE_APPLICATIONS_JSON:config,CHOIRCORE_ENABLE_APPLICATION_VIDEO:'1',MAX_PEERS_PER_ROOM:String(size),MAX_CONNECTIONS:'12',MAX_ROOMS:'2'},stdio:['ignore','pipe','pipe']});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(sitePort),'--strictPort'],{cwd:process.cwd(),env:{...process.env,VITE_CHOIRCORE_URL:url},stdio:['ignore','pipe','pipe']});
let logs='',browser;
for(const child of [server,vite]){child.stdout.on('data',d=>logs=(logs+String(d)).slice(-10000));child.stderr.on('data',d=>logs=(logs+String(d)).slice(-10000));}
const stop=()=>{vite.kill('SIGTERM');server.kill('SIGTERM');};
const watchdog=setTimeout(()=>{console.error('Five-participant media test timed out');stop();process.exit(1);},150000);
function token(subject,idx){
 const now=Math.floor(Date.now()/1000),encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const body=encode({alg:'EdDSA',typ:'JWT'})+'.'+encode({iss:'matee',aud:'choircore',sub:subject,jti:randomUUID(),room,name:'Synthetic Member '+idx,role:idx===0?'host':'participant',media:'video',iat:now,exp:now+120});
 return body+'.'+sign(null,Buffer.from(body),keys.privateKey).toString('base64url');
}
function resources(){
 // Linux runner telemetry: include the signaling process and its media worker.
 // On other platforms the acceptance remains usable without resource counters.
 if(process.platform!=='linux'||!server.pid)return null;
 try{
  const children=readFileSync(`/proc/${server.pid}/task/${server.pid}/children`,'utf8').trim().split(/\s+/).filter(Boolean);
  const pids=[String(server.pid),...children];let ticks=0,rssKiB=0;
  for(const pid of pids){
   const stat=readFileSync(`/proc/${pid}/stat`,'utf8'),fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');
   ticks+=Number(fields[11])+Number(fields[12]);
   const status=readFileSync(`/proc/${pid}/status`,'utf8');rssKiB+=Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]||0);
  }
  return {ticks,rssKiB,processes:pids.length};
 }catch{return null;}
}
const allStats=pages=>Promise.all(pages.map(p=>p.evaluate(()=>window.choirMediaTest.mediaStats())));
try{
 let ready=false;
 for(let i=0;i<100;i++){
  if(server.exitCode!==null||vite.exitCode!==null)throw Error('Capacity fixture stopped');
  try{const [health,page]=await Promise.all([fetch(`http://127.0.0.1:${serverPort}/health`),fetch(origin+'/media-test.html')]);if(health.ok&&page.ok){ready=true;break;}}catch{}
  await sleep(200);
 }
 assert.ok(ready,'Capacity fixture did not start');
 browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--disable-renderer-backgrounding','--no-sandbox']});
 const pages=await Promise.all(Array.from({length:size},()=>browser.newPage()));
 await Promise.all(pages.map(async page=>{await page.goto(origin+'/media-test.html');await page.waitForFunction(()=>window.choirMediaTest?.ready,{timeout:15000});}));
 const members=pages.map((_,idx)=>`capacity-member-${idx}`),joinedAt=Date.now();
 await Promise.all(pages.map((page,idx)=>page.evaluate(args=>window.choirMediaTest.join(args),{url,room,token:token(members[idx],idx),render:true})));
 const joinMs=Date.now()-joinedAt;
 const publications=await Promise.all(pages.map(async page=>{
  const mic=await page.evaluate(()=>window.choirMediaTest.publishMic());
  const camera=await page.evaluate(()=>window.choirMediaTest.publishVideo('camera'));
  return [mic,camera];
 }));
 // One non-host participant publishes an additional synthetic presentation.
 const screen=await pages[1].evaluate(()=>window.choirMediaTest.publishVideo('screen'));
 const expected=pages.map((_,idx)=>publications.flatMap((ids,owner)=>idx===owner?[]:ids).concat(idx===1?[]:[screen]));
 await Promise.all(pages.map((page,idx)=>page.waitForFunction(ids=>ids.every(id=>window.choirMediaTest.events.some(e=>e.event==='track'&&e.producerId===id)),expected[idx],{timeout:30000})));
 let before;const deadline=Date.now()+35000;
 while(Date.now()<deadline){
  before=await allStats(pages);
  if(before.every((sample,idx)=>expected[idx].every(id=>sample.entries.some(x=>x.producerId===id&&x.packets>=20))))break;
  await sleep(500);
 }
 assert.ok(before?.every((sample,idx)=>expected[idx].every(id=>sample.entries.some(x=>x.producerId===id&&x.packets>=20))),'Every expected subscription must receive real RTP');
 const resourceStart=resources(),start=performance.now();
 await sleep(4000);
 const after=await allStats(pages),elapsed=(performance.now()-start)/1000,resourceEnd=resources();
 let bytes=0,packets=0,lost=0,minPackets=Infinity,maxJitter=0;
 for(let i=0;i<size;i++){
  for(const id of expected[i]){
   const previous=before[i].entries.find(x=>x.producerId===id),next=after[i].entries.find(x=>x.producerId===id);
   assert.ok(next&&next.packets>previous.packets&&next.bytes>previous.bytes,'A subscription stopped delivering media during the sample');
   if(next.kind==='video')assert.ok(next.frames>previous.frames,'A video subscription stopped decoding frames');
   bytes+=next.bytes-previous.bytes;packets+=next.packets-previous.packets;lost+=Math.max(0,next.lost-previous.lost);
   minPackets=Math.min(minPackets,next.packets-previous.packets);maxJitter=Math.max(maxJitter,next.jitterMs);
  }
 }
 const rtts=after.map(x=>x.network.roundTripMs).filter(Number.isFinite);
 let mediaProcessCpuPercent=null;
 if(resourceStart&&resourceEnd)try{const hz=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));if(hz>0)mediaProcessCpuPercent=100*(resourceEnd.ticks-resourceStart.ticks)/hz/elapsed;}catch{}
 console.log('CHOIRCORE_CAPACITY_RESULT '+JSON.stringify({participants:size,mediaSubscriptions:expected.reduce((n,x)=>n+x.length,0),joinMs,sampleSeconds:elapsed,aggregateReceivedMbps:bytes*8/elapsed/1e6,packetsReceived:packets,packetLossPercent:100*lost/Math.max(1,packets+lost),minPacketsPerSubscription:minPackets,maxJitterMs:maxJitter,maxMeasuredRttMs:rtts.length?Math.max(...rtts):null,mediaProcessCpuPercent,mediaProcessRssMiB:resourceEnd?resourceEnd.rssKiB/1024:null,mediaProcessCount:resourceEnd?.processes??null}));
 await pages[1].evaluate(id=>window.choirMediaTest.stopVideo(id),screen);
 await Promise.all(pages.filter((_,i)=>i!==1).map(page=>page.waitForFunction(id=>window.choirMediaTest.events.some(e=>e.event==='trackClosed'&&e.producerId===id),screen,{timeout:10000})));
 await Promise.all(pages.map(page=>page.evaluate(()=>window.choirMediaTest.leave())));
 console.log('APPLICATION CAPACITY PASS: five participants, all microphone/camera subscriptions and non-host screen presentation delivered real RTP');
}catch(error){console.error('APPLICATION CAPACITY FAILED:',error.message,logs);process.exitCode=1;}
finally{await browser?.close();stop();clearTimeout(watchdog);await sleep(350);process.exit(process.exitCode||0);}
