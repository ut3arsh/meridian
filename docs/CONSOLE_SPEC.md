# Meridian Trust Console Specification (Task 5A)

The Meridian Trust Console provides a ledger-grade, fintech-oriented operational interface for monitoring, auditing, and managing the Meridian Autonomous Invoicing & AR Clearinghouse.

---

## 1. Architectural Overview & Roles

Meridian implements two authenticated roles for human operators, gated via `Authorization: Bearer <key>` using constant-time `timingSafeEqual` comparison over SHA-256 digests:

| Role | Environment Key | Permissions | Mutation Capabilities |
| :--- | :--- | :--- | :--- |
| **`admin`** | `ADMIN_API_KEY` (min 32 chars) | Read-write access to all endpoints | Case approval/rejection, agent/counterparty edits, live runs |
| **`viewer`** | `VIEWER_API_KEY` (min 32 chars) | Read-only access to `/console` & `GET` APIs | All mutating calls return `403 Forbidden` (`READ_ONLY_ROLE`) |

### Replay Gating for Viewers
When `VIEWER_CAN_RUN_REPLAY=true` is enabled in configuration, operators with the `viewer` role may execute deterministic replay runs against recorded scenarios via `POST /api/agent-runs` (with `mode: "replay"` only). Replay calls from viewers are bounded by a global hourly rate limit: `VIEWER_REPLAY_RUNS_PER_HOUR` (default: 10 runs/hour). Viewers are strictly prevented from initiating live model invocations (`mode: "live"`).

---

## 2. API Endpoints

### Authentication & Public Config
- `GET /api/me`: Returns `{ role: 'admin' | 'viewer' }`. Resolves the caller's role based on their Bearer token.
- `GET /api/config/public`: Returns `{ liveModeEnabled, viewerCanRunReplay, policySummary }` (zero secrets exposed).

### Case Clearinghouse
- `GET /api/cases`: Paginated case queue supporting filters: `status`, `agentId`, `recipientEmail`, `from`, `to`, `cursor`, and `limit`. Includes policy decisions and reasons.
- `GET /api/cases/:id`: Detailed view carrying full decision trace (`decisionTraceJson`) and configuration snapshot (`configSnapshotJson`).
- `GET /api/cases/:id/ledger`: Retrieves all ledger entries chained to this specific case.
- `POST /api/cases/:id/approve`: (`admin` only) Approves an escalated case. Requires `approver: string` and optional `note: string`.
- `POST /api/cases/:id/reject`: (`admin` only) Rejects an escalated case. Requires `approver: string` and mandatory `note: string`.

### Cryptographic Ledger & Audit
- `GET /api/ledger/entries`: Server-paged entries supporting `caseId`, `actionType`, `afterSequence`, and `limit`.
- `GET /api/ledger/entries/:sequenceNum`: Retrieves single entry with canonical JSON payload.
- `GET /api/ledger/verify`: Verifies the entire cryptographic hash chain (`SHA-256`) from genesis (`0`.repeat(64)) to head.

### Trust Analytics & Aggregates
- `GET /api/trust/summary`: Telemetry summary: counts by status, counts by autonomy level, gross amounts by status, rule failure counts from decision traces, settled counts, average time-to-settle, and current ledger head.
- `GET /api/trust/rule-results`: Flattened paginated rule results `{ caseId, createdAt, agentId, ruleId, kind, passed }`.
- `GET /api/trust/receivables`: Open receivables (`EXECUTED`, not yet `SETTLED`) grouped by counterparty with aggregate amount, case count, and oldest age in days.

### Entities & Scenarios
- `GET /api/counterparties` & `PATCH /api/counterparties/:id` (`admin` only): Directory and limits.
- `GET /api/agents` & `PATCH /api/agents/:id` (`admin` only): Autonomous agent policies.
- `GET /api/policy`: Active frozen policy configuration and its SHA-256 fingerprint.
- `GET /api/scenarios`: Scenarios recorded for billing agent evaluations.
- `POST /api/agent-runs`: Triggers replay or live scenario runs.

---

## 3. Console Views & User Experience

Built with React 19, Vite, and AG Grid Community Quartz Theme.

### 3.1 Shell & Navigation
- **Left Navigation**: Direct navigation between `Case Queue`, `Ledger Audit`, `Counterparties & Agents`, `Agent Lab`, `Policy`, and `Trust Report`.
- **Top Bar**:
  - **Ledger Integrity Pill**: Polls `/api/ledger/verify` every 30 seconds. Displays `VALID` (emerald) or `BROKEN` (rose) with `#headSequence` and short head hash. Clicking opens an audit modal displaying full verification telemetry.
  - **Light / Dark Mode Toggle**: Switches between Dark Default (`#0B0F17`) and Light (`#F8FAFC`). Sets `data-ag-theme-mode` on `document.body` and persists in `localStorage`.
  - **Role Badge**: Highlights `ROLE: ADMIN` or `ROLE: VIEWER`.
  - **Sign Out**: Clears `sessionStorage` token and returns to login.

### 3.2 View Specifications
1. **Case Queue (`CaseQueueView`)**:
   - AG Grid table with columns: Created timestamp, Case ID, Agent, Recipient, Amount (tabular numerals), Status pill (with `synthetic` badge if applicable), Autonomy level, Reason chips, and Age.
   - Filter toolbar with quick filter button "Filter: Needs Review" (`status === 'ESCALATED'`).
   - Admin action buttons: `Approve Case` (dialog requires approver name) and `Reject Case` (dialog requires approver name and note). Disabled with tooltip for `viewer`.
   - Selected row opens Detail Panel containing the Policy Trace Table (Rule ID, kind, pass/fail, detail), Config Snapshot JSON, and Case Ledger Entries.
2. **Ledger Audit & Tamper Lab (`LedgerAuditView`)**:
   - **Audit Tab**: Server-paged AG Grid table (`afterSequence`), with sequence number, timestamp, action type, short case ID, amount, status pill, short previous/current hash with copy buttons. "Verify Server Chain" button. Row selection displays canonical payload.
   - **Tamper Lab Tab**: Interactive in-memory verification laboratory (detailed below).
3. **Counterparties & Agents (`CounterpartiesAndAgentsView`)**:
   - Two AG Grid tables for Counterparties (`status`, `hasActiveDispute`, `perInvoiceLimit`, `paypalPayerId`) and Agents (`autonomyLevel`, `isActive`, `agentId`).
   - In-cell editing enabled for `admin` role; cells update via `PATCH` routes with toast notifications. Read-only for `viewer`.
4. **Agent Lab (`AgentLabView`)**:
   - Scenario selection bar with deterministic replay triggers.
   - "Run (replay)" executes replay against recorded LLM artifacts. "Run (live)" is disabled unless server config enables live mode.
   - Side-by-side display of Agent Proposal (tool-call arguments, plain text model text, provider/model, confidence, replayed badge) and Meridian Decision (status pill, reasons, rule evaluation trace).
   - Surfaces `AGENT_COOLDOWN` explanation banner if rate limits are hit.
5. **Policy (`PolicyView`)**:
   - Read-only summary showing Frozen/Immutable status, policy version (v1.0.0), SHA-256 fingerprint, Per-Invoice Cap ($100.00), Velocity Limit (1 per recipient per 7 days), Cooldown (60s), Confidence Threshold (0.70), and active rules table.
6. **Trust Report (`TrustReportView`)**:
   - Built on **AG Studio v3.0** (`ag-studio: 3.0.0`, `ag-studio-react: 3.0.0`, `ag-grid-enterprise: 36.2.0`, `ag-charts-enterprise: 14.2.0`).
   - Three pre-configured dashboard pages:
     - **`overview`**: High-level clearinghouse operational telemetry. Features KPI cards (Total Submitted Cases, Settled Volume ($)), Donut Chart of Settlement Status Mix, Grouped Column Chart of Agent Autonomy Levels, and a Summary Case Grid.
     - **`policy`**: Policy execution and enforcement telemetry. Embeds the custom **Policy Veto Funnel** (`veto-funnel`) and **Rule Failure Heatmap** (`rule-heatmap`) widgets alongside the Rule Results Detail Grid.
     - **`receivables`**: Outstanding accounts receivable and counterparty exposure. Embeds the custom **Who Owes What** (`who-owes-what`) widget with color-coded aging buckets and synthetic flags, alongside the Open Receivables Detail Grid.
   - **Custom Widgets**:
     - `veto-funnel`: Visualizes the 3-stage clearinghouse progression: 1. Total Submitted Cases -> 2. Passed Hard Rules -> 3. Final Outcomes (Cleared, Escalated, Vetoed) with case counts and conversion percentages.
     - `who-owes-what`: Displays receivables grouped by counterparty, owed amount, open invoice count, oldest age, and color-coded aging buckets (`0-7d Current`, `8-30d Aging`, `31d+ Critical`), active dispute badges (`DISPUTE`), and synthetic invoice tags (`[SYNTHETIC]`). Renders all counterparty text safely as plain text.
     - `rule-heatmap`: 2D matrix of policy rule IDs across daily calendar columns colored by rule violation frequency.
   - **Trust Auditor Agent & AI Assistant**:
     - Integrated directly into AG Studio's AI Assistant panel via `AgLlmAdapter`.
     - Uses four custom read-only audit tools:
       - `explain_case`: Retrieves full case details and policy decision trace. Accepts a caseId UUID (e.g. `123e4567-...`), exact amount search (e.g. "4800" or 4800.00), or recipient email search term (e.g. "initech"). Never guesses: returns explicit `not found` or `ambiguous query` errors when zero or multiple cases match. All external/untrusted text fields are quarantined in an `{ untrusted_text: "..." }` envelope with safety notices.
       - `verify_ledger`: Dispatches cryptographic SHA-256 hash-chain verification of the audit ledger and returns head sequence and status. Accepts empty or parameterless arguments safely.
       - `list_open_receivables`: Queries open receivables grouped by counterparty, overdue aging buckets (`0-7 days`, `8-30 days`, `31+ days`), dispute status, and synthetic badges. Safely ignores junk arguments (such as `{"":{}}`) sent by LLM function-calling adapters and matches the Receivables page dataset.
       - `draft_nudge`: Drafts follow-up payment reminders marked strictly with status `"draft, never sent"`. Zero dispatch capability.
     - Backed by `readOnlyApiClient`: Non-GET HTTP calls throw `ReadOnlyViolationError` immediately at the client layer.
   - **State Persistence & Controls**:
     - Independent per-role `localStorage` state persistence (`meridian_studio_state_admin` vs `meridian_studio_state_viewer`).
     - "Reset Dashboard" button restores default layout and page configuration.
     - Non-blocking 60-second auto-refresh and manual refresh button.
     - Clean status pill: `"AI assistant is off in this deployment"` displayed when AI is disabled, without failed fetches or error toasts.

---

## 4. Tamper Lab Architecture & Security

### How the Tamper Lab Works
The Tamper Lab provides an interactive, client-side cryptographic test bench:
1. Operators load pristine ledger entries into local browser memory via `GET /api/ledger/entries?limit=20`.
2. The user can modify an amount cell, canonical payload, or sequence number **strictly within browser memory**.
3. The client invokes `verifyLedgerEntries()` (`console/src/lib/ledger-verifier.ts`), which runs WebCrypto SHA-256 calculations in the browser using the identical hashing rules as the backend `crypto-ledger.ts`.
4. The verifier detects the exact broken sequence number and returns the identical failure reason:
   - `PAYLOAD_HASH_MISMATCH`: Canonical payload altered without hash update.
   - `PAYLOAD_JSON_MISMATCH`: JSON structure divergence.
   - `ENTRY_HASH_MISMATCH`: Amount, status, or date altered.
   - `PREVIOUS_HASH_MISMATCH`: Hash linkage broken.
   - `SEQUENCE_GAP`: Sequence continuity disrupted.

### Why It Never Writes to the Server
- The Tamper Lab state exists strictly inside React component memory (`useState<StoredLedgerEntry[]>`).
- No mutation endpoints (`PUT`, `POST`, `PATCH`, `DELETE`) are ever called by the Tamper Lab.
- The server's ledger remains append-only and cryptographically immutable.

---

## 5. Security & CSP Implementation

### Content Security Policy (CSP)
Served from Express at `/console`:
```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
```
- **Strict script-src**: No inline scripts are permitted (`'unsafe-inline'` is omitted for scripts).
- **Style exception**: `'unsafe-inline'` is permitted for `style-src` solely because AG Grid dynamically calculates column geometry and injects inline element styles.

### Plain Text Rendering
- All model text, agent tool calls, and server responses are rendered strictly as plain text or JSON trees.
- `dangerouslySetInnerHTML` is prohibited across the codebase (enforced via automated unit tests in `console/src/__tests__/security.test.tsx`).
- Malicious strings such as `<img src=x onerror=alert(1)>` are rendered safely as raw text nodes.

---

## 6. Security Model

Meridian's defense-in-depth security architecture is built upon four non-negotiable architectural pillars:

### Pillar 1: Untrusted Agent Isolation & Prompt Injection Containment
- **Zero Payment Credentials**: Autonomous billing agents never possess API keys, OAuth tokens, or direct access to payment rails (PayPal). Agents merely propose invoice drafts.
- **Boundary Isolation**: Models run in an isolated execution sandbox. Output from LLMs is treated as adversarial user input.
- **Prompt Injection Defense**: Injections embedded within work logs, invoice descriptions, or counterparty metadata cannot compromise the system because policy decisions are executed strictly in server-authoritative TypeScript code outside the model context.
- **Transport Aliasing**: In test scenarios (`uniqueRecipientPerRun: true`), the transport runner inserts `+<shortRunId>` into recipient emails, guaranteeing repeatable execution without polluting production velocity limits.

### Pillar 2: Deterministic Policy Engine & Hard Invariants
- **Frozen Rules**: Policy parameters (Per-Invoice Cap $100.00, Velocity Limit 1 per recipient per 7 days, Cooldown 60s, Confidence Threshold 0.70) are frozen at startup with an immutable SHA-256 fingerprint.
- **Non-Bypassable Decision Engine**: The policy engine evaluates hard rules deterministically before any clearinghouse transition.
- **Approval-Time Re-evaluation**: When a human admin approves an escalated case, hard invariants (caps, line items, blocked status, disputes) are re-evaluated in real time against live database state. Even an admin cannot bypass hard safety invariants.
- **Cryptographic Audit Chain**: Every state change, policy evaluation trace, and transition is permanently written to an append-only, SHA-256 hash-chained ledger backed by PostgreSQL triggers.

### Pillar 3: Read-Only Trust Auditor & Untrusted Text Quarantine
- **Structural Client-Side Invariant**: The Trust Auditor within AG Studio is backed by `ReadOnlyApiClient`. Any non-GET request (`POST`, `PUT`, `PATCH`, `DELETE`) immediately throws `ReadOnlyViolationError` client-side before any network packet is dispatched.
- **Zero Mutation Tools**: The auditor agent's tool catalog (`explain_case`, `verify_ledger`, `list_open_receivables`, `draft_nudge`) consists exclusively of read and draft tools.
- **Draft Isolation**: The `draft_nudge` tool generates draft reminder text tagged with `"status": "draft, never sent"`. It has zero dispatch or transmission capability.
- **Untrusted Text Quarantine**: When `explain_case` reads case notes or external metadata, all unverified text fields are encapsulated in an `{ untrusted_text: "..." }` envelope marked with safety disclaimers, preventing indirect prompt injection from hijacking the auditor's instructions.

### Pillar 4: Role-Based Keys & Secret Hygiene
- **Strict Role Separation**:
  - `ADMIN_API_KEY`: Full administrative privileges (case approval/rejection, limit updates, agent autonomy controls).
  - `VIEWER_API_KEY`: Read-only access to monitoring, telemetry, and audit logs. Mutation attempts return 403 `READ_ONLY_ROLE`.
- **Constant-Time Comparison**: Server-side key verification uses `crypto.timingSafeEqual` with SHA-256 digested buffers to eliminate timing side-channel attacks.
- **Client Storage Isolation**: Keys are stored exclusively in `sessionStorage` (cleared on tab close) and never written to `localStorage`.
- **Production Secret Guard**: In production mode (`NODE_ENV=production`), server startup fails immediately if keys contain placeholder substrings (`dev-`, `placeholder`, `secret`, `changeme`, `example`) or if `ADMIN_API_KEY` equals `VIEWER_API_KEY`.

---

## 7. AI Proxy Architecture (`POST /api/ai/v1/chat/completions`)

To enable AG Studio's AI Assistant without exposing server credentials to client browsers, Meridian provides a secure OpenAI-compatible chat completions proxy:

### Architectural Guarantees:
1. **Server-Side Credential Custody**: The client browser never receives the `LLM_API_KEY`. The backend injects authorization headers securely when proxying upstream (e.g. Groq).
2. **Strict Role Gating**:
   - Requires valid `Authorization: Bearer <key>`.
   - Admin role is permitted access when `AI_ASSISTANT_ENABLED=true`.
   - Viewer role is permitted only if `VIEWER_CAN_USE_AI=true`; otherwise returns 403 `AI_VIEWER_FORBIDDEN`.
   - Returns 403 `AI_DISABLED` when AI features are disabled globally.
3. **Payload Sanitization & Size Caps**:
   - HTTP body is capped at 64 KB (returns 413 `BODY_TOO_LARGE` if exceeded).
   - Message array is restricted to 1–50 messages with string contents (returns 400 `INVALID_MESSAGES` otherwise).
   - Upstream model name and URL are enforced server-side from `LLM_MODEL` and `LLM_BASE_URL`; client-provided model parameters are discarded.
   - `max_tokens` is bounded by `AI_MAX_TOKENS` (default 1,200).
4. **Dual Rate Limiting**:
   - **Per-minute throttle**: `AI_PROXY_REQUESTS_PER_MINUTE` (default 10 req/min) enforced per role/token via sliding-window tracker. Returns 429 `AI_RATE_LIMITED` with `Retry-After`.
   - **Daily quota**: `AI_PROXY_DAILY_CAP` (default 300 req/day). Returns 429 `AI_DAILY_QUOTA_EXCEEDED` once exhausted.
5. **Streaming & Observability**:
   - Full support for Server-Sent Events (`stream: true`) and standard JSON completions (`stream: false`).
   - Zero prompt or completion leakage in server logs: logs record only role, status, latency, message count, and streaming flag.

---

## 8. Studio Visual Analytics & Screenshots

The Trust Report view provides executive, compliance, and auditing oversight:

| Screenshot | Description |
|---|---|
| `docs/screenshots/trust-report-overview-dark.png` | Overview page (dark theme) with operational telemetry, status donut chart, autonomy column chart, and summary case grid. |
| `docs/screenshots/trust-report-overview-light.png` | Overview page (light theme) showing clean rendering under light mode. |
| `docs/screenshots/trust-report-policy-dark.png` | Policy in Action page featuring custom **Policy Veto Funnel** and **Rule Failure Heatmap** widgets. |
| `docs/screenshots/trust-report-receivables-dark.png` | Receivables page featuring custom **Who Owes What** aging and synthetic invoice detection widget. |
| `docs/screenshots/trust-report-auditor-dark.png` | AG Studio AI Assistant featuring the **Trust Auditor** agent with custom tool dispatch (dark theme). |
| `docs/screenshots/trust-report-auditor-light.png` | AG Studio AI Assistant with Trust Auditor agent tool dispatch (light theme). |

