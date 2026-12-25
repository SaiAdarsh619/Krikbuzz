# Krikbuzz Live

Krikbuzz Live is a mobile-first live cricket match centre prototype. It uses the existing component boundaries: the HTTP adapter in `server.js`, identity in `src/identity.js`, cricket rules in `src/match-engine.js`, persistence in `src/store.js`, simulation in `src/simulator.js`, realtime fanout in `src/realtime.js`, predictions, chat, and the AI provider abstraction in their respective modules.

## Local setup

```bash
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000. The `demo` match is created automatically in the scheduled state. The simulator stays stopped when the server starts; an admin configures and starts it from the dashboard. After Start, it emits a delivery immediately and then every three seconds while the match is live. When `DATABASE_URL` is set, the application uses Neon/PostgreSQL; without it, local development and tests use the JSON file adapter.

Set `GROQ_API_KEY` in `.env` for live commentary, moderation, and Ask the match. If it is absent, the health endpoint reports `ai: unavailable`; commentary uses a bounded local fallback, while moderation fails closed and Ask the match returns an unavailable error. Never commit `.env` or paste a real key into source control. Rotate any key that has been exposed.

## Admin account

Public signup always creates a `fan`, even if the request includes a `role` field. Configure the first administrator in `.env` before starting the server:

```bash
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=a-long-random-password
ADMIN_NAME=Match Admin
```

On startup, the configured admin is created if none exists. Set `ADMIN_SYNC_ON_STARTUP=true` only in the deployment environment when you want its `ADMIN_EMAIL` and `ADMIN_PASSWORD` to synchronize the stored account; other stored admins are then demoted to fans, and changed credentials invalidate old JWT sessions. Render's Blueprint enables this setting; local `.env.example` keeps it false so a local process cannot overwrite the shared Neon admin. The password is never returned or logged. Sign in with those credentials; the admin dashboard appears above the match centre. Before starting, configure both teams, their 11-player rosters, the batting and bowling sides, opening batters, opening bowler, venue, match name, and overs. Start is an explicit admin action; the simulator does not start itself. Reset returns the match to a scheduled state and clears its balls, predictions, chat, and commentary while keeping user accounts and the match setup.

```bash
curl -X POST http://localhost:3000/api/matches/demo/simulate \
  -H "authorization: Bearer ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"action":"pause"}'
```

Supported actions are `start`, `pause`, `resume`, `stop`, `reset`, `configure`, and a delivery input for the required simulation endpoint. Match configuration is only accepted before the first delivery; reset the match to make setup changes after play has started.

## API contract

- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/bootstrap-admin`
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`
- `POST /api/matches/:id/predictions`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat`, `POST /api/matches/:id/ask`
- `POST /api/matches/:id/simulate`
- WebSocket `/ws?matchId=demo&since=<seq>`

All protected requests use `Authorization: Bearer <token>`. Every ball event has `type: "ball"` and a strictly increasing `seq` per match. Reconnect replay is sent before subsequent live events.

Predictions use one-based over numbers. Before the first ball, over `1` is open; once an over is underway, fans can predict the following over while the current over continues. A prediction locks when that predicted over begins.

## Tests

```bash
npm test
```

The suite uses isolated files under `/tmp`, mocked AI providers, API integration tests, prediction/chat tests, cricket rule tests, replay tests, and a measured 50-client WebSocket fanout test. The test suite does not require a Groq key.

## Deployment notes

See [ARCHITECTURE.md](ARCHITECTURE.md) for component boundaries and [docs/deployment.md](docs/deployment.md) for more detail.

### Quick deploy

1. Click **[Deploy backend on Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FSaiAdarsh619%2FKrikbuzz)**. The Blueprint handles build, start, region, health check, and JWT secret. Enter `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `GROQ_API_KEY` in Render’s secret form.
2. After Render is healthy, copy its `https://...onrender.com` address.
3. Click **[Import frontend to Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FSaiAdarsh619%2FKrikbuzz&project-name=krikbuzz-live)**. Add `KRIKBUZZ_API_BASE_URL` with the Render address, then deploy.

The Render Blueprint defaults to Free to avoid an unexpected charge. Free services sleep after 15 minutes without incoming traffic and can take about a minute to wake, so they do not guarantee an always-live demo. Upgrade to an always-on plan before a client session. Do not put backend secrets in Vercel environment variables.
