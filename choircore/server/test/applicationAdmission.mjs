import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {createApplicationAdmission} from '../applicationAdmission.mjs';
const keys=generateKeyPairSync('ed25519'),origin='https://matee.example.test',room='APP-matee-unit';
const descriptor={issuer:'matee',origin,publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')};
const now=10000,admission=createApplicationAdmission(JSON.stringify([descriptor]),new Set([origin]),{clock:()=>now});
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function token(overrides={}){
 const body=encode({alg:'EdDSA',typ:'JWT'})+'.'+encode({iss:'matee',aud:'choircore',sub:'member1',jti:randomUUID(),room,name:'Beta Member',role:'participant',iat:now,exp:now+120,...overrides});
 return body+'.'+sign(null,Buffer.from(body),keys.privateKey).toString('base64url');
}
const valid=token();
assert.equal(admission.hasOrigin(origin),true);
assert.deepEqual(admission.admit({origin,room,token:valid}),{issuer:'matee',subject:'member1',name:'Beta Member',role:'singer',media:'voice'});
assert.equal(admission.admit({origin,room,token:token({media:'video'})}).media,'video');
assert.equal(admission.admit({origin,room,token:token({media:'voice'})}).media,'voice');
assert.throws(()=>admission.admit({origin,room,token:token({media:'invalid'})}),/Unauthorized/);
assert.throws(()=>admission.admit({origin,room,token:valid}),/Unauthorized/);
assert.equal(admission.admit({origin,room,token:token({role:'observer'})}).role,'engineer');
assert.throws(()=>admission.admit({origin,room,token:token({exp:now})}),/Unauthorized/);
assert.throws(()=>admission.admit({origin,room,token:token({role:'admin'})}),/Unauthorized/);
assert.throws(()=>admission.admit({origin,room:'APP-other-unit',token:token({room:'APP-other-unit'})}),/Unauthorized/);
assert.throws(()=>admission.admit({origin:'https://other.example.test',room,token:token()}),/Unauthorized/);
assert.throws(()=>createApplicationAdmission(JSON.stringify([descriptor]),new Set()),/Invalid application/);
assert.equal(createApplicationAdmission(undefined,new Set()).hasOrigin(origin),false);
const control=token({aud:'choircore-control',action:'revoke',exp:now+30});
assert.throws(()=>admission.admit({origin,room,token:control}),/Unauthorized/);
assert.deepEqual(admission.revoke(control),{issuer:'matee',room,subject:'member1'});
assert.equal(admission.isRevoked('matee',room,'member1'),true);
assert.throws(()=>admission.admit({origin,room,token:token()}),/Unauthorized/);
assert.throws(()=>admission.revoke(control),/Unauthorized/);
assert.throws(()=>admission.revoke(token({aud:'choircore-control',action:'revoke',room:'APP-other-unit',exp:now+30})),/Unauthorized/);
assert.throws(()=>admission.revoke(token({aud:'choircore-control',action:'revoke',exp:now+60})),/Unauthorized/);
assert.equal(admission.admit({origin,room,token:token({sub:'member2'})}).subject,'member2');
console.log('Application admission and control tests passed');

const loopback={...descriptor,origin:'http://127.0.0.1:5179'};
assert.throws(()=>createApplicationAdmission(JSON.stringify([loopback]),new Set([loopback.origin])),/Invalid application/);
assert.equal(createApplicationAdmission(JSON.stringify([loopback]),new Set([loopback.origin]),{allowTestLoopback:true}).hasOrigin(loopback.origin),true);
