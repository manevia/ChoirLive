import { Device } from 'mediasoup-client';
import {averageJitterBufferDelay} from './audioBuffering.mjs';

// Browser-facing, independently reusable ChoirCore transport SDK.
// Signaling timeouts are finite; notifications received during join are queued.
export class ChoirCoreClient {
 constructor(url, { timeoutMs = 12000 } = {}) {
  this.url = url;
  this.timeoutMs = timeoutMs;
  this.pending = new Map();
  this.nextId = 0;
  this.listeners = new Map();
  this.consumers = new Map();
  this.ownedPublications = new Map();
  this.closedPublications = new Set();
  this.mediaMode = 'choir-audio';
  this.subscriptions = new Set();
  this.queuedProducers = new Map();
  this.closed = false;
  this.failedTransports = new Set();
  this.priorAudioBufferCounters = null;
 }
 on(event, cb) { this.listeners.set(event, cb); if(event==='recordingState'&&this.lastRecordingState)cb(this.lastRecordingState);return () => this.listeners.delete(event); }
 emit(event, data) { try { this.listeners.get(event)?.(data); } catch (error) { if (event !== 'error') this.listeners.get('error')?.(error); } }
 async connect({room, name, secret, token, role = 'singer', section = 'Other'}) {
  if (this.ws) throw new Error('Client already connected');
  this.closed = false;
  const ws = new WebSocket(this.url);
  this.ws = ws;
  try {
   await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Signaling connection timed out')), this.timeoutMs);
    ws.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Signaling connection failed')); }, { once: true });
    ws.addEventListener('close', () => { clearTimeout(timeout); reject(new Error('Signaling connection closed')); }, { once: true });
   });
   ws.addEventListener('close', () => {
    if (this.closed) return; // Intentional leave must not trigger a reconnect alert.
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Connection closed')); }
    this.pending.clear();
    this.queuedProducers.clear();
    this.ownedPublications.clear();
    this.closedPublications.clear();
    this.subscriptions.clear();
    for (const c of this.consumers.values()) c.close();
    this.consumers.clear();
    this.priorAudioBufferCounters=null;
    this.sendTransport?.close();
    this.recvTransport?.close();
    this.ws = null;
    this.emit('disconnected');
   });
   ws.addEventListener('message', event => {
    try {
     const m = JSON.parse(event.data);
     if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.data);
     } else if (m.event === 'producerClosed') {
      this.queuedProducers.delete(m.data.producerId);
      this.closedPublications.add(m.data.producerId);
      while(this.closedPublications.size>1000)this.closedPublications.delete(this.closedPublications.values().next().value);
      const consumer = this.consumers.get(m.data.producerId);
      consumer?.close();
      this.consumers.delete(m.data.producerId);
      this.emit('trackClosed', m.data);
     } else if (m.event === 'newProducer') {
      this.queuedProducers.set(m.data.producerId, m.data);
      if (this.recvTransport) void this.drainSubscriptions();
     } else {
      if(m.event==='recordingState')this.lastRecordingState=m.data;
      this.emit(m.event, m.data);
     }
    } catch (error) { this.emit('error', error); }
   });
   const joined = await this.call('join', token===undefined ? {room, name, secret, role, section} : {room, token});
   this.mediaMode=joined.mediaMode??'choir-audio';
   this.device = new Device();
   await this.device.load({routerRtpCapabilities: joined.routerRtpCapabilities});
   // Receive-only sound engineers do not need (or get) an outgoing RTP transport.
   if ((joined.role ?? role) !== 'engineer') {
    const send = await this.call('createTransport');
    this.sendTransport = this.device.createSendTransport(send);
   this.monitorTransport(this.sendTransport,'send');
    this.sendTransport.on('connect', ({dtlsParameters}, ok, fail) =>
     this.call('connectTransport', {transportId: send.id, dtlsParameters}).then(ok, fail));
    this.sendTransport.on('produce', ({kind, rtpParameters, appData}, ok, fail) =>
     this.call('produce', {transportId: send.id, kind, rtpParameters, source:appData?.source}).then(ok, fail));
   }
   const recv = await this.call('createTransport');
   this.recvTransport = this.device.createRecvTransport(recv);
   this.monitorTransport(this.recvTransport,'receive');
   this.recvTransport.on('connect', ({dtlsParameters}, ok, fail) =>
    this.call('connectTransport', {transportId: recv.id, dtlsParameters}).then(ok, fail));
   for (const p of joined.existingProducers) this.queuedProducers.set(p.producerId, p);
   await this.drainSubscriptions();
  } catch (error) {
   this.close();
   throw error;
  }
 }
 monitorTransport(transport,direction) {
  transport.on('connectionstatechange',state=>{
   if(this.closed)return;
   if(state==='failed'&&!this.failedTransports.has(direction)){
    this.failedTransports.add(direction);
    this.emit('mediaFailed',{direction});
   }else if(state==='disconnected'){
    this.emit('mediaInterrupted',{direction});
   }else if(state==='connected'){
    this.failedTransports.delete(direction);
    this.emit('mediaRestored',{direction});
   }
  });
 }
 call(action, data = {}) {
  if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.closed) return Promise.reject(new Error('Not connected to ChoirCore'));
  const id = ++this.nextId;
  return new Promise((resolve, reject) => {
   const timer = setTimeout(() => {
    this.pending.delete(id);
    reject(new Error(`ChoirCore request timed out: ${action}`));
   }, this.timeoutMs);
   this.pending.set(id, { resolve, reject, timer });
   try { this.ws.send(JSON.stringify({id, action, data})); }
   catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
  });
 }
 async drainSubscriptions() {
  if (!this.recvTransport || this.closed) return;
  for (const p of this.queuedProducers.values()) {
   this.queuedProducers.delete(p.producerId);
   void this.subscribe(p).catch(error => this.emit('error', error));
  }
 }
 async getNetworkStats() {
  // These are transport-level estimates, not one-way musical audio latency.
  const stats = await Promise.all([this.sendTransport?.getStats(), this.recvTransport?.getStats()]);
  let roundTripMs = null, jitterMs = null, packetsLost = 0, packetsReceived = 0;
  let totalDelaySeconds=0,emittedCount=0,bufferStatsAvailable=false;
  for (const report of stats) {
   if (!report) continue;
   for (const value of report.values()) {
    if (value.type === 'candidate-pair' && value.state === 'succeeded' && typeof value.currentRoundTripTime === 'number') roundTripMs = Math.round(value.currentRoundTripTime * 1000);
    if (value.type === 'inbound-rtp' && (value.kind === 'audio' || value.mediaType === 'audio')) {
     packetsLost += value.packetsLost || 0;
     packetsReceived += value.packetsReceived || 0;
     if (typeof value.jitter === 'number') jitterMs = Math.round(value.jitter * 1000);
     if (typeof value.jitterBufferDelay==='number' && Number.isFinite(value.jitterBufferDelay) && value.jitterBufferDelay>=0 &&
         typeof value.jitterBufferEmittedCount==='number' && Number.isFinite(value.jitterBufferEmittedCount) && value.jitterBufferEmittedCount>=0) {
      totalDelaySeconds+=value.jitterBufferDelay;
      emittedCount+=value.jitterBufferEmittedCount;
      bufferStatsAvailable=true;
     }
    }
   }
  }
  const counters=bufferStatsAvailable?{totalDelaySeconds,emittedCount}:null;
  const bufferDelayMs=averageJitterBufferDelay(this.priorAudioBufferCounters,counters);
  this.priorAudioBufferCounters=counters;
  return {roundTripMs, jitterMs, packetsLost, packetsReceived, bufferDelayMs};
 }
 async syncClock(samples=3) {
  // Select the lowest-RTT sample to minimize network-asymmetry bias.
  // This is an approximate wall-clock offset, not transport or audio delay.
  const results=[];
  for(let i=0;i<samples;i++){
   const start=Date.now();
   const response=await this.call('timeSync');
   const end=Date.now();
   const roundTripMs=end-start;
   if(Number.isFinite(response?.serverTime)&&roundTripMs>=0){
    results.push({offsetMs:response.serverTime-(start+end)/2,roundTripMs});
   }
  }
  if(!results.length)throw Error('No valid server clock samples');
  results.sort((a,b)=>a.roundTripMs-b.roundTripMs);
  const best=results[0];
  // Spread is diagnostic only: it cannot bound asymmetric one-way delay.
  const offsets=results.map(sample=>sample.offsetMs);
  return {...best,sampleCount:results.length,offsetSpreadMs:Math.round((Math.max(...offsets)-Math.min(...offsets))*10)/10};
 }
 async countIn(bpm=80,beats=4) { return this.call('countIn',{bpm,beats}); }
 async reportNetworkQuality(report) { return this.call('reportNetworkQuality',report); }
 async reportClockQuality(probeRttMs) { return this.call('reportClockQuality',{probeRttMs}); }
 async networkDashboard() { return this.call('networkDashboard'); }
 async react(emoji) { return this.call('reaction',{emoji}); }
 async startRecording(revision) { return this.call('startRecording',{consentConfirmed:true,revision}); }
 async stopRecording() { return this.call('stopRecording'); }
 async cue(message) { return this.call('cue', {message}); }
 async publish(track, section = 'Other') {
  if (!this.sendTransport) throw new Error('Not ready to publish audio');
  return this.sendTransport.produce({track, appData:{section}});
 }
 async publishMedia(track,source){
  if(!this.sendTransport||this.mediaMode==='choir-audio')throw Error('Application media transport unavailable');
  if(!['microphone','camera','screen'].includes(source)||track.kind!==(source==='microphone'?'audio':'video')||(source!=='microphone'&&this.mediaMode!=='application-video'))throw Error('Unsupported publication source');
  // Camera and presentation are separate publications; the caller must explicitly obtain each track.
  const encodings=source==='camera'?[{scaleResolutionDownBy:4,maxBitrate:150000},{scaleResolutionDownBy:2,maxBitrate:350000},{scaleResolutionDownBy:1,maxBitrate:900000}]:
                  source==='screen'?[{scaleResolutionDownBy:2,maxBitrate:350000},{scaleResolutionDownBy:1,maxBitrate:1200000}]:undefined;
  const producer=await this.sendTransport.produce({track,appData:{source},...(encodings?{encodings}:{})});
  this.ownedPublications.set(producer.id,producer);
  producer.on('transportclose',()=>this.ownedPublications.delete(producer.id));
  producer.on('trackended',()=>void this.stopPublication(producer.id).catch(error=>{this.emit('error',error);this.close();}));
  return producer;
 }
 async stopPublication(producerId){
  const producer=this.ownedPublications.get(producerId);
  if(!producer)return;
  this.ownedPublications.delete(producerId);
  try{await this.call('closeProducer',{producerId});}catch(error){this.close();throw error;}finally{producer.close();}
 }
 async setVideoQuality(producerId,spatialLayer,temporalLayer){
  const consumer=this.consumers.get(producerId);
  if(!consumer||consumer.track.kind!=='video')throw Error('Unknown video subscription');
  return this.call('setVideoQuality',{consumerId:consumer.id,spatialLayer,temporalLayer});
 }
 async subscribe({producerId, name, section,participantId,kind,source}) {
  if (this.closed || this.closedPublications.has(producerId) || this.consumers.has(producerId) || this.subscriptions.has(producerId)) return;
  if (!this.recvTransport) { this.queuedProducers.set(producerId, {producerId, name, section,participantId,kind,source}); return; }
  this.subscriptions.add(producerId);
  try {
   const info = await this.call('consume', {transportId:this.recvTransport.id, producerId, rtpCapabilities:this.device.rtpCapabilities});
   const consumer = await this.recvTransport.consume(info);
   if (this.closed||this.closedPublications.has(producerId)) { consumer.close(); return; }
   this.consumers.set(producerId, consumer);
   await this.call('resumeConsumer', {consumerId:consumer.id});
   if (!this.closed&&!this.closedPublications.has(producerId)) this.emit('track', {track:consumer.track, producerId, name, section,participantId,kind:consumer.track.kind,source});
  } finally { this.subscriptions.delete(producerId); }
 }
 close() {
  if (this.closed && !this.ws) return;
  this.closed = true;
  for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Connection closed')); }
  this.pending.clear();
  this.queuedProducers.clear();
  this.ownedPublications.clear();
  this.closedPublications.clear();
  this.subscriptions.clear();
  for (const c of this.consumers.values()) c.close();
  this.consumers.clear();
  this.priorAudioBufferCounters=null;
  this.sendTransport?.close();
  this.recvTransport?.close();
  this.ws?.close();
  this.ws = null;
 }
}
