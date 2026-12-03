import assert from 'node:assert/strict';
import {networkQuality} from '../../sdk/networkQuality.mjs';
import {averageJitterBufferDelay} from '../../sdk/audioBuffering.mjs';
const stats=(lost,received,rtt=60,jitter=5)=>({packetsLost:lost,packetsReceived:received,roundTripMs:rtt,jitterMs:jitter});
assert.equal(networkQuality(null,stats(4,96)).lossPercent,null,'First observation is only a baseline');
assert.equal(networkQuality(stats(4,96),stats(4,196)).level,'good');
assert.equal(networkQuality(stats(4,96),stats(8,192)).level,'fair');
assert.equal(networkQuality(stats(4,96),stats(14,186)).level,'poor');
assert.equal(networkQuality(stats(4,96),stats(4,96,310,5)).level,'poor','High RTT triggers a warning');
assert.equal(networkQuality(stats(4,96),stats(4,96,70,25)).level,'fair','High jitter triggers advisory');
assert.equal(networkQuality(stats(4,96),stats(0,50)).lossPercent,null,'Counter resets are not negative loss');
assert.equal(networkQuality(stats(4,96),stats(4,96)).lossPercent,null,'No new audio packets cannot yield a loss rate');
assert.equal(networkQuality(null,{roundTripMs:null,jitterMs:null,packetsLost:0,packetsReceived:0}).level,'unknown');
// WebRTC jitter-buffer counters are cumulative; only consecutive intervals
// with emitted samples can yield a valid receive-buffer estimate.
const buffer=(delay,count)=>({totalDelaySeconds:delay,emittedCount:count});
assert.equal(averageJitterBufferDelay(null,buffer(0.2,50)),null);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(0.32,56)),20);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(0.2,50)),null);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(0.12,70)),null);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(0.5,10)),null);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(Number.NaN,60)),null);
assert.equal(averageJitterBufferDelay(buffer(0.2,50),buffer(2.2,51)),2000);
console.log('Network quality and receive audio-buffer diagnostics tests passed');
