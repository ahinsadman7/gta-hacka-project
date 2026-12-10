/**
 * Night Watch — Byte City AI Hackathon, Mission 01.
 *
 * The service exposes two endpoints:
 *   GET  /health   readiness
 *   POST /decide   one event in, one decision out
 */
import express from 'express';

import { log } from './config/logger.js';
import { decideMoneyEvent } from './engine/pipeline.js';
import { SessionStore } from './session/store.js';
import { ValidationError, validateEvent } from './validation/validate.js';

export function createApp(): express.Express {
  const app = express();
  const store = new SessionStore();

  app.use(express.json({ limit: '1mb', type: 'application/json' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.post('/decide', async (req, res) => {
    try {
      const event = validateEvent(req.body);
      const outcome = await store.process(event, decideMoneyEvent);
      if (!outcome.ok) {
        res.status(outcome.status).json(outcome.error);
        return;
      }
      res.status(200).json(outcome.response);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      log.error('unhandled error on /decide', { err });
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Internal server error' });
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  return app;
}

export { log };
