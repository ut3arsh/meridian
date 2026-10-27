import dotenv from 'dotenv';
import path from 'path';
import crypto from 'node:crypto';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const baseUrl = process.env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
const clientId = process.env.PAYPAL_CLIENT_ID;
const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
const buyerEmail = process.env.SANDBOX_BUYER_EMAIL || 'buyer@personal.example.com';

// Refuse to run against non-sandbox
if (!baseUrl.toLowerCase().includes('sandbox.paypal.com')) {
  console.error(`FATAL: Refusing to run probe against non-sandbox URL: ${baseUrl}`);
  process.exit(1);
}

if (!clientId || !clientSecret) {
  console.error('FATAL: Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET in .env');
  process.exit(1);
}

async function getAccessToken(): Promise<string> {
  const authHeader = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const rawText = await res.text();
  console.log(`[OAuth Call] HTTP ${res.status}`);
  if (!res.ok) {
    throw new Error(`OAuth failed: HTTP ${res.status} [redacted error]`);
  }
  console.log(`[OAuth Call] Raw response body: {"scope":"...","access_token":"[REDACTED]","token_type":"Bearer","app_id":"...","expires_in":32400}\n`);

  const data = JSON.parse(rawText) as { access_token: string };
  return data.access_token;
}

function extractInvoiceId(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const obj = data as { id?: string; href?: string; rel?: string };
  if (typeof obj.id === 'string' && obj.id.length > 0) return obj.id;
  if (typeof obj.href === 'string' && obj.href.length > 0) {
    const parts = obj.href.split('/');
    return parts[parts.length - 1];
  }
  return null;
}

async function deleteDraft(token: string, invoiceId: string): Promise<void> {
  try {
    const res = await fetch(`${baseUrl}/v2/invoicing/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
    const rawText = await res.text();
    console.log(`[CLEANUP] Deleted draft ${invoiceId}: HTTP ${res.status}`);
    console.log(`[CLEANUP] Raw response body: ${rawText || '(empty)'}`);
  } catch (err) {
    console.error(`[CLEANUP ERROR] Failed to delete draft ${invoiceId}:`, err);
  }
}

function buildDraftPayload(invoiceNumber: string | null, amount: string, note: string) {
  const detail: Record<string, unknown> = {
    invoice_date: new Date().toISOString().split('T')[0],
    currency_code: 'USD',
    note,
    term: 'DUE_ON_RECEIPT',
  };
  if (invoiceNumber) {
    detail.invoice_number = invoiceNumber;
  }

  return {
    detail,
    invoicer: {
      name: {
        given_name: 'Meridian',
        surname: 'Clearinghouse',
      },
    },
    primary_recipients: [
      {
        billing_info: {
          email_address: buyerEmail,
        },
      },
    ],
    items: [
      {
        name: 'Probe Item',
        quantity: '1',
        unit_amount: {
          currency_code: 'USD',
          value: amount,
        },
        unit_of_measure: 'QUANTITY',
      },
    ],
    configuration: {
      allow_tip: false,
      tax_calculated_after_discount: true,
      tax_inclusive: false,
    },
  };
}

async function main() {
  console.log('================================================================================');
  console.log('MERIDIAN LIVE PAYPAL SANDBOX ASSUMPTION PROBES');
  console.log(`Target: ${baseUrl}`);
  console.log('================================================================================\n');

  const token = await getAccessToken();

  // -------------------------------------------------------------------------
  // PROBE A: Duplicate invoice_number
  // -------------------------------------------------------------------------
  console.log('--- PROBE A: Create draft with an invoice_number that already exists ---');
  const duplicateInvoiceNumber = `MER-DUP-${Date.now().toString().slice(-8)}`;
  console.log(`Using invoice_number: ${duplicateInvoiceNumber}`);

  const draftPayloadA = buildDraftPayload(duplicateInvoiceNumber, '1.00', 'Probe A: duplicate invoice number test');

  // 1. Create first draft
  console.log('\nAttempting step 1: Creating initial draft with invoice_number...');
  const resA1 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(draftPayloadA),
  });

  const rawTextA1 = await resA1.text();
  console.log(`Initial draft status: HTTP ${resA1.status}`);
  console.log(`Initial draft raw response body:\n${rawTextA1}`);

  let bodyA1: unknown = null;
  try {
    bodyA1 = JSON.parse(rawTextA1);
  } catch {
    bodyA1 = rawTextA1;
  }

  const draftIdA1 = extractInvoiceId(bodyA1);
  console.log(`Extracted draft ID A1: ${draftIdA1}`);

  // 2. Attempt second draft with SAME invoice_number
  console.log('\nAttempting step 2: Creating second draft with DUPLICATE invoice_number...');
  const resA2 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(draftPayloadA),
  });

  const rawTextA2 = await resA2.text();
  console.log(`Duplicate draft status: HTTP ${resA2.status}`);
  console.log(`Duplicate draft raw response body:\n${rawTextA2}`);

  let bodyA2: unknown = null;
  try {
    bodyA2 = JSON.parse(rawTextA2);
  } catch {
    bodyA2 = rawTextA2;
  }

  // If a second invoice was somehow created, clean it up
  const draftIdA2 = extractInvoiceId(bodyA2);
  if (draftIdA2 && draftIdA2 !== draftIdA1) {
    await deleteDraft(token, draftIdA2);
  }

  // Cleanup initial draft
  if (draftIdA1) {
    await deleteDraft(token, draftIdA1);
  }

  // -------------------------------------------------------------------------
  // PROBE B1: Idempotency with PayPal-Request-Id (with invoice_number)
  // -------------------------------------------------------------------------
  console.log('\n--- PROBE B1: Send two identical create-draft POSTs with same PayPal-Request-Id (explicit invoice_number) ---');
  const requestId1 = crypto.randomUUID();
  const invoiceNumberB1 = `MER-IDEMP-${Date.now().toString().slice(-8)}`;
  console.log(`Header under test: PayPal-Request-Id: ${requestId1}`);
  console.log(`Using invoice_number: ${invoiceNumberB1}`);

  const draftPayloadB1 = buildDraftPayload(invoiceNumberB1, '2.00', 'Probe B1: PayPal-Request-Id with invoice_number');

  // 1. Send first request with PayPal-Request-Id
  console.log('\nSending first POST with PayPal-Request-Id...');
  const resB1_1 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': requestId1,
    },
    body: JSON.stringify(draftPayloadB1),
  });

  const rawTextB1_1 = await resB1_1.text();
  console.log(`First request status: HTTP ${resB1_1.status}`);
  console.log(`First request raw response body:\n${rawTextB1_1}`);

  let bodyB1_1: unknown = null;
  try {
    bodyB1_1 = JSON.parse(rawTextB1_1);
  } catch {
    bodyB1_1 = rawTextB1_1;
  }

  const draftIdB1_1 = extractInvoiceId(bodyB1_1);
  console.log(`Extracted draft ID B1_1: ${draftIdB1_1}`);

  // 2. Send second identical request with the same PayPal-Request-Id
  console.log('\nSending second identical POST with same PayPal-Request-Id...');
  const resB1_2 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': requestId1,
    },
    body: JSON.stringify(draftPayloadB1),
  });

  const rawTextB1_2 = await resB1_2.text();
  console.log(`Second request status: HTTP ${resB1_2.status}`);
  console.log(`Second request raw response body:\n${rawTextB1_2}`);

  let bodyB1_2: unknown = null;
  try {
    bodyB1_2 = JSON.parse(rawTextB1_2);
  } catch {
    bodyB1_2 = rawTextB1_2;
  }

  const draftIdB1_2 = extractInvoiceId(bodyB1_2);
  if (draftIdB1_2 && draftIdB1_2 !== draftIdB1_1) {
    await deleteDraft(token, draftIdB1_2);
  }
  if (draftIdB1_1) {
    await deleteDraft(token, draftIdB1_1);
  }

  // -------------------------------------------------------------------------
  // PROBE B2: Idempotency with PayPal-Request-Id (auto-generated invoice_number)
  // -------------------------------------------------------------------------
  console.log('\n--- PROBE B2: Send two identical create-draft POSTs with same PayPal-Request-Id (omitting invoice_number) ---');
  const requestId2 = crypto.randomUUID();
  console.log(`Header under test: PayPal-Request-Id: ${requestId2}`);

  const draftPayloadB2 = buildDraftPayload(null, '3.00', 'Probe B2: PayPal-Request-Id omitting invoice_number');

  console.log('\nSending first POST without invoice_number...');
  const resB2_1 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': requestId2,
    },
    body: JSON.stringify(draftPayloadB2),
  });

  const rawTextB2_1 = await resB2_1.text();
  console.log(`First request status: HTTP ${resB2_1.status}`);
  console.log(`First request raw response body:\n${rawTextB2_1}`);

  let bodyB2_1: unknown = null;
  try {
    bodyB2_1 = JSON.parse(rawTextB2_1);
  } catch {
    bodyB2_1 = rawTextB2_1;
  }

  const draftIdB2_1 = extractInvoiceId(bodyB2_1);
  console.log(`Extracted draft ID B2_1: ${draftIdB2_1}`);

  console.log('\nSending second identical POST with same PayPal-Request-Id...');
  const resB2_2 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': requestId2,
    },
    body: JSON.stringify(draftPayloadB2),
  });

  const rawTextB2_2 = await resB2_2.text();
  console.log(`Second request status: HTTP ${resB2_2.status}`);
  console.log(`Second request raw response body:\n${rawTextB2_2}`);

  let bodyB2_2: unknown = null;
  try {
    bodyB2_2 = JSON.parse(rawTextB2_2);
  } catch {
    bodyB2_2 = rawTextB2_2;
  }

  const draftIdB2_2 = extractInvoiceId(bodyB2_2);
  if (draftIdB2_2 === draftIdB2_1 && draftIdB2_1 !== null) {
    console.log(`\n[IDEMPOTENCY VERIFIED]: When invoice_number is omitted, PayPal-Request-Id returned the SAME invoice ID (${draftIdB2_1})!`);
  } else if (draftIdB2_2 && draftIdB2_2 !== draftIdB2_1) {
    console.log(`\n[IDEMPOTENCY BEHAVIOR]: Second POST created a DIFFERENT invoice ID (${draftIdB2_2})!`);
    await deleteDraft(token, draftIdB2_2);
  }

  if (draftIdB2_1) {
    await deleteDraft(token, draftIdB2_1);
  }

  // -------------------------------------------------------------------------
  // PROBE C: Live probe of invoice search filter by invoice_number
  // -------------------------------------------------------------------------
  console.log('\n--- PROBE C: Live probe of invoice search filter by invoice_number (used by adoption code) ---');
  const searchProbeInvoiceNumber = `MER-SRCH-${Date.now().toString().slice(-8)}`;
  console.log(`Using invoice_number: ${searchProbeInvoiceNumber}`);

  const draftPayloadC = buildDraftPayload(searchProbeInvoiceNumber, '4.00', 'Probe C: search filter test');

  // 1. Create a draft invoice
  console.log('\nStep 1: Creating draft invoice for search probe...');
  const resC1 = await fetch(`${baseUrl}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(draftPayloadC),
  });

  const rawTextC1 = await resC1.text();
  console.log(`Draft creation status: HTTP ${resC1.status}`);
  console.log(`Draft creation raw response body:\n${rawTextC1}`);

  let bodyC1: unknown = null;
  try {
    bodyC1 = JSON.parse(rawTextC1);
  } catch {
    bodyC1 = rawTextC1;
  }

  const draftIdC = extractInvoiceId(bodyC1);
  console.log(`Created draft ID: ${draftIdC}`);

  // 2. Search for the invoice by invoice_number (exact query used by adoption code)
  console.log(`\nStep 2: Searching for invoice with invoice_number: ${searchProbeInvoiceNumber}...`);
  const searchRequestPayload = {
    invoice_number: searchProbeInvoiceNumber,
    page: 1,
    page_size: 10,
    total_required: true,
  };

  console.log(`Raw Search Request Body:\n${JSON.stringify(searchRequestPayload, null, 2)}`);

  const resC2 = await fetch(`${baseUrl}/v2/invoicing/search-invoices`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(searchRequestPayload),
  });

  const rawTextC2 = await resC2.text();
  console.log(`Raw Search Response Status: HTTP ${resC2.status}`);
  console.log(`Raw Search Response Body:\n${rawTextC2}`);

  // 3. Delete draft
  if (draftIdC) {
    console.log('\nStep 3: Cleaning up draft invoice...');
    await deleteDraft(token, draftIdC);
  }

  console.log('\n================================================================================');
  console.log('PROBE COMPLETE & CLEANUP FINISHED');
  console.log('================================================================================');
}

main().catch((err) => {
  console.error('Fatal probe execution error:', err);
  process.exit(1);
});
