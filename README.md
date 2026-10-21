# Meridian

Meridian is an Autonomous Invoicing and Accounts Receivable (AR) Clearinghouse. AI agents draft PayPal invoices, deterministic code decides whether they may be sent based on policy evaluation, and every state change is written to a tamper-evident hash-chained ledger. This repository provides the cryptographic ledger engine, verification endpoints, and clearinghouse database schema.

## Prerequisites

- **Node.js**: v20+ (tested with v24)
- **Docker & Docker Compose**: For local PostgreSQL 16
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

3. **Start PostgreSQL via Docker Compose**:
   ```bash
   docker compose up -d
   ```
   This initializes PostgreSQL 16 with both `meridian` and `meridian_test` databases.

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
- `GET /api/counterparties`: List all counterparties.
- `POST /api/counterparties`: Register a new counterparty.
- `PATCH /api/counterparties/:id`: Update counterparty status (`ACTIVE` / `BLOCKED`), name, or `hasActiveDispute`.
- `GET /api/agents`: List configured agents (omits API key hashes).
- `PATCH /api/agents/:agentId`: Update agent autonomy level (`L0_OBSERVE`, `L1_ASSIST`, `L2_BOUNDED`) or `isActive`.
- `GET /api/policy`: View active policy version and frozen configuration.

### Public & Ledger Endpoints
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


