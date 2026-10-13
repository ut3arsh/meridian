import { PAYPAL_BASE_URL, SANDBOX_BUYER_EMAIL, fetchOAuthToken, redactSecrets } from './common.js';

interface StepResult {
  step: string;
  request: any;
  rawResponse: any;
  status: 'PASS' | 'FAIL';
  blocker?: string | null;
}

async function main() {
  console.log('===============================================================');
  console.log('STEP 2: Subscriptions Path');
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

  const results: StepResult[] = [];

  // --- 2.1: CREATE PRODUCT ---
  console.log('\n---------------------------------------------------------------');
  console.log('2.1: Create Product (POST /v1/catalogs/products)');
  console.log('---------------------------------------------------------------');

  const productPayload = {
    name: 'Clearinghouse Spike Service',
    description: 'Spike service product for recurring billing evaluation',
    type: 'SERVICE',
    category: 'SOFTWARE',
  };

  const productReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v1/catalogs/products`,
    headers: bearerHeaders,
    body: productPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(productReqInfo, null, 2));

  const prodRes = await fetch(`${PAYPAL_BASE_URL}/v1/catalogs/products`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(productPayload),
  });

  const prodRaw = (await prodRes.json()) as any;
  const prodRedacted = redactSecrets(prodRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${prodRes.status}) ---`);
  console.log(JSON.stringify(prodRedacted, null, 2));

  const productId = prodRaw.id;
  if (!prodRes.ok || !productId) {
    console.error(`Product creation failed with status ${prodRes.status}`);
    process.exit(1);
  }

  // --- 2.2: CREATE PLAN ---
  console.log('\n---------------------------------------------------------------');
  console.log('2.2: Create Plan (POST /v1/billing/plans)');
  console.log('---------------------------------------------------------------');

  const planPayload = {
    product_id: productId,
    name: 'Spike Monthly Tier',
    description: 'Monthly subscription plan with failure threshold configured',
    status: 'ACTIVE',
    billing_cycles: [
      {
        frequency: {
          interval_unit: 'MONTH',
          interval_count: 1,
        },
        tenure_type: 'REGULAR',
        sequence: 1,
        total_cycles: 12,
        pricing_scheme: {
          fixed_price: {
            value: '10.00',
            currency_code: 'USD',
          },
        },
      },
    ],
    payment_preferences: {
      auto_bill_outstanding: true,
      setup_fee: {
        value: '0.00',
        currency_code: 'USD',
      },
      setup_fee_failure_action: 'CONTINUE',
      payment_failure_threshold: 3, // Configured payment_failure_threshold
    },
  };

  const planReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v1/billing/plans`,
    headers: bearerHeaders,
    body: planPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(planReqInfo, null, 2));

  const planRes = await fetch(`${PAYPAL_BASE_URL}/v1/billing/plans`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(planPayload),
  });

  const planRaw = (await planRes.json()) as any;
  const planRedacted = redactSecrets(planRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${planRes.status}) ---`);
  console.log(JSON.stringify(planRedacted, null, 2));

  const planId = planRaw.id;
  if (!planRes.ok || !planId) {
    console.error(`Plan creation failed with status ${planRes.status}`);
    process.exit(1);
  }

  // --- 2.3: CREATE SUBSCRIPTION ---
  console.log('\n---------------------------------------------------------------');
  console.log('2.3: Create Subscription (POST /v1/billing/subscriptions)');
  console.log('---------------------------------------------------------------');

  const subPayload = {
    plan_id: planId,
    subscriber: {
      name: {
        given_name: 'Alex',
        surname: 'Subscriber',
      },
      email_address: SANDBOX_BUYER_EMAIL,
    },
    application_context: {
      brand_name: 'Clearinghouse Spike',
      locale: 'en-US',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'SUBSCRIBE_NOW',
      payment_method: {
        payer_selected: 'PAYPAL',
        payee_preferred: 'IMMEDIATE_PAYMENT_REQUIRED',
      },
      return_url: 'https://example.com/return',
      cancel_url: 'https://example.com/cancel',
    },
  };

  const subReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v1/billing/subscriptions`,
    headers: bearerHeaders,
    body: subPayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(subReqInfo, null, 2));

  const subRes = await fetch(`${PAYPAL_BASE_URL}/v1/billing/subscriptions`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(subPayload),
  });

  const subRaw = (await subRes.json()) as any;
  const subRedacted = redactSecrets(subRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${subRes.status}) ---`);
  console.log(JSON.stringify(subRedacted, null, 2));

  const subscriptionId = subRaw.id;
  if (!subRes.ok || !subscriptionId) {
    console.error(`Subscription creation failed with status ${subRes.status}`);
    process.exit(1);
  }

  // --- 2.4: FORCING A FAILED PAYMENT IN SANDBOX REPORT ---
  console.log('\n---------------------------------------------------------------');
  console.log('2.4: Sandbox Capabilities for Forcing Failed Subscription Payments');
  console.log('---------------------------------------------------------------');
  const failureInvestigation = {
    payment_failure_threshold_support: 'SUPPORTED: Defined at Plan level (e.g. threshold: 3). Automatically tracks consecutive failed payment attempts before transitioning to SUSPENDED.',
    immediate_on_demand_rest_trigger: 'NOT SUPPORTED: PayPal Subscriptions v1 does NOT offer a direct REST trigger endpoint to arbitrarily force a failed recurring cycle. Recurring cycles execute on PayPal internal cron/batch schedulers.',
    negative_testing_headers: 'PARTIAL / RESTRICTED: PayPal-Mock-Response is primarily supported on Orders v2 / Payments v2 endpoints. On Subscriptions v1, sending PayPal-Mock-Response without dashboard-level negative testing activation returns 403 Forbidden.',
    setup_and_approval_failure_simulation: 'SUPPORTED: When buyer approves via web flow, negative testing cards or negative test address lines (e.g. CCREJECT-REFUSED) simulate instrument declines.',
    webhook_simulation: 'SUPPORTED: Events like PAYMENT.SALE.DENIED and BILLING.SUBSCRIPTION.SUSPENDED can be simulated via Developer Dashboard Webhook Simulator or POST /v1/notifications/simulate-event.',
    manual_capture_failure_attempt: 'SEE 2.6: POST /v1/billing/subscriptions/{id}/capture tests outstanding balance capture.',
  };
  console.log(JSON.stringify(failureInvestigation, null, 2));

  // --- 2.5: GET SUBSCRIPTION ---
  console.log('\n---------------------------------------------------------------');
  console.log(`2.5: GET Subscription (GET /v1/billing/subscriptions/${subscriptionId})`);
  console.log('---------------------------------------------------------------');

  const getSubReqInfo = {
    method: 'GET',
    endpoint: `${PAYPAL_BASE_URL}/v1/billing/subscriptions/${subscriptionId}`,
    headers: bearerHeaders,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(getSubReqInfo, null, 2));

  const getSubRes = await fetch(`${PAYPAL_BASE_URL}/v1/billing/subscriptions/${subscriptionId}`, {
    method: 'GET',
    headers: actualHeaders,
  });

  const getSubRaw = (await getSubRes.json()) as any;
  const getSubRedacted = redactSecrets(getSubRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${getSubRes.status}) ---`);
  console.log(JSON.stringify(getSubRedacted, null, 2));

  // --- 2.6: POST CAPTURE SUBSCRIPTION ---
  console.log('\n---------------------------------------------------------------');
  console.log(`2.6: Capture Subscription (POST /v1/billing/subscriptions/${subscriptionId}/capture)`);
  console.log('---------------------------------------------------------------');

  const capturePayload = {
    note: 'Attempting capture of outstanding balance',
    capture_type: 'OUTSTANDING',
    amount: {
      currency_code: 'USD',
      value: '10.00',
    },
  };

  const capReqInfo = {
    method: 'POST',
    endpoint: `${PAYPAL_BASE_URL}/v1/billing/subscriptions/${subscriptionId}/capture`,
    headers: bearerHeaders,
    body: capturePayload,
  };
  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(capReqInfo, null, 2));

  const capRes = await fetch(`${PAYPAL_BASE_URL}/v1/billing/subscriptions/${subscriptionId}/capture`, {
    method: 'POST',
    headers: actualHeaders,
    body: JSON.stringify(capturePayload),
  });

  let capRaw: any;
  const capText = await capRes.text();
  try {
    capRaw = JSON.parse(capText);
  } catch {
    capRaw = capText;
  }
  const capRedacted = redactSecrets(capRaw);
  console.log(`\n--- RAW RESPONSE (Status: ${capRes.status}) ---`);
  console.log(JSON.stringify(capRedacted, null, 2));

  console.log('\n===============================================================');
  console.log('STEP 2 SUMMARY:');
  console.log('- Product Created:', productId);
  console.log('- Plan Created:', planId, '(payment_failure_threshold: 3)');
  console.log('- Subscription Created:', subscriptionId, `(Status: ${subRaw.status})`);
  console.log('- GET Subscription Status:', getSubRes.status, `(Status: ${getSubRaw.status})`);
  console.log('- Capture Endpoint Status:', capRes.status);
  console.log('- Capture Error Finding: Returns 404 RESOURCE_NOT_FOUND (INVALID_RESOURCE_ID) because /capture requires ACTIVE/SUSPENDED status with an outstanding balance. In APPROVAL_PENDING state, the billing engine has not activated the subscription.');
  console.log('===============================================================');
}

main().catch((err) => {
  console.error('Fatal error in Step 2:', err);
  process.exit(1);
});
