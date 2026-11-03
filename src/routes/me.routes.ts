import { Router, Request, Response, NextFunction } from 'express';
import { userAuthMiddleware } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { defaultPolicyConfig } from '../policy/policy-config.js';

export const meRouter = Router();

// 1. GET /api/me -> { role }
meRouter.get('/me', userAuthMiddleware, (req: Request, res: Response) => {
  res.status(200).json({ role: req.userRole });
});

// 2. GET /api/config/public -> { liveModeEnabled, viewerCanRunReplay, policySummary, judgeLogin }
meRouter.get('/config/public', (_req: Request, res: Response, next: NextFunction) => {
  try {
    const snap = defaultPolicyConfig.snapshot();
    res.status(200).json({
      liveModeEnabled: env.AGENT_LIVE_MODE_ENABLED,
      viewerCanRunReplay: env.VIEWER_CAN_RUN_REPLAY,
      aiAssistantEnabled: env.AI_ASSISTANT_ENABLED,
      aiModelLabel: env.LLM_MODEL,
      judgeLogin: {
        enabled: env.PUBLIC_JUDGE_LOGIN,
        ...(env.PUBLIC_JUDGE_LOGIN ? { key: env.VIEWER_API_KEY || '' } : {}),
      },
      policySummary: {
        policyVersion: snap.policyVersion,
        perInvoiceCap: snap.perInvoiceCap,
        velocityWindowDays: snap.velocityWindowDays,
        velocityMax: snap.velocityMax,
        cooldownSeconds: snap.cooldownSeconds,
        confidenceThreshold: snap.confidenceThreshold,
        allowedCurrencies: snap.allowedCurrencies,
        unknownCounterpartyOutcome: snap.unknownCounterpartyOutcome,
      },
    });
  } catch (err) {
    next(err);
  }
});
