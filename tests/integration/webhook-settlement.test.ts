import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';
import {
  processWebhookEventsOnce,
  reconcileLaggingCasesOnce,
} from '../../src/services/webhook.service.js';
import { verifyChain } from '../../src/services/ledger.service.js';

describe('Webhook Ingestion, Settlement, and Reconciliation Integration Tests', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const baseUrl = 'https://api-m.sandbox.paypal.com';
  const app = createApp();

  beforeEach(async () => {
    await truncateTables();
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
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
        requestedAmount: '50.00',
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'c'.repeat(64),
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
        status: 'EXECUTED',
        draftInvoiceId: `INV2-EXECUTED-${unique}`,
        paypalInvoiceNumber: `MER-${unique.toUpperCase()}`,
        ...overrides,
      },
    });
  }

  function createWebhookPayload(eventId: string, invoiceId: string, paidAmount: string = '50.00', currency: string = 'USD') {
    return {
      id: eventId,
      event_type: 'INVOICING.INVOICE.PAID',
      create_time: new Date().toISOString(),
      resource_type: 'invoices',
      resource: {
        id: invoiceId,
        status: 'PAID',
        amount: {
          currency_code: currency,
          value: paidAmount,
        },
        payments: {
          paid_amount: {
            currency_code: currency,
            value: paidAmount,
          },
          transactions: [
            {
              payment_id: `PAY-TXN-${eventId}`,
              payment_date: new Date().toISOString(),
            },
          ],
        },
      },
    };
  }

  it('valid webhook signature => stored, duplicate delivery ignored, case => SETTLED', async () => {
    const caseRow = await createExecutedCase();
    const eventId = `WH-EVENT-VALID-${Date.now()}`;
    const webhookPayload = createWebhookPayload(eventId, caseRow.draftInvoiceId!);
    const rawBodyString = JSON.stringify(webhookPayload);

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock verify-webhook-signature -> SUCCESS
    mockPool
      .intercept({ path: '/v1/notifications/verify-webhook-signature', method: 'POST' })
      .reply(200, { verification_status: 'SUCCESS' })
      .persist();

    // 1. Post webhook to /api/webhooks/paypal
    const headers = {
      'content-type': 'application/json',
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-123',
      'paypal-transmission-id': 'transmission-123',
      'paypal-transmission-sig': 'signature-abc',
      'paypal-transmission-time': new Date().toISOString(),
    };

    const res1 = await request(app)
      .post('/api/webhooks/paypal')
      .set(headers)
      .send(rawBodyString);

    expect(res1.status).toBe(200);
    expect(res1.body.received).toBe(true);
    expect(res1.body.duplicate).toBe(false);

    // Verify row created in webhook_events
    const eventRow = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(eventRow.processingStatus).toBe('RECEIVED');

    // Duplicate delivery returns 200 without creating a duplicate row
    const res2 = await request(app)
      .post('/api/webhooks/paypal')
      .set(headers)
      .send(rawBodyString);

    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);

    const eventCount = await prisma.webhookEvent.count({ where: { paypalEventId: eventId } });
    expect(eventCount).toBe(1);

    // 2. Process webhook worker tick
    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    // Case is now SETTLED
    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(settledCase.status).toBe('SETTLED');
    expect(settledCase.settlementTxnId).toBe(`PAY-TXN-${eventId}`);
    expect(settledCase.settledAmount?.toFixed(2)).toBe('50.00');

    // Ledger records SETTLED
    const settledEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SETTLED' },
    });
    expect(settledEntry).not.toBeNull();

    // Webhook event marked PROCESSED
    const updatedEvent = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(updatedEvent.processingStatus).toBe('PROCESSED');

    // Chain verification valid
    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('invalid webhook signature => 400 and no row created in DB', async () => {
    const eventId = `WH-EVENT-INVALID-${Date.now()}`;
    const webhookPayload = createWebhookPayload(eventId, 'INV-NONE');
    const rawBodyString = JSON.stringify(webhookPayload);

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock verify-webhook-signature -> FAILURE
    mockPool
      .intercept({ path: '/v1/notifications/verify-webhook-signature', method: 'POST' })
      .reply(200, { verification_status: 'FAILURE' });

    const headers = {
      'content-type': 'application/json',
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-123',
      'paypal-transmission-id': 'transmission-invalid',
      'paypal-transmission-sig': 'bad-sig',
      'paypal-transmission-time': new Date().toISOString(),
    };

    const res = await request(app)
      .post('/api/webhooks/paypal')
      .set(headers)
      .send(rawBodyString);

    expect(res.status).toBe(400);

    // No row created
    const count = await prisma.webhookEvent.count({ where: { paypalEventId: eventId } });
    expect(count).toBe(0);
  });

  it('amount mismatch => case stays EXECUTED, event FAILED, ledger SETTLEMENT_MISMATCH', async () => {
    const caseRow = await createExecutedCase();
    const eventId = `WH-EVENT-MISMATCH-${Date.now()}`;
    // Case expected $50.00, but webhook reported $30.00
    const webhookPayload = createWebhookPayload(eventId, caseRow.draftInvoiceId!, '30.00', 'USD');

    // Direct insert to simulate received event
    await prisma.webhookEvent.create({
      data: {
        paypalEventId: eventId,
        eventType: 'INVOICING.INVOICE.PAID',
        resourceId: caseRow.draftInvoiceId,
        payload: webhookPayload,
        processingStatus: 'RECEIVED',
      },
    });

    const result = await processWebhookEventsOnce();
    expect(result.failures).toBe(1);

    // Case remains EXECUTED
    const unchangedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(unchangedCase.status).toBe('EXECUTED');

    // Event marked FAILED with SETTLEMENT_MISMATCH
    const failedEvent = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(failedEvent.processingStatus).toBe('FAILED');
    expect(failedEvent.lastError).toBe('SETTLEMENT_MISMATCH');

    // Ledger has SETTLEMENT_MISMATCH
    const mismatchEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SETTLEMENT_MISMATCH' },
    });
    expect(mismatchEntry).not.toBeNull();
  });

  it('unknown invoice => IGNORED', async () => {
    const eventId = `WH-EVENT-UNKNOWN-${Date.now()}`;
    const webhookPayload = createWebhookPayload(eventId, 'INV2-NON-EXISTENT-ID');

    await prisma.webhookEvent.create({
      data: {
        paypalEventId: eventId,
        eventType: 'INVOICING.INVOICE.PAID',
        resourceId: 'INV2-NON-EXISTENT-ID',
        payload: webhookPayload,
        processingStatus: 'RECEIVED',
      },
    });

    const result = await processWebhookEventsOnce();
    expect(result.ignored).toBe(1);

    const ignoredEvent = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(ignoredEvent.processingStatus).toBe('IGNORED');
  });

  it('PAID arriving before EXECUTED (race): retries and settles on later tick once EXECUTED', async () => {
    // Case is still in TOKEN_ISSUED (send has not committed yet)
    const caseRow = await createExecutedCase({ status: 'TOKEN_ISSUED' });
    const eventId = `WH-EVENT-RACE-${Date.now()}`;
    const webhookPayload = createWebhookPayload(eventId, caseRow.draftInvoiceId!);

    await prisma.webhookEvent.create({
      data: {
        paypalEventId: eventId,
        eventType: 'INVOICING.INVOICE.PAID',
        resourceId: caseRow.draftInvoiceId,
        payload: webhookPayload,
        processingStatus: 'RECEIVED',
      },
    });

    // Tick 1: case is TOKEN_ISSUED -> event stays RECEIVED and increments attempts
    const tick1 = await processWebhookEventsOnce();
    expect(tick1.processed).toBe(0);

    const eventAfterTick1 = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(eventAfterTick1.processingStatus).toBe('RECEIVED');
    expect(eventAfterTick1.attempts).toBe(1);

    // Dispatch finishes -> case is now EXECUTED
    await prisma.clearinghouseCase.update({
      where: { id: caseRow.id },
      data: { status: 'EXECUTED' },
    });

    // Tick 2: now case is EXECUTED -> event settles case!
    const tick2 = await processWebhookEventsOnce();
    expect(tick2.processed).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(settledCase.status).toBe('SETTLED');
  });

  it('reconciliation moves lagging case forward and never backwards', async () => {
    // 1. Lagging TOKEN_ISSUED case older than 2 minutes
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    const caseTokenIssued = await createExecutedCase({
      status: 'TOKEN_ISSUED',
      createdAt: threeMinutesAgo,
    });

    // 2. Lagging EXECUTED case older than 2 minutes
    const caseExecuted = await createExecutedCase({
      status: 'EXECUTED',
      createdAt: threeMinutesAgo,
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock getInvoice for case 1: PayPal status is SENT
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseTokenIssued.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseTokenIssued.draftInvoiceId,
        status: 'SENT',
        amount: { currency_code: 'USD', value: '50.00' },
      });

    // Mock getInvoice for case 2: PayPal status is PAID
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseExecuted.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseExecuted.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '50.00' },
      });

    const reconciledCount = await reconcileLaggingCasesOnce();
    expect(reconciledCount).toBe(2);

    // Case 1 moved forward to EXECUTED
    const c1 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseTokenIssued.id } });
    expect(c1.status).toBe('EXECUTED');

    // Case 2 moved forward to SETTLED
    const c2 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseExecuted.id } });
    expect(c2.status).toBe('SETTLED');

    // Both have RECONCILED ledger entries
    const reconciledEntries = await prisma.auditLedgerEntry.findMany({
      where: { actionType: 'RECONCILED' },
    });
    expect(reconciledEntries.length).toBe(2);
  });
});
