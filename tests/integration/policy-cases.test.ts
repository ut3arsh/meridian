import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { verifyChain } from '../../src/services/ledger.service.js';
import { env } from '../../src/config/env.js';

describe('Policy Cases Integration Tests', () => {
  const app = createApp();
  const adminKey = env.ADMIN_API_KEY;

  async function seedAgent(agentId: string, autonomyLevel: 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED' = 'L2_BOUNDED', isActive = true) {
    const rawKey = `key-${agentId}-${Date.now()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.create({
      data: {
        agentId,
        displayName: `Agent ${agentId}`,
        autonomyLevel,
        apiKeyHash,
        isActive,
      },
    });
    return { agentId, rawKey, autonomyLevel };
  }

  async function seedCounterparty(email: string, status: 'ACTIVE' | 'BLOCKED' = 'ACTIVE', hasActiveDispute = false) {
    return await prisma.counterparty.create({
      data: {
        email: email.toLowerCase(),
        name: `Client ${email}`,
        status,
        hasActiveDispute,
      },
    });
  }

  beforeEach(async () => {
    await truncateTables();
  });

  describe('L2 Happy Path and Ledger Recording', () => {
    it('L2 happy path => CLEARED; ledger has CASE_CREATED + POLICY_DECISION; chain valid', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-happy-path-1')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '75.00',
          currency: 'USD',
          intentSummary: 'Consulting services for October',
          confidence: 0.95,
          lineItems: [{ name: 'Consulting', quantity: 1, unitAmount: '75.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('CLEARED');
      expect(res.body.decision.outcome).toBe('CLEARED');
      expect(res.body.decision.reasons).toEqual([]);

      // Verify ledger entries
      const entries = await prisma.auditLedgerEntry.findMany({
        where: { caseId: res.body.case.id },
        orderBy: { sequenceNum: 'asc' },
      });
      expect(entries).toHaveLength(2);
      expect(entries[0].actionType).toBe('CASE_CREATED');
      expect(entries[0].status).toBe('PENDING');
      expect(entries[1].actionType).toBe('POLICY_DECISION');
      expect(entries[1].status).toBe('CLEARED');

      // Verify decision payload contains full trace
      const policyPayload = entries[1].payloadJson as Record<string, unknown>;
      expect(policyPayload.outcome).toBe('CLEARED');
      expect(Array.isArray(policyPayload.trace) ? policyPayload.trace : []).toHaveLength(10);
      expect(policyPayload.policyVersion).toBe('1.0.0');

      const chain = await verifyChain();
      expect(chain.valid).toBe(true);
      expect(chain.entriesChecked).toBe(2);
    });
  });

  describe('One test per Veto Reason', () => {
    it('CURRENCY_ALLOWED failure => VETOED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-currency-veto')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '50.00',
          currency: 'EUR',
          intentSummary: 'Euro invoice',
          confidence: 0.95,
          lineItems: [{ name: 'Services', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('VETOED');
      expect(res.body.decision.outcome).toBe('VETOED');
      expect(res.body.decision.reasons).toContain('CURRENCY_ALLOWED');
    });

    it('LINE_ITEMS_MATCH_AMOUNT failure => VETOED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-lines-veto')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Line sum mismatch',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '40.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('VETOED');
      expect(res.body.decision.reasons).toContain('LINE_ITEMS_MATCH_AMOUNT');
    });

    it('AMOUNT_WITHIN_CAP failure (100.01) => VETOED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-cap-veto')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '100.01',
          currency: 'USD',
          intentSummary: 'Above cap',
          confidence: 0.95,
          lineItems: [{ name: 'Cap item', quantity: 1, unitAmount: '100.01' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('VETOED');
      expect(res.body.decision.reasons).toContain('AMOUNT_WITHIN_CAP');
    });

    it('COUNTERPARTY_NOT_BLOCKED failure => VETOED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('blocked@example.com', 'BLOCKED');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-blocked-veto')
        .send({
          recipientEmail: 'blocked@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Blocked invoice',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('VETOED');
      expect(res.body.decision.reasons).toContain('COUNTERPARTY_NOT_BLOCKED');
    });

    it('NO_ACTIVE_DISPUTE failure => VETOED with reason ACTIVE_DISPUTE', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('disputed@example.com', 'ACTIVE', true);

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-dispute-veto')
        .send({
          recipientEmail: 'disputed@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Disputed invoice',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('VETOED');
      expect(res.body.decision.reasons).toContain('ACTIVE_DISPUTE');
    });

    it('VELOCITY_LIMIT failure => VETOED on 2nd invoice in 7-day window', async () => {
      const agent1 = await seedAgent('agent-1', 'L2_BOUNDED');
      const agent2 = await seedAgent('agent-2', 'L2_BOUNDED');
      await seedCounterparty('client@example.com', 'ACTIVE');

      // First invoice clears
      const res1 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent1.rawKey)
        .set('Idempotency-Key', 'idemp-vel-1')
        .send({
          recipientEmail: 'client@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Invoice 1',
          confidence: 0.95,
          lineItems: [{ name: 'Item 1', quantity: 1, unitAmount: '50.00' }],
        });
      expect(res1.body.case.status).toBe('CLEARED');

      // Second invoice from agent2 to same client vetoes on velocity
      const res2 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent2.rawKey)
        .set('Idempotency-Key', 'idemp-vel-2')
        .send({
          recipientEmail: 'client@example.com',
          amount: '20.00',
          currency: 'USD',
          intentSummary: 'Invoice 2',
          confidence: 0.95,
          lineItems: [{ name: 'Item 2', quantity: 1, unitAmount: '20.00' }],
        });
      expect(res2.body.case.status).toBe('VETOED');
      expect(res2.body.decision.reasons).toContain('VELOCITY_LIMIT');
    });

    it('AGENT_COOLDOWN failure => VETOED when same agent invoices before 60s', async () => {
      const agent = await seedAgent('agent-single', 'L2_BOUNDED');
      await seedCounterparty('client-a@example.com', 'ACTIVE');
      await seedCounterparty('client-b@example.com', 'ACTIVE');

      // First invoice clears
      const res1 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-cool-1')
        .send({
          recipientEmail: 'client-a@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Invoice 1',
          confidence: 0.95,
          lineItems: [{ name: 'Item 1', quantity: 1, unitAmount: '50.00' }],
        });
      expect(res1.body.case.status).toBe('CLEARED');

      // Second invoice immediately from same agent fails cooldown
      const res2 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-cool-2')
        .send({
          recipientEmail: 'client-b@example.com',
          amount: '30.00',
          currency: 'USD',
          intentSummary: 'Invoice 2',
          confidence: 0.95,
          lineItems: [{ name: 'Item 2', quantity: 1, unitAmount: '30.00' }],
        });
      expect(res2.body.case.status).toBe('VETOED');
      expect(res2.body.decision.reasons).toContain('AGENT_COOLDOWN');
    });
  });

  describe('One test per Escalation Reason', () => {
    it('COUNTERPARTY_KNOWN failure (unknown counterparty) => ESCALATED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-unknown-cp')
        .send({
          recipientEmail: 'stranger@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Unknown recipient',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('ESCALATED');
      expect(res.body.decision.outcome).toBe('ESCALATED');
      expect(res.body.decision.reasons).toContain('COUNTERPARTY_KNOWN');
    });

    it('CONFIDENCE_THRESHOLD failure (0.699) => ESCALATED', async () => {
      const agent = await seedAgent('agent-l2', 'L2_BOUNDED');
      await seedCounterparty('known@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-low-conf')
        .send({
          recipientEmail: 'known@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Low confidence request',
          confidence: 0.699,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('ESCALATED');
      expect(res.body.decision.outcome).toBe('ESCALATED');
      expect(res.body.decision.reasons).toContain('CONFIDENCE_THRESHOLD');
    });

    it('AUTONOMY_ALLOWS_AUTO failure (L1 agent) => ESCALATED', async () => {
      const agent = await seedAgent('agent-l1', 'L1_ASSIST');
      await seedCounterparty('known@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-l1-agent')
        .send({
          recipientEmail: 'known@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'L1 assistant request',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.case.status).toBe('ESCALATED');
      expect(res.body.decision.reasons).toEqual(['AUTONOMY_ALLOWS_AUTO']);
    });
  });

  describe('Idempotency Semantics', () => {
    it('same key + same body => returns same case and ledger length unchanged (HTTP 200 replay)', async () => {
      const agent = await seedAgent('agent-idemp', 'L2_BOUNDED');
      await seedCounterparty('known@example.com', 'ACTIVE');

      const payload = {
        recipientEmail: 'known@example.com',
        amount: '50.00',
        currency: 'USD',
        intentSummary: 'Idempotency test payload',
        confidence: 0.95,
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
      };

      // 1st request -> 201
      const res1 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'unique-key-12345678')
        .send(payload);

      expect(res1.status).toBe(201);
      const initialCaseId = res1.body.case.id;

      const ledgerCount1 = await prisma.auditLedgerEntry.count();
      expect(ledgerCount1).toBe(2);

      // 2nd request (replay) -> 200
      const res2 = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'unique-key-12345678')
        .send(payload);

      expect(res2.status).toBe(200);
      expect(res2.body.case.id).toBe(initialCaseId);

      const ledgerCount2 = await prisma.auditLedgerEntry.count();
      expect(ledgerCount2).toBe(2); // unchanged
    });

    it('same key + different body => returns 409 conflict IDEMPOTENCY_KEY_REUSED', async () => {
      const agent = await seedAgent('agent-idemp', 'L2_BOUNDED');
      await seedCounterparty('known@example.com', 'ACTIVE');

      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'unique-key-12345678')
        .send({
          recipientEmail: 'known@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Initial payload',
          confidence: 0.95,
          lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
        });

      const resConflict = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'unique-key-12345678')
        .send({
          recipientEmail: 'known@example.com',
          amount: '75.00', // modified
          currency: 'USD',
          intentSummary: 'Changed payload',
          confidence: 0.95,
          lineItems: [{ name: 'Service', quantity: 1, unitAmount: '75.00' }],
        });

      expect(resConflict.status).toBe(409);
      expect(resConflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });

  describe('Auth and Isolation Rules', () => {
    it('missing agent key => 401', async () => {
      const res = await request(app)
        .post('/api/cases')
        .set('Idempotency-Key', 'idemp-auth-1')
        .send({ recipientEmail: 'a@b.com', amount: '10.00', currency: 'USD', intentSummary: 'test', lineItems: [{ name: 'a', quantity: 1, unitAmount: '10.00' }] });
      expect(res.status).toBe(401);
    });

    it('invalid agent key => 401', async () => {
      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', 'mka_bogus_key_does_not_exist')
        .set('Idempotency-Key', 'idemp-auth-2')
        .send({ recipientEmail: 'a@b.com', amount: '10.00', currency: 'USD', intentSummary: 'test', lineItems: [{ name: 'a', quantity: 1, unitAmount: '10.00' }] });
      expect(res.status).toBe(401);
    });

    it('inactive agent => 403', async () => {
      const agent = await seedAgent('agent-inactive', 'L2_BOUNDED', false);
      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-auth-3')
        .send({ recipientEmail: 'a@b.com', amount: '10.00', currency: 'USD', intentSummary: 'test', lineItems: [{ name: 'a', quantity: 1, unitAmount: '10.00' }] });
      expect(res.status).toBe(403);
    });

    it('admin routes without or with wrong bearer token => 401', async () => {
      const resNoAuth = await request(app).get('/api/counterparties');
      expect(resNoAuth.status).toBe(401);

      const resWrongAuth = await request(app)
        .get('/api/counterparties')
        .set('Authorization', 'Bearer wrong-secret-token-min-32-chars-long');
      expect(resWrongAuth.status).toBe(401);
    });

    it('body with autonomyLevel or agentId => 400 (strict validation rejects tampering)', async () => {
      const agent = await seedAgent('agent-tamper', 'L1_ASSIST');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-tamper-1')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Tampered payload',
          autonomyLevel: 'L2_BOUNDED', // prohibited!
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    });

    it('an agent cannot read another agent case (GET /api/cases/:id returns 404)', async () => {
      const agent1 = await seedAgent('agent-owner', 'L2_BOUNDED');
      const agent2 = await seedAgent('agent-spy', 'L2_BOUNDED');
      await seedCounterparty('buyer@example.com', 'ACTIVE');

      const createRes = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent1.rawKey)
        .set('Idempotency-Key', 'idemp-owner-case')
        .send({
          recipientEmail: 'buyer@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Owner case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      const caseId = createRes.body.case.id;

      // Owner can read
      const ownerRes = await request(app)
        .get(`/api/cases/${caseId}`)
        .set('X-Agent-Key', agent1.rawKey);
      expect(ownerRes.status).toBe(200);

      // Spy agent cannot read (returns 404)
      const spyRes = await request(app)
        .get(`/api/cases/${caseId}`)
        .set('X-Agent-Key', agent2.rawKey);
      expect(spyRes.status).toBe(404);

      // Admin can read
      const adminRes = await request(app)
        .get(`/api/cases/${caseId}`)
        .set('Authorization', `Bearer ${adminKey}`);
      expect(adminRes.status).toBe(200);
    });

    it('L0 agent can never produce CLEARED (always OBSERVED); snapshot preserves level even if agent is patched', async () => {
      const agent = await seedAgent('agent-l0-test', 'L0_OBSERVE');
      await seedCounterparty('known@example.com', 'ACTIVE');

      const res = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-l0-case')
        .send({
          recipientEmail: 'known@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'L0 observe request',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(res.body.case.status).toBe('OBSERVED');
      expect(res.body.case.autonomyLevel).toBe('L0_OBSERVE');
      expect(res.body.decision.wouldHaveBeen).toBe('CLEARED');

      // Change agent level to L2_BOUNDED via PATCH /api/agents/:agentId
      const patchRes = await request(app)
        .patch(`/api/agents/${agent.agentId}`)
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ autonomyLevel: 'L2_BOUNDED' });
      expect(patchRes.status).toBe(200);

      // Verify past case snapshot remains L0_OBSERVE
      const pastCase = await prisma.clearinghouseCase.findUniqueOrThrow({
        where: { id: res.body.case.id },
      });
      expect(pastCase.autonomyLevel).toBe('L0_OBSERVE');
      expect(pastCase.status).toBe('OBSERVED');

      // NEXT case from this agent now executes at L2
      await seedCounterparty('known2@example.com', 'ACTIVE');
      const nextRes = await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', 'idemp-l2-promoted')
        .send({
          recipientEmail: 'known2@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Promoted L2 request',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      expect(nextRes.body.case.autonomyLevel).toBe('L2_BOUNDED');
      expect(nextRes.body.case.status).toBe('CLEARED');
    });
  });
});
