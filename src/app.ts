/**
 * Night Watch — Byte City AI Hackathon, Mission 01.
 *
 * The service exposes two endpoints:
 *   GET  /health   readiness
 *   POST /decide   one event in, one decision out
 */
import express from 'express';

import { log } from './config/logger.js';

export function createApp(): express.Express {
  const app = express();

  app.use(express.json({ limit: '1mb', type: 'application/json' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  return app;
}

export { log };
