import {DatabaseSync} from 'node:sqlite';

// Store only opaque IDs, one-time nonces and expiration times. The existing
// persistent ChoirCore data volume retains this ledger through restarts.
const REVOCATION_SECONDS=7500; // maximum two-hour application call + token grace
export function createApplicationLedger(path=process.env.CHOIRCORE_ACCOUNT_DB||':memory:'){
 const db=new DatabaseSync(path);
 db.exec(`CREATE TABLE IF NOT EXISTS application_nonces(issuer TEXT NOT NULL,nonce TEXT NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(issuer,nonce));
 CREATE INDEX IF NOT EXISTS application_nonce_expiry ON application_nonces(expires_at);
 CREATE TABLE IF NOT EXISTS application_revocations(issuer TEXT NOT NULL,room TEXT NOT NULL,subject TEXT NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(issuer,room,subject));
 CREATE INDEX IF NOT EXISTS application_revocation_expiry ON application_revocations(expires_at);`);
 const find=db.prepare('SELECT 1 FROM application_revocations WHERE issuer=? AND room=? AND subject=? AND expires_at>?');
 const deleteNonce=db.prepare('DELETE FROM application_nonces WHERE expires_at<=?');
 const deleteRevoked=db.prepare('DELETE FROM application_revocations WHERE expires_at<=?');
 const nonceCount=db.prepare('SELECT COUNT(*) AS total FROM application_nonces');
 const revokedCount=db.prepare('SELECT COUNT(*) AS total FROM application_revocations');
 const addNonce=db.prepare('INSERT INTO application_nonces VALUES(?,?,?) ON CONFLICT DO NOTHING');
 const addRevoked=db.prepare('INSERT INTO application_revocations VALUES(?,?,?,?) ON CONFLICT(issuer,room,subject) DO UPDATE SET expires_at=MAX(expires_at,excluded.expires_at)');
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();if(result)db.exec('COMMIT');else db.exec('ROLLBACK');return result;}
  catch(error){db.exec('ROLLBACK');throw error;}
 }
 function claim(issuer,jti,expiry,now,max){
  deleteNonce.run(now);
  return nonceCount.get().total<max && addNonce.run(issuer,jti,expiry).changes===1;
 }
 return {
  isRevoked:(issuer,room,subject,now)=>!!find.get(issuer,room,subject,now),
  claim:(issuer,jti,expiry,now,max)=>transaction(()=>claim(issuer,jti,expiry,now,max)),
  revoke(issuer,room,subject,jti,expiry,now,max){
   return transaction(()=>{
    deleteRevoked.run(now);
    if(!find.get(issuer,room,subject,now)&&revokedCount.get().total>=max)return false;
    if(!claim(issuer,jti,expiry,now,max))return false;
    addRevoked.run(issuer,room,subject,now+REVOCATION_SECONDS);
    return true;
   });
  },
  close:()=>db.close(),
 };
}
