import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { userAuthMiddleware, adminAuthMiddleware } from '../middleware/auth.js';
import { listAgents, updateAgentPolicy, createAgentPolicy } from '../services/agent.service.js';

export const agentRouter = Router();

const createAgentBodySchema = z
  .object({
    agentId: z.string().min(1).max(100),
    displayName: z.string().min(1).max(100),
    autonomyLevel: z.enum(['L0_OBSERVE', 'L1_ASSIST', 'L2_BOUNDED']).optional(),
    apiKey: z.string().min(16),
    isActive: z.boolean().optional(),
  })
  .strict();

const patchAgentBodySchema = z
  .object({
    autonomyLevel: z.enum(['L0_OBSERVE', 'L1_ASSIST', 'L2_BOUNDED']).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    'Must provide at least one field to update'
  );

// GET /api/agents (Viewer + Admin)
agentRouter.get(
  '/',
  userAuthMiddleware,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const agents = await listAgents();
      res.json({ agents });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents (Admin only)
agentRouter.post(
  '/',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createAgentBodySchema.parse(req.body);
      const created = await createAgentPolicy(parsed);
      res.status(201).json({ agent: created });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/agents/:agentId (Admin only)
agentRouter.patch(
  '/:agentId',
  adminAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const agentId = req.params.agentId as string;
      const parsed = patchAgentBodySchema.parse(req.body);
      const updated = await updateAgentPolicy(agentId, parsed);
      res.json({ agent: updated });
    } catch (err) {
      next(err);
    }
  }
);
