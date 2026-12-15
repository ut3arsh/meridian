import { CaseStatus, ClearinghouseCase, Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { appendEntry } from './ledger.service.js';
import { defaultPolicyConfig, buildPolicyConfig } from '../policy/policy-config.js';
import { evaluatePolicy } from '../policy/policy-engine.js';
import {
  PolicyDecision,
  PolicyFacts,
  PolicyInput,
} from '../policy/policy-types.js';
import {
  transitionCase,
  CaseTransitionConflictError,
} from '../domain/case-state-machine.js';
import { canonicalize, sha256Hex } from '../lib/crypto-ledger.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';
import { AuthenticatedAgent } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { dispatchCase } from './dispatch.service.js';

export const LOCK_NAMESPACE_AGENT = 1001;
export const LOCK_NAMESPACE_COUNTERPARTY = 1002;

export const RESERVING_STATUSES: readonly CaseStatus[] = [
  'ESCALATED',
  'CLEARED',
  'TOKEN_ISSUED',
  'EXECUTED',
  'SETTLED',
];

export async function acquireAgentLock(
  tx: Prisma.TransactionClient,
  agentId: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_AGENT}::int, hashtext(${agentId}))`;
}

export async function acquireCounterpartyLock(
  tx: Prisma.TransactionClient,
  recipientEmail: string
): Promise<void> {
  const normalized = recipientEmail.toLowerCase().trim();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_COUNTERPARTY}::int, hashtext(${normalized}))`;
}

export interface LineItemDto {
  name: string;
  quantity: number;
  unitAmount: string;
}

export interface CreateCaseRequest {
  recipientEmail: string;
  amount: string;
  currency: string;
  intentSummary: string;
  confidence?: string | number | null;
  lineItems: LineItemDto[];
}

export interface CaseDto {
  id: string;
  agentId: string;
  recipientEmail: string;
  requestedAmount: string;
  currency: string;
  intentSummary: string;
  confidence: string | null;
  idempotencyKey: string;
  requestHash: string;
  lineItems: unknown;
  policyDecision: unknown;
  policyVersion: string | null;
  decidedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  draftInvoiceId: string | null;
  paypalInvoiceNumber: string | null;
  autonomyLevel: string;
  status: CaseStatus;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export function formatCaseDto(c: ClearinghouseCase): CaseDto {
  const parsedDecision =
    c.policyDecision && typeof c.policyDecision === 'object'
      ? (c.policyDecision as Record<string, unknown>)
      : null;

  return {
    id: c.id,
    agentId: c.agentId,
    recipientEmail: c.recipientEmail,
    requestedAmount: c.requestedAmount.toFixed(2),
    currency: c.currency,
    intentSummary: c.intentSummary,
    confidence: c.confidence !== null ? c.confidence.toFixed(3) : null,
    idempotencyKey: c.idempotencyKey,
    requestHash: c.requestHash,
    lineItems: c.lineItems,
    policyDecision: parsedDecision
      ? {
          ...parsedDecision,
          outcome: (parsedDecision.outcome as string) ?? null,
          reasons: Array.isArray(parsedDecision.reasons) ? (parsedDecision.reasons as string[]) : [],
        }
      : null,
    policyVersion: c.policyVersion,
    decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
    reviewedBy: c.reviewedBy,
    reviewedAt: c.reviewedAt ? c.reviewedAt.toISOString() : null,
    reviewNote: c.reviewNote,
    draftInvoiceId: c.draftInvoiceId,
    paypalInvoiceNumber: c.paypalInvoiceNumber,
    autonomyLevel: c.autonomyLevel,
    status: c.status,
    rejectionReason: c.rejectionReason,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function canonicalizeCaseRequest(request: CreateCaseRequest): {
  canonicalObj: Record<string, unknown>;
  requestHash: string;
  normalizedEmail: string;
} {
  const normalizedEmail = request.recipientEmail.toLowerCase().trim();
  const canonicalObj: Record<string, unknown> = {
    recipientEmail: normalizedEmail,
    amount: request.amount,
    currency: request.currency.toUpperCase(),
    intentSummary: request.intentSummary,
    confidence:
      request.confidence !== undefined && request.confidence !== null
        ? String(request.confidence)
        : null,
    lineItems: request.lineItems.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitAmount: item.unitAmount,
    })),
  };

  const canonicalString = canonicalize(canonicalObj);
  const requestHash = sha256Hex(canonicalString);

  return { canonicalObj, requestHash, normalizedEmail };
}

export async function createCase(
  agent: AuthenticatedAgent,
  request: CreateCaseRequest,
  idempotencyKey: string,
  testSeamAfterInsert?: () => Promise<void>
): Promise<{ case: CaseDto; decision: PolicyDecision; isReplay: boolean }> {
  const { canonicalObj, requestHash, normalizedEmail } =
    canonicalizeCaseRequest(request);

  // 1. Look up (agentId, idempotencyKey) outside transaction for fast idempotent response
  const existing = await prisma.clearinghouseCase.findUnique({
    where: {
      agentId_idempotencyKey: {
        agentId: agent.agentId,
        idempotencyKey,
      },
    },
  });

  if (existing) {
    if (existing.requestHash === requestHash) {
      return {
        case: formatCaseDto(existing),
        decision: existing.policyDecision as unknown as PolicyDecision,
        isReplay: true,
      };
    }
    throw new ConflictError(
      'IDEMPOTENCY_KEY_REUSED',
      'Idempotency key has already been used with different request parameters'
    );
  }

  const now = new Date();
  const config = buildPolicyConfig();

  // 2. Transaction with strict lock ordering:
  // (i) agent lock, (ii) counterparty lock, (iii) ledger lock
  const result = await prisma.$transaction(
    async (tx) => {
      // (i) Agent lock
      await acquireAgentLock(tx, agent.agentId);

      // (ii) Counterparty lock
      await acquireCounterpartyLock(tx, normalizedEmail);

      // Read facts under lock
      const counterparty = await tx.counterparty.findUnique({
        where: { email: normalizedEmail },
      });

      const windowStart = new Date(
        now.getTime() - config.velocityWindowDays * 24 * 60 * 60 * 1000
      );

      const reservingCasesToRecipientInWindow =
        await tx.clearinghouseCase.count({
          where: {
            recipientEmail: normalizedEmail,
            status: { in: [...RESERVING_STATUSES] },
            createdAt: { gte: windowStart },
          },
        });

      const lastReservingCase = await tx.clearinghouseCase.findFirst({
        where: {
          agentId: agent.agentId,
          status: { in: [...RESERVING_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      const lastReservingCaseAtForAgent = lastReservingCase?.createdAt ?? null;

      // Insert case as PENDING
      let caseRow: ClearinghouseCase;
      try {
        caseRow = await tx.clearinghouseCase.create({
          data: {
            agentId: agent.agentId,
            recipientEmail: normalizedEmail,
            requestedAmount: new Prisma.Decimal(request.amount),
            currency: request.currency.toUpperCase(),
            intentSummary: request.intentSummary,
            confidence:
              request.confidence !== undefined && request.confidence !== null
                ? new Prisma.Decimal(String(request.confidence))
                : null,
            idempotencyKey,
            requestHash,
            lineItems: request.lineItems as unknown as Prisma.InputJsonValue,
            autonomyLevel: agent.autonomyLevel,
            status: 'PENDING',
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const raced = await tx.clearinghouseCase.findUnique({
            where: {
              agentId_idempotencyKey: {
                agentId: agent.agentId,
                idempotencyKey,
              },
            },
          });
          if (raced && raced.requestHash === requestHash) {
            return {
              case: formatCaseDto(raced),
              decision: raced.policyDecision as unknown as PolicyDecision,
              isReplay: true,
            };
          }
          throw new ConflictError(
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency key has already been used with different request parameters'
          );
        }
        throw err;
      }

      // Test seam hook for atomicity verification
      if (testSeamAfterInsert) {
        await testSeamAfterInsert();
      }

      // Evaluate policy
      const policyInput: PolicyInput = {
        recipientEmail: normalizedEmail,
        amount: new Prisma.Decimal(request.amount),
        currency: request.currency.toUpperCase(),
        confidence:
          request.confidence !== undefined && request.confidence !== null
            ? new Prisma.Decimal(String(request.confidence))
            : new Prisma.Decimal(0),
        lineItems: request.lineItems.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitAmount: new Prisma.Decimal(item.unitAmount),
        })),
      };

      const facts: PolicyFacts = {
        agentLevel: agent.autonomyLevel,
        counterparty: counterparty
          ? {
              status: counterparty.status,
              hasActiveDispute: counterparty.hasActiveDispute,
              perInvoiceLimit: counterparty.perInvoiceLimit ?? null,
            }
          : null,
        reservingCasesToRecipientInWindow,
        lastReservingCaseAtForAgent,
      };

      const decision = evaluatePolicy(policyInput, facts, config, now);

      // Transition case from PENDING to decision.outcome
      await transitionCase(tx, caseRow.id, 'PENDING', decision.outcome, {
        policyDecision: decision as unknown as Prisma.InputJsonValue,
        policyVersion: decision.policyVersion,
        decidedAt: new Date(decision.evaluatedAt),
        rejectionReason:
          decision.reasons.length > 0 ? decision.reasons.join(', ') : null,
      });

      // (iii) Ledger entries LAST (in same transaction)
      // Entry 1: CASE_CREATED
      await appendEntry(
        {
          caseId: caseRow.id,
          actionType: 'CASE_CREATED',
          status: 'PENDING',
          amount: request.amount,
          currency: request.currency.toUpperCase(),
          payload: {
            ...canonicalObj,
            agentId: agent.agentId,
            autonomyLevel: agent.autonomyLevel,
          },
        },
        tx
      );

      // Entry 2: POLICY_DECISION
      await appendEntry(
        {
          caseId: caseRow.id,
          actionType: 'POLICY_DECISION',
          status: decision.outcome,
          amount: request.amount,
          currency: request.currency.toUpperCase(),
          payload: {
            outcome: decision.outcome,
            reasons: decision.reasons,
            ...(decision.wouldHaveBeen !== undefined
              ? { wouldHaveBeen: decision.wouldHaveBeen }
              : {}),
            trace: decision.trace,
            policyVersion: decision.policyVersion,
            configSnapshot: decision.configSnapshot,
            evaluatedAt: decision.evaluatedAt,
          },
        },
        tx
      );

      const finalCase = await tx.clearinghouseCase.findUniqueOrThrow({
        where: { id: caseRow.id },
      });

      return {
        case: formatCaseDto(finalCase),
        decision,
        isReplay: false,
      };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  // Auto-dispatch after transaction commits if outcome is CLEARED and dispatch is enabled
  if (!result.isReplay && result.decision.outcome === 'CLEARED' && env.PAYPAL_DISPATCH_ENABLED) {
    void dispatchCase(result.case.id).catch((err) => {
      console.error(`Auto-dispatch failed for case ${result.case.id}:`, err);
    });
  }

  return result;
}

export async function approveCase(
  caseId: string,
  input: { approverName: string; note?: string }
): Promise<CaseDto> {
  const now = new Date();
  const config = buildPolicyConfig();

  const approved = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.clearinghouseCase.findUnique({
        where: { id: caseId },
      });
      if (!existing) {
        throw new NotFoundError('CASE_NOT_FOUND', `Case '${caseId}' not found`);
      }

      // (i) Agent lock
      await acquireAgentLock(tx, existing.agentId);

      // (ii) Counterparty lock
      await acquireCounterpartyLock(tx, existing.recipientEmail);

      const currentCase = await tx.clearinghouseCase.findUniqueOrThrow({
        where: { id: caseId },
      });

      // Re-evaluate hard rules with current facts, excluding this case
      const counterparty = await tx.counterparty.findUnique({
        where: { email: currentCase.recipientEmail },
      });

      const windowStart = new Date(
        now.getTime() - config.velocityWindowDays * 24 * 60 * 60 * 1000
      );

      const reservingCasesToRecipientInWindow =
        await tx.clearinghouseCase.count({
          where: {
            recipientEmail: currentCase.recipientEmail,
            status: { in: [...RESERVING_STATUSES] },
            createdAt: { gte: windowStart },
            id: { not: currentCase.id },
          },
        });

      const lastReservingCase = await tx.clearinghouseCase.findFirst({
        where: {
          agentId: currentCase.agentId,
          status: { in: [...RESERVING_STATUSES] },
          id: { not: currentCase.id },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      const lastReservingCaseAtForAgent = lastReservingCase?.createdAt ?? null;

      const rawLineItems = Array.isArray(currentCase.lineItems)
        ? (currentCase.lineItems as unknown as LineItemDto[])
        : [];

      const policyInput: PolicyInput = {
        recipientEmail: currentCase.recipientEmail,
        amount: currentCase.requestedAmount,
        currency: currentCase.currency,
        confidence: currentCase.confidence ?? new Prisma.Decimal(1),
        lineItems: rawLineItems.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitAmount: new Prisma.Decimal(item.unitAmount),
        })),
      };

      const facts: PolicyFacts = {
        // At human approval, soft rules (including autonomy level) are satisfied by human sign-off
        agentLevel: 'L2_BOUNDED',
        counterparty: counterparty
          ? {
              status: counterparty.status,
              hasActiveDispute: counterparty.hasActiveDispute,
              perInvoiceLimit: counterparty.perInvoiceLimit ?? null,
            }
          : null,
        reservingCasesToRecipientInWindow,
        lastReservingCaseAtForAgent,
      };

      const reEvalDecision = evaluatePolicy(policyInput, facts, config, now);
      const hardFailures = reEvalDecision.trace.filter(
        (t) => t.kind === 'HARD' && !t.passed
      );

      if (hardFailures.length > 0) {
        // Hard rules failed at approval time => VETOED
        const reasons = hardFailures.map((t) =>
          t.ruleId === 'NO_ACTIVE_DISPUTE' ? 'ACTIVE_DISPUTE' : t.ruleId
        );

        await transitionCase(tx, currentCase.id, 'ESCALATED', 'VETOED', {
          policyDecision: reEvalDecision as unknown as Prisma.InputJsonValue,
          decidedAt: now,
          rejectionReason: reasons.join(', '),
          reviewedBy: input.approverName,
          reviewedAt: now,
          reviewNote: input.note ?? null,
        });

        // Ledger: CASE_APPROVED then CASE_VETOED_ON_REVIEW
        await appendEntry(
          {
            caseId: currentCase.id,
            actionType: 'CASE_APPROVED',
            status: 'ESCALATED',
            amount: currentCase.requestedAmount.toFixed(2),
            currency: currentCase.currency,
            payload: {
              approverName: input.approverName,
              note: input.note ?? null,
              reviewOutcome: 'VETOED_ON_REVIEW',
              reasons,
            },
          },
          tx
        );

        await appendEntry(
          {
            caseId: currentCase.id,
            actionType: 'CASE_VETOED_ON_REVIEW',
            status: 'VETOED',
            amount: currentCase.requestedAmount.toFixed(2),
            currency: currentCase.currency,
            payload: {
              reasons,
              trace: reEvalDecision.trace,
              policyVersion: reEvalDecision.policyVersion,
              vetoedAt: now.toISOString(),
            },
          },
          tx
        );
      } else {
        // Hard rules pass => CLEARED
        await transitionCase(tx, currentCase.id, 'ESCALATED', 'CLEARED', {
          decidedAt: now,
          reviewedBy: input.approverName,
          reviewedAt: now,
          reviewNote: input.note ?? null,
        });

        // Ledger: CASE_APPROVED then CASE_CLEARED
        await appendEntry(
          {
            caseId: currentCase.id,
            actionType: 'CASE_APPROVED',
            status: 'ESCALATED',
            amount: currentCase.requestedAmount.toFixed(2),
            currency: currentCase.currency,
            payload: {
              approverName: input.approverName,
              note: input.note ?? null,
              reviewOutcome: 'CLEARED',
            },
          },
          tx
        );

        await appendEntry(
          {
            caseId: currentCase.id,
            actionType: 'CASE_CLEARED',
            status: 'CLEARED',
            amount: currentCase.requestedAmount.toFixed(2),
            currency: currentCase.currency,
            payload: {
              approverName: input.approverName,
              note: input.note ?? null,
              clearedAt: now.toISOString(),
            },
          },
          tx
        );
      }

      const finalCase = await tx.clearinghouseCase.findUniqueOrThrow({
        where: { id: caseId },
      });
      return formatCaseDto(finalCase);
    },
    { maxWait: 10000, timeout: 15000 }
  );

  if (approved.status === 'CLEARED' && env.PAYPAL_DISPATCH_ENABLED) {
    void dispatchCase(caseId).catch((err) => {
      console.error(`Auto-dispatch failed on approval for case ${caseId}:`, err);
    });
  }

  return approved;
}

export async function rejectCase(
  caseId: string,
  input: { approverName: string; note: string }
): Promise<CaseDto> {
  const now = new Date();

  return await prisma.$transaction(
    async (tx) => {
      const existing = await tx.clearinghouseCase.findUnique({
        where: { id: caseId },
      });
      if (!existing) {
        throw new NotFoundError('CASE_NOT_FOUND', `Case '${caseId}' not found`);
      }

      // (i) Agent lock
      await acquireAgentLock(tx, existing.agentId);

      // (ii) Counterparty lock
      await acquireCounterpartyLock(tx, existing.recipientEmail);

      const currentCase = await tx.clearinghouseCase.findUniqueOrThrow({
        where: { id: caseId },
      });

      await transitionCase(tx, currentCase.id, 'ESCALATED', 'VETOED', {
        rejectionReason: 'HUMAN_REJECTED',
        reviewedBy: input.approverName,
        reviewedAt: now,
        reviewNote: input.note,
      });

      await appendEntry(
        {
          caseId: currentCase.id,
          actionType: 'CASE_REJECTED',
          status: 'VETOED',
          amount: currentCase.requestedAmount.toFixed(2),
          currency: currentCase.currency,
          payload: {
            approverName: input.approverName,
            note: input.note,
            reason: 'HUMAN_REJECTED',
            rejectedAt: now.toISOString(),
          },
        },
        tx
      );

      const finalCase = await tx.clearinghouseCase.findUniqueOrThrow({
        where: { id: caseId },
      });
      return formatCaseDto(finalCase);
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

export async function getCaseById(
  id: string,
  agentId?: string
): Promise<CaseDto> {
  const caseRow = await prisma.clearinghouseCase.findUnique({
    where: agentId ? { id, agentId } : { id },
  });

  if (!caseRow) {
    throw new NotFoundError('CASE_NOT_FOUND', `Case '${id}' not found`);
  }

  return formatCaseDto(caseRow);
}

export async function listCases(query: {
  status?: CaseStatus;
  agentId?: string;
  recipientEmail?: string;
  from?: string | Date;
  to?: string | Date;
  afterCreatedAt?: string;
  limit?: number;
}): Promise<{ cases: CaseDto[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);

  const createdAtFilter: Prisma.DateTimeFilter = {};
  if (query.from) {
    createdAtFilter.gte = new Date(query.from);
  }
  if (query.to) {
    createdAtFilter.lte = new Date(query.to);
  }
  if (query.afterCreatedAt) {
    createdAtFilter.lt = new Date(query.afterCreatedAt);
  }

  const whereClause: Prisma.ClearinghouseCaseWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.agentId ? { agentId: query.agentId } : {}),
    ...(query.recipientEmail
      ? { recipientEmail: { equals: query.recipientEmail.toLowerCase().trim(), mode: 'insensitive' } }
      : {}),
    ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
  };

  const rows = await prisma.clearinghouseCase.findMany({
    where: whereClause,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
  });

  let nextCursor: string | null = null;
  if (rows.length > limit) {
    const nextItem = rows.pop()!;
    nextCursor = nextItem.createdAt.toISOString();
  }

  return {
    cases: rows.map(formatCaseDto),
    nextCursor,
  };
}

export async function getCaseLedgerEntries(caseId: string): Promise<Array<{
  sequenceNum: number;
  actionType: string;
  caseId: string | null;
  status: string | null;
  amount: string | null;
  currency: string | null;
  previousHash: string;
  currentHash: string;
  recordedAt: string;
  payload: unknown;
  payloadCanonical: string;
}>> {
  const caseExists = await prisma.clearinghouseCase.findUnique({
    where: { id: caseId },
    select: { id: true },
  });
  if (!caseExists) {
    throw new NotFoundError('CASE_NOT_FOUND', `Case '${caseId}' not found`);
  }

  const entries = await prisma.auditLedgerEntry.findMany({
    where: { caseId },
    orderBy: { sequenceNum: 'asc' },
  });

  return entries.map((entry) => ({
    sequenceNum: Number(entry.sequenceNum),
    actionType: entry.actionType,
    caseId: entry.caseId,
    status: entry.status,
    amount: entry.amount !== null ? entry.amount.toFixed(2) : null,
    currency: entry.currency,
    previousHash: entry.previousHash,
    currentHash: entry.currentHash,
    recordedAt: entry.recordedAt.toISOString(),
    payload: entry.payloadJson,
    payloadCanonical: entry.payloadCanonical,
  }));
}

