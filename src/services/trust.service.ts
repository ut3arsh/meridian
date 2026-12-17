import { Prisma, CaseStatus, AutonomyLevel } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { getHead, HeadResult } from './ledger.service.js';

export interface TrustSummaryDto {
  countsByStatus: Record<CaseStatus, number>;
  countsByAutonomy: Record<AutonomyLevel, number>;
  amountsByStatus: Record<CaseStatus, string>;
  settledVolume: string;
  executedReceivablesVolume: string;
  vetoedVolume: string;
  totalEvaluatedVolume: string;
  ruleFailureCounts: Record<string, number>;
  settledCount: number;
  avgTimeToSettleSeconds: number | null;
  ledgerHead: HeadResult;
}

export interface RuleResultRow {
  caseId: string;
  createdAt: string;
  agentId: string;
  ruleId: string;
  kind: string;
  passed: boolean;
}

export interface ReceivablesRow {
  counterpartyEmail: string;
  counterpartyName: string;
  amount: string;
  caseCount: number;
  oldestAgeDays: number;
  hasActiveDispute: boolean;
}

export async function getTrustSummary(): Promise<TrustSummaryDto> {
  const allStatuses: CaseStatus[] = [
    'PENDING',
    'ESCALATED',
    'TOKEN_ISSUED',
    'EXECUTED',
    'SETTLED',
    'VETOED',
    'FAILED',
    'OBSERVED',
    'CLEARED',
  ];

  const allAutonomies: AutonomyLevel[] = ['L0_OBSERVE', 'L1_ASSIST', 'L2_BOUNDED'];

  const countsByStatus = Object.fromEntries(
    allStatuses.map((s) => [s, 0])
  ) as Record<CaseStatus, number>;

  const countsByAutonomy = Object.fromEntries(
    allAutonomies.map((a) => [a, 0])
  ) as Record<AutonomyLevel, number>;

  const amountsByStatus = Object.fromEntries(
    allStatuses.map((s) => [s, '0.00'])
  ) as Record<CaseStatus, string>;

  // 1. Group counts and amounts by status
  const statusGroups = await prisma.clearinghouseCase.groupBy({
    by: ['status'],
    _count: { id: true },
    _sum: { requestedAmount: true },
  });

  let totalEvaluatedDecimal = new Prisma.Decimal(0);
  for (const g of statusGroups) {
    countsByStatus[g.status] = g._count.id;
    if (g._sum.requestedAmount !== null) {
      amountsByStatus[g.status] = g._sum.requestedAmount.toFixed(2);
      totalEvaluatedDecimal = totalEvaluatedDecimal.add(g._sum.requestedAmount);
    }
  }

  // 2. Group counts by autonomy
  const autonomyGroups = await prisma.clearinghouseCase.groupBy({
    by: ['autonomyLevel'],
    _count: { id: true },
  });

  for (const g of autonomyGroups) {
    countsByAutonomy[g.autonomyLevel] = g._count.id;
  }

  // 3. Rule failure counts from stored decision traces
  const casesWithDecisions = await prisma.clearinghouseCase.findMany({
    where: { policyDecision: { not: Prisma.JsonNull } },
    select: { policyDecision: true },
  });

  const ruleFailureCounts: Record<string, number> = {};
  for (const c of casesWithDecisions) {
    if (!c.policyDecision || typeof c.policyDecision !== 'object') continue;
    const decision = c.policyDecision as Record<string, unknown>;

    if (Array.isArray(decision.trace)) {
      for (const item of decision.trace) {
        if (item && typeof item === 'object') {
          const ruleId = (item as { ruleId?: string }).ruleId;
          const passed = (item as { passed?: boolean }).passed;
          if (ruleId && passed === false) {
            ruleFailureCounts[ruleId] = (ruleFailureCounts[ruleId] || 0) + 1;
          }
        }
      }
    } else if (Array.isArray(decision.reasons)) {
      for (const reason of decision.reasons) {
        if (typeof reason === 'string' && reason.length > 0) {
          ruleFailureCounts[reason] = (ruleFailureCounts[reason] || 0) + 1;
        }
      }
    }
  }

  // 4. Settled count, settled volume, and average time-to-settle
  const settledAllRows = await prisma.clearinghouseCase.findMany({
    where: { status: 'SETTLED' },
    select: {
      createdAt: true,
      settledAt: true,
      requestedAmount: true,
      settledAmount: true,
    },
  });

  let settledVolumeDecimal = new Prisma.Decimal(0);
  for (const row of settledAllRows) {
    settledVolumeDecimal = settledVolumeDecimal.add(row.settledAmount ?? row.requestedAmount);
  }
  const settledVolume = settledVolumeDecimal.toFixed(2);

  const settledWithTimestamps = settledAllRows.filter((row) => row.settledAt !== null);
  const settledCount = settledWithTimestamps.length;
  let avgTimeToSettleSeconds: number | null = null;
  if (settledCount > 0) {
    const totalDiffSeconds = settledWithTimestamps.reduce((acc, row) => {
      const diff = Math.max(0, (row.settledAt!.getTime() - row.createdAt.getTime()) / 1000);
      return acc + diff;
    }, 0);
    avgTimeToSettleSeconds = Math.round((totalDiffSeconds / settledCount) * 100) / 100;
  }

  // 5. Ledger head
  const ledgerHead = await getHead();

  return {
    countsByStatus,
    countsByAutonomy,
    amountsByStatus,
    settledVolume,
    executedReceivablesVolume: amountsByStatus.EXECUTED,
    vetoedVolume: amountsByStatus.VETOED,
    totalEvaluatedVolume: totalEvaluatedDecimal.toFixed(2),
    ruleFailureCounts,
    settledCount,
    avgTimeToSettleSeconds,
    ledgerHead,
  };
}

export async function getRuleResults(query: {
  limit?: number;
  afterCursor?: string;
  ruleId?: string;
  passed?: boolean;
  caseId?: string;
}): Promise<{ ruleResults: RuleResultRow[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);

  // Fetch cases with policy decisions
  const whereClause: Prisma.ClearinghouseCaseWhereInput = {
    policyDecision: { not: Prisma.JsonNull },
    ...(query.caseId ? { id: query.caseId } : {}),
  };

  const cases = await prisma.clearinghouseCase.findMany({
    where: whereClause,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      agentId: true,
      createdAt: true,
      policyDecision: true,
    },
  });

  const allFlattened: RuleResultRow[] = [];
  for (const c of cases) {
    if (!c.policyDecision || typeof c.policyDecision !== 'object') continue;
    const decision = c.policyDecision as Record<string, unknown>;
    const trace = Array.isArray(decision.trace) ? (decision.trace as Array<{ ruleId?: string; kind?: string; passed?: boolean }>) : [];

    for (const item of trace) {
      if (!item || !item.ruleId) continue;
      if (query.ruleId && item.ruleId !== query.ruleId) continue;
      if (query.passed !== undefined && item.passed !== query.passed) continue;

      allFlattened.push({
        caseId: c.id,
        createdAt: c.createdAt.toISOString(),
        agentId: c.agentId,
        ruleId: item.ruleId,
        kind: item.kind || 'HARD',
        passed: Boolean(item.passed),
      });
    }
  }

  // Cursor pagination over the flattened array
  let startIndex = 0;
  if (query.afterCursor) {
    const parsedIndex = parseInt(query.afterCursor, 10);
    if (Number.isSafeInteger(parsedIndex) && parsedIndex >= 0) {
      startIndex = parsedIndex;
    }
  }

  const paged = allFlattened.slice(startIndex, startIndex + limit);
  const nextCursor =
    startIndex + limit < allFlattened.length ? String(startIndex + limit) : null;

  return {
    ruleResults: paged,
    nextCursor,
  };
}

export async function getReceivables(): Promise<{ receivables: ReceivablesRow[] }> {
  const executedCases = await prisma.clearinghouseCase.findMany({
    where: { status: 'EXECUTED' },
    orderBy: { createdAt: 'asc' },
    select: {
      recipientEmail: true,
      requestedAmount: true,
      createdAt: true,
    },
  });

  const counterparties = await prisma.counterparty.findMany();
  const cpMap = new Map<string, { name: string; hasActiveDispute: boolean }>();
  for (const cp of counterparties) {
    cpMap.set(cp.email.toLowerCase().trim(), {
      name: cp.name,
      hasActiveDispute: cp.hasActiveDispute,
    });
  }

  const now = Date.now();
  const groupMap = new Map<
    string,
    {
      amountSum: Prisma.Decimal;
      caseCount: number;
      oldestCreatedAt: Date;
    }
  >();

  for (const c of executedCases) {
    const email = c.recipientEmail.toLowerCase().trim();
    const existing = groupMap.get(email);
    if (!existing) {
      groupMap.set(email, {
        amountSum: c.requestedAmount,
        caseCount: 1,
        oldestCreatedAt: c.createdAt,
      });
    } else {
      existing.amountSum = existing.amountSum.add(c.requestedAmount);
      existing.caseCount += 1;
      if (c.createdAt < existing.oldestCreatedAt) {
        existing.oldestCreatedAt = c.createdAt;
      }
    }
  }

  const rows: ReceivablesRow[] = [];
  for (const [email, g] of groupMap.entries()) {
    const cpInfo = cpMap.get(email);
    const oldestAgeDays = Math.max(
      0,
      Math.floor((now - g.oldestCreatedAt.getTime()) / (1000 * 60 * 60 * 24))
    );

    rows.push({
      counterpartyEmail: email,
      counterpartyName: cpInfo ? cpInfo.name : email.split('@')[0],
      amount: g.amountSum.toFixed(2),
      caseCount: g.caseCount,
      oldestAgeDays,
      hasActiveDispute: cpInfo ? cpInfo.hasActiveDispute : false,
    });
  }

  // Sort descending by amount
  rows.sort((a, b) => Number(b.amount) - Number(a.amount));

  return { receivables: rows };
}
