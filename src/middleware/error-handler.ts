import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { LedgerInputError } from '../lib/crypto-ledger.js';
import { HttpError } from '../lib/errors.js';
import { IllegalTransitionError, CaseTransitionConflictError } from '../domain/case-state-machine.js';
import { env } from '../config/env.js';

export function redactSensitive(text: string): string {
  return text
    .replace(/(postgres(?:ql)?:\/\/[^:]+:)([^@]+)(@)/gi, '$1[REDACTED]$3')
    .replace(/(?:gsk_|sk-|AIza)[a-zA-Z0-9_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]{20,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/[A-Za-z]:\\[\w\s\-\.\\]+/g, '[REDACTED_PATH]')
    .replace(/\/(?:Users|home|root|var|etc)\/[\w\s\-\.\/]+/g, '[REDACTED_PATH]');
}

export function isPrismaError(err: unknown): boolean {
  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientRustPanicError ||
    err instanceof Prisma.PrismaClientUnknownRequestError
  ) {
    return true;
  }
  if (err instanceof Error && (err.name?.startsWith('PrismaClient') || err.message?.includes('PrismaClient'))) {
    return true;
  }
  return false;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  // 1. Validation Errors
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

  // 2. Known Application HttpErrors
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

  // 3. Domain & Ledger Errors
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

  // Generate or forward request ID for traceability
  const requestId =
    typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim()
      : crypto.randomUUID();

  // 4. Prisma Database Errors
  if (isPrismaError(err)) {
    const rawDetails = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
    console.error(`[DB_ERROR ${requestId}]`, redactSensitive(rawDetails));

    if (env.NODE_ENV === 'production') {
      res.status(503).json({
        error: {
          code: 'DB_UNAVAILABLE',
          message: 'Database is temporarily unavailable. Please retry shortly.',
          requestId,
        },
      });
      return;
    }

    res.status(503).json({
      error: {
        code: 'DB_UNAVAILABLE',
        message: 'Database is temporarily unavailable. Please retry shortly.',
        details: err instanceof Error ? err.message : String(err),
        requestId,
      },
    });
    return;
  }

  // 5. Unhandled Internal Errors
  const rawDetails = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
  console.error(`[INTERNAL_ERROR ${requestId}]`, redactSensitive(rawDetails));

  if (env.NODE_ENV === 'production') {
    res.status(500).json({
      error: {
        code: 'INTERNAL',
        message: 'An internal error occurred',
        requestId,
      },
    });
    return;
  }

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: err instanceof Error ? err.message : 'Internal server error',
      requestId,
    },
  });
}
