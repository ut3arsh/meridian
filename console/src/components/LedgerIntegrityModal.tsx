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
  error?: string | null;
  onRefresh: () => void;
  loading: boolean;
}

export const LedgerIntegrityModal: React.FC<LedgerIntegrityModalProps> = ({
  isOpen,
  onClose,
  result,
  error,
  onRefresh,
  loading,
}) => {
  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true" data-testid="ledger-integrity-modal">
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Ledger Integrity Audit</h2>
          <button
            className="btn btn-secondary"
            onClick={onClose}
            style={{ padding: '4px 8px', display: 'flex', alignItems: 'center' }}
            title="Close modal"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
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
            {loading ? (
              <StatusPill status="PENDING" label="Verifying…" />
            ) : error ? (
              <StatusPill status="ESCALATED" label="CANNOT VERIFY" />
            ) : result ? (
              <StatusPill
                status={result.valid ? 'CLEARED' : 'VETOED'}
                label={result.valid ? 'VERIFIED' : 'BROKEN'}
              />
            ) : (
              <span>No verification data</span>
            )}
          </div>

          {error && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.3)',
                borderRadius: 6,
                color: '#f59e0b',
                fontSize: '0.84rem',
                lineHeight: 1.45,
              }}
            >
              <strong>Database unreachable.</strong> Could not contact the ledger verification service. Ledger chain continuity check could not be performed.
              <div style={{ marginTop: 6, fontSize: '0.76rem', color: 'var(--color-text-dim)' }}>
                Detail: {error}
              </div>
            </div>
          )}

          {result && !error && (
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
                  data-testid="broken-sequence-detail"
                  style={{
                    marginTop: 10,
                    padding: 12,
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    borderRadius: 6,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--color-danger)', fontSize: '0.85rem' }}>
                    Tamper Detected: First broken sequence #{result.firstBrokenSequence ?? 'UNKNOWN'}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--color-text-main)', marginTop: 4 }}>
                    Reason: <strong>{result.reason || 'CRYPTOGRAPHIC_HASH_MISMATCH'}</strong>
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
