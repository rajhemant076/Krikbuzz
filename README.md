# Krikbuzz Live

[Watch India vs Australia](https://krikbuzz-live-production-9d18a1a7.up.railway.app) · [Architecture & walkthrough](ARCHITECTURE.md) · [OpenAPI](docs/openapi.json) · [CI](https://github.com/rajhemant076/Krikbuzz/actions/workflows/ci.yml) · [Live acceptance](https://github.com/rajhemant076/Krikbuzz/actions/workflows/live.yml)

A mobile-first cricket match centre with a looping five-over simulation, next-over predictions and a scorecard you can reopen offline. Check the live feed without signing in. The players and deliveries are simulated.

## Try it in three minutes

1. Open the Railway link in a private window. Wait for **Connected** and watch the delivery number advance. Open **Scorecard** and compare the runs, wickets and legal deliveries with the feed.
2. Choose **Sign in → Create account**. Make a fan account, pick a runs bucket and watch the leaderboard after the over. Open chat and **Ask the match**. Try “Who is the top scorer?” and “What will the final score be?” The second question should be refused.
3. Look for **3 highlights** after an innings. To test the offline bonus, open the app online in a regular browser profile and wait for **Offline scorecard enabled**. Close the tab, go offline, reopen the same URL and compare the saved sequence. Reconnect to see it advance. Clearing site data removes the snapshot.

## Feature status

| Requirement | Implementation and verification |
| --- | --- |
| M1 · Auth and roles | Argon2id passwords, one-hour bearer tokens, server role checks. Signup creates fans only. [Auth tests](tests/auth.test.ts) |
| M2 · Scoreboard | Durable sequence across games. Wides and no-balls add extras without advancing overs. [Engine](server/cricket.ts) and [transaction tests](tests/simulator.test.ts) |
| M3 · Live replay | Ordered WebSocket delivery, reconnect cursors, database repair and shared history reads. [Race tests](tests/live.test.ts) and [public measurements](#public-verification) |
| M4 · Predictions | One pick per fan and over. First delivery locks the over. Exact bucket earns 10, adjacent earns 3, otherwise 0. [Tests](tests/predictions.test.ts) |
| M5 · Chat | Per-match fan-out, five attempts per account per rolling ten seconds, HTTP 429 for excess and 422 for abuse. If moderation is unavailable, 503 prevents publishing. [Tests](tests/chat.test.ts) |
| M6 · AI | Non-blocking delivery commentary and supported scorebook questions. Provider limits can leave fallback text. [Commentary tests](tests/commentary.test.ts) and [scope tests](tests/ask.test.ts) |
| M7 · UX | Mobile layout, loading, retry and empty states, focus handling and accessible score updates. [Browser checks](scripts/accessibility.mjs) |
| G1 · Two hubs | Two Node processes in one Railway container with Redis Pub/Sub. [Relay](tests/relay.test.ts) and [failover](tests/failover.test.ts) |
| G2 · Innings | Summary plus three highlights, with scorebook fallback and retries. [Tests](tests/recap.test.ts) |
| Bonus | [Offline PWA](scripts/offline.mjs) verified on Railway. [Voice input](client/Conversation.tsx) and [wicket alerts](server/push.ts) require browser support and opt-in. Real-device speech and push delivery are not claimed by the offline test. |

## Setup

Install Node.js 24, npm and PostgreSQL. Create an empty database owned by the app role. Redis is optional locally. Run from the repository root.

```sh
npm ci
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

On Windows use `Copy-Item .env.example .env`. Set `DATABASE_URL` to your PostgreSQL connection URL and use the generated value for `JWT_SECRET` in the private `.env`. Add `GROQ_API_KEY` for live AI and chat moderation. The score and simulator work without it. [Environment template](.env.example) lists model overrides, optional VAPID keys and broker settings.

```sh
npm run migrate
npm run dev
```

Open [localhost:3000](http://127.0.0.1:3000). For a production build stop the dev server, run `npm run build` and then `npm start`. Startup also applies pending migrations. Service workers require HTTPS or localhost. To run both hubs set `HUB_WORKERS=2`, a private `REDIS_URL` and a distinct `REDIS_CHANNEL` per environment.

### Test logins

- **Public guest** — no account required for live scores, recent balls, leaderboard, recaps or the offline scorecard.
- **Public fan** — create a unique account with a display name, email and password of 8–128 characters. Sign in again with that email and password. No shared public password or admin token is distributed.
- **Local fan and admin** — after building, run `node --env-file=.env scripts/test-logins.mjs` with a dedicated development DB at `127.0.0.1` and no URL query parameters. It prints fresh email/password pairs to your terminal once. Test both via login. Only the admin can start simulation. For a privately managed admin use `npm run seed:admin` with private `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables.

## Required interface

All POST bodies are JSON. Protected requests use `Authorization: Bearer <token>`. The demo ID is `demo`. [Contract tests](tests/contract.test.ts) use [fixtures](tests/fixtures.json).

| Request | Body or result |
| --- | --- |
| GET /api/health | `{"status":"ok"}` |
| POST /api/auth/signup | `{email,password,name}` → `{token,user}` |
| POST /api/auth/login | `{email,password}` → `{token,user}` |
| GET /api/matches | Match snapshots including lastSeq and predictionTarget |
| GET /api/matches/:id/balls?since=&lt;seq&gt; | `{"balls":[...]}` for all subsequent sequences |
| WS /ws?matchId=&lt;id&gt;&since=&lt;seq&gt; | JSON messages with `type:"ball"` and increasing integer `seq`. Other event types do not advance the cursor |
| POST /api/matches/:id/predictions | Fan, `{innings,over,bucket}` with `0-5`, `6-10` or `11+` |
| GET /api/matches/:id/leaderboard | Public rankings |
| POST /api/matches/:id/chat | Signed in, `{text}` |
| POST /api/matches/:id/ask | Signed in, `{question}` → `{answer}` |
| POST /api/matches/:id/simulate | Admin only, idempotent start |

## AI usage log

| Use | Provider and limits |
| --- | --- |
| Development | OpenAI Codex assisted with solution design, implementation, tests, debugging, deployment and documentation. The source, isolated tests and benchmark traces are available for review. |
| Commentary | [Groq](server/ai.ts) drafts phrasing asynchronously. [Worker](server/commentary.ts) validates facts and placeholders. Validated AI templates, including ones derived from earlier simulated deliveries, can be reused with current ball facts. An AI label does not imply a fresh model request per ball. A scorebook line appears immediately while work is pending. |
| Ask | Groq classifies intent. [Server code](server/ask.ts) resolves the scope, calculates facts from PostgreSQL and refuses unsupported requests. Recognized local queries can still work during provider outages. |
| Moderation | Groq reviews submitted chat before storage and broadcast. A backup model handles rate limits. No unreviewed message is published. |
| Innings | [Recap worker](server/recap.ts) validates model text and fills computed facts. Reusable plans and retry backoff reduce quota pressure. |

Do not submit private text to chat or Ask. Those inputs may be sent to Groq. Tokens remain in memory. The offline snapshot contains only the public match and recent balls.

## Tests

Export `TEST_DATABASE_URL` pointing to a dedicated PostgreSQL test database with schema creation rights and `TEST_REDIS_URL` for a test Redis instance. Without them integration tests can skip. Use an isolated local environment for account and feature tests.

```sh
npm run lint
npm run build
npm test
npx playwright install chromium
node scripts/restart.mjs
node scripts/accounts.mjs
```

With the local production build running, use `npm run smoke`, `node scripts/browser.mjs`, `node scripts/accessibility.mjs`, `node scripts/offline.mjs` and `node scripts/features.mjs`. The optional `npm run test:groq` sends synthetic moderation cases to Groq using a local test database and consumes provider quota. [CI configuration](.github/workflows/ci.yml) includes the Docker build and browser suite.

## Public verification

```sh
node scripts/guest.mjs https://krikbuzz-live-production-9d18a1a7.up.railway.app
node scripts/offline.mjs https://krikbuzz-live-production-9d18a1a7.up.railway.app
npm run test:live -- --url https://krikbuzz-live-production-9d18a1a7.up.railway.app --dual --timing --clients 50 --balls 100
node scripts/check-evidence.mjs test-results/evidence.json
```

The [Railway release CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/52144690421) passed. A clean Edge session saw the score advance at 360 and 1280 pixels and passed scorecard keyboard and axe checks. A fresh profile reopened offline at sequence 18173 and resumed from that cursor. The first 500 deliveries replayed in order with the same content fingerprint before and after archival.

[27 December 2026 public run](https://github.com/rajhemant076/Krikbuzz/actions/runs/52144690513) · [Raw measurements](docs/evidence/railway-284a1be.json) · [Release 284a1be](https://github.com/rajhemant076/Krikbuzz/commit/284a1be3aa05184b156947399a43350aac5fb3e5)

| Measurement | Result |
| --- | --- |
| Live sockets | 50, split 25/25 across two hubs |
| Steady window | 100 deliveries × 50 fans, 5,000 receipts |
| All live receipts including the reconnect exercise | 5,700, zero at or above one second |
| Latency upper bounds | p50 303 ms, p95 337 ms, p99 357 ms, maximum 532 ms |
| Recovery | 10 reconnects, 50 replayed deliveries, zero sequence errors, worst recovery 869 ms |
| AI and cadence checks | All 100 steady deliveries passed persisted AI commentary and generation interval checks. Three AI recaps reached all 50 clients |

Recalculate with `node scripts/check-evidence.mjs docs/evidence/railway-284a1be.json`. These results describe one measured network path and window. An [earlier Railway run](https://github.com/rajhemant076/Krikbuzz/actions/runs/52136251759) had four late or uncertain receipts.

## Hosting

Railway serves the [release branch](https://github.com/rajhemant076/Krikbuzz/tree/deploy/railway-free) with PostgreSQL and loopback Redis. The [launcher](deploy/railway.sh) enables verified compression of older games. See [architecture](ARCHITECTURE.md) for replay, storage and scale limits. The [Render backup](https://krikbuzz-live-vtsz.onrender.com) is an independent demo and may cold-start. Free hosting depends on remaining usage and storage allowances. [Earlier Render traces](docs/evidence/README.md) describe separate deployments.
