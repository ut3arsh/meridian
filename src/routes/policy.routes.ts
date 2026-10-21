import { Router, Request, Response, NextFunction } from 'express';
import { adminAuthMiddleware } from '../middleware/auth.js';
import { defaultPolicyConfig } from '../policy/policy-config.js';

export const policyRouter = Router();

policyRouter.use(adminAuthMiddleware);

policyRouter.get(
  '/',
  (_req: Request, res: Response, _next: NextFunction) => {
    res.json({
      policyVersion: defaultPolicyConfig.policyVersion,
      config: defaultPolicyConfig.snapshot(),
    });
  }
);
