import React, { useMemo, useState } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { ReceivableDataRow } from '../data.js';

export function getAgingBucketBadge(bucket: '0-7 days' | '8-30 days' | '31+ days') {
  switch (bucket) {
    case '0-7 days':
      return {
        label: '0-7d Current',
        bg: 'rgba(16, 185, 129, 0.12)',
        text: '#34d399',
        border: '1px solid rgba(16, 185, 129, 0.3)',
      };
    case '8-30 days':
      return {
        label: '8-30d Aging',
        bg: 'rgba(245, 158, 11, 0.12)',
        text: '#fbbf24',
        border: '1px solid rgba(245, 158, 11, 0.3)',
      };
    case '31+ days':
    default:
      return {
        label: '31d+ Critical',
        bg: 'rgba(244, 63, 94, 0.12)',
        text: '#fb7185',
        border: '1px solid rgba(244, 63, 94, 0.3)',
      };
  }
}

export const WhoOwesWhatWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;
  const [searchTerm, setSearchTerm] = useState('');

  // Retrieve receivables dataset from context or studio sources
  const receivables: ReceivableDataRow[] = useMemo(() => {
    if (context && Array.isArray((context as { receivables?: ReceivableDataRow[] }).receivables)) {
      return (context as { receivables: ReceivableDataRow[] }).receivables;
    }
    try {
      const studioData = (api as unknown as { getData?: () => { sources?: Array<{ id: string; data: ReceivableDataRow[] }> } }).getData?.();
      const recSrc = studioData?.sources?.find((s) => s.id === 'receivables');
      if (recSrc && Array.isArray(recSrc.data)) {
        return recSrc.data;
      }
    } catch {
      // ignore
    }
    return [];
  }, [context, api]);

  const filtered = useMemo(() => {
    if (!searchTerm.trim()) return receivables;
    const term = searchTerm.toLowerCase().trim();
    return receivables.filter(
      (r) =>
        r.counterpartyName.toLowerCase().includes(term) ||
        r.counterpartyEmail.toLowerCase().includes(term)
    );
  }, [receivables, searchTerm]);

  const totalOwed = useMemo(
    () => receivables.reduce((sum, r) => sum + r.amount, 0),
    [receivables]
  );

  return (
    <div
      className="meridian-who-owes-what"
      data-testid="who-owes-what-widget"
      style={{
        padding: '16px 20px',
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
      {/* Widget Header & Filter Input */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--color-border, #1e293b)',
          paddingBottom: 12,
          marginBottom: 12,
          gap: 12,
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
            Who Owes What (Receivables Aging)
          </h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--color-text-dim, #94a3b8)', margin: '2px 0 0 0' }}>
            Per-counterparty exposure, invoice aging, and dispute flags
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {/* Styled Filter Input */}
          <input
            type="text"
            data-testid="receivables-filter-input"
            placeholder="Filter counterparty..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              fontSize: '0.75rem',
              padding: '6px 12px',
              borderRadius: 6,
              backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.04))',
              border: '1px solid var(--color-border, #334155)',
              color: 'var(--color-text, #f8fafc)',
              outline: 'none',
              width: '180px',
              transition: 'border-color 0.2s',
            }}
          />

          {/* Total in Large Tabular Numerals */}
          <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            <span style={{ fontSize: '0.68rem', textTransform: 'uppercase', color: 'var(--color-text-dim, #94a3b8)', letterSpacing: '0.05em' }}>
              Total Outstanding
            </span>
            <span
              data-testid="total-receivables-amount"
              style={{
                fontFamily: 'monospace',
                fontVariantNumeric: 'tabular-nums',
                fontSize: '1.35rem',
                fontWeight: 800,
                color: '#10b981',
                lineHeight: 1.1,
              }}
            >
              ${totalOwed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      </div>

      {/* Content Area */}
      {filtered.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '0.8rem',
            color: 'var(--color-text-dim, #94a3b8)',
            fontStyle: 'italic',
          }}
        >
          No receivables match the filter.
        </div>
      ) : (
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left' }}>
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--color-border, #1e293b)',
                  color: 'var(--color-text-dim, #94a3b8)',
                  textTransform: 'uppercase',
                  fontSize: '0.68rem',
                  letterSpacing: '0.05em',
                }}
              >
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Counterparty</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Owed Amount</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>Invoices</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>Oldest Age</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>Aging Bucket</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'center' }}>Classification</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, idx) => {
                const badge = getAgingBucketBadge(r.agingBucket);
                const isEven = idx % 2 === 0;
                return (
                  <tr
                    key={r.counterpartyEmail}
                    style={{
                      borderBottom: '1px solid rgba(255, 255, 255, 0.04)',
                      backgroundColor: isEven ? 'transparent' : 'rgba(255, 255, 255, 0.015)',
                    }}
                  >
                    <td style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--color-text, #f8fafc)' }}>
                        {r.counterpartyName}
                      </div>
                      <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--color-text-dim, #94a3b8)' }}>
                        {r.counterpartyEmail}
                      </div>
                    </td>
                    <td
                      style={{
                        padding: '8px 10px',
                        textAlign: 'right',
                        fontFamily: 'monospace',
                        fontVariantNumeric: 'tabular-nums',
                        fontWeight: 700,
                        color: 'var(--color-text, #f8fafc)',
                      }}
                    >
                      ${r.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', fontFamily: 'monospace' }}>
                      {r.caseCount}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', fontFamily: 'monospace', color: 'var(--color-text-dim, #94a3b8)' }}>
                      {r.oldestAgeDays}d
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '3px 8px',
                          borderRadius: 4,
                          fontSize: '0.7rem',
                          fontFamily: 'monospace',
                          fontWeight: 600,
                          backgroundColor: badge.bg,
                          color: badge.text,
                          border: badge.border,
                        }}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        {r.synthetic ? (
                          <span
                            data-testid="synthetic-badge"
                            style={{
                              display: 'inline-block',
                              padding: '2px 7px',
                              borderRadius: 4,
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              fontFamily: 'monospace',
                              backgroundColor: 'rgba(168, 85, 247, 0.15)',
                              color: '#c084fc',
                              border: '1px solid rgba(168, 85, 247, 0.35)',
                            }}
                            title="Synthetic test or demo seed invoice"
                          >
                            SYNTHETIC
                          </span>
                        ) : (
                          <span
                            data-testid="real-badge"
                            style={{
                              display: 'inline-block',
                              padding: '2px 7px',
                              borderRadius: 4,
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              fontFamily: 'monospace',
                              backgroundColor: 'rgba(16, 185, 129, 0.15)',
                              color: '#34d399',
                              border: '1px solid rgba(16, 185, 129, 0.35)',
                            }}
                            title="Real PayPal sandbox executed invoice"
                          >
                            REAL
                          </span>
                        )}
                        {r.hasActiveDispute && (
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 7px',
                              borderRadius: 4,
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              fontFamily: 'monospace',
                              backgroundColor: 'rgba(239, 68, 68, 0.15)',
                              color: '#f87171',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                            }}
                            title="Counterparty has an active dispute"
                          >
                            DISPUTE
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
