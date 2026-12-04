# ChoirCore — Physical Two-Device Calibration Field Protocol

**Status:** Test instructions only. No real recording, deployment, or claim of measured latency is supplied here.

## Equipment and safety
Use two consenting devices, two separate networks when practical, and **one** stereo/multichannel capture interface with a shared sampling clock. Prepare an appropriate line-level splitter/attenuator to capture the original injected reference on the left channel and the actual remote receiver output on the right. Protect line inputs from headphone-amplifier levels; do not connect headphone or speaker outputs directly into a microphone input without safe attenuation/isolation. If using an acoustic microphone for the receiver, keep speakers at safe levels, avoid feedback, and record the microphone's distance because acoustic propagation contributes to the measurement.

**Do not use speakers near open singer microphones during rehearsals.** Never send unexpected loud markers to singers; start muted, confirm monitoring levels, and use a dedicated consenting test room.

## Make a repeatable test marker
Run:
```bash
node tools/audio-calibration-marker.mjs choircore-reference.wav
```
This creates a **three-second, mono, 16-kHz, 16-bit PCM** WAV with a single low-level broadband marker beginning at 0.5 seconds. The default peak amplitude is limited to 20% digital full scale. The generator refuses to overwrite an existing output file. Do not assume a digital peak limit ensures safe headphone volume: set hardware playback gain low.

## Capture procedure
1. Confirm conductor and singer are in an authorized non-production test rehearsal with explicit informed consent for the test signal and recordings.
2. Record one stereo synchronized PCM16 WAV file containing dry reference on channel 1 and its received return on channel 2. They must originate from a **single recorder/sample clock**; two independently timestamped files are not equivalent.
3. Play the reference marker into the singer/send-side signal path. Verify that the receiver obtains the signal from the normal ChoirCore route, not direct electrical leakage.
4. Capture at least three seconds per trial (more if routing introduces substantial timing uncertainty), ensuring the reference marker is early enough to leave one second of following data and the received marker falls within 1000 ms.
5. Run `node tools/audio-loopback-calibration.mjs trial01.wav` for a first check. If the signal is rejected, inspect gain, acoustic leakage, format, clipping, codecs and suppression/echo-cancellation settings. Never manually invent a delay value for rejected captures.
6. Repeat **at least 20 successful independent transmissions** per comparable setup. Save each to a separate `trialNN.wav`; do not use repeated timestamps from the same audio file as independent trials.
7. Create session manifest with `tools/audio-calibration-workbench.html` and run `node tools/audio-calibration-session.mjs session.json > session-report.json`.
8. Separately test two participants, five participants and ten or more participants where feasible; test wired first, then Wi-Fi/cellular/TURN and Bluetooth routes in separately labeled sessions.
9. Use `node tools/audio-calibration-compare.mjs session-report-a.json session-report-b.json > comparison.json` and open `tools/audio-calibration-comparison.html` for offline visual review.

## Field record for each configuration
- Consent and test operator
- Date, device types, OS and browser versions, ChoirCore build/commit
- Sender input route and receiver output route; interface model, cable/attenuator setup, mic distance
- Network type(s), connectivity and approximate geography, TURN/direct paths where known
- Choir size, codecs/audio processing settings where known, and any known packet loss
- Number of attempts, valid delays, failures, median, P95, min and max measured milliseconds
- Audible dropout, echo, feedback, clipping and drift observations
- File integrity hashes and any environmental differences across sessions

A measured physical-path delay is not automatically an independent estimate of mouth-to-ear time, nor a proof of sample-accurate synchronized singing. The calibration analyzer currently requires a **single isolated distinctive marker** with a matching return; multipath echoes, multiple repeating markers, changed playback speed, resampling, signal suppression, and altered audio processing may complicate correlation. Any real acceptance criteria must be determined after independent physical measurements.

## Deployment gate
No deployment, compensation policy, live conductor telemetry integration or production account changes until authorized reviewers inspect actual recordings, repeat-trial statistics, routing details, rehearsal quality and the existing backup and service-health checks.
