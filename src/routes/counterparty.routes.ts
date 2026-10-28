import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { userAuthMiddleware, adminAuthMiddleware } from '../middleware/auth.js';
import { env } from '../config/env.js';
import {
  createCounterparty,
  updateCounterparty,
  listCounterparties,
} from '../services/counterparty.service.js';

export const counterpartyRouter = Router();

const perInvoiceLimitSchema = z
  .union([z.number(), z.string()])
  .nullable()
  .optional()
  .refine(
    (val) => {
      if (val === undefined || val === null) return true;
      try {
        const dec = new Prisma.Decimal(val);
        const globalCap = new Prisma.Decimal(env.POLICY_PER_INVOICE_CAP);
        return dec.gt(0) && dec.lte(globalCap);
      } catch {
        return false;
      }
    },
    {
      message: `perInvoiceLimit must be > 0 and <= global cap (${env.POLICY_PER_INVOICE_CAP})`,
    }
  );

const createCounterpartyBodySchema = z
  .object({
    email: z.string().email(),
    name: z.string().min(1).max(100),
    status: z.enum(['ACTIVE', 'BLOCKED']).optional(),
    hasActiveDispute: z.boolean().optional(),
    perInvoiceLimit: perInvoiceLimitSchema,
  })
  .strict();

const patchCounterpartyBodySchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    status: z.enum(['ACTIVE', 'BLOCKED']).optional(),
    hasActiveDispute: z.boolean().optional(),
    perInvoiceLimit: perInvoiceLimitSchema,
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    'Must provide at least one field to update'
  );

// GET /api/counterparties (Viewer + Admin)
counterpartyRouter.get(
  '/',
  userAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const counterparties = await listCounterparties();
      res.json({ counterparties });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/counterparties (Admin only; Viewer gets 403 READ_ONLY_ROLE)
counterpartyRouter.post(
  '/',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createCounterpartyBodySchema.parse(req.body);
      const created = await createCounterparty(parsed);
      res.status(201).json({ counterparty: created });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/counterparties/:id (Admin only; Viewer gets 403 READ_ONLY_ROLE)
counterpartyRouter.patch(
  '/:id',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      const parsed = patchCounterpartyBodySchema.parse(req.body);
      const updated = await updateCounterparty(id, parsed);
      res.json({ counterparty: updated });
    } catch (err) {
      next(err);
    }
  }
);
