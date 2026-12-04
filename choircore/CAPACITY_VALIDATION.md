# ChoirCore capacity acceptance ladder

The initial browser capacity fixture is intentionally limited to five synthetic
participants on a disposable loopback-only CI deployment. It is not a production
benchmark, and the configured room ceiling is not evidence of measured capacity.

## Five-participant acceptance

Run `node test/browser-capacity.mjs` from `choir-live/app` with the existing
browser/media test dependencies installed. This fixture starts its own local
media server and Vite server, generates disposable signing keys, uses Chromium
fake microphone/camera inputs, and publishes a synthetic canvas screen from a
non-host member. No existing service, external URL or genuine credentials are
used. Five participants each publish audio and camera, producing 40 expected
remote audio/video subscriptions; the presentation adds four more. Every
subscription must receive RTP and continue receiving packets/bytes during the
four-second observation sample; video must continue decoding frames. Presentation
closure must reach the four recipients.

The output line `CHOIRCORE_CAPACITY_RESULT` records join time, aggregate received
media payload Mbps, packets and loss percentage, worst sampled jitter, measured
round-trip time, and Linux signaling/worker CPU and RSS when available. Aggregate
received bytes are a proxy for media payload delivery, not measured interface
egress (which includes protocol overhead); RTT is not one-way media latency.
The CPU figure is percent of one logical CPU, and the RSS is a sum across sampled
processes. Browser resource usage is excluded. The fixture does not claim a
long-duration reliability result or enforce performance thresholds yet.

## Staging progression

| Step | Participants | Required additional validation |
| --- | ---: | --- |
| Initial | 5 | All media paths and screen closure in CI |
| Staging A | 10 | Separate client machines, TURN and real cross-network connectivity |
| Staging B | 15 | Longer steady-state calls, server CPU/memory and interface egress |
| Staging C | 20 | Low-bandwidth participants, camera toggles, reconnect and removals |
| Staging D | 32 | Sustained mixed media, resource headroom and controlled acceptance |

Advance only after the previous step is observed and reviewed. Stop if the
service becomes unstable or measurements show insufficient headroom. Keep the
Matee production provider and participant cap unchanged until staging acceptance.
