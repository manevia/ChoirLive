# Phase 2 — Advanced Choir Rehearsal Synchronization

## First production-safe increment (implemented in source, not deployed)
- Authenticated `timeSync` request uses ChoirCore's server wall clock after rehearsal join. The client samples three request round trips and selects the lowest-latency midpoint estimate; the UI displays probe RTT and estimated clock offset. This does **not** measure mouth-to-ear latency or eliminate the effects of asymmetric networks.
- A connected **conductor only** may request a four-beat count-in at 40–220 BPM. The server chooses a start time 4 seconds ahead of its current clock and broadcasts the same absolute timestamp to all connected choir roles. A three-second request throttle limits repeated cues.
- Each client independently displays a visual countdown, beats 1–4 and **GO** based on its current server offset estimate. Sync is recalibrated every 30 seconds. This is *guidance* for participants—not sample-synchronous transmission, guaranteed ensemble singing, or audio mixing.
- Existing singer/conductor roles, invite tokens, media ports, recordings, persistent accounts, current audio modes and transports are unchanged. The feature adds signaling actions and a visual UI, without database migrations.

## Next increment: Conductor network dashboard (implemented in GitHub, not deployed)
- Each joined participant periodically reports coarse quality indicators from the existing browser WebRTC statistics (estimated RTT, jitter, and interval packet-loss percentage); the clock panel reports probe RTT every 30 seconds.
- A connected conductor can view room members' latest diagnostic snapshot with an explicit stale-data indicator. Singers are denied the dashboard action. Reports are session-scoped in memory, never added to the SQLite account database or persistent rehearsal history.
- Reports do **not** include device identifiers, IP addresses, microphone content, audio recordings, or exact local clock offsets. Clock-probe RTT does not prove simultaneous beat display or acoustic alignment.
- The UI labels missing measurements as unavailable and advises treating stale readings cautiously. Network grading is heuristic; it must not be used to automatically mute or remove performers.
- Controlled deployment order is backend first, same data volume preserved, then frontend. Test on two separate phones/networks and confirm dashboard access is limited to conductors.

## Next increment: Optional local audio cues and clock stability (implemented in GitHub, not deployed)
- The time-sync SDK now samples five clock probes. Besides the lowest-RTT estimate it reports the *spread* of observed offsets. Offset spread is a consistency indicator, **not** a guaranteed bound on one-way network delay, browser rendering time, or musical synchronization.
- Each connected participant may opt in to four local electronic click sounds accompanying the visual count-in. The browser requires a direct user gesture to enable Web Audio. Audio is disabled by default and may be switched off immediately.
- The click sounds are generated entirely on the participant's device using small oscillator pulses. Nothing is added to outgoing microphone streams or recorded by this feature, though open speakers can still be picked up acoustically by a nearby microphone.
- Sounds are scheduled against the local AudioContext clock and estimated server offset; stale clock estimates, excessive probe RTT, and late cue arrival suppress the optional sounds while preserving visual cues. Mobile background throttling and Bluetooth/audio output latency remain uncorrected.
- Recommended use: **headphones** and two-device testing at 80 BPM. This is a metronome/count-in cue, not an automatic fix for simultaneous remote singing.

## Next increment: receive audio-buffer measurement (implemented in GitHub, not deployed)
- WebRTC inbound-audio statistics provide cumulative `jitterBufferDelay` (seconds) and `jitterBufferEmittedCount`. The SDK uses differences between consecutive samples to estimate **mean jitter-buffer time per emitted audio frame in the interval**, in milliseconds.
- When a browser lacks these counters, no audio frames have been emitted, or cumulative counters reset, the metric is displayed as unavailable, not guessed.
- Each participant reports only a bounded numeric receive-buffer estimate with the other quality readings, scoped to its authenticated rehearsal. The conductor-only dashboard labels it **Receive buffer** separately from RTT, network jitter and packet loss.
- This is **one component** of received audio latency. It does not include microphone acquisition, capture processing, send buffering, network transit, server forwarding, device playback buffering, Bluetooth latency or acoustic propagation. It must not be presented as an end-to-end synchronization claim.
- The calculation has explicit unit tests for consecutive samples, no samples, resets and malformed values. Deployment remains gated on full CI and operational backup/rehearsal checks.

## Acceptance requirements
1. CI passes: SDK types, frontend, backend, two Docker builds, network and browser media checks.
2. Confirm live choir rehearsal is finished; preserve the verified SQLite backup and the existing `choircore-accounts:/app/data` mount.
3. Update **ChoirCore Media** only, verify health, original account counts and the same volume. Then update **ChoirLive Web** only, verifying its health check.
4. Test two phones on separate networks with 80 BPM. Confirm only the conductor can start the count-in and each participant sees the same numbered beat progression (subject to clock and render jitter).
5. Test packet loss/rejoin, mobile browser background/foreground, speakerphone vs headphones, and a 10+ participant rehearsal. Do not promise synchronized group singing without independently measuring actual acoustic delay.

## Next Phase 2 milestones (not implemented)
- Per-user network offset confidence and stale-clock warning; real-time packet-loss/latency dashboard for conductor.
- Optional local reference track and timed practice accompaniment using Web Audio scheduling, with user-gesture and device-output checks.
- Measured end-to-end microphone/speaker calibration, compensation controls, section-based monitoring and recording alignment, with explicit opt-in and safe fallbacks.
- Distributed rehearsal test matrix: mobile/desktop, Wi-Fi/cellular, variable jitter, TURN fallbacks, regional connections and security/load tests.

**No automatically applied latency compensation or promise of globally simultaneous singing.** True live musical coordination requires carefully controlled latency and objective end-to-end measurements.
