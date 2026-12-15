import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { CaseStatus } from '@prisma/client';
import {
  agentAuthMiddleware,
  adminAuthMiddleware,
  userAuthMiddleware,
} from '../middleware/auth.js';
import {
  createCase,
  approveCase,
  rejectCase,
  getCaseById,
  listCases,
  getCaseLedgerEntries,
} from '../services/case.service.js';
import { dispatchCase } from '../services/dispatch.service.js';
import { BadRequestError, UnauthorizedError } from '../lib/errors.js';

export const caseRouter = Router();

const lineItemSchema = z
  .object({
    name: z.string().min(1).max(100),
    quantity: z.number().int().min(1).max(1000),
    unitAmount: z
      .string()
      .regex(
        /^\d+(\.\d{1,2})?$/,
        'unitAmount must be a decimal string with at most 2 decimal places'
      )
      .refine((val) => Number(val) > 0, 'unitAmount must be > 0'),
  })
  .strict();

const createCaseBodySchema = z
  .object({
    recipientEmail: z.string().email(),
    amount: z
      .string()
      .regex(
        /^\d+(\.\d{1,2})?$/,
        'amount must be a decimal string with at most 2 decimal places'
      )
      .refine((val) => Number(val) > 0, 'amount must be > 0'),
    currency: z.string().min(3).max(3),
    intentSummary: z.string().min(1).max(500),
    confidence: z
      .union([
        z.number().min(0).max(1),
        z
          .string()
          .regex(
            /^(0(\.\d{1,3})?|1(\.0{1,3})?)$/,
            'confidence must be between 0 and 1 with at most 3 decimal places'
          ),
      ])
      .transform((val) => (typeof val === 'number' ? val.toFixed(3) : val))
      .optional()
      .nullable(),
    lineItems: z.array(lineItemSchema).min(1).max(20),
  })
  .strict();

const approveCaseBodySchema = z
  .object({
    approverName: z.string().min(1).max(100),
    note: z.string().max(500).optional(),
  })
  .strict();

const rejectCaseBodySchema = z
  .object({
    approverName: z.string().min(1).max(100),
    note: z.string().min(1).max(500),
  })
  .strict();

// Dual auth for reading a single case (viewer/admin or owning agent)
async function caseReadAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.header('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    userAuthMiddleware(req, res, next);
    return;
  }

  const agentKey = req.header('X-Agent-Key');
  if (agentKey) {
    await agentAuthMiddleware(req, res, next);
    return;
  }

  next(
    new UnauthorizedError(
      'UNAUTHORIZED',
      'Missing authentication credentials (provide X-Agent-Key or Authorization: Bearer)'
    )
  );
}

// 1. Agent: POST /api/cases
caseRouter.post(
  '/',
  agentAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = req.header('Idempotency-Key');
      if (!idempotencyKey || typeof idempotencyKey !== 'string') {
        throw new BadRequestError(
          'MISSING_IDEMPOTENCY_KEY',
          'Header Idempotency-Key is required'
        );
      }

      const trimmedKey = idempotencyKey.trim();
      if (trimmedKey.length < 8 || trimmedKey.length > 128) {
        throw new BadRequestError(
          'INVALID_IDEMPOTENCY_KEY',
          'Header Idempotency-Key must be between 8 and 128 characters'
        );
      }

      const parsedBody = createCaseBodySchema.parse(req.body);

      const result = await createCase(
        req.agent!,
        {
          recipientEmail: parsedBody.recipientEmail,
          amount: parsedBody.amount,
          currency: parsedBody.currency,
          intentSummary: parsedBody.intentSummary,
          confidence: parsedBody.confidence ?? null,
          lineItems: parsedBody.lineItems,
        },
        trimmedKey
      );

      res.status(result.isReplay ? 200 : 201).json({
        case: result.case,
        decision: result.decision,
      });
    } catch (err) {
      next(err);
    }
  }
);

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const listCasesQuerySchema = z.object({
  status: z.preprocess(emptyToUndefined, z.nativeEnum(CaseStatus).optional()),
  agentId: z.preprocess(emptyToUndefined, z.string().optional()),
  recipientEmail: z.preprocess(emptyToUndefined, z.string().optional()),
  from: z.preprocess(emptyToUndefined, z.string().optional()),
  to: z.preprocess(emptyToUndefined, z.string().optional()),
  afterCreatedAt: z.preprocess(emptyToUndefined, z.string().optional()),
  cursor: z.preprocess(emptyToUndefined, z.string().optional()),
  limit: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(200).optional()),
});

// 2. Viewer + Admin: GET /api/cases?status=&agentId=&recipientEmail=&from=&to=&afterCreatedAt=&limit=
caseRouter.get(
  '/',
  userAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const query = listCasesQuerySchema.parse(req.query);
      const result = await listCases({
        status: query.status,
        agentId: query.agentId,
        recipientEmail: query.recipientEmail,
        from: query.from,
        to: query.to,
        afterCreatedAt: query.afterCreatedAt ?? query.cursor,
        limit: query.limit,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// 3. GET /api/cases/:id/ledger (dual auth: agent reads own case ledger, viewer/admin reads any)
caseRouter.get(
  '/:id/ledger',
  caseReadAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const agentId = req.agent ? req.agent.agentId : undefined;
      await getCaseById(id, agentId);
      const entries = await getCaseLedgerEntries(id);
      res.json({ entries });
    } catch (err) {
      next(err);
    }
  }
);

// 3. GET /api/cases/:id (dual auth: agent reads own case, admin reads any)
caseRouter.get(
  '/:id',
  caseReadAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const agentId = req.agent ? req.agent.agentId : undefined;
      const caseItem = await getCaseById(id, agentId);
      res.json({ case: caseItem });
    } catch (err) {
      next(err);
    }
  }
);

// 4. Admin: POST /api/cases/:id/approve
caseRouter.post(
  '/:id/approve',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const parsed = approveCaseBodySchema.parse(req.body);
      const updated = await approveCase(id, parsed);
      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 5. Admin: POST /api/cases/:id/reject
caseRouter.post(
  '/:id/reject',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const parsed = rejectCaseBodySchema.parse(req.body);
      const updated = await rejectCase(id, parsed);
      res.json({ case: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 6. Admin: POST /api/cases/:id/dispatch
caseRouter.post(
  '/:id/dispatch',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const dispatchResult = await dispatchCase(id);
      const updatedCase = await getCaseById(id);
      res.json({ case: updatedCase, dispatch: dispatchResult });
    } catch (err) {
      next(err);
    }
  }
);

