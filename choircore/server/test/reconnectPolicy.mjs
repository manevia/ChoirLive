import assert from 'node:assert/strict';
import {recoveryDelayMs,retryableJoinError,MAX_RECONNECT_ATTEMPTS} from '../../sdk/reconnectPolicy.mjs';
assert.equal(MAX_RECONNECT_ATTEMPTS,3);
assert.deepEqual([0,1,2,3,4].map(recoveryDelayMs),[2000,4000,8000,null,null]);
for(const attempt of [-1,0.5,NaN])assert.throws(()=>recoveryDelayMs(attempt),RangeError);
for(const reason of ['Unauthorized','This rehearsal invitation has expired or ended','Room at capacity','This rehearsal has not started yet','Invalid room ID','Already joining or joined']){
 assert.equal(retryableJoinError(new Error(reason)),false,reason);
}
for(const reason of ['Connection closed','Signaling connection timed out','ICE failed','Not connected to ChoirCore']){
 assert.equal(retryableJoinError(new Error(reason)),true,reason);
}
console.log('Reconnect policy tests passed');
