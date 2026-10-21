import { describe, it, expect, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import {
  appendEntry,
  verifyChain,
  getHead,
} from '../../src/services/ledger.service.js';
import {
  GENESIS_HASH,
  computeEntryHash,
  normalizeAmount,
} from '../../src/lib/crypto-ledger.js';

describe('ledger integration tests', () => {
  beforeEach(async () => {
    await truncateTables();
  });

  it('appends 3 entries, sequences 1..3, and verifies successfully', async () => {
    const e1 = await appendEntry({
      actionType: 'CASE_INITIATED',
      amount: '100.00',
      currency: 'USD',
      status: 'PENDING',
      payload: { step: 1 },
    });
    const e2 = await appendEntry({
      actionType: 'POLICY_CHECKED',
      amount: '100.00',
      currency: 'USD',
      status: 'APPROVED',
      payload: { step: 2 },
    });
    const e3 = await appendEntry({
      actionType: 'INVOICE_SENT',
      amount: '100.00',
      currency: 'USD',
      status: 'EXECUTED',
      payload: { step: 3 },
    });

    expect(Number(e1.sequenceNum)).toBe(1);
    expect(Number(e2.sequenceNum)).toBe(2);
    expect(Number(e3.sequenceNum)).toBe(3);

    expect(e1.previousHash).toBe(GENESIS_HASH);
    expect(e2.previousHash).toBe(e1.currentHash);
    expect(e3.previousHash).toBe(e2.currentHash);

    const verifyResult = await verifyChain();
    expect(verifyResult.valid).toBe(true);
    expect(verifyResult.entriesChecked).toBe(3);
    expect(verifyResult.headSequence).toBe(3);
    expect(verifyResult.headHash).toBe(e3.currentHash);
    expect(verifyResult.firstBrokenSequence).toBeNull();
    expect(verifyResult.reason).toBeNull();
  });

  it('ROUND-TRIP: reads back from DB and recomputed hash matches stored currentHash', async () => {
    const created = await appendEntry({
      actionType: 'ROUND_TRIP_TEST',
      amount: '250.75',
      currency: 'USD',
      status: 'VERIFIED',
      payload: { test: 'roundtrip', timestamp: new Date().toISOString() },
    });

    const stored = await prisma.auditLedgerEntry.findUnique({
      where: { sequenceNum: created.sequenceNum },
    });

    expect(stored).not.toBeNull();
    if (!stored) throw new Error('Stored entry not found');

    const recomputed = computeEntryHash({
      sequenceNum: Number(stored.sequenceNum),
      previousHash: stored.previousHash,
      caseId: stored.caseId,
      actionType: stored.actionType,
      amount: normalizeAmount(stored.amount),
      currency: stored.currency,
      status: stored.status,
      recordedAtIso: stored.recordedAt.toISOString(),
      payloadHash: stored.payloadHash,
    });

    expect(recomputed).toBe(stored.currentHash);
    expect(recomputed).toBe(created.currentHash);
  });

  it('CONCURRENCY: 25 parallel appendEntry calls result in sequences 1..25 with no gaps or duplicates', async () => {
    const totalWorkers = 25;
    const promises = Array.from({ length: totalWorkers }, (_, i) =>
      appendEntry({
        actionType: 'CONCURRENT_APPEND',
        amount: (i + 1).toFixed(2),
        currency: 'USD',
        status: 'PENDING',
        payload: { index: i, nonce: `worker-${i}-${Date.now()}` },
      })
    );

    const results = await Promise.all(promises);
    expect(results).toHaveLength(totalWorkers);

    const entries = await prisma.auditLedgerEntry.findMany({
      orderBy: { sequenceNum: 'asc' },
    });

    expect(entries).toHaveLength(totalWorkers);

    // Verify sequences are strictly 1..25
    const sequenceNums = entries.map((e) => Number(e.sequenceNum));
    const expectedSequences = Array.from({ length: totalWorkers }, (_, i) => i + 1);
    expect(sequenceNums).toEqual(expectedSequences);

    // Verify chain continuity
    for (let i = 0; i < entries.length; i++) {
      if (i === 0) {
        expect(entries[i].previousHash).toBe(GENESIS_HASH);
      } else {
        expect(entries[i].previousHash).toBe(entries[i - 1].currentHash);
      }
    }

    const verification = await verifyChain();
    expect(verification.valid).toBe(true);
    expect(verification.entriesChecked).toBe(totalWorkers);
    expect(verification.headSequence).toBe(totalWorkers);
  });

  async function withTriggerDisabled<T>(fn: () => Promise<T>): Promise<T> {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE audit_ledger_entries DISABLE TRIGGER trg_forbid_ledger_update;'
    );
    try {
      return await fn();
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE audit_ledger_entries ENABLE TRIGGER trg_forbid_ledger_update;'
      );
    }
  }

  it('append-only trigger blocks direct UPDATE and DELETE queries', async () => {
    await appendEntry({ actionType: 'TRIGGER_CHECK', payload: { guarded: true } });

    // Use a quiet client without error logging so expected DB trigger errors don't pollute test output
    const silentPrisma = new PrismaClient({
      datasources: {
        db: {
          url: process.env.TEST_DATABASE_URL || process.env.DATABASE_URL,
        },
      },
      log: [],
    });

    try {
      await expect(
        silentPrisma.$executeRawUnsafe(
          `UPDATE audit_ledger_entries SET status = 'TAMPERED' WHERE sequence_num = 1;`
        )
      ).rejects.toThrow(/append-only/);

      await expect(
        silentPrisma.$executeRawUnsafe(
          `DELETE FROM audit_ledger_entries WHERE sequence_num = 1;`
        )
      ).rejects.toThrow(/append-only/);
    } finally {
      await silentPrisma.$disconnect();
    }
  });

  describe('TAMPER via raw SQL', () => {
    it('detects PAYLOAD_HASH_MISMATCH when payload is altered', async () => {
      await appendEntry({ actionType: 'A1', payload: { a: 1 } });
      await appendEntry({ actionType: 'A2', payload: { a: 2 } });
      await appendEntry({ actionType: 'A3', payload: { a: 3 } });

      await withTriggerDisabled(async () => {
        await prisma.$executeRawUnsafe(
          `UPDATE audit_ledger_entries SET payload_canonical = '{"tampered":true}' WHERE sequence_num = 2;`
        );
      });

      const res = await verifyChain();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('PAYLOAD_HASH_MISMATCH');
    });

    it('detects PREVIOUS_HASH_MISMATCH when previous_hash is altered', async () => {
      await appendEntry({ actionType: 'A1', payload: { a: 1 } });
      await appendEntry({ actionType: 'A2', payload: { a: 2 } });
      await appendEntry({ actionType: 'A3', payload: { a: 3 } });

      await withTriggerDisabled(async () => {
        await prisma.$executeRawUnsafe(
          `UPDATE audit_ledger_entries SET previous_hash = '${'1'.repeat(64)}' WHERE sequence_num = 2;`
        );
      });

      const res = await verifyChain();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('PREVIOUS_HASH_MISMATCH');
    });

    it('detects ENTRY_HASH_MISMATCH when amount is altered', async () => {
      await appendEntry({ actionType: 'A1', amount: '10.00', payload: { a: 1 } });
      await appendEntry({ actionType: 'A2', amount: '20.00', payload: { a: 2 } });
      await appendEntry({ actionType: 'A3', amount: '30.00', payload: { a: 3 } });

      await withTriggerDisabled(async () => {
        await prisma.$executeRawUnsafe(
          `UPDATE audit_ledger_entries SET amount = 999.99 WHERE sequence_num = 2;`
        );
      });

      const res = await verifyChain();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(2);
      expect(res.reason).toBe('ENTRY_HASH_MISMATCH');
    });

    it('detects SEQUENCE_GAP when a middle row is deleted', async () => {
      await appendEntry({ actionType: 'A1', payload: { a: 1 } });
      await appendEntry({ actionType: 'A2', payload: { a: 2 } });
      await appendEntry({ actionType: 'A3', payload: { a: 3 } });

      await withTriggerDisabled(async () => {
        await prisma.$executeRawUnsafe(
          `DELETE FROM audit_ledger_entries WHERE sequence_num = 2;`
        );
      });

      const res = await verifyChain();
      expect(res.valid).toBe(false);
      expect(res.firstBrokenSequence).toBe(3);
      expect(res.reason).toBe('SEQUENCE_GAP');
    });
  });

  describe('KNOWN LIMITATION: tail truncation', () => {
    it('demonstrates that deleting tail row leaves a valid prefix chain (requires external anchoring)', async () => {
      await appendEntry({ actionType: 'A1', payload: { a: 1 } });
      await appendEntry({ actionType: 'A2', payload: { a: 2 } });
      const e3 = await appendEntry({ actionType: 'A3', payload: { a: 3 } });

      const initialHead = await getHead();
      expect(initialHead.headSequence).toBe(3);
      expect(initialHead.headHash).toBe(e3.currentHash);

      // Delete the tail row (sequence 3)
      // Because sequence 1 and 2 still form a valid, unbroken prefix chain,
      // internal verification alone cannot detect that sequence 3 was truncated.
      // Mitigation: External head-hash anchoring (e.g., git commit tag, public timestamping,
      // or publishing signed digest) as documented in docs/LEDGER_SPEC.md.
      await withTriggerDisabled(async () => {
        await prisma.$executeRawUnsafe(
          `DELETE FROM audit_ledger_entries WHERE sequence_num = 3;`
        );
      });

      const res = await verifyChain();
      expect(res.valid).toBe(true);
      expect(res.entriesChecked).toBe(2);
      expect(res.headSequence).toBe(2);

      const newHead = await getHead();
      expect(newHead.headSequence).toBe(2);
      expect(newHead.headHash).not.toBe(initialHead.headHash);
    });
  });
});
