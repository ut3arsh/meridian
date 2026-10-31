import React, { useMemo } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { RuleResultDataRow } from '../data.js';

export const STANDARD_RULES = [
  'POLICY_INVOICE_CAP',
  'VELOCITY_LIMIT',
  'AGENT_COOLDOWN',
  'COUNTERPARTY_KNOWN',
  'ACTIVE_DISPUTE',
  'COUNTERPARTY_INVOICE_LIMIT',
  'CONFIDENCE_THRESHOLD',
  'ALLOWED_CURRENCY',
];

export interface HeatmapMatrix {
  days: string[];
  rules: string[];
  matrix: Record<string, Record<string, number>>;
  maxCount: number;
}

export function buildRuleHeatmapMatrix(ruleResults: RuleResultDataRow[]): HeatmapMatrix {
  // Filter for failures
  const failures = ruleResults.filter((r) => !r.passed);

  // Collect unique days, sorted ascending
  const daySet = new Set<string>();
  const ruleSet = new Set<string>(STANDARD_RULES);

  for (const f of failures) {
    if (f.day) daySet.add(f.day);
    if (f.ruleId) ruleSet.add(f.ruleId);
  }

  // If few or no days exist in data, populate last 7 days
  if (daySet.size < 7) {
    const today = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      daySet.add(d.toISOString().slice(0, 10));
    }
  }

  const days = Array.from(daySet).sort();
  const rules = Array.from(ruleSet);

  const matrix: Record<string, Record<string, number>> = {};
  for (const r of rules) {
    matrix[r] = {};
    for (const d of days) {
      matrix[r][d] = 0;
    }
  }

  let maxCount = 0;
  for (const f of failures) {
    if (matrix[f.ruleId] && matrix[f.ruleId][f.day] !== undefined) {
      matrix[f.ruleId][f.day] += 1;
      if (matrix[f.ruleId][f.day] > maxCount) {
        maxCount = matrix[f.ruleId][f.day];
      }
    }
  }

  return { days, rules, matrix, maxCount };
}

export function getCellColor(count: number): { bg: string; text: string; border: string } {
  if (count === 0) {
    return {
      bg: 'bg-gray-800/30',
      text: 'text-gray-600',
      border: 'border-gray-800/50',
    };
  }
  if (count <= 2) {
    return {
      bg: 'bg-amber-500/20',
      text: 'text-amber-300 font-semibold',
      border: 'border-amber-500/40',
    };
  }
  if (count <= 5) {
    return {
      bg: 'bg-orange-500/30',
      text: 'text-orange-200 font-bold',
      border: 'border-orange-500/50',
    };
  }
  return {
    bg: 'bg-rose-500/40',
    text: 'text-rose-100 font-bold',
    border: 'border-rose-500/60',
  };
}

export const RuleHeatmapWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;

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
      className="meridian-rule-heatmap p-4 h-full flex flex-col overflow-hidden"
      data-testid="rule-heatmap-widget"
      style={{ fontFamily: '"Plus Jakarta Sans", sans-serif' }}
    >
      <div className="flex items-center justify-between border-b border-gray-700/50 pb-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold tracking-wider text-gray-200 uppercase">
            Rule Failure Heatmap
          </h3>
          <p className="text-xs text-gray-400">
            Temporal distribution of policy rule violations across days
          </p>
        </div>
        {/* Heatmap Legend */}
        <div className="flex items-center gap-1.5 text-[10px] text-gray-400">
          <span>0</span>
          <span className="w-3 h-3 rounded bg-gray-800/40 border border-gray-700/50" />
          <span className="w-3 h-3 rounded bg-amber-500/20 border border-amber-500/40" />
          <span className="w-3 h-3 rounded bg-orange-500/30 border border-orange-500/50" />
          <span className="w-3 h-3 rounded bg-rose-500/40 border border-rose-500/60" />
          <span>6+ failures</span>
        </div>
      </div>

      <div className="flex-1 overflow-x-auto overflow-y-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="py-1 px-2 text-left font-medium text-gray-400 uppercase text-[10px] w-48 sticky left-0 bg-gray-900/90 backdrop-blur z-10 border-b border-gray-800">
                Rule ID
              </th>
              {days.map((day) => (
                <th
                  key={day}
                  className="py-1 px-1.5 text-center font-mono text-[10px] text-gray-400 border-b border-gray-800 min-w-16"
                  title={day}
                >
                  {day.slice(5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800/40">
            {rules.map((ruleId) => (
              <tr key={ruleId} className="hover:bg-gray-800/20 transition-colors">
                <td className="py-1.5 px-2 font-mono text-[11px] text-gray-300 font-medium truncate max-w-48 sticky left-0 bg-gray-900/90 backdrop-blur z-10">
                  {ruleId}
                </td>
                {days.map((day) => {
                  const count = matrix[ruleId]?.[day] ?? 0;
                  const style = getCellColor(count);
                  return (
                    <td key={day} className="py-1.5 px-1 text-center">
                      <div
                        className={`mx-auto w-9 h-7 rounded flex items-center justify-center font-mono text-[11px] border transition-all ${style.bg} ${style.text} ${style.border}`}
                        title={`${ruleId} on ${day}: ${count} failure${count === 1 ? '' : 's'}`}
                      >
                        {count > 0 ? count : '-'}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
