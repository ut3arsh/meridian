import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';

describe('Admin Lifecycle and Review Integration Tests', () => {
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

  beforeEach(async () => {
    await truncateTables();
  });

  it('unknown counterparty => ESCALATED => approve => CLEARED', async () => {
    const agent = await seedAgent('agent-unknown-review', 'L2_BOUNDED');

    const createRes = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', agent.rawKey)
      .set('Idempotency-Key', 'idemp-escalated-case')
      .send({
        recipientEmail: 'new-client@example.com',
        amount: '60.00',
        currency: 'USD',
        intentSummary: 'Unknown vendor payment',
        confidence: 0.95,
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '60.00' }],
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.case.status).toBe('ESCALATED');
    const caseId = createRes.body.case.id;

    // Admin approves the escalated case
    const approveRes = await request(app)
      .post(`/api/cases/${caseId}/approve`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ approverName: 'Alice Reviewer', note: 'Verified invoice authenticity' });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.case.status).toBe('CLEARED');
    expect(approveRes.body.case.reviewedBy).toBe('Alice Reviewer');
    expect(approveRes.body.case.reviewNote).toBe('Verified invoice authenticity');

    // Verify ledger sequence: CASE_CREATED, POLICY_DECISION, CASE_APPROVED, CASE_CLEARED
    const entries = await prisma.auditLedgerEntry.findMany({
      where: { caseId },
      orderBy: { sequenceNum: 'asc' },
    });
    expect(entries).toHaveLength(4);
    expect(entries[0].actionType).toBe('CASE_CREATED');
    expect(entries[1].actionType).toBe('POLICY_DECISION');
    expect(entries[2].actionType).toBe('CASE_APPROVED');
    expect(entries[3].actionType).toBe('CASE_CLEARED');
    expect(entries[3].status).toBe('CLEARED');
  });

  it('double approve => second approval gets 409 conflict', async () => {
    const agent = await seedAgent('agent-double-approve', 'L2_BOUNDED');

    const createRes = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', agent.rawKey)
      .set('Idempotency-Key', 'idemp-double-app')
      .send({
        recipientEmail: 'client-double@example.com',
        amount: '40.00',
        currency: 'USD',
        intentSummary: 'Double approve test',
        confidence: 0.95,
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: '40.00' }],
      });

    const caseId = createRes.body.case.id;

    // First approval succeeds
    const approve1 = await request(app)
      .post(`/api/cases/${caseId}/approve`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ approverName: 'First Approver' });
    expect(approve1.status).toBe(200);

    // Second approval fails with 409
    const approve2 = await request(app)
      .post(`/api/cases/${caseId}/approve`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ approverName: 'Second Approver' });
    expect(approve2.status).toBe(409);
    expect(approve2.body.error.code).toBe('CASE_TRANSITION_CONFLICT');
  });

  it('reject case => transitions to VETOED with rejectionReason HUMAN_REJECTED', async () => {
    const agent = await seedAgent('agent-reject-test', 'L1_ASSIST');

    const createRes = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', agent.rawKey)
      .set('Idempotency-Key', 'idemp-reject-case')
      .send({
        recipientEmail: 'vendor@example.com',
        amount: '30.00',
        currency: 'USD',
        intentSummary: 'Questionable payment',
        confidence: 0.95,
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: '30.00' }],
      });

    const caseId = createRes.body.case.id;
    expect(createRes.body.case.status).toBe('ESCALATED');

    const rejectRes = await request(app)
      .post(`/api/cases/${caseId}/reject`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ approverName: 'Bob Reviewer', note: 'Fraudulent request identified' });

    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.case.status).toBe('VETOED');
    expect(rejectRes.body.case.rejectionReason).toBe('HUMAN_REJECTED');
    expect(rejectRes.body.case.reviewedBy).toBe('Bob Reviewer');

    // Ledger has CASE_REJECTED
    const entries = await prisma.auditLedgerEntry.findMany({
      where: { caseId },
      orderBy: { sequenceNum: 'asc' },
    });
    expect(entries).toHaveLength(3);
    expect(entries[2].actionType).toBe('CASE_REJECTED');
    expect(entries[2].status).toBe('VETOED');
  });

  it('approve-time re-evaluation: escalate a case, set counterparty BLOCKED via admin API, approve => VETOED with CASE_VETOED_ON_REVIEW', async () => {
    const agent = await seedAgent('agent-reeval', 'L1_ASSIST');

    // Register active counterparty
    const cpRes = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ email: 'partner@example.com', name: 'Partner Co', status: 'ACTIVE' });
    expect(cpRes.status).toBe(201);
    const counterpartyId = cpRes.body.counterparty.id;

    // Create case with L1 agent => ESCALATED
    const createRes = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', agent.rawKey)
      .set('Idempotency-Key', 'idemp-reeval-case')
      .send({
        recipientEmail: 'partner@example.com',
        amount: '50.00',
        currency: 'USD',
        intentSummary: 'Partner payment',
        confidence: 0.95,
        lineItems: [{ name: 'Partner services', quantity: 1, unitAmount: '50.00' }],
      });
    expect(createRes.body.case.status).toBe('ESCALATED');
    const caseId = createRes.body.case.id;

    // Before human approves, counterparty is marked BLOCKED via Admin API
    const patchCpRes = await request(app)
      .patch(`/api/counterparties/${counterpartyId}`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ status: 'BLOCKED' });
    expect(patchCpRes.status).toBe(200);
    expect(patchCpRes.body.counterparty.status).toBe('BLOCKED');

    // Human attempts to approve, but hard rules re-evaluate and fail!
    const approveRes = await request(app)
      .post(`/api/cases/${caseId}/approve`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ approverName: 'Auditor Charlie', note: 'Attempting to approve' });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.case.status).toBe('VETOED');
    expect(approveRes.body.case.rejectionReason).toContain('COUNTERPARTY_NOT_BLOCKED');

    // Check ledger entries for CASE_APPROVED followed by CASE_VETOED_ON_REVIEW
    const caseEntries = await prisma.auditLedgerEntry.findMany({
      where: { caseId },
      orderBy: { sequenceNum: 'asc' },
    });
    const actionTypes = caseEntries.map((e) => e.actionType);
    expect(actionTypes).toContain('CASE_APPROVED');
    expect(actionTypes).toContain('CASE_VETOED_ON_REVIEW');
  });

  it('counterparty create/update and agent update each append a ledger entry (with before/after)', async () => {
    // 1. Counterparty create
    const cpRes = await request(app)
      .post('/api/counterparties')
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ email: 'audit-cp@example.com', name: 'Audit CP', status: 'ACTIVE' });
    expect(cpRes.status).toBe(201);
    const cpId = cpRes.body.counterparty.id;

    const entry1 = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'COUNTERPARTY_CREATED' },
      orderBy: { sequenceNum: 'desc' },
    });
    expect(entry1).toBeDefined();
    expect((entry1!.payloadJson as Record<string, unknown>).email).toBe('audit-cp@example.com');

    // 2. Counterparty update
    const patchCpRes = await request(app)
      .patch(`/api/counterparties/${cpId}`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ hasActiveDispute: true });
    expect(patchCpRes.status).toBe(200);

    const entry2 = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'COUNTERPARTY_UPDATED' },
      orderBy: { sequenceNum: 'desc' },
    });
    expect(entry2).toBeDefined();
    const cpPayload = entry2!.payloadJson as Record<string, Record<string, unknown>>;
    expect(cpPayload.before.hasActiveDispute).toBe(false);
    expect(cpPayload.after.hasActiveDispute).toBe(true);

    // 3. Agent create & update
    const agent = await seedAgent('agent-policy-audit', 'L0_OBSERVE');
    const patchAgentRes = await request(app)
      .patch(`/api/agents/${agent.agentId}`)
      .set('Authorization', `Bearer ${adminKey}`)
      .send({ autonomyLevel: 'L2_BOUNDED', isActive: false });
    expect(patchAgentRes.status).toBe(200);

    const entry3 = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'AGENT_POLICY_UPDATED' },
      orderBy: { sequenceNum: 'desc' },
    });
    expect(entry3).toBeDefined();
    const agentPayload = entry3!.payloadJson as Record<string, Record<string, unknown>>;
    expect((agentPayload as Record<string, unknown>).agentId).toBe('agent-policy-audit');
    expect(agentPayload.before.autonomyLevel).toBe('L0_OBSERVE');
    expect(agentPayload.after.autonomyLevel).toBe('L2_BOUNDED');
    expect(agentPayload.before.isActive).toBe(true);
    expect(agentPayload.after.isActive).toBe(false);
    expect(JSON.stringify(agentPayload)).not.toContain('apiKeyHash'); // NEVER log key material
  });

  it('admin GET /api/cases cursor pagination and GET /api/policy', async () => {
    const policyRes = await request(app)
      .get('/api/policy')
      .set('Authorization', `Bearer ${adminKey}`);
    expect(policyRes.status).toBe(200);
    expect(policyRes.body.policyVersion).toBe('1.0.0');
    expect(policyRes.body.config.perInvoiceCap).toBe('100.00');

    // List cases pagination
    const listRes = await request(app)
      .get('/api/cases?limit=10')
      .set('Authorization', `Bearer ${adminKey}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.cases)).toBe(true);
  });
});
