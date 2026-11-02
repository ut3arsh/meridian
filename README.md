# Meridian

Meridian is an Autonomous Invoicing and Accounts Receivable (AR) Clearinghouse. AI agents draft PayPal invoices, deterministic code decides whether they may be sent based on policy evaluation, and every state change is written to a tamper-evident hash-chained ledger. This repository provides the cryptographic ledger engine, verification endpoints, and clearinghouse database schema.

## Prerequisites

- **Node.js**: v20+ (tested with v24)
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
- Ledger cryptographic verification verification ($\rightarrow$ `valid: true`)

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

Run the full Vitest test suite:
```bash
npm test
```

Run TypeScript type checking:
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

## Meridian Trust Console (Task 5A)

The **Meridian Trust Console** is a ledger-grade, fintech UI built with React 19, TypeScript, and AG Grid Community Quartz Theme.

### Quick Start
1. **Seed demo data (~40 cases across all statuses)**:
   ```bash
   npm run seed:console-demo
   ```
2. **Build and start production server**:
   ```bash
   npm run build
   npm start
   ```
   Navigate to `http://localhost:3000/console`.

3. **Or run Vite in hot-reloading dev mode**:
   ```bash
   # In terminal 1: run Meridian backend
   npm run dev

   # In terminal 2: run console dev server
   npm run console:dev
   ```
   Open `http://localhost:5173/console/`.

4. **Run Smoke Test**:
   ```bash
   npm run smoke:test
   ```

### Roles & Authentication
Sign in using your environment keys:
- **`ADMIN_API_KEY`**: Full administrative access to approve/reject escalated cases, modify counterparty limits, update agent autonomy levels, and trigger live agent runs.
- **`VIEWER_API_KEY`**: Read-only operator access. Mutating actions return 403 `READ_ONLY_ROLE`. Viewers can execute replay scenario evaluations when `VIEWER_CAN_RUN_REPLAY=true` is enabled, capped by `VIEWER_REPLAY_RUNS_PER_HOUR`.

### Views
- **Case Queue**: AG Grid table with column filters, "Needs Review" quick filter, admin Approve/Reject modals, policy evaluation trace tables, config snapshots, and case-specific ledger chains.
- **Ledger Audit & Tamper Lab**: Complete audit ledger with hash verification. The **Tamper Lab** loads entries into browser memory, allowing operators to test client-side WebCrypto SHA-256 verification and tamper detection without mutating server data.
- **Counterparties & Agents**: Directory with in-grid status and limit editing for admins.
- **Agent Lab**: Side-by-side comparison of autonomous agent proposals against Meridian policy decisions, with replay execution and cooldown rate-limit indicators.
- **Policy**: Frozen policy rules, thresholds ($100.00 per-invoice cap, 7-day velocity, 60s cooldown, 0.70 confidence), and SHA-256 policy digest.
- **Trust Report**: Full operational and compliance analytics powered by **AG Studio v3.0**, with custom widgets and an embedded Trust Auditor AI agent.

---

## Meridian Trust Report & AG Studio Analytics (Task 5B)

The **Meridian Trust Report** embeds **AG Studio v3.0** (`ag-studio: 3.0.0`, `ag-studio-react: 3.0.0`, `ag-grid-enterprise: 36.2.0`, `ag-charts-enterprise: 14.2.0`) to provide real-time, interactive clearinghouse analytics.

### Multi-Page Dashboard
- **1. Overview**: Operational metrics, settled volume ($), settlement status donut charts, agent autonomy distribution column charts, and cursor-paged summary case grids.
- **2. Policy in Action**: In-depth rule enforcement telemetry featuring the **Policy Veto Funnel** and **Rule Failure Heatmap** alongside the detailed rule evaluation results grid.
- **3. Receivables**: Financial exposure and aging analysis featuring the **Who Owes What** widget with color-coded aging buckets (`0-7d Current`, `8-30d Aging`, `31d+ Critical`), active dispute flags (`DISPUTE`), and synthetic invoice tags (`[SYNTHETIC]`).

### Custom Widgets
1. **`veto-funnel`**: 3-stage visual pipeline tracking cases from submission through hard invariant checks to final disposition (Cleared, Escalated, Vetoed) with conversion ratios.
2. **`who-owes-what`**: Grouped counterparty receivables showing outstanding balance, invoice counts, oldest age, and dispute/synthetic indicators. Rendered safely as pure text.
3. **`rule-heatmap`**: 2D rule failure frequency matrix across rolling calendar days.

### Trust Auditor Agent & AI Assistant
- Integrated into AG Studio's AI Assistant panel via `AgLlmAdapter`.
- Powered by an OpenAI-compatible backend AI proxy (`POST /api/ai/v1/chat/completions`) connecting upstream to Groq (`openai/gpt-oss-120b`).
- Equipped with 4 read-only audit tools:
  - `explain_case`: Full case and rule evaluation traces. Untrusted text is strictly quarantined in `{ untrusted_text: "..." }`.
  - `verify_ledger`: Cryptographic SHA-256 hash-chain verification of ledger entries.
  - `list_open_receivables`: Outstanding receivables grouped by counterparty.
  - `draft_nudge`: Safe collection reminder drafting (tagged `"status": "draft, never sent"` with zero dispatch capability).
- Enforces client-side read-only guarantees via `readOnlyApiClient` (non-GET HTTP methods throw `ReadOnlyViolationError`).

---

## Security Model

Meridian implements defense-in-depth across four architectural pillars:

### 1. Untrusted Agent Boundary Isolation
- Autonomous agents have **zero access** to payment credentials, tokens, or live rails.
- Model proposals are treated as untrusted user submissions.
- Prompt injections and social engineering attempts in invoices or work logs cannot alter execution; all policy checks execute in deterministic TypeScript code outside the model context.
- Transport aliasing (`+<shortRunId>`) in test scenarios ensures clean, repeatable runs without velocity collisions.

### 2. Deterministic Server-Authoritative Policy Engine
- Policy parameters are frozen at startup with an immutable SHA-256 digest.
- Invariants (hard caps, line item math, blocked counterparties, active disputes) are strictly evaluated before any case clearance.
- Escalated case approvals re-evaluate hard invariants against live database state, ensuring human reviewers cannot accidentally bypass safety limits.
- Every state transition is recorded in an immutable, append-only, SHA-256 hash-chained ledger backed by database triggers.

### 3. Read-Only Trust Auditor & Untrusted Text Quarantine
- The Trust Auditor agent operates with structural read-only guarantees: `ReadOnlyApiClient` throws immediately on non-GET calls.
- The agent has zero mutation tools; collection drafts are isolated drafts that cannot trigger transmissions.
- External case text is quarantined in `{ untrusted_text: "..." }` wrappers to prevent prompt injection from affecting auditor logic.

### 4. Role Keys, CSP, & Production Hygiene
- Constant-time API key verification (`crypto.timingSafeEqual`) prevents timing side-channel attacks.
- Keys are kept in browser `sessionStorage` only (never written to `localStorage`).
- Strict Content Security Policy (CSP) prohibits inline scripts (`'unsafe-inline'` disallowed for scripts).
- Startup secret guard refuses to boot in production if default/placeholder keys are detected.

---

For technical specifications and test evidence, see:
- [CONSOLE_SPEC.md](docs/CONSOLE_SPEC.md) — Console architecture, state persistence, CSP, and AG Studio integration.
- [LEDGER_SPEC.md](docs/LEDGER_SPEC.md) — Cryptographic hash-chained audit ledger.
- [POLICY_SPEC.md](docs/POLICY_SPEC.md) — Deterministic policy rules and concurrency controls.
- [AGENT_SPEC.md](docs/AGENT_SPEC.md) — Untrusted billing agent, prompt injection scenarios, and record/replay mode.
