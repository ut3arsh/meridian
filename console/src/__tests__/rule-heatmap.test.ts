import { describe, it, expect } from 'vitest';
import {
  buildRuleHeatmapMatrix,
  normalizeRuleId,
  getCellColor,
} from '../studio/widgets/RuleHeatmapWidget.js';
import { POLICY_RULE_IDS } from '../lib/rule-labels.js';
import type { RuleResultDataRow } from '../studio/data.js';

describe('RuleHeatmapWidget', () => {
  it('asserts every heatmap row id exists in the canonical policy rule list', () => {
    const matrix = buildRuleHeatmapMatrix([]);
    expect(matrix.rules.length).toBe(POLICY_RULE_IDS.length);

    for (const ruleId of matrix.rules) {
      expect(POLICY_RULE_IDS).toContain(ruleId);
    }
  });

  it('normalizes legacy or alias rule IDs to canonical POLICY_RULE_IDS', () => {
    expect(normalizeRuleId('POLICY_INVOICE_CAP')).toBe('AMOUNT_WITHIN_CAP');
    expect(normalizeRuleId('INVOICE_CAP')).toBe('AMOUNT_WITHIN_CAP');
    expect(normalizeRuleId('COUNTERPARTY_LIMIT')).toBe('AMOUNT_WITHIN_COUNTERPARTY_LIMIT');
    expect(normalizeRuleId('NO_ACTIVE_DISPUTES')).toBe('NO_ACTIVE_DISPUTE');
    expect(normalizeRuleId('ACTIVE_DISPUTE')).toBe('NO_ACTIVE_DISPUTE');
    expect(normalizeRuleId('ALLOWED_CURRENCY')).toBe('CURRENCY_ALLOWED');
    expect(normalizeRuleId('VELOCITY_LIMIT')).toBe('VELOCITY_LIMIT');
  });

  it('populates failure counts correctly in heatmap matrix', () => {
    const today = new Date().toISOString().slice(0, 10);
    const mockResults: RuleResultDataRow[] = [
      {
        id: '1',
        caseId: 'case-1',
        ruleId: 'AMOUNT_WITHIN_CAP',
        passed: false,
        reason: 'Exceeded cap',
        createdAt: today,
        day: today,
      },
      {
        id: '2',
        caseId: 'case-2',
        ruleId: 'POLICY_INVOICE_CAP', // alias
        passed: false,
        reason: 'Exceeded cap',
        createdAt: today,
        day: today,
      },
      {
        id: '3',
        caseId: 'case-3',
        ruleId: 'VELOCITY_LIMIT',
        passed: true, // passed rule should NOT count
        reason: 'Within velocity',
        createdAt: today,
        day: today,
      },
    ];

    const matrix = buildRuleHeatmapMatrix(mockResults);
    expect(matrix.matrix['AMOUNT_WITHIN_CAP'][today]).toBe(2);
    expect(matrix.matrix['VELOCITY_LIMIT'][today]).toBe(0);
  });

  it('assigns correct color tokens based on violation count', () => {
    const zero = getCellColor(0);
    expect(zero.text).toBe('#64748b');

    const low = getCellColor(2);
    expect(low.text).toBe('#fbbf24');

    const mid = getCellColor(4);
    expect(mid.text).toBe('#fb923c');

    const high = getCellColor(7);
    expect(high.text).toBe('#fda4af');
  });
});
