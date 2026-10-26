import express, { Express } from 'express';
import { healthRouter } from './routes/health.routes.js';
import { ledgerRouter } from './routes/ledger.routes.js';
import { caseRouter } from './routes/case.routes.js';
import { counterpartyRouter } from './routes/counterparty.routes.js';
import { agentRouter } from './routes/agent.routes.js';
import { policyRouter } from './routes/policy.routes.js';
import { webhookRouter } from './routes/webhook.routes.js';
import { agentRunRouter } from './routes/agent-run.routes.js';
import { errorHandler } from './middleware/error-handler.js';

export function createApp(): Express {
  const app = express();

  // Mount webhook router BEFORE express.json() to capture raw request buffer
  app.use('/api/webhooks', webhookRouter);

  app.use(express.json());

  app.use('/', healthRouter);
  app.use('/api', healthRouter);
  app.use('/api', agentRunRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use('/api/cases', caseRouter);
  app.use('/api/counterparties', counterpartyRouter);
  app.use('/api/agents', agentRouter);
  app.use('/api/policy', policyRouter);

  app.use(errorHandler);

  return app;
}
