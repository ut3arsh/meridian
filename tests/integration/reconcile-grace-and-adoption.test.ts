import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import crypto from 'node:crypto';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import {
  processWebhookEventsOnce,
  reconcileLaggingCasesOnce,
  recordWebhookEvent,
} from '../../src/services/webhook.service.js';
import { dispatchCase } from '../../src/services/dispatch.service.js';
import { PaypalClient } from '../../src/paypal/paypal-client.js';

import { env } from '../../src/config/env.js';

describe('Task 3.3: Reconcile Grace Window and Duplicate Draft Adoption', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const baseUrl = 'https://api-m.sandbox.paypal.com';

  function setDispatchEnabled(enabled: boolean) {
    (env as unknown as { PAYPAL_DISPATCH_ENABLED: boolean }).PAYPAL_DISPATCH_ENABLED = enabled;
  }

  beforeEach(async () => {
    await truncateTables();
    setDispatchEnabled(true);
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
    setDispatchEnabled(false);
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
  });

  async function createExecutedCase(overrides: Partial<Parameters<typeof prisma.clearinghouseCase.create>[0]['data']> = {}) {
    const rawKey = `key-${Date.now()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.upsert({
      where: { agentId: 'agent-autonomous' },
      update: {},
      create: {
        agentId: 'agent-autonomous',
        displayName: 'Autonomous Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    await prisma.counterparty.upsert({
      where: { email: 'client-settlement@example.com' },
      update: {},
      create: {
        email: 'client-settlement@example.com',
        name: 'Settlement Client',
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });

    const unique = `case-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    return prisma.clearinghouseCase.create({
      data: {
        agentId: 'agent-autonomous',
        recipientEmail: 'client-settlement@example.com',
        requestedAmount: '15.00',
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'c'.repeat(64),
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '15.00' }],
        status: 'EXECUTED',
        draftInvoiceId: `INV2-EXECUTED-${unique}`,
        paypalInvoiceNumber: `MER-${unique.toUpperCase()}`,
        ...overrides,
      },
    });
  }

  async function createClearedCase(overrides: Partial<Parameters<typeof prisma.clearinghouseCase.create>[0]['data']> = {}) {
    const rawKey = `key-${Date.now()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.upsert({
      where: { agentId: 'agent-autonomous' },
      update: {},
      create: {
        agentId: 'agent-autonomous',
        displayName: 'Autonomous Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    await prisma.counterparty.upsert({
      where: { email: 'client-settlement@example.com' },
      update: {},
      create: {
        email: 'client-settlement@example.com',
        name: 'Settlement Client',
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });

    const unique = `case-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    return prisma.clearinghouseCase.create({
      data: {
        agentId: 'agent-autonomous',
        recipientEmail: 'client-settlement@example.com',
        requestedAmount: '15.00',
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'c'.repeat(64),
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '15.00' }],
        status: 'CLEARED',
        ...overrides,
      },
    });
  }

  // =========================================================================
  // SECTION A: RECONCILE GRACE WINDOW TESTS
  // =========================================================================

  it('reconciliation does not settle inside the grace window', async () => {
    const caseRow = await createExecutedCase({
      createdAt: new Date(Date.now() - 5 * 60 * 1000), // created 5 min ago
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // PayPal payment happened only 30 seconds ago (< 120s grace window)
    const recentPaymentTime = new Date(Date.now() - 30 * 1000).toISOString();
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseRow.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseRow.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [
            {
              payment_id: 'PAY-RECENT-123',
              payment_date_time: recentPaymentTime,
              amount: { currency_code: 'USD', value: '15.00' },
            },
          ],
        },
      });

    const client = new PaypalClient();
    const count = await reconcileLaggingCasesOnce(client);
    expect(count).toBe(0);

    const c = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(c.status).toBe('EXECUTED');
  });

  it('a webhook inside the grace window wins and writes source: "WEBHOOK" and action SETTLED', async () => {
    const caseRow = await createExecutedCase();
    const eventId = `WH-WIN-${Date.now()}`;
    const paymentId = 'PAY-WEBHOOK-WIN';
    const paymentDate = new Date(Date.now() - 20 * 1000).toISOString();

    const webhookPayload = {
      id: eventId,
      event_type: 'INVOICING.INVOICE.PAID',
      resource: {
        id: caseRow.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [
            {
              payment_id: paymentId,
              payment_date: paymentDate,
            },
          ],
        },
      },
    };

    await recordWebhookEvent(eventId, 'INVOICING.INVOICE.PAID', caseRow.draftInvoiceId, webhookPayload);

    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    const c = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(c.status).toBe('SETTLED');
    expect(c.settlementTxnId).toBe(paymentId);
    expect(c.settledAmount?.toFixed(2)).toBe('15.00');

    const ledger = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SETTLED' },
    });
    expect(ledger).not.toBeNull();
    const payload = ledger?.payloadJson as Record<string, unknown>;
    expect(payload.source).toBe('WEBHOOK');
    expect(payload.webhookEventId).toBe(eventId);
    expect(payload.settlementTxnId).toBe(paymentId);
  });

  it('after the window reconciliation settles the case and writes source: "RECONCILIATION"', async () => {
    const caseRow = await createExecutedCase({
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // PayPal payment happened 200 seconds ago (> 120s grace window)
    const oldPaymentTime = new Date(Date.now() - 200 * 1000).toISOString();
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseRow.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseRow.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [
            {
              payment_id: 'PAY-RECON-WIN',
              payment_date_time: oldPaymentTime,
              amount: { currency_code: 'USD', value: '15.00' },
            },
          ],
        },
      });

    const client = new PaypalClient();
    const count = await reconcileLaggingCasesOnce(client);
    expect(count).toBe(1);

    const c = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(c.status).toBe('SETTLED');
    expect(c.settlementTxnId).toBe('PAY-RECON-WIN');
    expect(c.settledAmount?.toFixed(2)).toBe('15.00');

    const ledger = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'RECONCILED' },
    });
    expect(ledger).not.toBeNull();
    const payload = ledger?.payloadJson as Record<string, unknown>;
    expect(payload.source).toBe('RECONCILIATION');
    expect(payload.settlementTxnId).toBe('PAY-RECON-WIN');
  });

  it('both paths end in identical case state', async () => {
    const paymentTime = new Date('2026-10-25T12:00:00Z');
    const paymentId = 'PAY-COMMON-TXN';

    // Case 1: settled via webhook
    const case1 = await createExecutedCase();
    const eventId = `WH-ID-${Date.now()}`;
    await recordWebhookEvent(eventId, 'INVOICING.INVOICE.PAID', case1.draftInvoiceId, {
      id: eventId,
      event_type: 'INVOICING.INVOICE.PAID',
      resource: {
        id: case1.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [{ payment_id: paymentId, payment_date: paymentTime.toISOString() }],
        },
      },
    });
    await processWebhookEventsOnce();
    const finalCase1 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: case1.id } });

    // Case 2: settled via reconciliation (older than grace window)
    const case2 = await createExecutedCase({
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    });
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${case2.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: case2.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [{ payment_id: paymentId, payment_date_time: paymentTime.toISOString() }],
        },
      });

    const client = new PaypalClient();
    await reconcileLaggingCasesOnce(client);
    const finalCase2 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: case2.id } });

    // Assert identical case state fields
    expect(finalCase1.status).toBe(finalCase2.status);
    expect(finalCase1.settlementTxnId).toBe(finalCase2.settlementTxnId);
    expect(finalCase1.settledAmount?.toFixed(2)).toBe(finalCase2.settledAmount?.toFixed(2));
    expect(finalCase1.settledAt?.toISOString()).toBe(finalCase2.settledAt?.toISOString());
  });

  it('a late webhook after reconciliation is a no-op', async () => {
    // Settle first via reconciliation
    const caseRow = await createExecutedCase({
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    });
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseRow.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseRow.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [{ payment_id: 'PAY-FIRST', payment_date_time: new Date(Date.now() - 300 * 1000).toISOString() }],
        },
      });

    const client = new PaypalClient();
    await reconcileLaggingCasesOnce(client);

    const initialLedgerCount = await prisma.auditLedgerEntry.count({ where: { caseId: caseRow.id } });

    // Late webhook arrives
    const eventId = `WH-LATE-${Date.now()}`;
    await recordWebhookEvent(eventId, 'INVOICING.INVOICE.PAID', caseRow.draftInvoiceId, {
      id: eventId,
      event_type: 'INVOICING.INVOICE.PAID',
      resource: {
        id: caseRow.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
      },
    });

    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    const event = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(event.processingStatus).toBe('PROCESSED');

    const finalCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(finalCase.status).toBe('SETTLED');
    expect(finalCase.settlementTxnId).toBe('PAY-FIRST');

    // No extra ledger entries created
    const finalLedgerCount = await prisma.auditLedgerEntry.count({ where: { caseId: caseRow.id } });
    expect(finalLedgerCount).toBe(initialLedgerCount);
  });

  // =========================================================================
  // SECTION B: DUPLICATE DRAFT ADOPTION TESTS
  // =========================================================================

  it('adopt: 422 DUPLICATE_INVOICE_NUMBER adopts existing DRAFT when read-back confirms match', async () => {
    const caseRow = await createClearedCase();
    const shortHex = caseRow.id.replace(/-/g, '').substring(0, 12).toUpperCase();
    const expectedInvoiceNumber = `MER-${shortHex}`;
    const adoptedDraftId = 'INV2-ADOPTED-DRAFT';

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // 1. POST draft returns 422 DUPLICATE_INVOICE_NUMBER
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(422, {
        name: 'UNPROCESSABLE_ENTITY',
        message: 'Invoice number is duplicate.',
        details: [{ issue: 'DUPLICATE_INVOICE_NUMBER' }],
      });

    // 2. Search invoices finds the draft
    mockPool
      .intercept({ path: '/v2/invoicing/search-invoices', method: 'POST' })
      .reply(200, {
        items: [
          {
            id: adoptedDraftId,
            status: 'DRAFT',
            detail: { invoice_number: expectedInvoiceNumber },
          },
        ],
      });

    // 3. getInvoice confirms status DRAFT and matching details
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${adoptedDraftId}`, method: 'GET' })
      .reply(200, {
        id: adoptedDraftId,
        status: 'DRAFT',
        detail: { invoice_number: expectedInvoiceNumber, currency_code: 'USD' },
        primary_recipients: [{ billing_info: { email_address: caseRow.recipientEmail } }],
        amount: { currency_code: 'USD', value: '15.00' },
        items: [{ name: 'Service', quantity: 1, unit_amount: { currency_code: 'USD', value: '15.00' } }],
      })
      .persist();

    // 4. Send invoice succeeds
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${adoptedDraftId}/send`, method: 'POST' })
      .reply(200, {
        status: 'SENT',
        links: [{ rel: 'payer-view', href: `https://paypal.com/invoice/${adoptedDraftId}` }],
      });

    const client = new PaypalClient();
    const result = await dispatchCase(caseRow.id, client);

    expect(result.dispatched).toBe(true);
    expect(result.status).toBe('EXECUTED');
    expect(result.draftInvoiceId).toBe(adoptedDraftId);

    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('EXECUTED');
    expect(updatedCase.draftInvoiceId).toBe(adoptedDraftId);

    const adoptedEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'DRAFT_ADOPTED' },
    });
    expect(adoptedEntry).not.toBeNull();
  });

  it('mismatch: 422 DUPLICATE_INVOICE_NUMBER fails with DUPLICATE_NUMBER_MISMATCH when details differ', async () => {
    const caseRow = await createClearedCase();
    const shortHex = caseRow.id.replace(/-/g, '').substring(0, 12).toUpperCase();
    const expectedInvoiceNumber = `MER-${shortHex}`;
    const mismatchedDraftId = 'INV2-MISMATCH-DRAFT';

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // 1. POST draft returns 422 DUPLICATE_INVOICE_NUMBER
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(422, {
        name: 'UNPROCESSABLE_ENTITY',
        message: 'Invoice number is duplicate.',
        details: [{ issue: 'DUPLICATE_INVOICE_NUMBER' }],
      });

    // 2. Search invoices finds the draft
    mockPool
      .intercept({ path: '/v2/invoicing/search-invoices', method: 'POST' })
      .reply(200, {
        items: [
          {
            id: mismatchedDraftId,
            status: 'DRAFT',
            detail: { invoice_number: expectedInvoiceNumber },
          },
        ],
      });

    // 3. getInvoice returns mismatched amount ($999.00 vs $15.00)
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${mismatchedDraftId}`, method: 'GET' })
      .reply(200, {
        id: mismatchedDraftId,
        status: 'DRAFT',
        detail: { invoice_number: expectedInvoiceNumber, currency_code: 'USD' },
        primary_recipients: [{ billing_info: { email_address: caseRow.recipientEmail } }],
        amount: { currency_code: 'USD', value: '999.00' },
        items: [{ name: 'Different Service', quantity: 1, unit_amount: { currency_code: 'USD', value: '999.00' } }],
      });

    const client = new PaypalClient();
    const result = await dispatchCase(caseRow.id, client);

    expect(result.dispatched).toBe(false);
    expect(result.status).toBe('FAILED');
    expect(result.error).toBe('DUPLICATE_NUMBER_MISMATCH');

    const failedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(failedCase.status).toBe('FAILED');
    expect(failedCase.failureReason).toBe('DUPLICATE_NUMBER_MISMATCH');

    const ledger = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'DUPLICATE_NUMBER_MISMATCH' },
    });
    expect(ledger).not.toBeNull();
  });

  it('search-miss: 422 DUPLICATE_INVOICE_NUMBER fails with DUPLICATE_NUMBER_MISMATCH when search returns empty', async () => {
    const caseRow = await createClearedCase();

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // 1. POST draft returns 422 DUPLICATE_INVOICE_NUMBER
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(422, {
        name: 'UNPROCESSABLE_ENTITY',
        message: 'Invoice number is duplicate.',
        details: [{ issue: 'DUPLICATE_INVOICE_NUMBER' }],
      });

    // 2. Search invoices returns NO items
    mockPool
      .intercept({ path: '/v2/invoicing/search-invoices', method: 'POST' })
      .reply(200, { items: [] });

    const client = new PaypalClient();
    const result = await dispatchCase(caseRow.id, client);

    expect(result.dispatched).toBe(false);
    expect(result.status).toBe('FAILED');
    expect(result.error).toBe('DUPLICATE_NUMBER_MISMATCH');

    const failedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(failedCase.status).toBe('FAILED');
    expect(failedCase.failureReason).toBe('DUPLICATE_NUMBER_MISMATCH');

    const ledger = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'DUPLICATE_NUMBER_MISMATCH' },
    });
    expect(ledger).not.toBeNull();
  });
});
