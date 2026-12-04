import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplicationLedger} from '../applicationLedger.mjs';
const dir=mkdtempSync(join(tmpdir(),'choir-ledger-')),path=join(dir,'ledger.sqlite'),now=10000;
try{
 let ledger=createApplicationLedger(path);
 assert.equal(ledger.claim('matee','nonce1',now+120,now,10),true);
 assert.equal(ledger.revoke('matee','APP-matee-test','subject1','nonce2',now+30,now,10),true);
 ledger.close();
 ledger=createApplicationLedger(path);
 assert.equal(ledger.claim('matee','nonce1',now+120,now+1,10),false);
 assert.equal(ledger.isRevoked('matee','APP-matee-test','subject1',now+1),true);
 assert.equal(ledger.isRevoked('matee','APP-matee-other','subject1',now+1),false);
 assert.equal(ledger.isRevoked('other','APP-matee-test','subject1',now+1),false);
 assert.equal(ledger.revoke('matee','APP-matee-test','subject2','nonce2',now+30,now+1,10),false);
 assert.equal(ledger.isRevoked('matee','APP-matee-test','subject2',now+1),false);
 assert.equal(ledger.isRevoked('matee','APP-matee-test','subject1',now+7501),false);
 ledger.close();
}finally{rmSync(dir,{recursive:true,force:true});}
console.log('Persistent application ledger tests passed');
