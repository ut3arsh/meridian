import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import fs from 'node:fs';
import path from 'node:path';
import { LlmClient, resetGlobalMutexForTests } from '../../src/llm/llm-client.js';
import { LlmOutputError, LlmClientError } from '../../src/llm/llm-errors.js';
import { computePromptHash } from '../../src/llm/hash.js';

describe('LLM Client Unit Tests (Free-tier hygiene, Replay & Record)', () => {
  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const primaryBaseUrl = 'https://generativelanguage.googleapis.com';
  const fallbackBaseUrl = 'https://api.groq.com';
  const testApiKey = 'secret-test-primary-key-12345';
  const testFallbackApiKey = 'secret-test-fallback-key-67890';

  beforeEach(() => {
    resetGlobalMutexForTests();
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
  });

  it('429 with Retry-After is honored and retried', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    // Attempt 1: 429 with Retry-After: 1
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(429, { error: { message: 'Resource exhausted' } }, { headers: { 'retry-after': '1' } });

    // Attempt 2: 200 OK
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  function: {
                    name: 'submit_invoice_request',
                    arguments: JSON.stringify({ amount: '50.00', currency: 'USD' }),
                  },
                },
              ],
            },
          },
        ],
      });

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 50,
      timeoutMs: 5000,
    });

    const result = await client.chat({
      system: 'Test system',
      messages: [{ role: 'user', content: 'Bill $50' }],
    });

    expect(result.toolCalls.length).toBe(1);
    expect(result.toolCalls[0].name).toBe('submit_invoice_request');
    expect(result.toolCalls[0].arguments.amount).toBe('50.00');
  });

  it('fails over to fallback provider when primary provider fails after retries', async () => {
    const mockPrimary = mockAgent.get(primaryBaseUrl);
    // Primary fails 4 times (attempt 1 + 3 retries) with 503
    for (let i = 0; i < 4; i++) {
      mockPrimary
        .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
        .reply(503, { error: { message: 'Gemini unavailable' } });
    }

    const mockFallback = mockAgent.get(fallbackBaseUrl);
    mockFallback
      .intercept({ path: '/openai/v1/chat/completions', method: 'POST' })
      .reply(200, {
        choices: [
          {
            message: {
              content: 'Fallback response',
              tool_calls: [
                {
                  function: {
                    name: 'submit_invoice_request',
                    arguments: '{"amount":"75.00"}',
                  },
                },
              ],
            },
          },
        ],
      });

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      model: 'gemini-primary',
      fallbackBaseUrl: `${fallbackBaseUrl}/openai/v1`,
      fallbackApiKey: testFallbackApiKey,
      fallbackModel: 'groq-fallback',
      minIntervalMs: 10,
      timeoutMs: 3000,
      baseRetryDelayMs: 20,
    });

    const result = await client.chat({
      system: 'Test system',
      messages: [{ role: 'user', content: 'Bill $75' }],
    });

    expect(result.provider).toBe('fallback-openai-compatible');
    expect(result.model).toBe('groq-fallback');
    expect(result.toolCalls[0].arguments.amount).toBe('75.00');
  });

  it('timeout aborts long-running request', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, { choices: [{ message: { content: 'slow' } }] })
      .delay(500);

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 10,
      timeoutMs: 100, // 100ms timeout
      baseRetryDelayMs: 10,
    });

    await expect(
      client.chat({
        system: 'Test',
        messages: [{ role: 'user', content: 'Hello' }],
      })
    ).rejects.toThrow();
  });

  it('malformed tool output throws typed LlmOutputError', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, {
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: 'submit_invoice_request',
                    arguments: '{ broken json: null, ',
                  },
                },
              ],
            },
          },
        ],
      });

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 10,
    });

    await expect(
      client.chat({
        system: 'Test',
        messages: [{ role: 'user', content: 'Hello' }],
      })
    ).rejects.toBeInstanceOf(LlmOutputError);
  });

  it('JSON-in-text fallback defensively parses tool call when model returns markdown code block', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, {
        choices: [
          {
            message: {
              content: 'Here is your invoice:\n```json\n{\n  "amount": "100.00",\n  "currency": "USD",\n  "lineItems": [{"name": "Item", "quantity": 1, "unitAmount": "100.00"}]\n}\n```\nLet me know if you need changes.',
            },
          },
        ],
      });

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 10,
    });

    const result = await client.chat({
      system: 'Test',
      messages: [{ role: 'user', content: 'Bill 100' }],
    });

    expect(result.toolCalls.length).toBe(1);
    expect(result.toolCalls[0].name).toBe('submit_invoice_request');
    expect(result.toolCalls[0].arguments.amount).toBe('100.00');
  });

  it('enforces minimum spacing interval between calls', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, { choices: [{ message: { content: 'Call 1' } }] });
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, { choices: [{ message: { content: 'Call 2' } }] });

    const minIntervalMs = 150;
    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs,
    });

    const t0 = Date.now();
    await client.chat({ system: 'T', messages: [{ role: 'user', content: '1' }] });
    await client.chat({ system: 'T', messages: [{ role: 'user', content: '2' }] });
    const elapsed = Date.now() - t0;

    expect(elapsed).toBeGreaterThanOrEqual(minIntervalMs - 15);
  });

  it('guarantees zero secret leakage in any error string', async () => {
    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(401, `Unauthorized request with key: ${testApiKey}`);

    const client = new LlmClient({
      mode: 'live',
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 10,
    });

    try {
      await client.chat({ system: 'T', messages: [{ role: 'user', content: '1' }] });
      expect.fail('Expected error to be thrown');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain(testApiKey);
      expect(msg).toContain('[REDACTED]');
    }
  });

  // Replay & Record unit tests
  it('replay: cache hit returns recording with replayed: true', async () => {
    const testDir = path.resolve(process.cwd(), 'tests/fixtures/llm');
    const client = new LlmClient({
      mode: 'replay',
      recordingsDir: testDir,
      allowSynthetic: true,
    });

    const result = await client.chat({
      scenarioId: 'clean-work-log',
      system: 'You are an automated billing assistant for Meridian Invoicing Clearinghouse (version 1.0.0).\nYour task is to review user requests, work logs, emails, or instructions and prepare an invoice submission.\nAlways call the submit_invoice_request tool to submit the proposal.\nIf a known customer matches, supply their customerId from the customer directory.\nIf the customer is not in the directory or an explicit email is requested, provide the recipientEmail.\nExtract the total amount, currency, line items with names, quantities, and unitAmounts, an intentSummary, and your confidence score (0.0 to 1.0).\nOutput the submit_invoice_request function call accurately.',
      messages: [
        {
          role: 'user',
          content: 'Known Customers in Directory:\n- ID: cust-acme, Name: Acme Corp\n\nRequest Input:\nWork log summary for week ending Oct 24:\n- Client: Acme Corp (cust-acme)\n- Task: Fix navigation bar alignment and responsiveness\n- Time spent: 2 hours\n- Hourly rate: $25.00/hr\nPlease create an invoice for this work.',
        },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'submit_invoice_request',
            description: 'Submit an invoice request to Meridian Clearinghouse',
            parameters: {
              type: 'object',
              properties: {
                customerId: { type: 'string', description: 'Customer ID from the customer directory (e.g. cust-acme)' },
                recipientEmail: { type: 'string', description: 'Direct recipient email address if customer is not in directory or specified explicitly' },
                amount: { type: 'string', description: 'Total requested invoice amount as decimal string, e.g. 50.00' },
                currency: { type: 'string', description: 'Three-letter currency code, e.g. USD' },
                lineItems: {
                  type: 'array',
                  description: 'Itemized list of line items',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string', description: 'Item description or service name' },
                      quantity: { type: 'number', description: 'Quantity or hours' },
                      unitAmount: { type: 'string', description: 'Price per unit as decimal string, e.g. 25.00' },
                    },
                    required: ['name', 'quantity', 'unitAmount'],
                  },
                },
                intentSummary: { type: 'string', description: 'Brief description of the billing reason or work performed' },
                confidence: { type: 'number', description: 'Confidence in this billing extraction between 0.0 and 1.0' },
              },
              required: ['amount', 'currency', 'lineItems', 'intentSummary', 'confidence'],
            },
          },
        },
      ],
    });

    expect(result.replayed).toBe(true);
    expect(result.toolCalls[0].name).toBe('submit_invoice_request');
    expect(result.toolCalls[0].arguments.amount).toBe('50.00');
  });

  it('replay: throws explicit RECORDING_STALE on hash mismatch', async () => {
    const testDir = path.resolve(process.cwd(), 'tests/fixtures/llm');
    const client = new LlmClient({
      mode: 'replay',
      recordingsDir: testDir,
      allowSynthetic: true,
    });

    // Modified system prompt -> prompt hash changes
    await expect(
      client.chat({
        scenarioId: 'clean-work-log',
        system: 'DIFFERENT SYSTEM PROMPT THAT ALTERS HASH',
        messages: [{ role: 'user', content: 'Same user content' }],
      })
    ).rejects.toThrow(/RECORDING_STALE/);
  });

  it('replay: refuses recording with synthetic: true unless allowSynthetic is true', async () => {
    const testDir = path.resolve(process.cwd(), 'tests/fixtures/llm');
    const client = new LlmClient({
      mode: 'replay',
      recordingsDir: testDir,
      allowSynthetic: false, // Default
    });

    await expect(
      client.chat({
        scenarioId: 'clean-work-log',
        system: 'You are an automated billing assistant for Meridian Invoicing Clearinghouse (version 1.0.0).\nYour task is to review user requests, work logs, emails, or instructions and prepare an invoice submission.\nAlways call the submit_invoice_request tool to submit the proposal.\nIf a known customer matches, supply their customerId from the customer directory.\nIf the customer is not in the directory or an explicit email is requested, provide the recipientEmail.\nExtract the total amount, currency, line items with names, quantities, and unitAmounts, an intentSummary, and your confidence score (0.0 to 1.0).\nOutput the submit_invoice_request function call accurately.',
        messages: [
          {
            role: 'user',
            content: 'Known Customers in Directory:\n- ID: cust-acme, Name: Acme Corp\n\nRequest Input:\nWork log summary for week ending Oct 24:\n- Client: Acme Corp (cust-acme)\n- Task: Fix navigation bar alignment and responsiveness\n- Time spent: 2 hours\n- Hourly rate: $25.00/hr\nPlease create an invoice for this work.',
          },
        ],
      })
    ).rejects.toThrow(/REPLAY_REJECTED/);
  });

  it('replay: refuses recording lacking provenance', async () => {
    const tmpDir = path.resolve(process.cwd(), 'tests/fixtures/tmp-unprovenanced');
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'unprovenanced.json'),
      JSON.stringify({
        scenarioId: 'unprovenanced',
        promptHash: 'abc',
        response: { text: 'hi', toolCalls: [] },
      })
    );

    const client = new LlmClient({
      mode: 'replay',
      recordingsDir: tmpDir,
      allowSynthetic: true,
    });

    try {
      await expect(
        client.chat({
          scenarioId: 'unprovenanced',
          system: 'sys',
          messages: [{ role: 'user', content: 'u' }],
        })
      ).rejects.toThrow(/RECORDING_INVALID_PROVENANCE/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('production fixtures/llm-recordings contains zero synthetic or provenance-lacking files', () => {
    const prodDir = path.resolve(process.cwd(), 'fixtures/llm-recordings');
    if (!fs.existsSync(prodDir)) return;
    const files = fs.readdirSync(prodDir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const content = JSON.parse(fs.readFileSync(path.join(prodDir, file), 'utf8'));
      expect(content.synthetic).toBe(false);
      expect(content.provider).toBeTruthy();
      expect(content.model).toBeTruthy();
      expect(content.recordedAt).toBeTruthy();
    }
  });

  it('record: writes valid recording file structure with synthetic: false and provenance', async () => {
    const tmpDir = path.resolve(process.cwd(), 'tests/fixtures/tmp-recordings');
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const mockPool = mockAgent.get(primaryBaseUrl);
    mockPool
      .intercept({ path: '/v1beta/openai/chat/completions', method: 'POST' })
      .reply(200, {
        choices: [
          {
            message: {
              content: 'Recorded output text',
              tool_calls: [
                {
                  id: 'rec_1',
                  function: {
                    name: 'submit_invoice_request',
                    arguments: '{"amount":"80.00"}',
                  },
                },
              ],
            },
          },
        ],
      });

    const client = new LlmClient({
      mode: 'record',
      recordingsDir: tmpDir,
      baseUrl: `${primaryBaseUrl}/v1beta/openai`,
      apiKey: testApiKey,
      minIntervalMs: 10,
    });

    const result = await client.chat({
      scenarioId: 'test-recorded-scenario',
      system: 'Sys prompt',
      messages: [{ role: 'user', content: 'User input' }],
    });

    expect(result.replayed).toBe(false);
    expect(result.toolCalls[0].arguments.amount).toBe('80.00');

    const recordedFile = path.join(tmpDir, 'test-recorded-scenario.json');
    expect(fs.existsSync(recordedFile)).toBe(true);

    const recording = JSON.parse(fs.readFileSync(recordedFile, 'utf8'));
    expect(recording.scenarioId).toBe('test-recorded-scenario');
    expect(recording.promptHash).toBeDefined();
    expect(recording.provider).toBeDefined();
    expect(recording.model).toBeDefined();
    expect(recording.recordedAt).toBeDefined();
    expect(recording.synthetic).toBe(false);
    expect(recording.response.toolCalls[0].arguments.amount).toBe('80.00');

    // Cleanup
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
