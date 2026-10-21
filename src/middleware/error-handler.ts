import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { LedgerInputError } from '../lib/crypto-ledger.js';
import { HttpError } from '../lib/errors.js';
import { IllegalTransitionError, CaseTransitionConflictError } from '../domain/case-state-machine.js';
import { env } from '../config/env.js';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: 'Validation failed',
        details: err.issues,
      },
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof LedgerInputError) {
    res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: err.message,
      },
    });
    return;
  }

  if (err instanceof IllegalTransitionError) {
    res.status(400).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  if (err instanceof CaseTransitionConflictError) {
    res.status(409).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  const message =
    err instanceof Error
      ? env.NODE_ENV === 'production'
        ? 'Internal server error'
        : err.message
      : 'Internal server error';

  const code =
    typeof (err as { code?: unknown })?.code === 'string'
      ? (err as { code: string }).code
      : 'INTERNAL_SERVER_ERROR';

  res.status(500).json({
    error: {
      code,
      message,
    },
  });
}
