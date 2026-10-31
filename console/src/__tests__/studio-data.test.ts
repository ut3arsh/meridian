import { describe, expect, it } from 'vitest';
import {
  computeAgingBucket,
  isSyntheticEmailOrCase,
} from '../studio/data.js';

describe('Studio Data Transforms & Helpers', () => {
  describe('computeAgingBucket', () => {
    it('categorizes 0 to 7 days into 0-7 days', () => {
      expect(computeAgingBucket(0)).toBe('0-7 days');
      expect(computeAgingBucket(3)).toBe('0-7 days');
      expect(computeAgingBucket(7)).toBe('0-7 days');
    });

    it('categorizes 8 to 30 days into 8-30 days', () => {
      expect(computeAgingBucket(8)).toBe('8-30 days');
      expect(computeAgingBucket(15)).toBe('8-30 days');
      expect(computeAgingBucket(30)).toBe('8-30 days');
    });

    it('categorizes 31+ days into 31+ days', () => {
      expect(computeAgingBucket(31)).toBe('31+ days');
      expect(computeAgingBucket(90)).toBe('31+ days');
    });
  });

  describe('isSyntheticEmailOrCase', () => {
    it('detects synthetic indicators in email addresses', () => {
      expect(isSyntheticEmailOrCase('user@example.com')).toBe(true);
      expect(isSyntheticEmailOrCase('test-invoice@meridian.bank')).toBe(true);
      expect(isSyntheticEmailOrCase('alice@corporate.acme.com')).toBe(false);
    });

    it('detects synthetic indicators in agent ID and intent summaries', () => {
      expect(isSyntheticEmailOrCase('alice@acme.com', 'mka_scenario_runner')).toBe(true);
      expect(isSyntheticEmailOrCase('alice@acme.com', 'agent-main', '[demo] synthetic payout')).toBe(true);
      expect(isSyntheticEmailOrCase('alice@acme.com', 'agent-main', 'Standard commercial invoice')).toBe(false);
    });
  });

  describe('Decimal strings to numeric conversion', () => {
    it('safely parses string Decimals to numbers', () => {
      const parseAmount = (raw: unknown): number => {
        if (typeof raw === 'number') return raw;
        if (typeof raw === 'string') {
          const parsed = parseFloat(raw);
          return isNaN(parsed) ? 0 : parsed;
        }
        return 0;
      };

      expect(parseAmount('1234.56')).toBe(1234.56);
      expect(parseAmount('0.00')).toBe(0);
      expect(parseAmount('invalid')).toBe(0);
      expect(parseAmount(500)).toBe(500);
      expect(parseAmount(null)).toBe(0);
    });

    it('handles confidence conversion from decimal string or null', () => {
      const parseConfidence = (raw: unknown): number | null => {
        if (raw === null || raw === undefined) return null;
        if (typeof raw === 'number') return raw;
        if (typeof raw === 'string') {
          const parsed = parseFloat(raw);
          return isNaN(parsed) ? null : parsed;
        }
        return null;
      };

      expect(parseConfidence('0.985')).toBe(0.985);
      expect(parseConfidence(0.95)).toBe(0.95);
      expect(parseConfidence(null)).toBe(null);
      expect(parseConfidence(undefined)).toBe(null);
    });
  });
});
