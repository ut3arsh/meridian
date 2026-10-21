import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { createCase } from '../../src/services/case.service.js';
import { verifyChain } from '../../src/services/ledger.service.js';

describe('Atomicity and System Invariant Tests', () => {
  const app = createApp();

  async function seedAgent(agentId: string, autonomyLevel: 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED' = 'L2_BOUNDED') {
    const rawKey = `key-${agentId}-${Date.now()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.create({
      data: {
        agentId,
        displayName: `Agent ${agentId}`,
        autonomyLevel,
        apiKeyHash,
        isActive: true,
      },
    });
    return { agentId, rawKey, autonomyLevel, displayName: `Agent ${agentId}` };
  }

  async function seedCounterparty(email: string) {
    return await prisma.counterparty.create({
      data: {
        email: email.toLowerCase(),
        name: `Client ${email}`,
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });
  }

  beforeEach(async () => {
    await truncateTables();
  });

  describe('Atomicity Verification via Test Seam', () => {
    it('ATOMICITY: failure injected after case insert rolls back transaction completely (0 cases, 0 ledger entries)', async () => {
      const agent = await seedAgent('agent-atomic', 'L2_BOUNDED');
      await seedCounterparty('atomic-recipient@example.com');

      const caseCountBefore = await prisma.clearinghouseCase.count();
      const ledgerCountBefore = await prisma.auditLedgerEntry.count();

      // Inject error after case insert before ledger entries
      await expect(
        createCase(
          agent,
          {
            recipientEmail: 'atomic-recipient@example.com',
            amount: '50.00',
            currency: 'USD',
            intentSummary: 'Atomicity test',
            confidence: 0.95,
            lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
          },
          'idemp-atomic-fail-1',
          async () => {
            throw new Error('Simulated crash between case insert and ledger appendEntry');
          }
        )
      ).rejects.toThrow('Simulated crash between case insert and ledger appendEntry');

      const caseCountAfter = await prisma.clearinghouseCase.count();
      const ledgerCountAfter = await prisma.auditLedgerEntry.count();

      expect(caseCountAfter).toBe(caseCountBefore);
      expect(ledgerCountAfter).toBe(ledgerCountBefore);

      const chain = await verifyChain();
      expect(chain.valid).toBe(true);
    });
  });

  describe('System Invariant Verification', () => {
    it('INVARIANT: number of POLICY_DECISION entries equals non-replayed created cases, and verifyChain().valid === true', async () => {
      const agentL2 = await seedAgent('agent-inv-l2', 'L2_BOUNDED');
      const agentL1 = await seedAgent('agent-inv-l1', 'L1_ASSIST');
      const agentL0 = await seedAgent('agent-inv-l0', 'L0_OBSERVE');

      await seedCounterparty('inv-client-1@example.com');
      await seedCounterparty('inv-client-2@example.com');
      await seedCounterparty('inv-client-3@example.com');

      // Scenario 1: L2 Cleared
      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agentL2.rawKey)
        .set('Idempotency-Key', 'inv-case-1')
        .send({
          recipientEmail: 'inv-client-1@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Valid L2 case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      // Scenario 2: Idempotent replay of Scenario 1 (should NOT create new rows or ledger entries)
      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agentL2.rawKey)
        .set('Idempotency-Key', 'inv-case-1')
        .send({
          recipientEmail: 'inv-client-1@example.com',
          amount: '50.00',
          currency: 'USD',
          intentSummary: 'Valid L2 case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '50.00' }],
        });

      // Scenario 3: L1 Escalated
      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agentL1.rawKey)
        .set('Idempotency-Key', 'inv-case-2')
        .send({
          recipientEmail: 'inv-client-2@example.com',
          amount: '30.00',
          currency: 'USD',
          intentSummary: 'L1 case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '30.00' }],
        });

      // Scenario 4: L0 Observed
      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agentL0.rawKey)
        .set('Idempotency-Key', 'inv-case-3')
        .send({
          recipientEmail: 'inv-client-3@example.com',
          amount: '20.00',
          currency: 'USD',
          intentSummary: 'L0 case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '20.00' }],
        });

      // Scenario 5: Vetoed (amount cap breach)
      const agentVeto = await seedAgent('agent-inv-veto', 'L2_BOUNDED');
      await request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agentVeto.rawKey)
        .set('Idempotency-Key', 'inv-case-4')
        .send({
          recipientEmail: 'inv-client-3@example.com',
          amount: '120.00',
          currency: 'USD',
          intentSummary: 'Over cap case',
          confidence: 0.95,
          lineItems: [{ name: 'Item', quantity: 1, unitAmount: '120.00' }],
        });

      // Check counts:
      // Total created cases: 4 (case 1, 2, 3, 4)
      const caseCount = await prisma.clearinghouseCase.count();
      expect(caseCount).toBe(4);

      // Total POLICY_DECISION entries must be exactly 4
      const policyDecisionCount = await prisma.auditLedgerEntry.count({
        where: { actionType: 'POLICY_DECISION' },
      });
      expect(policyDecisionCount).toBe(caseCount);

      // Total CASE_CREATED entries must be exactly 4
      const caseCreatedCount = await prisma.auditLedgerEntry.count({
        where: { actionType: 'CASE_CREATED' },
      });
      expect(caseCreatedCount).toBe(caseCount);

      // Ledger chain must be strictly valid
      const verification = await verifyChain();
      expect(verification.valid).toBe(true);
      expect(verification.entriesChecked).toBe(policyDecisionCount + caseCreatedCount);
    });
  });
});
