import React, { useMemo } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { CaseDataRow } from '../data.js';

export interface VetoFunnelData {
  totalSubmitted: number;
  passedHardRules: number;
  cleared: number;
  escalated: number;
  observed: number;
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
      observed: 0,
      vetoed: 0,
    };
  }

  let cleared = 0;
  let escalated = 0;
  let observed = 0;
  let vetoed = 0;

  for (const c of cases) {
    const status = (c.status || '').toUpperCase();
    const outcome = (c.outcome || status).toUpperCase();
    if (
      status === 'CLEARED' ||
      status === 'SETTLED' ||
      status === 'EXECUTED' ||
      status === 'TOKEN_ISSUED' ||
      outcome === 'CLEARED'
    ) {
      cleared++;
    } else if (status === 'VETOED' || status === 'FAILED' || outcome === 'VETOED') {
      vetoed++;
    } else if (status === 'OBSERVED' || outcome === 'OBSERVED') {
      observed++;
    } else {
      escalated++;
    }
  }

  const passedHardRules = Math.max(0, totalSubmitted - vetoed);

  return {
    totalSubmitted,
    passedHardRules,
    cleared,
    escalated,
    observed,
    vetoed,
  };
}

export const VetoFunnelWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;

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

  const heldCount = metrics.escalated + metrics.observed;

  const progressionStages = [
    {
      label: '1. Total Submitted',
      sublabel: 'All evaluated agent invoice proposals',
      count: metrics.totalSubmitted,
      percentage: metrics.totalSubmitted > 0 ? 100 : 0,
      color: '#3b82f6',
      trackBg: 'rgba(59, 130, 246, 0.12)',
    },
    {
      label: '2. Passed Hard Rules',
      sublabel: 'Survived deterministic hard-rule gate',
      count: metrics.passedHardRules,
      percentage: Number(pct(metrics.passedHardRules, metrics.totalSubmitted)),
      color: '#6366f1',
      trackBg: 'rgba(99, 102, 241, 0.12)',
    },
    {
      label: '3. Cleared (Auto / Dispatched)',
      sublabel: 'Eligible for grant minting or settled',
      count: metrics.cleared,
      percentage: Number(pct(metrics.cleared, metrics.totalSubmitted)),
      color: '#10b981',
      trackBg: 'rgba(16, 185, 129, 0.12)',
    },
    {
      label: '4. Escalated / Observed',
      sublabel: 'Soft-rule review queue or L0 observe-only',
      count: heldCount,
      percentage: Number(pct(heldCount, metrics.totalSubmitted)),
      color: '#f59e0b',
      trackBg: 'rgba(245, 158, 11, 0.12)',
    },
  ];

  const vetoStage = {
    label: 'Blocked at Hard Gate (Vetoed)',
    sublabel: 'Rejected before clearance or grant minting',
    count: metrics.vetoed,
    percentage: Number(pct(metrics.vetoed, metrics.totalSubmitted)),
    color: '#ef4444',
    trackBg: 'rgba(239, 68, 68, 0.12)',
  };

  return (
    <div
      className="meridian-veto-funnel"
      data-testid="veto-funnel-widget"
      style={{
        padding: '12px 16px',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflowY: 'auto',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        minHeight: '280px',
        backgroundColor: 'var(--color-bg-card, #0f172a)',
        color: 'var(--color-text, #f8fafc)',
      }}
    >
      {/* Widget Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          paddingBottom: 8,
          borderBottom: '1px solid var(--color-border, #1e293b)',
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
            Policy Veto Funnel
          </h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--color-text-dim, #94a3b8)', margin: '2px 0 0 0' }}>
            Pipeline progression from submission to clearance, escalation, or veto
          </p>
        </div>
        <span
          className="tabular-nums"
          style={{
            fontSize: '0.75rem',
            fontFamily: 'monospace',
            fontWeight: 700,
            padding: '3px 10px',
            borderRadius: 6,
            backgroundColor: 'rgba(59, 130, 246, 0.12)',
            color: '#60a5fa',
            border: '1px solid rgba(59, 130, 246, 0.25)',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {metrics.totalSubmitted} Total Cases
        </span>
      </div>

      {/* Horizontal Progress Bars */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, justifyContent: 'center' }}>
        {progressionStages.map((stage) => (
          <div
            key={stage.label}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.02))',
              border: '1px solid var(--color-border, #1e293b)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '0.78rem',
                marginBottom: 4,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                <span style={{ fontWeight: 600, color: 'var(--color-text, #f8fafc)' }}>
                  {stage.label}
                </span>
                <span style={{ fontSize: '0.67rem', color: 'var(--color-text-dim, #94a3b8)' }}>
                  {stage.sublabel}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="tabular-nums" style={{ fontWeight: 700, fontFamily: 'monospace' }}>
                  {stage.count}
                </span>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontFamily: 'monospace',
                    padding: '1px 6px',
                    borderRadius: 4,
                    backgroundColor: stage.trackBg,
                    color: stage.color,
                    fontWeight: 600,
                  }}
                >
                  {stage.percentage.toFixed(1)}%
                </span>
              </div>
            </div>

            {/* Horizontal Track & Progress Bar */}
            <div
              style={{
                width: '100%',
                height: 7,
                borderRadius: 9999,
                backgroundColor: 'rgba(255, 255, 255, 0.06)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${Math.min(100, Math.max(0, stage.percentage))}%`,
                  backgroundColor: stage.color,
                  borderRadius: 9999,
                  transition: 'width 0.4s ease',
                }}
              />
            </div>
          </div>
        ))}

        {/* Hard-Gate Exits (Separated from downstream flow) */}
        <div
          style={{
            marginTop: 2,
            padding: '6px 12px',
            borderRadius: 6,
            backgroundColor: 'rgba(239, 68, 68, 0.06)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderLeft: '3px solid #ef4444',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.78rem',
              marginBottom: 4,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
              <span style={{ fontWeight: 600, color: '#fca5a5' }}>
                {vetoStage.label}
              </span>
              <span style={{ fontSize: '0.67rem', color: 'var(--color-text-dim, #94a3b8)' }}>
                {vetoStage.sublabel}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="tabular-nums" style={{ fontWeight: 700, fontFamily: 'monospace' }}>
                {vetoStage.count}
              </span>
              <span
                style={{
                  fontSize: '0.72rem',
                  fontFamily: 'monospace',
                  padding: '1px 6px',
                  borderRadius: 4,
                  backgroundColor: vetoStage.trackBg,
                  color: vetoStage.color,
                  fontWeight: 600,
                }}
              >
                {vetoStage.percentage.toFixed(1)}%
              </span>
            </div>
          </div>
          <div
            style={{
              width: '100%',
              height: 7,
              borderRadius: 9999,
              backgroundColor: 'rgba(255, 255, 255, 0.06)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${Math.min(100, Math.max(0, vetoStage.percentage))}%`,
                backgroundColor: vetoStage.color,
                borderRadius: 9999,
                transition: 'width 0.4s ease',
              }}
            />
          </div>
        </div>
      </div>

      {/* Bottom Summary Outcome Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 10,
          marginTop: 12,
          paddingTop: 10,
          borderTop: '1px solid var(--color-border, #1e293b)',
        }}
      >
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 6,
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#10b981', textTransform: 'uppercase' }}>
            Cleared
          </div>
          <div className="tabular-nums" style={{ fontSize: '1.2rem', fontWeight: 800, color: '#10b981', margin: '2px 0' }}>
            {metrics.cleared}
          </div>
          <div style={{ fontSize: '0.68rem', color: '#6ee7b7', fontFamily: 'monospace' }}>
            {pct(metrics.cleared, metrics.totalSubmitted)}% of total
          </div>
        </div>

        <div
          style={{
            padding: '8px 10px',
            borderRadius: 6,
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#f59e0b', textTransform: 'uppercase' }}>
            Escalated
          </div>
          <div className="tabular-nums" style={{ fontSize: '1.2rem', fontWeight: 800, color: '#f59e0b', margin: '2px 0' }}>
            {heldCount}
          </div>
          <div style={{ fontSize: '0.68rem', color: '#fde68a', fontFamily: 'monospace' }}>
            {pct(heldCount, metrics.totalSubmitted)}% of total
          </div>
        </div>

        <div
          style={{
            padding: '8px 10px',
            borderRadius: 6,
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#ef4444', textTransform: 'uppercase' }}>
            Vetoed
          </div>
          <div className="tabular-nums" style={{ fontSize: '1.2rem', fontWeight: 800, color: '#ef4444', margin: '2px 0' }}>
            {metrics.vetoed}
          </div>
          <div style={{ fontSize: '0.68rem', color: '#fca5a5', fontFamily: 'monospace' }}>
            {pct(metrics.vetoed, metrics.totalSubmitted)}% of total
          </div>
        </div>
      </div>
    </div>
  );
};
