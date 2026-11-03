import fastJsonStableStringify from 'fast-json-stable-stringify';

export const GENESIS_HASH = '0'.repeat(64);

export class LedgerInputError extends Error {
  public readonly code: string;

  constructor(message: string, code = 'LEDGER_INPUT_ERROR') {
    super(message);
    this.name = 'LedgerInputError';
    this.code = code;
    Object.setPrototypeOf(this, LedgerInputError.prototype);
  }
}

function validatePayload(value: unknown, seen = new Set<unknown>()): void {
  if (value === undefined) {
    throw new LedgerInputError('Payload must not contain undefined');
  }
  if (typeof value === 'bigint') {
    throw new LedgerInputError('Payload must not contain bigint');
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new LedgerInputError(`Payload must not contain ${typeof value}`);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new LedgerInputError('Payload numbers must be finite (no NaN or Infinity)');
    }
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean' || value === null) {
    return;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new LedgerInputError('Payload must not contain circular references');
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (!(i in value) || value[i] === undefined) {
          throw new LedgerInputError('Array must not contain sparse or undefined items');
        }
        validatePayload(value[i], seen);
      }
      seen.delete(value);
      return;
    }

    const proto = Object.getPrototypeOf(value);
    if (proto !== null && proto !== Object.prototype) {
      throw new LedgerInputError(
        `Payload must only contain plain objects, found: ${proto.constructor?.name ?? 'custom object'}`
      );
    }

    for (const [key, val] of Object.entries(value)) {
      if (val === undefined) {
        throw new LedgerInputError(`Payload key "${key}" has undefined value`);
      }
      validatePayload(val, seen);
    }
    seen.delete(value);
    return;
  }
  throw new LedgerInputError(`Unsupported value in payload: ${typeof value}`);
}

export function canonicalize(payload: unknown): string {
  validatePayload(payload);
  return fastJsonStableStringify(payload);
}

export async function sha256Hex(text: string): Promise<string> {
  const msgUint8 = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computePayloadHash(payloadCanonical: string): Promise<string> {
  return sha256Hex(payloadCanonical);
}

export function normalizeAmount(
  value: string | number | { toFixed: (dp: number) => string } | null | undefined
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    'toFixed' in value &&
    typeof (value as { toFixed: unknown }).toFixed === 'function'
  ) {
    return (value as { toFixed: (dp: number) => string }).toFixed(2);
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new LedgerInputError('Amount must be a finite number');
    }
    return value.toFixed(2);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      throw new LedgerInputError('Empty amount string');
    }
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
      throw new LedgerInputError(`Invalid amount format: "${value}"`);
    }
    const num = Number(trimmed);
    if (!Number.isFinite(num)) {
      throw new LedgerInputError(`Invalid amount: "${value}"`);
    }
    return num.toFixed(2);
  }

  throw new LedgerInputError(`Unsupported amount type: ${typeof value}`);
}

export interface LedgerHashFields {
  sequenceNum: number;
  previousHash: string;
  caseId: string | null;
  actionType: string;
  amount: string | null;
  currency: string | null;
  status: string | null;
  recordedAtIso: string;
  payloadHash: string;
}

export async function computeEntryHash(f: LedgerHashFields): Promise<string> {
  if (!Number.isSafeInteger(f.sequenceNum)) {
    throw new LedgerInputError(`sequenceNum must be a safe integer, got: ${f.sequenceNum}`);
  }
  const arrayPayload = [
    f.sequenceNum,
    f.previousHash,
    f.caseId,
    f.actionType,
    f.amount,
    f.currency,
    f.status,
    f.recordedAtIso,
    f.payloadHash,
  ];
  return sha256Hex(JSON.stringify(arrayPayload));
}

export interface StoredLedgerEntry {
  sequenceNum: bigint | number;
  entryUuid?: string;
  caseId: string | null;
  actionType: string;
  amount: string | number | null;
  currency: string | null;
  status: string | null;
  payloadCanonical: string;
  payloadJson: unknown;
  payloadHash: string;
  previousHash: string;
  currentHash: string;
  recordedAt: Date | string;
}

export interface VerifyResult {
  valid: boolean;
  entriesChecked: number;
  headSequence: number | null;
  headHash: string | null;
  firstBrokenSequence: number | null;
  reason: string | null;
  expectedHash?: string | null;
  computedHash?: string | null;
}

export async function verifyLedgerEntries(entries: StoredLedgerEntry[]): Promise<VerifyResult> {
  if (entries.length === 0) {
    return {
      valid: true,
      entriesChecked: 0,
      headSequence: null,
      headHash: null,
      firstBrokenSequence: null,
      reason: null,
    };
  }

  let previousEntry: { sequenceNum: number; currentHash: string } | null = null;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const seq =
      typeof entry.sequenceNum === 'bigint'
        ? Number(entry.sequenceNum)
        : entry.sequenceNum;

    if (!Number.isSafeInteger(seq)) {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'SEQUENCE_GAP',
      };
    }

    // Check 1: Sequence continuity and hash linkage
    if (i === 0) {
      if (seq !== 1) {
        return {
          valid: false,
          entriesChecked: 0,
          headSequence: null,
          headHash: null,
          firstBrokenSequence: seq,
          reason: 'SEQUENCE_GAP',
        };
      }
      if (entry.previousHash !== GENESIS_HASH) {
        return {
          valid: false,
          entriesChecked: 0,
          headSequence: null,
          headHash: null,
          firstBrokenSequence: seq,
          reason: 'PREVIOUS_HASH_MISMATCH',
          expectedHash: GENESIS_HASH,
          computedHash: entry.previousHash,
        };
      }
    } else {
      if (seq !== previousEntry!.sequenceNum + 1) {
        return {
          valid: false,
          entriesChecked: i,
          headSequence: previousEntry!.sequenceNum,
          headHash: previousEntry!.currentHash,
          firstBrokenSequence: seq,
          reason: 'SEQUENCE_GAP',
        };
      }
      if (entry.previousHash !== previousEntry!.currentHash) {
        return {
          valid: false,
          entriesChecked: i,
          headSequence: previousEntry!.sequenceNum,
          headHash: previousEntry!.currentHash,
          firstBrokenSequence: seq,
          reason: 'PREVIOUS_HASH_MISMATCH',
        };
      }
    }

    // Check 2: Payload hash integrity
    const computedPayloadHash = await computePayloadHash(entry.payloadCanonical);
    if (computedPayloadHash !== entry.payloadHash) {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'PAYLOAD_HASH_MISMATCH',
        expectedHash: entry.payloadHash,
        computedHash: computedPayloadHash,
      };
    }

    // Check 3: Canonical payload parsing and JSON equivalence
    try {
      const parsedCanonical = JSON.parse(entry.payloadCanonical);
      if (
        canonicalize(parsedCanonical) !== entry.payloadCanonical ||
        canonicalize(entry.payloadJson) !== entry.payloadCanonical
      ) {
        return {
          valid: false,
          entriesChecked: i,
          headSequence: previousEntry?.sequenceNum ?? null,
          headHash: previousEntry?.currentHash ?? null,
          firstBrokenSequence: seq,
          reason: 'PAYLOAD_JSON_MISMATCH',
        };
      }
    } catch {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'PAYLOAD_JSON_MISMATCH',
      };
    }

    // Check 4: Recomputed entry hash
    let recordedAtIso: string;
    if (entry.recordedAt instanceof Date) {
      recordedAtIso = entry.recordedAt.toISOString();
    } else if (typeof entry.recordedAt === 'string') {
      recordedAtIso = new Date(entry.recordedAt).toISOString();
    } else {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'ENTRY_HASH_MISMATCH',
      };
    }

    let normalizedAmount: string | null = null;
    try {
      normalizedAmount = normalizeAmount(entry.amount);
    } catch {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'ENTRY_HASH_MISMATCH',
      };
    }

    const expectedHash = await computeEntryHash({
      sequenceNum: seq,
      previousHash: entry.previousHash,
      caseId: entry.caseId,
      actionType: entry.actionType,
      amount: normalizedAmount,
      currency: entry.currency,
      status: entry.status,
      recordedAtIso,
      payloadHash: entry.payloadHash,
    });

    if (expectedHash !== entry.currentHash) {
      return {
        valid: false,
        entriesChecked: i,
        headSequence: previousEntry?.sequenceNum ?? null,
        headHash: previousEntry?.currentHash ?? null,
        firstBrokenSequence: seq,
        reason: 'ENTRY_HASH_MISMATCH',
        expectedHash: entry.currentHash,
        computedHash: expectedHash,
      };
    }

    previousEntry = { sequenceNum: seq, currentHash: entry.currentHash };
  }

  return {
    valid: true,
    entriesChecked: entries.length,
    headSequence: previousEntry?.sequenceNum ?? null,
    headHash: previousEntry?.currentHash ?? null,
    firstBrokenSequence: null,
    reason: null,
  };
}
