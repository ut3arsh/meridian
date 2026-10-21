import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { AutonomyLevel } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { UnauthorizedError, ForbiddenError } from '../lib/errors.js';

export interface AuthenticatedAgent {
  agentId: string;
  autonomyLevel: AutonomyLevel;
  displayName: string;
}

declare global {
  namespace Express {
    interface Request {
      agent?: AuthenticatedAgent;
      adminAuthenticated?: boolean;
    }
  }
}

export async function agentAuthMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const key = req.header('X-Agent-Key');
    if (!key || typeof key !== 'string' || !key.trim()) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing or invalid X-Agent-Key header');
    }

    const trimmedKey = key.trim();
    const apiKeyHash = crypto.createHash('sha256').update(trimmedKey, 'utf8').digest('hex');

    const agent = await prisma.agentPolicy.findUnique({
      where: { apiKeyHash },
    });

    if (!agent) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Invalid agent API key');
    }

    if (!agent.isActive) {
      throw new ForbiddenError('FORBIDDEN', 'Agent policy is inactive');
    }

    req.agent = {
      agentId: agent.agentId,
      autonomyLevel: agent.autonomyLevel,
      displayName: agent.displayName,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function adminAuthMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  try {
    const authHeader = req.header('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing or malformed Authorization header');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing bearer token');
    }

    const providedDigest = crypto.createHash('sha256').update(token, 'utf8').digest();
    const expectedDigest = crypto.createHash('sha256').update(env.ADMIN_API_KEY, 'utf8').digest();

    if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Invalid admin API key');
    }

    req.adminAuthenticated = true;
    next();
  } catch (err) {
    next(err);
  }
}
