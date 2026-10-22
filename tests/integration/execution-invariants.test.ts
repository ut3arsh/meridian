import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import crypto from 'node:crypto';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';
import { dispatchCase } from '../../src/services/dispatch.service.js';
import { verifyChain } from '../../src/services/ledger.service.js';
import { verifyAndConsumeToken } from '../../src/tokens/token-service.js';
import { ActionTokenError } from '../../src/tokens/token-types.js';

describe('Execution Invariants & Token Replay Auditing', () => {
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
    setDispatchEnabled(true);
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
    setDispatchEnabled(false);
  });

  async function createClearedCase(amount: string = '50.00', idPrefix: string = 'inv') {
    const rawKey = `key-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.upsert({
      where: { agentId: 'agent-invariant' },
      update: {},
      create: {
        agentId: 'agent-invariant',
        displayName: 'Invariant Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    await prisma.counterparty.upsert({
      where: { email: 'client-inv@example.com' },
      update: {},
      create: {
        email: 'client-inv@example.com',
        name: 'Invariant Client',
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });

    const unique = `${idPrefix}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    return prisma.clearinghouseCase.create({
      data: {
        agentId: 'agent-invariant',
        recipientEmail: 'client-inv@example.com',
        requestedAmount: amount,
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'a'.repeat(64),
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: amount }],
        status: 'CLEARED',
      },
    });
  }

  it('replay: consuming the same token twice => second rejected, /send called once, ledger has TOKEN_REJECTED', async () => {
    const caseRow = await createClearedCase('75.00', 'replay');

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // 1. First run draft creation
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: 'INV2-REPLAY-TEST', href: 'https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV2-REPLAY-TEST' });

    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV2-REPLAY-TEST', method: 'GET' })
      .reply(200, {
        id: 'INV2-REPLAY-TEST',
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '75.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-inv@example.com' } }],
        items: [{ name: 'Service', quantity: '1', unit_amount: { currency_code: 'USD', value: '75.00' } }],
      });

    let sendCallCount = 0;
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV2-REPLAY-TEST/send', method: 'POST' })
      .reply(200, () => {
        sendCallCount++;
        return { links: [{ rel: 'payer-view', href: 'https://www.sandbox.paypal.com/invoice/p/#INV2-REPLAY-TEST' }] };
      });

    // Run full dispatch
    const result = await dispatchCase(caseRow.id);
    expect(result.status).toBe('EXECUTED');
    expect(sendCallCount).toBe(1);

    // Retrieve the consumed token string or hash from DB
    const tokenRecord = await prisma.actionToken.findFirstOrThrow({
      where: { caseId: caseRow.id },
    });
    expect(tokenRecord.consumed).toBe(true);

    // Attempt to verify and consume the token a second time using a forged or recorded token string
    // Even if an attacker had the token, verifyAndConsumeToken rejects with REPLAY
    // Let's create another token directly to test replay through verifyAndConsumeToken
    const caseRow2 = await createClearedCase('20.00', 'replay2');
    await prisma.clearinghouseCase.update({
      where: { id: caseRow2.id },
      data: { draftInvoiceId: 'INV2-REPLAY-2' },
    });

    const { mintActionToken } = await import('../../src/tokens/token-service.js');
    const updatedCaseRow2 = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow2.id } });
    const tokenString2 = await prisma.$transaction(async (tx) => {
      return mintActionToken(tx, updatedCaseRow2);
    });

    // First consumption succeeds
    const grant = await verifyAndConsumeToken(tokenString2);
    expect(grant).toBeDefined();

    // Second consumption MUST fail with ActionTokenError
    await expect(verifyAndConsumeToken(tokenString2)).rejects.toThrow(ActionTokenError);

    // Verify ledger contains TOKEN_REJECTED
    const rejectedEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow2.id, actionType: 'TOKEN_REJECTED' },
    });
    expect(rejectedEntry).not.toBeNull();
    const payload = (rejectedEntry!.payloadJson as Record<string, unknown>) || (JSON.parse(rejectedEntry!.payloadCanonical) as Record<string, unknown>);
    expect(payload.reason).toBe('TOKEN_REPLAYED');

    // Verify ledger chain validity
    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('invariant: every TOKEN_ISSUED entry has exactly one matching TOKEN_CONSUMED or a FAILED outcome; chain is valid', async () => {
    // We will simulate 3 cases:
    // Case 1: successful lifecycle CLEARED -> TOKEN_ISSUED -> TOKEN_CONSUMED -> EXECUTED -> SETTLED
    // Case 2: send failure CLEARED -> TOKEN_ISSUED -> TOKEN_CONSUMED -> FAILED
    // Case 3: draft mismatch CLEARED -> FAILED (never issues token)

    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Setup Case 1 (Success)
    const case1 = await createClearedCase('10.00', 'c1');
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: 'INV-C1', href: 'https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV-C1' });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-C1', method: 'GET' })
      .reply(200, {
        id: 'INV-C1',
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '10.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-inv@example.com' } }],
        items: [{ name: 'Service', quantity: '1', unit_amount: { currency_code: 'USD', value: '10.00' } }],
      });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-C1/send', method: 'POST' })
      .reply(200, { links: [{ rel: 'payer-view', href: 'https://paypal.com/inv/1' }] });

    // Setup Case 2 (Send Failure)
    const case2 = await createClearedCase('25.00', 'c2');
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: 'INV-C2', href: 'https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV-C2' });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-C2', method: 'GET' })
      .reply(200, {
        id: 'INV-C2',
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '25.00' },
        primary_recipients: [{ billing_info: { email_address: 'client-inv@example.com' } }],
        items: [{ name: 'Service', quantity: '1', unit_amount: { currency_code: 'USD', value: '25.00' } }],
      });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-C2/send', method: 'POST' })
      .reply(500, { name: 'INTERNAL_SERVER_ERROR', message: 'PayPal down' });

    // Setup Case 3 (Draft Mismatch)
    const case3 = await createClearedCase('40.00', 'c3');
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, { id: 'INV-C3', href: 'https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV-C3' });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-C3', method: 'GET' })
      .reply(200, {
        id: 'INV-C3',
        status: 'DRAFT',
        amount: { currency_code: 'USD', value: '999.00' }, // Mismatch
        primary_recipients: [{ billing_info: { email_address: 'client-inv@example.com' } }],
        items: [{ name: 'Service', quantity: '1', unit_amount: { currency_code: 'USD', value: '999.00' } }],
      });

    // Execute dispatches
    await dispatchCase(case1.id);
    await dispatchCase(case2.id);
    await dispatchCase(case3.id);

    // Verify Invariant across the entire ledger:
    // Every TOKEN_ISSUED entry MUST have:
    // 1) Exactly one matching TOKEN_CONSUMED entry, OR
    // 2) The case status is FAILED.
    const issuedEntries = await prisma.auditLedgerEntry.findMany({
      where: { actionType: 'TOKEN_ISSUED' },
    });
    expect(issuedEntries.length).toBe(2); // case 1 and case 2 issued tokens

    for (const issued of issuedEntries) {
      const consumedEntries = await prisma.auditLedgerEntry.findMany({
        where: { caseId: issued.caseId, actionType: 'TOKEN_CONSUMED' },
      });
      const caseRow = await prisma.clearinghouseCase.findUniqueOrThrow({
        where: { id: issued.caseId! },
      });

      // Burn-before-send: each issued token had a matching TOKEN_CONSUMED
      expect(consumedEntries.length).toBe(1);
      // Outcome must be either EXECUTED/SETTLED or FAILED
      expect(['EXECUTED', 'SETTLED', 'FAILED']).toContain(caseRow.status);
    }

    // Verify cryptographic ledger hash integrity
    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });
});
