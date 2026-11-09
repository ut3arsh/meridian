import React, { useState, useEffect, useCallback } from 'react';
import { api, clearStoredApiKey } from '../lib/api-client.js';
import { StatusPill } from './StatusPill.js';
import { LedgerIntegrityModal, VerifyResultData } from './LedgerIntegrityModal.js';
import { SandboxModal } from './SandboxModal.js';
import { MeridianWordmark } from './MeridianWordmark.js';

export type ViewType =
  | 'agents'
  | 'cases'
  | 'ledger'
  | 'trust'
  | 'counterparties'
  | 'policy';

export interface ShellProps {
  role: 'admin' | 'viewer';
  activeView: ViewType;
  onSelectView: (view: ViewType) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const Shell: React.FC<ShellProps> = ({
  role,
  activeView,
  onSelectView,
  onLogout,
  children,
}) => {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return (localStorage.getItem('meridian_theme') as 'dark' | 'light') || 'dark';
    } catch {
      return 'dark';
    }
  });

  const [verifyResult, setVerifyResult] = useState<VerifyResultData | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSandboxModalOpen, setIsSandboxModalOpen] = useState(false);

  const [startHereDismissed, setStartHereDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('meridian_start_here_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const handleDismissStartHere = () => {
    setStartHereDismissed(true);
    try {
      sessionStorage.setItem('meridian_start_here_dismissed', 'true');
    } catch {
      // ignore
    }
  };

  // Apply theme to document.body
  useEffect(() => {
    document.body.setAttribute('data-ag-theme-mode', theme);
    try {
      localStorage.setItem('meridian_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const pollLedgerIntegrity = useCallback(async () => {
    try {
      setVerifyLoading(true);
      setVerifyError(null);
      const res = await api.verifyLedger();
      setVerifyResult(res);
      setVerifyError(null);
    } catch (err) {
      console.error('Ledger verification poll failed:', err);
      setVerifyResult(null);
      setVerifyError(err instanceof Error ? err.message : 'Database unreachable');
    } finally {
      setVerifyLoading(false);
    }
  }, []);

  // Poll ledger verify on mount and every 30 seconds
  useEffect(() => {
    pollLedgerIntegrity();
    const interval = setInterval(pollLedgerIntegrity, 30_000);
    return () => clearInterval(interval);
  }, [pollLedgerIntegrity]);

  const handleLogout = () => {
    clearStoredApiKey();
    onLogout();
  };

  const getViewTitle = () => {
    switch (activeView) {
      case 'agents':
        return 'Agent Lab';
      case 'cases':
        return 'Case Queue';
      case 'ledger':
        return 'Ledger Audit & Tamper Lab';
      case 'trust':
        return 'Trust Report & Analytics';
      case 'counterparties':
        return 'Counterparties & Agents';
      case 'policy':
        return 'Policy Rules & Thresholds';
      default:
        return 'Console';
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <MeridianWordmark size="md" showSubtitle={true} />
        </div>

        {/* Navigation order strictly conforming to Section C IA */}
        <nav className="sidebar-nav">
          <button
            className={`nav-item ${activeView === 'agents' ? 'active' : ''}`}
            onClick={() => onSelectView('agents')}
          >
            <span>Agent Lab</span>
          </button>
          <button
            className={`nav-item ${activeView === 'cases' ? 'active' : ''}`}
            onClick={() => onSelectView('cases')}
          >
            <span>Case Queue</span>
          </button>
          <button
            className={`nav-item ${activeView === 'ledger' ? 'active' : ''}`}
            onClick={() => onSelectView('ledger')}
          >
            <span>Ledger & Tamper Lab</span>
          </button>
          <button
            className={`nav-item ${activeView === 'trust' ? 'active' : ''}`}
            onClick={() => onSelectView('trust')}
          >
            <span>Trust Report</span>
          </button>
          <button
            className={`nav-item ${activeView === 'counterparties' ? 'active' : ''}`}
            onClick={() => onSelectView('counterparties')}
          >
            <span>Counterparties & Agents</span>
          </button>
          <button
            className={`nav-item ${activeView === 'policy' ? 'active' : ''}`}
            onClick={() => onSelectView('policy')}
          >
            <span>Policy</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div>Meridian v1.0.0</div>
          <div style={{ marginTop: 4 }}>Autonomous AR Engine</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="main-content">
        {/* Persistent Sandbox Indicator Banner */}
        <div
          className="sandbox-indicator-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: '6px 16px',
            backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.03))',
            borderBottom: '1px solid var(--color-border)',
            fontSize: '0.78rem',
            color: 'var(--color-text-muted)',
            zIndex: 10,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                backgroundColor: '#10b981',
                boxShadow: '0 0 6px rgba(16, 185, 129, 0.6)',
              }}
            />
            <strong style={{ color: 'var(--color-text)' }}>Sandbox demo.</strong> No real money moves.
          </span>
          <button
            type="button"
            onClick={() => setIsSandboxModalOpen(true)}
            style={{
              background: 'none',
              border: 'none',
              color: '#3b82f6',
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
              fontSize: '0.78rem',
              fontWeight: 500,
            }}
          >
            What's real vs synthetic
          </button>
        </div>

        {/* Topbar */}
        <header className="topbar">
          <h1 className="topbar-title">{getViewTitle()}</h1>

          <div className="topbar-actions">
            {/* Ledger Integrity Pill */}
            <button
              className="integrity-pill-btn"
              onClick={() => setIsModalOpen(true)}
              title="Click to view full cryptographic ledger verification"
            >
              {verifyLoading ? (
                <span
                  data-testid="ledger-pill-loading"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'var(--color-bg-input)',
                    padding: '4px 10px',
                    borderRadius: 9999,
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <StatusPill status="PENDING" label="Verifying…" />
                </span>
              ) : verifyError ? (
                <span
                  data-testid="ledger-pill-unreachable"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'rgba(245, 158, 11, 0.1)',
                    padding: '4px 10px',
                    borderRadius: 9999,
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                  }}
                >
                  <StatusPill status="ESCALATED" label="CANNOT VERIFY" />
                  <span style={{ fontSize: '0.74rem', color: '#f59e0b', fontWeight: 600 }}>
                    database unreachable
                  </span>
                </span>
              ) : verifyResult ? (
                <span
                  data-testid={verifyResult.valid ? 'ledger-pill-verified' : 'ledger-pill-broken'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    background: verifyResult.valid ? 'var(--color-bg-input)' : 'rgba(239, 68, 68, 0.1)',
                    padding: '4px 10px',
                    borderRadius: 9999,
                    border: verifyResult.valid ? '1px solid var(--color-border)' : '1px solid rgba(239, 68, 68, 0.4)',
                  }}
                >
                  <StatusPill
                    status={verifyResult.valid ? 'CLEARED' : 'VETOED'}
                    label={verifyResult.valid ? 'VERIFIED' : 'BROKEN'}
                  />
                  {verifyResult.valid && verifyResult.headSequence !== null && (
                    <span
                      className="tabular-nums"
                      style={{ fontSize: '0.75rem', fontWeight: 600, color: '#10b981' }}
                    >
                      #{verifyResult.headSequence}
                    </span>
                  )}
                  {!verifyResult.valid && verifyResult.firstBrokenSequence !== null && (
                    <span
                      className="tabular-nums"
                      style={{ fontSize: '0.75rem', fontWeight: 600, color: '#ef4444' }}
                    >
                      broken at #{verifyResult.firstBrokenSequence}
                    </span>
                  )}
                </span>
              ) : (
                <span
                  data-testid="ledger-pill-loading"
                  style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}
                >
                  Verifying…
                </span>
              )}
            </button>

            {/* Theme Toggle */}
            <button
              className="btn btn-secondary"
              onClick={toggleTheme}
              style={{ padding: '5px 10px', fontSize: '0.78rem' }}
              title="Toggle light / dark mode"
            >
              {theme === 'dark' ? 'Theme: Dark' : 'Theme: Light'}
            </button>

            {/* Role Badge */}
            <span
              className={`role-badge ${role === 'admin' ? 'role-admin' : 'role-viewer'}`}
            >
              Role: {role}
            </span>

            {/* Logout Button */}
            <button
              className="btn btn-secondary"
              onClick={handleLogout}
              style={{ padding: '5px 10px', fontSize: '0.78rem' }}
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Dismissible Start Here Guide Panel */}
        {!startHereDismissed && (
          <div
            className="start-here-panel card"
            style={{
              margin: '18px 24px 0 24px',
              padding: '20px 24px',
              backgroundColor: 'var(--color-bg-card)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              borderRadius: 8,
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.08)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                marginBottom: 12,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span style={{ fontSize: '1.1rem' }}>🚀</span>
                  <h2 style={{ fontSize: '1rem', fontWeight: 700, margin: 0 }}>
                    Start Here: Evaluating Meridian
                  </h2>
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: 9999,
                      backgroundColor: 'rgba(59, 130, 246, 0.15)',
                      color: '#60a5fa',
                      letterSpacing: '0.04em',
                    }}
                  >
                    FIRST MINUTE
                  </span>
                </div>
                <p
                  style={{
                    fontSize: '0.86rem',
                    color: 'var(--color-text)',
                    maxWidth: 900,
                    lineHeight: 1.5,
                    margin: 0,
                  }}
                >
                  Meridian is an autonomous invoicing clearinghouse that enforces deterministic policy boundaries around untrusted AI billing agents. Every transaction is cryptographically audited in an append-only SHA-256 hash chain before touching external payment rails.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDismissStartHere}
                title="Dismiss guide"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--color-text-dim)',
                  cursor: 'pointer',
                  fontSize: '0.82rem',
                  padding: '4px 8px',
                  borderRadius: 4,
                }}
              >
                ✕ Dismiss
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: 16,
                marginTop: 16,
              }}
            >
              {/* Step 1 */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 6,
                  backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.02))',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 700, color: '#3b82f6' }}>1.</span>
                    <strong style={{ fontSize: '0.86rem' }}>Run the fraud scenario</strong>
                  </div>
                  <p
                    style={{
                      fontSize: '0.78rem',
                      color: 'var(--color-text-muted)',
                      margin: '0 0 12px 0',
                      lineHeight: 1.4,
                    }}
                  >
                    Replay the $4,800 BEC fraud attempt in Agent Lab and see the deterministic cap veto in action.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onSelectView('agents')}
                  style={{ fontSize: '0.78rem', padding: '6px 12px', width: 'fit-content' }}
                >
                  Open Agent Lab →
                </button>
              </div>

              {/* Step 2 */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 6,
                  backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.02))',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 700, color: '#3b82f6' }}>2.</span>
                    <strong style={{ fontSize: '0.86rem' }}>See why ledger can't be rewritten</strong>
                  </div>
                  <p
                    style={{
                      fontSize: '0.78rem',
                      color: 'var(--color-text-muted)',
                      margin: '0 0 12px 0',
                      lineHeight: 1.4,
                    }}
                  >
                    Simulate a ledger tamper in Tamper Lab and watch cryptographic SHA-256 verification fail at sequence N.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onSelectView('ledger')}
                  style={{ fontSize: '0.78rem', padding: '6px 12px', width: 'fit-content' }}
                >
                  Open Tamper Lab →
                </button>
              </div>

              {/* Step 3 */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 6,
                  backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.02))',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 700, color: '#3b82f6' }}>3.</span>
                    <strong style={{ fontSize: '0.86rem' }}>Open the Trust Report</strong>
                  </div>
                  <p
                    style={{
                      fontSize: '0.78rem',
                      color: 'var(--color-text-muted)',
                      margin: '0 0 12px 0',
                      lineHeight: 1.4,
                    }}
                  >
                    Inspect real-time telemetry, receivables aging, and ask the Trust Auditor AI assistant.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onSelectView('trust')}
                  style={{ fontSize: '0.78rem', padding: '6px 12px', width: 'fit-content' }}
                >
                  Open Trust Report →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* View body */}
        <div className="view-container">{children}</div>
      </div>

      {/* Ledger Integrity Modal */}
      <LedgerIntegrityModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        result={verifyResult}
        error={verifyError}
        onRefresh={pollLedgerIntegrity}
        loading={verifyLoading}
      />

      {/* Sandbox What's Real vs Synthetic Modal */}
      <SandboxModal
        isOpen={isSandboxModalOpen}
        onClose={() => setIsSandboxModalOpen(false)}
      />
    </div>
  );
};
