import dotenv from 'dotenv';
dotenv.config();

import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import http from 'node:http';

async function runSmokeTest() {
  console.log('Running Meridian Trust Console smoke test...');

  const app = createApp();
  const server = http.createServer(app);

  const port = 3099;
  await new Promise<void>((resolve) => {
    server.listen(port, () => resolve());
  });

  try {
    const baseUrl = `http://localhost:${port}`;

    // 1. Fetch /console (assert status 200, CSP header, HTML response)
    console.log(`Checking ${baseUrl}/console ...`);
    const consoleRes = await fetch(`${baseUrl}/console`);
    if (consoleRes.status !== 200) {
      throw new Error(`Expected status 200 for /console, got ${consoleRes.status}`);
    }
    const csp = consoleRes.headers.get('content-security-policy');
    if (!csp || !csp.includes("script-src 'self'")) {
      throw new Error(`Expected Content-Security-Policy header with script-src 'self' on /console`);
    }
    const consoleHtml = await consoleRes.text();
    if (!consoleHtml.includes('<!DOCTYPE html>') && !consoleHtml.includes('html')) {
      throw new Error(`Expected HTML content from /console, received: ${consoleHtml.slice(0, 100)}`);
    }
    console.log('  -> /console returned HTTP 200 with strict CSP headers.');

    // 2. Fetch /api/ledger/verify (assert status 200 and verify payload)
    console.log(`Checking ${baseUrl}/api/ledger/verify ...`);
    const verifyRes = await fetch(`${baseUrl}/api/ledger/verify`);
    if (verifyRes.status !== 200) {
      throw new Error(`Expected status 200 for /api/ledger/verify, got ${verifyRes.status}`);
    }
    const verifyData = (await verifyRes.json()) as { valid: boolean; entriesChecked: number };
    if (typeof verifyData.valid !== 'boolean') {
      throw new Error(`Expected boolean 'valid' field from /api/ledger/verify`);
    }
    console.log(`  -> /api/ledger/verify returned HTTP 200 (valid=${verifyData.valid}, entriesChecked=${verifyData.entriesChecked}).`);

    console.log('\nSMOKE TEST PASSED! All endpoints healthy.');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await prisma.$disconnect();
  }
}

runSmokeTest().catch((err) => {
  console.error('\nSMOKE TEST FAILED:', err);
  process.exit(1);
});
