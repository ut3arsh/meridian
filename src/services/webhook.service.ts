import { Prisma, WebhookEvent } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { defaultPaypalClient, PaypalClient } from '../paypal/paypal-client.js';
import { transitionCase } from '../domain/case-state-machine.js';
import { appendEntry } from './ledger.service.js';

const AGENT_LOCK_NAMESPACE = 1001;
const COUNTERPARTY_LOCK_NAMESPACE = 1002;

async function acquireDispatchLocks(
  tx: Prisma.TransactionClient,
  agentId: string,
  recipientEmail: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AGENT_LOCK_NAMESPACE}::int, hashtext(${agentId}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COUNTERPARTY_LOCK_NAMESPACE}::int, hashtext(${recipientEmail.toLowerCase().trim()}))`;
}

/**
 * Persists an incoming webhook event idempotently.
 * Returns { event, isDuplicate }.
 */
export async function recordWebhookEvent(
  paypalEventId: string,
  eventType: string,
  resourceId: string | null,
  payload: unknown
): Promise<{ event: WebhookEvent; isDuplicate: boolean }> {
  const existing = await prisma.webhookEvent.findUnique({
    where: { paypalEventId },
  });

  if (existing) {
    return { event: existing, isDuplicate: true };
  }

  try {
    const event = await prisma.webhookEvent.create({
      data: {
        paypalEventId,
        eventType,
        resourceId,
        payload: payload as Prisma.InputJsonValue,
        processingStatus: 'RECEIVED',
      },
    });
    return { event, isDuplicate: false };
  } catch (err: unknown) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const raced = await prisma.webhookEvent.findUniqueOrThrow({
        where: { paypalEventId },
      });
      return { event: raced, isDuplicate: true };
    }
    throw err;
  }
}

interface WebhookResourcePayload {
  id?: string;
  invoice?: {
    id?: string;
    status?: string;
    amount?: { currency_code?: string; value?: string };
    detail?: { invoice_date?: string; metadata?: { paid_amount?: string } };
    payments?: {
      paid_amount?: { currency_code?: string; value?: string };
      transactions?: Array<{ payment_id?: string; payment_date?: string }>;
    };
    [key: string]: unknown;
  };
  status?: string;
  amount?: { currency_code?: string; value?: string };
  detail?: { invoice_date?: string; metadata?: { paid_amount?: string } };
  payments?: {
    paid_amount?: { currency_code?: string; value?: string };
    transactions?: Array<{ payment_id?: string; payment_date?: string }>;
  };
  [key: string]: unknown;
}

/**
 * Processes pending RECEIVED webhook events oldest-first with row locking.
 */
export async function processWebhookEventsOnce(): Promise<{
  processed: number;
  failures: number;
  ignored: number;
}> {
  let processed = 0;
  let failures = 0;
  let ignored = 0;

  // Process up to 20 oldest RECEIVED events
  const events = await prisma.$queryRaw<Array<WebhookEvent>>`
    SELECT
      id,
      paypal_event_id AS "paypalEventId",
      event_type AS "eventType",
      resource_id AS "resourceId",
      payload,
      processing_status AS "processingStatus",
      attempts,
      last_error AS "lastError",
      received_at AS "receivedAt",
      processed_at AS "processedAt"
    FROM webhook_events
    WHERE processing_status = 'RECEIVED'
    ORDER BY received_at ASC
    LIMIT 20
    FOR UPDATE SKIP LOCKED;
  `;

  for (const rawEvent of events) {
    const event = {
      id: rawEvent.id,
      paypalEventId: rawEvent.paypalEventId,
      eventType: rawEvent.eventType,
      resourceId: rawEvent.resourceId,
      payload: rawEvent.payload,
      processingStatus: rawEvent.processingStatus,
      attempts: rawEvent.attempts ?? 0,
      lastError: rawEvent.lastError,
      receivedAt: rawEvent.receivedAt,
      processedAt: rawEvent.processedAt,
    };

    try {
      if (event.eventType === 'INVOICING.INVOICE.PAID') {
        const payloadObj = (typeof event.payload === 'object' && event.payload !== null
          ? event.payload
          : {}) as Record<string, unknown>;
        const resource = (payloadObj.resource as WebhookResourcePayload | undefined) || {};
        const inv = resource.invoice || resource;
        const draftInvoiceId = event.resourceId || inv.id || resource.id;

        if (!draftInvoiceId) {
          await prisma.webhookEvent.update({
            where: { id: event.id },
            data: { processingStatus: 'IGNORED', processedAt: new Date() },
          });
          ignored++;
          continue;
        }

        const caseRow = await prisma.clearinghouseCase.findFirst({
          where: { draftInvoiceId },
        });

        if (!caseRow) {
          // Unknown invoice
          await prisma.webhookEvent.update({
            where: { id: event.id },
            data: { processingStatus: 'IGNORED', processedAt: new Date() },
          });
          ignored++;
          continue;
        }

        if (caseRow.status === 'SETTLED') {
          // Already settled
          await prisma.webhookEvent.update({
            where: { id: event.id },
            data: { processingStatus: 'PROCESSED', processedAt: new Date() },
          });
          processed++;
          continue;
        }

        if (caseRow.status !== 'EXECUTED') {
          // Race condition: webhook arrived before dispatch marked case EXECUTED
          if (event.attempts < 20) {
            await prisma.webhookEvent.update({
              where: { id: event.id },
              data: {
                attempts: event.attempts + 1,
                lastError: `Case in status '${caseRow.status}', waiting for EXECUTED`,
              },
            });
            continue;
          } else {
            await prisma.webhookEvent.update({
              where: { id: event.id },
              data: {
                processingStatus: 'FAILED',
                lastError: 'MAX_ATTEMPTS_REACHED_CASE_NOT_EXECUTED',
                processedAt: new Date(),
              },
            });
            failures++;
            continue;
          }
        }

        // Case is EXECUTED: verify amount and currency
        const paidAmount =
          inv.payments?.paid_amount?.value ||
          inv.amount?.value ||
          inv.detail?.metadata?.paid_amount ||
          resource.payments?.paid_amount?.value ||
          resource.amount?.value ||
          resource.detail?.metadata?.paid_amount;
        const paidCurrency =
          inv.payments?.paid_amount?.currency_code ||
          inv.amount?.currency_code ||
          resource.payments?.paid_amount?.currency_code ||
          resource.amount?.currency_code ||
          'USD';
        const txnId =
          inv.payments?.transactions?.[0]?.payment_id ||
          resource.payments?.transactions?.[0]?.payment_id ||
          inv.id ||
          resource.id ||
          event.paypalEventId;
        const paymentDate =
          inv.payments?.transactions?.[0]?.payment_date ||
          inv.detail?.invoice_date ||
          resource.payments?.transactions?.[0]?.payment_date ||
          resource.detail?.invoice_date ||
          new Date().toISOString();

        const caseAmountDecimal = new Prisma.Decimal(caseRow.requestedAmount);
        const paidAmountDecimal = new Prisma.Decimal(paidAmount || '0');

        if (!caseAmountDecimal.equals(paidAmountDecimal) || paidCurrency !== caseRow.currency) {
          // Amount / Currency mismatch
          await appendEntry({
            caseId: caseRow.id,
            actionType: 'SETTLEMENT_MISMATCH',
            amount: paidAmountDecimal.toFixed(2),
            currency: paidCurrency,
            status: 'EXECUTED',
            payload: {
              expectedAmount: caseAmountDecimal.toFixed(2),
              actualAmount: paidAmountDecimal.toFixed(2),
              expectedCurrency: caseRow.currency,
              actualCurrency: paidCurrency,
              draftInvoiceId,
            },
          });

          await prisma.webhookEvent.update({
            where: { id: event.id },
            data: {
              processingStatus: 'FAILED',
              lastError: 'SETTLEMENT_MISMATCH',
              processedAt: new Date(),
            },
          });
          failures++;
          continue;
        }

        // Amount & currency match: Transition to SETTLED
        await prisma.$transaction(
          async (tx) => {
            await acquireDispatchLocks(tx, caseRow.agentId, caseRow.recipientEmail);

            await transitionCase(tx, caseRow.id, 'EXECUTED', 'SETTLED', {
              settlementTxnId: txnId,
              settledAmount: paidAmountDecimal,
              settledAt: new Date(paymentDate),
            });

            await appendEntry(
              {
                caseId: caseRow.id,
                actionType: 'SETTLED',
                amount: paidAmountDecimal.toFixed(2),
                currency: caseRow.currency,
                status: 'SETTLED',
                payload: {
                  settlementTxnId: txnId,
                  settledAmount: paidAmountDecimal.toFixed(2),
                  settledAt: new Date(paymentDate).toISOString(),
                  draftInvoiceId,
                  source: 'WEBHOOK',
                  webhookEventId: event.paypalEventId,
                },
              },
              tx
            );
          },
          { maxWait: 10000, timeout: 15000 }
        );

        await prisma.webhookEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: 'PROCESSED',
            processedAt: new Date(),
          },
        });
        processed++;
      } else {
        // Other events are IGNORED
        await prisma.webhookEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: 'IGNORED',
            processedAt: new Date(),
          },
        });
        ignored++;
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          processingStatus: 'FAILED',
          lastError: errorMsg,
          processedAt: new Date(),
        },
      });
      failures++;
    }
  }

  return { processed, failures, ignored };
}

/**
 * Reconciles lagging cases in TOKEN_ISSUED or EXECUTED older than 2 minutes.
 * Never moves a case backwards.
 */
export async function reconcileLaggingCasesOnce(
  client: PaypalClient = defaultPaypalClient
): Promise<number> {
  const threshold = new Date(Date.now() - 2 * 60 * 1000);

  const laggingCases = await prisma.clearinghouseCase.findMany({
    where: {
      status: { in: ['TOKEN_ISSUED', 'EXECUTED'] },
      createdAt: { lte: threshold },
      draftInvoiceId: { not: null },
    },
  });

  let reconciledCount = 0;

  for (const caseRow of laggingCases) {
    // Skip cases with no draft ID or synthetic/demo cases that have no upstream PayPal invoice
    const isSynthetic =
      (caseRow.policyDecision && typeof caseRow.policyDecision === 'object' && (caseRow.policyDecision as Record<string, unknown>).synthetic === true) ||
      (caseRow.intentSummary && caseRow.intentSummary.startsWith('[SYNTHETIC]')) ||
      (caseRow.draftInvoiceId && (caseRow.draftInvoiceId.startsWith('INV2-SYNTH-') || caseRow.draftInvoiceId.startsWith('SYNTH-') || caseRow.draftInvoiceId.startsWith('INV2-DEMO-')));
    if (!caseRow.draftInvoiceId || isSynthetic) continue;

    try {
      const invoice = await client.getInvoice(caseRow.draftInvoiceId);
      const paypalStatus = invoice.status.toUpperCase();

      if (caseRow.status === 'TOKEN_ISSUED' && (paypalStatus === 'SENT' || paypalStatus === 'PAID')) {
        await prisma.$transaction(
          async (tx) => {
            await acquireDispatchLocks(tx, caseRow.agentId, caseRow.recipientEmail);

            await transitionCase(tx, caseRow.id, 'TOKEN_ISSUED', 'EXECUTED');

            await appendEntry(
              {
                caseId: caseRow.id,
                actionType: 'RECONCILED',
                amount: new Prisma.Decimal(caseRow.requestedAmount).toFixed(2),
                currency: caseRow.currency,
                status: 'EXECUTED',
                payload: {
                  from: 'TOKEN_ISSUED',
                  to: 'EXECUTED',
                  paypalStatus,
                  draftInvoiceId: caseRow.draftInvoiceId,
                },
              },
              tx
            );
          },
          { maxWait: 10000, timeout: 15000 }
        );
        reconciledCount++;
      } else if (
        caseRow.status === 'EXECUTED' &&
        (paypalStatus === 'PAID' || paypalStatus === 'MARKED_AS_PAID')
      ) {
        // Reconcile grace window:
        // Settle a PAID invoice only when payments.transactions[0].payment_date_time is older than grace window
        // (if missing, wait until case has been EXECUTED for 10 minutes).
        const rawPayments = (invoice.raw as Record<string, unknown> | undefined)?.payments as
          | { transactions?: Array<{ payment_date_time?: string; payment_date?: string }> }
          | undefined;
        const rawTxn = rawPayments?.transactions?.[0];
        const paymentDateTimeStr =
          invoice.paymentDateTime || rawTxn?.payment_date_time || rawTxn?.payment_date || null;

        if (paymentDateTimeStr) {
          const paymentTimeMs = new Date(paymentDateTimeStr).getTime();
          if (!isNaN(paymentTimeMs)) {
            const elapsedSeconds = (Date.now() - paymentTimeMs) / 1000;
            if (elapsedSeconds < env.RECONCILE_GRACE_SECONDS) {
              // Inside grace window, wait for webhook to settle
              continue;
            }
          }
        } else {
          // payments.transactions[0].payment_date_time missing: wait until EXECUTED for 10 minutes
          const executedEntry = await prisma.auditLedgerEntry.findFirst({
            where: { caseId: caseRow.id, status: 'EXECUTED' },
            orderBy: { recordedAt: 'asc' },
          });
          const executedTimeMs = executedEntry?.recordedAt?.getTime() ?? caseRow.createdAt.getTime();
          const elapsedSeconds = (Date.now() - executedTimeMs) / 1000;
          if (elapsedSeconds < 10 * 60) {
            continue;
          }
        }

        await prisma.$transaction(
          async (tx) => {
            await acquireDispatchLocks(tx, caseRow.agentId, caseRow.recipientEmail);

            const settledAmount = new Prisma.Decimal(invoice.totalAmount);
            const realPaymentId = invoice.paymentId ?? null;
            const settledAt = paymentDateTimeStr ? new Date(paymentDateTimeStr) : new Date();

            await transitionCase(tx, caseRow.id, 'EXECUTED', 'SETTLED', {
              settlementTxnId: realPaymentId,
              settledAmount,
              settledAt,
            });

            await appendEntry(
              {
                caseId: caseRow.id,
                actionType: 'RECONCILED',
                amount: settledAmount.toFixed(2),
                currency: caseRow.currency,
                status: 'SETTLED',
                payload: {
                  from: 'EXECUTED',
                  to: 'SETTLED',
                  paypalStatus,
                  draftInvoiceId: caseRow.draftInvoiceId,
                  settlementTxnId: realPaymentId,
                  source: 'RECONCILIATION',
                  ...(realPaymentId === null ? { reason: 'PAYPAL_PROVIDED_NO_PAYMENT_ID' } : {}),
                },
              },
              tx
            );
          },
          { maxWait: 10000, timeout: 15000 }
        );
        reconciledCount++;
      }
    } catch (err) {
      console.error(`Reconciliation failed for case ${caseRow.id}:`, err);
    }
  }

  return reconciledCount;
}

let workerIntervalId: NodeJS.Timeout | null = null;

/**
 * Starts the background webhook and reconciliation worker.
 * Disabled by default in test environment.
 */
export function startWebhookWorker(intervalMs: number = env.WEBHOOK_WORKER_INTERVAL_MS): void {
  if (workerIntervalId !== null || env.NODE_ENV === 'test') {
    return;
  }

  workerIntervalId = setInterval(async () => {
    try {
      await processWebhookEventsOnce();
      await reconcileLaggingCasesOnce();
    } catch (err) {
      console.error('Webhook worker tick error:', err);
    }
  }, intervalMs);
}

export function stopWebhookWorker(): void {
  if (workerIntervalId !== null) {
    clearInterval(workerIntervalId);
    workerIntervalId = null;
  }
}
