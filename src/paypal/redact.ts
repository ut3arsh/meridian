import { env } from '../config/env.js';

/**
 * Recursively redacts secrets, credentials, and access tokens from strings and objects.
 */
export function redactSecrets(obj: unknown, customSecret?: string): unknown {
  const secrets = [customSecret, env.PAYPAL_CLIENT_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.length > 5
  );

  if (typeof obj === 'string') {
    let sanitized = obj;
    for (const secret of secrets) {
      if (sanitized.includes(secret)) {
        sanitized = sanitized.replaceAll(secret, '[REDACTED_CLIENT_SECRET]');
      }
    }
    // Redact Bearer and Basic auth headers
    sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED_ACCESS_TOKEN]');
    sanitized = sanitized.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED_CREDENTIALS]');
    return sanitized;
  }

  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => redactSecrets(item, customSecret));
  }

  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey.includes('secret') ||
      lowerKey.includes('password') ||
      lowerKey === 'access_token' ||
      lowerKey === 'refresh_token' ||
      lowerKey === 'authorization'
    ) {
      copy[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      copy[key] = redactSecrets(value, customSecret);
    } else if (typeof value === 'string') {
      copy[key] = redactSecrets(value, customSecret);
    } else {
      copy[key] = value;
    }
  }

  return copy;
}

