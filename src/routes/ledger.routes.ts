import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { GENESIS_HASH } from '../lib/crypto-ledger.js';
import {
  getHead,
  listEntries,
  verifyChain,
  getEntryBySequence,
} from '../services/ledger.service.js';
import { userAuthMiddleware } from '../middleware/auth.js';
import { BadRequestError } from '../lib/errors.js';

export const ledgerRouter = Router();

// Public: GET /api/ledger/verify
ledgerRouter.get('/verify', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await verifyChain();
    res.status(200).json({
      ...result,
      genesisHash: GENESIS_HASH,
      verifiedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Public: GET /api/ledger/head
ledgerRouter.get('/head', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const head = await getHead();
    res.status(200).json(head);
  } catch (err) {
    next(err);
  }
});

const listEntriesQuerySchema = z.object({
  afterSequence: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  caseId: z.string().optional(),
  actionType: z.string().optional(),
});

// Viewer + Admin: GET /api/ledger/entries?afterSequence=&limit=&caseId=&actionType=
ledgerRouter.get('/entries', userAuthMiddleware, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = listEntriesQuerySchema.parse(req.query);
    const result = await listEntries({
      afterSequence: query.afterSequence,
      limit: query.limit,
      caseId: query.caseId,
      actionType: query.actionType,
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

// Viewer + Admin: GET /api/ledger/entries/:sequenceNum
ledgerRouter.get('/entries/:sequenceNum', userAuthMiddleware, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const seq = parseInt(req.params.sequenceNum as string, 10);
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new BadRequestError('BAD_REQUEST', 'sequenceNum must be a non-negative integer');
    }
    const entry = await getEntryBySequence(seq);
    res.status(200).json(entry);
  } catch (err) {
    next(err);
  }
});
