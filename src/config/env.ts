/**
 * Runtime configuration.
 *
 * Every value has a working default so the service starts with no .env file
 * at all. Secrets are read from the environment only — never from source.
 */
import { config as loadEnv } from 'dotenv';

loadEnv();

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

export const env = {
  port: readInt('PORT', 8000),
  host: process.env.HOST ?? '0.0.0.0',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  isProduction: (process.env.NODE_ENV ?? 'development') === 'production',

  /**
   * The optional Gemini cross-check for the rule compiler.
   *
   * `apiKey` is deliberately not defaulted: the deterministic compiler is the
   * primary path and the service must work without any API key.
   */
  gemini: {
    apiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
    models: (process.env.GEMINI_MODELS ?? 'gemini-3.6-flash,gemini-3.5-flash')
      .split(',')
      .map((model) => model.trim())
      .filter(Boolean),
    timeoutMs: readInt('GEMINI_TIMEOUT_MS', 6000),
  },

  /**
   * When true the Gemini cross-check runs in the background and logs any
   * disagreement with the deterministic compiler. It never blocks a response.
   */
  crossCheckEnabled: readBool('CROSS_CHECK_ENABLED', false),
} as const;

export type Env = typeof env;
