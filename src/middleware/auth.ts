import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { AutonomyLevel } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { UnauthorizedError, ForbiddenError } from '../lib/errors.js';
import { isFailedAuthRateLimited, recordFailedAuth } from './rate-limiter.js';

export type UserRole = 'admin' | 'viewer';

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
      userRole?: UserRole;
    }
  }
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

export async function agentAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const ip = getClientIp(req);
  if (isFailedAuthRateLimited(ip)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: {
        code: 'AUTH_RATE_LIMIT_EXCEEDED',
        message: 'Too many failed authentication attempts. Please try again later.',
      },
    });
    return;
  }

  try {
    const key = req.header('X-Agent-Key');
    if (!key || typeof key !== 'string' || !key.trim()) {
      recordFailedAuth(ip);
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing or invalid X-Agent-Key header');
    }

    const trimmedKey = key.trim();
    const apiKeyHash = crypto.createHash('sha256').update(trimmedKey, 'utf8').digest('hex');

    const agent = await prisma.agentPolicy.findUnique({
      where: { apiKeyHash },
    });

    if (!agent) {
      recordFailedAuth(ip);
      throw new UnauthorizedError('UNAUTHORIZED', 'Invalid agent API key');
    }

    if (!agent.isActive) {
      recordFailedAuth(ip);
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

export function userAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const ip = getClientIp(req);
  if (isFailedAuthRateLimited(ip)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: {
        code: 'AUTH_RATE_LIMIT_EXCEEDED',
        message: 'Too many failed authentication attempts. Please try again later.',
      },
    });
    return;
  }

  try {
    const authHeader = req.header('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      recordFailedAuth(ip);
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing or malformed Authorization header');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      recordFailedAuth(ip);
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing bearer token');
    }

    const providedDigest = crypto.createHash('sha256').update(token, 'utf8').digest();
    const adminDigest = crypto.createHash('sha256').update(env.ADMIN_API_KEY, 'utf8').digest();

    if (crypto.timingSafeEqual(providedDigest, adminDigest)) {
      req.userRole = 'admin';
      req.adminAuthenticated = true;
      return next();
    }

    if (env.VIEWER_API_KEY) {
      const viewerDigest = crypto.createHash('sha256').update(env.VIEWER_API_KEY, 'utf8').digest();
      if (crypto.timingSafeEqual(providedDigest, viewerDigest)) {
        req.userRole = 'viewer';
        req.adminAuthenticated = false;
        return next();
      }
    }

    recordFailedAuth(ip);
    throw new UnauthorizedError('UNAUTHORIZED', 'Invalid API key');
  } catch (err) {
    next(err);
  }
}

export const viewerOrAdminAuthMiddleware = userAuthMiddleware;

export function adminAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  userAuthMiddleware(req, res, (err) => {
    if (err) return next(err);
    if (req.userRole !== 'admin') {
      return next(new ForbiddenError('READ_ONLY_ROLE', 'Read-only viewer role cannot perform mutations'));
    }
    next();
  });
}

export const requireAdminMiddleware = adminAuthMiddleware;
