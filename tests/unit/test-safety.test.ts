import { describe, it, expect } from 'vitest';
import { env } from '../../src/config/env.js';

describe('Test Safety Invariants', () => {
  it('forces PAYPAL_DISPATCH_ENABLED to false regardless of .env file', () => {
    expect(env.PAYPAL_DISPATCH_ENABLED).toBe(false);
  });

  it('proves real external HTTP requests fail loudly with Net connect disabled', async () => {
    let capturedErr: unknown;
    try {
      await fetch('https://api.sandbox.paypal.com/v1/oauth2/token', { method: 'POST' });
    } catch (err) {
      capturedErr = err;
    }
    expect(capturedErr).toBeDefined();
    const cause = (capturedErr as { cause?: Error })?.cause;
    expect(
      (capturedErr as Error)?.message.includes('fetch failed') ||
      cause?.message?.includes('Net connect disabled')
    ).toBe(true);
    expect(cause?.message).toMatch(/net\.?connect disabled/i);
  });
});
