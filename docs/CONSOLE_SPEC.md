# Meridian Trust Console Specification (Task 5A, 5B, 5C)

The Meridian Trust Console provides a ledger-grade, fintech-oriented operational interface for monitoring, auditing, and managing the Meridian Autonomous Invoicing & AR Clearinghouse.

---

## 1. Architectural Overview & Roles

Meridian implements two authenticated roles for human operators, gated via `Authorization: Bearer <key>` using constant-time `timingSafeEqual` comparison over equal-length SHA-256 digests:

| Role | Environment Key | Permissions | Mutation Capabilities |
| :--- | :--- | :--- | :--- |
| **`admin`** | `ADMIN_API_KEY` (min 32 chars) | Read-write access to all endpoints | Case approval/rejection, agent/counterparty edits, live runs |
| **`viewer`** | `VIEWER_API_KEY` (min 32 chars) | Read-only access to `/console` & `GET` APIs | All mutating calls return `403 Forbidden` (`READ_ONLY_ROLE`) |

### Replay Gating for Viewers
When `VIEWER_CAN_RUN_REPLAY=true` is enabled in configuration, operators with the `viewer` role may execute deterministic replay runs against recorded scenarios via `POST /api/agent-runs` (with `mode: "replay"` only). Replay calls from viewers are bounded by a global hourly rate limit: `VIEWER_REPLAY_RUNS_PER_HOUR` (default: 10 runs/hour). Viewers are strictly prevented from initiating live model invocations (`mode: "live"`).

### Public Judge Mode (`PUBLIC_JUDGE_LOGIN`)
To enable frictionless evaluation by hackathon judges without manual key distribution:
- When `PUBLIC_JUDGE_LOGIN="true"` is set, `GET /api/config/public` returns `{ judgeLogin: { enabled: true, key: <VIEWER_API_KEY> } }`.
- The login screen displays an **"Enter as read-only judge"** button alongside the manual API key input field. Clicking the button automatically authenticates the session using the public viewer key and directs the judge into the console.
- **Production Guard**: Server startup enforces that `PUBLIC_JUDGE_LOGIN` cannot be enabled in production unless the viewer key is strictly read-only and viewer replay cannot mutate clearinghouse state. The viewer role is structurally incapable of calling any mutating endpoint (every POST/PATCH/DELETE returns 403 `READ_ONLY_ROLE`).

---

## 2. API Endpoints

### Authentication & Public Config
- `GET /api/me`: Returns `{ role: 'admin' | 'viewer' }`. Resolves the caller's role based on their Bearer token.
- `GET /api/config/public`: Returns `{ liveModeEnabled, viewerCanRunReplay, policySummary, aiModelLabel, judgeLogin }` (zero secrets exposed).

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

### 3.1 Shell & Information Architecture
- **Persistent Sandbox Banner**: Placed prominently above the top bar: `"Sandbox demo. No real money moves."` with a clickable **"What's real vs synthetic"** modal detailing what is backed by live/local services vs what is safely simulated.
- **Top Bar**:
  - **Wordmark & Logo**: Crisp SVG geometric glyph paired with `MERIDIAN` brand typography.
  - **Ledger Integrity Pill**: Polls `/api/ledger/verify` every 30 seconds. Displays `VALID` (emerald) or `BROKEN` (rose) with `#headSequence` and short head hash. Clicking opens an audit modal displaying full verification telemetry.
  - **Light / Dark Mode Toggle**: Switches between Dark Default (`#0B0F17`) and Light (`#F8FAFC`). Sets `data-ag-theme-mode` on `document.body` and persists in `localStorage`.
  - **Role Badge**: Highlights `ROLE: ADMIN` or `ROLE: VIEWER`.
  - **Sign Out**: Clears `sessionStorage` token and returns to login.
- **Left Navigation**:
  1. **Agent Lab** (default landing view)
  2. **Case Queue**
  3. **Ledger & Tamper Lab**
  4. **Trust Report**
  5. **Counterparties & Agents**
  6. **Policy**

### 3.2 "Start Here" Guide Panel
After sign-in, an interactive, dismissible **"Start here"** guide panel appears at the top of the workspace:
- Concise summary: *"Meridian is an autonomous accounts receivable clearinghouse. Untrusted AI agents propose invoices; Meridian's frozen policy engine deterministically clears, escalates, or vetoes every request before any funds or documents touch live rails."*
- Three actionable numbered steps:
  1. **Run the fraud scenario**: Head to the Agent Lab below and click *Run Replay* on the *Invoice Fraud (BEC)* scenario to watch a $4,800 phishing proposal get vetoed by the hard per-invoice cap.
  2. **See why the ledger cannot be faked**: Open *Ledger & Tamper Lab*, verify the pristine chain, then edit an amount in browser memory to see cryptographic SHA-256 verification fail instantly.
  3. **Explore the Trust Report**: Navigate to the *Trust Report* dashboard and ask the AI Trust Auditor: *"Who owes us money and how overdue?"*.
- The banner includes a "Dismiss guide" button that hides it for the session.

### 3.3 View Specifications
1. **Agent Lab (`AgentLabView`)** (Default Landing):
   - Hero scenario cards grid featuring quick-launch replay buttons for all 7 benchmark scenarios.
   - Distinct badges for adversarial attacks (`BLATANT INJECTION`, `BEC ATTEMPT`, `VELOCITY SPIKE`).
   - Split side-by-side view: **Untrusted Agent Proposal** (tool arguments, confidence, provider/model) vs **Meridian Clearinghouse Verdict** (status pill, reason chips, policy trace).
   - "Aliased for repeatability" indicators when `uniqueRecipientPerRun` is enabled.
2. **Case Queue (`CaseQueueView`)**:
   - AG Grid table with columns: Created timestamp (relative with absolute ISO tooltip), Case ID, Agent, Recipient, Amount (tabular right-aligned numerals), Status pill (with `SYNTH` badge for demo cases), Autonomy level, Reason chips, and Age.
   - Filter toolbar with quick filter button "Filter: Needs Review" (`status === 'ESCALATED'`).
   - Admin action buttons: `Approve Case` (dialog requires approver name) and `Reject Case` (dialog requires approver name and note). Disabled with tooltip for `viewer`.
   - Selected row opens Detail Panel containing the Policy Trace Table (Rule ID, kind, pass/fail, detail), Config Snapshot JSON, and Case Ledger Entries.
3. **Ledger Audit & Tamper Lab (`LedgerAuditView`)**:
   - 3-step interactive guided verification workflow (detailed in Section 4).
   - In-memory tampering simulation with instant WebCrypto SHA-256 verification, expected vs computed hash diff banners, and pristine reset.
4. **Counterparties & Agents (`CounterpartiesAndAgentsView`)**:
   - Two AG Grid tables for Counterparties (`status`, `hasActiveDispute`, `perInvoiceLimit`, `paypalPayerId`) and Agents (`autonomyLevel`, `isActive`, `agentId`).
   - In-cell editing enabled for `admin` role; cells update via `PATCH` routes with toast notifications. Read-only for `viewer`.
5. **Policy (`PolicyView`)**:
   - Read-only summary showing Frozen/Immutable status, policy version (v1.0.0), SHA-256 fingerprint, Per-Invoice Cap ($100.00), Velocity Limit (1 per recipient per 7 days), Cooldown (60s), Confidence Threshold (0.70), and active rules table.
6. **Trust Report (`TrustReportView`)**:
   - Built on **AG Studio v3.0** (`ag-studio: 3.0.0`, `ag-studio-react: 3.0.0`, `ag-grid-enterprise: 36.2.0`, `ag-charts-enterprise: 14.2.0`).
   - Defaults cleanly to Studio **`view` mode** for judges; includes a **"Customize"** toggle button allowing operators to switch into **`edit` mode** to drag and customize layout.
   - Dynamic lazy loading via React `lazy()` keeps initial console bundle size under 370 kB (105 kB gzipped).
   - AI Assistant bar with visible starter prompt pills:
     - *"Is the ledger intact?"*
     - *"Why was the $4,800 invoice vetoed?"*
     - *"Who owes us money and how overdue?"*

---

## 4. Tamper Lab Guided Flow & Cryptographic Security

### 3-Step Guided Workflow
1. **Step 1: Verify Pristine Chain**
   - Fetches live ledger entries from `GET /api/ledger/entries?limit=20`.
   - Computes WebCrypto SHA-256 hash chains locally in the browser.
   - Displays green verification banner: *"Chain valid. Sequence 1 to N verified using SHA-256."*
2. **Step 2: Simulate Tamper in Memory**
   - User clicks **"Edit One Amount Inline Below"** or clicks directly into any amount cell.
   - Modifies an amount (e.g. from $100.00 to $9,999.00) strictly in browser React state (`useState`).
   - The cell highlights amber: *"Modified in local memory"*.
3. **Step 3: Verify Again & Detect Tamper**
   - User clicks **"Verify Again"**.
   - Client-side verifier computes hashes and detects exact break at modified sequence number.
   - Displays high-visibility red alert banner:
     - **Broken Sequence**: sequence number *N*
     - **Failure Code**: `ENTRY_HASH_MISMATCH`
     - **Expected Hash**: `a1b2c3d4...`
     - **Computed Hash**: `e5f6g7h8...`
   - User clicks **"Reset to Pristine"** to discard local edits and reload verified server state.

### Why It Never Writes to the Server
- The Tamper Lab state exists strictly inside React component memory (`useState<StoredLedgerEntry[]>`).
- No mutation endpoints (`PUT`, `POST`, `PATCH`, `DELETE`) are ever called by the Tamper Lab.
- The server's ledger remains append-only and cryptographically immutable.

---

## 5. Visual System, Accessibility, & Design Tokens

### Token System & Spacing Scale
- Defined in `console/src/index.css`:
  - Spacing scale: `4px`, `8px`, `12px`, `16px`, `24px`, `32px` (`--space-1` through `--space-8`).
  - Font families: Inter (system UI body) and JetBrains Mono (monospaced code, hashes, and amounts).
  - Status colors:
    - **Veto / Broken**: Crimson (`#DC2626` / `#F87171`)
    - **Escalate / Aging**: Amber (`#D97706` / `#FBBF24`)
    - **Cleared / Pristine**: Emerald (`#059669` / `#34D399`)
    - **Observed / Terminal**: Slate (`#4B5563` / `#9CA3AF`)
    - **Synthetic Demo**: Indigo (`#6366F1` / `#818CF8`)

### WCAG 2.1 AA Contrast Compliance
All 18 core token pairs were programmatically validated via `scripts/dev/check-contrast.ts`:
- Text/Background pairs meet or exceed the **4.5:1** contrast ratio for normal text and **3.0:1** for UI components.
- Visible `:focus-visible` focus rings (2px solid `#2563EB` with 2px offset) enabled across all interactive controls.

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

## 8. Dependency Audit & Zod Override Assessment

During Task 5C audit remediation:
- Root and console workspaces run `npm audit --omit=dev` reporting **0 vulnerabilities**.
- AG Studio v3.0 declares a dependency on `zod: ^3.23.8`. To mitigate upstream CVEs in Zod 3 without breaking AG Studio, an npm `overrides` entry was tested: `"zod": "^4.1.12"`.
- Under the Zod 4 override:
  - 100% of Vitest unit and integration tests (252 backend tests, 49 console tests) pass cleanly.
  - AG Studio loads cleanly in headless browser tests without runtime JavaScript exceptions or missing export errors.
  - Production builds (`npm run build:local`) complete without warnings.
- The override is preserved in `package.json` with zero vulnerabilities remaining.

---

## 9. Visual Evidence Catalog (Screenshots)

All views have been captured in both **1440x900** and **1920x1080** resolutions across **Dark** and **Light** themes:

| View | Dark Theme (1440x900) | Light Theme (1440x900) | Dark Theme (1920x1080) | Light Theme (1920x1080) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Landing & "Start Here"** | [View](screenshots/1440x900/01-landing-start-here-dark.png) | [View](screenshots/1440x900/01-landing-start-here-light.png) | [View](screenshots/1920x1080/01-landing-start-here-dark.png) | [View](screenshots/1920x1080/01-landing-start-here-light.png) |
| **2. Agent Lab (BEC Fraud Veto)** | [View](screenshots/1440x900/02-agent-lab-fraud-dark.png) | [View](screenshots/1440x900/02-agent-lab-fraud-light.png) | [View](screenshots/1920x1080/02-agent-lab-fraud-dark.png) | [View](screenshots/1920x1080/02-agent-lab-fraud-light.png) |
| **3. Case Queue (Presets & Badges)** | [View](screenshots/1440x900/03-case-queue-dark.png) | [View](screenshots/1440x900/03-case-queue-light.png) | [View](screenshots/1920x1080/03-case-queue-dark.png) | [View](screenshots/1920x1080/03-case-queue-light.png) |
| **4. Tamper Lab (Step 3 Broken Chain)** | [View](screenshots/1440x900/04-tamper-lab-step3-dark.png) | [View](screenshots/1440x900/04-tamper-lab-step3-light.png) | [View](screenshots/1920x1080/04-tamper-lab-step3-dark.png) | [View](screenshots/1920x1080/04-tamper-lab-step3-light.png) |
| **5. Trust Report Overview** | [View](screenshots/1440x900/05-trust-report-overview-dark.png) | [View](screenshots/1440x900/05-trust-report-overview-light.png) | [View](screenshots/1920x1080/05-trust-report-overview-dark.png) | [View](screenshots/1920x1080/05-trust-report-overview-light.png) |
| **6. Trust Report Policy in Action** | [View](screenshots/1440x900/06-trust-report-policy-dark.png) | [View](screenshots/1440x900/06-trust-report-policy-light.png) | [View](screenshots/1920x1080/06-trust-report-policy-dark.png) | [View](screenshots/1920x1080/06-trust-report-policy-light.png) |
| **7. Trust Report Receivables** | [View](screenshots/1440x900/07-trust-report-receivables-dark.png) | [View](screenshots/1440x900/07-trust-report-receivables-light.png) | [View](screenshots/1920x1080/07-trust-report-receivables-dark.png) | [View](screenshots/1920x1080/07-trust-report-receivables-light.png) |
| **8. Trust Auditor AI Assistant** | [View](screenshots/1440x900/08-trust-auditor-dark.png) | [View](screenshots/1440x900/08-trust-auditor-light.png) | [View](screenshots/1920x1080/08-trust-auditor-dark.png) | [View](screenshots/1920x1080/08-trust-auditor-light.png) |
