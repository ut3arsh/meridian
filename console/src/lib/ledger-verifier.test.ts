import { describe, it, expect } from 'vitest';
import {
  GENESIS_HASH,
  canonicalize,
  computePayloadHash,
  computeEntryHash,
  normalizeAmount,
  verifyLedgerEntries,
  StoredLedgerEntry,
} from './ledger-verifier.js';

describe('ledger-verifier (browser WebCrypto implementation)', () => {
  describe('GOLDEN VECTOR test parity', () => {
    it('matches exact frozen hash 930c4ab9...e00d1 for standard test vector', async () => {
      const payloadCanonical = canonicalize({ hello: 'world' });
      expect(payloadCanonical).toBe('{"hello":"world"}');

      const payloadHash = await computePayloadHash(payloadCanonical);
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

      const computedHash = await computeEntryHash(fields);
      const expectedGoldenHash =
        '930c4ab9784dc4b01915c1bb64cd0d52fea94adfedec59ad341e5297ecbe00d1';

      expect(computedHash).toBe(expectedGoldenHash);
      expect(computedHash.startsWith('930c4ab9')).toBe(true);
      expect(computedHash.endsWith('e00d1')).toBe(true);
    });
  });

  describe('normalizeAmount parity', () => {
    it('normalizes string and number amounts correctly', () => {
      expect(normalizeAmount(10)).toBe('10.00');
      expect(normalizeAmount('10.5')).toBe('10.50');
      expect(normalizeAmount(null)).toBeNull();
      expect(normalizeAmount(undefined)).toBeNull();
      expect(normalizeAmount({ toFixed: (_dp: number) => '12.34' })).toBe('12.34');
    });
  });

  describe('verifyLedgerEntries parity and tamper detection', () => {
    async function createValidChain(): Promise<StoredLedgerEntry[]> {
      const p1 = { step: 1, text: 'genesis' };
      const c1 = canonicalize(p1);
      const h1 = await computePayloadHash(c1);
      const hash1 = await computeEntryHash({
        sequenceNum: 1,
        previousHash: GENESIS_HASH,
        caseId: '00000000-0000-0000-0000-000000000001',
        actionType: 'CASE_CREATED',
        amount: '100.00',
        currency: 'USD',
        status: 'PENDING',
        recordedAtIso: '2026-01-01T00:00:00.000Z',
        payloadHash: h1,
      });

      const entry1: StoredLedgerEntry = {
        sequenceNum: 1,
        caseId: '00000000-0000-0000-0000-000000000001',
        actionType: 'CASE_CREATED',
        amount: '100.00',
        currency: 'USD',
        status: 'PENDING',
        payloadCanonical: c1,
        payloadJson: p1,
        payloadHash: h1,
        previousHash: GENESIS_HASH,
        currentHash: hash1,
        recordedAt: '2026-01-01T00:00:00.000Z',
      };

      const p2 = { step: 2, text: 'evaluated' };
      const c2 = canonicalize(p2);
      const h2 = await computePayloadHash(c2);
      const hash2 = await computeEntryHash({
        sequenceNum: 2,
        previousHash: hash1,
        caseId: '00000000-0000-0000-0000-000000000001',
        actionType: 'POLICY_EVALUATED',
        amount: null,
        currency: null,
        status: 'CLEARED',
        recordedAtIso: '2026-01-01T00:01:00.000Z',
        payloadHash: h2,
      });

      const entry2: StoredLedgerEntry = {
        sequenceNum: 2,
        caseId: '00000000-0000-0000-0000-000000000001',
        actionType: 'POLICY_EVALUATED',
        amount: null,
        currency: null,
        status: 'CLEARED',
        payloadCanonical: c2,
        payloadJson: p2,
        payloadHash: h2,
        previousHash: hash1,
        currentHash: hash2,
        recordedAt: '2026-01-01T00:01:00.000Z',
      };

      return [entry1, entry2];
    }

    it('verifies a valid chain successfully', async () => {
      const chain = await createValidChain();
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(true);
      expect(res.entriesChecked).toBe(2);
      expect(res.headSequence).toBe(2);
      expect(res.firstBrokenSequence).toBeNull();
      expect(res.reason).toBeNull();
    });

    it('detects SEQUENCE_GAP when sequence numbers skip', async () => {
      const chain = await createValidChain();
      chain[1].sequenceNum = 3;
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(3);
      expect(res.reason).toBe('SEQUENCE_GAP');
    });

    it('detects PREVIOUS_HASH_MISMATCH when link is broken', async () => {
      const chain = await createValidChain();
      chain[1].previousHash = 'a'.repeat(64);
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('PREVIOUS_HASH_MISMATCH');
    });

    it('detects PAYLOAD_HASH_MISMATCH when canonical payload is changed without updating payloadHash', async () => {
      const chain = await createValidChain();
      chain[0].payloadCanonical = '{"hello":"tampered"}';
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('PAYLOAD_HASH_MISMATCH');
    });

    it('detects PAYLOAD_JSON_MISMATCH when payloadJson differs from canonical', async () => {
      const chain = await createValidChain();
      chain[0].payloadJson = { step: 1, text: 'tampered-json' };
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('PAYLOAD_JSON_MISMATCH');
    });

    it('detects ENTRY_HASH_MISMATCH when amount cell is tampered locally', async () => {
      const chain = await createValidChain();
      chain[0].amount = '9999.00';
      const res = await verifyLedgerEntries(chain);
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(1);
      expect(res.reason).toBe('ENTRY_HASH_MISMATCH');
    });
  });
});
