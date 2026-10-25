import { describe, it, expect } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

describe('Environment Variable Validation (env.ts)', () => {
  const baseValidEnv = {
    NODE_ENV: 'development',
    PORT: '3000',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/meridian?schema=public',
    ACTION_TOKEN_SECRET: 'production-secret-must-be-very-long-and-secure-12345',
    ADMIN_API_KEY: 'admin-key-must-be-very-long-and-secure-random-token-12345',
  };

  it('passes in development mode even if ADMIN_API_KEY contains change-me', () => {
    const devEnv = {
      ...baseValidEnv,
      NODE_ENV: 'development',
      ADMIN_API_KEY: 'change-me-min-32-chars-long-random-string',
      ACTION_TOKEN_SECRET: 'meridian-secret-key-at-least-32-characters-long-dev-token',
    };
    const parsed = parseEnv(devEnv);
    expect(parsed.ADMIN_API_KEY).toBe('change-me-min-32-chars-long-random-string');
  });

  it('passes in production mode with strong keys >= 32 chars and without change-me', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'a-very-strong-production-admin-key-that-is-at-least-32-chars',
      ACTION_TOKEN_SECRET: 'a-very-strong-production-token-secret-at-least-32-characters',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
    };
    const parsed = parseEnv(prodEnv);
    expect(parsed.NODE_ENV).toBe('production');
  });

  it('fails in production if ADMIN_API_KEY contains change-me', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'change-me-min-32-chars-long-random-string',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/cannot contain "change-me"/i);
  });

  it('fails in production if ADMIN_API_KEY is shorter than 32 characters', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'short-key',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/at least 32 characters/i);
  });

  it('fails in production if ACTION_TOKEN_SECRET contains change-me', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ACTION_TOKEN_SECRET: 'this-token-has-change-me-inside-it-and-is-32-chars-long',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/cannot contain "change-me"/i);
  });

  it('fails in production if ACTION_TOKEN_SECRET is shorter than 32 characters', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ACTION_TOKEN_SECRET: 'short-secret',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/at least 32 characters/i);
  });

  it('fails in production if PAYPAL_BASE_URL is not provided', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'a-very-strong-production-admin-key-that-is-at-least-32-chars',
      ACTION_TOKEN_SECRET: 'a-very-strong-production-token-secret-at-least-32-characters',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/PAYPAL_BASE_URL must be set explicitly/i);
  });

  it('correctly sets Task 3 execution rail defaults and parses boolean dispatch flag', () => {
    const parsedDefault = parseEnv(baseValidEnv);
    expect(parsedDefault.PAYPAL_DISPATCH_ENABLED).toBe(false);
    expect(parsedDefault.PAYPAL_REQUEST_TIMEOUT_MS).toBe(15000);
    expect(parsedDefault.ACTION_TOKEN_TTL_SECONDS).toBe(300);
    expect(parsedDefault.WEBHOOK_WORKER_INTERVAL_MS).toBe(15000);
    expect(parsedDefault.RECONCILE_GRACE_SECONDS).toBe(120);

    const parsedEnabled = parseEnv({
      ...baseValidEnv,
      PAYPAL_DISPATCH_ENABLED: 'true',
    });
    expect(parsedEnabled.PAYPAL_DISPATCH_ENABLED).toBe(true);
  });
});
