# Reproduce the Phase 10 results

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
