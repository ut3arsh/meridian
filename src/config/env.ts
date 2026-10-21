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

  // PayPal sandbox credentials (optional for Task 1, used in spike)
  PAYPAL_CLIENT_ID: z.string().optional(),
  PAYPAL_CLIENT_SECRET: z.string().optional(),
  PAYPAL_BASE_URL: z.string().optional(),
  PAYPAL_WEBHOOK_ID: z.string().optional(),
  SANDBOX_BUYER_EMAIL: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  const message = `Invalid environment variables:\n${issues}`;
  console.error(message);
  throw new Error(message);
}

export const env = parsed.data;
export type Env = z.infer<typeof envSchema>;
