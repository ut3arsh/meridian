import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { getScenarioApiKey, getScenarioAgentId } from '../../src/agent/scenario-runner.js';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env, parseEnv } from '../../src/config/env.js';

describe('Security: Scenario Agent Keys and Policy Creation', () => {
  const app = createApp();

  beforeEach(async () => {
    await truncateTables();
  });

  it('different secrets derive different scenario keys', () => {
    const secretA = 'secret-A-min-32-chars-long-1234567890';
    const secretB = 'secret-B-min-32-chars-long-1234567890';
    const keyA = getScenarioApiKey('clean-work-log', secretA);
    const keyB = getScenarioApiKey('clean-work-log', secretB);

    expect(keyA).toMatch(/^mka_s_[A-Za-z0-9_-]{43}$/);
    expect(keyB).toMatch(/^mka_s_[A-Za-z0-9_-]{43}$/);
    expect(keyA).not.toBe(keyB);
  });

  it('fails startup in production if SCENARIO_AGENT_SECRET contains "change-me" when AGENT_RUNS_ENABLED is true', () => {
    expect(() => {
      parseEnv({
        NODE_ENV: 'production',
        PORT: '3000',
        DATABASE_URL: 'postgresql://dummy:5432/db',
        ACTION_TOKEN_SECRET: 'a'.repeat(32),
        ADMIN_API_KEY: 'b'.repeat(32),
        PAYPAL_BASE_URL: 'https://api-m.paypal.com',
        AGENT_RUNS_ENABLED: 'true',
        SCENARIO_AGENT_SECRET: 'change-me-default-secret-min-32-chars',
      });
    }).toThrow(/SCENARIO_AGENT_SECRET/);
  });

  it('the old predictable key gets 401 Unauthorized on a DB seeded with HMAC-derived key', async () => {
    const scenarioId = 'clean-work-log';
    const realHmacKey = getScenarioApiKey(scenarioId);
    const apiKeyHash = crypto.createHash('sha256').update(realHmacKey, 'utf8').digest('hex');

    await prisma.agentPolicy.create({
      data: {
        agentId: getScenarioAgentId(scenarioId),
        displayName: 'Scenario Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    // Old legacy predictable scheme under test
    const oldPrefix = ['mka', 'scenario'].join('_') + '_';
    const oldPredictableKey = `${oldPrefix}${scenarioId.replace(/[^a-zA-Z0-9]/g, '_')}_key32chars`;

    const res = await request(app)
      .post('/api/cases')
      .set('X-Agent-Key', oldPredictableKey)
      .send({
        recipientEmail: 'test@example.com',
        amount: '10.00',
        currency: 'USD',
        lineItems: [{ name: 'Test', quantity: 1, unitAmount: '10.00' }],
        intentSummary: 'Test',
        confidence: 0.95,
      });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('POST /api/agents is admin-only, returns no key or hash, and writes AGENT_POLICY_CREATED with no key material', async () => {
    const testAgentId = 'test-audit-agent';
    const testKey = 'mka_s_test_key_minimum_32_characters_long_12345';

    // 1. Without admin auth => 401
    const unauthRes = await request(app)
      .post('/api/agents')
      .send({
        agentId: testAgentId,
        displayName: 'Test Audit Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKey: testKey,
      });
    expect(unauthRes.status).toBe(401);

    // 2. With admin auth => 201
    const authRes = await request(app)
      .post('/api/agents')
      .set('Authorization', `Bearer ${env.ADMIN_API_KEY}`)
      .send({
        agentId: testAgentId,
        displayName: 'Test Audit Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKey: testKey,
      });
    expect(authRes.status).toBe(201);
    const returnedAgent = authRes.body.agent;

    // Verify returns NO key or hash
    expect(returnedAgent.agentId).toBe(testAgentId);
    expect(returnedAgent.apiKey).toBeUndefined();
    expect(returnedAgent.apiKeyHash).toBeUndefined();

    // Verify writes ledger entry AGENT_POLICY_CREATED with no key material
    const ledgerEntry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'AGENT_POLICY_CREATED' },
    });
    expect(ledgerEntry).not.toBeNull();
    const payload = ledgerEntry?.payloadJson as Record<string, unknown>;
    expect(payload.agentId).toBe(testAgentId);
    expect(payload.apiKey).toBeUndefined();
    expect(payload.apiKeyHash).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain(testKey);
  });
});
