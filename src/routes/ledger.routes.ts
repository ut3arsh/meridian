import { Router, Request, Response, NextFunction } from 'express';
import { GENESIS_HASH, LedgerInputError } from '../lib/crypto-ledger.js';
import { getHead, listEntries, verifyChain } from '../services/ledger.service.js';

export const ledgerRouter = Router();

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

ledgerRouter.get('/head', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const head = await getHead();
    res.status(200).json(head);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/entries', async (req: Request, res: Response, next: NextFunction) => {
  try {
    let afterSequence: number | undefined = undefined;
    let limit: number | undefined = undefined;

    if (req.query.afterSequence !== undefined) {
      const parsed = Number(req.query.afterSequence);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        throw new LedgerInputError('afterSequence must be a non-negative safe integer');
      }
      afterSequence = parsed;
    }

    if (req.query.limit !== undefined) {
      const parsed = Number(req.query.limit);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new LedgerInputError('limit must be a positive integer');
      }
      limit = parsed;
    }

    const result = await listEntries({ afterSequence, limit });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
