import { describe, it, expect, vi } from 'vitest';
import { CaseStatus, Prisma } from '@prisma/client';
import {
  assertTransition,
  transitionCase,
  IllegalTransitionError,
  CaseTransitionConflictError,
  LEGAL_TRANSITIONS,
  TERMINAL_STATUSES,
  isTerminalStatus,
} from '../../src/domain/case-state-machine.js';

describe('Case State Machine Unit Tests', () => {
  const allStatuses: CaseStatus[] = [
    'PENDING',
    'ESCALATED',
    'CLEARED',
    'TOKEN_ISSUED',
    'EXECUTED',
    'SETTLED',
    'VETOED',
    'OBSERVED',
    'FAILED',
  ];

  it('verifies all legal transitions pass assertTransition', () => {
    for (const [from, allowedList] of Object.entries(LEGAL_TRANSITIONS)) {
      for (const to of allowedList) {
        expect(() => assertTransition(from as CaseStatus, to)).not.toThrow();
      }
    }
  });

  it('verifies all illegal transitions throw IllegalTransitionError', () => {
    for (const from of allStatuses) {
      const allowed = LEGAL_TRANSITIONS[from];
      for (const to of allStatuses) {
        if (!allowed.includes(to)) {
          expect(() => assertTransition(from, to)).toThrow(IllegalTransitionError);
        }
      }
    }
  });

  it('correctly identifies terminal states', () => {
    for (const status of allStatuses) {
      if (TERMINAL_STATUSES.includes(status)) {
        expect(isTerminalStatus(status)).toBe(true);
        expect(LEGAL_TRANSITIONS[status]).toHaveLength(0);
      } else {
        expect(isTerminalStatus(status)).toBe(false);
      }
    }
  });

  describe('transitionCase helper', () => {
    it('throws IllegalTransitionError if transition is illegal before querying DB', async () => {
      const mockTx = {
        clearinghouseCase: {
          updateMany: vi.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        transitionCase(mockTx, 'case-123', 'VETOED', 'CLEARED')
      ).rejects.toThrow(IllegalTransitionError);

      expect(mockTx.clearinghouseCase.updateMany).not.toHaveBeenCalled();
    });

    it('succeeds and executes updateMany when transition is legal and count is 1', async () => {
      const updateManyMock = vi.fn().mockResolvedValue({ count: 1 });
      const mockTx = {
        clearinghouseCase: {
          updateMany: updateManyMock,
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        transitionCase(mockTx, 'case-123', 'PENDING', 'CLEARED', {
          policyVersion: '1.0.0',
        })
      ).resolves.toBeUndefined();

      expect(updateManyMock).toHaveBeenCalledWith({
        where: { id: 'case-123', status: 'PENDING' },
        data: { status: 'CLEARED', policyVersion: '1.0.0' },
      });
    });

    it('throws CaseTransitionConflictError when count is not 1 (e.g. double approval)', async () => {
      const updateManyMock = vi.fn().mockResolvedValue({ count: 0 });
      const mockTx = {
        clearinghouseCase: {
          updateMany: updateManyMock,
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        transitionCase(mockTx, 'case-123', 'ESCALATED', 'CLEARED')
      ).rejects.toThrow(CaseTransitionConflictError);
    });
  });
});
