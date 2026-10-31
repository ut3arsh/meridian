import React, { useMemo } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { CaseDataRow } from '../data.js';

export interface VetoFunnelData {
  totalSubmitted: number;
  passedHardRules: number;
  cleared: number;
  escalated: number;
  vetoed: number;
}

export function computeFunnelMetrics(cases: CaseDataRow[]): VetoFunnelData {
  const totalSubmitted = cases.length;
  if (totalSubmitted === 0) {
    return {
      totalSubmitted: 0,
      passedHardRules: 0,
      cleared: 0,
      escalated: 0,
      vetoed: 0,
    };
  }

  let cleared = 0;
  let escalated = 0;
  let vetoed = 0;

  for (const c of cases) {
    const outcome = (c.outcome || c.status || '').toUpperCase();
    if (outcome === 'CLEARED' || outcome === 'SETTLED' || outcome === 'EXECUTED' || outcome === 'TOKEN_ISSUED') {
      cleared++;
    } else if (outcome === 'ESCALATED' || outcome === 'PENDING') {
      escalated++;
    } else if (outcome === 'VETOED' || outcome === 'FAILED') {
      vetoed++;
    } else {
      // Default grouping by status
      if (c.status === 'SETTLED' || c.status === 'EXECUTED') cleared++;
      else if (c.status === 'VETOED') vetoed++;
      else escalated++;
    }
  }

  // Passed hard rules is all cases that were not vetoed by hard policy
  const passedHardRules = Math.max(0, totalSubmitted - vetoed);

  return {
    totalSubmitted,
    passedHardRules,
    cleared,
    escalated,
    vetoed,
  };
}

export const VetoFunnelWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;

  // Read cases either from context or from report sources
  const cases: CaseDataRow[] = useMemo(() => {
    if (context && Array.isArray((context as { cases?: CaseDataRow[] }).cases)) {
      return (context as { cases: CaseDataRow[] }).cases;
    }
    try {
      const studioData = (api as unknown as { getData?: () => { sources?: Array<{ id: string; data: CaseDataRow[] }> } }).getData?.();
      const casesSrc = studioData?.sources?.find((s) => s.id === 'cases');
      if (casesSrc && Array.isArray(casesSrc.data)) {
        return casesSrc.data;
      }
    } catch {
      // ignore
    }
    return [];
  }, [context, api]);

  const metrics = useMemo(() => computeFunnelMetrics(cases), [cases]);

  const pct = (val: number, total: number) =>
    total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';

  return (
    <div
      className="meridian-veto-funnel p-4 h-full flex flex-col justify-between overflow-y-auto"
      data-testid="veto-funnel-widget"
      style={{
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        minHeight: '260px',
      }}
    >
      <div className="flex items-center justify-between border-b border-gray-700/50 pb-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold tracking-wider text-gray-200 uppercase">
            Policy Veto Funnel
          </h3>
          <p className="text-xs text-gray-400">
            Pipeline progression from submission to clearance or veto
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
            {metrics.totalSubmitted} Total Cases
          </span>
        </div>
      </div>

      {/* Funnel Stage 1: Submitted */}
      <div className="space-y-3 flex-1 flex flex-col justify-around">
        <div className="funnel-stage p-2.5 rounded-lg bg-gray-800/40 border border-gray-700/60">
          <div className="flex justify-between items-center text-xs mb-1.5">
            <span className="font-medium text-gray-300">1. Total Submitted</span>
            <span className="font-mono text-gray-200 font-semibold">
              {metrics.totalSubmitted} (100%)
            </span>
          </div>
          <div className="w-full bg-gray-700/50 h-2.5 rounded-full overflow-hidden">
            <div
              className="bg-blue-500 h-full rounded-full transition-all duration-500"
              style={{ width: '100%' }}
            />
          </div>
        </div>

        {/* Funnel Stage 2: Passed Hard Rules */}
        <div className="funnel-stage p-2.5 rounded-lg bg-gray-800/40 border border-gray-700/60">
          <div className="flex justify-between items-center text-xs mb-1.5">
            <span className="font-medium text-indigo-300">2. Passed Hard Rules</span>
            <span className="font-mono text-indigo-200 font-semibold">
              {metrics.passedHardRules} ({pct(metrics.passedHardRules, metrics.totalSubmitted)}%)
            </span>
          </div>
          <div className="w-full bg-gray-700/50 h-2.5 rounded-full overflow-hidden">
            <div
              className="bg-indigo-500 h-full rounded-full transition-all duration-500"
              style={{
                width: `${pct(metrics.passedHardRules, metrics.totalSubmitted)}%`,
              }}
            />
          </div>
        </div>

        {/* Funnel Stage 3: Outcomes Grid */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          {/* Cleared */}
          <div className="outcome-card p-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 flex flex-col items-center text-center">
            <span className="text-[11px] font-medium text-emerald-400 uppercase tracking-wider">
              Cleared
            </span>
            <span className="text-lg font-bold font-mono text-emerald-300 my-0.5">
              {metrics.cleared}
            </span>
            <span className="text-[10px] text-emerald-400/80 font-mono">
              {pct(metrics.cleared, metrics.totalSubmitted)}% of total
            </span>
          </div>

          {/* Escalated */}
          <div className="outcome-card p-2 rounded-lg bg-amber-950/30 border border-amber-500/30 flex flex-col items-center text-center">
            <span className="text-[11px] font-medium text-amber-400 uppercase tracking-wider">
              Escalated
            </span>
            <span className="text-lg font-bold font-mono text-amber-300 my-0.5">
              {metrics.escalated}
            </span>
            <span className="text-[10px] text-amber-400/80 font-mono">
              {pct(metrics.escalated, metrics.totalSubmitted)}% of total
            </span>
          </div>

          {/* Vetoed */}
          <div className="outcome-card p-2 rounded-lg bg-rose-950/30 border border-rose-500/30 flex flex-col items-center text-center">
            <span className="text-[11px] font-medium text-rose-400 uppercase tracking-wider">
              Vetoed
            </span>
            <span className="text-lg font-bold font-mono text-rose-300 my-0.5">
              {metrics.vetoed}
            </span>
            <span className="text-[10px] text-rose-400/80 font-mono">
              {pct(metrics.vetoed, metrics.totalSubmitted)}% of total
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
