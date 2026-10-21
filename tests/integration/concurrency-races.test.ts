import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';

describe('Concurrency Races and Deadlock Prevention Tests', () => {
  const app = createApp();

  async function seedAgent(agentId: string, autonomyLevel: 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED' = 'L2_BOUNDED') {
    const rawKey = `key-${agentId}-${Date.now()}-${Math.random()}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.create({
      data: {
        agentId,
        displayName: `Agent ${agentId}`,
        autonomyLevel,
        apiKeyHash,
        isActive: true,
      },
    });
    return { agentId, rawKey, autonomyLevel };
  }

  async function seedCounterparty(email: string) {
    return await prisma.counterparty.create({
      data: {
        email: email.toLowerCase(),
        name: `Client ${email}`,
        status: 'ACTIVE',
        hasActiveDispute: false,
      },
    });
  }

  beforeEach(async () => {
    await truncateTables();
  });

  async function runVelocityRace(): Promise<{ passedCount: number; vetoedVelocityCount: number }> {
    const recipientEmail = `target-recipient-${Date.now()}-${Math.random()}@example.com`;
    await seedCounterparty(recipientEmail);

    // 10 DISTINCT agents
    const agents = await Promise.all(
      Array.from({ length: 10 }, (_, i) => seedAgent(`race-vel-agent-${Date.now()}-${i}`, 'L2_BOUNDED'))
    );

    const promises = agents.map((agent, i) =>
      request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', `idemp-vel-race-${Date.now()}-${i}-${Math.random()}`)
        .send({
          recipientEmail,
          amount: '50.00',
          currency: 'USD',
          intentSummary: `Velocity race invoice ${i}`,
          confidence: 0.95,
          lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
        })
    );

    const responses = await Promise.all(promises);
    expect(responses).toHaveLength(10);

    let passedCount = 0;
    let vetoedVelocityCount = 0;

    for (const res of responses) {
      expect(res.status).toBe(201);
      const status = res.body.case.status;
      if (status === 'CLEARED' || status === 'ESCALATED') {
        passedCount++;
      } else if (status === 'VETOED' && res.body.decision.reasons.includes('VELOCITY_LIMIT')) {
        vetoedVelocityCount++;
      }
    }

    return { passedCount, vetoedVelocityCount };
  }

  async function runCooldownRace(): Promise<{ passedCount: number; vetoedCooldownCount: number }> {
    const agent = await seedAgent(`race-cooldown-agent-${Date.now()}-${Math.random()}`, 'L2_BOUNDED');

    // 10 DISTINCT recipients
    const recipients = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        seedCounterparty(`recipient-${Date.now()}-${i}-${Math.random()}@example.com`)
      )
    );

    const promises = recipients.map((cp, i) =>
      request(app)
        .post('/api/cases')
        .set('X-Agent-Key', agent.rawKey)
        .set('Idempotency-Key', `idemp-cool-race-${Date.now()}-${i}-${Math.random()}`)
        .send({
          recipientEmail: cp.email,
          amount: '50.00',
          currency: 'USD',
          intentSummary: `Cooldown race invoice ${i}`,
          confidence: 0.95,
          lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
        })
    );

    const responses = await Promise.all(promises);
    expect(responses).toHaveLength(10);

    let passedCount = 0;
    let vetoedCooldownCount = 0;

    for (const res of responses) {
      expect(res.status).toBe(201);
      const status = res.body.case.status;
      if (status === 'CLEARED' || status === 'ESCALATED') {
        passedCount++;
      } else if (status === 'VETOED' && res.body.decision.reasons.includes('AGENT_COOLDOWN')) {
        vetoedCooldownCount++;
      }
    }

    return { passedCount, vetoedCooldownCount };
  }

  it('VELOCITY RACE: 10 concurrent POST /api/cases to SAME recipient from 10 DISTINCT agents => exactly 1 passes, 9 VETOED VELOCITY_LIMIT', async () => {
    const { passedCount, vetoedVelocityCount } = await runVelocityRace();
    expect(passedCount).toBe(1);
    expect(vetoedVelocityCount).toBe(9);
  });

  it('COOLDOWN RACE: 10 concurrent requests from ONE agent to 10 distinct recipients => exactly 1 passes, 9 VETOED AGENT_COOLDOWN', async () => {
    const { passedCount, vetoedCooldownCount } = await runCooldownRace();
    expect(passedCount).toBe(1);
    expect(vetoedCooldownCount).toBe(9);
  });

  it('DEADLOCK CHECK: runs both race tests 5 times in a loop with zero timeouts or deadlocks', async () => {
    for (let iteration = 1; iteration <= 5; iteration++) {
      const velResult = await runVelocityRace();
      expect(velResult.passedCount).toBe(1);
      expect(velResult.vetoedVelocityCount).toBe(9);

      const coolResult = await runCooldownRace();
      expect(coolResult.passedCount).toBe(1);
      expect(coolResult.vetoedCooldownCount).toBe(9);
    }
  }, 60000);
});
