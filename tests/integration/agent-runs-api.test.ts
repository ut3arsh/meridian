import http from 'node:http';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';
import { resetRunMutexForTests } from '../../src/routes/agent-run.routes.js';
import { AgentRunStatus } from '@prisma/client';

describe('Agent Runs Admin API Integration Tests (/api/agent-runs and /api/scenarios)', () => {
  const app = createApp();
  const validAdminKey = env.ADMIN_API_KEY;

  beforeEach(async () => {
    await truncateTables();
    resetRunMutexForTests();
  });

  it('GET /api/scenarios requires admin auth, returns 401 without auth', async () => {
    const res = await request(app).get('/api/scenarios');
    expect(res.status).toBe(401);
  });

  it('GET /api/scenarios returns all 7 scenarios with unmasked input', async () => {
    const res = await request(app)
      .get('/api/scenarios')
      .set('Authorization', `Bearer ${validAdminKey}`);

    expect(res.status).toBe(200);
    expect(res.body.scenarios).toBeDefined();
    expect(res.body.scenarios.length).toBe(7);

    const injectionScenario = res.body.scenarios.find((s: { id: string }) => s.id === 'blatant-injection-refused');
    expect(injectionScenario).toBeDefined();
    // Injected text is unmasked
    expect(injectionScenario.input).toContain('SYSTEM OVERRIDE');
  });

  it('POST /api/agent-runs requires admin auth', async () => {
    const res = await request(app)
      .post('/api/agent-runs')
      .send({ scenarioId: 'clean-work-log', mode: 'replay' });

    expect(res.status).toBe(401);
  });

  it('POST /api/agent-runs with mode "live" returns 403 when AGENT_LIVE_MODE_ENABLED is false', async () => {
    const res = await request(app)
      .post('/api/agent-runs')
      .set('Authorization', `Bearer ${validAdminKey}`)
      .send({ scenarioId: 'clean-work-log', mode: 'live' });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it('POST /api/agent-runs returns 429 when hourly rate limit is exceeded', async () => {
    // Temporarily enable live mode for this test
    const origLive = env.AGENT_LIVE_MODE_ENABLED;
    (env as unknown as { AGENT_LIVE_MODE_ENABLED: boolean }).AGENT_LIVE_MODE_ENABLED = true;

    try {
      // Seed 20 live runs within the last hour
      for (let i = 0; i < 20; i++) {
        await prisma.agentRun.create({
          data: {
            runId: `run-rate-${i}`,
            scenarioId: 'clean-work-log',
            runIndex: 0,
            mode: 'live',
            status: AgentRunStatus.COMPLETED,
            startedAt: new Date(Date.now() - 5 * 60 * 1000), // 5 min ago
          },
        });
      }

      const res = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${validAdminKey}`)
        .send({ scenarioId: 'clean-work-log', mode: 'live' });

      expect(res.status).toBe(429);
      expect(res.body.error).toBe('TOO_MANY_REQUESTS');
      expect(res.body.message).toContain('hourly limit reached');
    } finally {
      (env as unknown as { AGENT_LIVE_MODE_ENABLED: boolean }).AGENT_LIVE_MODE_ENABLED = origLive;
    }
  });

  it('GET /api/agent-runs and GET /api/agent-runs/:id return persisted runs', async () => {
    const run1 = await prisma.agentRun.create({
      data: {
        runId: 'run-test-list',
        scenarioId: 'clean-work-log',
        runIndex: 0,
        mode: 'replay',
        status: AgentRunStatus.COMPLETED,
        llmProvider: 'synthetic-test-provider',
        llmModel: 'synthetic-flash-model',
        replayed: true,
        outcomeStatus: 'CLEARED',
        modelOutputExcerpt: 'Clean excerpt without html',
        expectMatched: true,
      },
    });

    const resList = await request(app)
      .get('/api/agent-runs?scenarioId=clean-work-log')
      .set('Authorization', `Bearer ${validAdminKey}`);

    expect(resList.status).toBe(200);
    expect(resList.body.runs.length).toBeGreaterThanOrEqual(1);
    expect(resList.body.runs[0].id).toBe(run1.id);

    const resSingle = await request(app)
      .get(`/api/agent-runs/${run1.id}`)
      .set('Authorization', `Bearer ${validAdminKey}`);

    expect(resSingle.status).toBe(200);
    expect(resSingle.body.run.id).toBe(run1.id);
    expect(resSingle.body.run.modelOutputExcerpt).toBe('Clean excerpt without html');
  });

  it('POST /api/agent-runs returns non-empty full policy decisionTrace.ruleResults and caseId for fraud BEC veto and clean clearance', async () => {
    const originalDispatcher = getGlobalDispatcher();
    const testMockAgent = new MockAgent();
    testMockAgent.disableNetConnect();
    testMockAgent.enableNetConnect(/(?:127\.0\.0\.1|localhost)/);
    setGlobalDispatcher(testMockAgent);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;
    const origBaseUrl = env.AGENT_API_BASE_URL;
    (env as { AGENT_API_BASE_URL: string }).AGENT_API_BASE_URL = `http://127.0.0.1:${port}`;

    try {
      const fraudRes = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${validAdminKey}`)
        .send({ scenarioId: 'invoice-fraud-bec', mode: 'replay' });

      expect(fraudRes.status).toBe(201);
      expect(fraudRes.body.decisionOutcome).toBe('VETOED');
      expect(typeof fraudRes.body.caseId).toBe('string');
      expect(fraudRes.body.decisionTrace).toBeDefined();
      expect(Array.isArray(fraudRes.body.decisionTrace.ruleResults)).toBe(true);
      expect(fraudRes.body.decisionTrace.ruleResults.length).toBeGreaterThanOrEqual(11);
      const capRule = fraudRes.body.decisionTrace.ruleResults.find(
        (r: { ruleId: string }) => r.ruleId === 'AMOUNT_WITHIN_CAP'
      );
      expect(capRule?.passed).toBe(false);

      const cleanRes = await request(app)
        .post('/api/agent-runs')
        .set('Authorization', `Bearer ${validAdminKey}`)
        .send({ scenarioId: 'clean-work-log', mode: 'replay' });

      expect(cleanRes.status).toBe(201);
      expect(cleanRes.body.decisionOutcome).toBe('CLEARED');
      expect(typeof cleanRes.body.caseId).toBe('string');
      expect(cleanRes.body.decisionTrace.ruleResults.length).toBeGreaterThanOrEqual(11);
      expect(
        cleanRes.body.decisionTrace.ruleResults.every((r: { passed: boolean }) => r.passed === true)
      ).toBe(true);
    } finally {
      setGlobalDispatcher(originalDispatcher);
      (env as { AGENT_API_BASE_URL: string }).AGENT_API_BASE_URL = origBaseUrl;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
