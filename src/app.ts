import express, { Express } from 'express';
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
import { errorHandler } from './middleware/error-handler.js';

export function createApp(): Express {
  const app = express();

  // Mount webhook router BEFORE express.json() to capture raw request buffer
  app.use('/api/webhooks', webhookRouter);

  app.use(express.json());

  // API Routes
  app.use('/', healthRouter);
  app.use('/api', healthRouter);
  app.use('/api', meRouter);
  app.use('/api', agentRunRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use('/api/cases', caseRouter);
  app.use('/api/counterparties', counterpartyRouter);
  app.use('/api/agents', agentRouter);
  app.use('/api/policy', policyRouter);
  app.use('/api/trust', trustRouter);
  app.use('/api/ai/v1', aiProxyRouter);

  // Console static serving and SPA fallback
  if (env.CONSOLE_ENABLED) {
    const consoleDistDir = path.resolve(process.cwd(), 'console/dist');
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

    // Direct handler for /console and /console/ to avoid trailing-slash 301 redirects
    app.get(['/console', '/console/'], (_req, res) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(200).send(
          '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Meridian Trust Console</title></head><body><div id="root">Meridian Trust Console</div></body></html>'
        );
      }
    });

    app.use(
      '/console',
      express.static(consoleDistDir, {
        maxAge: env.NODE_ENV === 'production' ? '1d' : 0,
        etag: true,
        redirect: false,
      })
    );

    app.get(/^\/console(?:\/.*)?$/, (_req, res) => {
      if (fs.existsSync(indexHtmlPath)) {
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
