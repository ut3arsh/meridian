# Meridian Internal Developer & Diagnostic Scripts

This directory contains one-off developer diagnostic scripts, test probes, and environment inspection utilities.

## Policy & Hygiene Ground Rules
- **NEVER** print, echo, or expose secrets or environment variables (`.env`, `ADMIN_API_KEY`, `PAYPAL_CLIENT_SECRET`, etc.).
- When reporting environment status, output only status tokens (e.g., `set` / `not set`).
- Primary end-user scripts (`scripts/ai-smoke.ts`, `scripts/seed-console-demo.ts`, `scripts/agent-run.ts`) reside in the parent `scripts/` directory.

## Inventory of Diagnostic Scripts
- `ai-smoke.ts` (lives in `scripts/`): Public verification smoke test for the LLM proxy endpoint.
- `check-auth.ts`: Diagnostic verification of timingSafeEqual authentication and role resolution.
- `check-case-detail.ts`: Inspects case state, transitions, and policy reasons for debug cases.
- `check-env-status.ts`: Safe diagnostic outputting "set" / "not set" for configuration flags.
- `check-executed-seed.ts`: Verifies existence and count of EXECUTED cases seeded for console receivables demo.
- `check-llm-status.ts`: Safe diagnostic checking LLM configuration presence without exposing keys.
- `check-receivables.ts`: Validates receivables aggregation logic directly against the active database.
- `get-public-config.ts`: Fetches `/api/config/public` to confirm public flags and model labels.
- `test-asset-headers.ts`: Verifies HTTP response compression (gzip/br) and Cache-Control headers on static hashed console assets.
- `test-auditor-prompts.ts`: Drives test queries through the AI proxy to inspect auditor tool invocations.
- `test-transition.ts`: Diagnostic runner to inspect state machine transitions against local DB.
