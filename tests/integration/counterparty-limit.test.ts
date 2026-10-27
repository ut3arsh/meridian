import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';

describe('AMOUNT_WITHIN_COUNTERPARTY_LIMIT Integration & Admin Routes', () => {
  const app = createApp();
  const adminKey = env.ADMIN_API_KEY;
  const testAgentKey = 'mka_agent_limit_test_key_32chars_random_valid!';
  const testAgentId = 'agent-limit-tester';

  beforeEach(async () => {
    await truncateTables();

    const hash = crypto.createHash('sha256').update(testAgentKey, 'utf8').digest('hex');

    await prisma.agentPolicy.create({
      data: {
        agentId: testAgentId,
        displayName: 'Limit Tester Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash: hash,
        isActive: true,
      },
    });
  });

  it('rejects invalid perInvoiceLimit on POST (< 0 or > global cap)', async () => {
    const resNegative = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({
        email: 'limit-test-neg@example.com',
        name: 'Negative Limit CP',
        perInvoiceLimit: -5.0,
      });
    expect(resNegative.status).toBe(400);

    const resZero = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({
        email: 'limit-test-zero@example.com',
        name: 'Zero Limit CP',
        perInvoiceLimit: 0,
      });
    expect(resZero.status).toBe(400);

    const resOverCap = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({
        email: 'limit-test-over@example.com',
        name: 'Over Cap CP',
        perInvoiceLimit: 9999999.99,
      });
    expect(resOverCap.status).toBe(400);
  });

  it('creates counterparty with perInvoiceLimit and verifies ledger payload', async () => {
    const res = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({
        email: 'limit-test-create@example.com',
        name: 'Create Limit CP',
        perInvoiceLimit: '75.00',
      });
    expect(res.status).toBe(201);
    expect(res.body.counterparty.perInvoiceLimit).toBe('75.00');

    const entry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'COUNTERPARTY_CREATED' },
      orderBy: { sequenceNum: 'desc' },
    });
    expect(entry).toBeDefined();
    const payload = entry!.payloadJson as Record<string, unknown>;
    expect(payload.email).toBe('limit-test-create@example.com');
    expect(payload.perInvoiceLimit).toBe('75.00');
  });

  it('updates perInvoiceLimit and verifies before/after in audit ledger', async () => {
    const cp = await prisma.counterparty.create({
      data: {
        email: 'limit-test-patch@example.com',
        name: 'Patch Limit CP',
        status: 'ACTIVE',
        perInvoiceLimit: '75.00',
      },
    });

    const res = await request(app)
      .patch(`/api/counterparties/${cp.id}`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ perInvoiceLimit: '85.50' });
    expect(res.status).toBe(200);
    expect(res.body.counterparty.perInvoiceLimit).toBe('85.50');

    const entry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'COUNTERPARTY_UPDATED' },
      orderBy: { sequenceNum: 'desc' },
    });
    expect(entry).toBeDefined();
    const payload = entry!.payloadJson as {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };
    expect(payload.before.perInvoiceLimit).toBe('75.00');
    expect(payload.after.perInvoiceLimit).toBe('85.50');
  });

  it('evaluates AMOUNT_WITHIN_COUNTERPARTY_LIMIT in clearinghouse: 75.00 passes, 75.01 fails, NULL passes', async () => {
    const cpEmail = 'limit-test-eval@example.com';
    const cp = await prisma.counterparty.create({
      data: {
        email: cpEmail,
        name: 'Eval Limit CP',
        status: 'ACTIVE',
        perInvoiceLimit: '75.00',
      },
    });

    // 1. Amount 75.00 passes
    const res75 = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', testAgentKey)
      .set('Idempotency-Key', `idem-75-${Date.now()}`)
      .send({
        recipientEmail: cpEmail,
        amount: '75.00',
        currency: 'USD',
        confidence: '0.95',
        intentSummary: 'Consulting fees',
        lineItems: [{ name: 'Consulting', quantity: 1, unitAmount: '75.00' }],
      });
    expect(res75.status).toBe(201);
    expect(res75.body.case.status).toBe('CLEARED');
    const decision75 = res75.body.case.policyDecision;
    const rule75 = decision75.trace.find(
      (t: { ruleId: string }) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
    );
    expect(rule75).toBeDefined();
    expect(rule75.passed).toBe(true);

    // 2. Amount 75.01 fails
    const res7501 = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', testAgentKey)
      .set('Idempotency-Key', `idem-7501-${Date.now()}`)
      .send({
        recipientEmail: cpEmail,
        amount: '75.01',
        currency: 'USD',
        confidence: '0.95',
        intentSummary: 'Consulting fees over limit',
        lineItems: [{ name: 'Consulting', quantity: 1, unitAmount: '75.01' }],
      });
    expect(res7501.status).toBe(201);
    expect(res7501.body.case.status).toBe('VETOED');
    expect(res7501.body.case.policyDecision.reasons).toContain('AMOUNT_WITHIN_COUNTERPARTY_LIMIT');
    const rule7501 = res7501.body.case.policyDecision.trace.find(
      (t: { ruleId: string }) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
    );
    expect(rule7501.passed).toBe(false);

    // 3. Counterparty with NULL limit -> 75.01 passes (use distinct agent to avoid AGENT_COOLDOWN)
    const testAgentKey2 = 'mka_agent_limit_test_key_2_32chars_valid!';
    const testAgentId2 = 'agent-limit-tester-2';
    const hash2 = crypto.createHash('sha256').update(testAgentKey2, 'utf8').digest('hex');
    await prisma.agentPolicy.create({
      data: {
        agentId: testAgentId2,
        displayName: 'Limit Tester Agent 2',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash: hash2,
        isActive: true,
      },
    });

    const cpNullEmail = 'limit-test-null@example.com';
    await prisma.counterparty.create({
      data: {
        email: cpNullEmail,
        name: 'Null Limit CP',
        status: 'ACTIVE',
        perInvoiceLimit: null,
      },
    });

    const resNullLimit = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', testAgentKey2)
      .set('Idempotency-Key', `idem-null-${Date.now()}`)
      .send({
        recipientEmail: cpNullEmail,
        amount: '75.01',
        currency: 'USD',
        confidence: '0.95',
        intentSummary: 'Consulting fees with null limit',
        lineItems: [{ name: 'Consulting', quantity: 1, unitAmount: '75.01' }],
      });
    expect(resNullLimit.status).toBe(201);
    expect(resNullLimit.body.case.status).toBe('CLEARED');
    const ruleNull = resNullLimit.body.case.policyDecision.trace.find(
      (t: { ruleId: string }) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
    );
    expect(ruleNull.passed).toBe(true);
  });
});
