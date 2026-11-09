import { Router, Request, Response } from 'express';
import { prisma } from '../db/prisma.js';

export const healthRouter = Router();

/**
 * GET /api/live (and /live)
 * Purely in-memory, instant liveness check for container orchestrators (Render).
 * Never touches Prisma or the database.
 */
healthRouter.get('/live', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'live',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/health (and /health)
 * Unauthenticated, rate-limited deep health check.
 * Executes one tiny real table read (latest ledger entry sequence).
 * Returns HTTP 200 when database is healthy, HTTP 503 on database failure.
 */
healthRouter.get('/health', async (_req: Request, res: Response) => {
  try {
    const latestRow = await prisma.auditLedgerEntry.findFirst({
      select: { sequenceNum: true, currentHash: true },
      orderBy: { sequenceNum: 'desc' },
    });

    res.status(200).json({
      status: 'ok',
      db: 'up',
      latestLedgerSequence: latestRow?.sequenceNum ? Number(latestRow.sequenceNum) : 0,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      status: 'error',
      db: 'down',
      message: 'Database unavailable',
      timestamp: new Date().toISOString(),
    });
  }
});
