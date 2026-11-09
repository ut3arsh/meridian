#!/usr/bin/env node
/**
 * scripts/register-webhook.ts <baseUrl>
 * Registers a PayPal Invoicing webhook for INVOICING.INVOICE.PAID at <baseUrl>/api/webhooks/paypal.
 * RESTRICTED TO PAYPAL SANDBOX ONLY.
 */

import { env } from '../src/config/env.js';
import { PayPalClient } from '../src/paypal/paypal-client.js';

interface WebhookItem {
  id: string;
  url: string;
  event_types: Array<{ name: string; description?: string }>;
}

interface WebhookListResponse {
  webhooks?: WebhookItem[];
}

async function main() {
  const baseUrlArg = process.argv[2];
  if (!baseUrlArg) {
    console.error('Usage: npx tsx scripts/register-webhook.ts <baseUrl>');
    console.error('Example: npx tsx scripts/register-webhook.ts https://meridian-demo.onrender.com');
    process.exit(1);
  }

  const cleanBaseUrl = baseUrlArg.replace(/\/+$/, '');
  const targetWebhookUrl = `${cleanBaseUrl}/api/webhooks/paypal`;

  // Sandbox guard
  const paypalBaseUrl = env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
  if (!paypalBaseUrl.includes('sandbox.paypal.com')) {
    console.error('[SECURITY ERROR] Webhook auto-registration is strictly restricted to PayPal Sandbox.');
    console.error(`Current PAYPAL_BASE_URL: ${paypalBaseUrl}`);
    process.exit(1);
  }

  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    console.error('[ERROR] Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET in environment.');
    process.exit(1);
  }

  console.log(`Connecting to PayPal Sandbox: ${paypalBaseUrl}`);
  console.log(`Target webhook URL: ${targetWebhookUrl}`);

  const paypalClient = new PayPalClient({
    clientId: env.PAYPAL_CLIENT_ID,
    clientSecret: env.PAYPAL_CLIENT_SECRET,
    baseUrl: paypalBaseUrl,
  });

  const accessToken = await paypalClient.getAccessToken();

  // 1. List existing webhooks (id and url only)
  console.log('\n--- Fetching Existing Sandbox Webhooks ---');
  const listRes = await fetch(`${paypalBaseUrl}/v1/notifications/webhooks`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!listRes.ok) {
    const errorBody = await listRes.text();
    console.error(`Failed to list webhooks: HTTP ${listRes.status} ${errorBody}`);
    process.exit(1);
  }

  const listData = (await listRes.json()) as WebhookListResponse;
  const webhooks = listData.webhooks || [];

  if (webhooks.length === 0) {
    console.log('No webhooks currently registered in this sandbox account.');
  } else {
    for (const hook of webhooks) {
      console.log(`- ID: ${hook.id} | URL: ${hook.url}`);
    }
  }

  // 2. Check if target webhook already exists
  const existing = webhooks.find((w) => w.url.toLowerCase() === targetWebhookUrl.toLowerCase());
  if (existing) {
    console.log(`\n[SUCCESS] Webhook already registered for ${targetWebhookUrl}`);
    console.log(`Webhook ID: ${existing.id}`);
    return;
  }

  // 3. Create webhook for INVOICING.INVOICE.PAID
  console.log(`\nCreating webhook for INVOICING.INVOICE.PAID...`);
  const createRes = await fetch(`${paypalBaseUrl}/v1/notifications/webhooks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      url: targetWebhookUrl,
      event_types: [
        {
          name: 'INVOICING.INVOICE.PAID',
        },
      ],
    }),
  });

  if (!createRes.ok) {
    const errorBody = await createRes.text();
    console.error(`Failed to create webhook: HTTP ${createRes.status} ${errorBody}`);
    process.exit(1);
  }

  const newHook = (await createRes.json()) as WebhookItem;
  console.log('\n[SUCCESS] Webhook created successfully!');
  console.log(`Webhook ID: ${newHook.id}`);
  console.log(`URL: ${newHook.url}`);
}

main().catch((err) => {
  console.error('Fatal error registering webhook:', err);
  process.exit(1);
});
