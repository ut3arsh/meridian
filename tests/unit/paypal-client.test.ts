import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { PaypalClient } from '../../src/paypal/paypal-client.js';
import { PaypalApiError, mapPaypalError } from '../../src/paypal/paypal-errors.js';
import { redactSecrets } from '../../src/paypal/redact.js';
import { ExecutionGrant } from '../../src/tokens/token-types.js';

describe('PayPal Client Unit & Security Tests', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: any;
  const baseUrl = 'https://api-m.sandbox.paypal.com';

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher);
  });

  function createClient(options?: any) {
    return new PaypalClient({
      baseUrl,
      clientId: 'mock-client-id-123',
      clientSecret: 'mock-secret-456-do-not-leak',
      timeoutMs: 2000,
      webhookId: 'WH-TEST-123',
      ...options,
    });
  }

  it('redaction: redacts client secret and bearer tokens from strings, objects, and errors', () => {
    const rawSecret = 'mock-secret-456-do-not-leak';
    const dirtyString = `Failed connecting with secret ${rawSecret} and Bearer A1b2C3d4E5f6G7h8I9j0`;
    const cleanedString = redactSecrets(dirtyString, rawSecret) as string;

    expect(cleanedString).not.toContain(rawSecret);
    expect(cleanedString).toContain('[REDACTED_CLIENT_SECRET]');
    expect(cleanedString).toContain('[REDACTED_ACCESS_TOKEN]');

    const dirtyObj = {
      client_secret: rawSecret,
      access_token: 'secret-token-123',
      nested: {
        authorization: 'Bearer secret-bearer-token',
        otherField: `secret is ${rawSecret}`,
      },
    };
    const cleanedObj = redactSecrets(dirtyObj, rawSecret) as any;
    expect(cleanedObj.client_secret).toBe('[REDACTED]');
    expect(cleanedObj.access_token).toBe('[REDACTED]');
    expect(cleanedObj.nested.authorization).toBe('[REDACTED]');
    expect(cleanedObj.nested.otherField).not.toContain(rawSecret);
  });

  it('error mapping: maps India recipient foreign currency error to INR_FOREIGN_CURRENCY_BLOCKED', () => {
    const rawError = {
      name: 'UNPROCESSABLE_ENTITY',
      message: 'The requested action could not be completed',
      details: [
        {
          field: '/primary_recipients/0/billing_info/email_address',
          issue: 'FOREIGN_CURRENCY_NOT_ALLOWED_FOR_INR',
          description: 'Indian accounts cannot receive foreign currency in PayPal sandbox',
        },
      ],
    };

    const err = mapPaypalError(422, rawError);
    expect(err).toBeInstanceOf(PaypalApiError);
    expect(err.statusCode).toBe(422);
    expect(err.issue).toBe('INR_FOREIGN_CURRENCY_BLOCKED');
  });

  it('OAuth token caching: reuses access token across multiple calls and merges concurrent refreshes', async () => {
    const mockPool = mockAgent.get(baseUrl);
    let oauthFetchCount = 0;

    mockPool
      .intercept({
        path: '/v1/oauth2/token',
        method: 'POST',
      })
      .reply(200, () => {
        oauthFetchCount++;
        return {
          access_token: 'cached-mock-access-token-xyz',
          token_type: 'Bearer',
          expires_in: 3600,
        };
      })
      .times(1);

    const client = createClient();

    // Fire 3 concurrent getAccessToken calls
    const [token1, token2, token3] = await Promise.all([
      client.getAccessToken(),
      client.getAccessToken(),
      client.getAccessToken(),
    ]);

    expect(token1).toBe('cached-mock-access-token-xyz');
    expect(token2).toBe('cached-mock-access-token-xyz');
    expect(token3).toBe('cached-mock-access-token-xyz');
    expect(oauthFetchCount).toBe(1);

    // Subsequent immediate call uses cache without network hit
    const token4 = await client.getAccessToken();
    expect(token4).toBe('cached-mock-access-token-xyz');
    expect(oauthFetchCount).toBe(1);
  });

  it('NO RETRY ON /send: fails immediately on network error or 500 without retrying send', async () => {
    const mockPool = mockAgent.get(baseUrl);

    // Mock OAuth token
    mockPool
      .intercept({
        path: '/v1/oauth2/token',
        method: 'POST',
      })
      .reply(200, {
        access_token: 'mock-token',
        expires_in: 3600,
      });

    let sendAttempts = 0;
    mockPool
      .intercept({
        path: '/v2/invoicing/invoices/INV-TEST/send',
        method: 'POST',
      })
      .reply(500, () => {
        sendAttempts++;
        return {
          name: 'INTERNAL_SERVER_ERROR',
          message: 'An internal error occurred at PayPal',
        };
      })
      .times(1);

    const client = createClient();
    const fakeGrant = {
      caseId: 'case-test-123',
      draftInvoiceId: 'INV-TEST',
      tokenHash: 'hash-123',
    } as unknown as ExecutionGrant;

    await expect(client.sendInvoice('INV-TEST', fakeGrant)).rejects.toThrow(PaypalApiError);
    // Verified: exactly one attempt, NEVER retried
    expect(sendAttempts).toBe(1);
  });
});
