#!/usr/bin/env node
/**
 * scripts/hosted-smoke.ts <baseUrl>
 * Executes 7 core production smoke tests against a running Meridian instance:
 * 1. GET /api/live (200)
 * 2. GET /api/health (200, db: up)
 * 3. GET /console (200 + Content-Security-Policy header)
 * 4. GET /api/me with viewer key (role: viewer)
 * 5. GET /api/ledger/verify (valid: true)
 * 6. POST /api/counterparties with viewer key (403 READ_ONLY_ROLE)
 * 7. POST /api/webhooks/paypal with invalid payload (400 rejection)
 */

import dotenv from 'dotenv';
dotenv.config();

interface PublicConfigResponse {
  judgeLogin?: {
    enabled: boolean;
    key: string;
  };
}

async function main() {
  const rawBaseUrl = process.argv[2] || 'http://localhost:3000';
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');

  console.log('===============================================================');
  console.log(` MERIDIAN HOSTED SMOKE TEST SUITE`);
  console.log(` Target Base URL: ${baseUrl}`);
  console.log(` Timestamp:       ${new Date().toISOString()}`);
  console.log('===============================================================\n');

  let passedProbes = 0;
  const totalProbes = 7;

  // Resolve Viewer Key (via public config judge key or environment)
  let viewerKey = process.env.VIEWER_API_KEY || '';
  try {
    const configRes = await fetch(`${baseUrl}/api/config/public`);
    if (configRes.ok) {
      const configJson = (await configRes.json()) as PublicConfigResponse;
      if (configJson.judgeLogin?.enabled && configJson.judgeLogin.key) {
        viewerKey = configJson.judgeLogin.key;
      }
    }
  } catch {
    // ignore
  }

  // 1. Probe: GET /api/live
  try {
    const res = await fetch(`${baseUrl}/api/live`);
    const data = await res.json() as any;
    if (res.status === 200 && data.status === 'live') {
      console.log(`[PASS] 1. GET /api/live -> HTTP ${res.status} { status: '${data.status}' }`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 1. GET /api/live -> HTTP ${res.status}`, data);
    }
  } catch (err: any) {
    console.error(`[FAIL] 1. GET /api/live connection error:`, err.message);
  }

  // 2. Probe: GET /api/health
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    const data = await res.json() as any;
    if (res.status === 200 && data.status === 'ok' && data.db === 'up' && typeof data.latestLedgerSequence === 'number' && data.latestLedgerSequence > 0) {
      console.log(`[PASS] 2. GET /api/health -> HTTP ${res.status} { status: 'ok', db: 'up', latestLedgerSequence: ${data.latestLedgerSequence} }`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 2. GET /api/health -> HTTP ${res.status}`, data);
    }
  } catch (err: any) {
    console.error(`[FAIL] 2. GET /api/health connection error:`, err.message);
  }

  // 3. Probe: GET /console (200 + CSP)
  try {
    const res = await fetch(`${baseUrl}/console`);
    const csp = res.headers.get('content-security-policy');
    if (res.status === 200 && csp && csp.includes("default-src 'self'")) {
      console.log(`[PASS] 3. GET /console -> HTTP ${res.status} with CSP: "${csp.slice(0, 42)}..."`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 3. GET /console -> HTTP ${res.status}, CSP header present: ${!!csp}`);
    }
  } catch (err: any) {
    console.error(`[FAIL] 3. GET /console connection error:`, err.message);
  }

  // 4. Probe: GET /api/me with Viewer Key
  try {
    const res = await fetch(`${baseUrl}/api/me`, {
      headers: {
        Authorization: `Bearer ${viewerKey}`,
      },
    });
    const data = await res.json() as any;
    if (res.status === 200 && data.role === 'viewer') {
      console.log(`[PASS] 4. GET /api/me (Viewer Key) -> HTTP ${res.status} { role: '${data.role}' }`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 4. GET /api/me -> HTTP ${res.status}`, data);
    }
  } catch (err: any) {
    console.error(`[FAIL] 4. GET /api/me connection error:`, err.message);
  }

  // 5. Probe: GET /api/ledger/verify
  try {
    const res = await fetch(`${baseUrl}/api/ledger/verify`);
    const data = await res.json() as any;
    if (res.status === 200 && data.valid === true) {
      console.log(`[PASS] 5. GET /api/ledger/verify -> HTTP ${res.status} { valid: true, headSequence: ${data.headSequence} }`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 5. GET /api/ledger/verify -> HTTP ${res.status}`, data);
    }
  } catch (err: any) {
    console.error(`[FAIL] 5. GET /api/ledger/verify connection error:`, err.message);
  }

  // 6. Probe: Mutating POST to /api/cases/:id/approve with Viewer Key returns 403
  try {
    const res = await fetch(`${baseUrl}/api/cases/00000000-0000-0000-0000-000000000000/approve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${viewerKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ notes: 'unauthorized viewer attempt' }),
    });
    const data = await res.json() as any;
    if (res.status === 403 && data.error?.code === 'READ_ONLY_ROLE') {
      console.log(`[PASS] 6. POST /api/cases/:id/approve (Viewer Mutation) -> HTTP 403 { code: 'READ_ONLY_ROLE' }`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 6. POST /api/cases/:id/approve -> Expected 403 READ_ONLY_ROLE, got HTTP ${res.status}`, data);
    }
  } catch (err: any) {
    console.error(`[FAIL] 6. POST /api/cases/:id/approve connection error:`, err.message);
  }

  // 7. Probe: Invalid Webhook POST returns 400
  try {
    const res = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event_type: 'INVALID_EVENT',
      }),
    });
    if (res.status === 400) {
      console.log(`[PASS] 7. POST /api/webhooks/paypal (Invalid Payload) -> HTTP ${res.status} [Rejected safely]`);
      passedProbes++;
    } else {
      console.error(`[FAIL] 7. POST /api/webhooks/paypal -> Expected 400, got HTTP ${res.status}`);
    }
  } catch (err: any) {
    console.error(`[FAIL] 7. POST /api/webhooks/paypal connection error:`, err.message);
  }

  console.log('\n---------------------------------------------------------------');
  console.log(` RESULTS: ${passedProbes}/${totalProbes} probes passed.`);
  console.log('---------------------------------------------------------------');

  if (passedProbes === totalProbes) {
    console.log('[ALL PROBES PASSED] Deployment verification complete.');
    process.exit(0);
  } else {
    console.error('[SMOKE FAILED] One or more probes failed.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Smoke suite runner failed:', err);
  process.exit(1);
});
