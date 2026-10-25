import { Prisma, ClearinghouseCase } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { defaultPaypalClient, PaypalClient } from '../paypal/paypal-client.js';
import { PaypalApiError } from '../paypal/paypal-errors.js';
import { mintActionToken, verifyAndConsumeToken } from '../tokens/token-service.js';
import { transitionCase } from '../domain/case-state-machine.js';
import { appendEntry } from './ledger.service.js';

const AGENT_LOCK_NAMESPACE = 1001;
const COUNTERPARTY_LOCK_NAMESPACE = 1002;

/**
 * Acquires deterministic PostgreSQL advisory transaction locks for agent and counterparty.
 * Must be called in order: agent (1001) -> counterparty (1002) -> ledger (in appendEntry).
 */
async function acquireDispatchLocks(
  tx: Prisma.TransactionClient,
  agentId: string,
  recipientEmail: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AGENT_LOCK_NAMESPACE}::int, hashtext(${agentId}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COUNTERPARTY_LOCK_NAMESPACE}::int, hashtext(${recipientEmail.toLowerCase().trim()}))`;
}

export interface DispatchResult {
  dispatched: boolean;
  status: string;
  draftInvoiceId?: string | null;
  paypalInvoiceNumber?: string | null;
  error?: string;
}

/**
 * Orchestrates the dispatch of a policy-cleared case to PayPal.
 * Enforces:
 *  1. Short DB transactions that commit BEFORE any outbound network calls.
 *  2. Read-back verification against the created draft before token issuance.
 *  3. Single-use token minting and burn-before-send (at-most-once semantics).
 *  4. Strict state machine transitions and ledger-last immutability.
 */
export async function dispatchCase(
  caseId: string,
  client: PaypalClient = defaultPaypalClient
): Promise<DispatchResult> {
  if (!env.PAYPAL_DISPATCH_ENABLED) {
    const existing = await prisma.clearinghouseCase.findUnique({ where: { id: caseId } });
    return {
      dispatched: false,
      status: existing?.status || 'UNKNOWN',
    };
  }

  // 1. Initial State Check & Lock
  const initialCase = await prisma.clearinghouseCase.findUnique({ where: { id: caseId } });
  if (!initialCase || initialCase.status !== 'CLEARED') {
    return {
      dispatched: false,
      status: initialCase?.status || 'NOT_FOUND',
    };
  }

  // -------------------------------------------------------------
  // STEP 1: Create Draft Invoice (if not already created)
  // -------------------------------------------------------------
  let draftInvoiceId = initialCase.draftInvoiceId;
  let paypalInvoiceNumber = initialCase.paypalInvoiceNumber;

  if (!draftInvoiceId) {
    let draftResult: { id: string; invoiceNumber: string; raw: unknown; adopted?: boolean };
    try {
      draftResult = await client.createDraftInvoice(initialCase);
    } catch (err: unknown) {
      if (err instanceof PaypalApiError && err.issue === 'DUPLICATE_NUMBER_MISMATCH') {
        const shortHex = initialCase.id.replace(/-/g, '').substring(0, 12).toUpperCase();
        const expectedInvoiceNumber = `MER-${shortHex}`;
        await prisma.$transaction(
          async (tx) => {
            await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);
            await transitionCase(tx, caseId, 'CLEARED', 'FAILED', {
              failureReason: 'DUPLICATE_NUMBER_MISMATCH',
            });
            await appendEntry(
              {
                caseId,
                actionType: 'DUPLICATE_NUMBER_MISMATCH',
                amount: new Prisma.Decimal(initialCase.requestedAmount).toFixed(2),
                currency: initialCase.currency,
                status: 'FAILED',
                payload: {
                  invoiceNumber: expectedInvoiceNumber,
                  error: err.message,
                },
              },
              tx
            );
          },
          { maxWait: 10000, timeout: 15000 }
        );

        return {
          dispatched: false,
          status: 'FAILED',
          error: 'DUPLICATE_NUMBER_MISMATCH',
        };
      }

      const errorMsg = err instanceof PaypalApiError ? err.message : (err instanceof Error ? err.message : String(err));
      return {
        dispatched: false,
        status: 'CLEARED',
        error: `Draft creation failed: ${errorMsg}`,
      };
    }

    draftInvoiceId = draftResult.id;
    paypalInvoiceNumber = draftResult.invoiceNumber;
    const isAdopted = !!draftResult.adopted;

    // Short DB transaction to persist draft info and record DRAFT_CREATED or DRAFT_ADOPTED ledger entry
    await prisma.$transaction(
      async (tx) => {
        await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);

        // Verify case is still CLEARED
        const current = await tx.clearinghouseCase.findUniqueOrThrow({ where: { id: caseId } });
        if (current.status !== 'CLEARED') {
          throw new Error(`Case status changed to ${current.status} during draft creation`);
        }

        await tx.clearinghouseCase.update({
          where: { id: caseId },
          data: {
            draftInvoiceId,
            paypalInvoiceNumber,
          },
        });

        await appendEntry(
          {
            caseId,
            actionType: isAdopted ? 'DRAFT_ADOPTED' : 'DRAFT_CREATED',
            amount: new Prisma.Decimal(initialCase.requestedAmount).toFixed(2),
            currency: initialCase.currency,
            status: 'CLEARED',
            payload: {
              draftInvoiceId,
              paypalInvoiceNumber,
              ...(isAdopted ? { adopted: true } : {}),
            },
          },
          tx
        );
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }

  // -------------------------------------------------------------
  // STEP 2: Read-Back Verification
  // -------------------------------------------------------------
  let verifiedInvoice;
  try {
    verifiedInvoice = await client.getInvoice(draftInvoiceId);
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      dispatched: false,
      status: 'CLEARED',
      draftInvoiceId,
      error: `Failed to read back invoice draft: ${errorMsg}`,
    };
  }

  // Check draft match
  const requestedDecimal = new Prisma.Decimal(initialCase.requestedAmount);
  const returnedDecimal = new Prisma.Decimal(verifiedInvoice.totalAmount);
  const diff: Record<string, { expected: unknown; actual: unknown }> = {};

  if (verifiedInvoice.status !== 'DRAFT') {
    diff['status'] = { expected: 'DRAFT', actual: verifiedInvoice.status };
  }
  if (verifiedInvoice.currency !== initialCase.currency) {
    diff['currency'] = { expected: initialCase.currency, actual: verifiedInvoice.currency };
  }
  if (verifiedInvoice.recipientEmail.toLowerCase().trim() !== initialCase.recipientEmail.toLowerCase().trim()) {
    diff['recipientEmail'] = {
      expected: initialCase.recipientEmail.toLowerCase().trim(),
      actual: verifiedInvoice.recipientEmail.toLowerCase().trim(),
    };
  }
  if (!requestedDecimal.equals(returnedDecimal)) {
    diff['amount'] = {
      expected: requestedDecimal.toFixed(2),
      actual: returnedDecimal.toFixed(2),
    };
  }

  if (Object.keys(diff).length > 0) {
    // Mismatch detected: fail case and log DRAFT_MISMATCH
    await prisma.$transaction(
      async (tx) => {
        await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);

        await transitionCase(tx, caseId, 'CLEARED', 'FAILED', {
          failureReason: 'DRAFT_MISMATCH',
        });

        await appendEntry(
          {
            caseId,
            actionType: 'DRAFT_MISMATCH',
            amount: requestedDecimal.toFixed(2),
            currency: initialCase.currency,
            status: 'FAILED',
            payload: {
              draftInvoiceId,
              diff,
            },
          },
          tx
        );
      },
      { maxWait: 10000, timeout: 15000 }
    );

    return {
      dispatched: false,
      status: 'FAILED',
      draftInvoiceId,
      error: 'DRAFT_MISMATCH',
    };
  }

  // -------------------------------------------------------------
  // STEP 3 & 4: Mint Action Token & Burn-Before-Send
  // -------------------------------------------------------------
  let grant;
  await prisma.$transaction(
    async (tx) => {
      await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);

      const refreshedCase = await tx.clearinghouseCase.findUniqueOrThrow({ where: { id: caseId } });
      if (refreshedCase.status !== 'CLEARED') {
        throw new Error(`Cannot mint token: case status is ${refreshedCase.status}, expected CLEARED`);
      }

      // 3. Mint Token (transitions CLEARED -> TOKEN_ISSUED and appends TOKEN_ISSUED)
      const tokenString = await mintActionToken(tx, refreshedCase);

      // 4. Burn-before-send (consumes token and appends TOKEN_CONSUMED)
      grant = await verifyAndConsumeToken(tokenString, tx);
    },
    { maxWait: 10000, timeout: 15000 }
  );

  if (!grant) {
    throw new Error('Failed to acquire ExecutionGrant');
  }

  // -------------------------------------------------------------
  // STEP 5: Send Invoice via PayPal (Outside DB Transaction)
  // -------------------------------------------------------------
  try {
    const sendResult = await client.sendInvoice(draftInvoiceId, grant);

    // On success: transition TOKEN_ISSUED -> EXECUTED and append INVOICE_SENT
    await prisma.$transaction(
      async (tx) => {
        await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);

        await transitionCase(tx, caseId, 'TOKEN_ISSUED', 'EXECUTED');

        await appendEntry(
          {
            caseId,
            actionType: 'INVOICE_SENT',
            amount: requestedDecimal.toFixed(2),
            currency: initialCase.currency,
            status: 'EXECUTED',
            payload: {
              draftInvoiceId,
              paypalInvoiceNumber,
              payerViewUrl: sendResult.payerViewUrl,
            },
          },
          tx
        );
      },
      { maxWait: 10000, timeout: 15000 }
    );

    return {
      dispatched: true,
      status: 'EXECUTED',
      draftInvoiceId,
      paypalInvoiceNumber,
    };
  } catch (sendErr: unknown) {
    // Send failed or timed out: transition TOKEN_ISSUED -> FAILED and append SEND_FAILED
    const errorName = sendErr instanceof PaypalApiError ? sendErr.errorName || 'SEND_ERROR' : 'NETWORK_ERROR';
    const issue = sendErr instanceof PaypalApiError ? sendErr.issue || sendErr.message : (sendErr instanceof Error ? sendErr.message : String(sendErr));

    await prisma.$transaction(
      async (tx) => {
        await acquireDispatchLocks(tx, initialCase.agentId, initialCase.recipientEmail);

        await transitionCase(tx, caseId, 'TOKEN_ISSUED', 'FAILED', {
          failureReason: issue,
        });

        await appendEntry(
          {
            caseId,
            actionType: 'SEND_FAILED',
            amount: requestedDecimal.toFixed(2),
            currency: initialCase.currency,
            status: 'FAILED',
            payload: {
              draftInvoiceId,
              errorName,
              issue,
            },
          },
          tx
        );
      },
      { maxWait: 10000, timeout: 15000 }
    );

    return {
      dispatched: false,
      status: 'FAILED',
      draftInvoiceId,
      error: issue,
    };
  }
}
