# Krikbuzz Live · Phase 6 walkthrough

[Open the public match](https://krikbuzz-live-vtsz.onrender.com) · [Run locally](../README.md#run-locally) · [API contract](openapi.json) · [Verification workflow](../.github/workflows/ci.yml)

## Five-minute demo

1. **Watch the match.** Read the team batting, score, overs, run rate and chase equation. The six latest outcomes run left to right, with the newest on the right. W means a wicket, Wd a wide and Nb a no-ball. A wide or no-ball increases the score without consuming a legal delivery.
2. **Read a delivery.** Pause the feed and wait for two balls. The scoreboard and stored cursor continue to advance. Resume to see up to 12 latest deliveries from the current game. Choosing another view clears the pause. Under Match info, note the last delivery number.
3. **Recover from a dropout.** In browser developer tools, switch the network offline, wait for the saved-score warning and then restore it. Inspect the new WebSocket request. Its since parameter is the last contiguous sequence applied by that tab. Compare the replay with GET /api/matches/demo/balls?since= followed by that number.
4. **Make a pick.** Sign up as a fan, choose an available bucket and lock it. Open another window to see the public standings. Check the award after the over. The first delivery locks the over even when it is a wide. A partial over at innings end is void.
5. **Ask for evidence.** Try “Who is the top scorer?” and “Who will win tomorrow?”. Point to the delivery number on the first answer and the refusal on the second. Use a local test database and the two-browser script to demonstrate chat rejection without posting test content publicly.

## Data flow

```mermaid
flowchart LR
    UI[React match centre] -->|HTTP| API[Express API]
    API -->|auth, picks, chat, stats| DB[(PostgreSQL)]
    API -->|moderation and intent| AI[Groq]
    Sim[Simulator] -->|score, settle picks, enqueue commentary| DB
    Sim -->|after commit| WS[WebSocket hub]
    DB -->|ordered replay| WS
    API -->|approved chat and standings| WS
    DB -->|pending jobs| Worker[Commentary worker]
    Worker -->|anonymized clauses| AI
    Worker -->|validated lines| DB
    Worker -->|line replacements| WS
    WS -->|match events| UI
```

One Node service runs the API, simulator, hub and worker. The database owns durable state. A restart can disconnect sockets. It preserves committed deliveries, accepted picks and approved chat. Sessions live in browser memory, so a full refresh signs the fan out.

## Questions from reviewers

**What if a ball arrives during replay?** If a fan resumes at 120 and the handshake head is 125, a single reader fetches 121–125. A notification for 126 raises the reader's target. It sends 126 only after 125. The same cursor rejects duplicates, and a shared head check repairs missed notifications. Only ball frames advance the cursor. See [the hub](../server/live.ts) and [client recovery](../client/stream.ts).

**How do you prevent invented numbers?** The server captures a sequence, selects a supported question and calculates facts from persisted deliveries through that sequence. It sums batter runs separately from extras and handles ties. The response includes X-Answer-Seq. Unsupported questions are refused. The commentary worker asks the model for a fresh line per delivery using allowed placeholders, validates it against the delivery, and fills names and scores locally. A factual line is available immediately during a provider outage. Innings recaps use validated model prose with exactly three grounded highlights and a deterministic fallback. Chat fails closed if moderation cannot produce a decision.

**What breaks first at 100,000 fans?** The likely bottleneck is fan-out. A 500-byte frame copied to 100,000 connections creates a 50 MB burst before protocol overhead. At ten chat posts per second, the hub handles a million outgoing chat deliveries each second. Measure queue depth, event-loop delay, memory, socket limits, egress and replay queries during reconnect storms. For scale-out, partition connections across hubs, distribute notifications via Redis, keep ordered history in PostgreSQL and coordinate one simulator writer. The benchmark below covers one active instance.

## Accessibility verification

Run `node scripts/accessibility.mjs` against the local production build or pass a deployment URL. The script checks horizontal overflow and runs axe WCAG A and AA rule tags on the feed at 320, 768 and 1280 pixels. At phone and desktop widths it also checks the scorecard, chat, Ask and signup. At 320 pixels it injects a failed match request. The test covers keyboard activation, a frozen feed, score announcements and dialog focus restoration. The [browser script](../scripts/browser.mjs) checks offline recovery and the 360 and 1280 pixel layouts.

For a manual screen-reader pass, use NVDA or VoiceOver. Navigate by headings, listen for a short score update, switch off announcements under Match info and verify that chat and form errors remain readable. Check that Escape restores focus to the originating button. Automated checks cannot establish the listening experience or complete WCAG conformance.

## Release checks · 24 December 2026

Edge's accessibility tree exposed the batting team, runs, wickets and legal ball count in a polite, atomic region. Unchecking the announcement control removed that live behavior. The match messages were exposed as a named log. A manual screen-reader listening test remains outstanding.

The [UI and accessibility candidate](https://github.com/rajhemant076/Krikbuzz/commit/01f5af9ba61d1cbaca193fb5e775e0160fd22f0a) passed [GitHub CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51639409336). All 31 tests passed locally with PostgreSQL enabled. Separate scripts checked restart recovery, signup, login, roles, prediction settlement, a second viewer's standings, chat delivery and moderation, saved chat, commentary and Ask. The account script uses a deterministic Groq fixture. The public smoke, browser and axe checks ran on Render. The public 360 px test resumed from delivery 10565. No automated axe violations were reported in the tested states.

### Public benchmark

Every run targets the public Singapore deployment over TLS. The simulator, commentary worker, chat and predictions are enabled. The 50 test clients consume the match stream. They do not submit synthetic chat messages or predictions. These measurements describe delivery to the WebSocket callback on a single network path per run. They exclude UI rendering.

| Runner | Steady pairs | Live pairs | p95 | p99 | Max live | Replayed | Slowest reconnect |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Windows, first run](evidence/phase6-first.json) | 5,000 | 5,740 | 286 ms | 395 ms | 1,453 ms | 60 | 2,040 ms |
| [Windows, retry](evidence/phase6-timeout-raw.json) | Incomplete | — | — | — | — | — | — |
| [GitHub Actions](https://github.com/rajhemant076/Krikbuzz/actions/runs/51640655309) | 5,000 | 5,700 | 249 ms | 252 ms | 308 ms | 50 | 1,014 ms |

**Hosted acceptance passed.** The [hosted report](evidence/phase6-hosted.json) covers the build at `81b46e0`, live on Render from 18:07:57 UTC. The test ran from 18:09:15 to 18:13:25 UTC. All 50 clients received sequences 10809–10908, followed by a recovery window through 10923. Ten clients reconnected and recovered five balls each. All 5,700 live receipts were below one second, including clock uncertainty. No setup retries, sequence errors or late live receipts occurred. The 1,014 ms reconnect figure includes a fresh connection and replay. The workflow independently recalculated the results from the raw samples before archiving them as `public-measurements`. [Regression CI](https://github.com/rajhemant076/Krikbuzz/actions/runs/51640655322) also passed.

The application and load runner were unchanged between the Windows and hosted measurements. Only the hosted run met every acceptance criterion. The result demonstrates one successful network path and does not guarantee sub-second delivery to every fan.

**First run.** Sequences 10559–10658 reached every socket. Ten reconnects recovered six balls each, then all clients continued through 10674 without a gap or duplicate. Two of the 5,740 live receipts exceeded the one-second threshold. On delivery 10649, clients 6 and 39 had latency bounds of 1,333–1,453 ms. The other 48 had upper bounds of 153 ms or less. The [raw timing samples](evidence/phase6-first-raw.json) show the delay, but cannot locate it in the server, network or receiving machine.

**Retry.** The 40-second progress deadline expired during the first ten-ball interval. Client 45 had reached 10699 while the other 49 reached 10710. No final clock calibration was available. This run has no certified latency percentiles.

**Investigating delays.** For a repeated outlier, record the sequence and client IDs, compare their timestamps with other sockets on that same ball, then check the deployment and application logs. Instrument per-socket write completion, queue size and event-loop delay alongside client receipt times before attributing the delay to a particular layer. An open socket alone does not prove timely delivery. In the browser, ten seconds without a ball triggers recovery from the saved cursor. The benchmark keeps the affected connection open so a missed deadline fails the test.

**Reproduce.** Follow the [public test procedure](../README.md#repeat-the-public-test) and run `node scripts/check-evidence.mjs` before starting another test. The checker verifies the sequence for each client, replay windows, clock bounds, counts and percentiles from the raw file. It exits nonzero if any live upper bound reaches 1,000 ms. Use `node scripts/check-evidence.mjs docs/evidence/phase6-first` to reproduce the two late receipts and the failed gate. The incomplete retry has only raw data.
