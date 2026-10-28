import { Prisma, PrismaClient, AuditLedgerEntry } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import {
  GENESIS_HASH,
  LedgerInputError,
  canonicalize,
  computePayloadHash,
  normalizeAmount,
  computeEntryHash,
  ChainVerifier,
  VerifyResult,
} from '../lib/crypto-ledger.js';

export const LEDGER_ADVISORY_LOCK_KEY = 5576989510549987694n; // 0x4d6572696469616e ('Meridian' as big-endian int64)

const ACTION_TYPE_REGEX = /^[A-Z0-9_]{1,64}$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;

export interface AppendEntryInput {
  caseId?: string | null;
  actionType: string;
  amount?: string | number | null;
  currency?: string | null;
  status?: string | null;
  payload: unknown;
}

export interface LedgerEntryDto {
  sequenceNum: number;
  entryUuid: string;
  caseId: string | null;
  actionType: string;
  amount: string | null;
  currency: string | null;
  status: string | null;
  payloadCanonical: string;
  payloadJson: unknown;
  payloadHash: string;
  previousHash: string;
  currentHash: string;
  recordedAt: string;
}

export interface ListEntriesResult {
  entries: LedgerEntryDto[];
  nextAfterSequence: number | null;
}

export interface HeadResult {
  headSequence: number | null;
  headHash: string | null;
}

export async function appendEntry(
  input: AppendEntryInput,
  tx?: Prisma.TransactionClient
): Promise<AuditLedgerEntry> {
  if (!ACTION_TYPE_REGEX.test(input.actionType)) {
    throw new LedgerInputError(
      `Invalid actionType: "${input.actionType}". Must match ^[A-Z0-9_]{1,64}$`
    );
  }

  if (input.currency !== undefined && input.currency !== null) {
    if (!CURRENCY_REGEX.test(input.currency)) {
      throw new LedgerInputError(
        `Invalid currency: "${input.currency}". Must be exactly 3 uppercase letters`
      );
    }
  }

  const normalizedAmount = normalizeAmount(input.amount);
  const payloadCanonical = canonicalize(input.payload);
  const payloadHash = computePayloadHash(payloadCanonical);
  const payloadJson = JSON.parse(payloadCanonical);

  const executeAppend = async (client: Prisma.TransactionClient): Promise<AuditLedgerEntry> => {
    // 1. Acquire transaction-level advisory lock first to serialize appends
    await client.$executeRaw`SELECT pg_advisory_xact_lock(${LEDGER_ADVISORY_LOCK_KEY}::bigint)`;

    // 2. Read current head after acquiring lock (fresh snapshot under READ COMMITTED)
    const head = await client.auditLedgerEntry.findFirst({
      orderBy: { sequenceNum: 'desc' },
    });

    const sequenceNum = head ? head.sequenceNum + 1n : 1n;
    const previousHash = head ? head.currentHash : GENESIS_HASH;
    const recordedAt = new Date();
    const recordedAtIso = recordedAt.toISOString();

    const currentHash = computeEntryHash({
      sequenceNum: Number(sequenceNum),
      previousHash,
      caseId: input.caseId ?? null,
      actionType: input.actionType,
      amount: normalizedAmount,
      currency: input.currency ?? null,
      status: input.status ?? null,
      recordedAtIso,
      payloadHash,
    });

    return await client.auditLedgerEntry.create({
      data: {
        sequenceNum,
        caseId: input.caseId ?? null,
        actionType: input.actionType,
        amount: normalizedAmount !== null ? new Prisma.Decimal(normalizedAmount) : null,
        currency: input.currency ?? null,
        status: input.status ?? null,
        payloadCanonical,
        payloadJson: payloadJson as Prisma.InputJsonValue,
        payloadHash,
        previousHash,
        currentHash,
        recordedAt,
      },
    });
  };

  if (tx) {
    return await executeAppend(tx);
  }

  return await prisma.$transaction(executeAppend, {
    maxWait: 10000,
    timeout: 15000,
  });
}

export async function verifyChain(
  client: PrismaClient | Prisma.TransactionClient = prisma
): Promise<VerifyResult> {
  const verifier = new ChainVerifier();
  const PAGE_SIZE = 1000;
  let cursor: bigint | undefined = undefined;

  while (true) {
    const entries: AuditLedgerEntry[] = await client.auditLedgerEntry.findMany({
      take: PAGE_SIZE,
      skip: cursor !== undefined ? 1 : 0,
      cursor: cursor !== undefined ? { sequenceNum: cursor } : undefined,
      orderBy: { sequenceNum: 'asc' },
    });

    if (entries.length === 0) {
      break;
    }

    for (const entry of entries) {
      verifier.consume(entry);
      if (!verifier.result().valid) {
        return verifier.result();
      }
    }

    cursor = entries[entries.length - 1].sequenceNum;
    if (entries.length < PAGE_SIZE) {
      break;
    }
  }

  return verifier.result();
}

export async function getHead(
  client: PrismaClient | Prisma.TransactionClient = prisma
): Promise<HeadResult> {
  const head = await client.auditLedgerEntry.findFirst({
    orderBy: { sequenceNum: 'desc' },
  });

  if (!head) {
    return { headSequence: null, headHash: null };
  }

  return {
    headSequence: Number(head.sequenceNum),
    headHash: head.currentHash,
  };
}

import { NotFoundError } from '../lib/errors.js';

export async function listEntries(
  params: { afterSequence?: number; limit?: number; caseId?: string; actionType?: string } = {},
  client: PrismaClient | Prisma.TransactionClient = prisma
): Promise<ListEntriesResult> {
  const rawLimit = params.limit ?? 50;
  const limit = Math.max(1, Math.min(500, rawLimit));

  const whereClause: Prisma.AuditLedgerEntryWhereInput = {};
  if (params.afterSequence !== undefined) {
    if (!Number.isSafeInteger(params.afterSequence) || params.afterSequence < 0) {
      throw new LedgerInputError('afterSequence must be a non-negative safe integer');
    }
    whereClause.sequenceNum = { gt: BigInt(params.afterSequence) };
  }
  if (params.caseId !== undefined && params.caseId.trim().length > 0) {
    whereClause.caseId = params.caseId.trim();
  }
  if (params.actionType !== undefined && params.actionType.trim().length > 0) {
    whereClause.actionType = params.actionType.trim();
  }

  const entries = await client.auditLedgerEntry.findMany({
    where: whereClause,
    orderBy: { sequenceNum: 'asc' },
    take: limit,
  });

  const dtos: LedgerEntryDto[] = entries.map((e) => ({
    sequenceNum: Number(e.sequenceNum),
    entryUuid: e.entryUuid,
    caseId: e.caseId,
    actionType: e.actionType,
    amount: e.amount !== null ? e.amount.toFixed(2) : null,
    currency: e.currency,
    status: e.status,
    payloadCanonical: e.payloadCanonical,
    payloadJson: e.payloadJson,
    payloadHash: e.payloadHash,
    previousHash: e.previousHash,
    currentHash: e.currentHash,
    recordedAt: e.recordedAt.toISOString(),
  }));

  const nextAfterSequence =
    entries.length === limit ? Number(entries[entries.length - 1].sequenceNum) : null;

  return {
    entries: dtos,
    nextAfterSequence,
  };
}

export async function getEntryBySequence(
  sequenceNum: number,
  client: PrismaClient | Prisma.TransactionClient = prisma
): Promise<LedgerEntryDto> {
  const entry = await client.auditLedgerEntry.findUnique({
    where: { sequenceNum: BigInt(sequenceNum) },
  });

  if (!entry) {
    throw new NotFoundError('ENTRY_NOT_FOUND', `Ledger entry ${sequenceNum} not found`);
  }

  return {
    sequenceNum: Number(entry.sequenceNum),
    entryUuid: entry.entryUuid,
    caseId: entry.caseId,
    actionType: entry.actionType,
    amount: entry.amount !== null ? entry.amount.toFixed(2) : null,
    currency: entry.currency,
    status: entry.status,
    payloadCanonical: entry.payloadCanonical,
    payloadJson: entry.payloadJson,
    payloadHash: entry.payloadHash,
    previousHash: entry.previousHash,
    currentHash: entry.currentHash,
    recordedAt: entry.recordedAt.toISOString(),
  };
}
