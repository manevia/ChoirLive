import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';

const html=readFileSync(new URL('../tools/audio-calibration-workbench.html',import.meta.url),'utf8');
test('offline technician workbench has valid script and is self-contained',()=>{
 const match=html.match(/<script>([\s\S]*?)<\/script>/);
 assert.ok(match,'Expected embedded script');
 assert.doesNotThrow(()=>new Script(match[1]));
 assert.match(html,/connect-src 'none'/);
 assert.match(html,/img-src 'none'/);
 assert.match(html,/default-src 'none'/);
 assert.doesNotMatch(html,/<script\s+src=/i);
 assert.doesNotMatch(html,/<form[^>]+action=/i);
});
test('workbench supports session manifests and imported report display',()=>{
 for(const field of ['sessionId','capturedAt','recordings','recordingInterface','consentConfirmed','report-file','trial-rows','stats']){
   assert.match(html,new RegExp('id="'+field+'"'));
 }
 assert.match(html,/URL\.createObjectURL/);
 assert.match(html,/\.text\(\)/);
 assert.match(html,/\.textContent=/);
 assert.doesNotMatch(html,/\.innerHTML\s*=/);
});
