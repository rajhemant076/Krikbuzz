# Krikbuzz Live

Phase 1 serves a React match centre and an Express API on the same port. PostgreSQL holds the demo snapshot and delivery history. The public WebSocket accepts a cursor and returns stored balls. The seeded India vs Australia match waits for its first ball. Connected indicates a successful socket handshake.

[Roadmap](PROJECT-PLAN.md) · [OpenAPI](docs/openapi.json) · [Examples](tests/fixtures.json) · [Contract tests](tests/contract.test.ts)

## Run locally

Install Node 24 and PostgreSQL. Create a dedicated empty database with a role allowed to create tables. Copy .env.example to .env and replace DATABASE_URL with your connection string. Use URL-encoded credentials. Keep .env out of Git.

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

## Verify

~~~sh
npm run lint
npm run build
npm test
# With the app running in a second terminal
npm run smoke
npx playwright install chromium
node scripts/browser.mjs
~~~

Set TEST_DATABASE_URL to a **test** PostgreSQL database to enable the database test. It creates and drops a uniquely named test schema. CI enables this test automatically. On Windows with Edge installed use `$env:BROWSER_CHANNEL='msedge'` before the browser script to use Edge instead of installing Chromium. Browser screenshots go into test-results.

| Endpoint | Phase 1 |
|---|---|
| GET /api/health | Exact liveness response `{"status":"ok"}` |
| GET /api/matches | Array with demo and current snapshot |
| GET /api/matches/demo/balls?since=0 | `{"balls":[]}` until deliveries exist. Results are ascending and exclude the cursor. |
| /ws?matchId=demo&since=0 | Upgrade and replay stored JSON ball frames. Idle until the simulator and live dispatcher are built. |

For a different deployment use `npm run smoke -- https://your-host.example`. The smoke test checks health, demo, history and the WebSocket handshake. It does not certify one-second delivery or load capacity.

OpenAPI uses {id} for the same path parameter as Express :id. The x-phase marker distinguishes future operations. Auth, admin simulation, continuous live delivery, predictions, leaderboard, chat and Ask are **planned**. Unimplemented HTTP endpoints return 404. See the roadmap for the 50-client test in Phase 3. Test fixtures are synthetic and never seed live scores.

## Deployment

The deployment unit is one long-running Node container with the built UI and API. No static-only host or separate frontend deployment is required.

1. For a local container rehearsal start Docker, set POSTGRES_PASSWORD to a randomly generated URL-safe value in the shell, then run `docker compose up --build`. Stop any other process using port 3000 first. Compose uses its own persistent database volume. Use `docker compose down` to stop it.
2. For a public release connect your Git repository to an always-on Docker web service and provision a managed PostgreSQL database in the same region. Select the repository root and Dockerfile. Use a dedicated database role and configure the provider's database URL, verified TLS settings and CA as appropriate. Store DATABASE_URL as a runtime secret. Never include the local .env file or .local directory in the image.
3. The container binds 0.0.0.0 and uses the host's PORT or 3000. For a non-container deployment set HOST=0.0.0.0, run npm ci with dev dependencies installed, npm run build and npm start. Use one instance initially.
4. Terminate HTTPS at the host, forward WebSocket upgrades at /ws with the query string intact, and allow idle connections beyond the 25-second ping interval. Set the liveness path to /api/health. Check /api/matches separately for database availability.
5. Run the remote smoke command, open the public link on a phone and verify Connected, the waiting screen and Scorecard. Record the deployment URL, Git revision and results in the release notes.
6. For rollback redeploy the previous compatible image. Back up the database before schema changes. Do not delete the persistent volume to revert a release.

CI runs lint, build, tests with a database, Docker image build and browser checks on pushes and pull requests. Publishing requires a chosen hosting account and repository. No remote deployment or paid resources are created by these files.
