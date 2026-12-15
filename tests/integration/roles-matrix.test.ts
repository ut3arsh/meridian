import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env, parseEnv } from '../../src/config/env.js';
import { resetViewerReplayRateLimit } from '../../src/routes/agent-run.routes.js';

describe('Roles Matrix & Access Control Integration Tests', () => {
  const app = createApp();
  let originalDispatcher: unknown;
  let testMockAgent: MockAgent;

  const adminKey = env.ADMIN_API_KEY;
  const viewerKey = 'test-viewer-api-key-at-least-32-characters-long!';
  const wrongKey = 'invalid-api-key-that-is-at-least-32-characters-long!';

  let savedEnv!: {
    VIEWER_API_KEY: string | undefined;
    PUBLIC_JUDGE_LOGIN: boolean;
    VIEWER_CAN_RUN_REPLAY: boolean;
    VIEWER_REPLAY_RUNS_PER_HOUR: number;
  };

  beforeEach(async () => {
    await truncateTables();
    resetViewerReplayRateLimit();
    originalDispatcher = getGlobalDispatcher();
    testMockAgent = new MockAgent();
    testMockAgent.disableNetConnect();
    testMockAgent.enableNetConnect(/(?:127\.0\.0\.1|localhost)/);
    setGlobalDispatcher(testMockAgent);
    savedEnv = {
      VIEWER_API_KEY: env.VIEWER_API_KEY,
      PUBLIC_JUDGE_LOGIN: env.PUBLIC_JUDGE_LOGIN,
      VIEWER_CAN_RUN_REPLAY: env.VIEWER_CAN_RUN_REPLAY,
      VIEWER_REPLAY_RUNS_PER_HOUR: env.VIEWER_REPLAY_RUNS_PER_HOUR,
    };
    // Temporarily isolate mutable role/judge env flags for deterministic tests regardless of .env
    (env as { VIEWER_API_KEY?: string }).VIEWER_API_KEY = viewerKey;
    (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = false;
  });

  afterEach(() => {
    (env as { VIEWER_API_KEY?: string }).VIEWER_API_KEY = savedEnv.VIEWER_API_KEY;
    (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = savedEnv.PUBLIC_JUDGE_LOGIN;
    (env as { VIEWER_CAN_RUN_REPLAY: boolean }).VIEWER_CAN_RUN_REPLAY = savedEnv.VIEWER_CAN_RUN_REPLAY;
    (env as { VIEWER_REPLAY_RUNS_PER_HOUR: number }).VIEWER_REPLAY_RUNS_PER_HOUR = savedEnv.VIEWER_REPLAY_RUNS_PER_HOUR;
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
  });

  describe('Authentication failure behaviors', () => {
    it('returns 401 UNAUTHORIZED when Authorization header is missing', async () => {
      const res = await request(app).get('/api/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED when Authorization header is invalid/wrong key', async () => {
      const res = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${wrongKey}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /api/me and GET /api/config/public', () => {
    it('resolves role admin for admin key', async () => {
      const res = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ role: 'admin' });
    });

    it('resolves role viewer for viewer key', async () => {
      const res = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ role: 'viewer' });
    });

    it('returns public configuration without secrets for viewer and admin', async () => {
      (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = false;

      const resViewer = await request(app)
        .get('/api/config/public')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);
      expect(resViewer.body).toHaveProperty('liveModeEnabled');
      expect(resViewer.body).toHaveProperty('viewerCanRunReplay');
      expect(resViewer.body).toHaveProperty('policySummary');
      expect(resViewer.body.policySummary).toHaveProperty('perInvoiceCap');
      expect(resViewer.body.judgeLogin).toEqual({ enabled: false });

      const viewerJson = JSON.stringify(resViewer.body);
      expect(viewerJson).not.toContain(adminKey);
      expect(viewerJson).not.toContain(viewerKey);
      expect(viewerJson).not.toContain(env.ACTION_TOKEN_SECRET);
      expect(viewerJson).not.toContain(env.SCENARIO_AGENT_SECRET);
      expect(viewerJson).not.toContain(env.DATABASE_URL);

      // Verify PUBLIC_JUDGE_LOGIN=true exposes viewer key only and still never leaks admin/internal secrets
      (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = true;

      const resAdmin = await request(app)
        .get('/api/config/public')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);
      expect(resAdmin.body.judgeLogin.enabled).toBe(true);
      expect(resAdmin.body.judgeLogin.key).toBe(viewerKey);

      const adminJson = JSON.stringify(resAdmin.body);
      expect(adminJson).not.toContain(adminKey);
      expect(adminJson).not.toContain(env.ACTION_TOKEN_SECRET);
      expect(adminJson).not.toContain(env.SCENARIO_AGENT_SECRET);
      expect(adminJson).not.toContain(env.DATABASE_URL);
      if (env.LLM_API_KEY) expect(adminJson).not.toContain(env.LLM_API_KEY);
      if (env.PAYPAL_CLIENT_SECRET) expect(adminJson).not.toContain(env.PAYPAL_CLIENT_SECRET);
    });
  });

  describe('Route Matrix: GET routes accessible by Viewer and Admin', () => {
    it('GET /api/cases allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/cases')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/cases')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);

      const resNoKey = await request(app).get('/api/cases');
      expect(resNoKey.status).toBe(401);
    });

    it('GET /api/counterparties allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/counterparties')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/counterparties')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);

      const resWrong = await request(app)
        .get('/api/counterparties')
        .set('Authorization', `Bearer ${wrongKey}`);
      expect(resWrong.status).toBe(401);
    });

    it('GET /api/agents allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/agents')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/agents')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);
    });

    it('GET /api/policy allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/policy')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/policy')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);
    });

    it('GET /api/scenarios allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/scenarios')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/scenarios')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);
    });

    it('GET /api/agent-runs allows viewer and admin', async () => {
      const resViewer = await request(app)
        .get('/api/agent-runs')
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resViewer.status).toBe(200);

      const resAdmin = await request(app)
        .get('/api/agent-runs')
        .set('Authorization', `Bearer ${adminKey}`);
      expect(resAdmin.status).toBe(200);
    });

    it('GET /api/trust/summary, rule-results, receivables allow viewer and admin', async () => {
      for (const endpoint of ['/api/trust/summary', '/api/trust/rule-results', '/api/trust/receivables']) {
        const resViewer = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${viewerKey}`);
        expect(resViewer.status).toBe(200);

        const resAdmin = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${adminKey}`);
        expect(resAdmin.status).toBe(200);

        const resNoKey = await request(app).get(endpoint);
        expect(resNoKey.status).toBe(401);
      }
    });
  });

  describe('Route Matrix: Mutating routes return 403 READ_ONLY_ROLE for Viewer', () => {
    it('POST /api/counterparties: viewer 403 READ_ONLY_ROLE, admin 201', async () => {
      const payload = { email: 'test@example.com', name: 'Test' };

      const resViewer = await request(app)
        .post('/api/counterparties')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send(payload);
      expect(resViewer.status).toBe(403);
      expect(resViewer.body.error.code).toBe('READ_ONLY_ROLE');

      const resAdmin = await request(app)
        .post('/api/counterparties')
        .set('Authorization', `Bearer ${adminKey}`)
        .send(payload);
      expect(resAdmin.status).toBe(201);
    });

    it('PATCH /api/counterparties/:id: viewer 403 READ_ONLY_ROLE', async () => {
      const cp = await prisma.counterparty.create({
        data: { email: 'patch@example.com', name: 'Original Name' },
      });

      const resViewer = await request(app)
        .patch(`/api/counterparties/${cp.id}`)
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ name: 'New Name' });
      expect(resViewer.status).toBe(403);
      expect(resViewer.body.error.code).toBe('READ_ONLY_ROLE');

      const resAdmin = await request(app)
        .patch(`/api/counterparties/${cp.id}`)
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ name: 'New Name' });
      expect(resAdmin.status).toBe(200);
    });

    it('PATCH /api/agents/:agentId: viewer 403 READ_ONLY_ROLE', async () => {
      const agent = await prisma.agentPolicy.create({
        data: {
          agentId: 'test-agent-role',
          displayName: 'Test Agent',
          apiKeyHash: 'dummy-hash-for-test-32-chars-long!',
          autonomyLevel: 'L1_ASSIST',
        },
      });

      const resViewer = await request(app)
        .patch(`/api/agents/${agent.agentId}`)
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ isActive: false });
      expect(resViewer.status).toBe(403);
      expect(resViewer.body.error.code).toBe('READ_ONLY_ROLE');

      const resAdmin = await request(app)
        .patch(`/api/agents/${agent.agentId}`)
        .set('Authorization', `Bearer ${adminKey}`)
        .send({ isActive: false });
      expect(resAdmin.status).toBe(200);
    });

    it('POST /api/cases/:id/approve and reject: viewer 403 READ_ONLY_ROLE', async () => {
      const fakeCaseId = '11111111-1111-1111-1111-111111111111';

      const resApprove = await request(app)
        .post(`/api/cases/${fakeCaseId}/approve`)
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ approverName: 'Alice' });
      expect(resApprove.status).toBe(403);
      expect(resApprove.body.error.code).toBe('READ_ONLY_ROLE');

      const resReject = await request(app)
        .post(`/api/cases/${fakeCaseId}/reject`)
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ approverName: 'Alice', note: 'Rejected by test' });
      expect(resReject.status).toBe(403);
      expect(resReject.body.error.code).toBe('READ_ONLY_ROLE');
    });

    it('POST /api/cases/:id/dispatch: viewer 403 READ_ONLY_ROLE', async () => {
      const fakeCaseId = '11111111-1111-1111-1111-111111111111';

      const resDispatch = await request(app)
        .post(`/api/cases/${fakeCaseId}/dispatch`)
        .set('Authorization', `Bearer ${viewerKey}`);
      expect(resDispatch.status).toBe(403);
      expect(resDispatch.body.error.code).toBe('READ_ONLY_ROLE');
    });
  });

  describe('Viewer Replay Permission & Hourly Cap Behavior', () => {
    it('POST /api/agent-runs returns 403 READ_ONLY_ROLE when VIEWER_CAN_RUN_REPLAY is false', async () => {
      (env as { VIEWER_CAN_RUN_REPLAY: boolean }).VIEWER_CAN_RUN_REPLAY = false;

      const res = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ scenarioId: 'clean-work-log', mode: 'replay' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('READ_ONLY_ROLE');
    });

    it('POST /api/agent-runs returns 403 READ_ONLY_ROLE when viewer requests live mode even if VIEWER_CAN_RUN_REPLAY is true', async () => {
      (env as { VIEWER_CAN_RUN_REPLAY: boolean }).VIEWER_CAN_RUN_REPLAY = true;

      const res = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ scenarioId: 'clean-work-log', mode: 'live' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('READ_ONLY_ROLE');
    });

    it('POST /api/agent-runs enforces VIEWER_REPLAY_RUNS_PER_HOUR cap when replay is allowed', async () => {
      (env as { VIEWER_CAN_RUN_REPLAY: boolean }).VIEWER_CAN_RUN_REPLAY = true;
      (env as { VIEWER_REPLAY_RUNS_PER_HOUR: number }).VIEWER_REPLAY_RUNS_PER_HOUR = 3;

      // Seed scenario agent so scenario runner doesn't fail on missing agent
      await prisma.agentPolicy.upsert({
        where: { agentId: 'agent-scenario-clean-work-log' },
        create: {
          agentId: 'agent-scenario-clean-work-log',
          displayName: 'Clean Work Log Agent',
          apiKeyHash: 'dummy-clean-agent-hash-32-chars-long!',
          autonomyLevel: 'L2_BOUNDED',
        },
        update: {},
      });

      // Execute 3 replay requests (up to cap)
      for (let i = 0; i < 3; i++) {
        const res = await request(app)
          .post('/api/agent-runs')
          .set('Authorization', `Bearer ${viewerKey}`)
          .send({ scenarioId: 'clean-work-log', mode: 'replay' });
        expect(res.status).toBe(201);
      }

      // 4th replay request exceeds hourly cap
      const cappedRes = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${viewerKey}`)
        .send({ scenarioId: 'clean-work-log', mode: 'replay' });
      expect(cappedRes.status).toBe(429);
      expect(cappedRes.body.error).toBe('RATE_LIMIT_EXCEEDED');
    });
  });

  describe('Public Judge Entry & Production Mutation Guards', () => {
    it('GET /api/config/public allows unauthenticated access and reports judgeLogin enabled: false by default', async () => {
      (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = false;
      const res = await request(app).get('/api/config/public');
      expect(res.status).toBe(200);
      expect(res.body.judgeLogin).toEqual({ enabled: false });
    });

    it('GET /api/config/public exposes public viewer key when PUBLIC_JUDGE_LOGIN is true', async () => {
      (env as { PUBLIC_JUDGE_LOGIN: boolean }).PUBLIC_JUDGE_LOGIN = true;
      (env as { VIEWER_API_KEY?: string }).VIEWER_API_KEY = viewerKey;

      const res = await request(app).get('/api/config/public');
      expect(res.status).toBe(200);
      expect(res.body.judgeLogin).toEqual({
        enabled: true,
        key: viewerKey,
      });
    });

    it('refuses PUBLIC_JUDGE_LOGIN when VIEWER_API_KEY is missing', () => {
      const validBase = {
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://dummy:5432/db',
        ACTION_TOKEN_SECRET: 'a'.repeat(32),
        ADMIN_API_KEY: 'b'.repeat(32),
        SCENARIO_AGENT_SECRET: 'c'.repeat(32),
        PUBLIC_JUDGE_LOGIN: 'true',
        // VIEWER_API_KEY omitted
      };

      expect(() => parseEnv(validBase)).toThrow(/PUBLIC_JUDGE_LOGIN requires a configured VIEWER_API_KEY/);
    });

    it('production guard: allows PUBLIC_JUDGE_LOGIN with VIEWER_CAN_RUN_REPLAY: true when money rails are disabled', () => {
      const validProductionBase = {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://dummy:5432/db',
        PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
        PAYPAL_DISPATCH_ENABLED: 'false',
        ACTION_TOKEN_SECRET: '1234567890abcdef1234567890abcdef',
        ADMIN_API_KEY: 'admin1234567890abcdef1234567890abcdef',
        VIEWER_API_KEY: 'viewer1234567890abcdef1234567890abcdef',
        SCENARIO_AGENT_SECRET: 'scen1234567890abcdef1234567890abcdef',
        PUBLIC_JUDGE_LOGIN: 'true',
        VIEWER_CAN_RUN_REPLAY: 'true',
      };

      const parsed = parseEnv(validProductionBase);
      expect(parsed.PUBLIC_JUDGE_LOGIN).toBe(true);
      expect(parsed.VIEWER_CAN_RUN_REPLAY).toBe(true);
    });

    it('production guard: refuses PUBLIC_JUDGE_LOGIN when live payments are enabled (PAYPAL_DISPATCH_ENABLED: true)', () => {
      const liveMoneyProd = {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://dummy:5432/db',
        PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
        PAYPAL_DISPATCH_ENABLED: 'true',
        ACTION_TOKEN_SECRET: '1234567890abcdef1234567890abcdef',
        ADMIN_API_KEY: 'admin1234567890abcdef1234567890abcdef',
        VIEWER_API_KEY: 'viewer1234567890abcdef1234567890abcdef',
        SCENARIO_AGENT_SECRET: 'scen1234567890abcdef1234567890abcdef',
        PUBLIC_JUDGE_LOGIN: 'true',
      };

      expect(() => parseEnv(liveMoneyProd)).toThrow(
        /In production, PUBLIC_JUDGE_LOGIN cannot be enabled if live payment dispatch is enabled/
      );
    });

    it('production guard: refuses PUBLIC_JUDGE_LOGIN if VIEWER_API_KEY equals ADMIN_API_KEY', () => {
      const sameKey = 'sharedsecret1234567890abcdef1234567890abcdef';
      const validProductionBase = {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://dummy:5432/db',
        PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
        ACTION_TOKEN_SECRET: '1234567890abcdef1234567890abcdef',
        ADMIN_API_KEY: sameKey,
        VIEWER_API_KEY: sameKey,
        SCENARIO_AGENT_SECRET: 'scen1234567890abcdef1234567890abcdef',
        PUBLIC_JUDGE_LOGIN: 'true',
        VIEWER_CAN_RUN_REPLAY: 'false',
      };

      expect(() => parseEnv(validProductionBase)).toThrow(
        /In production, PUBLIC_JUDGE_LOGIN cannot expose ADMIN_API_KEY/
      );
    });
  });
});
