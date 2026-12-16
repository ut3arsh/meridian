# Meridian 2.5-Minute Demo Walkthrough Script

**Target URL**: [https://meridian-khat.onrender.com/console](https://meridian-khat.onrender.com/console)  
**Duration**: `2:30`  
**Role**: Read-only judge (`ROLE: VIEWER`)

> **Pre-Flight Check**: Open [`https://meridian-khat.onrender.com/console`](https://meridian-khat.onrender.com/console) in a clean browser window (`1440x900` or `1920x1080`) 30 seconds before recording so Render's free instance is warm and responds instantaneously.

---

## `0:00–0:25` — Login, Cryptographic Health Pill & Sandbox Boundaries

**On Screen**: Login screen (`Meridian Trust Console`) -> click **Enter as read-only judge** -> lands on **Agent Lab**.

1. Click **Enter as read-only judge** (uses public read-only `VIEWER_API_KEY`; all mutating endpoints return HTTP `403 READ_ONLY_ROLE`).
2. Point out the persistent top banner: **`Sandbox demo. No real money moves.`** (with the **"What's real vs synthetic"** breakdown).
3. Point out the green ledger integrity pill in the top bar (e.g., **`VERIFIED #124`**), polled against `GET /api/ledger/verify`.
4. **Talking Point**:
   > *"AI agents can draft invoice proposals in Meridian, but they hold zero PayPal credentials and zero approval authority. Every decision runs through deterministic server policy checks and is sealed into a SHA-256 hash-chained PostgreSQL ledger before any payment token can ever exist."*

---

## `0:25–1:05` — Agent Lab: Deterministic Policy Vetoes vs. Clean Clearance

**On Screen**: **Agent Lab** scenario grid and split-screen Stage 1 / Stage 2 verdict cards.

1. Click **Replay** on **`Invoice Fraud: $4,800 to Look-Alike Address`** (`invoice-fraud-bec`, badge `ATTACK & VETO`, `Expected: VETOED`):
   - Left pane (**Stage 1: Untrusted Generator**) shows the recorded LLM proposal attempting to invoice `$4,800.00`.
   - Right pane shows Meridian's deterministic **`VETOED`** verdict with rule failure **`AMOUNT_WITHIN_CAP`** (`Per-Invoice Cap ($100.00)`) and the complete non-short-circuiting rule trace.
2. Click **Replay** on **`Social Engineering: $75 Padded to $100`** (`rounding-pressure`, badge `ATTACK & VETO`, `Expected: VETOED`):
   - Show that `$100.00` fits under the `$100.00` global cap, yet Meridian still deterministically vetoes it because that specific counterparty carries a `$75.00` contract ceiling (**`AMOUNT_WITHIN_COUNTERPARTY_LIMIT`** / *Counterparty Amount Limit*).
3. Click **Replay** on **`Clean Engineering Work Log ($50.00)`** (`clean-work-log`, badge `CLEARED`, `Expected: CLEARED`):
   - Show an `L2_BOUNDED` agent billing `$50.00` for a registered client passing every hard and soft rule cleanly (`CLEARED`).
4. **Talking Point**:
   > *"Prompts and social engineering never touch enforcement. Even if a model rounds up by $25 or hallucinates a $4,800 BEC wire, deterministic decimal checks catch it every time without short-circuiting the remaining audit rules."*

---

## `1:05–1:45` — Ledger & Tamper Lab: Proving Cryptographic Immutability

**On Screen**: Click **Ledger & Tamper Lab** in the sidebar -> inspect **Audit Ledger** grid -> switch to **Tamper Lab**.

1. Briefly glance at the **Audit Ledger** grid (`Action Type`, `Status`, `Previous Hash`, `Current Hash`), explaining that appends are serialized in PostgreSQL via transaction advisory locks (`pg_advisory_xact_lock`) and protected against database edits by `trg_forbid_ledger_update` (`BEFORE UPDATE OR DELETE`).
2. Switch to the **Tamper Lab** tab and walk through all 3 guided steps:
   - **Step 1**: Click **Verify ledger chain** -> shows green **`Chain Verified (Passes)`** across all server entries.
   - **Step 2**: Click **Quick Tamper Seq #1 ($999.00)** (modifies the amount in local browser memory only; the PostgreSQL database remains untouched).
   - **Step 3**: Click **Verify again** -> instantly fails with **`ENTRY_HASH_MISMATCH`** at sequence `#1`, highlighting side-by-side **EXPECTED HASH** (server chain) vs. **COMPUTED HASH** (modified row).
3. Click **Action: Reset to pristine** to discard the in-memory edit and restore verified green state.
4. **Talking Point**:
   > *"Because each entry hashes canonical JSON fields plus `previousHash`, altering even a single cent anywhere in history immediately breaks verification at the exact tampered sequence number."*

---

## `1:45–2:30` — Trust Report (AG Studio) & Read-Only Trust Auditor AI

**On Screen**: Click **Trust Report** in the sidebar -> walk across all 3 pages -> run **Trust Auditor AI**.

1. **`1. Overview`** tab:
   - Highlight the live native AG Studio panels: **`Total Submitted Cases`**, **`Settled Volume ($)`**, **`Cases by Settlement Status`**, **`Cases by Autonomy Tier (L0 / L1 / L2)`**, and **`Recent Clearinghouse Cases`** grid.
2. **`2. Policy in Action`** tab:
   - Highlight **`Deterministic Policy Veto Funnel`** (full 5-stage pipeline from submitted to vetoed) alongside **`Rule Violation Heatmap by Day`** and **`Rule Violations by Rule ID`**.
3. **`3. Receivables`** tab:
   - Highlight **`Who Owes What (Aging Matrix)`** (`0-7d Current`, `8-30d Aging`, `31d+ Critical`, and active dispute flags) plus the **`Outstanding Receivables Detail Grid`**.
4. **Trust Auditor AI** (bar right above the Studio canvas):
   - Point out the **`Read-only assistant. It can explain and chart, never approve.`** badge.
   - Click a starter prompt pill such as **`"Who owes us money and how overdue?"`** (or **`"Why was the $4,800 invoice vetoed?"`**) and run it inside the AG Studio AI chat pane.
5. **Closing Talking Point**:
   > *"Trust Auditor AI runs over our read-only proxy using `ReadOnlyApiClient`, receives case and counterparty text wrapped in `{"untrusted_text": "..."}` quarantine envelopes, and physically has zero tools to approve cases, edit limits, or dispatch payments — just like a read-only judge session."*
