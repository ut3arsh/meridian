import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().optional(),
  ACTION_TOKEN_SECRET: z.string().min(32, 'ACTION_TOKEN_SECRET must be at least 32 characters long'),
  ADMIN_API_KEY: z.string().min(32, 'ADMIN_API_KEY must be at least 32 characters long'),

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
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    if (data.ADMIN_API_KEY.length < 32 || data.ADMIN_API_KEY.toLowerCase().includes('change-me')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ADMIN_API_KEY'],
        message: 'In production, ADMIN_API_KEY must be at least 32 characters and cannot contain "change-me"',
      });
    }
    if (data.ACTION_TOKEN_SECRET.length < 32 || data.ACTION_TOKEN_SECRET.toLowerCase().includes('change-me')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ACTION_TOKEN_SECRET'],
        message: 'In production, ACTION_TOKEN_SECRET must be at least 32 characters and cannot contain "change-me"',
      });
    }
    if (!data.PAYPAL_BASE_URL || data.PAYPAL_BASE_URL.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PAYPAL_BASE_URL'],
        message: 'In production, PAYPAL_BASE_URL must be set explicitly',
      });
    }
  }
});

export function parseEnv(rawEnv: Record<string, string | undefined>): z.infer<typeof envSchema> {
  const parsed = envSchema.safeParse(rawEnv);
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

