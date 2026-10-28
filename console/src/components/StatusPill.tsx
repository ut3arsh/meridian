import React from 'react';

export interface StatusPillProps {
  status: string;
  label?: string;
  synthetic?: boolean;
}

export const StatusPill: React.FC<StatusPillProps> = ({ status, label, synthetic }) => {
  const normalized = status.toUpperCase();
  let statusClass = 'status-pending';

  if (['CLEARED', 'EXECUTED', 'SETTLED', 'VALID', 'ACTIVE', 'PASS'].includes(normalized)) {
    statusClass = 'status-cleared';
  } else if (['VETOED', 'BROKEN', 'FAIL', 'SUSPENDED'].includes(normalized)) {
    statusClass = 'status-vetoed';
  } else if (['ESCALATED', 'NEEDS_REVIEW'].includes(normalized)) {
    statusClass = 'status-escalated';
  } else if (['OBSERVED', 'PENDING'].includes(normalized)) {
    statusClass = 'status-observed';
  }

  const displayText = label ?? normalized;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      <span className={`status-pill ${statusClass}`}>{displayText}</span>
      {synthetic && <span className="synthetic-badge">synthetic</span>}
    </span>
  );
};
