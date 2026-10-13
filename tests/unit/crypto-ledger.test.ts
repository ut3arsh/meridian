import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  GENESIS_HASH,
  LedgerInputError,
  canonicalize,
  computePayloadHash,
  normalizeAmount,
  computeEntryHash,
  ChainVerifier,
  StoredLedgerEntry,
} from '../../src/lib/crypto-ledger.js';

describe('crypto-ledger unit tests', () => {
  describe('canonicalize', () => {
    it('is key-order independent', () => {
      const obj1 = { b: 2, a: 1, c: { y: 'hello', x: 'world' } };
      const obj2 = { c: { x: 'world', y: 'hello' }, a: 1, b: 2 };

      const canon1 = canonicalize(obj1);
      const canon2 = canonicalize(obj2);

      expect(canon1).toBe(canon2);
      expect(canon1).toBe('{"a":1,"b":2,"c":{"x":"world","y":"hello"}}');
    });

    it('rejects undefined in values or properties', () => {
      expect(() => canonicalize(undefined)).toThrow(LedgerInputError);
      expect(() => canonicalize({ a: undefined })).toThrow(LedgerInputError);
      expect(() => canonicalize([1, undefined, 3])).toThrow(LedgerInputError);
    });

    it('rejects bigint', () => {
      expect(() => canonicalize(123n)).toThrow(LedgerInputError);
      expect(() => canonicalize({ val: 456n })).toThrow(LedgerInputError);
    });

    it('rejects NaN, Infinity, -Infinity', () => {
      expect(() => canonicalize(NaN)).toThrow(LedgerInputError);
      expect(() => canonicalize(Infinity)).toThrow(LedgerInputError);
      expect(() => canonicalize(-Infinity)).toThrow(LedgerInputError);
      expect(() => canonicalize({ val: NaN })).toThrow(LedgerInputError);
    });

    it('rejects functions and symbols', () => {
      expect(() => canonicalize(() => {})).toThrow(LedgerInputError);
      expect(() => canonicalize(Symbol('test'))).toThrow(LedgerInputError);
      expect(() => canonicalize({ fn: () => {} })).toThrow(LedgerInputError);
    });

    it('rejects non-plain objects like Date, Map, Set', () => {
      expect(() => canonicalize(new Date())).toThrow(LedgerInputError);
      expect(() => canonicalize(new Map())).toThrow(LedgerInputError);
      expect(() => canonicalize(new Set())).toThrow(LedgerInputError);
      expect(() => canonicalize({ date: new Date() })).toThrow(LedgerInputError);
    });
  });

  describe('normalizeAmount', () => {
    it('normalizes numbers, strings, and Prisma.Decimal to 2 decimal places', () => {
      expect(normalizeAmount(10)).toBe('10.00');
      expect(normalizeAmount('10.5')).toBe('10.50');
      expect(normalizeAmount(10.555)).toBe('10.55');
      expect(normalizeAmount(new Prisma.Decimal('10.5'))).toBe('10.50');
      expect(normalizeAmount(null)).toBeNull();
      expect(normalizeAmount(undefined)).toBeNull();
    });

    it('throws LedgerInputError on invalid amounts', () => {
      expect(() => normalizeAmount('invalid')).toThrow(LedgerInputError);
      expect(() => normalizeAmount('')).toThrow(LedgerInputError);
      expect(() => normalizeAmount(NaN)).toThrow(LedgerInputError);
    });
  });

  describe('GOLDEN VECTOR test', () => {
    it('matches exact frozen hash for standard test vector', () => {
      const payloadCanonical = canonicalize({ hello: 'world' });
      expect(payloadCanonical).toBe('{"hello":"world"}');

      const payloadHash = computePayloadHash(payloadCanonical);
      expect(payloadHash).toBe(
        '93a23971a914e5eacbf0a8d25154cda309c3c1c72fbb9914d47c60f3cb681588'
      );

      const fields = {
        sequenceNum: 1,
        previousHash: GENESIS_HASH,
        caseId: '11111111-1111-1111-1111-111111111111',
        actionType: 'CASE_CREATED',
        amount: '100.00',
        currency: 'USD',
        status: 'PENDING',
        recordedAtIso: '2026-01-01T00:00:00.000Z',
        payloadHash,
      };

      const computedHash = computeEntryHash(fields);
      const expectedGoldenHash =
        '930c4ab9784dc4b01915c1bb64cd0d52fea94adfedec59ad341e5297ecbe00d1';

      expect(computedHash).toBe(expectedGoldenHash);
    });
  });

  describe('ChainVerifier in-memory verification', () => {
    function createMockEntry(
      sequenceNum: number,
      previousHash: string,
      payload: unknown,
      amount: string | null = '100.00',
      actionType = 'ENTRY_ACTION',
      recordedAt = new Date('2026-01-01T00:00:00.000Z')
    ): StoredLedgerEntry {
      const payloadCanonical = canonicalize(payload);
      const payloadHash = computePayloadHash(payloadCanonical);
      const payloadJson = JSON.parse(payloadCanonical);
      const currentHash = computeEntryHash({
        sequenceNum,
        previousHash,
        caseId: null,
        actionType,
        amount,
        currency: 'USD',
        status: 'COMPLETED',
        recordedAtIso: recordedAt.toISOString(),
        payloadHash,
      });

      return {
        sequenceNum,
        previousHash,
        caseId: null,
        actionType,
        amount,
        currency: 'USD',
        status: 'COMPLETED',
        payloadCanonical,
        payloadJson,
        payloadHash,
        currentHash,
        recordedAt,
      };
    }

    it('verifies a valid chain of entries', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      const e2 = createMockEntry(2, e1.currentHash, { step: 2 });
      const e3 = createMockEntry(3, e2.currentHash, { step: 3 });

      verifier.consume(e1);
      verifier.consume(e2);
      verifier.consume(e3);

      const res = verifier.result();
      expect(res.valid).toBe(true);
      expect(res.entriesChecked).toBe(3);
      expect(res.headSequence).toBe(3);
      expect(res.headHash).toBe(e3.currentHash);
      expect(res.firstBrokenSequence).toBeNull();
      expect(res.reason).toBeNull();
    });

    it('detects SEQUENCE_GAP when first entry does not start at 1', () => {
      const verifier = new ChainVerifier();
      const e = createMockEntry(2, GENESIS_HASH, { step: 1 });
      verifier.consume(e);

      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('SEQUENCE_GAP');
    });

    it('detects PREVIOUS_HASH_MISMATCH when entry 1 does not use GENESIS_HASH', () => {
      const verifier = new ChainVerifier();
      const e = createMockEntry(1, 'f'.repeat(64), { step: 1 });
      verifier.consume(e);

      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('PREVIOUS_HASH_MISMATCH');
    });

    it('detects SEQUENCE_GAP when sequence increments by more than 1', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      const e3 = createMockEntry(3, e1.currentHash, { step: 3 });

      verifier.consume(e1);
      verifier.consume(e3);

      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(3);
      expect(res.reason).toBe('SEQUENCE_GAP');
    });

    it('detects PREVIOUS_HASH_MISMATCH on later entry', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      const e2 = createMockEntry(2, 'a'.repeat(64), { step: 2 });

      verifier.consume(e1);
      verifier.consume(e2);

      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('PREVIOUS_HASH_MISMATCH');
    });

    it('detects PAYLOAD_HASH_MISMATCH', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      e1.payloadHash = 'c'.repeat(64);

      verifier.consume(e1);
      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('PAYLOAD_HASH_MISMATCH');
    });

    it('detects PAYLOAD_JSON_MISMATCH when canonical and json diverge', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      e1.payloadJson = { step: 999 };

      verifier.consume(e1);
      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('PAYLOAD_JSON_MISMATCH');
    });

    it('detects ENTRY_HASH_MISMATCH when currentHash is altered', () => {
      const verifier = new ChainVerifier();
      const e1 = createMockEntry(1, GENESIS_HASH, { step: 1 });
      e1.currentHash = 'e'.repeat(64);

      verifier.consume(e1);
      const res = verifier.result();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('ENTRY_HASH_MISMATCH');
    });
  });
});
