# Meridian Policy Engine & Clearinghouse Case Specification

## 1. Overview & Trust Model

Meridian acts as an autonomous policy clearinghouse between autonomous AI agents and payment networks (PayPal).
The AI agent is considered **UNTRUSTED**:
- **Identity & Autonomy**: The agent's identity is authenticated exclusively via its server-managed API key (`X-Agent-Key` header). The agent's autonomy level is server-authoritative and looked up from the database (`agent_policies`); it can never be supplied or escalated in request bodies.
- **Untrusted Input**: All fields supplied in the request (`amount`, `currency`, `confidence`, `intentSummary`, `lineItems`) are untrusted declarations. For example, a `confidence >= 0.70` score is a necessary condition for autonomous execution, but never a sufficient one.
- **No Credentials**: Agents never hold or see PayPal credentials. Intake payloads represent intent records; actual payment execution occurs only after full policy clearance.
- **Server Veto**: Server-side policy holds absolute, non-bypassable veto power.

---

## 2. Server-Authoritative vs Untrusted Boundaries

| Field / Attribute | Origin | Authority | Validation / Policy Constraint |
|---|---|---|---|
| `agentId` | `agent_policies` (DB) | Server-Authoritative | Resolved via SHA-256 hash of `X-Agent-Key`; forbidden in request body |
| `autonomyLevel` | `agent_policies` (DB) | Server-Authoritative | `L0_OBSERVE`, `L1_ASSIST`, `L2_BOUNDED`; snapshot stored with case |
| `recipientEmail` | Request Body | Untrusted Input | Lowercased, trimmed, validated as valid email format |
| `amount` | Request Body | Untrusted Input | Must match `sum(quantity × unitAmount)` and be `<= perInvoiceCap` |
| `currency` | Request Body | Untrusted Input | Must match allowed currency list (default `USD`) |
| `confidence` | Request Body | Untrusted Input | Must be `>= 0.70`; failing escalates to human review |
| `lineItems` | Request Body | Untrusted Input | 1–20 items; exact decimal sum validation against total amount |
| `idempotencyKey` | `Idempotency-Key` Header | Client-Provided | 8–128 characters; enforced unique per `(agentId, idempotencyKey)` |

---

## 3. Policy Rules

All rules are evaluated for every case. The engine never short-circuits evaluation early; every rule result is recorded in the immutable audit decision trace.

### 3.1 HARD Rules (Any failure $\Rightarrow$ VETOED terminal status)

| Rule ID | Reason Code | Condition for Passing | Default Parameter |
|---|---|---|---|
| `CURRENCY_ALLOWED` | `CURRENCY_ALLOWED` | Currency is in the allowed list | `USD` (`POLICY_ALLOWED_CURRENCIES`) |
| `LINE_ITEMS_MATCH_AMOUNT` | `LINE_ITEMS_MATCH_AMOUNT` | $\sum (\text{quantity} \times \text{unitAmount}) = \text{amount}$ exactly using Decimal math | Exact match required |
| `AMOUNT_WITHIN_CAP` | `AMOUNT_WITHIN_CAP` | $\text{amount} \le \text{perInvoiceCap}$ (100.00 passes, 100.01 fails) | `$100.00` (`POLICY_PER_INVOICE_CAP`) |
| `AMOUNT_WITHIN_COUNTERPARTY_LIMIT` | `AMOUNT_WITHIN_COUNTERPARTY_LIMIT` | If counterparty has `perInvoiceLimit` set, $\text{amount} \le \text{perInvoiceLimit}$ (Decimal comparison). Passes if limit is NULL or counterparty row missing | Counterparty-specific `per_invoice_limit` (admin configurable, $> 0$ and $\le$ global cap) |
| `COUNTERPARTY_NOT_BLOCKED` | `COUNTERPARTY_NOT_BLOCKED` | Counterparty status is not `BLOCKED` | Must be `ACTIVE` or unregistered |
| `NO_ACTIVE_DISPUTE` | `ACTIVE_DISPUTE` | Counterparty does not have `hasActiveDispute = true` | `false` |
| `VELOCITY_LIMIT` | `VELOCITY_LIMIT` | Trailing 7-day reserving cases to recipient $< \text{velocityMax}$ | Max 1 case per 7 days |
| `AGENT_COOLDOWN` | `AGENT_COOLDOWN` | No reserving cases for this agent within trailing cooldown period | 60 seconds (`POLICY_COOLDOWN_SECONDS`) |

### 3.2 SOFT Rules (Failures without hard failures $\Rightarrow$ ESCALATED to Human Queue)

| Rule ID | Reason Code | Condition for Passing | Default Parameter |
|---|---|---|---|
| `COUNTERPARTY_KNOWN` | `COUNTERPARTY_KNOWN` | A Counterparty record exists in `counterparties` table | Default outcome: `ESCALATE`. If `POLICY_UNKNOWN_COUNTERPARTY_OUTCOME=VETO`, treated as HARD rule |
| `CONFIDENCE_THRESHOLD` | `CONFIDENCE_THRESHOLD` | Declared confidence $\ge 0.70$ (0.700 passes, 0.699 fails) | `0.70` (`POLICY_CONFIDENCE_THRESHOLD`) |
| `AUTONOMY_ALLOWS_AUTO` | `AUTONOMY_ALLOWS_AUTO` | Agent autonomy level is `L2_BOUNDED` (`L1_ASSIST` always escalates) | Requires `L2_BOUNDED` |

---

## 4. Outcome Precedence

1. **`L0_OBSERVE` Agent**:
   - Always transitions to terminal status `OBSERVED`.
   - Records the full trace and `wouldHaveBeen` field (`CLEARED`, `ESCALATED`, or `VETOED`) indicating what the decision would have been if evaluated under `L2_BOUNDED`.
   - No financial action is ever permitted.
2. **Hard Rule Failures**:
   - If any hard rule fails, the case is immediately `VETOED`.
   - `reasons` contains all failed hard rule IDs / reason codes.
3. **Soft Rule Failures**:
   - If no hard rules fail, but one or more soft rules fail (e.g. unknown client, confidence $< 0.70$, or `L1_ASSIST` agent level), the case is `ESCALATED` to the human review queue.
   - `reasons` contains all failed soft rule IDs.
4. **All Rules Pass**:
   - Case is marked `CLEARED`, awaiting action token issuance and payment dispatch.

---

## 5. Reserving Statuses Definition

A case status is **reserving** if it reserves AR budget against recipient velocity limits or agent cooldowns.

- **Reserving Statuses**:
  `ESCALATED`, `CLEARED`, `TOKEN_ISSUED`, `EXECUTED`, `SETTLED`
- **Non-Reserving Statuses**:
  `VETOED`, `OBSERVED`, `FAILED`

### Scoping Rules:
- **Velocity Limit**: Scoped by recipient email (`recipientEmail.toLowerCase()`) and `createdAt` within the trailing window (default 7 days).
- **Agent Cooldown**: Scoped by `agentId` and `createdAt` within the cooldown period (default 60 seconds).
- **Re-evaluation Exclusion**: When approving an existing escalated case, the case itself (`id != currentCaseId`) is strictly excluded from both reserving counts.

---

## 6. Case State Machine

```mermaid
stateDiagram-v2
    [*] --> PENDING: Case Created
    PENDING --> ESCALATED: Soft Rule Failure
    PENDING --> VETOED: Hard Rule Failure
    PENDING --> OBSERVED: L0 Agent Level
    PENDING --> CLEARED: All Rules Cleared

    ESCALATED --> CLEARED: Human Approves (Hard Rules Pass)
    ESCALATED --> VETOED: Human Rejects / Hard Rule Failure on Re-eval

    CLEARED --> TOKEN_ISSUED: Action Token Generated (Task 3)
    CLEARED --> VETOED: Revocation

    TOKEN_ISSUED --> EXECUTED: Invoice Sent
    TOKEN_ISSUED --> FAILED: Dispatch Failure

    EXECUTED --> SETTLED: Webhook Payment Cleared
    EXECUTED --> FAILED: Payment Dispute / Reversal

    VETOED --> [*]
    OBSERVED --> [*]
    SETTLED --> [*]
    FAILED --> [*]
```

### State Transitions and Invariants:
1. **Single Chokepoint**: All state changes occur through `transitionCase(tx, caseId, from, to, patch)`.
2. **Conditional Atomic Updates**: Uses `updateMany({ where: { id: caseId, status: from }, data: { status: to, ...patch } })`.
3. **Double-Action Prevention**: If `count !== 1`, it immediately throws a `409 Conflict` (`CASE_TRANSITION_CONFLICT`), preventing double approvals or conflicting transitions.
4. **Terminal Statuses**: `VETOED`, `OBSERVED`, `SETTLED`, and `FAILED` have zero outbound transitions.

---

## 7. Strict Lock-Ordering Protocol

To guarantee serializable consistency and prevent PostgreSQL deadlocks under high concurrency:

$$\text{Lock Order: } \text{Agent Lock (1001)} \longrightarrow \text{Counterparty Lock (1002)} \longrightarrow \text{Ledger Lock}$$

```sql
-- Step 1: Agent Lock
SELECT pg_advisory_xact_lock(1001::int, hashtext(agent_id));

-- Step 2: Counterparty Lock
SELECT pg_advisory_xact_lock(1002::int, hashtext(recipient_email_lowercased));

-- Step 3: Ledger Lock (inside appendEntry)
SELECT pg_advisory_xact_lock(5576989510549987694::bigint);
```

### Why this specific order?
1. **Agent Cooldown Serialization**: Lock 1001 ensures that an agent cannot concurrently fire multiple requests across different counterparties to bypass the agent cooldown limit.
2. **Recipient Velocity Serialization**: Lock 1002 ensures that multiple distinct agents cannot concurrently fire requests to the exact same recipient to bypass the recipient velocity cap.
3. **Global Ledger Serialization**: The global ledger advisory lock (`0x4d6572696469616e`) is always taken last inside `appendEntry()`, ensuring monotonic sequence numbers and strictly chained hashes without causing AB/BA deadlocks.

---

## 8. Idempotency Semantics

Clients supply an `Idempotency-Key` header (8–128 characters).
1. `requestHash` is computed as:
   $$\text{requestHash} = \text{sha256Hex}(\text{canonicalize}(\text{request}))$$
2. A unique index `@@unique([agentId, idempotencyKey])` enforces uniqueness at the database level.
3. **Replay (Same Key, Same Hash)**: Returns `HTTP 200 OK` with the existing case and policy decision. No new rows, transactions, or ledger entries are created.
4. **Conflict (Same Key, Different Hash)**: Returns `HTTP 409 Conflict` with code `IDEMPOTENCY_KEY_REUSED`.

---

## 9. Human Review & Approval Protocol

- **Approve (`ESCALATED → CLEARED`)**:
  - Humans can satisfy soft rules (such as unknown counterparty or assist tier), but can **NEVER** override hard rules.
  - At approval time, all hard rules are re-evaluated against the live database snapshot.
  - If any hard rule now fails (e.g. counterparty was marked `BLOCKED` or `hasActiveDispute` during the review window):
    - Status transitions to `VETOED`.
    - Ledger action `CASE_APPROVED` is logged with outcome `VETOED_ON_REVIEW`.
    - Ledger action `CASE_VETOED_ON_REVIEW` is logged with failure reasons.
- **Reject (`ESCALATED → VETOED`)**:
  - Requires reviewer name and review note.
  - Status transitions to `VETOED` with reason `HUMAN_REJECTED`.
  - Ledger action `CASE_REJECTED` is recorded.
