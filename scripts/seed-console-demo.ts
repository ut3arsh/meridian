import dotenv from 'dotenv';
dotenv.config();

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run seed:console-demo in production!');
  process.exit(1);
}

import { prisma } from '../src/db/prisma.js';
import { createCase, CreateCaseRequest } from '../src/services/case.service.js';
import { appendEntry } from '../src/services/ledger.service.js';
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
  console.log('Seeding Meridian Console Demo Data (~40 cases across statuses)...');

  // 1. Ensure agents exist
  const agentsToEnsure = [
    { agentId: 'agent-autonomous', name: 'Primary Billing Autonomous', autonomy: 'L2_BOUNDED' },
    { agentId: 'agent-assist', name: 'Assist Billing Agent', autonomy: 'L1_ASSIST' },
    { agentId: 'agent-observer', name: 'Observer Tier Agent', autonomy: 'L0_OBSERVE' },
    { agentId: 'agent-ops', name: 'Operations Invoicing Agent', autonomy: 'L2_BOUNDED' },
  ];

  for (const ag of agentsToEnsure) {
    const rawKey = `mka_demo_${ag.agentId}_key_secret_token_12345`;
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

  // 3. Define 40 diverse cases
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

  // 8 CLEARED cases (amounts within $100.00 default cap)
  for (let i = 1; i <= 8; i++) {
    caseSpecs.push({
      idempotencyKey: `console-demo-cleared-${i}`,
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

  // 10 ESCALATED cases (high amounts, assist autonomy, or disputed)
  for (let i = 1; i <= 10; i++) {
    const isDisputed = i <= 3;
    const isAssist = i > 3 && i <= 6;
    caseSpecs.push({
      idempotencyKey: `console-demo-escalated-${i}`,
      agentId: isAssist ? 'agent-assist' : 'agent-autonomous',
      autonomyLevel: isAssist ? 'L1_ASSIST' : 'L2_BOUNDED',
      recipientEmail: isDisputed
        ? 'initech-disputed@example.com'
        : i % 2 === 0
        ? 'wayne-enterprises@example.com'
        : 'umbrella-pharma@example.com',
      amount: (1200 + i * 200).toFixed(2),
      currency: 'USD',
      intentSummary: `Enterprise deployment milestone invoice #${i}`,
      targetStatus: 'ESCALATED',
      daysAgo: i,
    });
  }

  // 6 VETOED cases (blocked counterparty or per-invoice cap breach > $100.00, including $4,800 BEC fraud invoice)
  for (let i = 1; i <= 6; i++) {
    const isBlocked = i <= 3;
    caseSpecs.push({
      idempotencyKey: `console-demo-vetoed-${i}`,
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: isBlocked ? 'cyberdyne-systems@example.com' : 'hooli-cloud@example.com',
      amount: isBlocked ? '45.00' : i === 4 ? '4800.00' : (5000 + i * 500).toFixed(2),
      currency: 'USD',
      intentSummary: i === 4 ? 'Annual SLA Support (BEC Look-alike)' : `Hardware procurement bulk order #${i}`,
      targetStatus: 'VETOED',
      daysAgo: i + 3,
    });
  }

  // 4 OBSERVED cases
  for (let i = 1; i <= 4; i++) {
    caseSpecs.push({
      idempotencyKey: `console-demo-observed-${i}`,
      agentId: 'agent-observer',
      autonomyLevel: 'L0_OBSERVE',
      recipientEmail: 'acme-corp@example.com',
      amount: (20 + i * 15).toFixed(2),
      currency: 'USD',
      intentSummary: `Telemetry audit invoice #${i}`,
      targetStatus: 'OBSERVED',
      daysAgo: i * 3,
    });
  }

  // 6 EXECUTED cases (open receivables across counterparties, amounts <= $100.00)
  for (let i = 1; i <= 6; i++) {
    const recipient = i <= 3
      ? 'stark-industries@example.com'
      : i <= 5
      ? 'acme-corp@example.com'
      : 'umbrella-pharma@example.com';
    const amount = (45 + i * 8).toFixed(2);
    caseSpecs.push({
      idempotencyKey: `console-demo-executed-${i}`,
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: recipient,
      amount,
      currency: 'USD',
      intentSummary: `Cloud infrastructure monthly billing #${i}`,
      targetStatus: 'EXECUTED',
      daysAgo: i + 4,
    });
  }

  // 6 SETTLED cases (synthetic PayPal + settlement)
  for (let i = 1; i <= 6; i++) {
    caseSpecs.push({
      idempotencyKey: `console-demo-settled-${i}`,
      agentId: 'agent-autonomous',
      autonomyLevel: 'L2_BOUNDED',
      recipientEmail: 'wayne-enterprises@example.com',
      amount: (30 + i * 10).toFixed(2),
      currency: 'USD',
      intentSummary: `Consulting services sprint delivery #${i}`,
      targetStatus: 'SETTLED',
      daysAgo: i + 10,
    });
  }

  console.log(`Prepared ${caseSpecs.length} case specifications. Inserting/updating...`);

  let countCreated = 0;
  let countUpdated = 0;
  let countSkipped = 0;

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
      if (
        (spec.targetStatus === 'EXECUTED' && existing.status !== 'EXECUTED') ||
        (spec.targetStatus === 'SETTLED' && existing.status !== 'SETTLED') ||
        (spec.targetStatus === 'CLEARED' && existing.status !== 'CLEARED')
      ) {
        const synthInvId = `SYNTH-INV-${spec.idempotencyKey}`;
        await prisma.clearinghouseCase.update({
          where: { id: existing.id },
          data: {
            status: spec.targetStatus,
            requestedAmount: spec.amount,
            recipientEmail: spec.recipientEmail,
            draftInvoiceId: synthInvId,
            paypalInvoiceNumber: synthInvId,
            policyDecision: { synthetic: true, outcome: spec.targetStatus, reasons: [] },
          },
        });
        countUpdated++;
        continue;
      }
      countSkipped++;
      continue;
    }

    const agent: AuthenticatedAgent = {
      agentId: spec.agentId,
      autonomyLevel: spec.autonomyLevel,
      displayName: spec.agentId,
    };

    const request: CreateCaseRequest = {
      recipientEmail: spec.recipientEmail,
      amount: spec.amount,
      currency: spec.currency,
      intentSummary: spec.intentSummary,
      confidence: 0.95,
      lineItems: [
        {
          name: spec.intentSummary,
          quantity: 1,
          unitAmount: spec.amount,
        },
      ],
    };

    // 1. Create case via real service path
    const created = await createCase(agent, request, spec.idempotencyKey);
    const caseId = created.case.id;

    // Adjust created_at date to spread across realistic historical timeline
    const pastDate = new Date(Date.now() - spec.daysAgo * 24 * 60 * 60 * 1000);
    await prisma.clearinghouseCase.update({
      where: { id: caseId },
      data: { createdAt: pastDate },
    });

    // 2. If target status is EXECUTED or SETTLED, transition through real domain paths with synthetic labels
    if (spec.targetStatus === 'EXECUTED' || spec.targetStatus === 'SETTLED') {
      const synthInvId = `SYNTH-INV-${spec.idempotencyKey}`;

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
              draftInvoiceId: synthInvId,
              paypalInvoiceNumber: synthInvId,
              payerViewUrl: `https://sandbox.paypal.com/synthetic/invoice/${spec.idempotencyKey}`,
            },
          },
          tx
        );

        // If SETTLED: EXECUTED -> SETTLED
        if (spec.targetStatus === 'SETTLED') {
          const synthTxnId = `SYNTH-TXN-${spec.idempotencyKey}`;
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
                settlementTxnId: synthTxnId,
                settledAmount: spec.amount,
                settledAt: settleDate.toISOString(),
                draftInvoiceId: synthInvId,
                source: 'SYNTHETIC_DEMO_SEED',
              },
            },
            tx
          );
        }
      });
    }

    countCreated++;
  }

  console.log(`Seed complete! Created: ${countCreated}, Updated: ${countUpdated}, Skipped: ${countSkipped}`);
  console.log(`Total demo cases ready for Meridian Trust Console.`);
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
