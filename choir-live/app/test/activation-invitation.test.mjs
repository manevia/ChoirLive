import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseActivationFragment} from '../src/activationInvitation.ts';

const token='a'.repeat(43),workspaceId='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
test('activation fragments are recognized without retaining malformed or duplicate values',()=>{
 assert.deepEqual(parseActivationFragment('#ordinary-anchor'),{handled:false,invite:null});
 assert.deepEqual(parseActivationFragment('#activate='+token+'&workspace='+workspaceId),{handled:true,invite:{token,workspaceId}});
 assert.deepEqual(parseActivationFragment('#activate=invalid&workspace='+workspaceId),{handled:true,invite:null});
 assert.deepEqual(parseActivationFragment('#activate='+token+'&activate='+token+'&workspace='+workspaceId),{handled:true,invite:null});
 assert.deepEqual(parseActivationFragment('#activate='+token),{handled:true,invite:null});
});
