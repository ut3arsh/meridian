import React, { useMemo } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { RuleResultDataRow } from '../data.js';
import { POLICY_RULE_IDS, getRuleMeta, type PolicyRuleMetaContext } from '../../lib/rule-labels.js';

export interface HeatmapMatrix {
  days: string[];
  rules: readonly string[];
  matrix: Record<string, Record<string, number>>;
  maxCount: number;
}

/** Normalize incoming alias rule IDs to canonical POLICY_RULE_IDS */
export function normalizeRuleId(ruleId: string): string {
  const norm = ruleId.trim();
  switch (norm) {
    case 'MAX_AMOUNT':
    case 'INVOICE_CAP':
    case 'POLICY_INVOICE_CAP':
      return 'AMOUNT_WITHIN_CAP';
    case 'CONFIDENCE_FLOOR':
      return 'CONFIDENCE_THRESHOLD';
    case 'COUNTERPARTY_LIMIT':
      return 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT';
    case 'NO_ACTIVE_DISPUTES':
    case 'ACTIVE_DISPUTE':
      return 'NO_ACTIVE_DISPUTE';
    case 'ALLOWED_CURRENCY':
      return 'CURRENCY_ALLOWED';
    default:
      return norm;
  }
}

export function buildRuleHeatmapMatrix(ruleResults: RuleResultDataRow[]): HeatmapMatrix {
  // Failures only
  const failures = ruleResults.filter((r) => !r.passed);

  // Collect unique days, sorted ascending
  const daySet = new Set<string>();

  for (const f of failures) {
    if (f.day) daySet.add(f.day);
  }

  // Ensure last 7 days are always populated if fewer exist
  if (daySet.size < 7) {
    const today = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      daySet.add(d.toISOString().slice(0, 10));
    }
  }

  const sortedDays = Array.from(daySet).sort();
  // Show the most recent 10 days so horizontal date columns never clip on desktop viewports
  const days = sortedDays.length > 10 ? sortedDays.slice(-10) : sortedDays;
  // Derive rows strictly from the canonical policy rules list
  const rules = POLICY_RULE_IDS;

  const matrix: Record<string, Record<string, number>> = {};
  for (const r of rules) {
    matrix[r] = {};
    for (const d of days) {
      matrix[r][d] = 0;
    }
  }

  let maxCount = 0;
  for (const f of failures) {
    const normId = normalizeRuleId(f.ruleId);
    if (matrix[normId] && matrix[normId][f.day] !== undefined) {
      matrix[normId][f.day] += 1;
      if (matrix[normId][f.day] > maxCount) {
        maxCount = matrix[normId][f.day];
      }
    }
  }

  return { days, rules, matrix, maxCount };
}

export function getCellColor(count: number): { bg: string; text: string; border: string } {
  if (count === 0) {
    return {
      bg: 'rgba(255, 255, 255, 0.02)',
      text: '#64748b',
      border: '1px solid rgba(255, 255, 255, 0.05)',
    };
  }
  if (count <= 2) {
    return {
      bg: 'rgba(245, 158, 11, 0.16)',
      text: '#fbbf24',
      border: '1px solid rgba(245, 158, 11, 0.35)',
    };
  }
  if (count <= 5) {
    return {
      bg: 'rgba(249, 115, 22, 0.24)',
      text: '#fb923c',
      border: '1px solid rgba(249, 115, 22, 0.45)',
    };
  }
  return {
    bg: 'rgba(244, 63, 94, 0.32)',
    text: '#fda4af',
    border: '1px solid rgba(244, 63, 94, 0.55)',
  };
}

export const RuleHeatmapWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;

  const policyConfig = (context as { policyConfig?: PolicyRuleMetaContext } | undefined)?.policyConfig;

  const ruleResults: RuleResultDataRow[] = useMemo(() => {
    if (context && Array.isArray((context as { rule_results?: RuleResultDataRow[] }).rule_results)) {
      return (context as { rule_results: RuleResultDataRow[] }).rule_results;
    }
    try {
      const studioData = (api as unknown as { getData?: () => { sources?: Array<{ id: string; data: RuleResultDataRow[] }> } }).getData?.();
      const rulesSrc = studioData?.sources?.find((s) => s.id === 'rule_results');
      if (rulesSrc && Array.isArray(rulesSrc.data)) {
        return rulesSrc.data;
      }
    } catch {
      // ignore
    }
    return [];
  }, [context, api]);

  const { days, rules, matrix } = useMemo(
    () => buildRuleHeatmapMatrix(ruleResults),
    [ruleResults]
  );

  return (
    <div
      className="meridian-rule-heatmap"
      data-testid="rule-heatmap-widget"
      style={{
        padding: '10px 14px',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        minHeight: '280px',
        backgroundColor: 'var(--color-bg-card, #0f172a)',
        color: 'var(--color-text, #f8fafc)',
      }}
    >
      {/* Header & Legend */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderBottom: '1px solid var(--color-border, #1e293b)',
          paddingBottom: 8,
          marginBottom: 8,
        }}
      >
        <div>
          <h3
            style={{
              fontSize: '0.85rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              margin: 0,
              color: 'var(--color-text, #f8fafc)',
            }}
          >
            Rule Failure Heatmap
          </h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--color-text-dim, #94a3b8)', margin: '2px 0 0 0' }}>
            Temporal distribution of policy rule violations across days
          </p>
        </div>

        {/* Heatmap Legend */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.7rem', color: 'var(--color-text-dim, #94a3b8)' }}>
          <span>0</span>
          <span style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.1)' }} />
          <span style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: 'rgba(245, 158, 11, 0.2)', border: '1px solid rgba(245, 158, 11, 0.4)' }} />
          <span style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: 'rgba(249, 115, 22, 0.3)', border: '1px solid rgba(249, 115, 22, 0.5)' }} />
          <span style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: 'rgba(244, 63, 94, 0.4)', border: '1px solid rgba(244, 63, 94, 0.6)' }} />
          <span>6+</span>
        </div>
      </div>

      {/* Heatmap Table with Horizontal Scroll */}
      <div style={{ flex: 1, overflowX: 'auto', overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
          <thead>
            <tr>
              <th
                style={{
                  padding: '4px 8px',
                  textAlign: 'left',
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  fontSize: '0.66rem',
                  letterSpacing: '0.05em',
                  color: 'var(--color-text-dim, #94a3b8)',
                  position: 'sticky',
                  left: 0,
                  backgroundColor: 'var(--color-bg-card, #0f172a)',
                  zIndex: 2,
                  borderBottom: '1px solid var(--color-border, #1e293b)',
                  minWidth: 162,
                }}
              >
                Policy Rule
              </th>
              {days.map((day) => (
                <th
                  key={day}
                  style={{
                    padding: '4px 3px',
                    textAlign: 'center',
                    fontFamily: 'monospace',
                    fontSize: '0.65rem',
                    color: 'var(--color-text-dim, #94a3b8)',
                    borderBottom: '1px solid var(--color-border, #1e293b)',
                    whiteSpace: 'nowrap',
                    minWidth: 32,
                  }}
                  title={day}
                >
                  {day.slice(5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules.map((ruleId) => {
              const meta = getRuleMeta(ruleId, policyConfig);
              return (
                <tr
                  key={ruleId}
                  style={{
                    borderBottom: '1px solid rgba(255, 255, 255, 0.04)',
                  }}
                >
                  {/* Sticky left rule cell: Plain English label with ID secondary */}
                  <td
                    style={{
                      padding: '3px 8px',
                      position: 'sticky',
                      left: 0,
                      backgroundColor: 'var(--color-bg-card, #0f172a)',
                      zIndex: 1,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-text, #f8fafc)', fontSize: '0.72rem' }}>
                        {meta.label}
                      </span>
                      <span style={{ fontSize: '0.6rem', fontFamily: 'monospace', color: 'var(--color-text-dim, #94a3b8)' }}>
                        {ruleId}
                      </span>
                    </div>
                  </td>

                  {/* Heatmap day count cells */}
                  {days.map((day) => {
                    const count = matrix[ruleId]?.[day] ?? 0;
                    const style = getCellColor(count);
                    return (
                      <td key={day} style={{ padding: '2px 2px', textAlign: 'center' }}>
                        <div
                          style={{
                            margin: '0 auto',
                            width: 24,
                            height: 21,
                            borderRadius: 4,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontFamily: 'monospace',
                            fontSize: '0.7rem',
                            fontWeight: count > 0 ? 700 : 400,
                            backgroundColor: style.bg,
                            color: style.text,
                            border: style.border,
                            transition: 'all 0.2s',
                          }}
                          title={`${meta.label} (${ruleId}) on ${day}: ${count} failure${count === 1 ? '' : 's'}`}
                        >
                          {count > 0 ? count : '·'}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
