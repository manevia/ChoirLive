import {createPublicKey,verify} from 'node:crypto';

export const APP_ROOM_PREFIX='APP-';
export const APPLICATION_ACTIONS=new Set(['participants','timeSync','reportNetworkQuality','reportClockQuality','networkDashboard','createTransport','connectTransport','produce','consume','resumeConsumer','closeProducer','setVideoQuality','leave']);
const ROLE=Object.freeze({host:'conductor',participant:'singer',observer:'engineer'});
const fail=()=>{throw Error('Unauthorized application admission');};
const slug=/^[a-z][a-z0-9-]{0,15}$/;
const id=/^[A-Za-z0-9_-]{1,64}$/;
const nonce=/^[A-Za-z0-9_-]{16,64}$/;
function decode(value){
 if(typeof value!=='string'||!value||!/^[A-Za-z0-9_-]+$/.test(value))return fail();
 const bytes=Buffer.from(value,'base64url');
 if(bytes.toString('base64url')!==value)return fail();
 return bytes;
}
function parse(value){try{return JSON.parse(decode(value).toString('utf8'));}catch{return fail();}}

/** Opt-in, origin-bound, short-lived, single-use Ed25519 application admission.
 * Private signing keys stay with each issuer; only public verification keys are configured here.
 * Replay tracking is process-local; do not enable multi-worker admissions until shared replay/revocation is in place.
 */
export function createApplicationAdmission(raw,allowedOrigins,{clock=()=>Math.floor(Date.now()/1000),maxNonces=20000,allowTestLoopback=false}={}){
 const apps=new Map(),origins=new Map(),seen=new Map();
 if(raw){
  let specs;try{specs=JSON.parse(raw);}catch{throw Error('Invalid application admission configuration');}
  if(!Array.isArray(specs)||specs.length<1||specs.length>16)throw Error('Invalid application admission configuration');
  for(const spec of specs){
   try{
    const {issuer,origin,publicKey}=spec;
    if(typeof issuer!=='string'||!slug.test(issuer)||apps.has(issuer)||origins.has(origin)||typeof origin!=='string'||!allowedOrigins.has(origin))throw Error();
    const parsed=new URL(origin);
    const testLoopback=allowTestLoopback&&parsed.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(parsed.hostname);
    if((parsed.protocol!=='https:'&&!testLoopback)||parsed.origin!==origin)throw Error();
    if(typeof publicKey!=='string'||publicKey.length>200||!/^[A-Za-z0-9+/]+={0,2}$/.test(publicKey))throw Error();
    const key=createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ed25519')throw Error();
    const entry={issuer,origin,key};apps.set(issuer,entry);origins.set(origin,entry);
   }catch{throw Error('Invalid application admission configuration');}
  }
 }
 function admit({origin,room,token}){
  const app=origins.get(origin);
  if(!app||typeof room!=='string'||!id.test(room)||!room.startsWith(APP_ROOM_PREFIX+app.issuer+'-')||typeof token!=='string'||token.length>4096)return fail();
  const parts=token.split('.');
  if(parts.length!==3)return fail();
  const [headerPart,payloadPart,signaturePart]=parts;
  const header=parse(headerPart),claims=parse(payloadPart),signature=decode(signaturePart);
  if(!header||header.alg!=='EdDSA'||header.typ!=='JWT'||signature.length!==64)return fail();
  if(!verify(null,Buffer.from(headerPart+'.'+payloadPart),app.key,signature))return fail();
  const now=clock();
  if(!claims||claims.iss!==app.issuer||claims.aud!=='choircore'||claims.room!==room||
     typeof claims.sub!=='string'||!id.test(claims.sub)||typeof claims.jti!=='string'||!nonce.test(claims.jti)||
     typeof claims.name!=='string'||claims.name.length>64||typeof claims.role!=='string'||!Object.hasOwn(ROLE,claims.role)||
     !Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp)||claims.iat>now+5||claims.iat<now-120||claims.exp<=now||claims.exp<=claims.iat||claims.exp-claims.iat>120)return fail();
  if(claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now))return fail();
  for(const [key,expiry] of seen)if(expiry<=now)seen.delete(key);
  const marker=app.issuer+':'+claims.jti;
  if(seen.has(marker)||seen.size>=maxNonces)return fail();
  seen.set(marker,claims.exp);
  return {subject:claims.sub,name:claims.name,role:ROLE[claims.role],issuer:app.issuer};
 }
 return {hasOrigin:origin=>origins.has(origin),admit};
}
