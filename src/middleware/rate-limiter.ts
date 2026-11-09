import { Request, Response, NextFunction } from 'express';

interface RateLimitEntry {
  timestamps: number[];
}

const apiRequestMap = new Map<string, RateLimitEntry>();
const failedAuthMap = new Map<string, RateLimitEntry>();

const WINDOW_MS = 60_000; // 1 minute
const MAX_API_REQUESTS = 120; // 120 req/min per IP
const MAX_FAILED_AUTH = 10; // 10 failed attempts/min per IP

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

function cleanOldTimestamps(entry: RateLimitEntry, now: number): void {
  const cutoff = now - WINDOW_MS;
  while (entry.timestamps.length > 0 && entry.timestamps[0] <= cutoff) {
    entry.timestamps.shift();
  }
}

/**
 * Resets in-memory rate limit maps. Intended for automated test isolation.
 */
export function resetRateLimitsForTests(): void {
  apiRequestMap.clear();
  failedAuthMap.clear();
}

/**
 * Records a failed authentication attempt for the given IP.
 */
export function recordFailedAuth(ip: string): void {
  const now = Date.now();
  let entry = failedAuthMap.get(ip);
  if (!entry) {
    entry = { timestamps: [] };
    failedAuthMap.set(ip, entry);
  }
  cleanOldTimestamps(entry, now);
  entry.timestamps.push(now);
}

/**
 * Checks whether an IP has exceeded the failed authentication limit (10 / min).
 */
export function isFailedAuthRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = failedAuthMap.get(ip);
  if (!entry) return false;
  cleanOldTimestamps(entry, now);
  return entry.timestamps.length >= MAX_FAILED_AUTH;
}

/**
 * Global rate limiter middleware for /api routes (120 req / min per IP).
 */
export function apiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const ip = getClientIp(req);

  // Check if IP is blocked by failed-auth limiter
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

  // Check general API rate limit
  let entry = apiRequestMap.get(ip);
  if (!entry) {
    entry = { timestamps: [] };
    apiRequestMap.set(ip, entry);
  }

  cleanOldTimestamps(entry, now);

  if (entry.timestamps.length >= MAX_API_REQUESTS) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please slow down.',
      },
    });
    return;
  }

  entry.timestamps.push(now);
  next();
}

/**
 * Guard middleware to run before auth checks. If IP has exceeded failed-auth limits, rejects with 429.
 */
export function failedAuthCheckMiddleware(req: Request, res: Response, next: NextFunction): void {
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
  next();
}
