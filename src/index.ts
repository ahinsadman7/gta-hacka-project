import { env } from './config/env.js';
import { log } from './config/logger.js';
import { createApp } from './app.js';

const app = createApp();

const server = app.listen(env.port, env.host, () => {
  log.info(`night-watch listening on http://${env.host}:${env.port}`);
});

function shutdown(signal: string): void {
  log.info(`${signal} received, closing`);
  server.close(() => process.exit(0));
  // The grader may still be mid-flight; give the socket a moment.
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
