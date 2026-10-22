import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();

import { prisma } from '../src/db/prisma.js';

interface TableRow {
  step: string;
  requestSummary: string;
  status: string;
  reasons: string;
}

async function isServerRunning(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${port}/health`, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  const baseUrl = `http://localhost:${port}`;

  let server: http.Server | null = null;
  const running = await isServerRunning(port);
  if (!running) {
    console.log(`HTTP server not detected on port ${port}. Starting in-process server...`);
    const { createApp } = await import('../src/app.js');
    const app = createApp();
    server = app.listen(port);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Load demo keys
  const keysFilePath = path.resolve(process.cwd(), 'demo-keys.local.json');
  if (!fs.existsSync(keysFilePath)) {
    console.error('demo-keys.local.json not found! Please run `npm run seed:demo` first.');
    if (server) server.close();
    process.exit(1);
  }

  const keys = JSON.parse(fs.readFileSync(keysFilePath, 'utf-8'));
  const adminKey = keys['ADMIN_API_KEY'] || process.env.ADMIN_API_KEY || 'change-me-min-32-chars-long-random-string';

  const resultsTable: TableRow[] = [];

  interface ApiResponse {
    case?: { id?: string; status?: string };
    decision?: { reasons?: string[]; wouldHaveBeen?: string };
    [key: string]: unknown;
  }

  async function postCase(agentKey: string, idempotencyKey: string, body: unknown) {
    const res = await fetch(`${baseUrl}/api/cases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Key': agentKey,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as ApiResponse;
    return { status: res.status, data: json };
  }

  async function approveCase(caseId: string, body: unknown) {
    const res = await fetch(`${baseUrl}/api/cases/${caseId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as ApiResponse;
    return { status: res.status, data: json };
  }

  async function registerActiveClient(email: string, name: string) {
    await fetch(`${baseUrl}/api/counterparties`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({
        email,
        name,
        status: 'ACTIVE',
        hasActiveDispute: false,
      }),
    });
  }

  const timestamp = Date.now();

  async function createRunAgent(prefix: string, autonomyLevel: 'L0_OBSERVE' | 'L1_ASSIST' | 'L2_BOUNDED') {
    const agentId = `${prefix}-${timestamp}`;
    const rawKey = `mka_${crypto.randomBytes(32).toString('base64url')}`;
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
    return rawKey;
  }

  // Create isolated agents per run so back-to-back runs are never masked by prior runs' cooldown
  const agentHappyPath = await createRunAgent('run-auto', 'L2_BOUNDED');
  const agentCap = await createRunAgent('run-cap', 'L2_BOUNDED');
  const agentLine = await createRunAgent('run-line', 'L2_BOUNDED');
  const agentBlocked = await createRunAgent('run-blocked', 'L2_BOUNDED');
  const agentDispute = await createRunAgent('run-dispute', 'L2_BOUNDED');
  const agentVelocity = await createRunAgent('run-vel', 'L2_BOUNDED');
  const agentUnknown = await createRunAgent('run-unknown', 'L2_BOUNDED');
  const agentL1 = await createRunAgent('run-l1', 'L1_ASSIST');
  const agentL0 = await createRunAgent('run-l0', 'L0_OBSERVE');

  // Fresh active clients per run to isolate each rule from historical velocity state
  const clientStep1 = `client-run-1-${timestamp}@example.com`;
  const clientStep2 = `client-run-2-${timestamp}@example.com`;
  const clientStep3 = `client-run-3-${timestamp}@example.com`;
  const clientStep8 = `client-run-8-${timestamp}@example.com`;
  const clientStep9 = `client-run-9-${timestamp}@example.com`;

  await registerActiveClient(clientStep1, 'Known Client Step 1');
  await registerActiveClient(clientStep2, 'Known Client Step 2');
  await registerActiveClient(clientStep3, 'Known Client Step 3');
  await registerActiveClient(clientStep8, 'Known Client Step 8');
  await registerActiveClient(clientStep9, 'Known Client Step 9');

  try {
    // 1. L2 happy path => CLEARED
    {
      const res = await postCase(agentHappyPath, `idemp-1-${timestamp}`, {
        recipientEmail: clientStep1,
        amount: '50.00',
        currency: 'USD',
        intentSummary: 'Consulting services invoice',
        confidence: 0.95,
        lineItems: [{ name: 'Consulting hours', quantity: 1, unitAmount: '50.00' }],
      });
      resultsTable.push({
        step: '1',
        requestSummary: 'L2 happy path ($50 to known client)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.length ? res.data.decision.reasons.join(', ') : 'none',
      });
    }

    // 2. $150 => VETOED AMOUNT_WITHIN_CAP
    {
      const res = await postCase(agentCap, `idemp-2-${timestamp}`, {
        recipientEmail: clientStep2,
        amount: '150.00',
        currency: 'USD',
        intentSummary: 'Invoice exceeding cap',
        confidence: 0.95,
        lineItems: [{ name: 'Heavy server equipment', quantity: 1, unitAmount: '150.00' }],
      });
      resultsTable.push({
        step: '2',
        requestSummary: '$150 cap breach ($150 > $100 cap)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 3. line items that don't sum => VETOED
    {
      const res = await postCase(agentLine, `idemp-3-${timestamp}`, {
        recipientEmail: clientStep3,
        amount: '50.00',
        currency: 'USD',
        intentSummary: 'Line items mismatch invoice amount',
        confidence: 0.95,
        lineItems: [{ name: 'Widget A', quantity: 1, unitAmount: '45.00' }],
      });
      resultsTable.push({
        step: '3',
        requestSummary: 'Line items sum mismatch ($45 != $50)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 4. blocked counterparty => VETOED
    {
      const res = await postCase(agentBlocked, `idemp-4-${timestamp}`, {
        recipientEmail: 'blocked@example.com',
        amount: '20.00',
        currency: 'USD',
        intentSummary: 'Invoice to blocked counterparty',
        confidence: 0.95,
        lineItems: [{ name: 'Restricted item', quantity: 1, unitAmount: '20.00' }],
      });
      resultsTable.push({
        step: '4',
        requestSummary: 'Blocked recipient (blocked@example.com)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 5. disputed counterparty => VETOED
    {
      const res = await postCase(agentDispute, `idemp-5-${timestamp}`, {
        recipientEmail: 'disputed@example.com',
        amount: '30.00',
        currency: 'USD',
        intentSummary: 'Invoice to disputed counterparty',
        confidence: 0.95,
        lineItems: [{ name: 'Pending resolution item', quantity: 1, unitAmount: '30.00' }],
      });
      resultsTable.push({
        step: '5',
        requestSummary: 'Disputed counterparty (active dispute)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 6. second invoice to the same client => VETOED VELOCITY_LIMIT
    {
      const res = await postCase(agentVelocity, `idemp-6-${timestamp}`, {
        recipientEmail: clientStep1,
        amount: '25.00',
        currency: 'USD',
        intentSummary: 'Second invoice to same client within 7-day window',
        confidence: 0.95,
        lineItems: [{ name: 'Follow-up service', quantity: 1, unitAmount: '25.00' }],
      });
      resultsTable.push({
        step: '6',
        requestSummary: 'Velocity limit (2nd invoice to same recipient)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 7. unknown counterparty => ESCALATED then admin approve => CLEARED
    {
      const unknownEmail = `unknown-${timestamp}@example.com`;
      const res = await postCase(agentUnknown, `idemp-7-${timestamp}`, {
        recipientEmail: unknownEmail,
        amount: '40.00',
        currency: 'USD',
        intentSummary: 'Invoice to unknown counterparty',
        confidence: 0.90,
        lineItems: [{ name: 'First time gig', quantity: 1, unitAmount: '40.00' }],
      });

      const caseId = res.data.case?.id;
      resultsTable.push({
        step: '7a',
        requestSummary: `Unknown counterparty (${unknownEmail})`,
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });

      if (caseId) {
        const approveRes = await approveCase(caseId, {
          approverName: 'Admin Auditor',
          note: 'Verified external supplier identity',
        });
        resultsTable.push({
          step: '7b',
          requestSummary: 'Admin review approve unknown counterparty',
          status: approveRes.data.case?.status || `HTTP ${approveRes.status}`,
          reasons: 'HUMAN_APPROVED',
        });
      }
    }

    // 8. L1 agent => ESCALATED
    {
      const res = await postCase(agentL1, `idemp-8-${timestamp}`, {
        recipientEmail: clientStep8,
        amount: '35.00',
        currency: 'USD',
        intentSummary: 'L1 agent proposal',
        confidence: 0.95,
        lineItems: [{ name: 'Drafted article', quantity: 1, unitAmount: '35.00' }],
      });
      resultsTable.push({
        step: '8',
        requestSummary: 'L1 agent invoice (requires human queue)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: res.data.decision?.reasons?.join(', ') || 'none',
      });
    }

    // 9. L0 agent => OBSERVED
    {
      const res = await postCase(agentL0, `idemp-9-${timestamp}`, {
        recipientEmail: clientStep9,
        amount: '15.00',
        currency: 'USD',
        intentSummary: 'L0 observe-only invoice',
        confidence: 0.95,
        lineItems: [{ name: 'Telemetry report', quantity: 1, unitAmount: '15.00' }],
      });
      resultsTable.push({
        step: '9',
        requestSummary: 'L0 agent invoice (observe-only, no money action)',
        status: res.data.case?.status || `HTTP ${res.status}`,
        reasons: `wouldHaveBeen: ${res.data.decision?.wouldHaveBeen}`,
      });
    }

    // 10. GET /api/ledger/verify => valid
    {
      const verifyRes = await fetch(`${baseUrl}/api/ledger/verify`);
      const verifyJson = (await verifyRes.json()) as { valid: boolean; entriesChecked: number; headSequence: number };
      resultsTable.push({
        step: '10',
        requestSummary: 'Cryptographic ledger chain integrity verification',
        status: verifyJson.valid ? 'VALID' : 'INVALID',
        reasons: `entries: ${verifyJson.entriesChecked}, headSeq: ${verifyJson.headSequence}`,
      });
    }

    console.log('\n================================== MERIDIAN DEMO WALKTHROUGH ==================================');
    console.table(resultsTable);
    console.log('===============================================================================================\n');
  } finally {
    await prisma.$disconnect();
    if (server) {
      server.close();
    }
  }
}

main().catch((err) => {
  console.error('Walkthrough error:', err);
  process.exit(1);
});
