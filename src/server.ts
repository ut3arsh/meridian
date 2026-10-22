import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { startWebhookWorker, stopWebhookWorker } from './services/webhook.service.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`🚀 Meridian server running on http://localhost:${env.PORT} in ${env.NODE_ENV} mode`);
  startWebhookWorker();
});

let isShuttingDown = false;

async function shutdown(signal: string) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`\nReceived ${signal}. Gracefully shutting down...`);
  stopWebhookWorker();

  server.close(async () => {
    try {
      await prisma.$disconnect();
      console.log('Database disconnected. Process exiting.');
      process.exit(0);
    } catch (err) {
      console.error('Error during database disconnect:', err);
      process.exit(1);
    }
  });

  setTimeout(() => {
    console.error('Forced shutdown due to timeout.');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
