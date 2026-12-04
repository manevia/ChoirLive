const mediaKinds=Object.freeze({microphone:'audio',camera:'video',screen:'video'});
export function selectPublicationSource({application,videoEnabled,role,kind,source,occupied=[]}){
 if(role==='engineer')throw Error('Engineers are receive-only');
 const selected=source===undefined&&kind==='audio'?'microphone':source;
 if(!application&&(kind!=='audio'||selected!=='microphone'))throw Error('Audio only');
 if(!videoEnabled&&kind!=='audio')throw Error('Video unavailable');
 if(typeof selected!=='string'||!Object.hasOwn(mediaKinds,selected)||mediaKinds[selected]!==kind)throw Error('Invalid publication source');
 if(occupied.includes(selected))throw Error('Publication source already in use');
 return selected;
}
export function preferredVideoLayers(spatialLayer,temporalLayer){
 if(!Number.isInteger(spatialLayer)||spatialLayer<0||spatialLayer>2||
    (temporalLayer!==undefined&&(!Number.isInteger(temporalLayer)||temporalLayer<0||temporalLayer>2)))throw Error('Invalid video quality layer');
 return {spatialLayer,...(temporalLayer===undefined?{}:{temporalLayer})};
}
