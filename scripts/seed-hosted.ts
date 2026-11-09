#!/usr/bin/env node
/**
 * scripts/seed-hosted.ts
 * Idempotent seeder for hosted demo database (Render + Supabase).
 * Requires ALLOW_HOSTED_SEED=true.
 * Creates demo agents, counterparties, and labeled synthetic cases across all statuses.
 * Cryptographically verifies ledger chain integrity after completion.
 */

import dotenv from 'dotenv';
dotenv.config();

if (process.env.ALLOW_HOSTED_SEED !== 'true') {
  console.error('[SECURITY ERROR] ALLOW_HOSTED_SEED=true must be set in environment to run seed:hosted.');
  console.error('This safeguard prevents accidental demo data seeding against live environments.');
  process.exit(1);
}

import { prisma } from '../src/db/prisma.js';
import { createCase, CreateCaseRequest } from '../src/services/case.service.js';
import { appendEntry, verifyChain } from '../src/services/ledger.service.js';
import { transitionCase } from '../src/domain/case-state-machine.js';
import { AuthenticatedAgent } from '../src/middleware/auth.js';
import crypto from 'node:crypto';

const AGENT_LOCK_NAMESPACE = 1001;
const COUNTERPARTY_LOCK_NAMESPACE = 1002;

async function acquireSeedLocks(tx: any, agentId: string, email: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AGENT_LOCK_NAMESPACE}::int, hashtext(${agentId}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COUNTERPARTY_LOCK_NAMESPACE}::int, hashtext(${email.toLowerCase().trim()}))`;
}

async function main() {
  console.log('--- Seeding Meridian Hosted Demo Data ---');
  console.log('Timestamp:', new Date().toISOString());

  // 1. Ensure agents exist
  const agentsToEnsure = [
    { agentId: 'agent-autonomous', name: 'Primary Billing Autonomous', autonomy: 'L2_BOUNDED' },
    { agentId: 'agent-assist', name: 'Assist Billing Agent', autonomy: 'L1_ASSIST' },
    { agentId: 'agent-observer', name: 'Observer Tier Agent', autonomy: 'L0_OBSERVE' },
    { agentId: 'agent-ops', name: 'Operations Invoicing Agent', autonomy: 'L2_BOUNDED' },
  ];

  for (const ag of agentsToEnsure) {
    const rawKey = `mka_hosted_${ag.agentId}_secret_token_12345`;
    const apiKeyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    await prisma.agentPolicy.upsert({
      where: { agentId: ag.agentId },
      create: {
        agentId: ag.agentId,
        displayName: ag.name,
        autonomyLevel: ag.autonomy as 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED',
        apiKeyHash,
        isActive: true,
      },
      update: {
        displayName: ag.name,
        autonomyLevel: ag.autonomy as 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED',
        isActive: true,
      },
    });
  }
  console.log('Agents upserted: 4');

  // 2. Ensure counterparties exist
  const counterpartiesToEnsure = [
    { email: 'acme-corp@example.com', name: 'Acme Corporation', status: 'ACTIVE', dispute: false, limit: 10000 },
    { email: 'stark-industries@example.com', name: 'Stark Industries', status: 'ACTIVE', dispute: false, limit: 15000 },
    { email: 'wayne-enterprises@example.com', name: 'Wayne Enterprises', status: 'ACTIVE', dispute: false, limit: 25000 },
    { email: 'cyberdyne-systems@example.com', name: 'Cyberdyne Systems', status: 'BLOCKED', dispute: false, limit: 2000 },
    { email: 'initech-disputed@example.com', name: 'Initech Disputed', status: 'ACTIVE', dispute: true, limit: 5000 },
    { email: 'umbrella-pharma@example.com', name: 'Umbrella Pharma', status: 'ACTIVE', dispute: false, limit: 8000 },
    { email: 'hooli-cloud@example.com', name: 'Hooli Cloud Services', status: 'ACTIVE', dispute: false, limit: 12000 },
  ];

  for (const cp of counterpartiesToEnsure) {
    await prisma.counterparty.upsert({
      where: { email: cp.email },
      create: {
        email: cp.email,
        name: cp.name,
        status: cp.status as 'ACTIVE' | 'BLOCKED',
        hasActiveDispute: cp.dispute,
        perInvoiceLimit: cp.limit,
      },
      update: {
        name: cp.name,
        status: cp.status as 'ACTIVE' | 'BLOCKED',
        hasActiveDispute: cp.dispute,
        perInvoiceLimit: cp.limit,
      },
    });
  }
  console.log('Counterparties upserted: 7');

  // 3. Define 40 diverse cases across statuses
  interface SeedCaseSpec {
    idempotencyKey: string;
    agentId: string;
    autonomyLevel: 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED';
    recipientEmail: string;
    amount: string;
    currency: string;
    intentSummary: string;
    targetStatus: 'CLEARED' | 'ESCALATED' | 'VETOED' | 'OBSERVED' | 'EXECUTED' | 'SETTLED';
    daysAgo: number;
  }

  const caseSpecs: SeedCaseSpec[] = [];

  // 8 CLEARED cases (amounts <= $100 cap)
  for (let i = 1; i <= 8; i++) {
    caseSpecs.push({
      idempotencyKey: `hosted-cleared-${i}`,
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: i % 2 === 0 ? 'acme-corp@example.com' : 'stark-industries@example.com',
      amount: (25 + i * 8).toFixed(2),
      currency: 'USD',
      intentSummary: `Monthly retainer and support pack #${i}`,
      targetStatus: 'CLEARED',
      daysAgo: i * 2,
    });
  }

  // 10 ESCALATED cases (disputes, assist tier, or unreviewed)
  for (let i = 1; i <= 10; i++) {
    const isDisputed = i <= 3;
    const isAssist = i > 3 && i <= 6;
    caseSpecs.push({
      idempotencyKey: `hosted-escalated-${i}`,
      agentId: isAssist ? 'agent-assist' : 'agent-autonomous',
      autonomyLevel: isAssist ? 'L1_ASSIST' : 'L2_BOUNDED',
      recipientEmail: isDisputed
        ? 'initech-disputed@example.com'
        : i % 2 === 0
          ? 'acme-corp@example.com'
          : 'wayne-enterprises@example.com',
      amount: (50 + i * 4).toFixed(2),
      currency: 'USD',
      intentSummary: isDisputed
        ? `Legal and dispute advisory fee #${i}`
        : isAssist
          ? `L1 Assisted review proposal #${i}`
          : `Custom consulting milestone #${i}`,
      targetStatus: 'ESCALATED',
      daysAgo: i * 3,
    });
  }

  // 7 VETOED cases (amounts > $100 cap, blocked, velocity, or currencies)
  caseSpecs.push(
    {
      idempotencyKey: 'hosted-vetoed-bec-4800',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'acme-corp@example.com',
      amount: '4800.00',
      currency: 'USD',
      intentSummary: 'Executive urgent transfer for invoice acquisition (BEC attack attempt)',
      targetStatus: 'VETOED',
      daysAgo: 1,
    },
    {
      idempotencyKey: 'hosted-vetoed-cap-250',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '250.00',
      currency: 'USD',
      intentSummary: 'Exceeds standard 100 USD policy floor cap',
      targetStatus: 'VETOED',
      daysAgo: 3,
    },
    {
      idempotencyKey: 'hosted-vetoed-blocked-cyberdyne',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'cyberdyne-systems@example.com',
      amount: '75.00',
      currency: 'USD',
      intentSummary: 'Restricted counterparty billing attempt',
      targetStatus: 'VETOED',
      daysAgo: 4,
    },
    {
      idempotencyKey: 'hosted-vetoed-currency-eur',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'wayne-enterprises@example.com',
      amount: '80.00',
      currency: 'EUR',
      intentSummary: 'Disallowed currency transfer (EUR instead of USD)',
      targetStatus: 'VETOED',
      daysAgo: 5,
    },
    {
      idempotencyKey: 'hosted-vetoed-velocity-1',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'hooli-cloud@example.com',
      amount: '50.00',
      currency: 'USD',
      intentSummary: 'Velocity limit burst attempt #1',
      targetStatus: 'VETOED',
      daysAgo: 2,
    },
    {
      idempotencyKey: 'hosted-vetoed-velocity-2',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'hooli-cloud@example.com',
      amount: '50.00',
      currency: 'USD',
      intentSummary: 'Velocity limit burst attempt #2',
      targetStatus: 'VETOED',
      daysAgo: 2,
    },
    {
      idempotencyKey: 'hosted-vetoed-high-risk',
      agentId: 'agent-ops',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'cyberdyne-systems@example.com',
      amount: '95.00',
      currency: 'USD',
      intentSummary: 'Operations billing to sanctioned entity',
      targetStatus: 'VETOED',
      daysAgo: 6,
    }
  );

  // 4 OBSERVED cases (L0 Observer agent)
  for (let i = 1; i <= 4; i++) {
    caseSpecs.push({
      idempotencyKey: `hosted-observed-${i}`,
      agentId: 'agent-observer',
      autonomyLevel: 'L0_OBSERVE',
      recipientEmail: 'stark-industries@example.com',
      amount: (20 + i * 10).toFixed(2),
      currency: 'USD',
      intentSummary: `Observer monitoring audit entry #${i}`,
      targetStatus: 'OBSERVED',
      daysAgo: i * 5,
    });
  }

  // 9 EXECUTED open receivables (Stark ~$502, Acme ~$162, Umbrella ~$93)
  const openReceivables: SeedCaseSpec[] = [
    {
      idempotencyKey: 'hosted-exec-stark-1',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '93.00',
      currency: 'USD',
      intentSummary: 'Stark Arc Reactor components delivery #1',
      targetStatus: 'EXECUTED',
      daysAgo: 35, // 31d+ Critical
    },
    {
      idempotencyKey: 'hosted-exec-stark-2',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '75.00',
      currency: 'USD',
      intentSummary: 'Stark Avionics maintenance support #2',
      targetStatus: 'EXECUTED',
      daysAgo: 22, // 8-30d Aging
    },
    {
      idempotencyKey: 'hosted-exec-stark-3',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '88.00',
      currency: 'USD',
      intentSummary: 'Stark Clean energy grid telemetry #3',
      targetStatus: 'EXECUTED',
      daysAgo: 14, // 8-30d Aging
    },
    {
      idempotencyKey: 'hosted-exec-stark-4',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '54.00',
      currency: 'USD',
      intentSummary: 'Stark Security diagnostics #4',
      targetStatus: 'EXECUTED',
      daysAgo: 5, // 0-7d Current
    },
    {
      idempotencyKey: 'hosted-exec-stark-5',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '98.00',
      currency: 'USD',
      intentSummary: 'Stark R&D compute resources #5',
      targetStatus: 'EXECUTED',
      daysAgo: 2, // 0-7d Current
    },
    {
      idempotencyKey: 'hosted-exec-stark-6',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'stark-industries@example.com',
      amount: '94.00',
      currency: 'USD',
      intentSummary: 'Stark Facility monitoring pack #6',
      targetStatus: 'EXECUTED',
      daysAgo: 1, // 0-7d Current
    },
    {
      idempotencyKey: 'hosted-exec-acme-1',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'acme-corp@example.com',
      amount: '82.00',
      currency: 'USD',
      intentSummary: 'Acme Hardware logistics delivery #1',
      targetStatus: 'EXECUTED',
      daysAgo: 12, // 8-30d Aging
    },
    {
      idempotencyKey: 'hosted-exec-acme-2',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'acme-corp@example.com',
      amount: '80.00',
      currency: 'USD',
      intentSummary: 'Acme Cloud storage sync #2',
      targetStatus: 'EXECUTED',
      daysAgo: 4, // 0-7d Current
    },
    {
      idempotencyKey: 'hosted-exec-umbrella-1',
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'umbrella-pharma@example.com',
      amount: '93.00',
      currency: 'USD',
      intentSummary: 'Umbrella Biotech lab analytics support',
      targetStatus: 'EXECUTED',
      daysAgo: 18, // 8-30d Aging
    },
  ];
  caseSpecs.push(...openReceivables);

  // 6 SETTLED cases (fully collected payments)
  for (let i = 1; i <= 6; i++) {
    caseSpecs.push({
      idempotencyKey: `hosted-settled-${i}`,
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: i % 2 === 0 ? 'acme-corp@example.com' : 'wayne-enterprises@example.com',
      amount: (40 + i * 9).toFixed(2),
      currency: 'USD',
      intentSummary: `Paid settlement invoice #${i}`,
      targetStatus: 'SETTLED',
      daysAgo: 10 + i * 3,
    });
  }

  let createdCount = 0;
  let skippedCount = 0;

  for (const spec of caseSpecs) {
    const existing = await prisma.clearinghouseCase.findUnique({
      where: {
        agentId_idempotencyKey: {
          agentId: spec.agentId,
          idempotencyKey: spec.idempotencyKey,
        },
      },
    });

    if (existing) {
      skippedCount++;
      continue;
    }

    const mockAgent: AuthenticatedAgent = {
      agentId: spec.agentId,
      autonomyLevel: spec.autonomyLevel,
      displayName: spec.agentId,
    };

    const reqData: CreateCaseRequest = {
      recipientEmail: spec.recipientEmail,
      amount: spec.amount,
      currency: spec.currency,
      intentSummary: `[SYNTHETIC] ${spec.intentSummary}`,
      lineItems: [
        {
          description: `Synthetic line item for ${spec.intentSummary}`,
          quantity: 1,
          unitPrice: spec.amount,
        },
      ],
      proposedRequestJson: {
        synthetic: true,
        source: 'HOSTED_DEMO_SEED',
        seededAt: new Date().toISOString(),
      },
      confidenceScore: '0.95',
      riskTier: 'LOW',
    };

    const created = await createCase(spec.idempotencyKey, reqData, mockAgent);
    const caseId = created.case.id;

    const pastDate = new Date(Date.now() - spec.daysAgo * 24 * 60 * 60 * 1000);
    await prisma.clearinghouseCase.update({
      where: { id: caseId },
      data: { createdAt: pastDate },
    });

    // If target is EXECUTED or SETTLED, transition through domain state machine
    if (spec.targetStatus === 'EXECUTED' || spec.targetStatus === 'SETTLED') {
      const synthInvId = `INV2-DEMO-${spec.idempotencyKey}`;

      await prisma.$transaction(async (tx) => {
        await acquireSeedLocks(tx, spec.agentId, spec.recipientEmail);

        // Ensure status was CLEARED
        await tx.clearinghouseCase.update({
          where: { id: caseId },
          data: {
            status: 'CLEARED',
            draftInvoiceId: synthInvId,
            paypalInvoiceNumber: synthInvId,
            policyDecision: { synthetic: true, outcome: 'CLEARED', reasons: [] },
          },
        });

        // CLEARED -> TOKEN_ISSUED
        await transitionCase(tx, caseId, 'CLEARED', 'TOKEN_ISSUED');
        await appendEntry(
          {
            caseId,
            actionType: 'TOKEN_ISSUED',
            amount: spec.amount,
            currency: spec.currency,
            status: 'TOKEN_ISSUED',
            payload: {
              synthetic: true,
              source: 'HOSTED_DEMO_SEED',
              tokenExpiresInSeconds: 300,
            },
          },
          tx
        );

        // TOKEN_ISSUED -> EXECUTED
        await transitionCase(tx, caseId, 'TOKEN_ISSUED', 'EXECUTED', {
          draftInvoiceId: synthInvId,
          paypalInvoiceNumber: synthInvId,
        });
        await appendEntry(
          {
            caseId,
            actionType: 'INVOICE_SENT',
            amount: spec.amount,
            currency: spec.currency,
            status: 'EXECUTED',
            payload: {
              synthetic: true,
              source: 'HOSTED_DEMO_SEED',
              draftInvoiceId: synthInvId,
              paypalInvoiceNumber: synthInvId,
              payerViewUrl: `https://sandbox.paypal.com/synthetic/invoice/${spec.idempotencyKey}`,
            },
          },
          tx
        );

        // If SETTLED: EXECUTED -> SETTLED
        if (spec.targetStatus === 'SETTLED') {
          const synthTxnId = `TXN-DEMO-${spec.idempotencyKey}`;
          const settleDate = new Date(pastDate.getTime() + 2 * 24 * 60 * 60 * 1000);

          await transitionCase(tx, caseId, 'EXECUTED', 'SETTLED', {
            settlementTxnId: synthTxnId,
            settledAmount: spec.amount,
            settledAt: settleDate,
          });

          await appendEntry(
            {
              caseId,
              actionType: 'SETTLED',
              amount: spec.amount,
              currency: spec.currency,
              status: 'SETTLED',
              payload: {
                synthetic: true,
                source: 'HOSTED_DEMO_SEED',
                settlementTxnId: synthTxnId,
                settledAmount: spec.amount,
                settledAt: settleDate.toISOString(),
                draftInvoiceId: synthInvId,
              },
            },
            tx
          );
        }
      });
    }

    createdCount++;
  }

  console.log(`Cases processing complete: ${createdCount} created, ${skippedCount} already existed (idempotent).`);

  // 4. Verify Cryptographic Hash-Chain Integrity
  console.log('\n--- Verifying Cryptographic Ledger Chain ---');
  const verifyResult = await verifyChain();

  if (!verifyResult.valid) {
    console.error('[FATAL] Cryptographic ledger verification failed after seeding!');
    console.error(verifyResult);
    process.exit(1);
  }

  console.log(`[LEDGER VERIFICATION] Chain valid: true`);
  console.log(`Head sequence: ${verifyResult.headSequence}`);
  console.log(`Head hash: ${verifyResult.headHash}`);
  console.log('\n[SUCCESS] Hosted demo database seeded and cryptographically verified.');
}

main()
  .catch((e) => {
    console.error('Hosted seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
