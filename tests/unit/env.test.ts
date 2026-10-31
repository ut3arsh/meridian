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
      SCENARIO_AGENT_SECRET: 'a-very-strong-production-scenario-secret-at-least-32-chars',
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
      ACTION_TOKEN_SECRET: 'a-very-strong-production-token-secret-at-least-32-characters',
      SCENARIO_AGENT_SECRET: 'a-very-strong-production-scenario-secret-at-least-32-chars',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/placeholder patterns|change-me/i);
  });

  it('fails in production if ADMIN_API_KEY is shorter than 32 characters', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'short-key',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/at least 32 characters/i);
  });

  it('fails in production if ACTION_TOKEN_SECRET contains placeholder patterns', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ACTION_TOKEN_SECRET: 'this-token-has-change-me-inside-it-and-is-32-chars-long',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/placeholder patterns/i);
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

  it('correctly sets Task 4 LLM and agent defaults to Groq', () => {
    const parsedDefault = parseEnv(baseValidEnv);
    expect(parsedDefault.LLM_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(parsedDefault.LLM_MODEL).toBe('openai/gpt-oss-120b');
    expect(parsedDefault.LLM_FALLBACK_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(parsedDefault.LLM_MIN_INTERVAL_MS).toBe(2500);
    expect(parsedDefault.LLM_TIMEOUT_MS).toBe(30000);
    expect(parsedDefault.AGENT_LIVE_MODE_ENABLED).toBe(false);
    expect(parsedDefault.LLM_MAX_LIVE_RUNS_PER_HOUR).toBe(20);
    expect(parsedDefault.AGENT_API_BASE_URL).toBe('http://127.0.0.1:3000');
  });

  it('fails in production if AGENT_LIVE_MODE_ENABLED is true but LLM_API_KEY is empty', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'a-very-strong-production-admin-key-that-is-at-least-32-chars',
      ACTION_TOKEN_SECRET: 'a-very-strong-production-token-secret-at-least-32-characters',
      SCENARIO_AGENT_SECRET: 'a-very-strong-production-scenario-secret-at-least-32-chars',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
      AGENT_LIVE_MODE_ENABLED: 'true',
      LLM_API_KEY: '',
    };
    expect(() => parseEnv(prodEnv)).toThrow(/LLM_API_KEY cannot be empty when AGENT_LIVE_MODE_ENABLED is true/i);
  });

  it('passes in production if AGENT_LIVE_MODE_ENABLED is true and LLM_API_KEY is provided', () => {
    const prodEnv = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'a-very-strong-production-admin-key-that-is-at-least-32-chars',
      ACTION_TOKEN_SECRET: 'a-very-strong-production-token-secret-at-least-32-characters',
      SCENARIO_AGENT_SECRET: 'a-very-strong-production-scenario-secret-at-least-32-chars',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
      AGENT_LIVE_MODE_ENABLED: 'true',
      LLM_API_KEY: 'test-real-or-synthetic-key-for-prod-validation',
    };
    const parsed = parseEnv(prodEnv);
    expect(parsed.AGENT_LIVE_MODE_ENABLED).toBe(true);
    expect(parsed.LLM_API_KEY).toBe('test-real-or-synthetic-key-for-prod-validation');
  });

  it('Production Secret Guard: refuses ADMIN_API_KEY, VIEWER_API_KEY, ACTION_TOKEN_SECRET, SCENARIO_AGENT_SECRET for placeholder patterns or .env.example equality', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const exampleContent = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
    const exampleMap: Record<string, string> = {};
    for (const line of exampleContent.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        exampleMap[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
      }
    }

    const validProdBase = {
      ...baseValidEnv,
      NODE_ENV: 'production',
      ADMIN_API_KEY: 'valid-prod-admin-key-without-forbidden-words-98765',
      VIEWER_API_KEY: 'valid-prod-viewer-key-without-forbidden-words-98765',
      ACTION_TOKEN_SECRET: 'valid-prod-token-secret-without-forbidden-words-98765',
      SCENARIO_AGENT_SECRET: 'valid-prod-scenario-secret-without-forbidden-words-98765',
      PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
    };

    // Valid prod config passes
    expect(() => parseEnv(validProdBase)).not.toThrow();

    // 1. Equal to .env.example
    const secretKeys = ['ADMIN_API_KEY', 'VIEWER_API_KEY', 'ACTION_TOKEN_SECRET', 'SCENARIO_AGENT_SECRET'] as const;
    for (const key of secretKeys) {
      if (exampleMap[key]) {
        expect(() =>
          parseEnv({
            ...validProdBase,
            [key]: exampleMap[key],
          })
        ).toThrow(new RegExp(`In production, ${key} must be at least 32 characters`, 'i'));
      }
    }

    // 2. Contains forbidden keywords: change-me, secret-key, min-32, long-string, example
    const badTokens = ['change-me', 'secret-key', 'min-32', 'long-string', 'example'];
    for (const key of secretKeys) {
      for (const token of badTokens) {
        expect(() =>
          parseEnv({
            ...validProdBase,
            [key]: `valid-length-padded-value-with-${token}-inside-it-12345`,
          })
        ).toThrow(new RegExp(`In production, ${key} must be at least 32 characters`, 'i'));
      }
    }

    // 3. Shorter than 32 chars
    for (const key of secretKeys) {
      expect(() =>
        parseEnv({
          ...validProdBase,
          [key]: 'too-short',
        })
      ).toThrow(new RegExp(`at least 32 characters`, 'i'));
    }
  });
});
