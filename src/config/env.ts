import dotenv from 'dotenv';
import path from 'path';
import fs from 'node:fs';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function resolveAgentApiKey(rawKey?: string): string {
  if (rawKey && rawKey.trim().length > 0) return rawKey;
  try {
    const demoKeysPath = path.resolve(process.cwd(), 'demo-keys.local.json');
    if (fs.existsSync(demoKeysPath)) {
      const parsed = JSON.parse(fs.readFileSync(demoKeysPath, 'utf8'));
      if (typeof parsed['agent-autonomous'] === 'string') {
        return parsed['agent-autonomous'];
      }
    }
  } catch {
    // ignore
  }
  return '';
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().optional(),
  ACTION_TOKEN_SECRET: z.string().min(32, 'ACTION_TOKEN_SECRET must be at least 32 characters long'),
  ADMIN_API_KEY: z.string().min(32, 'ADMIN_API_KEY must be at least 32 characters long'),
  VIEWER_API_KEY: z.string().min(32, 'VIEWER_API_KEY must be at least 32 characters long').optional(),
  VIEWER_CAN_RUN_REPLAY: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  VIEWER_REPLAY_RUNS_PER_HOUR: z.coerce.number().int().positive().default(10),
  PUBLIC_JUDGE_LOGIN: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  CONSOLE_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(true)
    .transform((val) => val === true || val === 'true'),

  POLICY_PER_INVOICE_CAP: z.string().default('100.00'),
  POLICY_VELOCITY_WINDOW_DAYS: z.coerce.number().int().positive().default(7),
  POLICY_VELOCITY_MAX: z.coerce.number().int().nonnegative().default(1),
  POLICY_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),
  POLICY_CONFIDENCE_THRESHOLD: z.string().default('0.70'),
  POLICY_ALLOWED_CURRENCIES: z.string().default('USD'),
  POLICY_UNKNOWN_COUNTERPARTY_OUTCOME: z.enum(['ESCALATE', 'VETO']).default('ESCALATE'),

  // PayPal sandbox credentials
  PAYPAL_CLIENT_ID: z.string().optional(),
  PAYPAL_CLIENT_SECRET: z.string().optional(),
  PAYPAL_BASE_URL: z.string().optional(),
  PAYPAL_WEBHOOK_ID: z.string().optional(),
  SANDBOX_BUYER_EMAIL: z.string().optional(),

  // Task 3: Execution rail configuration
  PAYPAL_DISPATCH_ENABLED: z
    .string()
    .optional()
    .default('false')
    .transform((val) => val === 'true'),
  PAYPAL_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  ACTION_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  WEBHOOK_WORKER_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  RECONCILE_GRACE_SECONDS: z.coerce.number().int().positive().default(120),

  // Task 4: Billing Agent and LLM configuration
  LLM_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  LLM_API_KEY: z.string().optional().default(process.env.GROQ_API_KEY || ''),
  LLM_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_FALLBACK_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  LLM_FALLBACK_API_KEY: z.string().optional().default(''),
  LLM_FALLBACK_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_MIN_INTERVAL_MS: z.coerce.number().int().positive().default(2500),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  AGENT_LIVE_MODE_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  AGENT_RUNS_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  SCENARIO_AGENT_SECRET: z
    .string()
    .min(32, 'SCENARIO_AGENT_SECRET must be at least 32 characters long')
    .default('dev-scenario-secret-min-32-chars-long-random!'),
  LLM_MAX_LIVE_RUNS_PER_HOUR: z.coerce.number().int().positive().default(20),
  AGENT_API_KEY: z.string().optional().default(''),
  AGENT_API_BASE_URL: z.string().default('http://127.0.0.1:3000'),

  // Task 5B: AI Assistant and AI Proxy configuration
  AI_ASSISTANT_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  VIEWER_CAN_USE_AI: z
    .union([z.boolean(), z.string()])
    .optional()
    .default(false)
    .transform((val) => val === true || val === 'true'),
  AI_MAX_TOKENS: z.coerce.number().int().positive().default(1200),
  AI_PROXY_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  AI_PROXY_DAILY_CAP: z.coerce.number().int().positive().default(300),
}).superRefine((data, ctx) => {
  if (data.PUBLIC_JUDGE_LOGIN) {
    if (!data.VIEWER_API_KEY || data.VIEWER_API_KEY.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PUBLIC_JUDGE_LOGIN'],
        message: 'PUBLIC_JUDGE_LOGIN requires a configured VIEWER_API_KEY',
      });
    }
  }

  if (data.NODE_ENV === 'production') {
    if (data.PUBLIC_JUDGE_LOGIN) {
      if (data.PAYPAL_DISPATCH_ENABLED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_JUDGE_LOGIN'],
          message:
            'In production, PUBLIC_JUDGE_LOGIN cannot be enabled if live payment dispatch is enabled (PAYPAL_DISPATCH_ENABLED must be false)',
        });
      }
      if (data.AGENT_LIVE_MODE_ENABLED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_JUDGE_LOGIN'],
          message:
            'In production, PUBLIC_JUDGE_LOGIN cannot be enabled if live agent LLM mode is enabled (AGENT_LIVE_MODE_ENABLED must be false)',
        });
      }
      if (data.VIEWER_API_KEY && data.ADMIN_API_KEY === data.VIEWER_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PUBLIC_JUDGE_LOGIN'],
          message: 'In production, PUBLIC_JUDGE_LOGIN cannot expose ADMIN_API_KEY as viewer key',
        });
      }
    }
    const envExampleMap = parseEnvExampleValues();
    const forbiddenPattern = /change-me|secret-key|min-32|long-string|example/i;

    const checkSecret = (
      name: 'ADMIN_API_KEY' | 'VIEWER_API_KEY' | 'ACTION_TOKEN_SECRET' | 'SCENARIO_AGENT_SECRET',
      val: string | undefined
    ) => {
      if (!val) return;
      const exampleVal = envExampleMap[name];
      if (val.length < 32 || forbiddenPattern.test(val) || (exampleVal && val === exampleVal)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [name],
          message: `In production, ${name} must be at least 32 characters, cannot contain placeholder patterns (change-me, secret-key, min-32, long-string, example), and cannot equal default value from .env.example`,
        });
      }
    };

    checkSecret('ADMIN_API_KEY', data.ADMIN_API_KEY);
    if (data.VIEWER_API_KEY) {
      checkSecret('VIEWER_API_KEY', data.VIEWER_API_KEY);
    }
    checkSecret('ACTION_TOKEN_SECRET', data.ACTION_TOKEN_SECRET);
    checkSecret('SCENARIO_AGENT_SECRET', data.SCENARIO_AGENT_SECRET);

    if (!data.PAYPAL_BASE_URL || data.PAYPAL_BASE_URL.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PAYPAL_BASE_URL'],
        message: 'In production, PAYPAL_BASE_URL must be set explicitly',
      });
    }
    if (data.AGENT_LIVE_MODE_ENABLED && (!data.LLM_API_KEY || data.LLM_API_KEY.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LLM_API_KEY'],
        message: 'In production, LLM_API_KEY cannot be empty when AGENT_LIVE_MODE_ENABLED is true',
      });
    }
  }
});

export function parseEnvExampleValues(): Record<string, string> {
  try {
    const envExamplePath = path.resolve(process.cwd(), '.env.example');
    if (fs.existsSync(envExamplePath)) {
      const content = fs.readFileSync(envExamplePath, 'utf8');
      const result: Record<string, string> = {};
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed.slice(eqIdx + 1).trim();
          result[key] = val;
        }
      }
      return result;
    }
  } catch {
    // ignore
  }
  return {};
}

export function parseEnv(rawEnv: Record<string, string | undefined>): z.infer<typeof envSchema> {
  const effectiveEnv: Record<string, string | undefined> = {
    ...rawEnv,
    LLM_API_KEY: rawEnv.LLM_API_KEY || rawEnv.GROQ_API_KEY || '',
    LLM_FALLBACK_API_KEY: rawEnv.LLM_FALLBACK_API_KEY || '',
    AGENT_API_KEY: resolveAgentApiKey(rawEnv.AGENT_API_KEY),
  };
  const parsed = envSchema.safeParse(effectiveEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    const message = `Invalid environment variables:\n${issues}`;
    throw new Error(message);
  }
  return parsed.data;
}

export const env = parseEnv(
  process.env.NODE_ENV === 'test'
    ? { ...process.env, PAYPAL_DISPATCH_ENABLED: 'false' }
    : process.env
);
export type Env = z.infer<typeof envSchema>;

