# Krikbuzz Live | Solo delivery plan

## 1. Problem analysis

A fan opens demo on a phone, sees the correct score immediately, watches each delivery arrive, loses signal and comes back to a complete feed. Predictions must close fairly even during a network delay. Chat and AI should make the match engaging while the score keeps moving through a slow model call or an outage.

**The core engineering problem is agreement on what happened and when.** Use one durable order of deliveries for the score, replay, prediction cutoffs and AI evidence. Build the first end-to-end slice from simulator to phone before building out the other tabs.

### Scope and evidence of success

| Area | Acceptance evidence |
|---|---|
| M1 · 10 points | Signup and login return the agreed shape. Missing or invalid credentials fail protected actions. A fan cannot promote themselves or run the simulator. A seeded admin can. |
| M2 · 12 | Public demo runs continuously, gap between deliveries at most 3 seconds including restarts of the match loop. Every delivery persists. Independently calculated fixtures agree after each ball, innings change and loop. |
| M3 · 20 | On the deployed link, all 50 connected clients receive every measured live ball within 1,000 ms. Zero missing, duplicate or reversed sequences. Reconnects replay the exact missed range before new traffic. |
| M4 · 15 | Concurrent submissions create one prediction. The first delivery locks the over. All nine bucket combinations score correctly. Retrying settlement never adds points twice. Connected fans see ranks update without refreshing. |
| M5 · 10 | A message reaches only its match after approval. The sixth attempt in a rolling 10 seconds is throttled. Abuse returns 422 and never appears in chat history or broadcasts. |
| M6 · 18 | One visible commentary line per ball, with a measured model success rate and separate fallback count. Every factual answer matches data at a recorded sequence. Unsupported questions get a refusal. A stalled model leaves M3 passing. |
| Engineering and M7 · 15 | Automated contract, unit, database, browser and live-load tests. Usable at 360 px and desktop, keyboard navigation and screen-reader checks. Reproducible setup, deployment notes and reviewable commits. |

The first release covers M1–M7. Then build G1 and G2 in order. For the +30 bonus, ship one working offline PWA scorecard. Exclude real feed licensing, payments, odds, social graphs, training a model, native apps, push and voice. Design for growth, but claim only the load actually tested.

### Decisions to document before coding

These are proposed defaults wherever the brief is silent. A supplied evaluator fixture takes precedence.

- Public reads and ball socket. Bearer token for predictions, chat, ask and simulate. Signup always creates a fan. Provision admin separately. Use 401 for absent or invalid credentials and 403 for insufficient role.
- Use two short innings of five overs per demo game, with early finishes on a successful chase or ten wickets. Generate a delivery every 2 seconds with no intermission. Keep match ID demo and a single increasing sequence starting at 1 across games and process restarts. Internally increment game_no, reset game scores and ranks, and retain prior balls. Display game and innings boundaries in history.
- Use one-based innings and over numbers in predictions. Display overs as completed overs plus legal balls in the current over. The next target is over 1 before play, then the following over in the same innings. Close the form when no next over exists. Expose the target in the match snapshot. A wide or no-ball starts the over for locking purposes. Count extras in over runs. Void unfinished overs and targets never played. Score 10 for exact, 3 for adjacent in either direction, 0 otherwise. Share tied ranks and order tied rows by user ID.
- The prediction body has no game identifier. Scope it to the active game at server acceptance. Clear stale forms on loop, never queue offline submissions, and allow an optional game-version header for the first-party UI. A delayed bare request matching a later game's target is inherently ambiguous.
- Treat simulate as an idempotent admin start/resume command. Auto-start demo on boot. Never create a competing timer. Confirm semantics if a grader expects a single step.
- Measure from server creation of a delivery before persistence to receipt of the complete frame. Track rendering separately. The one-second test applies to connected clients under measured network conditions. A disconnected device needs replay. An absolute guarantee across arbitrary mobile networks is impossible.
- Budget an always-on host, persistent database and model quota. At 2 seconds per ball, commentary alone needs 43,200 generations per day if each ball has its own call. Check quota and cost before selecting a provider. Track latency, errors and backlog separately per AI feature.

## 2. Solution approach

| Approach | Strength | Cost or risk | Decision |
|---|---|---|---|
| React + Vite, Express, ws, PostgreSQL | One language, one public origin, direct control of JSON frames and replay | Own heartbeat, retry and buffering | Recommended for one developer |
| Next.js web app plus NestJS and ws service | Useful for server-rendered public pages and larger teams | Two deployment lifecycles, more configuration and shared types | Choose if SEO or team conventions justify it |
| React plus FastAPI and PostgreSQL | Good if Python analytics is already central | Two languages, schema synchronization and separate test setups | Choose if Python is your strongest backend stack |

Use TypeScript, React, Vite, Express, ws, pg with versioned SQL migrations, Zod, Argon2id password hashing, short-lived signed bearer tokens, and a provider adapter for an LLM such as Gemini. Use raw WebSocket JSON for grader compatibility. Keep the client, server and shared schemas in one repository. Serve the production React build from Express. Deploy a Docker image to an always-on service with HTTPS, WebSocket upgrades and managed PostgreSQL in the same region, preferably near the test audience. Choose the region by observed latency.

~~~text
Phone ── HTTPS /api/* and WSS /ws ── Node service
                                      ├─ REST, auth, match rooms
Simulator ── delivery transaction ─────┼─ PostgreSQL log + snapshots + jobs
                                      ├─ ordered dispatcher → room sockets
                                      └─ bounded AI workers → model provider
                                           └─ validated results → DB → room
G1 adds a second Node instance and Redis wake-ups between hubs.
~~~

### Contract to freeze in tests

| Method and path | Required input or result |
|---|---|
| GET /api/health | `{"status":"ok"}` |
| POST /api/auth/signup | `{email,password,name}` → `{"token":"...","user":{...}}` |
| POST /api/auth/login | `{email,password}` → `{"token":"...","user":{...}}` |
| GET /api/matches | Include demo. Proposed array of match snapshots with lastSeq, score and next prediction target. |
| GET /api/matches/:id/balls?since=<seq> | `{"balls":[...]}` containing **all** rows with seq greater than since, ascending |
| WebSocket /ws?matchId=<id>&since=<seq> | One JSON frame per delivery with `{"type":"ball","seq":1}` as the minimum example. Integer seq increases per match. |
| POST /api/matches/:id/predictions | `{innings, over, bucket}` with bucket exactly `"0-5"`, `"6-10"` or `"11+"` |
| GET /api/matches/:id/leaderboard | Current game ranks and points |
| POST /api/matches/:id/chat | `{text}` with HTTP 422 on abuse |
| POST /api/matches/:id/ask | `{question}` → `{"answer":"..."}` |
| POST /api/matches/:id/simulate | Admin only |

Use Authorization: Bearer <token> on protected HTTP calls. Keep specified shapes intact. Define unspecified success statuses, errors and fields in OpenAPI and sample frames. Use distinct chat, commentary and leaderboard event types. Only ball frames advance the replay cursor. Include the authoritative post-ball score on each ball. Never truncate since results silently. Stream the JSON array from ordered database batches for deep history.

### Minimal data model

| Table | Important keys and fields |
|---|---|
| users | id, unique normalized email, name, password_hash, role, created_at |
| matches | id, status, game_no, innings, last_seq, current score snapshot, simulator state and next due time |
| innings | (match_id, game_no, innings), teams, target, start/end seq, totals, completion reason |
| balls | PK (match_id, seq), game_no, innings, over, delivery index, striker, non-striker, bowler, bat_runs, extras and kind, legal, dismissal details, score_after, created_at |
| predictions | unique (match_id, game_no, innings, over, user_id), bucket, accepted_at, state, points, settled_seq |
| chat | id, match_id, user_id, approved text, created_at. Index by match and time. |
| jobs and commentary | durable jobs unique by kind and event key, attempts, lease, status. Commentary PK (match_id, seq), text and source. |
| G2 summaries | unique (match_id, game_no, innings), closing seq, three evidence-backed highlights |

Index balls by match, game, innings, over and seq for aggregates. Start with SUM(points) over settled predictions for ranks. Keep a player roster with stable IDs and display names. Store the actual dismissed player and separate team runs from batter runs. Use migrations and constraints to reject negative runs, invalid roles and invalid buckets.

### Four design decisions that prevent costly rewrites

1. **One writer per match at a time.** Lock the match row in a short transaction, check the timer is due, allocate last_seq + 1, insert the delivery, update the snapshot and simulator state, settle a completed over, and enqueue commentary. Commit before broadcast. Rollback consumes no sequence. Prediction writes take the same [PostgreSQL row lock](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS), recheck the target and insert under a unique constraint. The transaction order decides close races. Keep model calls and socket writes outside locks.
2. **Replay and live traffic share one ordered sender.** Register a socket in buffering mode before reading committed high-water mark H. Query since < seq <= H in order, then drain queued rows above H in order, skipping duplicates. Switch to live within the same serialized sender. On gaps, fetch missing rows from PostgreSQL before advancing. Wake the dispatcher on commit and periodically reconcile the database head even if no new notification arrives. Bound queues, disconnect slow consumers and let them resume. Use heartbeat, retry with jitter and an explicit invalid-cursor response.
3. **Save state and cursor together.** On first visit, render the match snapshot at S, connect with since=S and fetch recent history separately using a bounded starting cursor. Merge history by sequence without reapplying it to the score. On return, use the last contiguous applied seq with its matching cached score. Refresh ranks and recent approved chat on reconnect via the leaderboard and a chat snapshot frame. Ignore older commentary for score purposes. Restore missed commentary from enriched ball history.
4. **Use the model for language and interpretation.** For commentary, give the model only that delivery's structured facts. Limit output to a supported phrase and allowed slots, validate against the event, and render one line keyed by seq. On timeout show a deterministic line, retry within budget and replace in place. For ask, map questions to allowlisted intents and parameters, resolve players and innings, compute facts at a fixed seq with parameterized queries and render from trusted values. No model-written SQL, unrestricted numerical prose or external knowledge. Refuse unknowns, ambiguous requests and future outcomes. For chat, validate and rate-limit before moderation, require a structured verdict and store only approved text. Return 503 if moderation cannot decide. Never publish pending content.

## 3. Phase-wise roadmap

Estimates are focused solo developer days, assuming familiarity with TypeScript and SQL, access to hosting and an LLM key. Allow 19–25 days for mandatory work, 4–6 for G1/G2 and 2–3 for the bonus. Keep a separate contingency for provider or deployment issues. Ship a small reviewed commit per behavior and update tests and documentation in every phase.

### Phase 1 · Design and deploy the walking skeleton · 1–2 days

**Goal** Get a real phone talking to the public backend immediately.

1. Draw the mobile layout with a persistent score header, ball feed and reachable Predict, Ranks, Chat and Ask views. Sketch reconnecting, empty and failed states.
2. Freeze the contract above as fixtures and failing feature tests. Scaffold client, server, shared schemas, database migration, demo row and environment template.
3. Implement health, match listing, a read-only demo screen and a WebSocket handshake. Show a waiting state until the simulator exists. Set up lint, type checks, tests and production build in CI.
4. Deploy the container and database. Run migrations, test HTTPS and WSS from a phone and record the public URLs and deployment revision.

**Tools and skills** Wireframes, Git, TypeScript, Docker, SQL, CI, host configuration.  
**Dependencies and risks** Hosting account and database. Verify idle timeouts, sleep policy and upgrade routing now.  
**Deliverable** Public basic app plus contract fixtures and architecture sketch.  
**Done** ☐ Health returns exact JSON ☐ demo visible ☐ WSS opens ☐ clean checkout builds ☐ deployment steps recorded

### Phase 2 · M1 and M2 · 4–5 days

**Goal** Establish trusted identities and a durable score.

1. Add user migrations, input validation, signup, login, bearer verification and server role guards. Exclude secrets from logs and user responses. Seed admin via a private deployment command. Test forged role, invalid token, bad password and duplicate email.
2. Write a pure scoring function and hand-calculated tests before connecting your simulator. Count team runs including extras, only legal deliveries toward overs, and valid dismissals toward wickets. Format overs as floor(legal/6) plus remainder after a dot. Run rate = 6 × runs / legal, with a defined zero-ball display.
3. Integrate your simulator through the transaction above. Persist strike, batting order, innings transitions and game boundaries. Start on boot, guard simulate and resume from storage.
4. Implement full since replay and snapshots. Show the score and recent feed on mobile. Redeploy and restart mid-over.

**Tools and skills** Express middleware, pg transactions, Vitest, HTTP integration tests, cricket scoring.  
**Dependencies and risks** Phase 1. Prevent duplicate timers and illegal-ball errors. Limit the simulator to explicitly supported cricket events.  
**Deliverable** Authenticated API and a continuous, auditable demo.  
**Done** ☐ Fan denied admin action ☐ first ball and empty replay correct ☐ six legal balls plus a wide show 1.0 ☐ restart and loop preserve seq ☐ cadence checked

### Phase 3 · M3 · 3–4 days

**Goal** Prove the highest-weight feature before adding competing workloads.

1. Add per-match rooms, ordered dispatch after commit, replay buffering, gap repair, heartbeat and bounded outbound queues.
2. Add client retry, contiguous cursor storage, connection indicator, stale score label and history merge. Test a ball arriving during replay with a controlled barrier.
3. Deploy, run the 50-client procedure below, force a restart and tune from traces. Save the baseline.

**Tools and skills** ws, Node test harness, async ordering, timestamp instrumentation.  
**Dependencies and risks** Phase 2. A query followed by subscription can lose a ball. Slow readers can exhaust memory.  
**Deliverable** Public live score and a reproducible latency and replay report.  
**Done** ☐ 50/50 receive every measured event on time ☐ no gaps or duplicates ☐ reconnect spans an innings boundary ☐ unrelated rooms isolated

### Phase 4 · M4 · 2–3 days

**Goal** Make predictions fair and visibly rewarded.

1. Add the target selector and unique constraint. Validate bucket and authenticated identity, lock and recheck on the server. Return a documented conflict for a duplicate or closed target.
2. Derive the over total from persisted deliveries. Map 0–5, 6–10 and 11+ to indices 0, 1 and 2. Score by absolute index distance. Settle only pending rows and publish updated ranks after commit.
3. Add the mobile form, accepted pick, locked state, points and accessible rank table. Test simultaneous requests, first-ball extras, 5/6 and 10/11 boundaries, voids, ties and replayed settlement.

**Tools and skills** SQL uniqueness, concurrency tests, React forms.  
**Dependencies and risks** Phases 2–3. Stale mobile clocks and multiple tabs make client-only locking unreliable.  
**Deliverable** Prediction-to-leaderboard flow.  
**Done** ☐ one winner among simultaneous duplicate submissions ☐ late pick rejected ☐ all nine outcomes pass ☐ two phones see updated ranks

### Phase 5 · M5 and M6 · 5–6 days

**Goal** Keep chat safe and AI answers verifiable without delaying the match.

1. Build a provider adapter with separate concurrency limits, timeouts, usage metrics and deterministic test doubles. Test the real model early with representative English and Hinglish examples.
2. Implement a rolling timestamp window per authenticated user across tabs, allowing five chat attempts per 10 seconds. Return 429 on excess. Moderate before persistence or broadcast. Test benign banter, abuse, bypass attempts, timeout and HTML escaping.
3. Connect commentary jobs, retries, unique lines, delayed updates and history. Confirm the score continues while the provider stalls.
4. Implement ask intents for top scorer, score, wickets, over totals and run rate. For top scorer sum bat_runs by striker, excluding extras, include ties and state scope. Test no data, unsupported statistics, fabricated premises, prompt injection and ambiguous names.
5. Deploy chat and Ask views. Record live model examples, refusal cases, fallback frequency and provider delays.

**Tools and skills** Structured LLM outputs, SQL aggregates, worker queues, abuse testing.  
**Dependencies and risks** Phases 2–3 and model access. Quota exhaustion, false positives and hallucinations. A fallback proves resilience only. Demonstrate normal model-generated commentary separately.  
**Deliverable** Moderated fan room, commentary and grounded Q&A.  
**Done** ☐ sixth attempt throttled ☐ abusive text gets 422 and stays private ☐ one line per seq ☐ unsupported question refused ☐ delayed model leaves feed healthy

### Phase 6 · M7 and mandatory release · 4–5 days

[Release evidence and walkthrough](docs/phase6.md) · Hosted benchmark passed on `81b46e0`. The two Windows attempts exposed intermittent delays. Manual screen-reader listening remains open.

**Goal** Turn the working features into a defensible submission.

1. Finish loading, empty, error, retry, offline and locked states. Check narrow phones, desktop, touch targets, contrast, visible focus, labels and keyboard order. Announce concise score changes politely, avoid reading the entire feed, and preserve scroll while reading history.
2. Run all routes against a fresh test database. Automate signup through prediction, chat and ask in two browser sessions. Test mobile network loss, reconnect, process restart, model outage and loop boundaries.
3. Deploy the release candidate. Rerun the full 50-client test with AI, chat and predictions active. Capture logs, errors and latency. Fix any mandatory failures before optional work.
4. Write README setup, migrations, environment names, seed instructions, live URL, contract examples, architecture diagram, assumptions, test commands, evidence, limitations and rollback steps. Tag the passing revision.

**Tools and skills** Playwright, accessibility scanner, screen reader, CI, production logs.  
**Dependencies and risks** All mandatory flows. A local result cannot establish deployed performance.  
**Deliverable** M1–M7 release, evidence and walkthrough.  
**Done** ☐ clean install succeeds ☐ all contract tests green ☐ keyboard and phone checks pass ☐ public load report passes ☐ no committed credentials ☐ rollback documented

### Phase 7 · G1 then G2 · 4–6 days

[Implementation and evidence](README.md#two-websocket-hubs-and-innings-recaps) · The free deployment uses two independent Node workers sharing one container. PostgreSQL serializes simulator ticks and chat attempts across both processes. Redis distributes live events.

**Goal** Demonstrate two working hubs and useful innings recaps.

1. Deploy two replicas behind a WebSocket-capable load balancer. Elect one simulator owner per match with a database lease and recheck ownership and due time inside the write transaction. Share the chat window atomically through Redis and coordinate job claims.
2. Publish committed match and sequence notifications to Redis. Each hub fetches missing rows and fans out locally. [Redis Pub/Sub has at-most-once delivery](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics), so retain database replay and periodic reconciliation. Test cross-instance chat, score and ranks, subscriber loss, reconnect to a different hub and writer failover. Prove both replicas served clients.
3. On innings close, generate candidate highlights from stored facts. Ask the model to select three distinct fact IDs, validate and render with exact values. Include innings total, wickets and legal-ball count as safe candidates for short innings. Persist once and expose in the feed.

**Tools and skills** Redis, distributed coordination, load balancing, structured generation.  
**Dependencies and risks** Mandatory release passing. Double simulation, dropped notifications, repeated summaries and conflicting rate limits.  
**Deliverable** Two-instance release with exactly three supported highlights per closed innings.  
**Done** ☐ both hubs serve the same game ☐ failover preserves order ☐ 50-client test passes again ☐ every highlight traceable

### Phase 8 · Bonus and final submission · 2–3 days

**Goal** Deliver one demonstrable bonus that reuses reconnect work.

1. Add a web manifest, service worker for the app shell and a bounded local storage snapshot for the last public scorecard, recent balls and matching cursor. Exclude auth, chat, ask and mutations from caches.
2. Show last updated time and offline status. Disable writes while disconnected. Restore from the cached sequence on reconnect.
3. Load online, close the app, enter airplane mode, reopen, verify the score, reconnect and compare with the server. Test cache upgrades. Repeat regression tests, update documentation, record a short demo and tag the final release.

**Tools and skills** PWA caching, local storage, browser network tools and a physical phone.

**Dependencies and risks** Phase 7. An outdated service worker may hide an update. Version caches and test a fresh install.  
**Deliverable** Offline-capable public scorecard and final submission.  
**Done** ☐ offline cold reopen works after an online visit ☐ stale data clearly marked ☐ no private responses cached ☐ reconnect catches up ☐ final live URL verified

## Public WebSocket acceptance test

Implement a Node ws runner and expose it as `npm run test:live -- --url https://<deployed-host> --clients 50 --balls 100`. This is a planned command. Keep raw results for the exact deployed revision.

1. **Establish a trustworthy clock.** Include createdAtMs in testable ball frames, stamped when the server creates the event before the transaction. Use synchronized clocks and record offset and uncertainty. A test-only timestamp probe with multiple low-round-trip samples can bound the offset. Measure client receipt immediately, before logging. Never infer one-way delivery from gaps between messages. If uncertainty crosses the limit, report inconclusive and improve synchronization.
2. **Connect to the public link.** Fetch demo.lastSeq as S and connect 50 independent sockets to wss://<deployed-host>/ws?matchId=demo&since=S. Wait for all to catch up, then select a common baseline B. Keep each socket's raw frames before application deduplication. Record client ID, seq, creation and receipt times, latency, reconnect state and errors.
3. **Measure steady state.** For the next 100 consecutive live balls collect 5,000 expected client-ball pairs. Compare each raw ordered list to GET /api/matches/demo/balls?since=B filtered to the measured range. Use a timeout for missing frames. Fail any unexpected disconnect, missing, duplicate, reversed or late event. Report p50, p95, p99, maximum, worst client, delivery ratio and creation gaps. Require the worst latency including uncertainty below 1,000 ms. A good average cannot compensate for one late fan.
4. **Prove replay separately.** Keep 40 sockets live. Disconnect 10 at staggered sequences, save each last contiguous L and wait for at least five new balls. Capture the pre-reconnect head R. Reopen each with since=L. Require L+1 through R before anything newer and continue through at least ten additional live balls. Compare the full ordered range against HTTP history. Use server replay-boundary logs for H to separate historical frames through H from post-H live timing. Report replay duration separately. Keep enforcing latency on connected controls and post-H live events.
5. **Stress transitions.** Repeat across a loop and during real chat, prediction and AI traffic. Force a slow replay in integration tests so a new live event arrives during catch-up. Track event-loop delay, database write latency, queue depth and outbound buffering. Save the report with date, region, client location, deployment version and model mode. A single load generator proves the tested path only.

## Walkthrough answers

**How does a reconnecting fan get missed balls?**  
“The phone saves the last sequence it actually applied. If that was 120, it reconnects with since=120. The server reads the stored head, say 125, and sends 121–125 in order. If 126 arrives during replay, the server raises the target to 126. A single reader fills gaps from storage before direct delivery resumes. A shared head check catches missed notifications. The cursor survives a demo restart.”

**How do you stop AI from inventing stats?**  
“The server identifies the question with model assistance. My code computes the answer. For top scorer I fix the game and sequence, sum batter runs without extras, handle ties and render the result directly. The model cannot supply a score or run arbitrary SQL. If the stored facts do not support the question, the API says so. I can show the evidence and a refusal test.”

**What breaks first at 100,000 fans?**  
“I would measure socket memory, file descriptors, event-loop delay, outbound queues and bandwidth first. At 100,000 fans a 500-byte ball means 50 MB in one burst, about 400 Mb/s to deliver within a second before overhead. Ten room-wide chat messages per second mean a million outbound deliveries per second. Chat fan-out or a reconnect storm may dominate the ball stream. I would pre-serialize once, bound queues, spread connections across hubs, control chat fan-out, jitter retries and share recent replay data. A hot match row can also queue prediction writes at the cutoff, so I would profile lock waits and move to per-over coordination if needed. Redis distributes notifications. Each hub still has to send to every local fan. The 50-client report is the evidence I have, and 100,000 needs its own staged load test.”

## First three tasks

1. Write the API fixtures and scoring examples, including a wide as the first delivery, a 5-to-6 bucket transition and a reconnect across a demo loop.
2. Scaffold React, Express, ws and PostgreSQL with a demo migration, exact health response, match listing and a waiting screen.
3. Deploy that slice immediately and verify HTTPS, WSS and the demo screen on a real phone. Save the public URL and commit ID.
