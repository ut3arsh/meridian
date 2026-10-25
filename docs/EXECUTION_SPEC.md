# Meridian Execution Adapter, Action Tokens & Webhook Settlement Specification

## 1. Overview & Lifecycle Sequence

Meridian safely transitions policy-cleared cases through financial execution and settlement on the PayPal network without exposing credentials to untrusted AI agents.

The core execution path is:
$$\text{CLEARED} \longrightarrow \text{TOKEN\_ISSUED} \longrightarrow \text{EXECUTED} \longrightarrow \text{SETTLED}$$

### 1.1 Complete Lifecycle Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Agent as Autonomous Agent
    participant API as Meridian API
    participant Dispatch as Dispatch Service
    participant DB as Meridian Database
    participant Ledger as Audit Ledger
    participant Token as Token Service (Private)
    participant PayPal as PayPal Invoicing v2
    participant Webhook as Webhook Ingest / Worker
    actor Buyer as Payer / Buyer

    Note over Agent,API: Phase 1: Clearance
    Agent->>API: POST /api/cases (Idempotency-Key, Agent-Key)
    API->>DB: Policy check & Case creation (short tx)
    DB-->>API: Case CLEARED
    API-->>Agent: 201 Created (status: CLEARED)

    Note over Dispatch,PayPal: Phase 2: Execution Rail (Out-of-Tx Pattern)
    API-)Dispatch: Trigger dispatchCase(caseId) async
    Dispatch->>PayPal: POST /v2/invoicing/invoices (Create Draft)
    PayPal-->>Dispatch: Draft created (id: INV2-..., invoice_number: MER-...)
    Dispatch->>DB: Store draftInvoiceId & paypalInvoiceNumber (short tx)
    Dispatch->>Ledger: Append DRAFT_CREATED

    Dispatch->>PayPal: GET /v2/invoicing/invoices/{id} (Read-back verification)
    PayPal-->>Dispatch: Draft representation
    Note over Dispatch: Verify recipient, currency, line items, total amount

    Dispatch->>Token: mintActionToken(tx, caseRow)
    Token->>DB: Insert action_tokens (tokenHash, payloadHash)
    Token->>DB: Transition CLEARED -> TOKEN_ISSUED
    Token->>Ledger: Append TOKEN_ISSUED
    Token-->>Dispatch: In-memory Token String

    Dispatch->>Token: verifyAndConsumeToken(tokenString)
    Note over Token: HMAC verify, timingSafeEqual, verify case state
    Token->>DB: Atomic Burn: UPDATE action_tokens SET consumed=true WHERE consumed=false
    Token->>Ledger: Append TOKEN_CONSUMED
    Token-->>Dispatch: Module-Private ExecutionGrant

    Dispatch->>PayPal: POST /v2/invoicing/invoices/{id}/send (ExecutionGrant)
    PayPal-->>Dispatch: 200 OK (payer-view URL)
    Dispatch->>DB: Transition TOKEN_ISSUED -> EXECUTED (short tx)
    Dispatch->>Ledger: Append INVOICE_SENT

    Note over Buyer,Webhook: Phase 3: Payer Payment & Webhook Settlement
    Buyer->>PayPal: Views hosted invoice & pays
    PayPal->>Webhook: POST /api/webhooks/paypal (RAW bytes + signature headers)
    Webhook->>PayPal: POST /v1/notifications/verify-webhook-signature
    PayPal-->>Webhook: SUCCESS
    Webhook->>DB: Insert webhook_events (RECEIVED, deduplicated by paypalEventId)
    Webhook-->>PayPal: 200 OK

    Note over Webhook,Ledger: Phase 4: Async Settlement & Reconciliation Worker
    loop Webhook Worker Tick (every 15s)
        Webhook->>DB: SELECT ... FOR UPDATE SKIP LOCKED
        Webhook->>DB: Transition EXECUTED -> SETTLED
        Webhook->>Ledger: Append SETTLED
        Webhook->>DB: Mark webhook_events PROCESSED
    end
```

---

## 2. Product Rules & Architectural Invariants

### 2.1 Credential Isolation
Autonomous agents **never** receive, hold, or inspect PayPal credentials. Only Meridian's server-side execution adapter communicates with PayPal using credentials loaded securely from environment variables.

### 2.2 Short DB Transactions (No Network Calls Inside Lock-Holding Transactions)
Database transactions must remain short, discrete units of work:
$$\text{Short DB Transaction} \longrightarrow \text{Commit} \longrightarrow \text{Outbound Network Call} \longrightarrow \text{Short DB Transaction}$$

Advisory locks (`pg_advisory_xact_lock`) are ordered strictly:
1. Agent namespace (`1001`, `hashtext(agentId)`)
2. Counterparty namespace (`1002`, `hashtext(recipientEmail)`)
3. Ledger sequence advisory lock (in `appendEntry`)

**Rule**: Outbound PayPal HTTP requests are **never** invoked inside a database transaction holding locks. Violating this rule risks database connection pool exhaustion and cascading deadlocks under network latency or PayPal downtime.

### 2.3 Branded `ExecutionGrant` Pattern
The PayPal execution client can only call `POST /v2/invoicing/invoices/{id}/send` with an opaque `ExecutionGrant`.
- Enforced at compile-time: `ExecutionGrant` is a TypeScript branded type (`export type ExecutionGrant = string & { readonly [__brand]: 'ExecutionGrant' }`).
- The constructor `createExecutionGrant()` is module-private to `src/tokens/` and is never exported.
- `PaypalClient.sendInvoice(invoiceId, grant)` strictly requires `ExecutionGrant` as its second parameter.
- Attempting to pass a raw string, forged grant, or empty token fails compilation (`@ts-expect-error`).

### 2.4 Burn-Before-Send (At-Most-Once Semantics)
Financial networks require at-most-once execution to prevent duplicate charges or accidental multiple invoice dispatches.
- The action token is atomically consumed in the database **before** `POST /send` is dispatched:
  ```sql
  UPDATE action_tokens
  SET consumed = true, consumed_at = NOW()
  WHERE token_hash = $1 AND consumed = false AND expires_at > NOW()
  RETURNING id;
  ```
- If the `/send` HTTP request subsequently fails, times out, or returns a 5xx error, the case transitions to `FAILED` and the action token remains consumed.
- The token cannot be replayed. Retrying requires creating a new case and undergoing complete policy clearance.

### 2.5 Draft Read-Back Verification
Before issuing a token or dispatching an invoice, the execution adapter reads back the draft invoice from PayPal (`GET /v2/invoicing/invoices/{id}`) and validates every cleared parameter:
- Invoice status must equal `DRAFT`.
- Currency must match case `currency`.
- Recipient email must match case `recipientEmail` (case-insensitively).
- Line items (count, item names, quantities, unit amounts) must match case `lineItems`.
- Invoice total amount must equal case `requestedAmount`.

If any discrepancy is detected, the case is marked `FAILED` with reason `DRAFT_MISMATCH`, an audit entry `DRAFT_MISMATCH` is appended to the ledger with a field-level diff, and `/send` is never called.

---

## 3. Action Tokens (`src/tokens/`)

### 3.1 Bound Payload
The canonical token payload binds all policy-cleared parameters:
```json
{
  "amount": "50.00",
  "caseId": "550e8400-e29b-41d4-a716-446655440000",
  "currency": "USD",
  "draftInvoiceId": "INV2-ABC1-2345-6789",
  "expiresAt": "2026-10-23T12:05:00.000Z",
  "recipientEmail": "client@example.com"
}
```

The payload is deterministically serialized using RFC-8785 JSON canonicalization (`fast-json-stable-stringify`).

### 3.2 Token Format & Verification
- **Token String**:
  $$\text{tokenString} = \text{base64url}(\text{canonicalPayload}) + \text{"."} + \text{base64url}(\text{HMAC\_SHA256}(\text{ACTION\_TOKEN\_SECRET}, \text{canonicalPayload}))$$
- **Storage**: Plaintext tokens exist in ephemeral memory only. The database stores:
  - `token_hash = sha256(tokenString)` (unique index)
  - `payload_hash = sha256(canonicalPayload)`
- **Verification Steps**:
  1. Split token string on `.`.
  2. Recompute HMAC and compare with constant-time equality (`crypto.timingSafeEqual`).
  3. Parse payload and verify `expiresAt > new Date()`.
  4. Query database for case; verify case status is `TOKEN_ISSUED` and every bound field matches database row.
  5. Atomic consume inside transaction (`UPDATE ... WHERE consumed = false AND expires_at > NOW()`). Zero rows returned indicates replay or expiration.
  6. Append `TOKEN_CONSUMED` to audit ledger.
  7. Return branded `ExecutionGrant`.
- **Rejection Auditing**: Any verification failure appends a `TOKEN_REJECTED` ledger entry with reason code outside of any aborted transaction.

---

## 4. Webhook Ingestion, Settlement & Reconciliation

### 4.1 Webhook Ingestion (`POST /api/webhooks/paypal`)
- Mounted with `express.raw({ type: '*/*', limit: '2mb' })` before `express.json()` to retain exact raw byte buffer for signature verification.
- Verified against PayPal's `/v1/notifications/verify-webhook-signature` using transmission headers (`PAYPAL-AUTH-ALGO`, `PAYPAL-TRANSMISSION-ID`, `PAYPAL-CERT-URL`, `PAYPAL-TRANSMISSION-SIG`, `PAYPAL-TRANSMISSION-TIME`) and configured `PAYPAL_WEBHOOK_ID`.
- Invalid signature $\Rightarrow$ HTTP 400, no database rows created.
- Valid signature $\Rightarrow$ insert into `webhook_events` with status `RECEIVED`. Deduplication via unique constraint on `paypal_event_id` returns 200 without duplicate processing.

### 4.2 Webhook Worker Settlement
The background worker executes every `WEBHOOK_WORKER_INTERVAL_MS` (default 15s):
1. Selects up to 20 oldest `RECEIVED` events using `SELECT ... FOR UPDATE SKIP LOCKED`.
2. For `INVOICING.INVOICE.PAID` events:
   - Matches case by `draftInvoiceId = resource.id`.
   - Validates that case status is `EXECUTED`.
   - Checks that paid amount and currency match the case.
   - Transitions case `EXECUTED -> SETTLED`.
   - Stores `settlementTxnId`, `settledAmount`, `settledAt`.
   - Appends `SETTLED` entry to audit ledger.
   - Marks webhook event `PROCESSED`.
3. Discrepancies:
   - **Amount Mismatch**: Appends `SETTLEMENT_MISMATCH` to ledger, leaves case `EXECUTED`, marks event `FAILED`.
   - **Unknown Invoice**: Marks event `IGNORED`.
   - **Race Condition (`PAID` arriving before `EXECUTED`)**: Event remains `RECEIVED` and increments attempts counter. If attempts exceed 20, marks event `FAILED`.

### 4.3 Monotonic Forward-Only Reconciliation
Every worker tick also inspects cases in `TOKEN_ISSUED` or `EXECUTED` older than 2 minutes:
- Calls PayPal `getInvoice(draftInvoiceId)`.
- If PayPal reports status `SENT` while database is `TOKEN_ISSUED` $\Rightarrow$ advances case to `EXECUTED`.
- If PayPal reports status `PAID` while database is `EXECUTED` $\Rightarrow$ advances case to `SETTLED`.
- Transitions are strictly forward-moving and append `RECONCILED` to the audit ledger.

---

## 5. Threat Model & Security Controls

| Threat Vector | Attack Scenario | Mitigation & Countermeasure |
|---|---|---|
| **Forged Action Token** | Attacker crafts token string with modified payload or arbitrary grant | HMAC-SHA256 signature verified with constant-time equality (`timingSafeEqual`) using server-held `ACTION_TOKEN_SECRET`. Invalid signature immediately rejected with `TOKEN_REJECTED` ledger entry. |
| **Replayed Action Token** | Attacker intercepts or re-submits a previously consumed token | Token hash is atomically burned (`UPDATE action_tokens SET consumed = true WHERE consumed = false`). Second consumption returns 0 rows, throws `TokenError('TOKEN_REPLAYED')`, and appends `TOKEN_REJECTED`. |
| **Amount Tampering Post-Clearance** | Database or network modified after clearance to elevate payout | Read-back verification queries PayPal API for draft and matches against database case. Action token payload binds exact amount and currency; verification validates equality against database row before grant generation. |
| **Duplicate Webhook Delivery** | PayPal delivers identical webhook event multiple times | Database enforces `UNIQUE(paypal_event_id)`. Subsequent deliveries are recognized as duplicates and acknowledged with HTTP 200 `{ duplicate: true }` without re-processing. |
| **Spoofed Webhook** | Attacker sends fake `INVOICING.INVOICE.PAID` payload to `/api/webhooks/paypal` | Webhook body bytes and transmission headers are verified via PayPal's public key endpoint before any event is saved to the database. Fake signatures return HTTP 400. |
| **Direct Agent PayPal Access** | Compromised agent attempts to call PayPal directly | Agents hold no PayPal client ID or secret. PayPal API credentials exist exclusively in server environment variables. Adapter only communicates with PayPal. |
| **Deadlock via Lock Exhaustion** | Long PayPal API latency blocks database transactions | Out-of-transaction network call pattern: DB transaction commits before PayPal call. Lock order: agent $\to$ counterparty $\to$ ledger. No locks held across HTTP boundaries. |
| **Systemic Limits & Trust Boundary** | Server process itself is fully compromised | The Meridian process holds `ACTION_TOKEN_SECRET` and PayPal credentials in memory. If the host OS is compromised, memory inspection can access secrets. Mitigated by defense-in-depth: minimal container footprint, append-only ledger trigger preventing history rewrites. |

---

## 6. PayPal Sandbox Behavior: Empirical Evidence & Assumptions

### 6.1 VERIFIED (Empirically Proven by Spike & Live Probes)
1. **OAuth 2.0 Client Credentials Grant**:
   - `POST /v1/oauth2/token` with `grant_type=client_credentials` returns HTTP 200 with a Bearer token, `expires_in` (~31,428s), and required scopes (`https://uri.paypal.com/services/invoicing`, `https://uri.paypal.com/services/applications/webhooks`).
2. **Draft Invoice Creation Response Shape**:
   - `POST /v2/invoicing/invoices` returns HTTP 201 Created with `{ "rel": "self", "href": "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-...", "method": "GET" }`. Notice that `id` is not returned at top level; the invoice ID must be parsed from the terminal segment of `href`.
3. **Send Invoice Response Shape**:
   - `POST /v2/invoicing/invoices/{id}/send` returns HTTP 200 OK with `{ "href": "https://www.sandbox.paypal.com/invoice/p/#INV2-...", "rel": "payer-view", "method": "GET" }`. Status transitions from `DRAFT` to `SENT`.
4. **India Invoicing Restriction (`INR_FOREIGN_CURRENCY_BLOCKED`)**:
   - Attempting to send an invoice to an Indian recipient account (`sb-24rvg53292156@business.example.com`) returned:
     - Status: `HTTP 406 MEDIA_TYPE_NOT_ACCEPTABLE`
     - Error name: `MEDIA_TYPE_NOT_ACCEPTABLE`
     - Field: `invoiceId`
     - Issue: `INR_FOREIGN_CURRENCY_BLOCKED`
     - Description: `"We're unable to send invoices to customers within India. You can still send PayPal invoices to international customers outside of India."`
5. **Real Sandbox Buyer Settlement Flow**:
   - Invoicing a US sandbox buyer (`sb-a9y7k53297871@personal.example.com`), having the buyer log in at the hosted payer view URL (`/invoice/p/#INV2-...`) and complete checkout, transitioned the invoice status to `PAID` with transaction type `SALE` and status `SUCCESS`.
6. **Webhook Signature Verification**:
   - Live `INVOICING.INVOICE.PAID` webhook event emitted by sandbox and delivered via ngrok tunnel.
   - Calling `POST /v1/notifications/verify-webhook-signature` with `auth_algo`, `cert_url`, `transmission_id`, `transmission_sig`, `transmission_time`, `webhook_id`, and `webhook_event` returns HTTP 200 with `{ "verification_status": "SUCCESS" }`.
7. **Duplicate Invoice Number Behavior (Verified 2026-10-25)**:
   - Probed live via `scripts/probe-paypal-assumptions.ts`: calling `POST /v2/invoicing/invoices` with an already-existing `detail.invoice_number` returns **HTTP 422 UNPROCESSABLE_ENTITY** with `name: "UNPROCESSABLE_ENTITY"`, `issue: "DUPLICATE_INVOICE_NUMBER"`, `field: "/detail/invoice_number"`, and `description: "Invoice number is duplicate."`
8. **PayPal-Request-Id Idempotency Header Behavior (Verified 2026-10-25)**:
   - Probed live via `scripts/probe-paypal-assumptions.ts`:
     - When `detail.invoice_number` is provided, a second identical draft creation POST with the same `PayPal-Request-Id` fails with **HTTP 422 `DUPLICATE_INVOICE_NUMBER`** (it does NOT return the existing draft).
     - When `detail.invoice_number` is omitted, a second identical draft creation POST with the same `PayPal-Request-Id` returns **HTTP 201 Created** but creates a **NEW, DISTINCT invoice ID** (`INV2-...`).
     - **Finding**: PayPal Invoicing v2 draft creation endpoint does not provide network-level idempotency via `PayPal-Request-Id`. Client-side idempotency must be enforced via deterministic invoice numbers (`MER-<shortHex>`).

### 6.2 UNVERIFIED ASSUMPTIONS & INFERENCES (Not Observed Live)
1. **Regulatory Root Cause Inference (RBI Regulations)**:
   - Inference: The attribution of PayPal's `INR_FOREIGN_CURRENCY_BLOCKED` error to Reserve Bank of India (RBI) regulations restricting domestic transactions in foreign currency is an external legal/domain inference, not an empirical fact asserted by PayPal's API response payload.
2. **Webhook Retry Cadence & Behavior**:
   - Assumption: PayPal retries unacknowledged (non-2xx) webhooks exponentially over several days. Not verified live, as the webhook listener acknowledged incoming events immediately with HTTP 200.
3. **Subscriptions Capture 404 Hypothesis**:
   - In Step 2 of the spike, `POST /v1/billing/subscriptions/{id}/capture` returned HTTP 404 `RESOURCE_NOT_FOUND` (`INVALID_RESOURCE_ID`). The hypothesis that this was solely due to the subscription being in `APPROVAL_PENDING` remains an unverified hypothesis.

### 6.3 Observed Live Sandbox Behavior (2026-10-24 & 2026-10-25)

1. **Create Draft (`POST /v2/invoicing/invoices`)**:
   - Status: HTTP 201 Created.
   - Response headers: `PayPal-Request-Id` acknowledged.
   - Body: `{ "rel": "self", "href": "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-...", "method": "GET" }`. Top-level `id` is not returned; parsed from the terminal URL segment. Amount calculation is performed server-side by PayPal based on line items (`quantity`, `unit_amount`, `unit_of_measure: "QUANTITY"`).

2. **GET Invoice (`GET /v2/invoicing/invoices/{id}`)**:
   - Status: HTTP 200 OK.
   - Response contains full invoice resource (`id`, `status`, `detail`, `amount`, `primary_recipients`, `items`).
   - When `status === 'PAID'`, the payload includes `payments`:
     - `payments.paid_amount`: `{ "currency_code": "USD", "value": "..." }`
     - `payments.transactions[0].payment_id`: PayPal real payment transaction ID (e.g., `6H330877B17099713`, `8SS88180AC442492R`).
     - `payments.transactions[0].payment_date`: transaction settlement date.

3. **Send Invoice (`POST /v2/invoicing/invoices/{id}/send`)**:
   - Status: HTTP 200 OK.
   - Response contains hosted payer URL: `{ "rel": "payer-view", "href": "https://www.sandbox.paypal.com/invoice/p/#INV2-...", "method": "GET" }`.
   - Transitions PayPal invoice state from `DRAFT` to `SENT`.
   - Security rule: never retried on network timeouts because PayPal will re-email the recipient.

4. **Webhook Payload Structure (`INVOICING.INVOICE.PAID`)**:
   - Key structure (keys and nesting only):
     ```text
     root
     ├── id
     ├── event_version
     ├── create_time
     ├── resource_type
     ├── event_type
     ├── summary
     ├── resource
     │   └── invoice
     │       ├── id                          <-- Real invoice ID
     │       ├── status
     │       ├── amount (currency_code, value, breakdown)
     │       ├── due_amount
     │       ├── configuration
     │       ├── detail (invoice_number, invoice_date, note, etc.)
     │       ├── invoicer (name)
     │       ├── items
     │       ├── links
     │       ├── payments
     │       │   ├── paid_amount (currency_code, value)
     │       │   └── transactions[]
     │       │       └── [0]
     │       │           ├── amount
     │       │           ├── method
     │       │           ├── payment_date
     │       │           ├── payment_date_time
     │       │           ├── payment_id      <-- Real payment transaction ID
     │       │           ├── transaction_status
     │       │           ├── transaction_type
     │       │           └── type
     │       ├── primary_recipients[]
     │       ├── settings
     │       └── unilateral
     └── links[]
     ```
   - Crucial architectural difference from API mock specs: In real PayPal Invoicing v2 webhooks, all invoice fields are nested under `resource.invoice` (not directly on `resource`).

5. **Webhook Delivery Latency**:
   - Empirical latency observed live across sessions: ~23 seconds from buyer checkout completion at PayPal hosted checkout to webhook reception at the ngrok ingestion endpoint.

6. **Reconciliation & Settlement Interplay**:
   - Background reconciliation polls cases in `TOKEN_ISSUED` or `EXECUTED` older than 2 minutes.
   - If the payer completes payment after 2 minutes, reconciliation ticks first, extracts the real `payments.transactions[0].payment_id` from the GET invoice response, transitions the case to `SETTLED`, and writes `RECONCILED` with `settlementTxnId`. When the webhook event arrives shortly after, it idempotently acknowledges the already-`SETTLED` case and transitions the webhook event to `PROCESSED` without writing duplicate ledger entries.
   - If the payer completes payment in under 2 minutes, the webhook directly settles the case, writing `SETTLED` to the ledger with the real transaction ID.

7. **Ledger Action Name Correction**:
   - Live audit ledger inspections confirm that single-use action tokens are recorded with `action_type = 'TOKEN_ISSUED'` upon generation and `TOKEN_CONSUMED` upon execution. Earlier references to `TOKEN_MINTED` were corrected.

---

## 7. Migration Provenance

| Migration Folder | Date | Production Method | Description |
|---|---|---|---|
| `20261013144410_init` | 2026-10-13 | `migrate dev` (`npx prisma migrate dev --name init`) | Task 1 baseline schema: creates initial tables `clearinghouse_cases`, `action_tokens`, `audit_ledger_entries`, enums `AutonomyLevel`, `CaseStatus`, indexes, and foreign keys. |
| `20261013145908_ledger_append_only` | 2026-10-13 | hand-written SQL | Task 1 trigger: creates `forbid_ledger_mutation()` function and `trg_forbid_ledger_update` trigger on `audit_ledger_entries` preventing UPDATE and DELETE. |
| `20261021175500_task2_policy_engine` | 2026-10-21 | hand-assembled from `migrate diff --script` | Task 2 policy schema: attempted `prisma migrate dev --name task2_policy_engine` (aborted due to non-interactive environment with unique index warning on existing rows), then assembled via `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url "..." --script`, written to `migration.sql`, and applied via `npx prisma migrate deploy`. Adds `counterparties`, `agent_policies`, `CounterpartyStatus` enum, new `CaseStatus` values, and case review/policy columns. |
| `20261022180000_task3_execution_rail` | 2026-10-22 | hand-assembled from `migrate diff --script` | Task 3 execution rail: attempted `prisma migrate dev --create-only --name task3_execution_rail` (aborted due to non-interactive environment with unique index warning on `paypal_invoice_number`), then assembled via `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url "..." --script`, written to `migration.sql`, verified for zero drift with `prisma migrate diff --exit-code`, and applied via `npx prisma migrate deploy`. Adds settlement columns to `clearinghouse_cases`, `payload_hash` to `action_tokens`, and `webhook_events` table with `WebhookProcessingStatus` enum. |

