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
   - Read-only summary showing Frozen/Immutable status, SHA-256 fingerprint, Soft Floor Amount ($1,000), Hard Ceiling Amount ($5,000), and active rules table.
6. **Trust Report (`TrustReportView`)**:
   - Preview placeholder for Task 5B AG Studio visual analytics, displaying backend summary metrics (settled count, average settlement duration, status breakdown).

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
