import fs from 'fs';
import { PAYPAL_BASE_URL, SANDBOX_BUYER_EMAIL, fetchOAuthToken, paypalFetch, redactSecrets, validateCredentials } from './common.js';

interface ActiveInvoiceInfo {
  invoiceId: string;
  invoiceNumber: string;
  buyerEmail: string;
  amount: string;
  payerViewUrl: string;
  status: string;
  createdAt: string;
}

async function createAndSendInvoice() {
  console.log('===============================================================');
  console.log('STEP 3b: Real Buyer Payment Setup (Manual Sandbox Buyer Flow)');
  console.log('===============================================================');

  validateCredentials();

  const { token } = await fetchOAuthToken();
  const actualHeaders = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const invoiceNumber = `INV-REAL-${Date.now()}`;
  console.log(`Target Sandbox Buyer: ${SANDBOX_BUYER_EMAIL}`);
  console.log(`Generating Invoice Number: ${invoiceNumber}`);

  // 1. Create Draft Invoice
  console.log('\n--- 1. Creating Draft Invoice (POST /v2/invoicing/invoices) ---');
  const draftPayload = {
    detail: {
      invoice_number: invoiceNumber,
      reference: 'deal-real-buyer-test',
      invoice_date: new Date().toISOString().split('T')[0],
      currency_code: 'USD',
      note: 'Invoice for real sandbox buyer checkout testing.',
      term: 'DUE_ON_RECEIPT',
      memo: 'Clearinghouse manual payment verification',
    },
    invoicer: {
      name: {
        given_name: 'Clearinghouse',
        surname: 'Merchant',
      },
    },
    primary_recipients: [
      {
        billing_info: {
          name: {
            given_name: 'Sandbox',
            surname: 'Buyer',
          },
          email_address: SANDBOX_BUYER_EMAIL,
        },
      },
    ],
    items: [
      {
        name: 'Live Webhook Verification Spike',
        description: 'End-to-end sandbox payment to trigger real webhook events',
        quantity: '1',
        unit_amount: {
          currency_code: 'USD',
          value: '10.00',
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

  const draftRes = await paypalFetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(draftPayload),
  });

  const draftRaw = (await draftRes.json()) as any;
  console.log(`Draft response status: ${draftRes.status}`);

  let invoiceId = draftRaw.id;
  if (!invoiceId && draftRaw.href) {
    const parts = draftRaw.href.split('/');
    invoiceId = parts[parts.length - 1];
  }

  if (!draftRes.ok || !invoiceId) {
    console.error('Failed to create draft invoice:', draftRaw);
    process.exit(1);
  }

  console.log(`Created Draft Invoice ID: ${invoiceId}`);

  // 2. Send Invoice
  console.log(`\n--- 2. Sending Invoice (POST /v2/invoicing/invoices/${invoiceId}/send) ---`);
  const sendRes = await paypalFetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}/send`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify({ send_to_recipient: true }),
  });

  console.log(`Send response status: ${sendRes.status}`);
  if (!sendRes.ok) {
    const sendErr = await sendRes.text();
    console.error('Failed to send invoice:', sendErr);
    process.exit(1);
  }

  // 3. Retrieve Sent Invoice & Payer URL
  const getRes = await paypalFetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}`, {
    headers: actualHeaders,
  });
  const getRaw = (await getRes.json()) as any;
  const payerViewLink = getRaw.links?.find((l: any) => l.rel === 'payer-view')?.href || `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}`;

  const info: ActiveInvoiceInfo = {
    invoiceId,
    invoiceNumber,
    buyerEmail: SANDBOX_BUYER_EMAIL,
    amount: '10.00 USD',
    payerViewUrl: payerViewLink,
    status: getRaw.status,
    createdAt: new Date().toISOString(),
  };

  fs.writeFileSync('active-invoice.json', JSON.stringify(info, null, 2));

  console.log('\n===============================================================');
  console.log('INVOICE READY FOR MANUAL PAYMENT:');
  console.log(`Invoice ID:   ${invoiceId}`);
  console.log(`Current Status: ${getRaw.status}`);
  console.log(`Amount Due:   10.00 USD`);
  console.log(`Recipient:    ${SANDBOX_BUYER_EMAIL}`);
  console.log(`\nPAYER URL (Open this in browser and pay as sandbox buyer):`);
  console.log(`>>> ${payerViewLink} <<<`);
  console.log('===============================================================');
  console.log('RULES ENFORCED:');
  console.log('- Did NOT mark invoice paid via API.');
  console.log('- Waiting for user to complete manual buyer payment.');
  console.log('- Webhook listener (step 4) will receive and verify real event.');
}

async function checkStatus() {
  if (!fs.existsSync('active-invoice.json')) {
    console.error('No active-invoice.json found. Run without --check first.');
    process.exit(1);
  }
  const info: ActiveInvoiceInfo = JSON.parse(fs.readFileSync('active-invoice.json', 'utf-8'));
  const { token } = await fetchOAuthToken();
  const getRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${info.invoiceId}`, {
    headers: { 'Authorization': `Bearer ${token}` },
  });
  const data = (await getRes.json()) as any;
  console.log('\n===============================================================');
  console.log(`CHECKING INVOICE STATUS: ${info.invoiceId}`);
  console.log(`Current Status: ${data.status}`);
  console.log(`Due Amount:     ${data.due_amount?.value} ${data.due_amount?.currency_code}`);
  console.log(`Paid Amount:    ${data.payments?.paid_amount?.value || '0.00'} ${data.payments?.paid_amount?.currency_code || 'USD'}`);
  console.log(`Transactions:   ${JSON.stringify(data.payments?.transactions || [])}`);
  console.log('===============================================================');

  // Check received webhook events
  if (fs.existsSync('webhook-events.jsonl')) {
    const lines = fs.readFileSync('webhook-events.jsonl', 'utf-8').trim().split('\n').filter(Boolean);
    console.log(`\nTotal Webhook Events Captured: ${lines.length}`);
    for (const line of lines) {
      try {
        const ev = JSON.parse(line);
        console.log(`- [${ev.timestamp}] Event: ${ev.event_type} | ID: ${ev.event_id} | Verified: ${ev.verification_status} | IsSimulator: ${ev.is_simulator}`);
      } catch {}
    }
  } else {
    console.log('\nNo webhook events logged in webhook-events.jsonl yet.');
  }
}

const args = process.argv.slice(2);
if (args.includes('--check')) {
  checkStatus().catch(console.error);
} else {
  createAndSendInvoice().catch(console.error);
}
