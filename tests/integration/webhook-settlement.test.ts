import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import {
  processWebhookEventsOnce,
  reconcileLaggingCasesOnce,
} from '../../src/services/webhook.service.js';
import { verifyChain } from '../../src/services/ledger.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

  /**
   * Builds a real-shape webhook payload based on the live captured sandbox fixture.
   */
  function createRealWebhookPayload(
    eventId: string,
    invoiceId: string,
    paidAmount: string = '15.00',
    currency: string = 'USD',
    paymentId: string = '6H330877B17099713'
  ) {
    const fixturePath = path.resolve(__dirname, '../fixtures/paypal/invoicing-invoice-paid.real.json');
    const raw = fs.readFileSync(fixturePath, 'utf8');
    const fixture = JSON.parse(raw);

    fixture.id = eventId;
    fixture.resource.invoice.id = invoiceId;
    fixture.resource.invoice.amount.currency_code = currency;
    fixture.resource.invoice.amount.value = paidAmount;
    fixture.resource.invoice.payments.paid_amount.currency_code = currency;
    fixture.resource.invoice.payments.paid_amount.value = paidAmount;
    fixture.resource.invoice.payments.transactions[0].amount.currency_code = currency;
    fixture.resource.invoice.payments.transactions[0].amount.value = paidAmount;
    fixture.resource.invoice.payments.transactions[0].payment_id = paymentId;
    return fixture;
  }

  /**
   * Builds a legacy mock-shape webhook payload where resource.id is at the root of resource.
   * Kept for backwards compatibility testing with third-party webhooks/mock clients.
   */
  function createLegacyWebhookPayload(
    eventId: string,
    invoiceId: string,
    paidAmount: string = '15.00',
    currency: string = 'USD'
  ) {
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

  it('regression (a) & (b): real payload shape => route extracts resource_id, case SETTLED with real payment ID, ledger SETTLED', async () => {
    const caseRow = await createExecutedCase();
    const eventId = `WH-REAL-${Date.now()}`;
    const realPaymentId = '6H330877B17099713';
    const webhookPayload = createRealWebhookPayload(eventId, caseRow.draftInvoiceId!, '15.00', 'USD', realPaymentId);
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

    // 1. Post real webhook to /api/webhooks/paypal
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

    // REGRESSION (a): route extraction stores resource_id = the invoice id from resource.invoice.id
    const eventRow = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(eventRow.processingStatus).toBe('RECEIVED');
    expect(eventRow.resourceId).toBe(caseRow.draftInvoiceId);

    // Duplicate delivery returns 200 duplicate=true without extra DB row
    const res2 = await request(app)
      .post('/api/webhooks/paypal')
      .set(headers)
      .send(rawBodyString);
    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);

    // 2. REGRESSION (b): processWebhookEventsOnce on the real shape ends SETTLED with real payment ID
    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(settledCase.status).toBe('SETTLED');
    expect(settledCase.settlementTxnId).toBe(realPaymentId);
    expect(settledCase.settledAmount?.toFixed(2)).toBe('15.00');

    // Ledger records SETTLED with draftInvoiceId and settlementTxnId
    const settledEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SETTLED' },
    });
    expect(settledEntry).not.toBeNull();
    const payload = settledEntry?.payloadJson as Record<string, unknown>;
    expect(payload.settlementTxnId).toBe(realPaymentId);
    expect(payload.settledAmount).toBe('15.00');

    // Webhook event marked PROCESSED
    const updatedEvent = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(updatedEvent.processingStatus).toBe('PROCESSED');

    // Chain verification valid
    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('backwards compatibility: legacy flat payload shape is still supported and processed', async () => {
    // Reason for keeping: backwards compatibility with earlier API draft test mocks and legacy event adapters
    const caseRow = await createExecutedCase();
    const eventId = `WH-LEGACY-${Date.now()}`;
    const legacyPayload = createLegacyWebhookPayload(eventId, caseRow.draftInvoiceId!, '15.00', 'USD');

    await prisma.webhookEvent.create({
      data: {
        paypalEventId: eventId,
        eventType: 'INVOICING.INVOICE.PAID',
        resourceId: caseRow.draftInvoiceId,
        payload: legacyPayload,
        processingStatus: 'RECEIVED',
      },
    });

    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(settledCase.status).toBe('SETTLED');
    expect(settledCase.settlementTxnId).toBe(`PAY-TXN-${eventId}`);
  });

  it('regression (c): webhook arriving AFTER reconciliation already settled the case => event PROCESSED, no duplicate ledger entry, no state change', async () => {
    // Case already settled by reconciliation
    const caseRow = await createExecutedCase({
      status: 'SETTLED',
      settlementTxnId: '6H330877B17099713',
      settledAmount: '15.00',
      settledAt: new Date(),
    });

    // Record initial ledger count
    const ledgerCountBefore = await prisma.auditLedgerEntry.count({ where: { caseId: caseRow.id } });

    const eventId = `WH-AFTER-RECONCILE-${Date.now()}`;
    const webhookPayload = createRealWebhookPayload(eventId, caseRow.draftInvoiceId!, '15.00', 'USD', '6H330877B17099713');

    await prisma.webhookEvent.create({
      data: {
        paypalEventId: eventId,
        eventType: 'INVOICING.INVOICE.PAID',
        resourceId: caseRow.draftInvoiceId,
        payload: webhookPayload,
        processingStatus: 'RECEIVED',
      },
    });

    // Process webhook
    const result = await processWebhookEventsOnce();
    expect(result.processed).toBe(1);

    // Event is marked PROCESSED
    const event = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(event.processingStatus).toBe('PROCESSED');

    // Case remains SETTLED with same properties
    const caseAfter = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(caseAfter.status).toBe('SETTLED');
    expect(caseAfter.settlementTxnId).toBe('6H330877B17099713');

    // No duplicate ledger entry was appended
    const ledgerCountAfter = await prisma.auditLedgerEntry.count({ where: { caseId: caseRow.id } });
    expect(ledgerCountAfter).toBe(ledgerCountBefore);
  });

  it('regression (d): amount or currency mismatch on real shape yields SETTLEMENT_MISMATCH', async () => {
    const caseRow = await createExecutedCase();
    const eventId = `WH-MISMATCH-${Date.now()}`;
    // Case expects $15.00 USD, webhook sends $10.00 USD
    const webhookPayload = createRealWebhookPayload(eventId, caseRow.draftInvoiceId!, '10.00', 'USD');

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

    // Event marked FAILED
    const failedEvent = await prisma.webhookEvent.findUniqueOrThrow({ where: { paypalEventId: eventId } });
    expect(failedEvent.processingStatus).toBe('FAILED');
    expect(failedEvent.lastError).toBe('SETTLEMENT_MISMATCH');

    // Ledger has SETTLEMENT_MISMATCH entry
    const mismatchEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'SETTLEMENT_MISMATCH' },
    });
    expect(mismatchEntry).not.toBeNull();
  });

  it('invalid webhook signature => 400 and no row created in DB', async () => {
    const eventId = `WH-EVENT-INVALID-${Date.now()}`;
    const webhookPayload = createRealWebhookPayload(eventId, 'INV-NONE');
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

    const count = await prisma.webhookEvent.count({ where: { paypalEventId: eventId } });
    expect(count).toBe(0);
  });

  it('unknown invoice => IGNORED', async () => {
    const eventId = `WH-EVENT-UNKNOWN-${Date.now()}`;
    const webhookPayload = createRealWebhookPayload(eventId, 'INV2-NON-EXISTENT-ID');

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
    const caseRow = await createExecutedCase({ status: 'TOKEN_ISSUED' });
    const eventId = `WH-EVENT-RACE-${Date.now()}`;
    const webhookPayload = createRealWebhookPayload(eventId, caseRow.draftInvoiceId!);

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

    // Tick 2: now case is EXECUTED -> event settles case
    const tick2 = await processWebhookEventsOnce();
    expect(tick2.processed).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(settledCase.status).toBe('SETTLED');
  });

  it('reconciliation with real payment id: reads payment id from invoice GET response and stores in case and ledger', async () => {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    const caseExecuted = await createExecutedCase({
      status: 'EXECUTED',
      createdAt: threeMinutesAgo,
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock getInvoice with real payment transactions
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseExecuted.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseExecuted.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
        payments: {
          paid_amount: { currency_code: 'USD', value: '15.00' },
          transactions: [
            {
              payment_id: '6H330877B17099713',
              payment_date: '2026-10-24',
              amount: { currency_code: 'USD', value: '15.00' },
              method: 'PAYPAL',
              type: 'PAYPAL',
            },
          ],
        },
      });

    const reconciledCount = await reconcileLaggingCasesOnce();
    expect(reconciledCount).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseExecuted.id } });
    expect(settledCase.status).toBe('SETTLED');
    expect(settledCase.settlementTxnId).toBe('6H330877B17099713');

    const ledgerEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseExecuted.id, actionType: 'RECONCILED' },
    });
    expect(ledgerEntry).not.toBeNull();
    const payload = ledgerEntry?.payloadJson as Record<string, unknown>;
    expect(payload.settlementTxnId).toBe('6H330877B17099713');
    expect(payload.reason).toBeUndefined();
  });

  it('reconciliation when PayPal provides no payment id: stores NULL and records reason in ledger payload', async () => {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    const caseExecuted = await createExecutedCase({
      status: 'EXECUTED',
      createdAt: threeMinutesAgo,
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Mock getInvoice without payments object
    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseExecuted.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseExecuted.draftInvoiceId,
        status: 'PAID',
        amount: { currency_code: 'USD', value: '15.00' },
      });

    const reconciledCount = await reconcileLaggingCasesOnce();
    expect(reconciledCount).toBe(1);

    const settledCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseExecuted.id } });
    expect(settledCase.status).toBe('SETTLED');
    expect(settledCase.settlementTxnId).toBeNull();

    const ledgerEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseExecuted.id, actionType: 'RECONCILED' },
    });
    expect(ledgerEntry).not.toBeNull();
    const payload = ledgerEntry?.payloadJson as Record<string, unknown>;
    expect(payload.settlementTxnId).toBeNull();
    expect(payload.reason).toBe('PAYPAL_PROVIDED_NO_PAYMENT_ID');
  });

  it('reconciliation moves lagging case forward (TOKEN_ISSUED -> EXECUTED) and never backwards', async () => {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    const caseTokenIssued = await createExecutedCase({
      status: 'TOKEN_ISSUED',
      createdAt: threeMinutesAgo,
    });

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    mockPool
      .intercept({ path: `/v2/invoicing/invoices/${caseTokenIssued.draftInvoiceId}`, method: 'GET' })
      .reply(200, {
        id: caseTokenIssued.draftInvoiceId,
        status: 'SENT',
        amount: { currency_code: 'USD', value: '15.00' },
      });

    const reconciledCount = await reconcileLaggingCasesOnce();
    expect(reconciledCount).toBe(1);

    const c1 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseTokenIssued.id } });
    expect(c1.status).toBe('EXECUTED');

    const reconciledEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseTokenIssued.id, actionType: 'RECONCILED' },
    });
    expect(reconciledEntry).not.toBeNull();
  });
});
