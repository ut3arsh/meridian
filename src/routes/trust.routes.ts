import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { userAuthMiddleware } from '../middleware/auth.js';
import {
  getTrustSummary,
  getRuleResults,
  getReceivables,
} from '../services/trust.service.js';

export const trustRouter = Router();

trustRouter.use(userAuthMiddleware);

const ruleResultsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  afterCursor: z.string().optional(),
  ruleId: z.string().optional(),
  passed: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === true || val === 'true')),
  caseId: z.string().optional(),
});

// 1. GET /api/trust/summary (Viewer + Admin)
trustRouter.get('/summary', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const summary = await getTrustSummary();
    res.status(200).json(summary);
  } catch (err) {
    next(err);
  }
});

// 2. GET /api/trust/rule-results (Viewer + Admin)
trustRouter.get('/rule-results', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = ruleResultsQuerySchema.parse(req.query);
    const result = await getRuleResults(query);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

// 3. GET /api/trust/receivables (Viewer + Admin)
trustRouter.get('/receivables', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const receivables = await getReceivables();
    res.status(200).json(receivables);
  } catch (err) {
    next(err);
  }
});
