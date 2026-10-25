import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();

import { prisma } from '../src/db/prisma.js';
import { env } from '../src/config/env.js';
import { startWebhookWorker, stopWebhookWorker } from '../src/services/webhook.service.js';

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
  console.log('--- Meridian E2E PayPal Sandbox Verification ---');

  // 1. Guard checks
  const baseUrl = env.PAYPAL_BASE_URL || process.env.PAYPAL_BASE_URL;
  if (!baseUrl || !baseUrl.includes('sandbox.paypal.com')) {
    console.error('ERROR: Refusing to run E2E sandbox: PAYPAL_BASE_URL must be explicitly set to PayPal sandbox');
    console.error(`Current PAYPAL_BASE_URL: "${baseUrl}"`);
    process.exit(1);
  }

  const clientId = env.PAYPAL_CLIENT_ID || process.env.PAYPAL_CLIENT_ID;
  const clientSecret = env.PAYPAL_CLIENT_SECRET || process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('ERROR: PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET must be configured in .env');
    process.exit(1);
  }

  const buyerEmail = env.SANDBOX_BUYER_EMAIL || process.env.SANDBOX_BUYER_EMAIL;
  if (!buyerEmail) {
    console.error('ERROR: SANDBOX_BUYER_EMAIL must be configured in .env');
    process.exit(1);
  }

  const webhookId = env.PAYPAL_WEBHOOK_ID || process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) {
    console.warn('WARNING: PAYPAL_WEBHOOK_ID is not configured. Webhooks will fail signature verification.');
    console.warn('To test webhooks:');
    console.warn('  1. Run: ngrok http 3000');
    console.warn('  2. In PayPal Developer Dashboard -> Sandbox Webhooks, register https://<ngrok-domain>/api/webhooks/paypal');
    console.warn('  3. Put the returned Webhook ID into .env as PAYPAL_WEBHOOK_ID');
  }

  // Ensure dispatch is enabled in-memory for this run
  Object.assign(env, { PAYPAL_DISPATCH_ENABLED: true });

  const port = env.PORT || 3000;
  let server: http.Server | null = null;
  const running = await isServerRunning(port);

  if (!running) {
    console.log(`Server not running on port ${port}. Starting in-process server & webhook worker...`);
    const { createApp } = await import('../src/app.js');
    const app = createApp();
    server = app.listen(port);
    startWebhookWorker(5000); // 5s tick for responsive testing
    await new Promise((resolve) => setTimeout(resolve, 500));
  } else {
    console.log(`Detected running server on port ${port}.`);
  }

  const apiBase = `http://localhost:${port}`;

  // 2. Seed Counterparty
  console.log(`Seeding counterparty for sandbox buyer: ${buyerEmail}...`);
  await prisma.counterparty.upsert({
    where: { email: buyerEmail.toLowerCase().trim() },
    update: {
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
    create: {
      email: buyerEmail.toLowerCase().trim(),
      name: 'PayPal Sandbox US Buyer',
      status: 'ACTIVE',
      hasActiveDispute: false,
    },
  });

  // 3. Seed Agent
  const agentKey = `agent-key-sandbox-${Date.now()}`;
  const apiKeyHash = crypto.createHash('sha256').update(agentKey, 'utf8').digest('hex');
  const agentId = 'agent-sandbox-e2e';

  await prisma.agentPolicy.upsert({
    where: { agentId },
    update: {
      apiKeyHash,
      isActive: true,
      autonomyLevel: 'L2_BOUNDED',
    },
    create: {
      agentId,
      displayName: 'Sandbox E2E Autonomous Agent',
      autonomyLevel: 'L2_BOUNDED',
      apiKeyHash,
      isActive: true,
    },
  });

  // 4. Submit L2 Case
  const idempotencyKey = `idemp-sandbox-${Date.now()}`;
  console.log(`Submitting L2 case with idempotencyKey: ${idempotencyKey}...`);

  const requestedAmount = process.argv[2] || process.env.SANDBOX_CASE_AMOUNT || '12.00';

  const createRes = await fetch(`${apiBase}/api/cases`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Key': agentKey,
      'Idempotency-Key': idempotencyKey,
    },

    body: JSON.stringify({
      recipientEmail: buyerEmail,
      amount: requestedAmount,
      currency: 'USD',
      intentSummary: 'Meridian Sandbox End-to-End Invoice Verification',
      confidence: 0.95,
      lineItems: [
        {
          name: 'Sandbox Verification Service',
          quantity: 1,
          unitAmount: requestedAmount,
        },
      ],
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    console.error('Failed to create case:', createRes.status, errText);
    if (server) {
      server.close();
      stopWebhookWorker();
    }
    process.exit(1);
  }

  interface CaseApiResponse {
    id?: string;
    status?: string;
    case?: {
      id?: string;
      status?: string;
      draftInvoiceId?: string;
      settlementTxnId?: string;
    };
    dispatch?: {
      dispatched?: boolean;
      status?: string;
      draftInvoiceId?: string;
      paypalInvoiceNumber?: string;
      payerViewUrl?: string;
      error?: string;
    };
    draftInvoiceId?: string;
  }

  interface VerifyApiResponse {
    valid: boolean;
    entriesChecked?: number;
    headSequence?: number;
  }

  const caseData = (await createRes.json()) as CaseApiResponse;
  const caseId = caseData.case?.id || caseData.id;
  const initialStatus = caseData.status || caseData.case?.status;
  console.log(`Case created: ${caseId}, status: ${initialStatus}`);

  if (initialStatus !== 'CLEARED') {
    console.error(`Case was not CLEARED (status: ${initialStatus}). Aborting dispatch.`);
    if (server) {
      server.close();
      stopWebhookWorker();
    }
    process.exit(1);
  }

  // 5. Trigger dispatch or poll until EXECUTED
  console.log('Dispatching case to PayPal Invoicing v2 (sandbox)...');
  const adminKey = env.ADMIN_API_KEY;

  const dispatchRes = await fetch(`${apiBase}/api/cases/${caseId}/dispatch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminKey}`,
    },
  });

  const dispatchBody = (await dispatchRes.json()) as CaseApiResponse;
  console.log('Dispatch response:', dispatchBody);

  // Poll case to get invoice ID
  const caseDetailRes = await fetch(`${apiBase}/api/cases/${caseId}`, {
    headers: { Authorization: `Bearer ${adminKey}` },
  });
  const caseDetail = (await caseDetailRes.json()) as CaseApiResponse;
  const draftInvoiceId =
    caseDetail.case?.draftInvoiceId ||
    dispatchBody.dispatch?.draftInvoiceId ||
    dispatchBody.draftInvoiceId;

  const payerViewUrl =
    dispatchBody.dispatch?.payerViewUrl ||
    `https://www.sandbox.paypal.com/invoice/p/#${draftInvoiceId}`;

  console.log('\n================================================================================');
  console.log('PAYPAL SANDBOX INVOICE CREATED & EXECUTED!');
  console.log('================================================================================');
  console.log(`Case ID:              ${caseId}`);
  console.log(`Draft/Invoice ID:     ${draftInvoiceId}`);
  console.log(`Recipient / Buyer:    ${buyerEmail}`);
  console.log(`Amount:               $${requestedAmount} USD`);
  console.log(`Status:               ${caseDetail.case?.status}`);
  console.log(`\nHosted Payment URL:`);
  console.log(`  ${payerViewUrl}\n`);
  console.log('INSTRUCTIONS FOR OPERATOR:');
  console.log('  1. Open the URL above in an incognito window.');
  console.log(`  2. Log in with your Sandbox Buyer account (${buyerEmail}).`);
  console.log('  3. Click "Pay" to complete the payment.');
  console.log('  4. PayPal will dispatch an INVOICING.INVOICE.PAID webhook to your endpoint.');
  console.log('================================================================================\n');

  console.log('Waiting for webhook settlement (timeout: 5 minutes)...');

  const startTime = Date.now();
  const timeoutMs = 5 * 60 * 1000;
  let settled = false;

  while (Date.now() - startTime < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 5000));

    const pollRes = await fetch(`${apiBase}/api/cases/${caseId}`, {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    if (pollRes.ok) {
      const pollData = (await pollRes.json()) as CaseApiResponse;
      const status = pollData.case?.status;
      process.stdout.write(`Current status: ${status} [${Math.round((Date.now() - startTime) / 1000)}s]\r`);

      if (status === 'SETTLED') {
        settled = true;
        console.log(`\nCase reached SETTLED! Settlement Txn: ${pollData.case?.settlementTxnId}`);
        break;
      }
    }
  }

  if (!settled) {
    console.log('\nTimeout reached before case reached SETTLED.');
    console.log('If you paid manually, check if the webhook was delivered and verify:');
    console.log('  1. Ngrok is forwarding requests to port 3000');
    console.log('  2. PAYPAL_WEBHOOK_ID in .env matches the webhook registration in PayPal');
  } else {
    // Verify cryptographic ledger integrity
    const verifyRes = await fetch(`${apiBase}/api/ledger/verify`, {
      headers: { Authorization: `Bearer ${adminKey}` },
    });
    const verifyData = (await verifyRes.json()) as VerifyApiResponse;
    console.log('\nLedger Verification Result:', verifyData);

    if (verifyData.valid) {
      console.log('\nSUCCESS! Case settled and cryptographic hash-chain verified valid.');
    } else {
      console.error('\nERROR: Cryptographic hash-chain validation failed!');
    }
  }

  if (server) {
    server.close();
    stopWebhookWorker();
  }
}

main().catch((err) => {
  console.error('Fatal error in e2e-sandbox script:', err);
  process.exit(1);
});
