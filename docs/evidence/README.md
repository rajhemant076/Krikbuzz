# Public benchmark evidence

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
