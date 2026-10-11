import express, { Request, Response } from 'express';
import { PAYPAL_BASE_URL, PAYPAL_WEBHOOK_ID, PORT, fetchOAuthToken, redactSecrets, validateCredentials } from './common.js';

const app = express();

// Capture raw body buffer for cryptographically accurate signature verification
app.use(
  express.raw({
    type: '*/*',
    limit: '2mb',
  })
);

app.post(['/webhook', '/'], async (req: Request, res: Response) => {
  console.log('\n===============================================================');
  console.log(`[${new Date().toISOString()}] Received Webhook Event`);
  console.log('===============================================================');

  const rawBuffer = req.body as Buffer;
  const rawBodyString = rawBuffer ? rawBuffer.toString('utf-8') : '';

  let eventPayload: any = null;
  try {
    eventPayload = JSON.parse(rawBodyString);
  } catch {
    console.error('Failed to parse webhook JSON payload');
    res.status(400).send('Invalid JSON');
    return;
  }

  const eventType = eventPayload?.event_type || 'UNKNOWN';
  const eventId = eventPayload?.id || 'UNKNOWN';
  const isSimulator = eventId.startsWith('WH-SIM') || eventPayload?.summary?.toLowerCase().includes('simulator');

  console.log(`Event ID: ${eventId}`);
  console.log(`Event Type: ${eventType}`);
  console.log(`Event Source: ${isSimulator ? 'PAYPAL WEBHOOK SIMULATOR' : 'REAL SANDBOX EVENT'}`);

  const transmissionId = (req.headers['paypal-transmission-id'] as string) || '';
  const transmissionTime = (req.headers['paypal-transmission-time'] as string) || '';
  const certUrl = (req.headers['paypal-cert-url'] as string) || '';
  const authAlgo = (req.headers['paypal-auth-algo'] as string) || '';
  const transmissionSig = (req.headers['paypal-transmission-sig'] as string) || '';

  const webhookId = process.env.PAYPAL_WEBHOOK_ID || PAYPAL_WEBHOOK_ID;

  if (!webhookId) {
    console.warn('\n[WARNING] PAYPAL_WEBHOOK_ID is not configured in .env!');
    console.warn('Webhook received but signature cannot be validated without PAYPAL_WEBHOOK_ID.');
    res.status(200).json({ status: 'received_unverified', reason: 'PAYPAL_WEBHOOK_ID not set' });
    return;
  }

  try {
    const { token } = await fetchOAuthToken();

    const verificationPayload = {
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: webhookId,
      webhook_event: eventPayload,
    };

    console.log('\n--- VERIFICATION REQUEST (POST /v1/notifications/verify-webhook-signature) ---');
    console.log(JSON.stringify(redactSecrets(verificationPayload), null, 2));

    const verifyRes = await fetch(`${PAYPAL_BASE_URL}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(verificationPayload),
    });

    const verifyData = (await verifyRes.json()) as any;
    console.log(`\n--- VERIFICATION RESPONSE (HTTP ${verifyRes.status}) ---`);
    console.log(JSON.stringify(verifyData, null, 2));

    const verificationStatus = verifyData.verification_status; // "SUCCESS" | "FAILURE"
    console.log(`\nVERIFICATION STATUS: ${verificationStatus}`);

    if (isSimulator) {
      console.log('CLASSIFICATION: UNVERIFIABLE (PayPal Simulator event)');
    } else if (verificationStatus === 'SUCCESS') {
      console.log('CLASSIFICATION: PASS (Real sandbox-generated event verified successfully)');
    } else {
      console.log('CLASSIFICATION: FAIL (Signature verification failed for event)');
    }

    const eventRecord = {
      timestamp: new Date().toISOString(),
      event_id: eventId,
      event_type: eventType,
      is_simulator: isSimulator,
      verification_status: verificationStatus,
      raw_event: eventPayload,
      headers: {
        'paypal-auth-algo': authAlgo,
        'paypal-cert-url': certUrl,
        'paypal-transmission-id': transmissionId,
        'paypal-transmission-sig': transmissionSig,
        'paypal-transmission-time': transmissionTime,
      },
    };

    try {
      const fs = await import('fs');
      fs.appendFileSync('webhook-events.jsonl', JSON.stringify(eventRecord) + '\n');
    } catch (fsErr) {
      console.error('Failed to append to webhook-events.jsonl:', fsErr);
    }

    res.status(200).json({
      received: true,
      event_id: eventId,
      event_type: eventType,
      verification_status: verificationStatus,
      classification: isSimulator ? 'unverifiable' : verificationStatus === 'SUCCESS' ? 'pass' : 'fail',
    });
  } catch (err: any) {
    console.error('Error during webhook signature verification:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    webhook_id_configured: !!(process.env.PAYPAL_WEBHOOK_ID || PAYPAL_WEBHOOK_ID),
    time: new Date().toISOString(),
  });
});

app.listen(PORT, () => {
  console.log('===============================================================');
  console.log(`PayPal Webhook Listener running on http://localhost:${PORT}`);
  console.log(`Webhook endpoint: http://localhost:${PORT}/webhook`);
  console.log(`Configured PAYPAL_WEBHOOK_ID: ${PAYPAL_WEBHOOK_ID ? PAYPAL_WEBHOOK_ID : '[NOT SET YET]'}`);
  console.log('===============================================================');
  if (!PAYPAL_WEBHOOK_ID) {
    console.log('NOTE: To test Step 4, set PAYPAL_WEBHOOK_ID in .env after registering');
    console.log('your public tunneling URL (e.g. via ngrok or cloudflared) with PayPal.');
  }
});
