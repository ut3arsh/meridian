# Meridian Tamper-Evident Hash-Chained Ledger Specification

## 1. Overview
Meridian's audit ledger provides a deterministic, tamper-evident record of all clearinghouse cases, invoice operations, and state transitions. Each entry is cryptographically linked to its predecessor via SHA-256 hashes, creating a linear verifiable hash chain.

---

## 2. Cryptographic Hash Definition

### 2.1 Genesis Hash
The initial entry in the ledger references `GENESIS_HASH`:
```
GENESIS_HASH = "0000000000000000000000000000000000000000000000000000000000000000" (64 zeros)
```

### 2.2 Canonical Payload & Payload Hash
To guarantee deterministic serialization regardless of key insertion order or whitespace:
1. Payloads are checked strictly prior to serialization. Any payload containing `undefined`, `bigint`, `NaN`, `Infinity`, functions, symbols, or non-plain objects (e.g. `Date`, `Map`, `Set`) is rejected with a `LedgerInputError`. Callers must supply ISO 8601 strings for timestamps and string amounts.
2. The payload is canonicalized using `fast-json-stable-stringify`, yielding `payloadCanonical`.
3. The payload hash is computed as:
   $$\text{payloadHash} = \text{sha256Hex}(\text{payloadCanonical})$$

### 2.3 Amount & Timestamp Normalization
- **Amount**: Normalized to exactly 2 decimal places (e.g. `"10.00"`, `"10.50"`), or `null`. Non-numeric or invalid amount strings throw `LedgerInputError`.
- **Timestamp (`recordedAt`)**: Application assigns `new Date()`. Stored with millisecond precision in PostgreSQL (`Timestamptz(3)`). The hash input uses `recordedAt.toISOString()`.

### 2.4 Entry Hash Array Definition
The entry hash is computed over a strictly ordered 9-element JSON array:
```typescript
[
  sequenceNum,     // Index 0: JS number (safe integer)
  previousHash,    // Index 1: 64-char hex string
  caseId,          // Index 2: UUID string or null
  actionType,      // Index 3: string matching ^[A-Z0-9_]{1,64}$
  amount,          // Index 4: string with 2 decimals (e.g., "100.00") or null
  currency,        // Index 5: 3-char uppercase string (e.g., "USD") or null
  status,          // Index 6: string (e.g., "PENDING") or null
  recordedAtIso,   // Index 7: ISO 8601 string (e.g., "2026-01-01T00:00:00.000Z")
  payloadHash      // Index 8: 64-char hex string
]
```
$$\text{currentHash} = \text{sha256Hex}(\text{JSON.stringify}([\text{sequenceNum}, \text{previousHash}, \dots, \text{payloadHash}]))$$

---

## 3. Append Procedure & Concurrency Model

All ledger appends follow an atomic serialization protocol within a database transaction:
1. **Acquire Advisory Lock**: Inside the transaction, the application first executes:
   ```sql
   SELECT pg_advisory_xact_lock(5576989510549987694::bigint);
   ```
   This serializes all concurrent append operations at the PostgreSQL transaction level without table-level row locks (key is `0x4d6572696469616e`, `'Meridian'` as big-endian int64).
2. **Read Current Head**: After lock acquisition, the engine queries the head row (`findFirst`, ordered by `sequenceNum desc`). Under `READ COMMITTED`, this guarantees a fresh, committed view of the latest sequence number and hash.
3. **Compute Next Sequence & Hash**:
   - `sequenceNum = head ? head.sequenceNum + 1 : 1`
   - `previousHash = head ? head.currentHash : GENESIS_HASH`
   - `recordedAt = new Date()`
   - `currentHash = computeEntryHash(...)`
4. **Insert Entry**: The new row is inserted into `audit_ledger_entries`. The primary key constraint on `sequence_num` acts as a physical fork guard.

---

## 4. Chain Verification & Failure Modes

The `ChainVerifier` inspects entries in ascending order of `sequenceNum` using cursor pagination (1000 entries per page). Verification halts upon the first failure:

| Check | Failure Reason | Condition |
| :--- | :--- | :--- |
| **1a** | `SEQUENCE_GAP` | Entry 1 does not have `sequenceNum === 1`, or entry $N$ does not have `sequenceNum === prev.sequenceNum + 1` |
| **1b** | `PREVIOUS_HASH_MISMATCH` | Entry 1 does not reference `GENESIS_HASH`, or entry $N$ does not reference `prev.currentHash` |
| **2** | `PAYLOAD_HASH_MISMATCH` | `computePayloadHash(payloadCanonical) !== payloadHash` |
| **3** | `PAYLOAD_JSON_MISMATCH` | `JSON.parse(payloadCanonical)` fails, or `canonicalize(payloadJson) !== payloadCanonical` |
| **4** | `ENTRY_HASH_MISMATCH` | Recomputed `computeEntryHash(...)` does not match `currentHash` |

---

## 5. Threat Model

### 5.1 What the Hash Chain Detects
- **In-place Row Modifications**: Altering any stored field (`amount`, `action_type`, `status`, `recorded_at`) causes `ENTRY_HASH_MISMATCH`. Altering `payload_canonical` causes `PAYLOAD_HASH_MISMATCH`. Altering `payload_json` causes `PAYLOAD_JSON_MISMATCH`.
- **Row Reordering and Intermediary Deletion**: Deleting any non-tail row or reordering rows breaks sequence continuity, immediately triggering `SEQUENCE_GAP` or `PREVIOUS_HASH_MISMATCH`.
- **Forks / Concurrent Writes**: Prevented at the database layer via advisory locking and primary key uniqueness on `sequence_num`.

### 5.2 What the Hash Chain Does NOT Detect
- **Full Chain Recomputation by Database Superuser**: A compromised PostgreSQL administrator with write access could rewrite the entire table from sequence 1 through $N$, recalculating all hashes.
- **Tail Truncation**: Deleting the most recent rows from the tail leaves an unbroken, internally consistent prefix chain. Internal chain verification will report `valid: true` with a decreased `headSequence`.
- **Table Truncation (`TRUNCATE`)**: PostgreSQL row-level triggers do not fire on `TRUNCATE TABLE`.

### 5.3 Hardening & External Anchoring Path
1. **Append-Only Database Triggers (`trg_forbid_ledger_update`)**:
   PostgreSQL triggers intercept and block any `UPDATE` or `DELETE` statements on `audit_ledger_entries`, raising an exception.
   > **Important Security Boundaries & Limitations**:
   > - **Row-level trigger does not fire on `TRUNCATE`**: PostgreSQL executes row triggers only on individual rows targeted by `UPDATE` or `DELETE`. A `TRUNCATE TABLE` bypasses row-level triggers unless an explicit `TRUNCATE` trigger is created or DDL permissions are revoked.
   > - **Table owner privileges**: The table owner or superuser can disable (`ALTER TABLE audit_ledger_entries DISABLE TRIGGER trg_forbid_ledger_update;`) or drop the trigger (`DROP TRIGGER ...`).
   > - **Defense in depth only**: This trigger provides defense in depth against application logic bugs, rogue ORM updates, and non-privileged operations. It is not an impermeable barrier against a malicious database administrator.
2. **External Head-Hash Anchoring**:
   Regularly publish the latest `(headSequence, headHash)` tuple to an external source:
   - Git tags or signed commit messages in a protected repository.
   - Public RFC 3161 timestamping authorities or transparency logs.
   - Public blockchain or decentralized witness networks.
   External anchoring prevents undetected tail truncation, table truncation, and undetected full-chain recomputation by a privileged DB operator.

