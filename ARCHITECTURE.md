# Krikbuzz Live Architecture

## Runtime shape

Krikbuzz Live is a single Node.js backend with a static, mobile-first browser client. The backend serves the REST API and `/ws` WebSocket endpoint from one process. Neon PostgreSQL is the durable state store when `DATABASE_URL` is configured. The browser can be hosted separately on Vercel, but the API, WebSocket hub, and simulator need a long-running Node host such as Render.

```text
Browser (Vercel static site)
    | REST + WebSocket
    v
Node service (Render or another long-running host)
    |-- API adapter (server.js)
    |-- identity and JWT roles (src/identity.js)
    |-- simulator -> match engine -> transactional store
    |-- WebSocket replay and fanout (src/realtime.js)
    |-- predictions, chat, and AI integration
    v
Neon PostgreSQL
```

## Component responsibilities

| Component | Owns |
| --- | --- |
| `server.js` | HTTP routes, request parsing, authentication boundary, DTOs, error responses, static page serving |
| `src/identity.js` | Signup/login, password hashing, JWT creation/verification, admin bootstrap and environment provisioning |
| `src/simulator.js` | Timer lifecycle and valid delivery input generation; never edits score state directly |
| `src/match-engine.js` | Delivery validation, cricket scoring, statistics, over changes, innings and match lifecycle |
| `src/store.js` | State persistence and serialized writes; PostgreSQL row lock/transaction or isolated local JSON adapter |
| `src/realtime.js` | WebSocket subscriptions, replay/live handoff, ordering and fanout |
| `src/predictions.js` | Prediction window, duplicate prevention, deterministic scoring and leaderboard aggregation |
| `src/chat.js` | Rate limit, moderation coordination, accepted message persistence and publication |
| `src/ai.js` | Groq provider adapter, commentary, grounded Ask the Match and moderation policy |
| `public/index.html` | Accessible browser UI for live score, feed, predictions, chat, Q&A and admin controls |

## Delivery flow

1. An admin explicitly configures and starts the scheduled demo match. Startup never starts the simulator.
2. The simulator submits a delivery input to the match engine. It does not change totals or publish WebSocket events itself.
3. The engine validates the delivery and updates the score projection and sequenced ball record in one store mutation.
4. After persistence succeeds, the engine publishes the ball event. Commentary generation is asynchronous, and prediction evaluation runs after an over completes.
5. The simulator stops when the match completes or an admin pauses/stops it. Reset returns it to a scheduled state and clears only match-scoped balls, predictions, chat, and commentary.

## WebSocket replay and handoff

Clients connect to `/ws?matchId=demo&since=<last-seq>`. The server registers each new socket in replaying mode before reading stored balls. Live events arriving during replay are buffered. The server sends stored events in increasing sequence order, drains buffered events above the socket's last sequence, and then switches the socket to live mode. Sequence checks suppress duplicate delivery. Reset sends a match-reset notification and restarts the per-socket sequence cursor at zero.

This ordering design is verified with replay and 50 concurrent local WebSocket clients. That is a local functional/performance check, not a public-network service-level guarantee.

## Data ownership and security

Signup always creates fans. Admin authorization is checked on the server using the verified bearer JWT. Admin bootstrap requires the configured bootstrap secret, or startup provisioning uses `ADMIN_EMAIL` and `ADMIN_PASSWORD`; an email address alone is not an admin credential. Passwords are stored as hashes. Secrets belong in the backend host's secret manager and never in browser variables.

The current PostgreSQL adapter stores the application state as one JSONB document and serializes writes with `SELECT ... FOR UPDATE`. This is suitable for a compact demo and keeps delivery plus score state atomic. It is not the final high-volume data model: at large scale, split users, matches, deliveries, predictions, chat, and commentary into relational tables with match-scoped transactions and indexes.

## Deployment boundary

Vercel can serve WebSockets from Functions, but this implementation is one ordinary Node process with a `setInterval` simulator and a `ws` hub. Moving that process into Vercel Functions would require a serverless API/WebSocket adapter and a separately hosted simulator worker. For the shortest deployment path, Vercel serves the static browser build and a long-running Node service hosts the existing backend. Configure `KRIKBUZZ_API_BASE_URL` in the Vercel build environment to that service's HTTPS origin. Configure `DATABASE_URL`, JWT/admin secrets, and optional Groq credentials only on the backend.

The current hub is single-instance. Multi-instance delivery requires a shared event transport such as Redis pub/sub plus durable event replay from PostgreSQL. The current single JSONB state row and in-process socket sets are not designed for 100,000 concurrent users.
