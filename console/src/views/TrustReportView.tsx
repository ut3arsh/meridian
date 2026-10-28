import React, { useState, useEffect } from 'react';
import { api } from '../lib/api-client.js';

interface TrustSummaryData {
  countsByStatus?: Record<string, number>;
  countsByAutonomy?: Record<string, number>;
  amountsByStatus?: Record<string, number>;
  ruleFailureCounts?: Record<string, number>;
  settledCount?: number;
  averageTimeToSettleSeconds?: number | null;
  ledgerHead?: {
    sequenceNum: number;
    headHash: string;
    actionType: string;
  } | null;
}

export const TrustReportView: React.FC = () => {
  const [summary, setSummary] = useState<TrustSummaryData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const fetchSummary = async () => {
      try {
        setLoading(true);
        const data = await api.getTrustSummary();
        setSummary(data as TrustSummaryData);
      } catch (err) {
        console.error('Failed to load trust summary:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchSummary();
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Task 5B Notice */}
      <div
        className="card"
        style={{
          borderLeft: '4px solid var(--color-accent)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="status-pill status-observed">Task 5B Preview</span>
          <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>
            Meridian Trust Report & AG Studio Analytics
          </h2>
        </div>
        <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
          Full visual charts, settlement velocity metrics, counterparty risk distributions, and AG Studio
          graph dashboards will be finalized in Task 5B. Previewing backend summary telemetry below.
        </p>
      </div>

      {/* Summary Metrics Cards */}
      {summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
          <div className="card">
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Settled Invoices</div>
            <div className="tabular-nums" style={{ fontSize: '1.4rem', fontWeight: 700, marginTop: 4 }}>
              {summary.settledCount ?? 0}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
              Avg Time to Settle:{' '}
              {summary.averageTimeToSettleSeconds !== null && summary.averageTimeToSettleSeconds !== undefined
                ? `${Math.round(summary.averageTimeToSettleSeconds)}s`
                : 'N/A'}
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Ledger Head Sequence</div>
            <div className="tabular-nums" style={{ fontSize: '1.4rem', fontWeight: 700, marginTop: 4 }}>
              #{summary.ledgerHead?.sequenceNum ?? 0}
            </div>
            <div
              className="font-mono"
              style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', marginTop: 2 }}
            >
              {summary.ledgerHead?.headHash ? `${summary.ledgerHead.headHash.slice(0, 12)}...` : 'N/A'}
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Status Breakdown</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6, fontSize: '0.78rem' }}>
              {summary.countsByStatus &&
                Object.entries(summary.countsByStatus).map(([st, cnt]) => (
                  <div key={st} style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{st}:</span>
                    <span className="tabular-nums" style={{ fontWeight: 600 }}>{cnt}</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {loading && !summary && (
        <div style={{ color: 'var(--color-text-dim)', fontSize: '0.85rem' }}>
          Loading trust analytics telemetry...
        </div>
      )}
    </div>
  );
};
