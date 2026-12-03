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
