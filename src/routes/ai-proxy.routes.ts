import { Router, Request, Response, NextFunction } from 'express';
import { fetch } from 'undici';
import { Readable } from 'node:stream';
import { env } from '../config/env.js';
import { userAuthMiddleware } from '../middleware/auth.js';

export const aiProxyRouter = Router();

// In-memory rate limiting state
const minuteLimits = new Map<string, number[]>();
let dailyLimitState = {
  day: new Date().toISOString().slice(0, 10),
  count: 0,
};

export function resetAiProxyRateLimitsForTests(): void {
  minuteLimits.clear();
  dailyLimitState = {
    day: new Date().toISOString().slice(0, 10),
    count: 0,
  };
}

export function checkRateLimit(bearerKey: string): {
  allowed: boolean;
  reason?: 'PER_MINUTE' | 'DAILY_CAP';
  message?: string;
} {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);

  // 1. Check Global Daily Cap
  if (dailyLimitState.day !== today) {
    dailyLimitState = { day: today, count: 0 };
  }

  if (dailyLimitState.count >= env.AI_PROXY_DAILY_CAP) {
    return {
      allowed: false,
      reason: 'DAILY_CAP',
      message: `Daily AI quota exceeded: maximum ${env.AI_PROXY_DAILY_CAP} requests per day reached`,
    };
  }

  // 2. Check Per-Key Minute Limit
  const timestamps = minuteLimits.get(bearerKey) || [];
  const oneMinuteAgo = now - 60000;
  const recentTimestamps = timestamps.filter((t) => t > oneMinuteAgo);

  if (recentTimestamps.length >= env.AI_PROXY_REQUESTS_PER_MINUTE) {
    minuteLimits.set(bearerKey, recentTimestamps);
    return {
      allowed: false,
      reason: 'PER_MINUTE',
      message: `Rate limit exceeded: maximum ${env.AI_PROXY_REQUESTS_PER_MINUTE} requests per minute reached`,
    };
  }

  // Record request
  recentTimestamps.push(now);
  minuteLimits.set(bearerKey, recentTimestamps);
  dailyLimitState.count += 1;

  return { allowed: true };
}

// POST /api/ai/v1/chat/completions (OpenAI-compatible proxy)
aiProxyRouter.post(
  '/chat/completions',
  userAuthMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const startTime = Date.now();

    try {
      // 1. Gating & Role checks
      if (!env.AI_ASSISTANT_ENABLED) {
        res.status(403).json({
          error: {
            message: 'AI assistant is disabled in this deployment',
            code: 'AI_DISABLED',
          },
        });
        return;
      }

      const isViewer = req.userRole?.toLowerCase() === 'viewer';
      if (isViewer && !env.VIEWER_CAN_USE_AI) {
        res.status(403).json({
          error: {
            message: 'Viewer role is not permitted to use AI assistant',
            code: 'AI_VIEWER_FORBIDDEN',
          },
        });
        return;
      }

      // 2. Body size check (64 KB cap)
      const rawLength = Number(req.headers['content-length']) || 0;
      const bodyStr = JSON.stringify(req.body || {});
      const byteLength = Buffer.byteLength(bodyStr, 'utf8');

      if (rawLength > 65536 || byteLength > 65536) {
        res.status(413).json({
          error: {
            message: 'Request body exceeds maximum size (64 KB)',
            code: 'BODY_TOO_LARGE',
          },
        });
        return;
      }

      // 3. Message count check
      const messages = req.body?.messages;
      if (!Array.isArray(messages) || messages.length === 0 || messages.length > 50) {
        res.status(400).json({
          error: {
            message: 'Messages array is required and must contain between 1 and 50 messages',
            code: 'INVALID_MESSAGES',
          },
        });
        return;
      }

      // 4. Rate limiting check
      const authHeader = req.headers.authorization || '';
      const bearerKey = authHeader.replace(/^Bearer\s+/i, '').trim();
      const rateCheck = checkRateLimit(bearerKey);

      if (!rateCheck.allowed) {
        res.status(429).json({
          error: {
            message: rateCheck.message,
            code: rateCheck.reason,
          },
        });
        return;
      }

      // 5. Build forced upstream payload
      // Forces server-side LLM_MODEL, ignoring any client-supplied model
      const requestedMaxTokens = typeof req.body?.max_tokens === 'number' ? req.body.max_tokens : undefined;
      const cappedMaxTokens = requestedMaxTokens !== undefined
        ? Math.min(requestedMaxTokens, env.AI_MAX_TOKENS)
        : env.AI_MAX_TOKENS;

      const isStream = Boolean(req.body?.stream);

      const upstreamPayload: Record<string, unknown> = {
        model: env.LLM_MODEL,
        messages: messages.map(
          (m: {
            role?: string;
            content?: unknown;
            tool_calls?: unknown;
            tool_call_id?: string;
            name?: string;
          }) => {
            const formatted: Record<string, unknown> = {
              role: m.role || 'user',
              content: m.content !== undefined ? m.content : '',
            };
            if (m.tool_calls) formatted.tool_calls = m.tool_calls;
            if (m.tool_call_id) formatted.tool_call_id = m.tool_call_id;
            if (m.name) formatted.name = m.name;
            return formatted;
          }
        ),
        max_tokens: cappedMaxTokens,
        temperature: typeof req.body?.temperature === 'number' ? req.body.temperature : 0.1,
      };

      if (isStream) {
        upstreamPayload.stream = true;
      }

      if (Array.isArray(req.body?.tools) && req.body.tools.length > 0) {
        upstreamPayload.tools = req.body.tools;
        if (req.body?.tool_choice) {
          upstreamPayload.tool_choice = req.body.tool_choice;
        }
      }

      if (req.body?.response_format) {
        upstreamPayload.response_format = req.body.response_format;
      }

      // 6. Upstream fetch with safe error masking and zero key leakage
      const upstreamUrl = `${env.LLM_BASE_URL.replace(/\/+$/, '')}/chat/completions`;
      const upstreamApiKey = env.LLM_API_KEY || process.env.GROQ_API_KEY || '';

      const maxRetries = 1;
      let attempt = 0;
      let upstreamRes: Awaited<ReturnType<typeof fetch>> | null = null;

      while (attempt <= maxRetries) {
        attempt++;
        try {
          upstreamRes = await fetch(upstreamUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${upstreamApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(upstreamPayload),
            signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
          });

          if (upstreamRes.ok) {
            break;
          }

          const isRetryable =
            upstreamRes.status === 429 ||
            (upstreamRes.status >= 500 && upstreamRes.status <= 599);

          if (isRetryable && attempt <= maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }

          break;
        } catch (fetchErr) {
          if (attempt > maxRetries) {
            const latencyMs = Date.now() - startTime;
            // Safe logging: log status and latency only, NEVER prompt or keys
            console.warn(`[ai-proxy] upstream timeout or network error: latencyMs=${latencyMs} count=${messages.length}`);
            res.status(504).json({
              error: {
                message: 'Upstream LLM provider request timed out or was unavailable',
                code: 'UPSTREAM_TIMEOUT',
              },
            });
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }

      if (!upstreamRes) {
        res.status(502).json({
          error: {
            message: 'Upstream LLM provider unavailable',
            code: 'UPSTREAM_UNAVAILABLE',
          },
        });
        return;
      }

      const latencyMs = Date.now() - startTime;

      if (!upstreamRes.ok) {
        // Safe logging: log status and latency only, NEVER prompt or keys
        console.warn(`[ai-proxy] upstream error: status=${upstreamRes.status} latencyMs=${latencyMs} count=${messages.length}`);
        // Mask upstream error body to prevent leaking provider secrets or traces
        res.status(upstreamRes.status >= 400 && upstreamRes.status <= 599 ? upstreamRes.status : 502).json({
          error: {
            message: 'Upstream LLM provider returned an error',
            code: 'UPSTREAM_ERROR',
          },
        });
        return;
      }

      // Safe logging on success
      console.log(`[ai-proxy] status=${upstreamRes.status} latencyMs=${latencyMs} count=${messages.length} stream=${isStream}`);

      if (isStream && upstreamRes.body) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.status(200);

        const nodeReadable = Readable.fromWeb(upstreamRes.body as import('stream/web').ReadableStream<Uint8Array>);
        nodeReadable.pipe(res);
      } else {
        const responseData = await upstreamRes.json();
        res.status(200).json(responseData);
      }
    } catch (err) {
      next(err);
    }
  }
);
