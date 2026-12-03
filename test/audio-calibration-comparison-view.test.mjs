import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';

const html=readFileSync(new URL('../tools/audio-calibration-comparison.html',import.meta.url),'utf8');
test('comparison viewer uses isolated local scripts and forbids network access',()=>{
 const match=html.match(/<script>([\s\S]*?)<\/script>/);
 assert.ok(match);
 assert.doesNotThrow(()=>new Script(match[1]));
 for(const directive of ["default-src 'none'","connect-src 'none'","img-src 'none'","form-action 'none'"])assert.ok(html.includes(directive));
 assert.doesNotMatch(html,/<script\s+src=/i);
 assert.doesNotMatch(html,/\.innerHTML\s*=/);
});
test('comparison viewer has local report input, grouped bars, separate session rows and clear limits',()=>{
 for(const id of ['comparison-file','results','summary','group-rows','session-rows','caution'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(html,/validateComparison\(data\)/);
 assert.match(html,/\.textContent=/);
 assert.match(html,/P95/);
 assert.match(html,/Not live choir synchronization/);
});
