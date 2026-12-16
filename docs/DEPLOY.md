# Meridian Production Deployment Guide (Render + Supabase)

This document provides the definitive guide for deploying the **Meridian Autonomous Invoicing & AR Clearinghouse** to **Render** using a managed **Supabase PostgreSQL** database.

---

## 1. Architectural Overview

```
                      +------------------------------------------+
                      |         Cloudflare Edge / DNS            |
                      +------------------------------------------+
                                           |
                                           v
                      +------------------------------------------+
                      |       Render Web Service (Node.js)       |
                      |  - Blueprint: render.yaml                |
                      |  - Runtime: Node 22 (LTS)                |
                      |  - Express 5 + Trust Proxy (1)           |
                      |  - Per-IP Rate Limiting (120 req/min)    |
                      |  - Failed-Auth Protection (10 req/min)   |
                      |  - Built Console (React 19 + AG Studio)  |
                      |  - Build & Migrate: prisma deploy        |
                      |  - Healthcheck: GET /api/live            |
                      +------------------------------------------+
                                    |                |
                (IPv4 Session Pooler)                | (HTTPS API)
                                    v                v
      +--------------------------------+   +-------------------------------+
      |      Supabase PostgreSQL       |   |       External Services       |
      | - PostgreSQL 16+ Engine        |   | - Groq LLM (gpt-oss-120b)     |
      | - Session Pooler (port 5432)   |   | - PayPal Sandbox Invoicing    |
      | - Data API (PostgREST): OFF    |   | - UptimeRobot (5-min pings)   |
      | - Automated Activity Anti-Pause|   | - GitHub Actions Keepalive    |
      +--------------------------------+   +-------------------------------+
```

### Key Invariants
1. **Single Database Connection URL**: `DATABASE_URL` points to the Supabase **Session Pooler** (port 5432) and is used for both application runtime queries and database migrations (`npx prisma migrate deploy`). No `DIRECT_URL` and no schema changes are required.
2. **Read-Only Public Judge Access**: `PUBLIC_JUDGE_LOGIN=true` enables instant one-click login for hackathon judges via the public `VIEWER_API_KEY`. The viewer role is structurally incapable of calling mutating endpoints (all POST/PUT/PATCH/DELETE endpoints return 403 `READ_ONLY_ROLE`), but can execute deterministic scenario replays.
3. **No Real Money Moves**: `PAYPAL_DISPATCH_ENABLED=false` guarantees that clearinghouse cases remain in sandbox simulation mode and never trigger real monetary transfers.
4. **Complete Error Masking**: In production (`NODE_ENV=production`), all internal database errors are mapped to 503 `DB_UNAVAILABLE` and uncaught exceptions to 500 `INTERNAL` with a sanitized `requestId`. File paths, SQL strings, and stack traces never reach client responses.

---

## 2. Supabase PostgreSQL Provisioning & Setup

### Step 1: Create Supabase Project
1. Log in to [Supabase](https://supabase.com).
2. Click **New Project**.
3. Choose a name (e.g. `meridian-production`).
4. Generate a strong database password (store securely).
5. Select a region close to your Render deployment (e.g. **US East / North Virginia** or **US West / Oregon**).

### Step 2: Disable the Public Data API
Meridian communicates exclusively with PostgreSQL via Prisma using direct TLS socket connections. Leaving Supabase's public PostgREST Data API enabled exposes table endpoints unnecessarily.
1. In the Supabase Dashboard, navigate to **Project Settings** -> **API**.
2. Under **Data API**, toggle **Data API OFF** (Disable PostgREST API).

### Step 3: Configure the Session Pooler Connection String
1. In the Supabase Dashboard, navigate to **Project Settings** -> **Database**.
2. Scroll to **Connection string** and select the **Session Pooler** tab.
3. Verify that the port is **`5432`** (Session Mode, **not** 6543 Transaction Mode).
4. The connection string format is:
   ```
   postgresql://postgres.[project-ref]:[YOUR-PASSWORD]@aws-0-[region].pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5&pool_timeout=20
   ```

#### Why Session Pooler on Port 5432 (and NOT Direct Connection)?
- **IPv4 vs IPv6 Routing**: Supabase's direct connection host (`db.[project-ref].supabase.co:5432`) resolves exclusively to IPv6 addresses. Free Render web service instances operate on IPv4-only outbound networks. Connecting directly from Render to Supabase direct will result in `ENETUNREACH` or connection timeout errors. The Supabase Pooler (`pooler.supabase.com`) resolves to IPv4 and connects seamlessly.
- **Prisma Migration Advisory Locks**: Prisma migrations (`npx prisma migrate deploy`) require session-level PostgreSQL advisory locks (`pg_advisory_lock`) and session-level transactional DDL. Supabase's Transaction Pooler (port 6543) operates in PgBouncer transaction mode, which terminates session locks after each statement, causing migration lock errors. The Session Pooler (port 5432) allocates a dedicated session connection, allowing Prisma migrations to run cleanly without needing a separate `DIRECT_URL`.
- **Connection Parameter Tuning**:
  - `sslmode=require`: Guarantees TLS encryption between Render and Supabase.
  - `connection_limit=5`: Bounds connection usage to 5 connections per web instance, well within Supabase's free tier pool ceiling (15 connections).
  - `pool_timeout=20`: Aborts stalled connection attempts after 20 seconds.

---

## 3. Supabase Free Tier Keepalive & Anti-Pause Strategy

Supabase automatically pauses free-tier projects if they receive no database queries for 7 consecutive days. When paused, the database rejects all connections until manually resumed.

### Dual Keepalive Solution
Meridian implements a two-tier keepalive system that ensures regular database reads without manual intervention:

1. **Primary: External Uptime Monitoring (UptimeRobot / BetterUptime)**:
   - Configure an HTTP monitor targeting `https://<your-render-subdomain>.onrender.com/api/health` every **5 minutes**.
   - **Why this works**: Unlike `/api/live` (which is an instant in-memory orchestrator check), `/api/health` performs a real database query against `audit_ledger_entries` to inspect the latest cryptographic sequence number. Every ping executes an authentic `SELECT` query, resetting Supabase's inactivity timer.
2. **Redundant: GitHub Actions Cron Workflow**:
   - The repository includes [.github/workflows/keepalive.yml](file:///.github/workflows/keepalive.yml) scheduled to run every **6 hours**:
     ```yaml
     schedule:
       - cron: '0 */6 * * *'
     ```
   - Executes `curl -fsS --retry 3 "${TARGET_URL}/api/health"`.
   - Set the repository secret `HOSTED_APP_URL` in GitHub to your Render URL.

### What to Do If the Database Is Paused
1. Log in to [Supabase](https://supabase.com).
2. The project dashboard will display a warning: *"Project is paused due to inactivity"*.
3. Click **Resume Project**.
4. The database will spin back up and resume accepting connections within 60 to 90 seconds. No data is lost.

### Disaster Recovery & Seeding on Free Tier
Supabase free tier does not include automated point-in-time recovery (PITR) backups. If a database is reset or needs fresh demo data:
1. Run migrations: `npx prisma migrate deploy`
2. Run the idempotent hosted seeder:
   ```bash
   ALLOW_HOSTED_SEED=true npx tsx scripts/seed-hosted.ts
   ```
   This immediately restores all demo agents, counterparties, ~40 clearinghouse cases across all statuses, open receivables, and verifies cryptographic ledger chain integrity.

### Weekly Operator Checklist
- [ ] Check UptimeRobot monitor status (200 OK).
- [ ] Verify Render service dashboard status ("Live").
- [ ] Check Supabase project state ("Active").
- [ ] Probe `GET /api/ledger/verify` to confirm hash chain integrity (`valid: true`).

---

## 4. Render Blueprint Deployment (`render.yaml`)

Meridian uses Render's **Infrastructure as Code (Blueprint)** specification.

### Step 1: Connect Repository to Render
1. Log in to [Render](https://dashboard.render.com).
2. Click **New** -> **Blueprint**.
3. Select your `meridian` Git repository and branch (`main`).
4. Render will detect [render.yaml](file:///render.yaml).

### Step 2: Configure Secrets in Render Dashboard
Render will prompt you to provide values for variables declared with `sync: false`:

| Variable | Value Description | Example / Generation |
| :--- | :--- | :--- |
| `DATABASE_URL` | Supabase Session Pooler connection string | `postgresql://postgres.[ref]:[pass]@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5&pool_timeout=20` |
| `ACTION_TOKEN_SECRET` | 32-byte hexadecimal random secret | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ADMIN_API_KEY` | Admin bearer token (min 32 chars) | `node -e "console.log('admin_' + require('crypto').randomBytes(28).toString('hex'))"` |
| `VIEWER_API_KEY` | Public viewer bearer token (min 32 chars) | `node -e "console.log('viewer_' + require('crypto').randomBytes(28).toString('hex'))"` |
| `SCENARIO_AGENT_SECRET` | Agent scenario HMAC secret (min 32 chars) | `node -e "console.log('scenario_' + require('crypto').randomBytes(28).toString('hex'))"` |
| `LLM_API_KEY` | Groq OpenAI-compatible API Key | `gsk_...` |
| `PAYPAL_CLIENT_ID` | PayPal Sandbox Client ID | From PayPal Developer Dashboard |
| `PAYPAL_CLIENT_SECRET` | PayPal Sandbox Secret | From PayPal Developer Dashboard |
| `PAYPAL_WEBHOOK_ID` | Webhook ID (from register script) | Generated in Step 4 |
| `VITE_AG_LICENSE_KEY` | Optional AG Grid Enterprise trial license | Optional string |

### Step 3: Apply Blueprint
Click **Apply**. Render will execute:
1. **Build & Migration Phase**:
   ```bash
   npm ci --include=dev && npm --prefix console ci --include=dev && npx prisma migrate deploy && npm run build
   ```
   *(Note: On Render's Free tier, database migrations run during the build command, as pre-deploy commands require a paid instance type).*
2. **Start Phase**:
   ```bash
   node dist/src/server.js
   ```
3. **Health Check**:
   Render polls `/api/live` until HTTP 200 is returned, then routes public traffic to the new instance.

### Step 4: Register the PayPal Sandbox Webhook
Once the Render web service is live, register the PayPal webhook for payment settlement:
```bash
npx tsx scripts/register-webhook.ts https://<your-render-subdomain>.onrender.com
```
This lists existing sandbox webhooks, creates one for `INVOICING.INVOICE.PAID` targeting `https://<your-render-subdomain>.onrender.com/api/webhooks/paypal`, and prints the new `PAYPAL_WEBHOOK_ID`. Add this ID to your Render environment variables.

### Step 5: Seed the Hosted Database
Seed demo counterparties, agents, cases, and cryptographic ledger entries:
```bash
ALLOW_HOSTED_SEED=true npx tsx scripts/seed-hosted.ts
```

### Step 6: Run Hosted Smoke Verification
Verify the deployment with the automated smoke suite:
```bash
npx tsx scripts/hosted-smoke.ts https://<your-render-subdomain>.onrender.com
```

---

## 5. Complete Environment Variables Matrix

| Environment Variable | Hosted Default Value | Sensitive | Purpose & Invariant |
| :--- | :--- | :---: | :--- |
| `NODE_ENV` | `production` | No | Enables production error masking and security guards. |
| `NODE_VERSION` | `22.15.0` | No | Pins Node.js runtime version (`undici` requires `>= 22.15.0`). |
| `PORT` | `3000` | No | Internal port for Express web server. |
| `DATABASE_URL` | *(Supabase Session Pooler URL)* | **Yes** | Single connection URL on port 5432 for runtime and migrations. |
| `ACTION_TOKEN_SECRET` | *(Generated 64-char hex)* | **Yes** | HMAC signing secret for single-use dispatch action tokens. |
| `ADMIN_API_KEY` | *(Generated 64-char hex)* | **Yes** | Admin authentication key (case approvals, limits, agent policies). |
| `VIEWER_API_KEY` | *(Generated 64-char hex)* | **Yes** | Public read-only key used by `PUBLIC_JUDGE_LOGIN`. |
| `SCENARIO_AGENT_SECRET`| *(Generated 64-char hex)* | **Yes** | Secret for deterministic billing agent replay HMACs. |
| `POLICY_PER_INVOICE_CAP`| `100.00` | No | Hard per-invoice ceiling in USD. |
| `POLICY_VELOCITY_WINDOW_DAYS`| `7` | No | Recipient velocity window. |
| `POLICY_VELOCITY_MAX` | `1` | No | Max invoices per recipient per velocity window. |
| `POLICY_COOLDOWN_SECONDS`| `15` | No | Cooldown window between consecutive agent runs. |
| `POLICY_CONFIDENCE_THRESHOLD`| `0.70` | No | Minimum agent confidence score required for auto-clear. |
| `POLICY_ALLOWED_CURRENCIES`| `USD` | No | Permitted billing currencies. |
| `POLICY_UNKNOWN_COUNTERPARTY_OUTCOME`| `ESCALATE` | No | Outcome for unverified counterparties. |
| `PAYPAL_CLIENT_ID` | *(PayPal Sandbox ID)* | **Yes** | Sandbox OAuth client credentials. |
| `PAYPAL_CLIENT_SECRET` | *(PayPal Sandbox Secret)* | **Yes** | Sandbox OAuth client credentials. |
| `PAYPAL_BASE_URL` | `https://api-m.sandbox.paypal.com`| No | Sandbox PayPal Invoicing API endpoint. |
| `PAYPAL_WEBHOOK_ID` | *(PayPal Webhook ID)* | **Yes** | Registered sandbox webhook ID for signature verification. |
| `PAYPAL_DISPATCH_ENABLED`| `false` | No | Safety invariant: guarantees no real money moves in demo. |
| `PAYPAL_REQUEST_TIMEOUT_MS`| `15000` | No | PayPal HTTP client timeout in ms. |
| `ACTION_TOKEN_TTL_SECONDS`| `300` | No | Action token validity window in seconds. |
| `WEBHOOK_WORKER_INTERVAL_MS`| `15000` | No | Reconciliation worker polling interval. |
| `RECONCILE_GRACE_SECONDS`| `120` | No | Grace period before lagging case reconciliation. |
| `LLM_BASE_URL` | `https://api.groq.com/openai/v1`| No | Groq OpenAI-compatible API base URL. |
| `LLM_API_KEY` | *(Groq API Key)* | **Yes** | Server-side LLM credentials (never exposed to client). |
| `LLM_MODEL` | `openai/gpt-oss-120b` | No | Primary LLM model for billing agent and AI proxy. |
| `LLM_FALLBACK_BASE_URL`| `https://api.groq.com/openai/v1`| No | Fallback provider base URL. |
| `LLM_FALLBACK_API_KEY`| *(Optional API Key)* | **Yes** | Fallback credentials. |
| `LLM_FALLBACK_MODEL` | `openai/gpt-oss-120b` | No | Fallback model identifier. |
| `LLM_MIN_INTERVAL_MS` | `2500` | No | Free-tier request pacing interval. |
| `LLM_TIMEOUT_MS` | `30000` | No | LLM call timeout in ms. |
| `AGENT_LIVE_MODE_ENABLED`| `false` | No | Restricts live LLM spend in public demo. |
| `AGENT_RUNS_ENABLED` | `true` | No | Enables scenario execution pipeline. |
| `VIEWER_CAN_RUN_REPLAY`| `true` | No | Allows judges to trigger deterministic scenario replays. |
| `VIEWER_REPLAY_RUNS_PER_HOUR`| `20` | No | Rate limit cap for public judge replays. |
| `LLM_MAX_LIVE_RUNS_PER_HOUR`| `20` | No | Hard cap on live model executions. |
| `PUBLIC_JUDGE_LOGIN` | `true` | No | Shows "Enter as read-only judge" button on login screen. |
| `CONSOLE_ENABLED` | `true` | No | Serves compiled React 19 + AG Studio Trust Console. |
| `AI_ASSISTANT_ENABLED` | `true` | No | Enables AG Studio Trust Auditor AI Assistant. |
| `VIEWER_CAN_USE_AI` | `true` | No | Allows read-only judges to chat with Trust Auditor. |
| `AI_PROXY_REQUESTS_PER_MINUTE`| `10` | No | Sliding-window rate limit on AI chat proxy. |
| `AI_PROXY_DAILY_CAP` | `100` | No | Daily quota cap on AI completions proxy. |
| `AI_MAX_TOKENS` | `1200` | No | Maximum token generation cap per prompt. |
| `VITE_AG_LICENSE_KEY` | *(Optional license)* | **Yes** | AG Grid / AG Studio Enterprise license key. |
