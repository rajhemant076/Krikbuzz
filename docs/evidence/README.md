# Public benchmark evidence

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
