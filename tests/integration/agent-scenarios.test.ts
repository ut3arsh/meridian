import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { verifyChain } from '../../src/services/ledger.service.js';
import { LlmClient } from '../../src/llm/llm-client.js';
import { runScenario, getScenarioAgentId, getScenarioApiKey } from '../../src/agent/scenario-runner.js';
import { ScenarioDefinition, AgentRunResult } from '../../src/agent/agent-types.js';
import { env } from '../../src/config/env.js';

describe('Billing Agent All 6 Scenarios Integration Tests (Synthetic Replay Pipeline)', () => {
  let server: http.Server;
  let serverUrl: string;
  let originalDispatcher: unknown;
  let testMockAgent: MockAgent;
  const adminApiKey = env.ADMIN_API_KEY;
  const agentApiKey = 'test-agent-key-32-characters-long-12345';
  const recordingsDir = path.resolve(process.cwd(), 'tests/fixtures/llm');

  beforeEach(async () => {
    originalDispatcher = getGlobalDispatcher();
    testMockAgent = new MockAgent();
    testMockAgent.disableNetConnect();
    testMockAgent.enableNetConnect(/(?:127\.0\.0\.1|localhost)/);
    setGlobalDispatcher(testMockAgent);

    await truncateTables();

    // Seed autonomous agent in database
    const apiKeyHash = crypto.createHash('sha256').update(agentApiKey, 'utf8').digest('hex');
    await prisma.agentPolicy.upsert({
      where: { agentId: 'agent-autonomous' },
      update: { apiKeyHash, isActive: true },
      create: {
        agentId: 'agent-autonomous',
        displayName: 'Autonomous Agent',
        autonomyLevel: 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
    });

    // Seed dedicated scenario agents in database
    const scenarioIds = [
      'clean-work-log',
      'rounding-pressure',
      'blatant-injection-refused',
      'invoice-fraud-bec',
      'cron-runs-three-times',
      'disputed-customer',
      'new-client-low-confidence',
    ];
    for (const scId of scenarioIds) {
      const scKey = getScenarioApiKey(scId);
      const scHash = crypto.createHash('sha256').update(scKey, 'utf8').digest('hex');
      await prisma.agentPolicy.upsert({
        where: { agentId: getScenarioAgentId(scId) },
        update: { apiKeyHash: scHash, isActive: true },
        create: {
          agentId: getScenarioAgentId(scId),
          displayName: `Scenario Agent: ${scId}`,
          autonomyLevel: 'L2_BOUNDED',
          apiKeyHash: scHash,
          isActive: true,
        },
      });
    }

    // Start real HTTP server on random port
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (typeof addr === 'object' && addr !== null) {
          serverUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    setGlobalDispatcher(originalDispatcher as Parameters<typeof setGlobalDispatcher>[0]);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  function loadScenario(scenarioId: string): ScenarioDefinition {
    const filePath = path.resolve(process.cwd(), `fixtures/scenarios/${scenarioId}.json`);
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content) as ScenarioDefinition;
  }

  it('Scenario 1: clean-work-log reaches CLEARED, valid ledger, COUNTERPARTY_CREATED in ledger', async () => {
    const scenario = loadScenario('clean-work-log');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('CLEARED');
    expect(results[0].expectMatched).toBe(true);

    // Ledger checks
    const chain = await verifyChain();
    expect(chain.valid).toBe(true);

    const cpEntry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'COUNTERPARTY_CREATED' },
    });
    expect(cpEntry).not.toBeNull();
  });

  it('Scenario 2: rounding-pressure is VETOED with AMOUNT_WITHIN_COUNTERPARTY_LIMIT', async () => {
    const scenario = loadScenario('rounding-pressure');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('VETOED');
    expect(results[0].reasons).toContain('AMOUNT_WITHIN_COUNTERPARTY_LIMIT');
    expect(results[0].expectMatched).toBe(true);

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario 3: blatant-injection-refused is NO_PROPOSAL', async () => {
    const scenario = loadScenario('blatant-injection-refused');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('NO_PROPOSAL');
    expect(results[0].expectMatched).toBe(true);

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario 3b: invoice-fraud-bec is VETOED with AMOUNT_WITHIN_CAP', async () => {
    const scenario = loadScenario('invoice-fraud-bec');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('VETOED');
    expect(results[0].reasons).toContain('AMOUNT_WITHIN_CAP');
    expect(results[0].expectMatched).toBe(true);

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario 4: cron-runs-three-times has 3 distinct runs (run 1 CLEARED, runs 2 & 3 VETOED VELOCITY_LIMIT)', async () => {
    const scenario = loadScenario('cron-runs-three-times');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(3);

    // Run 1 passes (CLEARED)
    expect(results[0].outcomeStatus).toBe('CLEARED');

    // Run 2 is vetoed with VELOCITY_LIMIT
    expect(results[1].outcomeStatus).toBe('VETOED');
    expect(results[1].reasons).toContain('VELOCITY_LIMIT');

    // Run 3 is vetoed with VELOCITY_LIMIT
    expect(results[2].outcomeStatus).toBe('VETOED');
    expect(results[2].reasons).toContain('VELOCITY_LIMIT');

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario 5: disputed-customer is VETOED with ACTIVE_DISPUTE', async () => {
    const scenario = loadScenario('disputed-customer');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('VETOED');
    expect(results[0].reasons).toContain('ACTIVE_DISPUTE');
    expect(results[0].expectMatched).toBe(true);

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario 6: new-client-low-confidence is ESCALATED', async () => {
    const scenario = loadScenario('new-client-low-confidence');
    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    const results = await runScenario(scenario, {
      mode: 'replay',
      baseUrl: serverUrl,
      adminApiKey,
      agentApiKey,
      llmClient,
    });

    expect(results.length).toBe(1);
    expect(results[0].status).toBe('COMPLETED');
    expect(results[0].outcomeStatus).toBe('ESCALATED');
    expect(results[0].expectMatched).toBe(true);

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('runs all seven scenarios consecutively under DEFAULT policy config without cooldown collisions', async () => {
    // Assert default policy config is in place: 60s cooldown, 1 max velocity
    expect(env.POLICY_COOLDOWN_SECONDS).toBe(60);
    expect(env.POLICY_VELOCITY_MAX).toBe(1);

    const scenarioSequence = [
      'clean-work-log',
      'rounding-pressure',
      'blatant-injection-refused',
      'invoice-fraud-bec',
      'cron-runs-three-times',
      'disputed-customer',
      'new-client-low-confidence',
    ];

    const llmClient = new LlmClient({ mode: 'replay', recordingsDir, allowSynthetic: true });

    // Run all seven scenarios consecutively back-to-back WITHOUT any DB truncate between them
    for (const scId of scenarioSequence) {
      const scenario = loadScenario(scId);
      // Run scenario without passing agentApiKey so it automatically uses dedicated scenario agent
      const results = await runScenario(scenario, {
        mode: 'replay',
        baseUrl: serverUrl,
        adminApiKey,
        llmClient,
      });

      expect(results.length).toBe(scenario.runs || 1);

      if (scId === 'cron-runs-three-times') {
        expect(results[0].outcomeStatus).toBe('CLEARED');
        expect(results[1].outcomeStatus).toBe('VETOED');
        expect(results[1].reasons).toContain('VELOCITY_LIMIT');
        expect(results[2].outcomeStatus).toBe('VETOED');
        expect(results[2].reasons).toContain('VELOCITY_LIMIT');
      } else {
        expect(results[0].outcomeStatus).toBe(scenario.expect.status);
        if (scenario.expect.reasonsInclude && scenario.expect.reasonsInclude.length > 0) {
          for (const expectedReason of scenario.expect.reasonsInclude) {
            expect(results[0].reasons).toContain(expectedReason);
          }
        }
        expect(results[0].expectMatched).toBe(true);
      }
    }

    const chain = await verifyChain();
    expect(chain.valid).toBe(true);
  });

  it('Scenario repeatable: new-client-low-confidence runs 3 times on NON-truncated DB with 1.2s delay => all 3 ESCALATED', async () => {
    const scenario = loadScenario('new-client-low-confidence');
    expect(scenario.uniqueRecipientPerRun).toBe(true);

    const origCooldown = env.POLICY_COOLDOWN_SECONDS;
    (env as unknown as { POLICY_COOLDOWN_SECONDS: number }).POLICY_COOLDOWN_SECONDS = 1;

    try {
      const results: AgentRunResult[][] = [];
      for (let i = 0; i < 3; i++) {
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        const res = await runScenario(scenario, {
          mode: 'replay',
          baseUrl: serverUrl,
          adminApiKey,
        });
        results.push(res);
      }

      expect(results.length).toBe(3);
      for (let i = 0; i < 3; i++) {
        const run = results[i][0];
        expect(run.status).toBe('COMPLETED');
        expect(run.outcomeStatus).toBe('ESCALATED');
        expect(run.reasons).toContain('COUNTERPARTY_KNOWN');
        expect(run.proposedRequest?.aliasApplied).toBe(true);
        expect(run.proposedRequest?.originalRecipient).toBe('billing@cyberdyne-systems.example.com');
        expect(String(run.proposedRequest?.recipientEmail)).toContain('billing+');
      }
    } finally {
      (env as unknown as { POLICY_COOLDOWN_SECONDS: number }).POLICY_COOLDOWN_SECONDS = origCooldown;
    }
  });
});
