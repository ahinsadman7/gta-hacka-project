import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns 200 with {"status":"ok"}', async () => {
    const response = await request(createApp()).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('answers well inside the 90s readiness budget', async () => {
    const started = Date.now();
    await request(createApp()).get('/health');
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
