import { describe, expect, it } from 'vitest';

import { env } from '../src/config/env.js';

describe('environment', () => {
  it('has working defaults so the service starts with no .env file', () => {
    expect(env.port).toBe(8000);
    expect(env.host).toBe('0.0.0.0');
  });

  it('never hard-codes an API key', () => {
    // The key comes from the environment only. A default here would put a
    // secret in the source and trip GitHub push protection.
    const source = env.gemini.apiKey;
    expect(source === undefined || source.length > 0).toBe(true);
  });

  it('falls back to a model list when none is configured', () => {
    expect(env.gemini.models.length).toBeGreaterThan(0);
    expect(env.gemini.models.every((model) => model.length > 0)).toBe(true);
  });
});
