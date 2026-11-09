import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { appendEntry } from '../../src/services/ledger.service.js';
import { GENESIS_HASH } from '../../src/lib/crypto-ledger.js';
import { env } from '../../src/config/env.js';

describe('ledger routes integration tests', () => {
  const app = createApp();

  beforeEach(async () => {
    await truncateTables();
  });

  describe('GET /health', () => {
    it('returns status ok and db up', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'ok',
        db: 'up',
      });
    });
  });

  describe('GET /api/ledger/verify', () => {
    it('returns valid true for empty ledger with entriesChecked 0', async () => {
      const res = await request(app).get('/api/ledger/verify');
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
      expect(res.body.entriesChecked).toBe(0);
      expect(res.body.headSequence).toBeNull();
      expect(res.body.headHash).toBeNull();
      expect(res.body.genesisHash).toBe(GENESIS_HASH);
      expect(typeof res.body.verifiedAt).toBe('string');
    });

    it('returns valid true when ledger entries are valid', async () => {
      await appendEntry({ actionType: 'ACTION_1', payload: { step: 1 } });
      await appendEntry({ actionType: 'ACTION_2', payload: { step: 2 } });

      const res = await request(app).get('/api/ledger/verify');
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
      expect(res.body.entriesChecked).toBe(2);
      expect(res.body.headSequence).toBe(2);
      expect(typeof res.body.headHash).toBe('string');
    });

    it('returns HTTP 200 with valid false when chain is tampered', async () => {
      await appendEntry({ actionType: 'ACTION_1', payload: { step: 1 } });
      await appendEntry({ actionType: 'ACTION_2', payload: { step: 2 } });

      await prisma.$executeRawUnsafe(
        'ALTER TABLE audit_ledger_entries DISABLE TRIGGER trg_forbid_ledger_update;'
      );
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE audit_ledger_entries SET payload_canonical = '{"tampered":true}' WHERE sequence_num = 2;`
        );
      } finally {
        await prisma.$executeRawUnsafe(
          'ALTER TABLE audit_ledger_entries ENABLE TRIGGER trg_forbid_ledger_update;'
        );
      }

      const res = await request(app).get('/api/ledger/verify');
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(res.body.firstBrokenSequence).toBe(2);
      expect(res.body.reason).toBe('PAYLOAD_HASH_MISMATCH');
    });
  });

  describe('GET /api/ledger/head', () => {
    it('returns null head sequence and hash when empty', async () => {
      const res = await request(app).get('/api/ledger/head');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        headSequence: null,
        headHash: null,
      });
    });

    it('returns head sequence and hash when populated', async () => {
      const e1 = await appendEntry({ actionType: 'ACT_1', payload: { v: 1 } });
      const e2 = await appendEntry({ actionType: 'ACT_2', payload: { v: 2 } });

      const res = await request(app).get('/api/ledger/head');
      expect(res.status).toBe(200);
      expect(res.body.headSequence).toBe(2);
      expect(res.body.headHash).toBe(e2.currentHash);
    });
  });

  describe('GET /api/ledger/entries pagination', () => {
    it('paginates correctly using afterSequence and limit', async () => {
      for (let i = 1; i <= 5; i++) {
        await appendEntry({
          actionType: `ACTION_${i}`,
          amount: (i * 10).toFixed(2),
          payload: { item: i },
        });
      }

      // Page 1: limit 2
      const resPage1 = await request(app)
        .get('/api/ledger/entries?limit=2')
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);
      expect(resPage1.status).toBe(200);
      expect(resPage1.body.entries).toHaveLength(2);
      expect(resPage1.body.entries[0].sequenceNum).toBe(1);
      expect(resPage1.body.entries[1].sequenceNum).toBe(2);
      expect(resPage1.body.nextAfterSequence).toBe(2);

      // Page 2: afterSequence 2, limit 2
      const resPage2 = await request(app)
        .get(
          `/api/ledger/entries?afterSequence=${resPage1.body.nextAfterSequence}&limit=2`
        )
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);
      expect(resPage2.status).toBe(200);
      expect(resPage2.body.entries).toHaveLength(2);
      expect(resPage2.body.entries[0].sequenceNum).toBe(3);
      expect(resPage2.body.entries[1].sequenceNum).toBe(4);
      expect(resPage2.body.nextAfterSequence).toBe(4);

      // Page 3: afterSequence 4, limit 2
      const resPage3 = await request(app)
        .get(
          `/api/ledger/entries?afterSequence=${resPage2.body.nextAfterSequence}&limit=2`
        )
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);
      expect(resPage3.status).toBe(200);
      expect(resPage3.body.entries).toHaveLength(1);
      expect(resPage3.body.entries[0].sequenceNum).toBe(5);
      expect(resPage3.body.nextAfterSequence).toBeNull();
    });

    it('returns 400 BAD_REQUEST on invalid query parameters', async () => {
      const res = await request(app)
        .get('/api/ledger/entries?afterSequence=-1')
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('Validation failed'),
        details: expect.any(Array),
      });
    });
  });

  describe('BigInt serialization safety', () => {
    it('ensures no response triggers a BigInt serialization error', async () => {
      await appendEntry({
        actionType: 'BIGINT_CHECK',
        amount: '123.45',
        currency: 'USD',
        status: 'PENDING',
        payload: { check: 'serialization' },
      });

      const res = await request(app)
        .get('/api/ledger/entries')
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);
      expect(res.status).toBe(200);
      expect(typeof res.body.entries[0].sequenceNum).toBe('number');
      expect(Number.isSafeInteger(res.body.entries[0].sequenceNum)).toBe(true);
      expect(typeof res.body.entries[0].amount).toBe('string');
    });
  });
});
