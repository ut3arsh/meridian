import express, { Express } from 'express';
import { healthRouter } from './routes/health.routes.js';
import { ledgerRouter } from './routes/ledger.routes.js';
import { errorHandler } from './middleware/error-handler.js';

export function createApp(): Express {
  const app = express();

  app.use(express.json());

  app.use('/', healthRouter);
  app.use('/api/ledger', ledgerRouter);

  app.use(errorHandler);

  return app;
}
