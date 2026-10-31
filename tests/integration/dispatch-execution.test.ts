import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import crypto from 'node:crypto';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';
import { dispatchCase } from '../../src/services/dispatch.service.js';
import { verifyChain } from '../../src/services/ledger.service.js';
import { PaypalClient } from '../../src/paypal/paypal-client.js';

describe('Dispatch Execution Integration Tests', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const baseUrl = 'https://api-m.sandbox.paypal.com';

  function setDispatchEnabled(enabled: boolean) {
    (env as unknown as { PAYPAL_DISPATCH_ENABLED: boolean }).PAYPAL_DISPATCH_ENABLED = enabled;
  }

  beforeEach(async () => {
    await truncateTables();
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
    setDispatchEnabled(false);
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
  });

  async function seedAgentAndCounterparty() {
    const rawKey = `key-${Date.now()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    const agent = await prisma.agentPolicy.create({
      data: {
        agentId: 'agent-autonomous',
        displayName: 'Autonomous Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    const counterparty = await prisma.counterparty.create({
      data: {
        email: 'client-dispatch@example.com',
        name: 'Dispatch Client',
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });

    return { agent, counterparty };
  }

  async function createClearedCase(overrides: Partial<Parameters<typeof prisma.clearinghouseCase.create>[0]['data']> = {}) {
    await seedAgentAndCounterparty();
    const unique = `case-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    return prisma.clearinghouseCase.create({
      data: {
        agentId: 'agent-autonomous',
        recipientEmail: 'client-dispatch@example.com',
        requestedAmount: '50.00',
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'b'.repeat(64),
        lineItems: [{ name: 'Development', quantity: 1, unitAmount: '50.00' }],
        status: 'CLEARED',
        ...overrides,
      },
    });
  }

  it('happy path: L2 case => CLEARED => dispatch => draft created, read-back verified, token minted/consumed, send called => EXECUTED', async () => {
    setDispatchEnabled(true);

    const caseRow = await createClearedCase();
    const invoiceId = 'INV2-MOCK-HAPPY-123';
    const mockPool = mockAgent.get(baseUrl);

    // Mock OAuth
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock 1. Draft Creation
    let draftCreated = false;
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, (opts) => {
        draftCreated = true;
        return { id: invoiceId, status: 'DRAFT' };
      });

    // Mock 2. Read-Back Verification
    let readBackVerified = false;
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}`, method: 'GET' })
      .reply(200, () => {
        readBackVerified = true;
        return {
          id: invoiceId,
          status: 'DRAFT',
          amount: { currency_code: 'USD', value: '50.00' },
          primary_recipients: [{ billing_info: { email_address: 'client-dispatch@example.com' } }],
          items: [{ name: 'Development', quantity: '1', unit_amount: { currency_code: 'USD', value: '50.00' } }],
        };
      });

    // Mock 3. Send Invoice
    let sendCalled = false;
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}/send`, method: 'POST' })
      .reply(200, () => {
        sendCalled = true;
        return {
          links: [{ rel: 'payer-view', href: `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}` }],
        };
      });

    const result = await dispatchCase(caseRow.id);

    expect(result.dispatched).toBe(true);
    expect(result.status).toBe('EXECUTED');
    expect(draftCreated).toBe(true);
    expect(readBackVerified).toBe(true);
    expect(sendCalled).toBe(true);

    // Verify DB case state
    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('EXECUTED');
    expect(updatedCase.draftInvoiceId).toBe(invoiceId);

    // Verify ActionToken row is consumed
    const tokenRow = await prisma.actionToken.findFirst({ where: { caseId: caseRow.id } });
    expect(tokenRow).not.toBeNull();
    expect(tokenRow?.consumed).toBe(true);

    // Verify ledger entries in order: DRAFT_CREATED, TOKEN_ISSUED, TOKEN_CONSUMED, INVOICE_SENT
    const entries = await prisma.auditLedgerEntry.findMany({
      where: { caseId: caseRow.id },
      orderBy: { sequenceNum: 'asc' },
    });
    const actionTypes = entries.map((e) => e.actionType);
    expect(actionTypes).toEqual(['DRAFT_CREATED', 'TOKEN_ISSUED', 'TOKEN_CONSUMED', 'INVOICE_SENT']);

    // Verify ledger chain validity
    const chainVerification = await verifyChain();
    expect(chainVerification.valid).toBe(true);
  });

  it('draft read-back mismatch: mock returns different amount => FAILED DRAFT_MISMATCH, /send never called', async () => {
    setDispatchEnabled(true);

    const caseRow = await createClearedCase();
    const invoiceId = 'INV2-MOCK-MISMATCH-456';
    const mockPool = mockAgent.get(baseUrl);

    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: invoiceId, status: 'DRAFT' });

    // Read back returns mismatched amount ($99.00 != $50.00)
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}`, method: 'GET' })
      .reply(200, {
        id: invoiceId,
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '99.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-dispatch@example.com' } }],
      });

    let sendCalled = false;
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}/send`, method: 'POST' })
      .reply(200, () => {
        sendCalled = true;
        return {};
      });

    const result = await dispatchCase(caseRow.id);

    expect(result.dispatched).toBe(false);
    expect(result.status).toBe('FAILED');
    expect(result.error).toBe('DRAFT_MISMATCH');
    expect(sendCalled).toBe(false);

    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('FAILED');
    expect(updatedCase.failureReason).toBe('DRAFT_MISMATCH');

    // Ledger must record DRAFT_MISMATCH
    const mismatchEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'DRAFT_MISMATCH' },
    });
    expect(mismatchEntry).not.toBeNull();
  });

  it('send failure => FAILED; token stays consumed; no retry', async () => {
    setDispatchEnabled(true);

    const caseRow = await createClearedCase();
    const invoiceId = 'INV2-MOCK-SEND-FAIL-789';
    const mockPool = mockAgent.get(baseUrl);

    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: invoiceId, status: 'DRAFT' });

    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}`, method: 'GET' })
      .reply(200, {
        id: invoiceId,
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '50.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-dispatch@example.com' } }],
      });

    let sendAttempts = 0;
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}/send`, method: 'POST' })
      .reply(500, () => {
        sendAttempts++;
        return { name: 'SYSTEM_UNAVAILABLE', message: 'PayPal system is temporarily unavailable' };
      })
      .times(1);

    const result = await dispatchCase(caseRow.id);

    expect(result.dispatched).toBe(false);
    expect(result.status).toBe('FAILED');
    expect(sendAttempts).toBe(1);

    // Case is FAILED
    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('FAILED');

    // Token was burned BEFORE send and must remain consumed
    const tokenRow = await prisma.actionToken.findFirst({ where: { caseId: caseRow.id } });
    expect(tokenRow?.consumed).toBe(true);

    // Ledger records SEND_FAILED
    const sendFailedEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SEND_FAILED' },
    });
    expect(sendFailedEntry).not.toBeNull();
  });

  it('crash simulation: draft created, process dies before token step; re-dispatch resumes without creating second draft', async () => {
    setDispatchEnabled(true);

    const existingDraftId = 'INV2-EXISTING-DRAFT-111';
    const caseRow = await createClearedCase({
      draftInvoiceId: existingDraftId,
      paypalInvoiceNumber: 'MER-MOCK12345678',
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Assert that draft creation (POST /v2/invoicing/invoices) is NEVER called
    let createDraftCalled = false;
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, () => {
        createDraftCalled = true;
        return { id: 'INV2-NEW' };
      });

    // Read-back verification for existing draft
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${existingDraftId}`, method: 'GET' })
      .reply(200, {
        id: existingDraftId,
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '50.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-dispatch@example.com' } }],
      });

    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${existingDraftId}/send`, method: 'POST' })
      .reply(200, { links: [{ rel: 'payer-view', href: 'https://example.com' }] });

    const result = await dispatchCase(caseRow.id);

    expect(result.dispatched).toBe(true);
    expect(result.status).toBe('EXECUTED');
    expect(createDraftCalled).toBe(false); // Resumed without re-creating draft!
  });

  it('PAYPAL_DISPATCH_ENABLED=false => cases stay CLEARED and PayPal is never called', async () => {
    setDispatchEnabled(false);

    const caseRow = await createClearedCase();

    // No intercepts registered on mockPool; any network call would throw
    const result = await dispatchCase(caseRow.id);

    expect(result.dispatched).toBe(false);
    expect(result.status).toBe('CLEARED');

    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('CLEARED');
  });

  it('two concurrent dispatchCase calls for the same case => exactly one send', async () => {
    setDispatchEnabled(true);

    const caseRow = await createClearedCase();
    const invoiceId = 'INV2-RACE-CONCURRENT';
    const mockPool = mockAgent.get(baseUrl);

    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: invoiceId, status: 'DRAFT' })
      .times(1);

    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}`, method: 'GET' })
      .reply(200, {
        id: invoiceId,
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '50.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-dispatch@example.com' } }],
      })
      .persist();

    let sendCallCount = 0;
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${invoiceId}/send`, method: 'POST' })
      .reply(200, () => {
        sendCallCount++;
        return { links: [{ rel: 'payer-view', href: 'https://example.com' }] };
      })
      .times(1);

    // Call dispatchCase concurrently twice
    const [res1, res2] = await Promise.all([
      dispatchCase(caseRow.id),
      dispatchCase(caseRow.id),
    ]);

    expect(sendCallCount).toBe(1);
    const statuses = [res1.status, res2.status];
    expect(statuses).toContain('EXECUTED');
  });
});
