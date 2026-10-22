import { CaseStatus, Prisma } from '@prisma/client';

export class IllegalTransitionError extends Error {
  readonly code = 'ILLEGAL_TRANSITION';
  readonly statusCode = 400;

  constructor(public readonly from: CaseStatus, public readonly to: CaseStatus) {
    super(`Illegal case status transition from '${from}' to '${to}'`);
    this.name = 'IllegalTransitionError';
  }
}

export class CaseTransitionConflictError extends Error {
  readonly code = 'CASE_TRANSITION_CONFLICT';
  readonly statusCode = 409;

  constructor(message: string = 'Case transition conflict: case was already updated or not in expected status') {
    super(message);
    this.name = 'CaseTransitionConflictError';
  }
}

export const LEGAL_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  PENDING: ['ESCALATED', 'VETOED', 'OBSERVED', 'CLEARED'],
  ESCALATED: ['CLEARED', 'VETOED'],
  CLEARED: ['TOKEN_ISSUED', 'VETOED', 'FAILED'],
  TOKEN_ISSUED: ['EXECUTED', 'FAILED'],
  EXECUTED: ['SETTLED', 'FAILED'],
  VETOED: [],
  OBSERVED: [],
  SETTLED: [],
  FAILED: [],
};

export const TERMINAL_STATUSES: readonly CaseStatus[] = [
  'VETOED',
  'OBSERVED',
  'SETTLED',
  'FAILED',
];

export function isTerminalStatus(status: CaseStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function assertTransition(from: CaseStatus, to: CaseStatus): void {
  const allowed = LEGAL_TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    throw new IllegalTransitionError(from, to);
  }
}

export async function transitionCase(
  tx: Prisma.TransactionClient,
  caseId: string,
  from: CaseStatus,
  to: CaseStatus,
  patch: Omit<Prisma.ClearinghouseCaseUpdateInput, 'status'> = {}
): Promise<void> {
  assertTransition(from, to);

  const result = await tx.clearinghouseCase.updateMany({
    where: {
      id: caseId,
      status: from,
    },
    data: {
      status: to,
      ...patch,
    },
  });

  if (result.count !== 1) {
    throw new CaseTransitionConflictError(
      `Cannot transition case ${caseId} from ${from} to ${to}: expected status was ${from}`
    );
  }
}
