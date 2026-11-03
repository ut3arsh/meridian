import React from 'react';
import { getStatusMeta } from '../lib/rule-labels.js';

export interface StatusPillProps {
  status?: string | null;
  label?: string;
  synthetic?: boolean;
  isReal?: boolean;
}

export const StatusPill: React.FC<StatusPillProps> = ({
  status,
  label,
  synthetic,
  isReal,
}) => {
  const meta = getStatusMeta(status);
  const displayText = label ?? meta.label;

  let statusClass = 'status-observed';
  if (meta.colorToken === 'green') {
    statusClass = 'status-cleared';
  } else if (meta.colorToken === 'red') {
    statusClass = 'status-vetoed';
  } else if (meta.colorToken === 'amber') {
    statusClass = 'status-escalated';
  } else if (meta.colorToken === 'indigo') {
    statusClass = 'status-indigo';
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span
        className={`status-pill ${statusClass}`}
        title={`${meta.label}: ${meta.shortExplanation}`}
      >
        {displayText}
      </span>

      {isReal && (
        <span
          className="real-badge"
          title="Dispatched live to real PayPal developer sandbox"
          style={{
            fontSize: '0.66rem',
            fontWeight: 700,
            padding: '1px 6px',
            borderRadius: 3,
            backgroundColor: 'rgba(16, 185, 129, 0.15)',
            color: '#10b981',
            border: '1px solid rgba(16, 185, 129, 0.3)',
            letterSpacing: '0.04em',
          }}
        >
          REAL
        </span>
      )}

      {synthetic && (
        <span
          className="synthetic-badge"
          title="Synthetic test scenario or mock transaction"
          style={{
            fontSize: '0.66rem',
            fontWeight: 600,
            padding: '1px 6px',
            borderRadius: 3,
            backgroundColor: 'rgba(99, 102, 241, 0.12)',
            color: '#818cf8',
            border: '1px solid rgba(99, 102, 241, 0.25)',
            letterSpacing: '0.04em',
          }}
        >
          SYNTHETIC
        </span>
      )}
    </span>
  );
};
