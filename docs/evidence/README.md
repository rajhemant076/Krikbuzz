# Public benchmark evidence

## Submission release f4a071f

[Release CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/52067703096) · [Local trace](phase18c-local.json) · [Concurrent GitHub trace](phase18c-hosted.json) · [Standalone GitHub run](https://github.com/rajhemant076/Krikbuzz/actions/runs/52068361575)

Two independent tests each opened 50 WebSockets on the same public release, with 99 steady balls in common. The local run recorded 5,700 live receipts, a p95 of 289 ms, a maximum of 526 ms and zero sequence errors. All 10 reconnecting clients recovered five deliveries each. The slowest replay took 536 ms. All 100 steady deliveries had AI-labelled lines after processing, three shared AI recaps had three distinct highlights each, and the largest simulator interval was 2,154 ms.

The [overlapping GitHub run](https://github.com/rajhemant076/Krikbuzz/actions/runs/52067703083) failed the strict deadline. Its 10 late receipts affected six sockets on deliveries 23,359, 23,360, 23,362 and 23,363. The maximum was 5,020 ms. All ten frames reached the server send queue within 61 ms of generation, with zero previously buffered bytes. The PC passed all four balls. These measurements cannot identify the downstream cause. Both clients recovered all missed balls in order. The browser's HTTP catch-up path is excluded from the raw WebSocket benchmark.

Run `node docs/evidence/compare-paths.mjs 18c` to compare the paths. The strict checker is expected to reject the concurrent hosted trace. The separate GitHub run used the same deployed code, 50 clients, 100 steady balls and 10 reconnects without simultaneous local load.

## Submission checks

The [quota isolation build](https://github.com/rajhemant076/Krikbuzz/actions/runs/52067079428) passed [local acceptance](phase18b-local.json) with 5,700 live receipts, 294 ms p95, 561 ms maximum, 50 ordered replays and four shared AI recaps. All 100 steady balls from 23,123 through 23,222 had a stored AI line. The largest generation interval was 2,187 ms. A separate inspection identified an unsupported pitch description on ball 23,120. The next revision rejects that claim and related shot details.

The [first submission build](https://github.com/rajhemant076/Krikbuzz/actions/runs/52066046222) passed the hosted benchmark. Its [PC trace](phase18a-local.json) recorded 5,700 live receipts, 465 ms maximum latency and 50 ordered replays. The subsequent build separated commentary from the interactive Groq quota and added a release identifier to the health response headers.

The Ask regression uses an actual game pinned at sequence 19,810. India made 41 and Australia made 35. Both “How many runs in this match?” and “How many total runs in this game?” returned 76 including extras with the revised resolver and real Groq classification in isolation. The latest completed over returned 8 runs, the match had 6 dismissals, and T. Woods led with 22. A question containing two conflicting over selectors was refused.

During the rollout Groq rate-limited interactive requests while per-delivery commentary used the same model. In the isolated test both moderation models exhausted capacity and the API rejected messages with 503. After moving commentary to its own model the four-case Groq test passed again. The two cricket messages returned 200, direct and disguised abuse returned 422, and only the approved messages were stored and delivered. Quotas can still be exhausted. Public benchmarks use read-only traffic.

Run `node scripts/check-evidence.mjs docs/evidence/phase18a-local.json` to recompute sequence and latency checks. The one-second deadline covers live delivery. Replay time and the simulator's three-second production interval are measured separately. Render Free can sleep when idle, so active-window measurements cannot establish continuous uptime.

## Phase 17 · final replay changes

[PC trace](phase17c-local.json) · [Hosted trace](phase17c-hosted.json) · [Public acceptance](https://github.com/rajhemant076/Krikbuzz/actions/runs/51982275339)

Revision `21474f9` passed both paths. Each recorded 5,700 live receipts, 50 ordered replays and no late or uncertain receipts. Live maximums were 492 ms on the PC and 445 ms on GitHub Actions. All 82 overlapping steady balls passed on both paths. Run `node docs/evidence/compare-paths.mjs 17c` to compare the samples.

## Phase 17 · discarded ping experiment

[Experimental revision](https://github.com/rajhemant076/Krikbuzz/commit/35d5ab8c4f600708c0feb69a1de2d3eda6fdc035) · [Hosted result](https://github.com/rajhemant076/Krikbuzz/actions/runs/51981330119) · [PC trace](phase17b-local.json) · [Hosted trace](phase17b-hosted.json)

Both public clients recorded zero tagged ping frames despite passing direct integration tests. The extra server pings were removed. The hosted run passed 5,700 live receipts (414 ms max) and 50 ordered replays. The PC passed all 5,000 steady receipts (411 ms max) but failed on 122 of 5,748 total live receipts during the recovery exercise. Of those, 96 were on sockets that stayed connected. The maximum was 3,461 ms. All 52 replays arrived in order and the slowest took 4,118 ms. No sequence errors occurred. These observations cannot attribute the delay to the experiment or to a specific hop. Compare the steady windows with `node docs/evidence/compare-paths.mjs 17b`.

## Phase 17 · staggered delivery

Both Phase 16 hubs reached their send checkpoints for ball 20,238 within 37 ms. The hosted maximum on that ball was 233 ms, while the PC had 44 late or uncertain receipts. The simultaneous slowdown affected both hubs on one path. The traces cannot identify which hop caused it.

[Phase 17 application](https://github.com/rajhemant076/Krikbuzz/commit/fe48769cea5528a2748e17a97a7a9e532d7fcfd2) · [CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51979817179) · [Hosted benchmark](https://github.com/rajhemant076/Krikbuzz/actions/runs/51979817236)

The publisher and Redis subscriber now stagger groups of writes. One timer per active room limits catch-up bursts and each hub stops deliberately spacing writes after 64 ms of elapsed hub time. A following event flushes prior writes. The browser starts history recovery sooner and retries an empty read once. Browser recovery contributes no samples to the WebSocket benchmark.

Each run on December 26, 2026 used 50 connections, 100 steady balls, two hubs and 10 reconnects. Live counts include receipts during recovery. Latency includes clock uncertainty. Replay is measured separately.

| Raw traces | Live receipts | p95 | Maximum | Late or uncertain | Replayed | Slowest replay | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| [GitHub](phase17-hosted.json) | 5,700 | 252 ms | 332 ms | 0 | 50 | 810 ms | 0 |
| [PC with probes](phase17-local.json) | 5,700 | 329 ms | 396 ms | 0 | 50 | 614 ms | 0 |
| [PC without probes](phase17-repeat.json) | 5,700 | 379 ms | 1,476 ms | 2 | 50 | 581 ms | 0 |

All 85 steady balls shared by the first two runs passed on both paths. The standalone repeat failed for clients 8 and 13 on sequence 20,881. Those sends reached the pre-write checkpoint at 8 and 33 ms, but arrived with conservative upper bounds of 1,325 and 1,476 ms. The fastest of the 50 receivers had an 863 ms upper bound on that ball.

The optional [network observer](../../scripts/observe-path.ps1) ran alongside the first PC measurement. Between the estimated start of measured live traffic and the final receipt, 25 of 409 gateway probes returned no usable reply. Successful probes had a 26 ms p95. All 129 health requests succeeded, with p95 231 ms including polling overhead. [Raw observations](phase17-path.json) omit addresses. Missing ICMP replies do not prove TCP loss. The repeat ran at a different time, so these observations cannot establish causation.

Run `node docs/evidence/compare-paths.mjs 17` to compare the overlap. Run `node scripts/check-evidence.mjs docs/evidence/phase17-repeat.json` to reproduce the two deadline failures.

## Phase 16

[Measured revision](https://github.com/rajhemant076/Krikbuzz/commit/99d83bb2edf6e16ff9c504462354360b140cb003) · [CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51977706896) · [Hosted acceptance](https://github.com/rajhemant076/Krikbuzz/actions/runs/51977886910) · [Ask and real Groq moderation checks](phase16-ai.md)

On 26 December 2026 each runner measured 50 clients on the same two Render hubs, followed by 10 reconnects. Both received all 50 missed deliveries in sequence. The strict one-second deadline includes clock uncertainty and applies to live receipts only.

| Raw samples | Live receipts | p95 | Maximum | Late or uncertain | Slowest replay | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|
| [Hosted](phase16-hosted.json) | 5,700 | 232 ms | 422 ms | 0 | 814 ms | 0 |
| [PC](phase16-local.json) | 5,700 | 350 ms | 1,823 ms | 44 | 763 ms | 0 |

The PC failed the deadline on sequence 20,238. Of the 97 shared steady balls, the other 96 passed for every client on both paths. On the affected ball, both runs reached the server send checkpoint within 37 ms and all hosted clients received it within 233 ms. On the PC, 41 receipts were definitely late after that checkpoint and three were uncertain. These timings do not identify a specific network hop.

Run `node docs/evidence/compare-paths.mjs 16` for the matched comparison. Recompute the measurements with `node scripts/check-evidence.mjs docs/evidence/phase16-hosted.json` and `node scripts/check-evidence.mjs docs/evidence/phase16-local.json`. The latter reproduces the failing deadline assertion.

## Phase 14

Both releases used the same public Render URL and the same strict acceptance test. Each runner opened 50 connections across two Redis hubs, measured 100 steady balls, disconnected 10 clients, verified replay and continued live measurement. Replay time is separate from the live deadline. A conservative upper bound of 1,000 ms or more fails the test, including clock uncertainty.

| Release and raw samples | Live receipts | p95 | Maximum | Late or uncertain | Replayed | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|
| [First hosted](phase14a-hosted.json) | 5,700 | 257 ms | 570 ms | 0 | 50 | 0 |
| [First PC](phase14a-local.json) | 5,700 | 354 ms | 1,078 ms | 1 | 50 | 0 |
| [Paced hosted](phase14-hosted.json) | 5,700 | 294 ms | 499 ms | 0 | 50 | 0 |
| [Paced PC](phase14-local.json) | 5,700 | 351 ms | 412 ms | 0 | 50 | 0 |

[First release](https://github.com/rajhemant076/Krikbuzz/commit/9c36548f3312ad4238d75198ccda490b27d1490d) · [CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51973702234) · [Hosted acceptance](https://github.com/rajhemant076/Krikbuzz/actions/runs/51973702221)

The hub offers per-message deflate for score data with bounded concurrency and no context takeover. Direct tests measured smaller live and replay frames with identical JSON. Neither public runner negotiated the extension on this release. Compression cannot explain the change from Phase 13. PC client 12 received ball 19,228 within an estimated 962–1,078 ms. The upper bound failed even though the exact latency was uncertain.

[Paced release](https://github.com/rajhemant076/Krikbuzz/commit/ea1c81333df56b57950895a40e53f02a41255611) · [CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51974649828) · [Hosted acceptance](https://github.com/rajhemant076/Krikbuzz/actions/runs/51974649807)

For rooms with more than six connections per hub, the server rotates the starting peer and schedules up to five groups at eight-millisecond intervals. The last group is scheduled up to 32 ms later. The measured latency includes this wait. A following event flushes pending deliveries first.

**Both paced runs passed.** Neither negotiated compression. All 86 shared steady balls (19,432–19,517) met the deadline on both paths. The PC's maximum spread between peers after accounting for dispatch was 77 ms across those balls, compared with 880 ms in the first run's 89 shared balls. Hosted p95 increased from 257 to 294 ms. The comparison is observational. Network conditions varied and the measurements cannot isolate pacing's contribution or guarantee future delivery.

All 10 reconnects per runner recovered every missed delivery in order. The slowest complete replay took 540 ms on the PC and 1,046 ms on GitHub. The one-second test covers live receipts. Both hosted jobs also checked stored AI commentary for every steady delivery.

To reproduce from the four raw bundles, run the following from the repository root. The last command intentionally reproduces the one uncertain receipt on the first PC run.

```sh
node docs/evidence/compare-paths.mjs 14
node docs/evidence/compare-paths.mjs 14a
node scripts/check-evidence.mjs docs/evidence/phase14-local.json
node scripts/check-evidence.mjs docs/evidence/phase14-hosted.json
node scripts/check-evidence.mjs docs/evidence/phase14a-hosted.json
node scripts/check-evidence.mjs docs/evidence/phase14a-local.json
```

## Phase 13

On December 26, 2026 the [GitHub runner](https://github.com/rajhemant076/Krikbuzz/actions/runs/51971612367) and the local PC measured [the same Render release](https://github.com/rajhemant076/Krikbuzz/commit/f21d0239387407099756639a1847c140fc078325) on two independent network paths. Both used 50 clients split evenly between the same two hubs, 100 steady balls and 10 reconnects. Live counts include deliveries during the recovery exercise. Replays are separate. The strict limit uses the upper clock bound and counts uncertainty as failure.

| Raw evidence | Live receipts | p95 | Maximum | Late or uncertain | Replayed | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|
| [GitHub Actions](phase13-hosted.json) | 5,700 | 207 ms | 399 ms | 0 | 50 | 0 |
| [PC](phase13-local.json) | 5,741 | 399 ms | 2,675 ms | 19 | 59 | 0 |

**The PC failed the deadline.** Eleven receipts took at least a second after the send checkpoint even at the lower clock bound. Eight were uncertain. The 19 exceptions affected 12 sockets. Both runners saw at most 205 ms from creation to the send checkpoint and zero queued bytes at that point. The longest PC event-loop stall was 59 ms.

**Matched comparison.** The steady windows shared sequences 18,701–18,792. All 50 clients met the target on both paths for 81 of 92 balls. For the other 11 balls only the PC had exceptions. On each ball we compared the largest and smallest receipt time minus that socket's send checkpoint. This spread cancels a fixed clock offset. Its p95 was 1,021 ms on the PC and 25 ms on GitHub. The respective maxima were 1,849 and 163 ms. Six shared balls had a spread of at least one second on the PC.

This points to variation after dispatch on individual connections. A second local network was unavailable, so the test cannot isolate the PC, Wi-Fi, ISP, routing or proxy behavior. The browser now checks history sooner following delayed arrivals. Both benchmarks use raw WebSockets and exclude that recovery feature. The drop from 216 to 19 local exceptions cannot be attributed to the browser change.

Run these from the repository root. The comparison checks the hub IDs, revisions and shared creation timestamps and recomputes spreads. The last command reproduces the failed one-second assertion after verifying the raw counts.

```sh
node docs/evidence/compare-paths.mjs
node scripts/check-evidence.mjs docs/evidence/phase13-hosted.json
node scripts/check-evidence.mjs docs/evidence/phase13-local.json
```

## Phase 12

The [deployed revision](https://github.com/rajhemant076/Krikbuzz/commit/3ce7eebf9806d28488d4c407a02e833e00c88770) passed [integration CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51911058083) and [hosted acceptance](https://github.com/rajhemant076/Krikbuzz/actions/runs/51911058131). The local run **failed** the one-second requirement. Both tested the public Render URL on December 26, 2026 with 50 simultaneous sockets, 100 steady balls and 10 reconnects each. Live totals include additional deliveries during recovery. Replay is checked separately for order and completeness.

| Run | Live receipts | p95 | p99 | Max | Late or uncertain | Replayed | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Hosted summary](phase12-hosted.json) | 5,700 | 269 ms | 311 ms | 484 ms | 0 | 50 | 0 |
| [Local raw evidence](phase12-local.json) | 5,749 | 844 ms | 1,460 ms | 3,648 ms | 216 | 51 | 0 |

Latency uses the conservative upper clock bound. Of the 216 local exceptions, 113 were at least one second even at the lower bound. For 110 of those, the interval from just before the WebSocket send to receipt alone took at least one second. The other 103 exceptions have uncertain deadline status. The slowest reconnect took 1,050 ms hosted and 1,363 ms locally.

Both runs used the same two Redis hubs. Time from ball creation to the send checkpoint peaked at 102 ms hosted and 101 ms locally. Neither observed queued bytes at that checkpoint or recorded runner stalls. Across the shared sequences 18,010–18,109, 70 of 4,949 local live receipts took at least a second after that checkpoint. Every hosted receipt in that range passed. The checkpoint precedes the socket write. These results cannot distinguish socket flushing, Render's proxy, the network and client scheduling. They do not establish a universal one-second guarantee or explain earlier uninstrumented runs.

The simulator now writes each ball and its related state in fewer database calls. Hubs share concurrent replay queries and start Redis publication before local fan-out. The browser also requests history once for an overdue ball. Neither benchmark uses that browser fallback. For further diagnosis, compare the same release from a second local network while collecting simultaneous hosted samples.

Run `node scripts/check-evidence.mjs docs/evidence/phase12-local.json` to recompute the local results. It verifies the sequence and timing data and then intentionally exits nonzero on the 216 exceptions. The hosted summary comes from the workflow notice. Its raw samples are in the linked Actions artifact for 90 days.

## Phase 11

The [application revision](https://github.com/rajhemant076/Krikbuzz/commit/15b3674d27ddaba4e94da19e659f2301c6d71a60) passed [integration CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51908491046). The [GitHub benchmark](https://github.com/rajhemant076/Krikbuzz/actions/runs/51908491057) passed the one-second bound. Two measurements from the local machine failed it. Each used 50 clients and 10 reconnects. The first local run overlapped the hosted run and public browser checks.

| Run | Live receipts | p95 | Max | Late or uncertain | Replayed | Sequence errors |
|---|---:|---:|---:|---:|---:|---:|
| [Hosted summary](phase11-hosted.json) | 5,700 | 248 ms | 887 ms | 0 | 50 | 0 |
| [Local overlap](phase11-overlap.json) | 5,700 | 363 ms | 1,808 ms | 5 | 50 | 0 |
| [Local standalone](phase11-standalone.json) | 5,749 | 1,026 ms | 5,569 ms | 296 | 51 | 0 |

The two commands below recompute timing and replay from the local bundles. Each exits nonzero at the latency assertion. The hosted summary comes directly from the workflow. Its raw samples are in that run's GitHub artifact.

~~~sh
node scripts/check-evidence.mjs docs/evidence/phase11-overlap.json
node scripts/check-evidence.mjs docs/evidence/phase11-standalone.json
~~~

In the standalone run, even the lower clock bound puts 255 receipts at or above one second. All 50 clients were late on sequences 17481, 17499 and 17500. One health probe took 3,822 ms. The longest interval between stored balls in the window was 2,196 ms. These measurements cannot separate server, transport and runner delays. Keep the one-second threshold and compare simultaneous runs from independent networks with per-hub enqueue timestamps to locate the delay.

## Phase 10

Both runs measured the [public Render service](https://krikbuzz-live-vtsz.onrender.com) at [8a6ca0b](https://github.com/rajhemant076/Krikbuzz/commit/8a6ca0b8b1438b135aeb9377e1f57615545d1bfd). They overlapped. Each independently measured 50 clients over 100 consecutive deliveries, then disconnected and reconnected ten clients.

| Runner | Hub split | Live receipts | Maximum live latency | Late | Replayed |
|---|---|---|---|---|---|
| [Local bundle](phase10-evidence.json) | 26 / 24 | 5,700 | 806 ms | 0 | 50 |
| [Hosted summary](phase10-hosted.json) | 25 / 25 | 5,700 | 639 ms | 0 | 50 |

From the repository root, use Node 24 to recompute the local sequence, clock uncertainty, latency and replay checks without contacting the service.

~~~sh
node scripts/check-evidence.mjs docs/evidence/phase10-evidence.json
~~~

The [GitHub Actions run](https://github.com/rajhemant076/Krikbuzz/actions/runs/51906049792) published the hosted summary and archived its own raw measurements. Only the local file here includes raw timings. Hub distribution and shared recap counts are recorded by the live runner. The offline verifier checks delivery timing and ordering. These measurements apply to active traffic, including network and clock uncertainty, and exclude UI rendering.

The [integration run](https://github.com/rajhemant076/Krikbuzz/actions/runs/51906049750) supplies both PostgreSQL and Redis. For a new local run, set TEST_DATABASE_URL and TEST_REDIS_URL to disposable test services and run npm test. Without these variables Vitest skips integration tests. Never use a production database for this step.
