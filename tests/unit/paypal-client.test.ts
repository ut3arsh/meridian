import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { PaypalClient, PaypalClientOptions } from '../../src/paypal/paypal-client.js';
import { PaypalApiError, mapPaypalError } from '../../src/paypal/paypal-errors.js';
import { redactSecrets } from '../../src/paypal/redact.js';
import { ExecutionGrant } from '../../src/tokens/token-types.js';
import { ClearinghouseCase } from '@prisma/client';

describe('PayPal Client Comprehensive Unit & Security Tests', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const baseUrl = 'https://api-m.sandbox.paypal.com';
  const clientSecret = 'mock-secret-456-do-not-leak';

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
  });

  function createClient(options?: Partial<PaypalClientOptions>) {
    return new PaypalClient({
      baseUrl,
      clientId: 'mock-client-id-123',
      clientSecret,
      timeoutMs: 1500,
      webhookId: 'WH-TEST-123',
      ...options,
    });
  }

  function createMockCase(overrides?: Partial<ClearinghouseCase>): ClearinghouseCase {
    return {
      id: '550e8400-e29b-41d4-a716-446655440000',
      agentId: 'agent-test',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'buyer@example.com',
      requestedAmount: '120.00' as unknown as ClearinghouseCase['requestedAmount'],
      currency: 'USD',
      intentSummary: 'Test Consulting Invoice',
      confidence: '0.95' as unknown as ClearinghouseCase['confidence'],
      idempotencyKey: 'idemp-123',
      requestHash: 'a'.repeat(64),
      lineItems: [{ name: 'Service Item', quantity: 1, unitAmount: '120.00' }],
      status: 'CLEARED',
      policyDecision: null,
      policyVersion: '1.0.0',
      decidedAt: new Date(),
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      rejectionReason: null,
      draftInvoiceId: null,
      paypalInvoiceNumber: null,
      settlementTxnId: null,
      settledAmount: null,
      settledAt: null,
      failureReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  it('redaction: redacts client secret and bearer tokens from strings, objects, and errors', () => {
    const dirtyString = `Failed connecting with secret ${clientSecret} and Bearer A1b2C3d4E5f6G7h8I9j0`;
    const cleanedString = redactSecrets(dirtyString, clientSecret) as string;

    expect(cleanedString).not.toContain(clientSecret);
    expect(cleanedString).toContain('[REDACTED_CLIENT_SECRET]');
    expect(cleanedString).toContain('[REDACTED_ACCESS_TOKEN]');

    const dirtyObj = {
      client_secret: clientSecret,
      access_token: 'secret-token-123',
      nested: {
        authorization: 'Bearer secret-bearer-token',
        otherField: `secret is ${clientSecret}`,
      },
    };
    const cleanedObj = redactSecrets(dirtyObj, clientSecret) as Record<string, unknown>;
    expect(cleanedObj.client_secret).toBe('[REDACTED]');
    expect(cleanedObj.access_token).toBe('[REDACTED]');
    const nested = cleanedObj.nested as Record<string, unknown>;
    expect(nested.authorization).toBe('[REDACTED]');
    expect(nested.otherField).not.toContain(clientSecret);
  });

  it('error mapping: maps India recipient 406 MEDIA_TYPE_NOT_ACCEPTABLE to INR_FOREIGN_CURRENCY_BLOCKED', () => {
    // Exact response structure from spike/step3b-real-payment.ts
    const rawError = {
      name: 'MEDIA_TYPE_NOT_ACCEPTABLE',
      message: 'The server does not implement the media type that would be acceptable to the client.',
      debug_id: 'ca48eada17a0e',
      details: [
        {
          field: 'invoiceId',
          value: 'INV2-L7L3-ZKUY-GWNT-HBSN',
          location: 'path',
          issue: 'INR_FOREIGN_CURRENCY_BLOCKED',
          description: "We're unable to send invoices to customers within India. You can still send PayPal invoices to international customers outside of India.",
        },
      ],
    };

    const err = mapPaypalError(406, rawError);
    expect(err).toBeInstanceOf(PaypalApiError);
    expect(err.statusCode).toBe(406);
    expect(err.errorName).toBe('MEDIA_TYPE_NOT_ACCEPTABLE');
    expect(err.issue).toBe('INR_FOREIGN_CURRENCY_BLOCKED');
    expect(err.debugId).toBe('ca48eada17a0e');
    expect(err.message).toContain('Indian recipient cannot receive foreign currency');
  });

  it('OAuth token caching & single in-flight refresh under concurrent calls', async () => {
    const mockPool = mockAgent.get(baseUrl);
    let oauthCalls = 0;

    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, () => {
        oauthCalls++;
        return {
          access_token: 'mock-access-token-concurrent',
          token_type: 'Bearer',
          expires_in: 3600,
        };
      })
      .times(1);

    const client = createClient();

    // 4 concurrent calls must coalesce into exactly 1 network call
    const [t1, t2, t3, t4] = await Promise.all([
      client.getAccessToken(),
      client.getAccessToken(),
      client.getAccessToken(),
      client.getAccessToken(),
    ]);

    expect(t1).toBe('mock-access-token-concurrent');
    expect(t2).toBe('mock-access-token-concurrent');
    expect(t3).toBe('mock-access-token-concurrent');
    expect(t4).toBe('mock-access-token-concurrent');
    expect(oauthCalls).toBe(1);
  });

  it('OAuth token refresh after expiry (or within 60s margin)', async () => {
    const mockPool = mockAgent.get(baseUrl);
    let oauthCalls = 0;

    // First token expires in 65 seconds (within the 60s margin after ~5s)
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, () => {
        oauthCalls++;
        return {
          access_token: `token-attempt-${oauthCalls}`,
          token_type: 'Bearer',
          expires_in: 60, // expires immediately under the 60s margin
        };
      })
      .times(2);

    const client = createClient();
    const token1 = await client.getAccessToken();
    expect(token1).toBe('token-attempt-1');

    // Because expires_in was 60, Date.now() >= expiresAt - 60000 immediately, so next call refreshes
    const token2 = await client.getAccessToken();
    expect(token2).toBe('token-attempt-2');
    expect(oauthCalls).toBe(2);
  });

  it('request timeout aborts long-running request', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'valid-token', expires_in: 3600 })
      .persist();

    // Mock an invoice get that stalls longer than timeoutMs (50ms client timeout)
    const client = createClient({ timeoutMs: 50 });
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-TIMEOUT', method: 'GET' })
      .reply(200, { id: 'INV-TIMEOUT' })
      .delay(200);

    await expect(client.getInvoice('INV-TIMEOUT')).rejects.toThrow();
  });

  it('PayPal-Request-Id header is present on POSTs', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    let capturedDraftRequestId = '';
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, (opts) => {
        capturedDraftRequestId = (opts.headers as Record<string, string>)?.['paypal-request-id'] ||
          (opts.headers as Record<string, string>)?.['PayPal-Request-Id'] || '';
        return {
          id: 'INV2-CREATED-123',
        };
      });

    const client = createClient();
    const caseRow = createMockCase();
    await client.createDraftInvoice(caseRow);
    expect(capturedDraftRequestId).toBe(`draft-${caseRow.id}`);

    let capturedSendRequestId = '';
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV2-CREATED-123/send', method: 'POST' })
      .reply(200, (opts) => {
        capturedSendRequestId = (opts.headers as Record<string, string>)?.['paypal-request-id'] ||
          (opts.headers as Record<string, string>)?.['PayPal-Request-Id'] || '';
        return {
          links: [{ rel: 'payer-view', href: 'https://sandbox.paypal.com/invoice/p/#INV2-CREATED-123' }],
        };
      });

    const grant = {
      caseId: caseRow.id,
      draftInvoiceId: 'INV2-CREATED-123',
      tokenHash: 'hash-xyz',
    } as unknown as ExecutionGrant;

    await client.sendInvoice('INV2-CREATED-123', grant);
    expect(capturedSendRequestId).toBe(`send-${caseRow.id}`);
  });

  it('GET retries on transient network/500 failure, but POST /send never retries', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    let getAttempts = 0;
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-RETRY-GET', method: 'GET' })
      .reply(500, () => {
        getAttempts++;
        return { name: 'TEMPORARY_ERROR', message: 'Internal spike' };
      })
      .times(1);

    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-RETRY-GET', method: 'GET' })
      .reply(200, () => {
        getAttempts++;
        return {
          id: 'INV-RETRY-GET',
          status: 'DRAFT',
          amount: { currency_code: 'USD', value: '50.00' },
        };
      })
      .times(1);

    const client = createClient();
    const invoice = await client.getInvoice('INV-RETRY-GET');
    expect(invoice.id).toBe('INV-RETRY-GET');
    expect(getAttempts).toBe(2); // Retried once on failure

    // Now test POST /send: MUST NOT retry
    let sendAttempts = 0;
    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-NO-RETRY/send', method: 'POST' })
      .reply(500, () => {
        sendAttempts++;
        return { name: 'ERROR', message: 'Fail' };
      })
      .times(1);

    const grant = {
      caseId: 'case-test-send',
      draftInvoiceId: 'INV-NO-RETRY',
      tokenHash: 'hash-abc',
    } as unknown as ExecutionGrant;

    await expect(client.sendInvoice('INV-NO-RETRY', grant)).rejects.toThrow(PaypalApiError);
    expect(sendAttempts).toBe(1); // Exactly 1 attempt, zero retries
  });

  it('createDraftInvoice parses invoice id from real response shape in spike/step3-invoicing.ts', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    // Exact response returned by PayPal in spike Step 3:
    // HTTP 201 Created with { rel: "self", href: "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG", method: "GET" }
    mockPool
      .intercept({ path: '/v2/invoicing/invoices', method: 'POST' })
      .reply(201, {
        rel: 'self',
        href: 'https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG',
        method: 'GET',
      });

    const client = createClient();
    const caseRow = createMockCase();
    const result = await client.createDraftInvoice(caseRow);

    expect(result.id).toBe('INV2-5353-YTZD-2222-DTBG');
    expect(result.invoiceNumber).toBe('MER-550E8400E29B');
  });

  it('getInvoice mapping: correctly extracts fields from PayPal response', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    mockPool
      .intercept({ path: '/v2/invoicing/invoices/INV-MAP-TEST', method: 'GET' })
      .reply(200, {
        id: 'INV-MAP-TEST',
        status: 'SENT',
        detail: {
          invoice_number: 'MER-12345',
          currency_code: 'USD',
        },
        primary_recipients: [
          {
            billing_info: {
              email_address: 'client@example.com',
            },
          },
        ],
        amount: {
          currency_code: 'USD',
          value: '120.00',
        },
        items: [
          {
            name: 'Consulting',
            quantity: 1,
            unit_amount: { currency_code: 'USD', value: '120.00' },
          },
        ],
        links: [
          {
            rel: 'payer-view',
            href: 'https://www.sandbox.paypal.com/invoice/p/#INV-MAP-TEST',
          },
        ],
      });

    const client = createClient();
    const details = await client.getInvoice('INV-MAP-TEST');

    expect(details.id).toBe('INV-MAP-TEST');
    expect(details.status).toBe('SENT');
    expect(details.invoiceNumber).toBe('MER-12345');
    expect(details.recipientEmail).toBe('client@example.com');
    expect(details.currency).toBe('USD');
    expect(details.totalAmount).toBe('120.00');
    expect(details.items).toHaveLength(1);
    expect(details.items[0].name).toBe('Consulting');
    expect(details.payerViewUrl).toBe('https://www.sandbox.paypal.com/invoice/p/#INV-MAP-TEST');
  });

  async function readBody(body: unknown): Promise<string> {
    if (typeof body === 'string') return body;
    if (Buffer.isBuffer(body)) return body.toString('utf8');
    if (body && typeof body === 'object' && Symbol.asyncIterator in body) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
        if (typeof chunk === 'string') {
          chunks.push(Buffer.from(chunk, 'utf8'));
        } else {
          chunks.push(chunk);
        }
      }
      return Buffer.concat(chunks).toString('utf8');
    }
    return '';
  }

  it('sendInvoice request shape sends send_to_recipient: true', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    let capturedBody = '';
    mockPool
      .intercept({
        path: '/v2/invoicing/invoices/INV-SHAPE/send',
        method: 'POST',
      })
      .reply(200, async (opts) => {
        capturedBody = await readBody(opts.body);
        return {
          href: 'https://www.sandbox.paypal.com/invoice/p/#INV-SHAPE',
          rel: 'payer-view',
        };
      });

    const client = createClient();
    const grant = {
      caseId: 'case-shape',
      draftInvoiceId: 'INV-SHAPE',
      tokenHash: 'thash',
    } as unknown as ExecutionGrant;

    const res = await client.sendInvoice('INV-SHAPE', grant);
    expect(JSON.parse(capturedBody)).toEqual({ send_to_recipient: true });
    expect(res.status).toBe('SENT');
    expect(res.payerViewUrl).toBe('https://www.sandbox.paypal.com/invoice/p/#INV-SHAPE');
  });

  it('verifyWebhookSignature sends expected payload structure', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    const webhookEvent = { id: 'WH-EVT-1', event_type: 'INVOICING.INVOICE.PAID' };
    let capturedPayload: Record<string, unknown> = {};

    mockPool
      .intercept({
        path: '/v1/notifications/verify-webhook-signature',
        method: 'POST',
      })
      .reply(200, async (opts) => {
        const text = await readBody(opts.body);
        capturedPayload = JSON.parse(text) as Record<string, unknown>;
        return { verification_status: 'SUCCESS' };
      });

    const client = createClient();
    const headers = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/certs/CERT-1',
      'paypal-transmission-id': 'trans-123',
      'paypal-transmission-sig': 'sig-xyz',
      'paypal-transmission-time': '2026-10-23T00:00:00Z',
    };

    const valid = await client.verifyWebhookSignature(headers, JSON.stringify(webhookEvent));
    expect(valid).toBe(true);
    expect(capturedPayload.auth_algo).toBe('SHA256withRSA');
    expect(capturedPayload.cert_url).toBe('https://api.sandbox.paypal.com/v1/certs/CERT-1');
    expect(capturedPayload.transmission_id).toBe('trans-123');
    expect(capturedPayload.transmission_sig).toBe('sig-xyz');
    expect(capturedPayload.transmission_time).toBe('2026-10-23T00:00:00Z');
    expect(capturedPayload.webhook_id).toBe('WH-TEST-123');
    expect(capturedPayload.webhook_event).toEqual(webhookEvent);
  });

  it('verifyWebhookSignature handles case-insensitive header names and array-valued headers', async () => {
    const mockPool = mockAgent.get(baseUrl);
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(200, { access_token: 'mock-token', expires_in: 3600 })
      .persist();

    const webhookEvent = { id: 'WH-EVT-2', event_type: 'INVOICING.INVOICE.PAID' };
    let capturedPayload: Record<string, unknown> = {};

    mockPool
      .intercept({
        path: '/v1/notifications/verify-webhook-signature',
        method: 'POST',
      })
      .reply(200, async (opts) => {
        const text = await readBody(opts.body);
        capturedPayload = JSON.parse(text) as Record<string, unknown>;
        return { verification_status: 'SUCCESS' };
      });

    const client = createClient();
    // Mixed casing and array-valued headers as Node's http.IncomingHttpHeaders can produce
    const headers = {
      'PAYPAL-AUTH-ALGO': ['SHA256withRSA'],
      'PayPal-Cert-Url': 'https://api.sandbox.paypal.com/v1/certs/CERT-1',
      'PAYPAL-TRANSMISSION-ID': ['trans-456', 'duplicate-header'],
      'paypal-transmission-sig': 'sig-abc',
      'PayPal-Transmission-Time': ['2026-10-24T12:00:00Z'],
    };

    const valid = await client.verifyWebhookSignature(headers, JSON.stringify(webhookEvent));
    expect(valid).toBe(true);
    expect(capturedPayload.auth_algo).toBe('SHA256withRSA');
    expect(capturedPayload.cert_url).toBe('https://api.sandbox.paypal.com/v1/certs/CERT-1');
    expect(capturedPayload.transmission_id).toBe('trans-456');
    expect(capturedPayload.transmission_sig).toBe('sig-abc');
    expect(capturedPayload.transmission_time).toBe('2026-10-24T12:00:00Z');
  });

  it('no secret appears in any thrown error message', async () => {
    const mockPool = mockAgent.get(baseUrl);
    // Simulate PayPal returning an error body that mirrors request authorization containing the secret
    mockPool
      .intercept({ path: '/v1/oauth2/token', method: 'POST' })
      .reply(401, {
        error: 'invalid_client',
        error_description: `Authentication failed for client_secret: ${clientSecret} with Bearer secret-token-456`,
      });

    const client = createClient();
    try {
      await client.getAccessToken();
      expect.fail('Should have thrown');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(PaypalApiError);
      const apiErr = err as PaypalApiError;
      expect(apiErr.message).not.toContain(clientSecret);
      expect(apiErr.message).toContain('[REDACTED_CLIENT_SECRET]');
      expect(apiErr.message).toContain('[REDACTED_ACCESS_TOKEN]');
    }
  });
});
