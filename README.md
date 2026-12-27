# Krikbuzz Live

[Open the live demo](https://krikbuzz-live-vtsz.onrender.com) · [Public load test](https://github.com/rajhemant076/Krikbuzz/actions/workflows/live.yml)

The React match centre, Express API and WebSocket share one port. The India vs Australia demo starts automatically. PostgreSQL stores users, predictions, approved chat, commentary, the current score, simulator state, push subscriptions and every delivery. Signed-in fans can chat, predict, ask questions by typing or voice, and opt into wicket push alerts in supported browsers. The client saves the public score, up to 12 recent deliveries and their contiguous sequence together in local storage.

## Offline scorecard

1. Open the [live app](https://krikbuzz-live-vtsz.onrender.com) online. Wait for a delivery and **Offline scorecard enabled** near the footer.
2. Use **Install app** when offered, the browser install menu, or Safari's Share → Add to Home Screen. Open the installed app online once so its browser profile has a saved score.
3. Close the app, switch on airplane mode and reopen it. Check the saved score, legal deliveries, recording time and sequence. Restore connectivity to replay missed balls before resuming live updates.

The production build creates a versioned service worker for public assets only. It never caches API responses, tokens, chat or private predictions. Signing out or refreshing clears the in-memory account session. Clearing site data removes the offline score. Updates take effect after closing older tabs. Use HTTPS or localhost. Run `node scripts/offline.mjs https://krikbuzz-live-vtsz.onrender.com` with Playwright installed to exercise a full browser restart and reconnect.

The public site still uses [Render Free](https://render.com/docs/free), which can suspend simulation after inactivity. The [Oracle VM deployment guide](deploy/README.md) covers a separate continuously running setup, backups and a 16-minute idle cadence check. The VM configuration does not migrate the live database or provision resources.

[50-client results and raw timing evidence](docs/evidence/README.md) · [Walkthrough and architecture](docs/phase6.md)

See the [submission evidence](docs/evidence/README.md) for raw traces, the [standalone 50-client benchmark](https://github.com/rajhemant076/Krikbuzz/actions/runs/52068361575) and the paired 100-connection exercise. The latter passed on the PC and recorded ten late receipts on GitHub. Both paths replayed every missed ball in order.

## Judge walkthrough

1. Open the demo and wait for **Connected**. Compare the sequence on two devices. Take one offline for several deliveries, reconnect and check the ordered history.
2. Create a fan account. Pick the next over, watch it lock on the opening delivery and check the leaderboard after six legal balls. Exact picks earn 10 points and adjacent picks earn 3.
3. Try **Who is the top scorer?**, **How many runs in this match?** and **What will the final score be?** The match total includes both innings and extras. The current score shows the batting innings. Future scores are refused.
4. Open an innings recap for three highlights. Try fan chat and the offline scorecard below. Voice recognition and wicket notifications depend on browser support and permissions.

Fresh AI commentary and recaps use validated placeholders. During provider outages the server can reuse a previously validated model template or editorial ordering with current facts. If neither is available it displays the scorebook fallback while retrying. Commentary uses a separate Groq model (`GROQ_COMMENTARY_MODEL`, default `qwen/qwen3.8-27b`) so a commentary model cooldown does not pause interactive chat moderation or questions. Provider-wide limits can still apply.

## Realtime recovery and diagnostics

A hub shares concurrent history queries for the same match, cursor and page size. Each subscriber controls its ordered cursor and socket backpressure. For rooms larger than six sockets per process, the two hubs stagger writes relative to publication. Each hub schedules at most eight groups and stops adding deliberate delay after 64 ms.

The browser checks history after 2.2–2.275 seconds of delivery silence on the two-second demo. If the last arrival was unusually late compared with the fastest of the last 12, the browser advances this check by the excess delay, leaving at least 250 ms. It retries an empty response once after 250 ms and cancels obsolete requests when the cursor advances. Both sources share a contiguous cursor. The ten-second socket watchdog still reconnects if only HTTP is working. The benchmark measures WebSocket receipts alone.

Use the --timing option in the dual-hub benchmark to request X-Delivery-Timing on upgrade. Normal messages remain unchanged. The optional timing object records post-commit publication, hub dispatch, time just before the WebSocket send call, queued bytes and delivery path. A history read has no publication timestamp. These timestamps use the two workers' shared host clock. Receiver timestamps use the original 14-probe clock bounds. After-enqueue time includes socket writes, proxies, network transit and receiver scheduling. The runner samples its own event loop every 50 ms and records timer overruns of at least 25 ms. No stage is subtracted from the acceptance latency. Every live receipt must still have an upper bound below 1,000 ms. The runner only measures WebSocket frames and never uses the browser's HTTP recovery.

## Questions to try

During the chase, compare “How many boundaries has the batting team hit?” with “How many boundaries in the match?” The first uses the batting side's current innings. The second includes both sides. “How many runs did India score?” selects India's innings. “How many sixes has the top scorer hit?” compares batter runs excluding extras, then counts sixes separately for each joint leader. The server refuses ambiguous or conflicting scopes.

The commentary worker reads only earlier deliveries of the same game, innings and over when adding streaks or completed-over totals. A wide counts toward the total and breaks a dot-ball streak. A delayed job cannot use a later ball to describe an earlier event.

## Private opening picks and commentary

The authenticated leaderboard response includes an optional X-Pending-Opener JSON header. Only the owner can recover a pending pick for the following game. The array still ranks the current game. The public WebSocket frame excludes private picks. After a reload, sign in again to restore the receipt.

Each delivery gets its own model-written commentary line with that ball's facts. The server validates the draft, appends over endings, streaks, chase requirements, milestones and results from stored deliveries, and keeps a deterministic line while retrying outages. Innings recaps use a separate per-innings model call that returns a prose summary and three grounded highlights, with fresh statistics computed from stored deliveries and a deterministic Scorebook fallback.

## Two WebSocket hubs and innings recaps

The public service runs two Node workers behind one URL on one free Render container. The workers have separate memory and WebSocket connections. They share a host, so a container failure affects both. The [hosted acceptance run](https://github.com/rajhemant076/Krikbuzz/actions/runs/51644453086) on revision `79392ec` split 50 clients evenly. All received three matching AI recaps. The run measured 5,700 live receipts with a p95 of 204 ms, p99 of 218 ms and maximum of 754 ms. Ten reconnects recovered 50 balls in order. The slowest reconnect took 806 ms.

To reproduce, configure the database and auth secret below. Set `REDIS_URL` to a private Redis or Valkey URL, `HUB_WORKERS=2` and `GROQ_API_KEY` in the server environment. Use a separate `REDIS_CHANNEL` per environment sharing a broker. The default channel is `krikbuzz:v1`. Render stores these settings on the web service. For a fresh render.yaml deployment, supply an existing private Redis or Valkey connection URL in the same region and a Groq key at creation. The Blueprint starts two workers. Existing services retain manually configured secret values. Keep the broker private. With neither Redis nor HUB_WORKERS set, local development uses one process.

Each worker attempts the next delivery under the same PostgreSQL match lock and due-time check. Only the winner commits. It starts publishing to Redis before iterating local sockets. The other worker ignores its own messages and uses the same ordered delivery cursor for peer notifications and replay. A 250 ms database check catches unpublished balls. Redis also carries approved chat, public leaderboard refresh signals, commentary and recaps. Those events can be missed during a broker outage. Reconnecting reloads recent chat and recaps. PostgreSQL coordinates chat attempts and shared one-minute counters for authentication (30 per IP) and Ask (15 per account). A worker restart or Redis outage does not reset them.

After an innings ends, open **3 highlights** above the match views. The last two completed innings are available, including across demo loops. A transaction queues one recap per match, game and innings. Workers claim jobs with PostgreSQL row locks, a 20-second lease and an attempt number to fence stale writes. For each job Groq returns a prose `summary` and exactly three `highlights` built only from allowed placeholders. The summary must include `{team}`, `{result}` and `{score}`; each highlight must be one sentence drawn from a different stat category (batting, over, boundaries, extras, dots or wicket). The server computes all names, runs and statistics from stored deliveries, checks placeholders, digits, capitalisation, number words and cricket claims, and fills the prose locally. An invalid or unavailable draft produces a deterministic **Scorebook** fallback. Both workers share a request reservation and honor Retry-After for summaries. Pending jobs back off and retry with the model configured, even after a restart; a stored fallback is upgraded when an AI recap later succeeds. Each `innings_summary` frame has `gameNo`, `innings`, `through`, `source`, `summary` and exactly three `highlights`. It never advances the ball cursor.

For local integration tests export `TEST_DATABASE_URL` and `TEST_REDIS_URL` before running the verification commands below. The browser test starts independent servers on ports 3199 and 3200. For a public run use the following commands. The dual check requires two different X-Hub-Id values, X-Fanout set to redis and a matching live AI recap on every client.

~~~sh
npm run test:live -- --url https://krikbuzz-live-vtsz.onrender.com --dual --timing --clients 50 --balls 100 --revision <deployed-commit>
node scripts/check-evidence.mjs
~~~

On a phone, follow the latest six deliveries from left to right on the scoreboard. The feed below shows the newest ball first. Choose **Pause feed** to hold the current deliveries while the score continues. **Resume feed** jumps to the latest window. Use **Predict & leaderboard** to skip the feed. Keyboard users can press Tab then Enter to skip the header. Match info includes a control for screen-reader score announcements.

[Roadmap](PROJECT-PLAN.md) · [OpenAPI](docs/openapi.json) · [Examples](tests/fixtures.json) · [Contract tests](tests/contract.test.ts)

## Run locally

Install Node 24 and PostgreSQL. Create a dedicated empty database with a role allowed to create tables. Copy .env.example to .env and replace DATABASE_URL with your connection string. Use URL-encoded credentials. Set JWT_SECRET to a private random key generated with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set the same secret in the container or deployment environment. Keep .env out of Git.

~~~sh
npm ci
npm run dev
~~~

Open http://127.0.0.1:3000. The development server uses Vite middleware. Refresh after frontend edits. For the production path use the following commands instead.

~~~sh
npm run build
npm start
~~~

Startup runs pending SQL files from migrations in name order under a transaction and advisory lock. Applied filenames are tracked in schema_migrations. Add new files for changes. Use npm run migrate to run migrations separately.

### This Windows workspace

A separate development cluster has been initialized under .local/db. Its URL is already in the ignored .env file. It listens only on 127.0.0.1 port 55438, independent of the default PostgreSQL service. Run from the project directory as the same Windows user. Do not use this local cluster in production.

~~~powershell
pg_ctl -D .local/db status
# Only if stopped
pg_ctl -D .local/db -l .local/postgres.log -o "-p 55438 -h 127.0.0.1" start
# When finished with local development
pg_ctl -D .local/db stop
~~~

## Accounts and access

Viewing the match is public. Choose Sign in → Create account to register a fan. Enter a name, email and an 8–128 character password. The browser holds the one-hour token in memory. Refreshing or signing out clears it locally. The API checks the current database role on every protected request. Signup and login share a local 30-attempt per minute IP limit. On Render the app trusts one proxy hop for this limit. Elsewhere it uses the socket address.

To provision an admin, supply ADMIN_EMAIL and ADMIN_PASSWORD through private environment variables, optionally ADMIN_NAME, and run `npm run seed:admin` in a development checkout or `node dist/server/seed-admin.js` inside the built container with runtime secrets injected. Clear provisioning credentials afterwards. The command creates a new user and refuses existing emails. No default admin credentials are shipped. Sign in and open the account menu to start or resume the demo.

## Scoring and simulation

Each game has two innings of up to 30 legal balls. The simulator models singles, doubles, triples, boundaries, dots, bowled wickets, one-run wides and no-balls. The next legal delivery after a no-ball is a free hit. The engine also accepts bat runs on no-balls. Run-outs, byes, reviews and additional extras are outside this simulator. The player names are fictional.

A row lock protects the next due time and sequence. The writer inserts a ball and updates the snapshot in one transaction, then publishes to local sockets. Each delivery carries the post-ball state. Both innings close at ten wickets or the over limit. The chase also closes when the target is reached. The closing score stays visible until the next delivery. Game numbers increment while the match ID and sequence stream persist across loops and restarts. Local development defaults to one process; set `REDIS_URL` and `HUB_WORKERS=2` to run two workers behind one URL with shared PostgreSQL rate limits.

## Wicket notifications

Sign in and use **Wicket alerts** under Match info to subscribe this browser to demo wicket notifications. The browser asks for notification permission, fetches the VAPID public key from `GET /api/push/key`, creates a PushSubscription through the service worker, and registers it with `POST /api/push/subscribe` using the bearer token. Turning alerts off calls `DELETE /api/push/subscribe` with the endpoint and unsubscribes the browser. The toggle reports unsupported browsers, blocked permissions, key mismatch and server errors with accessible status text.

VAPID keys come from `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and optional `VAPID_SUBJECT`, or are derived deterministically from `JWT_SECRET` when the key pair is blank. Set both keys or neither. Rotating `JWT_SECRET` while deriving keys invalidates existing browser subscriptions. The server accepts only HTTPS push endpoints from known browser push services (FCM, Mozilla, Apple and Windows WNS) on default ports, upserts one row per endpoint, and caps an account at ten devices, dropping the oldest. Subscribe and unsubscribe share a 30 requests per minute per-user limit. After a committed wicket in the running demo, the server sends a best-effort Web Push notification (`Wicket! <batter> b <bowler>` plus score and available commentary context) without blocking delivery; gone endpoints (404/410) are pruned and transient failures increment a counter. The service worker displays notifications and focuses an existing same-origin window or opens the app. Push delivery is best-effort and depends on browser push services and stored subscriptions.

## Verify

~~~sh
npm run lint
npm run build
npm test
# With TEST_DATABASE_URL set, after building
node scripts/restart.mjs
# With the app running in a second terminal
npm run smoke
npx playwright install chromium
node scripts/accounts.mjs
node scripts/browser.mjs
node scripts/accessibility.mjs
node scripts/offline.mjs
node scripts/features.mjs
~~~

Set TEST_DATABASE_URL to a **test** PostgreSQL database to enable the database test. It creates and drops a uniquely named test schema. CI enables this test automatically. On Windows with Edge installed use `$env:BROWSER_CHANNEL='msedge'` before the browser script to use Edge instead of installing Chromium. Browser screenshots go into test-results. `scripts/features.mjs` starts a production server against a temporary schema and uses a fake SpeechRecognition and PushManager to check the wicket-alert toggle and voice Ask states without sending real notifications or audio.

| Endpoint | Behavior |
|---|---|
| GET /api/health | Exact liveness response `{"status":"ok"}` |
| GET /api/matches | Array with demo and current snapshot |
| GET /api/matches/demo/balls?since=0 | All deliveries after the cursor in ascending order. |
| /ws?matchId=demo&since=0 | Replay then stream committed JSON deliveries. |
| POST /api/auth/signup | Send email, password and name. Returns token and user. |
| POST /api/auth/login | Send email and password. Returns token and user. |
| POST /api/matches/demo/simulate | Send Authorization: Bearer <token> as admin. Repeated calls preserve the current game. |
| POST /api/matches/demo/predictions | Fan bearer token and JSON such as `{"innings":1,"over":2,"bucket":"6-10"}`. |
| GET /api/matches/demo/leaderboard | Public game ranks. A bearer token adds only your own pick history to your row. |
| POST /api/matches/demo/chat | Bearer token and `{"text":"What a finish!"}`. Approved messages persist. |
| POST /api/matches/demo/ask | Bearer token and `{"question":"Who is the top scorer?"}`. Returns `{"answer":"..."}`. |
| GET /api/push/key | Public VAPID application server key for Web Push. `Cache-Control: no-store`. |
| POST /api/push/subscribe | Bearer token and `{"subscription":{...},"matchId":"demo"}`. Registers one endpoint per account, up to ten devices. |
| DELETE /api/push/subscribe | Bearer token and `{"endpoint":"https://..."}`. Removes only the caller's own subscription. |

For a different deployment use `npm run smoke -- https://your-host.example`. The smoke test checks health, demo, history and the WebSocket handshake. It does not certify one-second delivery or load capacity.

OpenAPI uses {id} for the same path parameter as Express :id. Test fixtures are synthetic and never seed live scores.

## Fan chat and AI

Set GROQ_API_KEY privately in the server environment. The optional GROQ_MODEL defaults to openai/gpt-oss-20b. GROQ_SUMMARY_MODEL defaults to openai/gpt-oss-120b to isolate summary traffic. Organization limits still apply. Keep credentials out of the browser, Git and test fixtures. The API sends message text, questions, anonymized delivery clauses or summary candidates with simulated player names and scores to Groq. Approved chat is public. Never include secrets in a chat or question.

- Fan chat accepts 1–400 characters. A per-user rolling window allows five valid attempts across tabs in ten seconds. Excess requests return 429. Explicit abuse or a blocking model verdict returns 422. Missing, invalid or timed-out moderation returns 503 and nothing is published. Approved messages are sent only to the room for that match. Reconnects receive up to 40 recent messages. Clients merge by message ID.
- Ask accepts up to 280 characters and 15 questions per account per minute. In browsers that expose `SpeechRecognition` or `webkitSpeechRecognition`, the voice button listens for a question, shows interim and final transcripts in the input, auto-submits the final transcript through the same Ask API, and supports manual stop and clear microphone or network errors. The browser's speech service handles audio; Krikbuzz receives only the transcript as a normal question. The server recognizes a bounded set of questions and uses the model for intent classification. Names, numbers and ties come from saved deliveries through X-Answer-Seq. The model never writes SQL or provides the final statistics. Top scorers and boundary counts default to this game. Scores, wickets, run rate, over totals and the last ball default to this innings. Unsupported questions receive a refusal. Common questions can still be answered without a provider.
- Each delivery starts with a factual line. A job inserted in the ball transaction runs asynchronously after commit and asks the model for one fresh line about that delivery using only allowed placeholders. The server validates placeholders, rejects raw digits, unsupported number words, invented capitals or names, and false cricket claims, then fills names and values locally and appends verified over, streak, chase and result notes. Invalid drafts fall back to a deterministic line, retry with per-job backoff capped at five minutes, and may recover a previously verified legacy template when available. Validated historical templates remain read-only recovery data; new lines are not saved as reusable templates. The AI badge appears only for model-backed lines. Migration 008 also queues historical deliveries with event data. A provider outage can delay AI coverage. Only recent replacements are broadcast.
- Ask uses a bounded cricket vocabulary to reject unknown names and unsupported innings before model classification. Previous games are out of scope. Required run rate uses remaining runs and legal deliveries in an active chase. It is distinct from the current scoring rate. Boundaries count fours and sixes. Unrecognized phrasing may receive a refusal. No answer uses a number supplied by the language model.
- WebSocket frames of type chat, chat_history, commentary and leaderboard never advance the ball cursor. The commentary frame uses ballSeq to identify the line to replace.

The two-browser test in scripts/accounts.mjs uses an isolated database and a test-only Groq response fixture. Production starts without this fixture. For real moderation, run `npm run test:groq` with a private `GROQ_API_KEY` and a loopback PostgreSQL `TEST_DATABASE_URL` (defaults to `DATABASE_URL`). The check sends four synthetic messages to Groq, verifies HTTP 200 and 422 responses, and checks that only approved messages reach storage and the WebSocket. It uses a temporary schema and a local API with Redis disabled. This opt-in test consumes provider quota and runs separately from CI.

Ask treats “latest over”, “previous over” and “last over” as the last completed over. “Current over” includes deliveries so far. Match-wide wicket questions count dismissals across both innings of the pinned game. A named team or innings narrows that scope.

## Predictions and leaderboard

Sign in as a fan, choose a runs range for the indicated over and press **Lock prediction**. Your submission is final. Innings and overs are one-based. The first delivery locks the over even if it is a wide or no-ball. The final over opens predictions for the first over of the next innings or game. Early finishes open that window immediately. The next game is labelled explicitly and does not affect the current standings.

Both writers lock the same match row. The server rechecks the latest committed delivery and then inserts under a unique match/game/innings/over/user constraint. HTTP 409 indicates an unavailable over, duplicate pick or stale optional X-Game-No header. The browser sends the target game number in this header. Without it the server derives the target game under the lock.

The sixth legal delivery settles pending picks in the delivery transaction. The sum includes extras. The buckets are 0-5, 6-10 and 11+. Exact picks earn 10, adjacent picks earn 3, and opposite picks earn 0. Incomplete and unplayed overs are void. Ranks use the sum across both innings with shared positions on ties. A separate WebSocket message with type `leaderboard`, gameNo and public rows updates standings. It never advances the delivery cursor or contains private picks.

With TEST_DATABASE_URL configured, the integration tests cover duplicate requests, closed targets, retrying settlement, ties, voids, multiple sockets and game resets. The browser account script uses a fresh schema and two browser contexts to check that the guest sees the award without seeing private picks.

## Reconnect and delivery guarantees

On first open the browser reads the current snapshot and recent history. After network loss it shows the stale score and retries with exponential backoff and jitter. Going online triggers an immediate retry. Ten seconds of demo silence also triggers recovery. A sequence gap closes the socket without advancing the saved cursor. A fresh snapshot replaces a cached cursor ahead of the server.

The server sends an X-Replay-Through upgrade header with the committed head at handshake. For each connection a single reader fills all positions after the cursor up to that head in batches of 128. During replay notifications only increase the target sequence. The reader sends every sequence in order, then transitions to direct delivery. A shared check every 250 ms catches missed notifications and handshake races. Each socket has a 256 KiB write buffer threshold, a five-second drain deadline and 15-second ping checks. An invalid cursor is rejected at upgrade, with 409 for a future sequence.

## Repeat the public test

The [Phase 6 hosted run](https://github.com/rajhemant076/Krikbuzz/actions/runs/51640655309) passed with 50 clients, 5,700 live receipts, a 308 ms maximum and 50 replayed balls. Two Windows runs missed the live target or timed out. See [all three measurements and limitations](docs/phase6.md#public-benchmark). Run `node scripts/check-evidence.mjs` after a complete run to recompute the results offline.

### Public results · 23 December 2026

Both runs used [the deployed build](https://github.com/rajhemant076/Krikbuzz/commit/bc9e69f07d4b34af86d19a566846f6db35275f14) in Singapore. The runners overlapped. Each opened its own 50 secure sockets to the public Render domain, checked 5,000 live pairs in steady state, and measured a further 700 live pairs during recovery and follow-up. Each recovered all 50 missed deliveries from 10 reconnecting clients. No sequence errors, late or uncertain live measurements were observed in either completed run.

| Runner | Steady sequences | p50 | p95 | p99 | Max live | Slowest reconnect through replay |
|---|---|---:|---:|---:|---:|---:|
| [Windows client](docs/evidence/phase3.json) | 268–367 | 163 ms | 283 ms | 299 ms | 305 ms | 896 ms |
| [GitHub Actions](https://github.com/rajhemant076/Krikbuzz/actions/runs/51272325421) | 267–366 | 197 ms | 204 ms | 230 ms | 400 ms | 1,029 ms |

The live columns include clock uncertainty. The last column includes opening a fresh TLS connection and replaying the whole backlog, outside the live threshold. Two preliminary Windows attempts failed during connection setup. The final Windows run used a staged start with limited setup retries enabled, and required none. No retries are allowed during measured live traffic. [Raw Windows timing samples](docs/evidence/phase3-raw.json) include warm-up events. Filter to sequences 268 through 382 inclusive and exclude replay events for the live percentiles. The independent workflow retained its own measurements as a run artifact.

Free hosting can sleep after inactivity. Render lists January 22, 2027 at 06:55 UTC as the expiration of this free database. Export or migrate the data before then. The tests cover active connections and do not establish cold-start times or universal network guarantees.

### Run procedure

Run against a stable deployment you control, with no code releases in progress.

~~~sh
npm run test:live -- --url https://krikbuzz-live-vtsz.onrender.com --clients 50 --balls 100 --revision <deployed-commit>
~~~

The runner staggers handshakes and records any setup retries. The observation window starts after all clients connect and finish initial replay. Every socket must receive every ball in order for 100 successive deliveries. Then 10 clients disconnect for at least five balls while 40 stay online. The returning clients resume from their last sequence. The runner compares sequences and creation times with HTTP history, observes at least 10 more live balls and fails on any unexpected disconnect. The replay boundary separates historical recovery time from live latency.

For each health probe, the server timestamp must fall between local request start and receipt of response headers after clock correction. The runner intersects 14 offset intervals from before and after the run, with 1 ms allowance for timestamp rounding. Assuming stable relative clocks, the largest feasible server-minus-client offset gives a conservative upper bound on receipt time minus creation time. Conflicting clock intervals or a live upper bound of 1,000 ms or more fail the test. Measurements end at the WebSocket message handler before UI rendering. They cover a single network path and an active service.

Run node scripts/check-evidence.mjs test-results/evidence.json to validate the latest complete bundle. The default command also prefers this bundle. The runner publishes report.json and measurements.json for compatibility. An incomplete run leaves its own incomplete-*.json diagnostics and preserves the last completed run. Check the revision, start time and exit status before relying on any result. Legacy committed evidence still uses a pair prefix such as docs/evidence/phase3. The hosted workflow archives these files and publishes a summary. The workflow revision identifies the runner source. Compare Render deployment history to confirm the actual app revision. GitHub Actions also supports a manual run from the Actions tab.

## Deployment

The deployment unit is one long-running Node container with the built UI and API. No static-only host or separate frontend deployment is required.

1. For a local container rehearsal start Docker, set POSTGRES_PASSWORD to a randomly generated URL-safe value in the shell, then run `docker compose up --build`. Stop any other process using port 3000 first. Compose uses its own persistent database volume. Use `docker compose down` to stop it.
2. For a public release connect your Git repository to an always-on Docker web service and provision a managed PostgreSQL database in the same region. Select the repository root and Dockerfile. Use a dedicated database role and configure the provider's database URL, verified TLS settings and CA as appropriate. Store DATABASE_URL as a runtime secret. Never include the local .env file or .local directory in the image.
3. The container binds 0.0.0.0 and uses the host's PORT or 3000. For a non-container deployment set HOST=0.0.0.0, run npm ci with dev dependencies installed, npm run build and npm start. Use one instance initially.
4. Terminate HTTPS at the host, forward WebSocket upgrades at /ws with the query string and response headers intact, and allow idle connections beyond the 15-second ping interval. Set the liveness path to /api/health. Check /api/matches separately for database availability.
5. Run the remote smoke command, open the public link on a phone and verify Connected, new deliveries and Scorecard. Record the deployment URL, Git revision and results in the release notes.
6. For rollback redeploy the previous compatible image. Back up the database before schema changes. Do not delete the persistent volume to revert a release.

CI runs lint, build, tests with a database, Docker image build and browser checks on pushes and pull requests. Publishing requires a chosen hosting account and repository. No remote deployment or paid resources are created by these files.
