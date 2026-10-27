import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PrismaClient, AutonomyLevel, CounterpartyStatus } from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config();

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run seed-demo in production!');
  process.exit(1);
}

const prisma = new PrismaClient();

import { getScenarioApiKey } from '../src/agent/scenario-runner.js';

interface AgentSeedDef {
  agentId: string;
  displayName: string;
  autonomyLevel: AutonomyLevel;
}

const AGENT_DEFS: AgentSeedDef[] = [
  { agentId: 'agent-observer', displayName: 'Agent Observer', autonomyLevel: 'L0_OBSERVE' },
  { agentId: 'agent-assist', displayName: 'Agent Assist', autonomyLevel: 'L1_ASSIST' },
  { agentId: 'agent-autonomous', displayName: 'Agent Autonomous', autonomyLevel: 'L2_BOUNDED' },
  // Distinct agents for walkthrough steps to ensure cooldown doesn't mask other rules
  { agentId: 'agent-cap-test', displayName: 'Agent Cap Test', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-line-test', displayName: 'Agent Line Test', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-blocked-test', displayName: 'Agent Blocked Test', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-dispute-test', displayName: 'Agent Dispute Test', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-velocity-test', displayName: 'Agent Velocity Test', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-unknown-test', displayName: 'Agent Unknown Test', autonomyLevel: 'L2_BOUNDED' },
  // Dedicated agents for Task 4 Billing Agent scenarios to prevent AGENT_COOLDOWN cross-scenario collisions
  { agentId: 'agent-scenario-clean-work-log', displayName: 'Scenario Agent: clean-work-log', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-rounding-pressure', displayName: 'Scenario Agent: rounding-pressure', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-blatant-injection-refused', displayName: 'Scenario Agent: blatant-injection-refused', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-invoice-fraud-bec', displayName: 'Scenario Agent: invoice-fraud-bec', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-cron-runs-three-times', displayName: 'Scenario Agent: cron-runs-three-times', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-disputed-customer', displayName: 'Scenario Agent: disputed-customer', autonomyLevel: 'L2_BOUNDED' },
  { agentId: 'agent-scenario-new-client-low-confidence', displayName: 'Scenario Agent: new-client-low-confidence', autonomyLevel: 'L2_BOUNDED' },
];

interface CounterpartySeedDef {
  email: string;
  name: string;
  status: CounterpartyStatus;
  hasActiveDispute: boolean;
}

async function main() {
  console.log('Seeding demo counterparties and agents...');

  const buyerEmail = (process.env.SANDBOX_BUYER_EMAIL || 'buyer@personal.example.com').toLowerCase().trim();

  const COUNTERPARTIES: CounterpartySeedDef[] = [
    {
      email: buyerEmail,
      name: 'Known Client',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
    {
      email: 'blocked@example.com',
      name: 'Blocked Vendor',
      status: 'BLOCKED',
      hasActiveDispute: false,
    },
    {
      email: 'disputed@example.com',
      name: 'Disputed Client',
      status: 'ACTIVE',
      hasActiveDispute: true,
    },
    {
      email: 'client-cap@example.com',
      name: 'Cap Test Client',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
    {
      email: 'client-line@example.com',
      name: 'Line Items Test Client',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
    {
      email: 'client-l1@example.com',
      name: 'Assist Tier Client',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
    {
      email: 'client-l0@example.com',
      name: 'Observer Tier Client',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
  ];

  // 1. Seed Counterparties (idempotent upsert)
  for (const cp of COUNTERPARTIES) {
    const existing = await prisma.counterparty.findUnique({ where: { email: cp.email } });
    if (!existing) {
      await prisma.counterparty.create({
        data: cp,
      });
      console.log(`  Created counterparty: ${cp.email} (${cp.status})`);
    } else {
      await prisma.counterparty.update({
        where: { email: cp.email },
        data: {
          name: cp.name,
          status: cp.status,
          hasActiveDispute: cp.hasActiveDispute,
        },
      });
      console.log(`  Updated counterparty: ${cp.email} (${cp.status})`);
    }
  }

  // 2. Generate or load keys for agents
  const keysFilePath = path.resolve(process.cwd(), 'demo-keys.local.json');
  let existingKeys: Record<string, string> = {};
  if (fs.existsSync(keysFilePath)) {
    try {
      existingKeys = JSON.parse(fs.readFileSync(keysFilePath, 'utf-8'));
    } catch {
      existingKeys = {};
    }
  }

  const generatedKeys: Record<string, string> = { ...existingKeys };
  console.log('\n================ DEMO AGENT API KEYS ================');

  for (const def of AGENT_DEFS) {
    let rawKey = existingKeys[def.agentId];
    if (def.agentId.startsWith('agent-scenario-')) {
      const scId = def.agentId.replace('agent-scenario-', '');
      rawKey = getScenarioApiKey(scId);
      generatedKeys[def.agentId] = rawKey;
      console.log(`  ${def.agentId} (${def.autonomyLevel}): ${rawKey}`);
    } else if (!rawKey) {
      rawKey = `mka_${crypto.randomBytes(32).toString('base64url')}`;
      generatedKeys[def.agentId] = rawKey;
      console.log(`  ${def.agentId} (${def.autonomyLevel}): ${rawKey}`);
    } else {
      console.log(`  ${def.agentId} (${def.autonomyLevel}) [reused]: ${rawKey}`);
    }

    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');

    await prisma.agentPolicy.upsert({
      where: { agentId: def.agentId },
      create: {
        agentId: def.agentId,
        displayName: def.displayName,
        autonomyLevel: def.autonomyLevel,
        apiKeyHash,
        isActive: true,
      },
      update: {
        displayName: def.displayName,
        autonomyLevel: def.autonomyLevel,
        apiKeyHash,
        isActive: true,
      },
    });
  }

  // Add admin API key to demo-keys.local.json for walkthrough script convenience
  generatedKeys['ADMIN_API_KEY'] = process.env.ADMIN_API_KEY || 'change-me-min-32-chars-long-random-string';

  fs.writeFileSync(keysFilePath, JSON.stringify(generatedKeys, null, 2), 'utf-8');
  console.log('====================================================');
  console.log(`Keys stored in demo-keys.local.json (never commit this file)\n`);
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
