import crypto from 'crypto';
import fastJsonStableStringify from 'fast-json-stable-stringify';
import { Prisma } from '@prisma/client';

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

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function computePayloadHash(payloadCanonical: string): string {
  return sha256Hex(payloadCanonical);
}

export function normalizeAmount(
  value: string | number | Prisma.Decimal | null | undefined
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

export function computeEntryHash(f: LedgerHashFields): string {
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
  amount: Prisma.Decimal | string | number | null;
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
}

export class ChainVerifier {
  private valid = true;
  private entriesChecked = 0;
  private headSequence: number | null = null;
  private headHash: string | null = null;
  private firstBrokenSequence: number | null = null;
  private reason: string | null = null;
  private failed = false;
  private previousEntry: { sequenceNum: number; currentHash: string } | null = null;

  public consume(entry: StoredLedgerEntry): void {
    if (this.failed) {
      return;
    }

    const seq =
      typeof entry.sequenceNum === 'bigint'
        ? Number(entry.sequenceNum)
        : entry.sequenceNum;

    if (!Number.isSafeInteger(seq)) {
      this.fail(seq, 'SEQUENCE_GAP');
      return;
    }

    // Check 1: Sequence continuity and hash linkage
    if (this.entriesChecked === 0) {
      if (seq !== 1) {
        this.fail(seq, 'SEQUENCE_GAP');
        return;
      }
      if (entry.previousHash !== GENESIS_HASH) {
        this.fail(seq, 'PREVIOUS_HASH_MISMATCH');
        return;
      }
    } else {
      if (seq !== this.previousEntry!.sequenceNum + 1) {
        this.fail(seq, 'SEQUENCE_GAP');
        return;
      }
      if (entry.previousHash !== this.previousEntry!.currentHash) {
        this.fail(seq, 'PREVIOUS_HASH_MISMATCH');
        return;
      }
    }

    // Check 2: Payload hash integrity
    if (computePayloadHash(entry.payloadCanonical) !== entry.payloadHash) {
      this.fail(seq, 'PAYLOAD_HASH_MISMATCH');
      return;
    }

    // Check 3: Canonical payload parsing and JSON equivalence
    try {
      const parsedCanonical = JSON.parse(entry.payloadCanonical);
      if (
        canonicalize(parsedCanonical) !== entry.payloadCanonical ||
        canonicalize(entry.payloadJson) !== entry.payloadCanonical
      ) {
        this.fail(seq, 'PAYLOAD_JSON_MISMATCH');
        return;
      }
    } catch {
      this.fail(seq, 'PAYLOAD_JSON_MISMATCH');
      return;
    }

    // Check 4: Recomputed entry hash
    let recordedAtIso: string;
    if (entry.recordedAt instanceof Date) {
      recordedAtIso = entry.recordedAt.toISOString();
    } else if (typeof entry.recordedAt === 'string') {
      recordedAtIso = new Date(entry.recordedAt).toISOString();
    } else {
      this.fail(seq, 'ENTRY_HASH_MISMATCH');
      return;
    }

    let normalizedAmount: string | null = null;
    try {
      normalizedAmount = normalizeAmount(entry.amount);
    } catch {
      this.fail(seq, 'ENTRY_HASH_MISMATCH');
      return;
    }

    const expectedHash = computeEntryHash({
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
      this.fail(seq, 'ENTRY_HASH_MISMATCH');
      return;
    }

    // All checks passed
    this.entriesChecked++;
    this.headSequence = seq;
    this.headHash = entry.currentHash;
    this.previousEntry = { sequenceNum: seq, currentHash: entry.currentHash };
  }

  private fail(sequenceNum: number, reason: string): void {
    this.failed = true;
    this.valid = false;
    this.firstBrokenSequence = sequenceNum;
    this.reason = reason;
  }

  public result(): VerifyResult {
    return {
      valid: this.valid,
      entriesChecked: this.entriesChecked,
      headSequence: this.headSequence,
      headHash: this.headHash,
      firstBrokenSequence: this.firstBrokenSequence,
      reason: this.reason,
    };
  }
}
