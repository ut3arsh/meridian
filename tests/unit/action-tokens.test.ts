import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import { prisma } from '../../src/db/prisma.js';
import { truncateTables } from '../setup/db-helper.js';
import { env } from '../../src/config/env.js';
import { canonicalize } from '../../src/lib/crypto-ledger.js';
import {
  mintActionToken,
  verifyAndConsumeToken,
  verifyTokenSignature,
  ActionTokenError,
  ExecutionGrant,
} from '../../src/tokens/index.js';

describe('Action Tokens Unit and Security Tests', () => {
  beforeEach(async () => {
    await truncateTables();
  });

  async function createClearedCase(overrides: Partial<Parameters<typeof prisma.clearinghouseCase.create>[0]['data']> = {}) {
    const unique = `test-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    return prisma.clearinghouseCase.create({
      data: {
        agentId: 'agent-autonomous',
        recipientEmail: `${unique}@example.com`,
        requestedAmount: '50.00',
        currency: 'USD',
        intentSummary: 'Test consulting invoice',
        confidence: 0.95,
        idempotencyKey: `idemp-${unique}`,
        requestHash: 'a'.repeat(64),
        lineItems: [{ name: 'Service', quantity: 1, unitAmount: '50.00' }],
        status: 'CLEARED',
        draftInvoiceId: `INV2-DRAFT-${unique}`,
        ...overrides,
      },
    });
  }

  it('compile-level security: ExecutionGrant cannot be constructed without branded token verification', () => {
    // Attempting to construct an ExecutionGrant literal without the module-private brand must fail typecheck
    // @ts-expect-error ExecutionGrant is an opaque branded type whose constructor is module-private to src/tokens/
    const forgedGrant: ExecutionGrant = {
      caseId: 'fake-case-id',
      draftInvoiceId: 'INV2-FAKE',
      tokenHash: 'fake-token-hash',
    };

    expect(forgedGrant).toBeDefined();
  });

  it('mints a valid action token: transitions CLEARED -> TOKEN_ISSUED and logs TOKEN_ISSUED ledger entry', async () => {
    const caseRow = await createClearedCase();

    const tokenString = await prisma.$transaction(async (tx) => {
      return mintActionToken(tx, caseRow, { ttlSeconds: 300 });
    });

    expect(tokenString).toBeTypeOf('string');
    const [payloadPart, sigPart] = tokenString.split('.');
    expect(payloadPart).toBeDefined();
    expect(sigPart).toBeDefined();

    // Verify DB case state transitioned
    const updatedCase = await prisma.clearinghouseCase.findUniqueOrThrow({ where: { id: caseRow.id } });
    expect(updatedCase.status).toBe('TOKEN_ISSUED');

    // Verify ActionToken row in DB
    const tokenHash = crypto.createHash('sha256').update(tokenString, 'utf8').digest('hex');
    const tokenRow = await prisma.actionToken.findUniqueOrThrow({ where: { tokenHash } });
    expect(tokenRow.consumed).toBe(false);
    expect(tokenRow.caseId).toBe(caseRow.id);

    // Verify TOKEN_ISSUED ledger entry exists
    const ledgerEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'TOKEN_ISSUED' },
    });
    expect(ledgerEntry).not.toBeNull();
    expect((ledgerEntry?.payloadJson as Record<string, unknown>).tokenHash).toBe(tokenHash);
  });

  it('successfully verifies and atomically consumes a token, producing an ExecutionGrant', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));

    const grant = await verifyAndConsumeToken(tokenString);

    expect(grant.caseId).toBe(caseRow.id);
    expect(grant.draftInvoiceId).toBe(caseRow.draftInvoiceId);
    expect(grant.tokenHash).toBeDefined();

    // Verify consumed in DB
    const tokenRow = await prisma.actionToken.findUniqueOrThrow({ where: { tokenHash: grant.tokenHash } });
    expect(tokenRow.consumed).toBe(true);
    expect(tokenRow.consumedAt).not.toBeNull();

    // Verify TOKEN_CONSUMED ledger entry
    const ledgerEntry = await prisma.auditLedgerEntry.findFirst({
      where: { caseId: caseRow.id, actionType: 'TOKEN_CONSUMED' },
    });
    expect(ledgerEntry).not.toBeNull();
  });

  it('forged signature: rejects token with invalid HMAC and appends TOKEN_REJECTED ledger entry', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));
    const [payloadPart] = tokenString.split('.');

    // Tamper with signature
    const forgedSignature = crypto.randomBytes(32).toString('base64url');
    const forgedToken = `${payloadPart}.${forgedSignature}`;

    await expect(verifyAndConsumeToken(forgedToken)).rejects.toThrow(ActionTokenError);

    // Verify rejection logged to ledger
    const rejectionEntry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'TOKEN_REJECTED' },
    });
    expect(rejectionEntry).not.toBeNull();
    expect((rejectionEntry?.payloadJson as Record<string, unknown>).reason).toBe('INVALID_SIGNATURE');
  });

  it('tampered payload (amount altered): rejects token because HMAC signature fails', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));
    const [payloadPart, sigPart] = tokenString.split('.');

    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    payload.amount = '999.00'; // Tamper amount

    const tamperedPayloadPart = Buffer.from(canonicalize(payload), 'utf8').toString('base64url');
    const tamperedToken = `${tamperedPayloadPart}.${sigPart}`;

    await expect(verifyAndConsumeToken(tamperedToken)).rejects.toThrow(/signature/i);
  });

  it('tampered payload with valid secret HMAC but DB mismatch: rejects with BOUND_PAYLOAD_MISMATCH', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));
    const [payloadPart] = tokenString.split('.');

    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    payload.recipientEmail = 'different-email@example.com'; // Tamper recipient

    const canonical = canonicalize(payload);
    const newSig = crypto.createHmac('sha256', env.ACTION_TOKEN_SECRET).update(canonical, 'utf8').digest('base64url');
    const validHmacTamperedToken = `${Buffer.from(canonical, 'utf8').toString('base64url')}.${newSig}`;

    await expect(verifyAndConsumeToken(validHmacTamperedToken)).rejects.toThrow(ActionTokenError);

    const rejectionEntry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'TOKEN_REJECTED' },
    });
    expect((rejectionEntry?.payloadJson as Record<string, unknown>).reason).toBe('BOUND_PAYLOAD_MISMATCH');
  });

  it('expired token: rejects expired token and appends TOKEN_REJECTED', async () => {
    const caseRow = await createClearedCase();
    // Mint token with negative TTL
    const expiredToken = await prisma.$transaction((tx) => mintActionToken(tx, caseRow, { ttlSeconds: -10 }));

    await expect(verifyAndConsumeToken(expiredToken)).rejects.toThrow(/expired/i);

    const rejectionEntry = await prisma.auditLedgerEntry.findFirst({
      where: { actionType: 'TOKEN_REJECTED' },
    });
    expect((rejectionEntry?.payloadJson as Record<string, unknown>).reason).toBe('TOKEN_EXPIRED');
  });

  it('single-use replay prevention: consuming the same token twice rejects second attempt', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));

    // First consumption succeeds
    const grant = await verifyAndConsumeToken(tokenString);
    expect(grant).toBeDefined();

    // Second consumption must fail with TOKEN_REPLAYED or WRONG_CASE_STATE (since case is now processed or token consumed)
    await expect(verifyAndConsumeToken(tokenString)).rejects.toThrow(ActionTokenError);

    const rejectionEntries = await prisma.auditLedgerEntry.findMany({
      where: { actionType: 'TOKEN_REJECTED' },
    });
    expect(rejectionEntries.length).toBeGreaterThanOrEqual(1);
  });

  it('wrong case state: rejects token if case status is not TOKEN_ISSUED', async () => {
    const caseRow = await createClearedCase();
    const tokenString = await prisma.$transaction((tx) => mintActionToken(tx, caseRow));

    // Force case into FAILED status
    await prisma.clearinghouseCase.update({
      where: { id: caseRow.id },
      data: { status: 'FAILED' },
    });

    await expect(verifyAndConsumeToken(tokenString)).rejects.toThrow(/TOKEN_ISSUED/i);
  });
});
