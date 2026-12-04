import {spawn} from 'node:child_process';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const serverPort=18101,sitePort=5179,origin='http://127.0.0.1:'+sitePort;
const keys=generateKeyPairSync('ed25519');
const config=JSON.stringify([{issuer:'matee',origin,publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')}]);
const server=spawn(process.execPath,['../../choircore/server/index.mjs'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(serverPort),ANNOUNCED_IP:'127.0.0.1',CHOIRCORE_ACCOUNT_DB:':memory:',CHOIRCORE_SINGER_CODE:'disposable-singer-video-1234',CHOIRCORE_CONDUCTOR_CODE:'disposable-conductor-video-1234',CHOIRCORE_ENGINEER_CODE:'disposable-engineer-video-1234',CHOIRCORE_ALLOWED_ORIGINS:origin,CHOIRCORE_APPLICATIONS_JSON:config,CHOIRCORE_ENABLE_APPLICATION_VIDEO:'1'},stdio:['ignore','pipe','pipe']});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(sitePort),'--strictPort'],{cwd:process.cwd(),env:{...process.env,VITE_CHOIRCORE_URL:'ws://127.0.0.1:'+serverPort},stdio:['ignore','pipe','pipe']});
let logs='';
for(const child of [server,vite]){child.stdout.on('data',d=>logs+=String(d));child.stderr.on('data',d=>logs+=String(d));}
let browser;
const stop=()=>{vite.kill('SIGTERM');server.kill('SIGTERM');};
const watchdog=setTimeout(()=>{console.error('Application video acceptance timed out');stop();process.exit(1)},110000);
const room='APP-matee-video-test';
function token(sub,role,media='video',roomId=room){
 const now=Math.floor(Date.now()/1000),encode=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
 const data=encode({alg:'EdDSA',typ:'JWT'})+'.'+encode({iss:'matee',aud:'choircore',sub,jti:randomUUID(),room:roomId,name:sub==='video-sender'?'Video Sender':'Video Receiver',role,media,iat:now,exp:now+120});
 return data+'.'+sign(null,Buffer.from(data),keys.privateKey).toString('base64url');
}
try{
 let ready=false;
 for(let i=0;i<100;i++){
  if(server.exitCode!==null||vite.exitCode!==null)throw Error('Video fixture process stopped');
  try{const [health,page]=await Promise.all([fetch('http://127.0.0.1:'+serverPort+'/health'),fetch(origin+'/media-test.html')]);if(health.ok&&page.ok){ready=true;break;}}catch{}
  await sleep(200);
 }
 assert.ok(ready,'Video fixtures did not start');
 browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required','--no-sandbox']});
 const sender=await browser.newPage(),receiver=await browser.newPage();
 for(const page of [sender,receiver]){await page.goto(origin+'/media-test.html');await page.waitForFunction(()=>window.choirMediaTest?.ready,{timeout:15000});}
 const url='ws://127.0.0.1:'+serverPort;
 await Promise.all([
  sender.evaluate(args=>window.choirMediaTest.join(args),{url,room,token:token('video-sender','participant')}),
  receiver.evaluate(args=>window.choirMediaTest.join(args),{url,room,token:token('video-receiver','host')})
 ]);
 const camera=await sender.evaluate(()=>window.choirMediaTest.publishVideo('camera'));
 const screen=await sender.evaluate(()=>window.choirMediaTest.publishVideo('screen'));
 await receiver.waitForFunction(ids=>ids.every(id=>window.choirMediaTest.events.some(event=>event.event==='track'&&event.kind==='video'&&event.producerId===id)),[camera,screen],{timeout:20000});
 const received=await receiver.evaluate(()=>window.choirMediaTest.events);
 assert.ok(received.some(event=>event.producerId===camera&&event.source==='camera'&&event.participantId==='video-sender'));
 assert.ok(received.some(event=>event.producerId===screen&&event.source==='screen'&&event.participantId==='video-sender'));
 const deadline=Date.now()+25000;
 let packets=[0,0];
 while(Date.now()<deadline){
  packets=await receiver.evaluate(ids=>Promise.all(ids.map(id=>window.choirMediaTest.videoPackets(id))),[camera,screen]);
  if(packets.every(n=>n>=20))break;
  await sleep(500);
 }
 assert.ok(packets.every(n=>n>=20),'Insufficient video RTP packets');
 const quality=await receiver.evaluate(id=>window.choirMediaTest.quality(id,0),camera);
 assert.equal(typeof quality.applied,'boolean');
 await sender.evaluate(id=>window.choirMediaTest.stopVideo(id),screen);
 await receiver.waitForFunction(id=>window.choirMediaTest.events.some(event=>event.event==='trackClosed'&&event.producerId===id),screen,{timeout:10000});
 assert.ok((await receiver.evaluate(id=>window.choirMediaTest.videoPackets(id),camera))>=20);
 await sender.evaluate(id=>window.choirMediaTest.stopVideo(id),camera);
 // A voice room stays audio-only even when application video is globally enabled.
 const voice=await browser.newPage(),other=await browser.newPage(),voiceRoom='APP-matee-voice-test';
 for(const page of [voice,other]){await page.goto(origin+'/media-test.html');await page.waitForFunction(()=>window.choirMediaTest?.ready,{timeout:15000});}
 await voice.evaluate(args=>window.choirMediaTest.join(args),{url,room:voiceRoom,token:token('voice-member','participant','voice',voiceRoom)});
 await assert.rejects(voice.evaluate(()=>window.choirMediaTest.publishVideo('camera')),/Unsupported publication source/);
 await assert.rejects(other.evaluate(args=>window.choirMediaTest.join(args),{url,room:voiceRoom,token:token('video-member','participant','video',voiceRoom)}),/Application room media mismatch/);
 await voice.evaluate(()=>window.choirMediaTest.leave());await voice.close();await other.close();
 await Promise.all([sender.evaluate(()=>window.choirMediaTest.leave()),receiver.evaluate(()=>window.choirMediaTest.leave())]);
 console.log('APPLICATION VIDEO PASS: participant camera and synthetic presentation RTP; source metadata, layer request, independent track closure and voice-room isolation');
}catch(error){console.error('APPLICATION VIDEO FAILED:',error.message,logs);process.exitCode=1;}
finally{await browser?.close();stop();clearTimeout(watchdog);await sleep(350);process.exit(process.exitCode||0);}
