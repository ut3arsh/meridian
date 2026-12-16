import express, { Express, Request, Response } from 'express';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { env } from './config/env.js';
import { healthRouter } from './routes/health.routes.js';
import { ledgerRouter } from './routes/ledger.routes.js';
import { caseRouter } from './routes/case.routes.js';
import { counterpartyRouter } from './routes/counterparty.routes.js';
import { agentRouter } from './routes/agent.routes.js';
import { policyRouter } from './routes/policy.routes.js';
import { webhookRouter } from './routes/webhook.routes.js';
import { agentRunRouter } from './routes/agent-run.routes.js';
import { meRouter } from './routes/me.routes.js';
import { trustRouter } from './routes/trust.routes.js';
import { aiProxyRouter } from './routes/ai-proxy.routes.js';
import { apiRateLimiter } from './middleware/rate-limiter.js';
import { errorHandler } from './middleware/error-handler.js';

export function createApp(): Express {
  const app = express();

  // Trust immediate reverse proxy (Render load balancer / edge proxy)
  // Required for accurate client IP resolution (req.ip) and HTTPS protocol detection
  app.set('trust proxy', 1);

  // Global security headers (Content protection, Clickjacking defense, HSTS, No CORS)
  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    // Ensure zero CORS headers are leaked
    res.removeHeader('Access-Control-Allow-Origin');
    res.removeHeader('Access-Control-Allow-Credentials');
    res.removeHeader('Access-Control-Allow-Methods');
    res.removeHeader('Access-Control-Allow-Headers');
    next();
  });

  // Response compression (gzip/deflate/brotli)
  // Bypasses SSE streaming endpoints so real-time token delivery is never buffered
  app.use(
    compression({
      filter: (req: Request, res: Response) => {
        if (
          req.headers.accept === 'text/event-stream' ||
          req.path?.includes('/api/ai/v1/chat/completions')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );

  // Mount webhook router BEFORE express.json() to capture raw request buffer
  app.use('/api/webhooks', webhookRouter);

  app.use(express.json());

  // Per-IP rate limiting on /api (120 req/min) and failed-auth protection
  app.use('/api', apiRateLimiter);

  // Health and liveness routes
  app.use('/', healthRouter);
  app.use('/api', healthRouter);

  // Clean inline SVG favicon to avoid browser 404 console noise on /favicon.ico
  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M16 2.5C23.6 2.5 28.5 4.3 28.5 11.4V17.4C28.5 23.9 22.8 27.9 16 29.5C9.2 27.9 3.5 23.9 3.5 17.4V11.4C3.5 4.3 8.4 2.5 16 2.5Z" fill="#0B111E" stroke="#334155" stroke-width="1.5" /><path d="M16 6.8C10.8 9.8 10.8 22.2 16 25.2C21.2 22.2 21.2 9.8 16 6.8Z" stroke="#94A3B8" stroke-width="1.5" stroke-linejoin="round" /><line x1="16" y1="6.2" x2="16" y2="25.8" stroke="#F8FAFC" stroke-width="2" stroke-linecap="round" /><circle cx="16" cy="16" r="3.5" fill="#0B111E" /><circle cx="16" cy="16" r="2.2" fill="#10B981" /></svg>`
    );
  });

  // Clearinghouse API Routes
  app.use('/api', meRouter);
  app.use('/api', agentRunRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use('/api/cases', caseRouter);
  app.use('/api/counterparties', counterpartyRouter);
  app.use('/api/agents', agentRouter);
  app.use('/api/policy', policyRouter);
  app.use('/api/trust', trustRouter);
  app.use('/api/ai/v1', aiProxyRouter);

  // Fallthrough 404 handler for undefined /api routes (asserts no /api/dev exists)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
      },
    });
  });

  // Console static serving and SPA fallback
  if (env.CONSOLE_ENABLED) {
    const consoleDistDir = path.resolve(process.cwd(), 'console/dist');
    const consoleAssetsDir = path.join(consoleDistDir, 'assets');
    const indexHtmlPath = path.join(consoleDistDir, 'index.html');

    // CSP headers for console: no inline scripts, styles allow inline for AG Grid dynamic layout
    app.use('/console', (_req, res, next) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      next();
    });

    // 1. Immutable caching headers for Vite-fingerprinted hashed assets
    if (fs.existsSync(consoleAssetsDir)) {
      app.use(
        '/console/assets',
        express.static(consoleAssetsDir, {
          maxAge: '1y',
          immutable: true,
          etag: true,
          setHeaders: (res) => {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          },
        })
      );
    }

    // Direct handler for /console and /console/ to avoid trailing-slash 301 redirects
    app.get(['/console', '/console/'], (_req, res) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath);
      } else {
        res.status(200).send(
          '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Meridian Trust Console</title></head><body><div id="root">Meridian Trust Console</div></body></html>'
        );
      }
    });

    // General console static assets (favicon, manifest, etc.)
    app.use(
      '/console',
      express.static(consoleDistDir, {
        maxAge: 0,
        etag: true,
        redirect: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get(/^\/console(?:\/.*)?$/, (_req, res) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath);
      } else {
        res.status(200).send(
          '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Meridian Trust Console</title></head><body><div id="root">Meridian Trust Console</div></body></html>'
        );
      }
    });
  }

  app.use(errorHandler);

  return app;
}
