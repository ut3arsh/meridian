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

## Running Tests

Run the full Vitest test suite:
```bash
npm test
```

Run TypeScript type checking:
```bash
npm run typecheck
```

