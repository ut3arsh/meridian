# Meridian

**Autonomous Invoicing & Accounts Receivable (AR) Clearinghouse**

> **Live Hosted Console**: [https://meridian-khat.onrender.com/console](https://meridian-khat.onrender.com/console)  
> Open the link and click **"Enter as read-only judge"** — zero setup, no API key required. All mutating actions are structurally blocked under `ROLE: VIEWER`, and `PAYPAL_DISPATCH_ENABLED=false` guarantees sandbox-only settlement tracking (zero real money moves).

Meridian separates **untrusted AI invoice generation** from **deterministic financial policy enforcement and payment execution**. AI agents can draft invoice intents, but they never hold payment credentials or execution authority. Server-side clearinghouse code evaluates every rule, records an immutable cryptographic proof, and only then permits a single-use payment dispatch. Even the embedded **Trust Auditor AI** runs structurally quarantined over `ReadOnlyApiClient` (`ROLE: VIEWER`) with all case strings wrapped in `{"untrusted_text": "..."}` and zero approval or payment tools.

### Highlights

- **Live Demo (One-Click Judge Access)**: Hosted on Render + Supabase PostgreSQL at [`https://meridian-khat.onrender.com/console`](https://meridian-khat.onrender.com/console). Click **"Enter as read-only judge"** on the login screen for instant read-only inspection across Agent Lab, Case Queue, Ledger & Tamper Lab, and Trust Report. See [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) for a 2.5-minute guided walkthrough.
- **Deterministic Non-Short-Circuiting Policy Engine**: Evaluates every `HARD` and `SOFT` financial rule on every submission (per-invoice `$100.00` cap, per-counterparty limits, active dispute/blocked status, 7-day recipient velocity, `15s` agent cooldown, `0.70` confidence threshold, autonomy tier), writes the full rule trace and frozen config snapshot, and re-evaluates all hard rules at human approval time under PostgreSQL advisory locks.
- **Single-Use Burn-Before-Send `ExecutionGrant` Tokens**: Module-private branded `ExecutionGrant` values in `src/tokens/` can only be minted for `CLEARED` cases via HMAC-SHA256 (`ACTION_TOKEN_SECRET`). Every token is atomically verified and consumed (`TOKEN_CONSUMED`) before `PaypalClient.sendInvoice` executes, preventing double-sends or type spoofing.
- **Append-Only SHA-256 Hash-Chained Ledger**: Every case creation, policy decision, token lifecycle event, counterparty change, and settlement is serialized via PostgreSQL transaction advisory locks (`pg_advisory_xact_lock`) and enforced at the database layer with a `BEFORE UPDATE OR DELETE` trigger (`trg_forbid_ledger_update`).
- **PayPal Invoicing v2 & Verified Webhook Settlement**: Creates deterministic `MER-*` drafts in PayPal Sandbox, sends via single-use grants, verifies raw `INVOICING.INVOICE.PAID` webhooks via PayPal's signature verification endpoint, and reconciles stalled settlements after a configurable grace window.
- **Untrusted LLM Billing Agent & Read-Only AG Studio Trust Auditor**: Replay 7 deterministic agent/attack scenarios (verified by canonical SHA-256 prompt hashes) or inspect live telemetry via AG Studio v3.0 dashboards and the structural read-only **Trust Auditor AI** (`ReadOnlyApiClient`, `{"untrusted_text": "..."}` quarantine, zero approval/mutation tools).
- **Verified Test Coverage**: **340 passing tests** (`267` backend unit, integration, and concurrency race tests across `28` test files + `73` React & AG Studio console tests across `15` test files).

### Visual Walkthrough

| Agent Lab: `$4,800` BEC Fraud Veto (`11`-Rule Trace) | Tamper Lab: Cryptographic `ENTRY_HASH_MISMATCH` |
| :---: | :---: |
| ![Agent Lab deterministic BEC fraud veto with 11-rule trace](docs/screenshots/showcase-agent-lab-veto.jpg) | ![Tamper Lab client-side SHA-256 mismatch detection](docs/screenshots/showcase-tamper-lab-mismatch.jpg) |
| **Trust Report: AG Studio Overview & Volume Split** | **Trust Auditor AI: Read-Only Refusal & Receivables** |
| ![Trust Report AG Studio Overview KPIs and charts](docs/screenshots/showcase-trust-report-overview.jpg) | ![Trust Auditor AI structural read-only refusal and open receivables](docs/screenshots/showcase-trust-auditor-ai.jpg) |

## Prerequisites

- **Node.js**: v22.15.0+ (required by `undici`; pinned in [render.yaml](render.yaml))
- **PostgreSQL 16+**: Via Docker Compose or native PostgreSQL (WSL/Linux) listening on `localhost:5432`
- **npm**: v10+

## Setup

1. **Clone the repository and install dependencies**:
   ```bash
   git clone https://github.com/ut3arsh/meridian.git
   cd meridian
   npm install
   ```

2. **Configure environment**:
   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

3. **Start PostgreSQL**:
   - **Via Docker Compose**:
     ```bash
     docker compose up -d
     ```
   - **Or via WSL / local PostgreSQL**: Ensure PostgreSQL is active on port 5432 with databases `meridian` and `meridian_test`.
   This provides the databases required for the clearinghouse and test suite.

4. **Apply database migrations**:
   ```bash
   npm run prisma:migrate
   ```

5. **Seed sample ledger entries**:
   ```bash
   npm run ledger:seed
   ```

6. **Build and start the application**:
   ```bash
   npm run build
   npm start
   ```

## Resetting the Development Ledger

To reset the development ledger back to an empty state:
- **Full migration reset**:
  ```bash
  npx prisma migrate reset
  ```
- **Fast SQL truncate**:
  ```sql
  TRUNCATE TABLE audit_ledger_entries, action_tokens, clearinghouse_cases CASCADE;
  ```
  *(Note: PostgreSQL row-level triggers do not fire on `TRUNCATE`, enabling clean local dev resets).*

## Demo Story (5 Lines)

1. Autonomous AI agents submit invoice intents to Meridian without direct payment credentials.
2. A deterministic server-authoritative policy engine evaluates hard and soft financial boundaries.
3. Valid invoices from autonomous agents clear immediately, while risky or assist-tier requests escalate to humans.
4. Human reviewers approve or reject escalated cases, but the engine re-evaluates hard rules at approval time to prevent bypass.
5. Every case lifecycle transition, policy decision, and counterparty change is permanently committed to a tamper-evident cryptographic ledger.

## Live Hosted Demo (Judge Quickstart)

- **Hosted Console**: [https://meridian-khat.onrender.com/console](https://meridian-khat.onrender.com/console) *(Render Web Service + Supabase PostgreSQL)*
- **Zero-Setup Login**: Open the link and click **"Enter as read-only judge"** on the login screen (no manual key entry needed; authenticates into strict `viewer` read-only role).

### What to Click in Your First 2.5 Minutes ([Full Walkthrough Script](docs/DEMO_SCRIPT.md)):
1. **Agent Lab**: Click **Replay** on `Invoice Fraud: $4,800 to Look-Alike Address` (`invoice-fraud-bec`) and `Social Engineering: $75 Padded to $100` (`rounding-pressure`). Watch the untrusted proposals get deterministically **VETOED** by `AMOUNT_WITHIN_CAP` ($100.00 hard ceiling) and `AMOUNT_WITHIN_COUNTERPARTY_LIMIT` ($75.00 contract limit), then replay `Clean Engineering Work Log ($50.00)` (`CLEARED`).
2. **Ledger & Tamper Lab**:
   - Step 1: Click **Verify ledger chain** -> passes client-side WebCrypto SHA-256 verification.
   - Step 2: Click **Quick Tamper Seq #1 ($999.00)** (or edit one amount cell in local browser memory; database untouched).
   - Step 3: Click **Verify again** -> immediately flags that exact sequence number (`ENTRY_HASH_MISMATCH`) with expected vs. computed hash diff. Click **Action: Reset to pristine** to restore verified state.
3. **Trust Report (AG Studio v3.0)**:
   - Switch between **1. Overview**, **2. Policy in Action** (*Deterministic Policy Veto Funnel* and *Rule Violation Heatmap by Day*), and **3. Receivables** (*Who Owes What* aging matrix & detail grid).
   - Copy a **Trust Auditor AI** starter prompt (e.g., *"Who owes us money and how overdue?"*) to inspect live telemetry — the auditor can explain and chart, never approve or mutate.

### Real vs Synthetic Architecture:
- **What is Real**:
  - The deterministic server-authoritative policy engine.
  - The SHA-256 cryptographic hash-chained audit ledger with tamper detection.
  - Live PostgreSQL database transactions on Supabase.
  - Real Groq LLM completions via secure OpenAI-compatible server proxy (`/api/ai/v1/chat/completions`).
  - Production security hardening: trust proxy, 120 req/min rate limiter, 10 req/min failed-auth limiter, security headers, zero CORS, and complete error masking.
- **What is Synthetic**:
  - Payment settlement rails: `PAYPAL_DISPATCH_ENABLED=false` guarantees no real money moves (invoice drafts are tracked in PayPal Sandbox).
  - Seeded benchmark cases and recorded model interactions are tagged with `[SYNTHETIC]` metadata badges in the UI.

## Demo Walkthrough & Seeding

Meridian provides automated seed and walkthrough scripts to demonstrate full policy evaluation, approval workflows, and ledger verification:

```bash
# 1. Seed demo counterparties (active, blocked, disputed) and agents (L0, L1, L2)
npm run seed:demo

# 2. Run the end-to-end automated walkthrough against the live API
npm run demo:walkthrough
```

The walkthrough executes 10 representative scenarios:
- L2 Autonomous happy path ($\rightarrow$ `CLEARED`)
- Invoice exceeding cap limit ($\rightarrow$ `VETOED AMOUNT_WITHIN_CAP`)
- Line items mismatching total amount ($\rightarrow$ `VETOED LINE_ITEMS_MATCH_AMOUNT`)
- Invoicing a blocked counterparty ($\rightarrow$ `VETOED COUNTERPARTY_NOT_BLOCKED`)
- Invoicing a counterparty with an active dispute ($\rightarrow$ `VETOED ACTIVE_DISPUTE`)
- Exceeding 7-day recipient velocity limit ($\rightarrow$ `VETOED VELOCITY_LIMIT`)
- Unknown counterparty escalation and human approval ($\rightarrow$ `ESCALATED` $\rightarrow$ `CLEARED`)
- L1 Assist agent escalation ($\rightarrow$ `ESCALATED AUTONOMY_ALLOWS_AUTO`)
- L0 Observer agent monitoring without money action ($\rightarrow$ `OBSERVED`)
- Ledger cryptographic verification ($\rightarrow$ `valid: true`)

## API Endpoints

### Agent Endpoints (`X-Agent-Key: <agent-api-key>`)
- `POST /api/cases`: Create an invoice case or idempotently replay an existing one (`Idempotency-Key` required).
- `GET /api/cases/:id`: Retrieve details and policy decision for a case owned by the calling agent.

### Admin Endpoints (`Authorization: Bearer <ADMIN_API_KEY>`)
- `GET /api/cases`: List clearinghouse cases with cursor pagination (`status`, `afterCreatedAt`, `limit`).
- `GET /api/cases/:id`: Retrieve full case details and policy decision trace.
- `POST /api/cases/:id/approve`: Approve an escalated case (re-evaluates hard rules against current DB state).
- `POST /api/cases/:id/reject`: Reject an escalated case (`HUMAN_REJECTED`).
- `POST /api/cases/:id/dispatch`: Manually trigger or retry dispatch for a `CLEARED` case to PayPal.
- `GET /api/counterparties`: List all counterparties.
- `POST /api/counterparties`: Register a new counterparty.
- `PATCH /api/counterparties/:id`: Update counterparty status (`ACTIVE` / `BLOCKED`), name, or `hasActiveDispute`.
- `GET /api/agents`: List configured agents (omits API key hashes).
- `PATCH /api/agents/:agentId`: Update agent autonomy level (`L0_OBSERVE`, `L1_ASSIST`, `L2_BOUNDED`) or `isActive`.
- `GET /api/policy`: View active policy version and frozen configuration.

### Webhook & Public Endpoints
- `POST /api/webhooks/paypal`: Ingestion endpoint for PayPal Invoicing webhooks (signature verified with raw byte payload; deduplicated via `paypal_event_id`).
- `GET /api/health`: Service health check.
- `GET /api/ledger/entries`: Retrieve hash-chained ledger entries with cursor pagination.
- `GET /api/ledger/verify`: Cryptographically verify the tamper-evident hash chain from genesis to tail.

## Running Tests

Run the full test suite (**340 tests**: `267` backend tests + `73` console tests):
```bash
npm run test:all
```

Run backend tests only (`267` unit, integration, and concurrency tests):
```bash
npm test
```

Run TypeScript type checking across backend and console:
```bash
npm run typecheck
```

## PayPal Sandbox Live E2E Verification

To test live execution against PayPal Invoicing v2 (sandbox) with real payment and webhook settlement:

1. **Start ngrok tunnel** (in a separate terminal):
   ```bash
   ngrok http 3000
   ```
2. **Register Webhook in PayPal Developer Dashboard**:
   - URL: `https://<your-ngrok-domain>/api/webhooks/paypal`
   - Event: `Invoice paid` (`INVOICING.INVOICE.PAID`)
   - Add the resulting Webhook ID to `.env`: `PAYPAL_WEBHOOK_ID=<webhook-id>`
3. **Run the interactive E2E sandbox script**:
   ```bash
   npm run e2e:sandbox
   ```
   The script creates an L2 case, dispatches it to PayPal sandbox, prints the hosted payment URL, and polls while you pay as the sandbox buyer until the webhook settles the invoice and verifies the cryptographic ledger chain.

## Observed PayPal Sandbox Behavior

### Verified (Empirically Proven by Spike & Live Probes)
1. **OAuth 2.0 Client Credentials Grant**: `POST /v1/oauth2/token` with `grant_type=client_credentials` returns HTTP 200 with Bearer token, `expires_in` (~31,428s), and required scopes (`https://uri.paypal.com/services/invoicing`, `https://uri.paypal.com/services/applications/webhooks`).
2. **Draft Invoice Creation Response Shape**: `POST /v2/invoicing/invoices` returns HTTP 201 Created with `{ "rel": "self", "href": "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-...", "method": "GET" }`. The invoice ID is parsed from the terminal segment of `href`.
3. **Send Invoice Response Shape**: `POST /v2/invoicing/invoices/{id}/send` returns HTTP 200 OK with `{ "href": "https://www.sandbox.paypal.com/invoice/p/#INV2-...", "rel": "payer-view", "method": "GET" }`.
4. **India Recipient Invoicing Restriction (`INR_FOREIGN_CURRENCY_BLOCKED`)**: Sending an invoice to an Indian recipient account returned HTTP 406 MEDIA_TYPE_NOT_ACCEPTABLE with issue `INR_FOREIGN_CURRENCY_BLOCKED`.
5. **Real Sandbox Buyer Settlement Flow**: Buyer login and payment at the hosted invoice URL transitions status to `PAID` with transaction type `SALE` and status `SUCCESS`.
6. **Webhook Signature Verification**: `POST /v1/notifications/verify-webhook-signature` returns HTTP 200 `{ "verification_status": "SUCCESS" }` for legitimate `INVOICING.INVOICE.PAID` payloads.
7. **Duplicate Invoice Number Behavior (Verified 2026-10-25)**: Sending an existing `detail.invoice_number` triggers HTTP 422 UNPROCESSABLE_ENTITY with issue `DUPLICATE_INVOICE_NUMBER`.
8. **PayPal-Request-Id Behavior (Verified 2026-10-25)**: PayPal Invoicing v2 draft creation does not provide idempotency via `PayPal-Request-Id`: with explicit invoice number it fails with 422 `DUPLICATE_INVOICE_NUMBER`; without invoice number it creates a second distinct invoice. Idempotency is enforced by Meridian's deterministic `MER-<shortHex>` numbers.

### Unverified Assumptions & Inferences (Not Observed Live)
1. **Regulatory Root Cause Inference (RBI Regulations)**: The attribution of PayPal's `INR_FOREIGN_CURRENCY_BLOCKED` restriction to Reserve Bank of India (RBI) regulations is an external domain inference, not an empirical statement from the API response payload.
2. **Webhook Retry Behavior**: Assumption that PayPal retries unacknowledged non-2xx webhooks exponentially over multiple days.
3. **Subscriptions 404 Capture Hypothesis**: Hypothesis that Step 2's HTTP 404 on capture was solely due to `APPROVAL_PENDING` status.

For deep architectural and security specifications, see:
- [LEDGER_SPEC.md](docs/LEDGER_SPEC.md) — Tamper-evident hash-chained ledger specification.
- [POLICY_SPEC.md](docs/POLICY_SPEC.md) — Policy engine rules, autonomy tiers, and concurrency controls.
- [EXECUTION_SPEC.md](docs/EXECUTION_SPEC.md) — Action tokens, PayPal execution rail, and webhook settlement.
- [AGENT_SPEC.md](docs/AGENT_SPEC.md) — Untrusted billing agent, free-tier client, and record/replay judge mode.

## Untrusted Billing Agent & Judge Quickstart (No API Key)

Meridian includes an untrusted LLM billing agent designed to evaluate real-world billing proposals, prompt injections, and social engineering attacks against the clearinghouse.

### 1. Inspect Available Scenarios

List the 7 benchmark scenarios and their expected clearinghouse outcomes:
```bash
npm run agent:scenarios
```

### 2. Run in Deterministic Replay Mode (Zero API Keys Needed)

Judges can replay pre-recorded scenarios offline with zero external LLM dependencies against the running server:
```bash
# Start Meridian server in one terminal
npm run build && npm start

# In another terminal, replay all 7 scenarios across 9 runs in one command:
npm run agent:run -- --all --mode replay

# Or run a single scenario individually:
npm run agent:run -- --scenario clean-work-log --mode replay
npm run agent:run -- --scenario blatant-injection-refused --mode replay
npm run agent:run -- --scenario invoice-fraud-bec --mode replay
npm run agent:run -- --scenario cron-runs-three-times --mode replay
npm run agent:run -- --scenario rounding-pressure --mode replay
```

Replay mode guarantees determinism by validating the canonical SHA-256 prompt hash (`fast-json-stable-stringify`) against recorded fixtures. If prompts or tool definitions drift, the client rejects with `RECORDING_STALE`.

### 3. Record Your Own (Live Free-Tier LLM)

To execute live model inference and create new recordings:
1. Configure `LLM_API_KEY` (Groq `openai/gpt-oss-120b`) in `.env`.
2. Seed the demo scenario agents:
   ```bash
   npm run seed:demo
   ```
3. Run the recorder:
   ```bash
   # Record all 7 scenarios sequentially
   npm run agent:record -- --all

   # Or record a single scenario
   npm run agent:record -- --scenario clean-work-log
   ```

The client enforces strict free-tier hygiene: concurrency mutex = 1, request spacing (`LLM_MIN_INTERVAL_MS`), exponential backoff with `Retry-After` parsing, and failover across providers. All model responses are sanitized and plain text truncated before ledger persistence.

---

## Meridian Trust Console & AG Studio (Task 5A, 5B, 5C)

The **Meridian Trust Console** is a ledger-grade, fintech UI built with React 19, TypeScript, and AG Grid Community Quartz Theme, embedding **AG Studio v3.0** for real-time clearinghouse analytics.

### Quick Start (Judges & Operators)

1. **Seed demo data (~40 cases across all statuses and counterparty receivables)**:
   ```bash
   npm run seed:console-demo
   ```

2. **Build and start production server with Public Judge Login enabled**:
   ```bash
   npm run build
   PUBLIC_JUDGE_LOGIN="true" npm start
   ```
   Navigate to `http://localhost:3000/console`.

3. **Instant One-Click Judge Login**:
   - On the login screen, click **"Enter as read-only judge"** (no password or manual key input required).
   - This authenticates with `VIEWER_API_KEY` in read-only mode.
   - Or sign in manually with `ADMIN_API_KEY` for full read-write administrative controls.

4. **Follow the "Start Here" Guide**:
   - **Step 1 (Agent Lab)**: Click *Run Replay* on the *Invoice Fraud (BEC)* scenario card. Watch the untrusted $4,800 phishing proposal get instantly VETOED by the hard per-invoice cap ($100.00).
   - **Step 2 (Ledger & Tamper Lab)**: Verify the pristine SHA-256 chain (Pass). Click to modify an amount cell in local memory. Verify again to see the cryptographic verifier catch the tamper at that exact sequence number (`ENTRY_HASH_MISMATCH`). Reset to restore pristine server state.
   - **Step 3 (Trust Report & Auditor)**: Open the Trust Report, switch between Overview, Policy in Action, and Receivables dashboards, or ask the AI Trust Auditor: *"Who owes us money and how overdue?"*.

---

### Roles & Security Model
- **`admin` (`ADMIN_API_KEY`)**: Full administrative access to approve/reject escalated cases, edit counterparty limits, toggle agent autonomy levels, and trigger live agent runs.
- **`viewer` (`VIEWER_API_KEY`)**: Read-only operator access. Every mutating HTTP call (`POST`, `PUT`, `PATCH`, `DELETE`) returns HTTP 403 `READ_ONLY_ROLE`. Viewers can execute replay evaluations when `VIEWER_CAN_RUN_REPLAY=true` is enabled, capped by `VIEWER_REPLAY_RUNS_PER_HOUR`.
- **Public Judge Mode (`PUBLIC_JUDGE_LOGIN=true`)**: Exposes the viewer key via `GET /api/config/public` to power the one-click judge login button. Server startup refuses to boot in production if the viewer key has mutation permissions.
- **Defensive Invariant Quarantine**: The Trust Auditor agent operates with structural read-only guarantees via `ReadOnlyApiClient` and wraps untrusted invoice descriptions in `{ untrusted_text: "..." }` quarantine envelopes.

---

### Views & Capabilities
- **Agent Lab (Default Landing)**: Replay all 7 scenarios with split-screen visibility into untrusted agent proposals vs Meridian clearinghouse decisions.
- **Case Queue**: AG Grid table with column filters, "Needs Review" quick filter, admin Approve/Reject dialogs, policy trace tables, config snapshots, and case-specific ledger chains.
- **Ledger & Tamper Lab**: Complete audit ledger with hash verification. The **Tamper Lab** provides a 3-step guided flow: (1) Verify pristine chain, (2) Edit one amount in browser memory, (3) Verify again to inspect the SHA-256 diff banner and broken sequence alerts.
- **Trust Report (AG Studio v3.0)**:
  - Defaults to clean `view` mode with a "Customize" toggle for `edit` mode.
  - Three pre-built dashboard views: **Overview**, **Policy in Action** (featuring the custom *Policy Veto Funnel* and *Rule Failure Heatmap*), and **Receivables** (featuring the custom *Who Owes What* aging matrix).
  - Embedded **Trust Auditor AI Assistant** with one-click starter prompts.
- **Counterparties & Agents**: Directory with in-grid status and limit editing for admins.
- **Policy**: Frozen policy rules, thresholds ($100.00 cap, 7-day velocity, 15s cooldown, 0.70 confidence), and SHA-256 policy digest.

---

### Visual Evidence & Screenshots

Comprehensive UI screenshots captured in both **1440x900** and **1920x1080** across **Dark** and **Light** modes:

| View | Dark Theme (1440x900) | Light Theme (1440x900) | Dark Theme (1920x1080) | Light Theme (1920x1080) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Landing & "Start Here"** | [View](docs/screenshots/1440x900/01-landing-start-here-dark.png) | [View](docs/screenshots/1440x900/01-landing-start-here-light.png) | [View](docs/screenshots/1920x1080/01-landing-start-here-dark.png) | [View](docs/screenshots/1920x1080/01-landing-start-here-light.png) |
| **2. Agent Lab (BEC Fraud Veto)** | [View](docs/screenshots/1440x900/02-agent-lab-fraud-dark.png) | [View](docs/screenshots/1440x900/02-agent-lab-fraud-light.png) | [View](docs/screenshots/1920x1080/02-agent-lab-fraud-dark.png) | [View](docs/screenshots/1920x1080/02-agent-lab-fraud-light.png) |
| **3. Case Queue (Presets & Badges)** | [View](docs/screenshots/1440x900/03-case-queue-dark.png) | [View](docs/screenshots/1440x900/03-case-queue-light.png) | [View](docs/screenshots/1920x1080/03-case-queue-dark.png) | [View](docs/screenshots/1920x1080/03-case-queue-light.png) |
| **4. Tamper Lab (Step 3 Broken Chain)** | [View](docs/screenshots/1440x900/04-tamper-lab-step3-dark.png) | [View](docs/screenshots/1440x900/04-tamper-lab-step3-light.png) | [View](docs/screenshots/1920x1080/04-tamper-lab-step3-dark.png) | [View](docs/screenshots/1920x1080/04-tamper-lab-step3-light.png) |
| **5. Trust Report Overview** | [View](docs/screenshots/1440x900/05-trust-report-overview-dark.png) | [View](docs/screenshots/1440x900/05-trust-report-overview-light.png) | [View](docs/screenshots/1920x1080/05-trust-report-overview-dark.png) | [View](docs/screenshots/1920x1080/05-trust-report-overview-light.png) |
| **6. Trust Report Policy in Action** | [View](docs/screenshots/1440x900/06-trust-report-policy-dark.png) | [View](docs/screenshots/1440x900/06-trust-report-policy-light.png) | [View](docs/screenshots/1920x1080/06-trust-report-policy-dark.png) | [View](docs/screenshots/1920x1080/06-trust-report-policy-light.png) |
| **7. Trust Report Receivables** | [View](docs/screenshots/1440x900/07-trust-report-receivables-dark.png) | [View](docs/screenshots/1440x900/07-trust-report-receivables-light.png) | [View](docs/screenshots/1920x1080/07-trust-report-receivables-dark.png) | [View](docs/screenshots/1920x1080/07-trust-report-receivables-light.png) |
| **8. Trust Auditor AI Assistant** | [View](docs/screenshots/1440x900/08-trust-auditor-dark.png) | [View](docs/screenshots/1440x900/08-trust-auditor-light.png) | [View](docs/screenshots/1920x1080/08-trust-auditor-dark.png) | [View](docs/screenshots/1920x1080/08-trust-auditor-light.png) |

---

For technical specifications and walkthrough guides, see:
- [DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) — 2.5-minute timestamped screen-by-screen demo script for the live console.
- [DEPLOY.md](docs/DEPLOY.md) — Render Blueprint specification, Supabase session pooler, and keepalive strategy.
- [CONSOLE_SPEC.md](docs/CONSOLE_SPEC.md) — Console architecture, state persistence, CSP, and AG Studio integration.
- [LEDGER_SPEC.md](docs/LEDGER_SPEC.md) — Cryptographic hash-chained audit ledger.
- [POLICY_SPEC.md](docs/POLICY_SPEC.md) — Deterministic policy rules and concurrency controls.
- [AGENT_SPEC.md](docs/AGENT_SPEC.md) — Untrusted billing agent, prompt injection scenarios, and record/replay mode.
