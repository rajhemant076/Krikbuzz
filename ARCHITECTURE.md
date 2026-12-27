# Krikbuzz Live architecture

[Live demo](https://krikbuzz-live-production-9d18a1a7.up.railway.app) · [Run and verify](README.md) · [HTTP contract](docs/openapi.json)

## Request and event flow

```mermaid
flowchart TD
    Fan["React client on mobile or desktop"] -->|HTTPS and WSS| Edge["Railway HTTPS origin"]
    Edge --> Parent["Node cluster, round-robin connections"]
    Parent --> A["Worker A · Express + ws"]
    Parent --> B["Worker B · Express + ws"]
    A <--> Redis[("Loopback Redis Pub/Sub")]
    Redis <--> B
    A <--> PG[("PostgreSQL on persistent volume")]
    B <--> PG
    A --> Jobs["Simulator and background jobs in each worker"]
    B --> Jobs
    Jobs <--> PG
    Jobs <--> Groq["Groq · commentary and recaps"]
    A --> Classifier["Groq · intent and moderation"]
    B --> Classifier
    Fan <--> Cache["Service worker assets + public score snapshot"]
```

Railway runs two independent Node workers on one container. Each accepts sockets and handles HTTP. The local Redis broker carries cross-worker events and has no durable state. PostgreSQL is the source of truth. The separate Render demo has its own database and timeline. The two sites do not share accounts, sessions or cursors.

## From a simulator tick to the screen

1. Both workers call [advance](server/simulator.ts). A due-time check and a row lock on match `demo` let only one advance it. Each commit sets the next deadline two seconds ahead. A new game increments `gameNo` without resetting `seq`.
2. [The scoring engine](server/cricket.ts) applies runs, extras, strike, free hits, wickets and innings transitions. Only legal deliveries advance overs. At 17 legal balls, the display reads 2.5 overs and run rate is runs × 6 / 17. No legal balls gives a rate of zero.
3. The same transaction records the delivery, updates the scoreboard, enqueues commentary and any recap, and settles predictions. A rollback emits nothing. [submit](server/predictions.ts) takes the same match lock before checking the next eligible over. Even an opening wide closes that over. A unique key rejects racing duplicate picks. Exact, adjacent and other buckets score 10, 3 and 0.
4. After commit the winning worker publishes to Redis and its own clients. The [hub](server/live.ts) orders each connection independently. Separate events carry chat, leaderboard, commentary and summaries. Model calls never hold the simulator transaction open.

## Data model

The [numbered migrations](migrations) define constraints and indexes. Startup runs outstanding files under a PostgreSQL advisory lock.

| Relation | Identity and purpose |
| --- | --- |
| users | User ID, unique normalized email, Argon2id digest, name and server role |
| matches | Match ID, last sequence, innings state, aggregate score and next due time |
| balls | Match ID + sequence, runs, legality, wicket and full delivery JSON with score after the ball |
| commentary, innings_recaps | Delivery-linked job state and results. A recap is unique per match, game and innings |
| ball_archives | Match ID + first sequence, unique last sequence and compressed ordered rows including commentary and recap data |
| predictions | Match, game, innings, over and user form the primary key. Stores bucket, state, actual runs, points and settlement sequence |
| chat, chat_attempts | Approved messages and rolling attempt timestamps |
| request_limits | Shared request counters across workers |
| commentary_templates, recap_plans, recap_capacity | Reusable validated phrasing, summary selections and provider scheduling |
| push_subscriptions | Account-linked Web Push destinations for wicket alerts |

### Keeping long histories readable

The Railway launcher enables [archiving](server/archive.ts). A repeatable-read transaction selects a contiguous prefix ending at a completed game, at most 512 deliveries at once. The latest 32 games including the current game stay in ordinary tables. The worker validates sequence continuity, compresses full rows, reads the saved bytes back, expands them and compares with the original JSON before removing those source rows in the same transaction. Conflicts, corruption and count mismatches roll back. Archived jobs retain their recorded output but stop retrying. Other tables, including accounts and predictions, are unchanged.

[History reads](server/db.ts) select both storage tiers in one SQL statement per page, so concurrent compaction cannot expose half a move. HTTP streams long histories in pages up to a fixed end sequence. The response remains one JSON object containing the balls array. A full replay still costs bandwidth proportional to history. The app opens with a recent score and up to 12 balls. Use a recent cursor for repeat requests. Compression slows growth but cannot give a finite volume unlimited retention. Keep archive-aware readers on any rollback after the first move. Set `ARCHIVE_ENABLED=false` to pause new moves.

## Three walkthrough questions

**How does a reconnecting fan recover?** [The client](client/stream.ts) keeps the public score and last contiguous sequence together. If the last applied ball was 83, it opens `/ws?matchId=demo&since=83`. The hub subscribes before replay, tracks the high-water mark, shares identical in-flight history reads and fetches ordered pages of 128. If 88 arrives during replay of 84–87 it must wait its turn. Duplicate sequences are ignored. A 250 ms database check repairs lost publications. A slow reader can be disconnected and resume from its own cursor. Chat and commentary never advance this cursor.

**How do you keep AI from inventing stats?** [Ask](server/ask.ts) resolves supported scopes and allows the model to classify a single intent. Server code computes the answer from stored deliveries through the chosen sequence. It never executes model SQL or prints model-generated numbers. Unsupported or ambiguous questions are refused. Commentary and recap workers validate proposed text and fill placeholders from score data. Quota failures can surface scorebook fallbacks. [Moderation](server/ai.ts) blocks abusive messages with 422 and fails closed with 503 when no decision is available.

**What breaks first at 100,000 fans?** Socket memory, file descriptors, outbound bandwidth and slow-client queues are likely limits on one container. At 1 KB per ball every two seconds, 100,000 fans need about 50 MB/s before TLS, other frames or reconnects. A reconnect storm also amplifies history reads. Measure event-loop lag, buffered bytes, egress and replay lag. Split hubs across hosts behind WebSocket-aware routing, move Redis off loopback, share serialized frames, limit per-client buffers and cache immutable replay pages. Keep the single ordered writer per match. The 50-client test does not establish capacity at 100,000.

## Trade-offs and boundaries

- One public origin simplifies cookies-free bearer authentication and WebSocket upgrades. Two workers exercise cross-process fan-out but share one failure domain.
- Redis Pub/Sub is transient. PostgreSQL repairs ball gaps. Side events may wait for a refresh or reconnection during broker outages.
- The PWA caches static assets and saves the public score locally. A cold offline launch shows the saved sequence and time. It cannot place predictions, answer questions or send chat offline.
- The simulator targets two seconds between deliveries. Restarts, service limits and network jitter can interrupt cadence or push receipts beyond one second. [Acceptance tests](.github/workflows/live.yml) measure these separately.
