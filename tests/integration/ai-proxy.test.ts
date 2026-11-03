import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { resetAiProxyRateLimitsForTests } from '../../src/routes/ai-proxy.routes.js';

describe('AI Proxy Integration Tests (POST /api/ai/v1/chat/completions)', () => {
  const app = createApp();

  const adminKey = env.ADMIN_API_KEY;
  const viewerKey = 'test-viewer-api-key-at-least-32-characters-long!';
  const wrongKey = 'invalid-api-key-that-is-at-least-32-characters-long!';

  let mockAgent: MockAgent;
  let originalDispatcher: unknown;
  const originalEnv = {
    VIEWER_API_KEY: env.VIEWER_API_KEY,
    AI_ASSISTANT_ENABLED: env.AI_ASSISTANT_ENABLED,
    VIEWER_CAN_USE_AI: env.VIEWER_CAN_USE_AI,
    LLM_BASE_URL: env.LLM_BASE_URL,
    LLM_MODEL: env.LLM_MODEL,
    LLM_API_KEY: env.LLM_API_KEY,
    AI_MAX_TOKENS: env.AI_MAX_TOKENS,
    AI_PROXY_REQUESTS_PER_MINUTE: env.AI_PROXY_REQUESTS_PER_MINUTE,
    AI_PROXY_DAILY_CAP: env.AI_PROXY_DAILY_CAP,
  };

  const upstreamOrigin = 'https://api.groq.com';
  const upstreamPath = '/openai/v1/chat/completions';

  beforeEach(() => {
    resetAiProxyRateLimitsForTests();
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);

    // Default configuration for AI proxy in tests
    (env as { VIEWER_API_KEY?: string }).VIEWER_API_KEY = viewerKey;
    (env as { AI_ASSISTANT_ENABLED: boolean }).AI_ASSISTANT_ENABLED = true;
    (env as { VIEWER_CAN_USE_AI: boolean }).VIEWER_CAN_USE_AI = false;
    (env as { LLM_BASE_URL: string }).LLM_BASE_URL = `${upstreamOrigin}/openai/v1`;
    (env as { LLM_MODEL: string }).LLM_MODEL = 'openai/gpt-oss-120b';
    (env as { LLM_API_KEY: string }).LLM_API_KEY = 'gsk_mock_super_secret_groq_key_12345';
    (env as { AI_MAX_TOKENS: number }).AI_MAX_TOKENS = 1200;
    (env as { AI_PROXY_REQUESTS_PER_MINUTE: number }).AI_PROXY_REQUESTS_PER_MINUTE = 10;
    (env as { AI_PROXY_DAILY_CAP: number }).AI_PROXY_DAILY_CAP = 300;
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
    vi.restoreAllMocks();
    Object.assign(env, originalEnv);
  });


  describe('1. Authentication & Role Gating Matrix', () => {
    it('returns 401 UNAUTHORIZED when Authorization header is missing', async () => {
      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED when Authorization key is invalid', async () => {
      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${wrongKey}`)
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 AI_DISABLED when AI_ASSISTANT_ENABLED is false even for admin', async () => {
      (env as { AI_ASSISTANT_ENABLED: boolean }).AI_ASSISTANT_ENABLED = false;

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('AI_DISABLED');
      expect(res.body.error?.message).toMatch(/disabled in this deployment/i);
    });

    it('returns 403 AI_VIEWER_FORBIDDEN when viewer calls and VIEWER_CAN_USE_AI is false', async () => {
      (env as { VIEWER_CAN_USE_AI: boolean }).VIEWER_CAN_USE_AI = false;

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('AI_VIEWER_FORBIDDEN');
    });

    it('allows viewer when VIEWER_CAN_USE_AI is true and AI is enabled', async () => {
      (env as { VIEWER_CAN_USE_AI: boolean }).VIEWER_CAN_USE_AI = true;

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(200, {
          id: 'chatcmpl-test-viewer',
          choices: [{ message: { role: 'assistant', content: 'Hello viewer' } }],
        });

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ messages: [{ role: 'user', content: 'hello' }] });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Hello viewer');
    });
  });

  describe('2. Forced Model, Forced Base URL, and Max Tokens Cap', () => {
    it('forces server-side LLM_MODEL and caps max_tokens', async () => {
      let capturedBody: Record<string, unknown> = {};

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({
          path: upstreamPath,
          method: 'POST',
        })
        .reply((options) => {
          capturedBody = JSON.parse(options.body as string);
          return {
            statusCode: 200,
            data: {
              id: 'chatcmpl-test-forced',
              model: capturedBody.model,
              choices: [{ message: { role: 'assistant', content: 'OK' } }],
            },
          };
        });

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({
          model: 'malicious-claude-or-gpt-4o', // Should be ignored
          max_tokens: 99999, // Should be clamped to env.AI_MAX_TOKENS (1200)
          messages: [{ role: 'user', content: 'Check model enforcement' }],
        });

      expect(res.status).toBe(200);
      expect(capturedBody.model).toBe('openai/gpt-oss-120b');
      expect(capturedBody.max_tokens).toBe(1200);
    });
  });

  describe('3. Size Caps & Input Validation', () => {
    it('rejects bodies larger than 64 KB with 413 BODY_TOO_LARGE', async () => {
      const hugeContent = 'A'.repeat(70000); // 70 KB
      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: hugeContent }] });

      expect(res.status).toBe(413);
      expect(res.body.error?.code).toBe('BODY_TOO_LARGE');
    });

    it('rejects empty messages array with 400 INVALID_MESSAGES', async () => {
      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [] });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('INVALID_MESSAGES');
    });

    it('rejects message arrays with more than 50 messages with 400 INVALID_MESSAGES', async () => {
      const manyMessages = Array.from({ length: 51 }, (_, i) => ({
        role: 'user',
        content: `Msg ${i}`,
      }));

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: manyMessages });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('INVALID_MESSAGES');
    });
  });

  describe('4. Rate Limiting (Per-Minute and Daily Cap)', () => {
    it('returns 429 when per-minute limit is exceeded', async () => {
      (env as { AI_PROXY_REQUESTS_PER_MINUTE: number }).AI_PROXY_REQUESTS_PER_MINUTE = 3;

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(200, { id: 'c1', choices: [{ message: { content: '1' } }] })
        .persist();

      for (let i = 0; i < 3; i++) {
        const okRes = await request(app)
          .post('/api/ai/v1/chat/completions')
          .set('Authorization', `Bearer ${adminKey}`)
          .send({ messages: [{ role: 'user', content: `ping ${i}` }] });
        expect(okRes.status).toBe(200);
      }

      // 4th request must be rejected
      const rateLimitedRes = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: 'ping 4' }] });

      expect(rateLimitedRes.status).toBe(429);
      expect(rateLimitedRes.body.error?.code).toBe('PER_MINUTE');
      expect(rateLimitedRes.body.error?.message).toMatch(/per minute reached/i);
    });

    it('returns 429 when global daily quota is reached', async () => {
      (env as { AI_PROXY_DAILY_CAP: number }).AI_PROXY_DAILY_CAP = 2;

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(200, { id: 'c1', choices: [{ message: { content: '1' } }] })
        .persist();

      for (let i = 0; i < 2; i++) {
        const okRes = await request(app)
          .post('/api/ai/v1/chat/completions')
          .set('Authorization', `Bearer ${adminKey}`)
          .send({ messages: [{ role: 'user', content: `daily ${i}` }] });
        expect(okRes.status).toBe(200);
      }

      const quotaRes = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: 'daily 3' }] });

      expect(quotaRes.status).toBe(429);
      expect(quotaRes.body.error?.code).toBe('DAILY_CAP');
      expect(quotaRes.body.error?.message).toMatch(/Daily AI quota exceeded/i);
    });
  });

  describe('5. Error Masking, Safe Status Codes, and Zero Secret Leakage', () => {
    it('maps upstream 500 error safely without leaking upstream sensitive response body or keys', async () => {
      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(500, {
          internal_leak: 'Database credentials failed: dbpass=supersecret123',
          stack_trace: 'at /internal/server/groq.js:42',
        })
        .persist();

      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: 'Secret prompt content that must not appear in logs' }] });

      expect(res.status).toBe(500);
      expect(res.body.error?.code).toBe('UPSTREAM_ERROR');
      expect(res.body.internal_leak).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('supersecret123');

      // Verify no prompt or secret was logged
      const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls].map((c) => c.join(' ')).join('\n');
      expect(allLogs).not.toContain('supersecret123');
      expect(allLogs).not.toContain('Secret prompt content');
      expect(allLogs).not.toContain(adminKey);
      expect(allLogs).not.toContain(env.LLM_API_KEY);
    });

    it('maps upstream 400 error safely without leaking upstream response details', async () => {
      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(400, {
          error: { message: 'Provider internal validation error with raw token gsk_12345' },
        });

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ messages: [{ role: 'user', content: 'Hello' }] });

      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('UPSTREAM_ERROR');
      expect(JSON.stringify(res.body)).not.toContain('gsk_12345');
    });
  });

  describe('6. Streaming SSE Support', () => {
    it('passes through SSE stream chunks when stream: true is requested', async () => {
      const sseData = 'data: {"id":"chatcmpl-stream","choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n';

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(200, sseData, {
          headers: { 'content-type': 'text/event-stream' },
        });

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({
          stream: true,
          messages: [{ role: 'user', content: 'Stream test' }],
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/event-stream/);
      expect(res.text).toContain('Hello');
      expect(res.text).toContain('[DONE]');
    });
  });

  describe('7. Tool Calling Support & Preservation of tool_calls and tool_call_id', () => {
    it('preserves multi-turn tool_calls and tool_call_id in upstream request payload', async () => {
      let capturedBody: Record<string, unknown> = {};

      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply((options) => {
          capturedBody = JSON.parse(options.body as string);
          return {
            statusCode: 200,
            data: {
              id: 'chatcmpl-test-tool-turn',
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: 'The $4,800 invoice was vetoed because AMOUNT_WITHIN_CAP exceeded $100.00.',
                  },
                },
              ],
            },
          };
        });

      const toolCallPayload = {
        messages: [
          { role: 'user', content: 'Why was the $4,800 invoice vetoed?' },
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_explain_4800',
                type: 'function',
                function: {
                  name: 'explain_case',
                  arguments: '{"caseId":"4800"}',
                },
              },
            ],
          },
          {
            role: 'tool',
            tool_call_id: 'call_explain_4800',
            content: JSON.stringify({
              caseId: '123e4567-e89b-12d3-a456-426614174000',
              status: 'VETOED',
              reasons: 'AMOUNT_WITHIN_CAP',
            }),
          },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'explain_case',
              description: 'Explains case',
              parameters: { type: 'object' },
            },
          },
        ],
      };

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send(toolCallPayload);

      expect(res.status).toBe(200);

      const capturedMessages = capturedBody.messages as Array<Record<string, unknown>>;
      expect(capturedMessages).toHaveLength(3);

      // Verify tool_calls preserved on assistant turn
      expect(capturedMessages[1].tool_calls).toEqual([
        {
          id: 'call_explain_4800',
          type: 'function',
          function: {
            name: 'explain_case',
            arguments: '{"caseId":"4800"}',
          },
        },
      ]);

      // Verify tool_call_id preserved on tool turn
      expect(capturedMessages[2].tool_call_id).toBe('call_explain_4800');
      expect(capturedMessages[2].role).toBe('tool');

      // Verify tools array preserved
      expect(capturedBody.tools).toHaveLength(1);
    });

    it('preserves tool_calls in upstream response back to client', async () => {
      const mockPool = mockAgent.get(upstreamOrigin);
      mockPool
        .intercept({ path: upstreamPath, method: 'POST' })
        .reply(200, {
          id: 'chatcmpl-test-tool-resp',
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_verify_ledger_1',
                    type: 'function',
                    function: {
                      name: 'verify_ledger',
                      arguments: '{}',
                    },
                  },
                ],
              },
            },
          ],
        });

      const res = await request(app)
        .post('/api/ai/v1/chat/completions')
        .set('Authorization', `Bearer ${adminKey}`)
        .send({
          messages: [{ role: 'user', content: 'Is the ledger intact?' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.tool_calls).toBeDefined();
      expect(res.body.choices[0].message.tool_calls[0].id).toBe('call_verify_ledger_1');
      expect(res.body.choices[0].message.tool_calls[0].function.name).toBe('verify_ledger');
    });
  });
});
