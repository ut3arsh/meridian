import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { appendEntry } from '../../src/services/ledger.service.js';
import { env } from '../../src/config/env.js';

describe('Read APIs and Trust Analytics Integration Tests', () => {
  const app = createApp();
  const adminKey = env.ADMIN_API_KEY;
  const viewerKey = 'test-viewer-api-key-at-least-32-characters-long!';

  beforeEach(async () => {
    await truncateTables();
    (env as { VIEWER_API_KEY?: string }).VIEWER_API_KEY = viewerKey;
  });

  function makeHash(seed: string): string {
    return crypto.createHash('sha256').update(seed).digest('hex');
  }

  describe('GET /api/cases filters and /api/cases/:id/ledger', () => {
    it('filters cases by status, agentId, recipientEmail, from, to and includes policy decision outcome & reasons', async () => {
      const now = new Date();
      const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 3600 * 1000);
      const oneDayAgo = new Date(now.getTime() - 1 * 24 * 3600 * 1000);

      // Create 3 seeded cases
      const c1 = await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'client1@example.com',
          requestedAmount: new Prisma.Decimal('100.00'),
          currency: 'USD',
          intentSummary: 'Work 1',
          idempotencyKey: 'idemp-1',
          requestHash: makeHash('h1'),
          lineItems: [{ name: 'Item 1', quantity: 1, unitAmount: '100.00' }],
          status: 'CLEARED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: twoDaysAgo,
          policyDecision: {
            outcome: 'CLEARED',
            reasons: [],
            trace: [{ ruleId: 'AMOUNT_WITHIN_CAP', kind: 'HARD', passed: true, detail: 'OK' }],
          },
        },
      });

      const c2 = await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-2',
          recipientEmail: 'client2@example.com',
          requestedAmount: new Prisma.Decimal('250.00'),
          currency: 'USD',
          intentSummary: 'Work 2',
          idempotencyKey: 'idemp-2',
          requestHash: makeHash('h2'),
          lineItems: [{ name: 'Item 2', quantity: 1, unitAmount: '250.00' }],
          status: 'VETOED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: oneDayAgo,
          policyDecision: {
            outcome: 'VETOED',
            reasons: ['AMOUNT_WITHIN_CAP'],
            trace: [{ ruleId: 'AMOUNT_WITHIN_CAP', kind: 'HARD', passed: false, detail: 'Cap exceeded' }],
          },
        },
      });

      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'client2@example.com',
          requestedAmount: new Prisma.Decimal('50.00'),
          currency: 'USD',
          intentSummary: 'Work 3',
          idempotencyKey: 'idemp-3',
          requestHash: makeHash('h3'),
          lineItems: [{ name: 'Item 3', quantity: 1, unitAmount: '50.00' }],
          status: 'ESCALATED',
          autonomyLevel: 'L1_ASSIST',
          createdAt: now,
          policyDecision: {
            outcome: 'ESCALATED',
            reasons: ['AUTONOMY_ALLOWS_AUTO'],
            trace: [{ ruleId: 'AUTONOMY_ALLOWS_AUTO', kind: 'SOFT', passed: false, detail: 'L1 requires review' }],
          },
        },
      });

      // Filter by status=VETOED
      const resStatus = await request(app)
        .get('/api/cases?status=VETOED')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resStatus.status).toBe(200);
      expect(resStatus.body.cases).toHaveLength(1);
      expect(resStatus.body.cases[0].id).toBe(c2.id);
      expect(resStatus.body.cases[0].policyDecision.outcome).toBe('VETOED');
      expect(resStatus.body.cases[0].policyDecision.reasons).toEqual(['AMOUNT_WITHIN_CAP']);

      // Filter by agentId=agent-1
      const resAgent = await request(app)
        .get('/api/cases?agentId=agent-1')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resAgent.status).toBe(200);
      expect(resAgent.body.cases).toHaveLength(2);

      // Filter by recipientEmail=client2@example.com
      const resEmail = await request(app)
        .get('/api/cases?recipientEmail=client2@example.com')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resEmail.status).toBe(200);
      expect(resEmail.body.cases).toHaveLength(2);

      // Filter by from & to date range
      const resDate = await request(app)
        .get(`/api/cases?from=${twoDaysAgo.toISOString()}&to=${oneDayAgo.toISOString()}`)
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resDate.status).toBe(200);
      expect(resDate.body.cases).toHaveLength(2);

      // Viewer and Admin both succeed with blank optional filter query params and limit=200
      const resViewerAll = await request(app)
        .get('/api/cases?status=&agentId=&recipientEmail=&limit=200')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewerAll.status).toBe(200);
      expect(resViewerAll.body.cases).toHaveLength(3);
      expect(resViewerAll.body.nextCursor).toBeNull();

      const resAdminEscalated = await request(app)
        .get('/api/cases?status=ESCALATED&limit=200')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdminEscalated.status).toBe(200);
      expect(resAdminEscalated.body.cases).toHaveLength(1);
      expect(resAdminEscalated.body.cases[0].status).toBe('ESCALATED');
    });

    it('GET /api/cases/:id/ledger returns that case ledger entries', async () => {
      const c = await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-ledger-test',
          recipientEmail: 'ledger@example.com',
          requestedAmount: new Prisma.Decimal('75.00'),
          currency: 'USD',
          intentSummary: 'Ledger Case',
          idempotencyKey: 'idemp-ledger',
          requestHash: makeHash('h-ledger'),
          lineItems: [],
          status: 'PENDING',
          autonomyLevel: 'L2_BOUNDED',
        },
      });

      await appendEntry({
        caseId: c.id,
        actionType: 'CASE_CREATED',
        amount: '75.00',
        status: 'PENDING',
        payload: { step: 'created' },
      });

      await appendEntry({
        caseId: c.id,
        actionType: 'POLICY_DECISION',
        amount: '75.00',
        status: 'CLEARED',
        payload: { step: 'cleared' },
      });

      const res = await request(app)
        .get(`/api/cases/${c.id}/ledger`)
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(res.status).toBe(200);
      expect(res.body.entries).toHaveLength(2);
      expect(res.body.entries[0].actionType).toBe('CASE_CREATED');
      expect(res.body.entries[1].actionType).toBe('POLICY_DECISION');
      expect(res.body.entries[0].caseId).toBe(c.id);
    });
  });

  describe('GET /api/ledger/entries filters and :sequenceNum', () => {
    it('filters by caseId and actionType and retrieves entry by sequenceNum with canonical payload', async () => {
      const c1 = await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-ledger',
          recipientEmail: 'l1@example.com',
          requestedAmount: new Prisma.Decimal('10.00'),
          currency: 'USD',
          intentSummary: 'Summary 1',
          idempotencyKey: 'idem-l1',
          requestHash: makeHash('hl1'),
          lineItems: [],
          status: 'PENDING',
          autonomyLevel: 'L2_BOUNDED',
        },
      });

      const c2 = await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-ledger',
          recipientEmail: 'l2@example.com',
          requestedAmount: new Prisma.Decimal('20.00'),
          currency: 'USD',
          intentSummary: 'Summary 2',
          idempotencyKey: 'idem-l2',
          requestHash: makeHash('hl2'),
          lineItems: [],
          status: 'PENDING',
          autonomyLevel: 'L2_BOUNDED',
        },
      });

      const e1 = await appendEntry({
        caseId: c1.id,
        actionType: 'ACTION_ALPHA',
        amount: '10.00',
        payload: { b: 2, a: 1 },
      });

      await appendEntry({
        caseId: c2.id,
        actionType: 'ACTION_BETA',
        amount: '20.00',
        payload: { hello: 'world' },
      });

      // Filter by caseId
      const resCase = await request(app)
        .get(`/api/ledger/entries?caseId=${c1.id}`)
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resCase.status).toBe(200);
      expect(resCase.body.entries).toHaveLength(1);
      expect(resCase.body.entries[0].caseId).toBe(c1.id);

      // Filter by actionType
      const resAction = await request(app)
        .get('/api/ledger/entries?actionType=ACTION_BETA')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resAction.status).toBe(200);
      expect(resAction.body.entries).toHaveLength(1);
      expect(resAction.body.entries[0].actionType).toBe('ACTION_BETA');

      // Get entry 1 by sequenceNum
      const resSeq = await request(app)
        .get(`/api/ledger/entries/${Number(e1.sequenceNum)}`)
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resSeq.status).toBe(200);
      expect(resSeq.body.sequenceNum).toBe(Number(e1.sequenceNum));
      expect(resSeq.body.payloadCanonical).toBe('{"a":1,"b":2}');
      expect(resSeq.body.payloadJson).toEqual({ a: 1, b: 2 });
    });
  });

  describe('GET /api/trust/summary, rule-results, and receivables with hand-computed expectations', () => {
    it('computes exact aggregates matching hand-computed values', async () => {
      const now = new Date();
      const tenMinutesAgo = new Date(now.getTime() - 600 * 1000);
      const thirtyMinutesAgo = new Date(now.getTime() - 1800 * 1000);

      // Create counterparty
      await prisma.counterparty.create({
        data: {
          email: 'bigcorp@example.com',
          name: 'Big Corp Inc',
          hasActiveDispute: false,
        },
      });

      // Hand-computed setup:
      // Case 1: CLEARED, L2_BOUNDED, 100.00
      // Decision: trace with AMOUNT_WITHIN_CAP passed, COUNTERPARTY_KNOWN passed
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'bigcorp@example.com',
          requestedAmount: new Prisma.Decimal('100.00'),
          currency: 'USD',
          intentSummary: 'Case 1',
          idempotencyKey: 't-1',
          requestHash: makeHash('t1'),
          lineItems: [],
          status: 'CLEARED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: thirtyMinutesAgo,
          policyDecision: {
            outcome: 'CLEARED',
            reasons: [],
            trace: [
              { ruleId: 'AMOUNT_WITHIN_CAP', kind: 'HARD', passed: true, detail: 'OK' },
              { ruleId: 'COUNTERPARTY_KNOWN', kind: 'SOFT', passed: true, detail: 'OK' },
            ],
          },
        },
      });

      // Case 2: VETOED, L2_BOUNDED, 300.00
      // Decision: AMOUNT_WITHIN_CAP failed, ACTIVE_DISPUTE passed
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'unknown@example.com',
          requestedAmount: new Prisma.Decimal('300.00'),
          currency: 'USD',
          intentSummary: 'Case 2',
          idempotencyKey: 't-2',
          requestHash: makeHash('t2'),
          lineItems: [],
          status: 'VETOED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: thirtyMinutesAgo,
          policyDecision: {
            outcome: 'VETOED',
            reasons: ['AMOUNT_WITHIN_CAP'],
            trace: [
              { ruleId: 'AMOUNT_WITHIN_CAP', kind: 'HARD', passed: false, detail: 'Cap exceeded' },
              { ruleId: 'ACTIVE_DISPUTE', kind: 'HARD', passed: true, detail: 'OK' },
            ],
          },
        },
      });

      // Case 3: EXECUTED (open receivable), L1_ASSIST, 200.00, created 10 min ago
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-2',
          recipientEmail: 'bigcorp@example.com',
          requestedAmount: new Prisma.Decimal('200.00'),
          currency: 'USD',
          intentSummary: 'Case 3',
          idempotencyKey: 't-3',
          requestHash: makeHash('t3'),
          lineItems: [],
          status: 'EXECUTED',
          autonomyLevel: 'L1_ASSIST',
          createdAt: tenMinutesAgo,
        },
      });

      // Case 4: EXECUTED (open receivable), L2_BOUNDED, 50.00, created 10 min ago to bigcorp
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'bigcorp@example.com',
          requestedAmount: new Prisma.Decimal('50.00'),
          currency: 'USD',
          intentSummary: 'Case 4',
          idempotencyKey: 't-4',
          requestHash: makeHash('t4'),
          lineItems: [],
          status: 'EXECUTED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: tenMinutesAgo,
        },
      });

      // Case 5: SETTLED, L2_BOUNDED, 80.00. Created 30 mins ago, settled 10 mins ago => time to settle = 20 mins = 1200 seconds!
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'settled@example.com',
          requestedAmount: new Prisma.Decimal('80.00'),
          settledAmount: new Prisma.Decimal('80.00'),
          currency: 'USD',
          intentSummary: 'Case 5',
          idempotencyKey: 't-5',
          requestHash: makeHash('t5'),
          lineItems: [],
          status: 'SETTLED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: thirtyMinutesAgo,
          settledAt: tenMinutesAgo,
        },
      });

      // Case 6: SETTLED, L2_BOUNDED, 120.00. Created 30 mins ago, settled now => time to settle = 30 mins = 1800 seconds!
      await prisma.clearinghouseCase.create({
        data: {
          agentId: 'agent-1',
          recipientEmail: 'settled@example.com',
          requestedAmount: new Prisma.Decimal('120.00'),
          settledAmount: new Prisma.Decimal('120.00'),
          currency: 'USD',
          intentSummary: 'Case 6',
          idempotencyKey: 't-6',
          requestHash: makeHash('t6'),
          lineItems: [],
          status: 'SETTLED',
          autonomyLevel: 'L2_BOUNDED',
          createdAt: thirtyMinutesAgo,
          settledAt: now,
        },
      });

      // Hand-computed expected values:
      // Counts by status:
      // CLEARED: 1, VETOED: 1, EXECUTED: 2, SETTLED: 2, all others: 0
      // Counts by autonomy:
      // L0_OBSERVE: 0, L1_ASSIST: 1, L2_BOUNDED: 5
      // Amounts by status:
      // CLEARED: "100.00", VETOED: "300.00", EXECUTED: "250.00", SETTLED: "200.00"
      // Rule failure counts:
      // AMOUNT_WITHIN_CAP: 1
      // Settled count: 2
      // Average time to settle: (1200 + 1800) / 2 = 1500.00 seconds!

      const resSummary = await request(app)
        .get('/api/trust/summary')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resSummary.status).toBe(200);

      const s = resSummary.body;
      expect(s.countsByStatus.CLEARED).toBe(1);
      expect(s.countsByStatus.VETOED).toBe(1);
      expect(s.countsByStatus.EXECUTED).toBe(2);
      expect(s.countsByStatus.SETTLED).toBe(2);
      expect(s.countsByStatus.PENDING).toBe(0);

      expect(s.countsByAutonomy.L1_ASSIST).toBe(1);
      expect(s.countsByAutonomy.L2_BOUNDED).toBe(5);
      expect(s.countsByAutonomy.L0_OBSERVE).toBe(0);

      expect(s.amountsByStatus.CLEARED).toBe('100.00');
      expect(s.amountsByStatus.VETOED).toBe('300.00');
      expect(s.amountsByStatus.EXECUTED).toBe('250.00');
      expect(s.amountsByStatus.SETTLED).toBe('200.00');

      // Settled volume strictly excludes VETOED ($300), EXECUTED ($250), and CLEARED ($100)
      expect(s.settledVolume).toBe('200.00');
      expect(s.executedReceivablesVolume).toBe('250.00');
      expect(s.vetoedVolume).toBe('300.00');
      expect(s.totalEvaluatedVolume).toBe('850.00');

      expect(s.ruleFailureCounts).toEqual({ AMOUNT_WITHIN_CAP: 1 });
      expect(s.settledCount).toBe(2);
      expect(s.avgTimeToSettleSeconds).toBe(1500);

      // GET /api/trust/rule-results
      const resRules = await request(app)
        .get('/api/trust/rule-results?limit=10')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resRules.status).toBe(200);
      expect(resRules.body.ruleResults).toHaveLength(4); // 2 from case 1, 2 from case 2
      const failed = resRules.body.ruleResults.filter((r: any) => !r.passed);
      expect(failed).toHaveLength(1);
      expect(failed[0].ruleId).toBe('AMOUNT_WITHIN_CAP');

      // GET /api/trust/receivables
      // Grouped by counterparty: bigcorp@example.com total amount = 200 + 50 = 250.00, count = 2
      const resReceivables = await request(app)
        .get('/api/trust/receivables')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resReceivables.status).toBe(200);
      expect(resReceivables.body.receivables).toHaveLength(1);
      expect(resReceivables.body.receivables[0].counterpartyEmail).toBe('bigcorp@example.com');
      expect(resReceivables.body.receivables[0].counterpartyName).toBe('Big Corp Inc');
      expect(resReceivables.body.receivables[0].amount).toBe('250.00');
      expect(resReceivables.body.receivables[0].caseCount).toBe(2);
      expect(typeof resReceivables.body.receivables[0].oldestAgeDays).toBe('number');
    });
  });

  describe('Console Static Serving, SPA Fallback, and Security Headers', () => {
    it('serves /console with status 200 and strict CSP headers without inline scripts', async () => {
      const res = await request(app).get('/console');
      expect(res.status).toBe(200);
      const csp = res.headers['content-security-policy'];
      expect(csp).toBeDefined();
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("script-src 'unsafe-inline'");
      expect(csp).toContain("style-src 'self' 'unsafe-inline'"); // exception documented for AG Grid
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
    });

    it('falls back to index.html for client-side routes like /console/cases or /console/tamper', async () => {
      const resCases = await request(app).get('/console/cases');
      expect(resCases.status).toBe(200);
      expect(resCases.headers['content-type']).toContain('text/html');

      const resTamper = await request(app).get('/console/tamper');
      expect(resTamper.status).toBe(200);
      expect(resTamper.headers['content-type']).toContain('text/html');
    });
  });
});
