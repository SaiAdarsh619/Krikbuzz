# Live deployment

## Why this uses two hosts

The Vercel project is a static browser client. The application backend owns an always-running cricket simulator, PostgreSQL state, and a WebSocket server. Vercel Functions are not the runtime for this persistent WebSocket/simulator process. Host the backend on Render or another service that supports long-running Node processes and WebSocket upgrades, and use Vercel for the frontend.

## Backend on Render

Create a Web Service from the GitHub repository with:

- Runtime: Node.js
- Build command: `npm ci`
- Start command: `npm start`
- Health check path: `/api/health`
- Instance: an always-on plan for a client demo; a sleeping free tier interrupts the simulator and live connections.

Set these values in the backend service's environment settings:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled PostgreSQL connection string |
| `JWT_SECRET` | Long, random secret unique to this deployment |
| `ADMIN_EMAIL` | Administrator email |
| `ADMIN_PASSWORD` | Strong, unique administrator password |
| `ADMIN_NAME` | Optional display name |
| `GROQ_API_KEY` | Optional Groq key; keep it server-side |
| `GROQ_MODEL` | Optional supported Groq model name |
| `GROQ_TIMEOUT_MS` | Optional provider timeout, default 5000 |
| `PORT` | Leave to the platform; the server reads it |

Do not upload `.env` or put backend secrets in Vercel. On startup the backend creates the admin if one does not already exist and places the demo in a non-running state. Admin must configure and start the simulation from the dashboard.

## Frontend on Vercel

Import the same GitHub repository as a Vercel project. `vercel.json` already selects the static build. Set this Vercel build environment variable:

```text
KRIKBUZZ_API_BASE_URL=https://<your-render-service-domain>
```

Vercel runs `npm ci` and `npm run build`, which copies the static UI to `dist/` and writes the public backend origin into `runtime-config.js`. This value is an origin, not a secret. Redeploy after changing it.

The browser calls REST endpoints and opens `/ws` against that origin. The backend allows cross-origin requests and must be reachable over HTTPS/WSS from the Vercel site.

## First launch

1. Wait for the Render health check at `/api/health` to return `status: ok`.
2. Sign in using the environment-provisioned admin account.
3. If the stored demo is completed or has deliveries, select **Reset match to 0**. This clears match-scoped data but preserves users and the setup.
4. Enter team names, eleven players per team, starting batting/bowling sides, opening batters, opening bowler, venue, match name, and overs. Save the setup.
5. Select **Start simulation**. The backend emits the first delivery immediately, then continues at three-second intervals. It does not auto-start on deploy or restart.

## Local and pre-deploy checks

```bash
npm ci
npm test
npm run build
```

For local combined frontend/backend use, set `.env` from `.env.example` and run `npm start`. Leave `KRIKBUZZ_API_BASE_URL` unset for same-origin local requests.

## Operational limits

The current state adapter uses a single JSONB document row and a single-process WebSocket hub. This is not a 100,000-fan design. A larger rollout needs normalized event tables, Redis pub/sub between socket instances, load tests against the deployed service, observability, backups, and capacity planning. Local 50-client tests do not establish an internet-facing latency SLA.
