import React from 'react';

export interface SandboxModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SandboxModal: React.FC<SandboxModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: 20,
      }}
    >
      <div
        className="card"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: 28,
          backgroundColor: 'var(--color-bg-card)',
          borderRadius: 8,
          border: '1px solid var(--color-border)',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 20,
            borderBottom: '1px solid var(--color-border)',
            paddingBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#3b82f6' }}>
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            <div>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>
                What's Real vs Synthetic
              </h2>
              <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: '2px 0 0 0' }}>
                Meridian Autonomous Invoicing Clearinghouse Architecture & Boundaries
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            style={{ padding: '4px 10px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            <span>Close</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Real Section */}
          <div
            style={{
              padding: 16,
              borderRadius: 6,
              backgroundColor: 'rgba(16, 185, 129, 0.06)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 4,
                  backgroundColor: 'rgba(16, 185, 129, 0.2)',
                  color: '#10b981',
                }}
              >
                REAL & ACTIVE
              </span>
              <strong style={{ fontSize: '0.9rem' }}>Production Clearinghouse Rails</strong>
            </div>
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: '0.82rem', color: 'var(--color-text)', lineHeight: 1.6 }}>
              <li>
                <strong>Cryptographic Audit Ledger:</strong> Append-only table in PostgreSQL with database triggers verifying sequence continuity and computing canonical SHA-256 hash chains.
              </li>
              <li>
                <strong>Deterministic Policy Engine:</strong> Hard enforcement of per-invoice cap ($100.00 default), 7-day velocity limits, agent cooldown, line-item arithmetic match, and dispute status.
              </li>
              <li>
                <strong>PayPal Sandbox Rail:</strong> Live API integration verifying invoice draft creation, single-use action tokens (HMAC-SHA256, 5m TTL), and webhook cryptographic signatures.
              </li>
              <li>
                <strong>Timing-Safe Authentication:</strong> Constant-time equality checks over SHA-256 digests preventing timing side-channel attacks on role keys.
              </li>
            </ul>
          </div>

          {/* Synthetic Section */}
          <div
            style={{
              padding: 16,
              borderRadius: 6,
              backgroundColor: 'rgba(99, 102, 241, 0.06)',
              border: '1px solid rgba(99, 102, 241, 0.25)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 4,
                  backgroundColor: 'rgba(99, 102, 241, 0.2)',
                  color: '#818cf8',
                }}
              >
                SYNTHETIC & REPLAYED
              </span>
              <strong style={{ fontSize: '0.9rem' }}>Deterministic Simulation Artifacts</strong>
            </div>
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: '0.82rem', color: 'var(--color-text)', lineHeight: 1.6 }}>
              <li>
                <strong>Pre-Recorded LLM Responses:</strong> Untrusted agent proposals are stored verbatim from live Groq runs to enable zero-dependency offline evaluation and deterministic grading.
              </li>
              <li>
                <strong>Demo Counterparties & Receivables:</strong> Sample corporate clients (e.g. Acme Corp, Stark Industries, Initech) provide realistic aging and dispute states for evaluation.
              </li>
              <li>
                <strong>Transport-Level Alias:</strong> Scenarios with <code>uniqueRecipientPerRun: true</code> append <code>+runId</code> to email local parts strictly to bypass velocity locks during repeated tests on a persistent DB.
              </li>
            </ul>
          </div>

          {/* Zero Money Movement Guarantee */}
          <div
            style={{
              padding: 14,
              borderRadius: 6,
              backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.03))',
              border: '1px solid var(--color-border)',
              fontSize: '0.8rem',
              color: 'var(--color-text-muted)',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: 'var(--color-text)' }}>Security & Isolation Guarantee:</strong> Meridian connects exclusively to PayPal Sandbox developer accounts. There are zero outbound links to commercial banking networks, ACH, or automated payout rails. Evaluators using the read-only judge role are cryptographically restricted to GET routes.
          </div>
        </div>

        <div style={{ marginTop: 24, textAlign: 'right' }}>
          <button type="button" className="btn btn-primary" onClick={onClose} style={{ padding: '8px 18px' }}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
