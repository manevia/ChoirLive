# End-to-end audio calibration — controlled measurement protocol

This is an **offline diagnostic**, not an automatic live latency-compensation feature. It makes no changes to ChoirCore media, accounts, network routing, databases, or production containers.

## What is actually measured
Record **two synchronized audio channels on the same recording interface and clock**:
- **Left / channel 1:** the original electrical reference signal injected into the *sender* audio input path.
- **Right / channel 2:** the *receiver's* actual output (for example, headphone output via suitable attenuator/interface) or an acoustic microphone capturing the receiving loudspeaker.

The two channels must be recorded simultaneously by **one multichannel interface**, even when the sender and receiver are on different devices and networks. This avoids attempting to subtract unsynchronized computer clocks. A stereo file assembled from independent recordings is **not valid**. Route reference and measurement channels so the reference marker is present only once and receiver signal cannot leak directly into the reference input.

Choose a short, distinctive broadband marker (about 40 ms); do not use music or a periodic metronome click, which can generate ambiguous correlation peaks. Record at least 3 seconds, with the marker at least 1 second before the recording ends; keep the sender's dry reference and the receiver's wet return in separate stereo channels.

The analyzer finds the loudest reference segment, cross-correlates it with subsequent output samples, and reports the best positive offset and normalized match. **The result includes the physical path actually wired** (or the acoustic speaker-to-microphone interval, if that is what you capture). It must not be labeled universal microphone-to-ear delay unless both endpoints and routing correspond to the real musician path. The measurement does not isolate which device/network stage caused the delay.

## Usage
```bash
node tools/audio-loopback-calibration.mjs stereo-capture.wav
node --test test/audio-loopback-calibration.test.mjs
```
Input is standard stereo 16-bit PCM RIFF/WAV, 8–192 kHz. Left channel is the reference; right channel is measured output. The marker must be strong and have a recognizable match within 1000 ms. Failed or low-confidence matches raise errors instead of returning fictional delay numbers.

## Safety and acceptance
1. Use non-recording rehearsal/test rooms, authorized participants, and consent for any microphone capture.
2. Start with **wired audio** on two separate devices, then separately test Wi-Fi, cellular and TURN; mark Bluetooth as a distinct higher-delay category.
3. Test at least 20 marker transmissions per configuration; report median, p95, minimum, maximum, failure count, sample rate and exact equipment/route used. Do not interpret a single good measurement as proof of rehearsal synchronization.
4. Repeat with 2, 5 and 10+ simultaneous singers where infrastructure allows. Listen for echo, clipping, dropouts, drift, feedback and phase issues.
5. Keep receive jitter-buffer delay, WebRTC RTT, packet loss, and physical-path loopback results **separately labeled** in any dashboard.
6. Do not activate auto-compensation, change persistent data, deploy or promise near-zero latency based on this utility. Review CI, rehearsal status, existing backups and both application health checks before any later production release.

## Repeated-trial summary (implemented on development branch)
Use a **separate synchronized stereo capture file per transmission** to obtain a repeatable performance profile:

```bash
node tools/audio-calibration-report.mjs recordings/trial-*.wav
node --test test/audio-loopback-calibration.test.mjs test/audio-calibration-report.test.mjs
```

The report produces successful trial count, failed trial count with reasons, minimum, median, interpolated p95, maximum, and per-trial delay/correlation. It flags the minimum 20 **valid** trial recommendation; that flag does not itself authorize production release. Statistics are not fabricated if all trials fail. Record equipment, cable length, interface and browser versions, mobile/desktop, network type, codec, server location, room participant count and any acoustic route separately for reproducibility. Trial recordings contain audio: store and share them only with consent; do not commit recordings to GitHub. Report numbers must be labeled *measured physical-path latency* and never confused with receive-buffer telemetry or globally synchronized group performance.

## Repeatable session manifest workflow (development branch)

Store recorded WAV files locally, not in GitHub. Create a `session.json` beside them:

```json
{
  "sessionId": "choircore_test_001",
  "capturedAt": "2026-12-03T13:00:00Z",
  "route": "sender electrical input to receiver headphone output",
  "senderDevice": "Laptop with wired interface",
  "receiverDevice": "Phone with wired output",
  "recordingInterface": "One stereo synchronous audio interface",
  "network": "wifi",
  "participantCount": 2,
  "consentConfirmed": true,
  "notes": "Unrecorded rehearsal room; agreed test signals only",
  "recordings": ["trial01.wav", "trial02.wav"]
}
```

Run `node tools/audio-calibration-session.mjs /path/to/session.json > /path/to/session-report.json`.
The command generates session metadata, measured latency distribution, failures, SHA-256 fingerprints of input files, and cautions; it does not upload recordings. The recordings array should include 20 or more valid trials for a useful baseline. The metadata is supplied by the operator, not automatically verified. Do not share the report publicly if its manually entered device or session details identify participants. Failed files are preserved as failures, rather than discarded from the count. Only one simultaneous two-channel audio recording can support an individual measurement; separate independent recordings cannot be aligned later merely by matching timestamps.

## Offline technician-facing workbench

Open `tools/audio-calibration-workbench.html` directly in a browser on the technician's computer. No web server, cloud login or network access is required. The workbench is deliberately **not** embedded in the public ChoirLive or ChoirCore application.

1. Enter the calibration session ID, capture time, sender/receiver equipment, network, physical signal route, participant count and local WAV filenames.
2. Check recording consent only after obtaining it; click **Save session.json**. The manifest downloads locally.
3. Move the manifest to the same directory as the two-channel WAV captures and run the documented local Node.js session analysis command.
4. In the workbench, use **Choose a generated session-report.json** to review failure counts, median, P95, min/max and individual trial results.
5. No audio or JSON is uploaded. Avoid sharing identifying session reports publicly.

Recording files must use relative paths below the session manifest directory. This is a local safety restriction, not a substitute for file-system sandboxing or secure capture storage. Test whether actual measured delay and reliability are suitable for rehearsal; a completed local report does not authorize production deployment or prove globally synchronized singing.

## Cross-session comparison for conductor review (development branch)

After collecting several independent physical-path calibration sessions, compare their JSON reports locally:

```bash
node tools/audio-calibration-compare.mjs test-a/session-report.json test-b/session-report.json > comparison.json
```

The comparison includes per-session trial counts, failures, measured median/P95/min/max and aggregated summaries grouped by **network + participant count + exact physical route**. The aggregation uses individual valid delay measurements, not a mean of per-session medians. It rejects inconsistent supplied trial counts and percentile values and does not invent delay statistics for sessions with no valid measurements.

Different sender/receiver models, audio interfaces, codecs, conditions, and other route variables may still confound comparisons even within one group. Treat these as descriptive testing results, not causal estimates of network effects or evidence of live ensemble synchronization. Review the operator's setup and raw captured data under appropriate consent and access controls before relying on results.

These are local technician/conductor review artifacts only. No production dashboard integration, server uploads, persistent rehearsal history, or automatic compensation is introduced by this increment.

## Offline visual comparison (development branch)

The visualization is `tools/audio-calibration-comparison.html`. Open it locally in a browser after generating `comparison.json` with the CLI. Load that JSON using the file picker. The dashboard displays separately grouped physical-path measurements by network, singer count and route, with median and P95 delay bars, valid/failed counts and individual session rows. It does not request network access or upload recordings. Grouped statistics are calculated by the CLI from individual trials; the viewer reads the prepared result and validates basic structure. Neither independently verifies the wiring/consent of the captured audio nor determines whether singers were musically synchronized. Different routes, devices and codecs must not be interpreted as pure network-effect comparisons.

For real rehearsal decisions, keep a signed technician checklist of physical equipment, consenting participants, trial count, capture method and any observed dropouts alongside the exported comparison. Keep the production conductor dashboard unchanged until independent end-to-end calibration has been performed and reviewed.
