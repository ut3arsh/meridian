import React from 'react';
import { StatusPill } from './StatusPill.js';

export interface VerifyResultData {
  valid: boolean;
  entriesChecked: number;
  headSequence: number | null;
  headHash: string | null;
  firstBrokenSequence: number | null;
  reason: string | null;
}

export interface LedgerIntegrityModalProps {
  isOpen: boolean;
  onClose: () => void;
  result: VerifyResultData | null;
  onRefresh: () => void;
  loading: boolean;
}

export const LedgerIntegrityModal: React.FC<LedgerIntegrityModalProps> = ({
  isOpen,
  onClose,
  result,
  onRefresh,
  loading,
}) => {
  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Ledger Integrity Audit</h2>
          <button
            className="btn btn-secondary"
            onClick={onClose}
            style={{ padding: '4px 8px' }}
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 16px',
              backgroundColor: 'var(--color-bg)',
              borderRadius: 6,
              border: '1px solid var(--color-border)',
            }}
          >
            <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Chain Status:</span>
            {result ? (
              <StatusPill
                status={result.valid ? 'VALID' : 'BROKEN'}
                label={result.valid ? 'Chain Valid' : 'Chain Tampered / Broken'}
              />
            ) : (
              <span>Loading...</span>
            )}
          </div>

          {result && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                  Entries Checked:
                </span>
                <span className="tabular-nums" style={{ fontWeight: 600 }}>
                  {result.entriesChecked}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                  Head Sequence:
                </span>
                <span className="tabular-nums" style={{ fontWeight: 600 }}>
                  #{result.headSequence ?? 0}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                  Head Hash:
                </span>
                <span
                  className="font-mono"
                  style={{
                    fontSize: '0.75rem',
                    background: 'var(--color-bg)',
                    padding: '6px 8px',
                    borderRadius: 4,
                    border: '1px solid var(--color-border)',
                    wordBreak: 'break-all',
                  }}
                >
                  {result.headHash ?? 'N/A'}
                </span>
              </div>

              {!result.valid && (
                <div
                  style={{
                    marginTop: 10,
                    padding: 12,
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    borderRadius: 6,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--color-danger)', fontSize: '0.85rem' }}>
                    Tamper Detected at Sequence #{result.firstBrokenSequence}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--color-text-main)', marginTop: 4 }}>
                    Reason: <strong>{result.reason}</strong>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            className="btn btn-secondary"
            onClick={onRefresh}
            disabled={loading}
          >
            {loading ? 'Verifying...' : 'Re-verify Chain'}
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
