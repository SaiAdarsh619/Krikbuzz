# Live deployment

## Why this uses two hosts

Vercel can serve WebSockets from Functions, but this app currently runs its simulator timer and `ws` hub inside one ordinary Node process. Porting that process to Functions would require a separate simulator worker and serverless API/WebSocket adapters. For a shorter deployment, host the existing backend on Render or another long-running Node service and use Vercel for the static frontend.

## Backend on Render

Use the [Render Blueprint deploy link](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FSaiAdarsh619%2FKrikbuzz). The checked-in `render.yaml` sets Node, region, build/start commands, health check, a generated JWT secret, and asks for backend secrets. Enter these values when Render prompts:

- `DATABASE_URL`: Neon pooled PostgreSQL connection string
- `ADMIN_EMAIL`: administrator email
- `ADMIN_PASSWORD`: strong, unique administrator password
- `GROQ_API_KEY`: Groq key (optional, but required for live AI moderation/commentary)

`ADMIN_NAME` defaults to `Match Admin`. The Blueprint sets `ADMIN_SYNC_ON_STARTUP=true`, so Render synchronizes this configured admin on startup and demotes other stored admins to fans. Password changes invalidate old sessions. Leave the flag false locally when sharing Neon to avoid a local `.env` overwriting Render credentials. Never paste backend secrets into GitHub or Vercel. The Blueprint currently selects Render Free so the first deployment does not create a paid service. Free services spin down after 15 minutes without inbound traffic and may take about a minute to wake. They are unsuitable for an always-live match; upgrade to an always-on plan before client evaluation.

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
