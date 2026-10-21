import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { adminAuthMiddleware } from '../middleware/auth.js';
import { listAgents, updateAgentPolicy } from '../services/agent.service.js';

export const agentRouter = Router();

agentRouter.use(adminAuthMiddleware);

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

agentRouter.get(
  '/',
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const agents = await listAgents();
      res.json({ agents });
    } catch (err) {
      next(err);
    }
  }
);

agentRouter.patch(
  '/:agentId',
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
