import { Request, Response, NextFunction } from 'express';
import { LedgerInputError } from '../lib/crypto-ledger.js';
import { env } from '../config/env.js';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof LedgerInputError) {
    res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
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
