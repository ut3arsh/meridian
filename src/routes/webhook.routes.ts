import { Router, Request, Response } from 'express';
import express from 'express';
import { defaultPaypalClient } from '../paypal/paypal-client.js';
import { recordWebhookEvent } from '../services/webhook.service.js';

export const webhookRouter = Router();

/**
 * PayPal Webhook Ingestion Endpoint.
 * Uses express.raw with wildcard type to capture raw body bytes for cryptographic verification.
 * Authenticity is verified against PayPal before any event is accepted or stored.
 */
webhookRouter.post(
  '/paypal',
  express.raw({ type: '*/*', limit: '2mb' }),
  async (req: Request, res: Response): Promise<void> => {
    const rawBody = req.body;
    if (!rawBody || (Buffer.isBuffer(rawBody) && rawBody.length === 0)) {
      res.status(400).json({ error: 'Empty webhook payload' });
      return;
    }

    const isValid = await defaultPaypalClient.verifyWebhookSignature(
      req.headers as Record<string, string | undefined>,
      rawBody
    );

    if (!isValid) {
      res.status(400).json({ error: 'Invalid PayPal webhook signature' });
      return;
    }

    let eventPayload: any;
    try {
      const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
      eventPayload = JSON.parse(bodyStr);
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }

    const paypalEventId = eventPayload.id;
    const eventType = eventPayload.event_type || 'UNKNOWN';
    const resourceId = eventPayload.resource?.id || null;

    if (!paypalEventId) {
      res.status(400).json({ error: 'Missing PayPal event id' });
      return;
    }

    const result = await recordWebhookEvent(paypalEventId, eventType, resourceId, eventPayload);

    // Return 200 immediately
    res.status(200).json({
      received: true,
      duplicate: result.isDuplicate,
      eventId: paypalEventId,
    });
  }
);
