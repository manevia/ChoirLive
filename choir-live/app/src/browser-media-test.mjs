import { ChoirCoreClient } from '../../../choircore/sdk/index.mjs';
const tracks = [];
let client;
let microphone;
let producer;
const log = [];
const videoSources=new Map();
window.choirMediaTest = {
  ready: true,
  get events() { return [...log]; },
  get receivedTrackCount() { return tracks.filter(t => t.readyState === 'live').length; },
  get publishedTrackId() { return producer?.id || null; },
  async join({url, room, name, secret, token, role='singer', publish=false}) {
    client = new ChoirCoreClient(url, {timeoutMs:18000});
    client.on('track', ({track, producerId,source,participantId}) => {
      tracks.push(track);
      log.push({event:'track', producerId, kind:track.kind,source,participantId});
    });
    client.on('trackClosed', ({producerId}) => log.push({event:'trackClosed',producerId}));
    client.on('error', error => log.push({event:'error', message:String(error)}));
    client.on('disconnected', () => log.push({event:'disconnected'}));
    await client.connect(token===undefined?{room,name,secret,role,section:'Alto'}:{room,token});
    log.push({event:'joined',role});
    if (publish) {
      microphone = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      producer = await client.publish(microphone.getAudioTracks()[0], 'Alto');
      log.push({event:'published',id:producer.id});
    }
    return true;
  },
  async publishMic() {
    if (producer) throw new Error('Microphone already published');
    microphone = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
    producer = await client.publish(microphone.getAudioTracks()[0], 'Alto');
    log.push({event:'published',id:producer.id});
    return producer.id;
  },
  async publishVideo(source) {
    let track,interval,stream;
    if(source==='camera'){
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:640,height:480}});
      track=stream.getVideoTracks()[0];
    }else if(source==='screen'){
      // Synthetic canvas only: do not capture a real user's display in CI.
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
      const context=canvas.getContext('2d');let frame=0;
      interval=setInterval(()=>{context.fillStyle=frame++%2?'#225577':'#885533';context.fillRect(0,0,640,360);context.fillStyle='white';context.fillText('Synthetic presentation '+frame,20,30);},100);
      stream=canvas.captureStream(10);track=stream.getVideoTracks()[0];
    }else throw Error('Invalid fixture source');
    try{
      const publication=await client.publishMedia(track,source);
      videoSources.set(publication.id,{stream,interval});return publication.id;
    }catch(error){clearInterval(interval);stream?.getTracks().forEach(t=>t.stop());throw error;}
  },
  async stopVideo(id){
    await client.stopPublication(id);
    const fixture=videoSources.get(id);clearInterval(fixture?.interval);fixture?.stream.getTracks().forEach(t=>t.stop());videoSources.delete(id);
  },
  async videoPackets(id){
    const consumer=client.consumers.get(id);if(!consumer)return 0;
    const report=await consumer.getStats();let packets=0;
    for(const value of report.values())if(value.type==='inbound-rtp'&&(value.kind==='video'||value.mediaType==='video'))packets+=value.packetsReceived||0;
    return packets;
  },
  async quality(id,layer){return client.setVideoQuality(id,layer);},
  async stats() { return client.getNetworkStats(); },
  async leave() {
    for(const [id,fixture] of videoSources){clearInterval(fixture.interval);fixture.stream.getTracks().forEach(t=>t.stop());videoSources.delete(id);}
    producer?.close();
    microphone?.getTracks().forEach(t=>t.stop());
    client?.close();
  }
};
