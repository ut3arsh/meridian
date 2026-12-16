import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { env, parseEnv } from '../../src/config/env.js';
import { resetRateLimitsForTests, apiRateLimiter, recordFailedAuth } from '../../src/middleware/rate-limiter.js';
import { Prisma } from '@prisma/client';

describe('Public Hosting Hardening, Health Checks & Error Masking (Task 6)', () => {
  const app = createApp();

  beforeEach(() => {
    resetRateLimitsForTests();
    vi.restoreAllMocks();
  });

  describe('1. Health Checks (/api/live & /api/health)', () => {
    it('GET /api/live: returns 200 instant liveness without calling Prisma or database', async () => {
      const findFirstSpy = vi.spyOn(prisma.auditLedgerEntry, 'findFirst');
      const queryRawSpy = vi.spyOn(prisma, '$queryRaw');

      const res = await request(app).get('/api/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('live');
      expect(typeof res.body.uptimeSeconds).toBe('number');
      expect(typeof res.body.timestamp).toBe('string');

      // Assert zero Prisma calls
      expect(findFirstSpy).not.toHaveBeenCalled();
      expect(queryRawSpy).not.toHaveBeenCalled();
    });

    it('GET /api/health: returns 200 with db: up and latestLedgerSequence from real table read', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.db).toBe('up');
      expect(typeof res.body.latestLedgerSequence).toBe('number');
      expect(typeof res.body.timestamp).toBe('string');
    });

    it('GET /api/health: returns 503 with db: down when database read fails', async () => {
      vi.spyOn(prisma.auditLedgerEntry, 'findFirst').mockRejectedValueOnce(
        new Error('Database connection failed')
      );

      const res = await request(app).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('error');
      expect(res.body.db).toBe('down');
      expect(res.body.message).toBe('Database unavailable');
    });
  });

  describe('2. Rate Limiting & Auth Protection', () => {
    it('enforces 120 requests/minute per IP rate limit on /api', () => {
      let allowedCount = 0;
      let blockedRes: { statusCode: number; headers: Record<string, string>; body: any } | null = null;

      const mockReq = {
        ip: '203.0.113.10',
        socket: {},
      } as any;

      for (let i = 0; i < 125; i++) {
        let nextCalled = false;
        const resObj: any = {
          statusCode: 200,
          headers: {},
          setHeader(k: string, v: string) {
            this.headers[k.toLowerCase()] = v;
          },
          status(code: number) {
            this.statusCode = code;
            return this;
          },
          json(data: any) {
            this.body = data;
            return this;
          },
        };

        apiRateLimiter(mockReq, resObj, () => {
          nextCalled = true;
        });

        if (nextCalled) {
          allowedCount++;
        } else {
          blockedRes = resObj;
        }
      }

      expect(allowedCount).toBe(120);
      expect(blockedRes?.statusCode).toBe(429);
      expect(blockedRes?.headers['retry-after']).toBe('60');
      expect(blockedRes?.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    });

    it('enforces failed-auth rate limiter (10 failed attempts/minute per IP)', async () => {
      const clientIp = '198.51.100.42';

      for (let i = 0; i < 10; i++) {
        recordFailedAuth(clientIp);
      }

      // Next call must be blocked with AUTH_RATE_LIMIT_EXCEEDED before auth evaluation
      const blockedRes = await request(app)
        .get('/api/me')
        .set('X-Forwarded-For', clientIp)
        .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);

      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers['retry-after']).toBe('60');
      expect(blockedRes.body.error.code).toBe('AUTH_RATE_LIMIT_EXCEEDED');
    });
  });

  describe('3. Public Hosting Security Headers & Routing Hardening', () => {
    it('sets standard API security headers on responses', async () => {
      const res = await request(app).get('/api/live');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
      expect(res.headers['x-permitted-cross-domain-policies']).toBe('none');
    });

    it('returns NO CORS headers even when Origin is provided by client', async () => {
      const res = await request(app)
        .get('/api/live')
        .set('Origin', 'https://malicious-external-site.example.com');

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      expect(res.headers['access-control-allow-methods']).toBeUndefined();
    });

    it('asserts no /api/dev route exists (returns 404 NOT_FOUND)', async () => {
      const getRes = await request(app).get('/api/dev');
      expect(getRes.status).toBe(404);
      expect(getRes.body.error.code).toBe('NOT_FOUND');

      const postRes = await request(app).post('/api/dev');
      expect(postRes.status).toBe(404);
      expect(postRes.body.error.code).toBe('NOT_FOUND');

      const subRes = await request(app).get('/api/dev/test');
      expect(subRes.status).toBe(404);
      expect(subRes.body.error.code).toBe('NOT_FOUND');
    });

    it('serves inline SVG on GET /favicon.ico without 404 console errors', async () => {
      const res = await request(app).get('/favicon.ico');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('image/svg+xml');
      const body = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : (res.text ?? String(res.body));
      expect(body).toContain('viewBox="0 0 32 32"');
      expect(body).toContain('#10B981');
    });
  });

  describe('4. Production Error Masking & Zero Sensitive Information Leakage', () => {
    it('masks Prisma errors in production mode to 503 DB_UNAVAILABLE without leaking internal Windows paths or SQL', async () => {
      const origEnv = env.NODE_ENV;
      (env as { NODE_ENV: string }).NODE_ENV = 'production';

      try {
        const sensitivePrismaError = new Prisma.PrismaClientKnownRequestError(
          'FATAL: connection to server at C:\\Users\\BIT PATNA\\meridian\\secret\\db.ts:5432 failed: SELECT * FROM credentials;',
          {
            code: 'P1001',
            clientVersion: '5.22.0',
          }
        );

        vi.spyOn(prisma.auditLedgerEntry, 'findMany').mockRejectedValueOnce(sensitivePrismaError);

        const res = await request(app)
          .get('/api/ledger/entries')
          .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);

        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('DB_UNAVAILABLE');
        expect(res.body.error.message).toBe('Database is temporarily unavailable. Please retry shortly.');
        expect(typeof res.body.error.requestId).toBe('string');

        // Critical Assertions: zero sensitive path or SQL text in response body
        expect(res.text).not.toContain('C:\\');
        expect(res.text).not.toContain('Users');
        expect(res.text).not.toContain('BIT PATNA');
        expect(res.text).not.toContain('db.ts');
        expect(res.text).not.toContain('SELECT');
        expect(res.text).not.toContain('P1001');
      } finally {
        (env as { NODE_ENV: string }).NODE_ENV = origEnv;
      }
    });

    it('masks unhandled errors in production mode to 500 INTERNAL with generic message and request ID', async () => {
      const origEnv = env.NODE_ENV;
      (env as { NODE_ENV: string }).NODE_ENV = 'production';

      try {
        const sensitiveError = new Error(
          'Uncaught crash in internal module at C:\\Users\\BIT PATNA\\meridian\\src\\secret\\crypto.ts: token=gsk_sensitive1234567890'
        );

        vi.spyOn(prisma.auditLedgerEntry, 'findMany').mockRejectedValueOnce(sensitiveError);

        const res = await request(app)
          .get('/api/ledger/entries')
          .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`);

        expect(res.status).toBe(500);
        expect(res.body.error.code).toBe('INTERNAL');
        expect(res.body.error.message).toBe('An internal error occurred');
        expect(typeof res.body.error.requestId).toBe('string');

        // Zero internal leakage
        expect(res.text).not.toContain('C:\\');
        expect(res.text).not.toContain('BIT PATNA');
        expect(res.text).not.toContain('crypto.ts');
        expect(res.text).not.toContain('gsk_');
      } finally {
        (env as { NODE_ENV: string }).NODE_ENV = origEnv;
      }
    });
  });

  describe('5. Production Guard Matrix (Real Values vs Placeholders)', () => {
    const validHostedProdEnv = {
      NODE_ENV: 'production',
      PORT: '3000',
      DATABASE_URL: 'postgresql://postgres.sample:StrongPassword123@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5&pool_timeout=20',
      ACTION_TOKEN_SECRET: 'd8c4e6a1f2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9',
      ADMIN_API_KEY: 'admin_prod_9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a',
      VIEWER_API_KEY: 'viewer_prod_1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f',
      SCENARIO_AGENT_SECRET: 'scenario_prod_5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
      PAYPAL_DISPATCH_ENABLED: 'false',
      AGENT_RUNS_ENABLED: 'true',
      VIEWER_CAN_RUN_REPLAY: 'true',
      PUBLIC_JUDGE_LOGIN: 'true',
      AI_ASSISTANT_ENABLED: 'true',
      VIEWER_CAN_USE_AI: 'true',
      AI_PROXY_DAILY_CAP: '100',
      POLICY_COOLDOWN_SECONDS: '15',
      LLM_MODEL: 'openai/gpt-oss-120b',
      AGENT_LIVE_MODE_ENABLED: 'false',
    };

    it('passes production validation with real hosted defaults', () => {
      const parsed = parseEnv(validHostedProdEnv);
      expect(parsed.NODE_ENV).toBe('production');
      expect(parsed.PUBLIC_JUDGE_LOGIN).toBe(true);
      expect(parsed.VIEWER_CAN_RUN_REPLAY).toBe(true);
      expect(parsed.POLICY_COOLDOWN_SECONDS).toBe(15);
      expect(parsed.AI_PROXY_DAILY_CAP).toBe(100);
    });

    it('fails production validation when placeholder values from .env.example are supplied', () => {
      // 1. ADMIN_API_KEY with change-me
      expect(() =>
        parseEnv({
          ...validHostedProdEnv,
          ADMIN_API_KEY: 'change-me-min-32-chars-long-random-string',
        })
      ).toThrow(/placeholder patterns/i);

      // 2. VIEWER_API_KEY with secret-key
      expect(() =>
        parseEnv({
          ...validHostedProdEnv,
          VIEWER_API_KEY: 'viewer-secret-key-min-32-chars-long-string',
        })
      ).toThrow(/placeholder patterns/i);

      // 3. ACTION_TOKEN_SECRET shorter than 32 chars
      expect(() =>
        parseEnv({
          ...validHostedProdEnv,
          ACTION_TOKEN_SECRET: 'short-secret',
        })
      ).toThrow(/at least 32 characters/i);

      // 4. Missing PAYPAL_BASE_URL
      expect(() =>
        parseEnv({
          ...validHostedProdEnv,
          PAYPAL_BASE_URL: '',
        })
      ).toThrow(/PAYPAL_BASE_URL must be set explicitly/i);
    });
  });
});
