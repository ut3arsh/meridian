import crypto from 'node:crypto';
import { Prisma, ClearinghouseCase } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { canonicalize } from '../lib/crypto-ledger.js';
import { appendEntry } from '../services/ledger.service.js';
import { transitionCase } from '../domain/case-state-machine.js';
import { ActionTokenPayload, ExecutionGrant, ActionTokenError } from './token-types.js';

/**
 * Internal grant factory - module-private to src/tokens/
 */
function createExecutionGrant(caseId: string, draftInvoiceId: string, tokenHash: string): ExecutionGrant {
  return {
    caseId,
    draftInvoiceId,
    tokenHash,
  } as ExecutionGrant;
}

/**
 * Appends a TOKEN_REJECTED ledger entry outside any failed transaction.
 * Never logs secrets or token material.
 */
async function logRejection(reason: string, caseId?: string): Promise<void> {
  try {
    await appendEntry({
      caseId: caseId ?? null,
      actionType: 'TOKEN_REJECTED',
      payload: {
        reason,
      },
    });
  } catch (err) {
    console.error('Failed to record TOKEN_REJECTED ledger entry:', err);
  }
}

/**
 * Mints a new HMAC-bound action token for a CLEARED case with a draftInvoiceId.
 * Persists token hash, transitions case to TOKEN_ISSUED, and records ledger entry.
 */
export async function mintActionToken(
  tx: Prisma.TransactionClient,
  caseRow: ClearinghouseCase,
  options?: { ttlSeconds?: number }
): Promise<string> {
  if (caseRow.status !== 'CLEARED') {
    throw new ActionTokenError(
      'WRONG_CASE_STATE',
      `Cannot mint action token: case status is '${caseRow.status}', expected 'CLEARED'`
    );
  }

  if (!caseRow.draftInvoiceId || caseRow.draftInvoiceId.trim().length === 0) {
    throw new ActionTokenError(
      'NO_DRAFT_INVOICE',
      'Cannot mint action token: case does not have a draftInvoiceId'
    );
  }

  const ttlSeconds = options?.ttlSeconds ?? env.ACTION_TOKEN_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const amountStr = new Prisma.Decimal(caseRow.requestedAmount).toFixed(2);

  const payload: ActionTokenPayload = {
    caseId: caseRow.id,
    draftInvoiceId: caseRow.draftInvoiceId,
    recipientEmail: caseRow.recipientEmail.toLowerCase().trim(),
    amount: amountStr,
    currency: caseRow.currency,
    expiresAt,
  };

  const canonicalPayload = canonicalize(payload);
  const payloadHash = crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
  const signature = crypto
    .createHmac('sha256', env.ACTION_TOKEN_SECRET)
    .update(canonicalPayload, 'utf8')
    .digest();

  const tokenString = `${Buffer.from(canonicalPayload, 'utf8').toString('base64url')}.${signature.toString('base64url')}`;
  const tokenHash = crypto.createHash('sha256').update(tokenString, 'utf8').digest('hex');

  // Insert token row
  await tx.actionToken.create({
    data: {
      caseId: caseRow.id,
      tokenHash,
      payloadHash,
      expiresAt: new Date(expiresAt),
      consumed: false,
    },
  });

  // Transition case state: CLEARED -> TOKEN_ISSUED
  await transitionCase(tx, caseRow.id, 'CLEARED', 'TOKEN_ISSUED');

  // Append ledger entry: TOKEN_ISSUED
  await appendEntry(
    {
      caseId: caseRow.id,
      actionType: 'TOKEN_ISSUED',
      amount: amountStr,
      currency: caseRow.currency,
      status: 'TOKEN_ISSUED',
      payload: {
        tokenHash,
        payloadHash,
        expiresAt,
        draftInvoiceId: caseRow.draftInvoiceId,
      },
    },
    tx
  );

  return tokenString;
}

/**
 * Parses and cryptographically verifies an action token.
 * Does not consume the token.
 */
export function verifyTokenSignature(tokenString: string): ActionTokenPayload {
  const parts = tokenString.split('.');
  if (parts.length !== 2) {
    throw new ActionTokenError('INVALID_SIGNATURE', 'Invalid token format: expected two parts');
  }

  const [encodedPayload, encodedSig] = parts;
  let canonicalPayload: string;
  try {
    canonicalPayload = Buffer.from(encodedPayload, 'base64url').toString('utf8');
  } catch {
    throw new ActionTokenError('INVALID_SIGNATURE', 'Failed to decode base64url payload');
  }

  const providedSig = Buffer.from(encodedSig, 'base64url');
  const expectedSig = crypto
    .createHmac('sha256', env.ACTION_TOKEN_SECRET)
    .update(canonicalPayload, 'utf8')
    .digest();

  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
    throw new ActionTokenError('INVALID_SIGNATURE', 'Token HMAC signature verification failed', 401);
  }

  try {
    return JSON.parse(canonicalPayload) as ActionTokenPayload;
  } catch {
    throw new ActionTokenError('INVALID_SIGNATURE', 'Failed to parse JSON payload', 400);
  }
}

/**
 * Verifies and atomically consumes an action token.
 * Enforces single-use at-most-once semantics, logs audit trails, and returns an ExecutionGrant.
 */
export async function verifyAndConsumeToken(
  tokenString: string,
  externalTx?: Prisma.TransactionClient
): Promise<ExecutionGrant> {
  // 1. Verify HMAC signature
  let payload: ActionTokenPayload;
  try {
    payload = verifyTokenSignature(tokenString);
  } catch (err) {
    const reason = err instanceof ActionTokenError ? err.reason : 'INVALID_SIGNATURE';
    await logRejection(reason);
    throw err instanceof ActionTokenError ? err : new ActionTokenError('INVALID_SIGNATURE', 'Invalid signature', 401);
  }

  // 2. Expiry check
  if (new Date(payload.expiresAt).getTime() <= Date.now()) {
    await logRejection('TOKEN_EXPIRED', payload.caseId);
    throw new ActionTokenError('TOKEN_EXPIRED', 'Action token has expired', 400);
  }

  // 3. Load case and verify bound fields match DB
  const client = externalTx ?? prisma;
  const caseRow = await client.clearinghouseCase.findUnique({
    where: { id: payload.caseId },
  });

  if (!caseRow) {
    await logRejection('CASE_NOT_FOUND', payload.caseId);
    throw new ActionTokenError('CASE_NOT_FOUND', `Case ${payload.caseId} not found`, 404);
  }

  if (caseRow.status !== 'TOKEN_ISSUED') {
    await logRejection('WRONG_CASE_STATE', payload.caseId);
    throw new ActionTokenError(
      'WRONG_CASE_STATE',
      `Cannot execute invoice: case status is '${caseRow.status}', expected 'TOKEN_ISSUED'`,
      409
    );
  }

  const expectedAmount = new Prisma.Decimal(caseRow.requestedAmount).toFixed(2);
  if (
    payload.draftInvoiceId !== caseRow.draftInvoiceId ||
    payload.recipientEmail.toLowerCase().trim() !== caseRow.recipientEmail.toLowerCase().trim() ||
    payload.amount !== expectedAmount ||
    payload.currency !== caseRow.currency
  ) {
    await logRejection('BOUND_PAYLOAD_MISMATCH', payload.caseId);
    throw new ActionTokenError(
      'BOUND_PAYLOAD_MISMATCH',
      'Action token bound payload values do not match database case values',
      422
    );
  }

  const tokenHash = crypto.createHash('sha256').update(tokenString, 'utf8').digest('hex');

  // 4 & 5. Atomic consume inside transaction
  const executeConsume = async (tx: Prisma.TransactionClient): Promise<ExecutionGrant> => {
    // Atomic consume: only if not already consumed and not expired
    const updated = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE action_tokens
      SET consumed = true, consumed_at = NOW()
      WHERE token_hash = ${tokenHash}
        AND consumed = false
        AND expires_at > NOW()
      RETURNING id;
    `;

    if (!updated || updated.length === 0) {
      // Find out if replayed or expired
      const existing = await prisma.actionToken.findUnique({ where: { tokenHash } });
      const reason = existing?.consumed ? 'TOKEN_REPLAYED' : 'TOKEN_EXPIRED';
      await logRejection(reason, payload.caseId);
      throw new ActionTokenError(reason, `Action token consumption failed: ${reason}`, 409);
    }

    // Append ledger entry: TOKEN_CONSUMED
    await appendEntry(
      {
        caseId: payload.caseId,
        actionType: 'TOKEN_CONSUMED',
        amount: payload.amount,
        currency: payload.currency,
        status: 'TOKEN_ISSUED',
        payload: {
          tokenHash,
          draftInvoiceId: payload.draftInvoiceId,
          consumedAt: new Date().toISOString(),
        },
      },
      tx
    );

    return createExecutionGrant(payload.caseId, payload.draftInvoiceId, tokenHash);
  };

  if (externalTx) {
    return executeConsume(externalTx);
  } else {
    return prisma.$transaction(executeConsume, {
      maxWait: 10000,
      timeout: 15000,
    });
  }
}
