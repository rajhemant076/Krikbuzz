# Phase 16 AI checks

On 26 December 2026, both the live Groq classifier and the offline fallback returned the following results for public demo history pinned at sequence 19,810. The resolver ran locally. Only the two questions went to the provider.

| Question | Result |
|---|---|
| How many runs in the latest over? | Australia · innings 2 · Over 3 — 8 runs including extras. |
| How many wickets in this match? | This game · 6 wickets lost. |

The PostgreSQL regression in `tests/ask.test.ts` recreates the same 35/1 scoreboard, eight-run over and five first-innings dismissals. It also covers a partial over, team restrictions and a game rollover.

The isolated `npm run test:groq` check received four live moderation decisions. The cricket and Hinglish messages returned HTTP 200. Direct and disguised abuse returned HTTP 422. Only the two approved messages were persisted and delivered over the loopback WebSocket. The test used a disposable local PostgreSQL schema with Redis disabled. No test messages went to Render.

These results cover the four synthetic messages in `scripts/moderation.mjs`. Future model decisions may vary.
