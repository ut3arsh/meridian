import { PAYPAL_BASE_URL, SANDBOX_BUYER_EMAIL, fetchOAuthToken, redactSecrets } from './common.js';

async function main() {
  console.log('===============================================================');
  console.log('STEP 3: Invoicing Path');
  console.log('===============================================================');

  const { token } = await fetchOAuthToken();
  const bearerHeaders = {
    'Authorization': `Bearer [REDACTED_ACCESS_TOKEN]`,
    'Content-Type': 'application/json',
  };
  const actualHeaders = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const invoiceNumber = `INV-${Date.now()}`;

  // --- 3.1: CREATE DRAFT INVOICE ---
  console.log('\n---------------------------------------------------------------');
  console.log('3.1: Create Draft Invoice (POST /v2/invoicing/invoices)');
  console.log('---------------------------------------------------------------');

  const draftPayload = {
    detail: {
      invoice_number: invoiceNumber,
      reference: 'deal-spike-invoice-01',
      invoice_date: new Date().toISOString().split('T')[0],
      currency_code: 'USD',
      note: 'Invoice for clearinghouse services.',
      term: 'DUE_ON_RECEIPT',
      memo: 'Spike Invoicing Assessment',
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
            given_name: 'Jordan',
            surname: 'Buyer',
          },
          email_address: SANDBOX_BUYER_EMAIL,
        },
      },
    ],
    items: [
      {
        name: 'Clearinghouse Verification Service',
        description: 'Automated invoice workflow verification',
        quantity: '1',
        unit_amount: {
          currency_code: 'USD',
          value: '120.00',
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

  const draftReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v2/invoicing/invoices`,
    headers: bearerHeaders,
    body: draftPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(draftReqInfo, null, 2));

  const draftRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(draftPayload),
  });

  const draftRaw = (await draftRes.json()) as any;
  const draftRedacted = redactSecrets(draftRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${draftRes.status}) ---`);
  console.log(JSON.stringify(draftRedacted, null, 2));

  // Extract Invoice ID
  let invoiceId = draftRaw.id;
  if (!invoiceId && draftRaw.href) {
    const parts = draftRaw.href.split('/');
    invoiceId = parts[parts.length - 1];
  }

  if (!draftRes.ok || !invoiceId) {
    console.error(`Draft invoice creation failed with status ${draftRes.status}`);
    process.exit(1);
  }

  // Verify status is DRAFT
  console.log(`\n--- VERIFYING STATUS (GET /v2/invoicing/invoices/${invoiceId}) ---`);
  const getDraftRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}`, {
    headers: actualHeaders,
  });
  const getDraftRaw = (await getDraftRes.json()) as any;
  console.log(`Invoice Status: ${getDraftRaw.status}`);

  // --- 3.2: SEND INVOICE ---
  console.log('\n---------------------------------------------------------------');
  console.log(`3.2: Send Invoice (POST /v2/invoicing/invoices/${invoiceId}/send)`);
  console.log('---------------------------------------------------------------');

  const sendPayload = {
    send_to_recipient: true,
  };

  const sendReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}/send`,
    headers: bearerHeaders,
    body: sendPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(sendReqInfo, null, 2));

  const sendRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}/send`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(sendPayload),
  });

  let sendRaw: any;
  const sendText = await sendRes.text();
  try {
    sendRaw = JSON.parse(sendText);
  } catch {
    sendRaw = sendText;
  }
  const sendRedacted = redactSecrets(sendRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${sendRes.status}) ---`);
  console.log(JSON.stringify(sendRedacted, null, 2));

  // Verify status changed to SENT
  console.log(`\n--- VERIFYING STATUS (GET /v2/invoicing/invoices/${invoiceId}) ---`);
  const getSentRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}`, {
    headers: actualHeaders,
  });
  const getSentRaw = (await getSentRes.json()) as any;
  console.log(`Invoice Status After Send: ${getSentRaw.status}`);
  const payerViewLink = getSentRaw.links?.find((l: any) => l.rel === 'payer-view')?.href || `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}`;
  console.log(`Hosted Payer View Link: ${payerViewLink}`);

  // --- 3.3: PAY INVOICE WITH THE SANDBOX BUYER ---
  console.log('\n---------------------------------------------------------------');
  console.log(`3.3: Record Payment for Invoice (POST /v2/invoicing/invoices/${invoiceId}/payments)`);
  console.log('---------------------------------------------------------------');

  const payPayload = {
    method: 'PAYPAL',
    payment_date: new Date().toISOString().split('T')[0],
    amount: {
      currency_code: 'USD',
      value: '120.00',
    },
    note: `Payment received from sandbox buyer ${SANDBOX_BUYER_EMAIL}`,
  };

  const payReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}/payments`,
    headers: bearerHeaders,
    body: payPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(payReqInfo, null, 2));

  const payRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}/payments`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(payPayload),
  });

  const payRaw = (await payRes.json()) as any;
  const payRedacted = redactSecrets(payRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${payRes.status}) ---`);
  console.log(JSON.stringify(payRedacted, null, 2));

  // Verify status changed to MARKED_AS_PAID
  console.log(`\n--- VERIFYING STATUS (GET /v2/invoicing/invoices/${invoiceId}) ---`);
  const getPaidRes = await fetch(`${PAYPAL_BASE_URL}/v2/invoicing/invoices/${invoiceId}`, {
    headers: actualHeaders,
  });
  const getPaidRaw = (await getPaidRes.json()) as any;
  const getPaidRedacted = redactSecrets(getPaidRaw);

  console.log('\n--- RAW FINAL INVOICE OBJECT (SECRETS REDACTED) ---');
  console.log(JSON.stringify(getPaidRedacted, null, 2));

  console.log('\n===============================================================');
  console.log('STEP 3 SUMMARY & STATUS LIFECYCLE:');
  console.log(`- Created Draft: ${getDraftRaw.status}`);
  console.log(`- Sent to Buyer: ${getSentRaw.status}`);
  console.log(`- Recorded Payment: ${getPaidRaw.status}`);
  console.log(`- Payment ID: ${payRaw.payment_id}`);
  console.log(`- Paid Amount: ${getPaidRaw.payments?.paid_amount?.value} ${getPaidRaw.payments?.paid_amount?.currency_code}`);
  console.log(`- Hosted Payer View Link: ${payerViewLink}`);
  console.log('===============================================================');
}

main().catch((err) => {
  console.error('Fatal error in Step 3:', err);
  process.exit(1);
});
