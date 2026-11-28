export type ChoirCoreNetworkStats = {roundTripMs:number|null;jitterMs:number|null;packetsLost:number;packetsReceived:number};
export type ChoirCoreNetworkQuality = {level:'good'|'fair'|'poor'|'unknown';lossPercent:number|null;roundTripMs:number|null;jitterMs:number|null;advice:string};
export declare function networkQuality(previous:ChoirCoreNetworkStats|null,current:ChoirCoreNetworkStats):ChoirCoreNetworkQuality;
