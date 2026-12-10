/**
 * A small logger. The service runs for 48 hours against a grader, so logs
 * have to be useful without being noisy.
 */
import { env } from './env.js';

const LEVELS = ['error', 'warn', 'info', 'debug'] as const;
type Level = (typeof LEVELS)[number];

const threshold =
  LEVELS.indexOf(env.logLevel as Level) === -1 ? 2 : LEVELS.indexOf(env.logLevel as Level);

function emit(level: Level, message: string, meta?: unknown): void {
  if (LEVELS.indexOf(level) > threshold) {
    return;
  }
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}`;
  const target = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (meta === undefined) {
    target(line);
  } else {
    target(line, meta);
  }
}

export const log = {
  error: (message: string, meta?: unknown) => emit('error', message, meta),
  warn: (message: string, meta?: unknown) => emit('warn', message, meta),
  info: (message: string, meta?: unknown) => emit('info', message, meta),
  debug: (message: string, meta?: unknown) => emit('debug', message, meta),
};
