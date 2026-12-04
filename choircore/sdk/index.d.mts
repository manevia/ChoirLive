export type ChoirCoreEvent = 'track' | 'trackClosed' | 'reaction' | 'participantList' | 'mediaFailed' | 'mediaInterrupted' | 'mediaRestored' | 'recordingState' | 'cue' | 'countIn' | 'disconnected' | 'error';
export type ChoirCoreTrackInfo = {
  track: MediaStreamTrack;
  producerId: string;
  name: string;
  section: string;
};
export type ChoirCoreParticipant = {id:string;name:string;role:'singer'|'conductor'|'engineer';section:string};
export type ChoirCoreParticipantList = {participants:ChoirCoreParticipant[]};
export type ChoirCoreReaction = {emoji:string;from:string;role:string};
export type ChoirCoreRecordingState = {active:boolean;by:string;own:boolean;reason:string;revision:number};
export type ChoirCoreTrackClosed = { producerId: string };
export type ChoirCoreJoinOptions = {
  room: string;
  name: string;
  secret: string;
  role?: string;
  section?: string;
  token?: never;
} | { room: string; token: string; name?: never; secret?: never; role?: never; section?: never };
export declare class ChoirCoreClient {
  constructor(url: string, options?: { timeoutMs?: number });
  on(event: 'track', cb: (event: ChoirCoreTrackInfo) => void): () => void;
  on(event: 'trackClosed', cb: (event: ChoirCoreTrackClosed) => void): () => void;
  on(event: 'reaction', cb: (event: ChoirCoreReaction) => void): () => void;
  on(event: 'participantList', cb: (event: ChoirCoreParticipantList) => void): () => void;
  on(event: 'mediaFailed' | 'mediaInterrupted' | 'mediaRestored', cb: (event: {direction:'send'|'receive'}) => void): () => void;
  on(event: 'recordingState', cb: (event: ChoirCoreRecordingState) => void): () => void;
  on(event: 'cue', cb: (event: { message: string }) => void): () => void;
  on(event: 'countIn', cb: (event: {kind:'countIn';beats:4;bpm:number;startsAt:number;from:string}) => void): () => void;
  on(event: 'disconnected', cb: () => void): () => void;
  on(event: 'error', cb: (error: unknown) => void): () => void;
  connect(options: ChoirCoreJoinOptions): Promise<void>;
  react(emoji:string):Promise<unknown>;
  startRecording(revision:number):Promise<unknown>;
  stopRecording():Promise<unknown>;
  cue(message: string): Promise<unknown>;
  syncClock(samples?: number):Promise<{offsetMs:number;roundTripMs:number;sampleCount:number;offsetSpreadMs:number}>;
  countIn(bpm?:number,beats?:number):Promise<{startsAt:number;beats:number;bpm:number}>;
  reportNetworkQuality(report:{level:string;roundTripMs:number|null;jitterMs:number|null;lossPercent:number|null;bufferDelayMs:number|null}):Promise<{ok:boolean}>;
  reportClockQuality(probeRttMs:number):Promise<{ok:boolean}>;
  networkDashboard():Promise<{observedAt:number;participants:Array<{id:string;name:string;role:string;section:string;quality?:{level:string;roundTripMs?:number;jitterMs?:number;lossPercent?:number;bufferDelayMs?:number;updatedAt:number}|null;clockQuality?:{probeRttMs:number;updatedAt:number}|null}>}>;
  getNetworkStats(): Promise<{roundTripMs: number | null; jitterMs: number | null; packetsLost: number; packetsReceived: number;bufferDelayMs:number|null}>;
  publish(track: MediaStreamTrack, section?: string): Promise<unknown>;
  close(): void;
}
