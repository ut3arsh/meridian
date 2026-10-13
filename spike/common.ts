import dotenv from 'dotenv';
import path from 'path';
import { Agent, setGlobalDispatcher } from 'undici';

// Set resilient connection dispatcher with 60s connect timeout
setGlobalDispatcher(
  new Agent({
    connect: { timeout: 60000 },
    headersTimeout: 60000,
    bodyTimeout: 60000,
  })
);

// Load .env
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID || '';
export const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET || '';
export const PAYPAL_BASE_URL = process.env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
export const PAYPAL_WEBHOOK_ID = process.env.PAYPAL_WEBHOOK_ID || '';
export const SANDBOX_BUYER_EMAIL = process.env.SANDBOX_BUYER_EMAIL || 'sb-buyer-spike@business.example.com';
export const PORT = process.env.PORT || 3000;

export function validateCredentials(): void {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    console.error('ERROR: Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET in .env');
    process.exit(1);
  }
}

export function redactSecrets(obj: any): any {
  if (typeof obj === 'string') {
    let sanitized = obj;
    if (PAYPAL_CLIENT_SECRET && PAYPAL_CLIENT_SECRET.length > 5) {
      sanitized = sanitized.replaceAll(PAYPAL_CLIENT_SECRET, '[REDACTED_CLIENT_SECRET]');
    }
    return sanitized;
  }
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(redactSecrets);
  }
  const copy: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key.toLowerCase().includes('secret') || key === 'access_token' || key === 'refresh_token') {
      copy[key] = '[REDACTED]';
    } else if (typeof value === 'object') {
      copy[key] = redactSecrets(value);
    } else if (typeof value === 'string' && PAYPAL_CLIENT_SECRET && value.includes(PAYPAL_CLIENT_SECRET)) {
      copy[key] = value.replaceAll(PAYPAL_CLIENT_SECRET, '[REDACTED_CLIENT_SECRET]');
    } else {
      copy[key] = value;
    }
  }
  return copy;
}

export interface TokenResponse {
  scope: string;
  access_token: string;
  token_type: string;
  app_id: string;
  expires_in: number;
  nonce: string;
}

export async function fetchOAuthToken(): Promise<{ raw: any; token: string }> {
  validateCredentials();
  const authHeader = 'Basic ' + Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64');
  const response = await paypalFetch(`${PAYPAL_BASE_URL}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      'Authorization': authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const rawJson = await response.json();
  if (!response.ok) {
    throw new Error(`OAuth token fetch failed (${response.status}): ${JSON.stringify(rawJson)}`);
  }
  return { raw: rawJson, token: (rawJson as TokenResponse).access_token };
}

export async function paypalFetch(url: string, init?: RequestInit, maxRetries = 3): Promise<Response> {
  let attempt = 0;
  while (true) {
    try {
      attempt++;
      return await fetch(url, init);
    } catch (err: any) {
      if (attempt < maxRetries && (err.name === 'ConnectTimeoutError' || err.message?.includes('fetch failed'))) {
        console.warn(`[WARN] Network error on attempt ${attempt}/${maxRetries}. Retrying in 2s...`);
        await new Promise((r) => setTimeout(r, 2000));
      } else {
        throw err;
      }
    }
  }
}

