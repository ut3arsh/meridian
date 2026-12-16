import React, { useState, useEffect, useCallback } from 'react';
import { api, clearStoredApiKey } from '../lib/api-client.js';
import { StatusPill } from './StatusPill.js';
import { LedgerIntegrityModal, VerifyResultData } from './LedgerIntegrityModal.js';
import { SandboxModal } from './SandboxModal.js';
import { MeridianMark } from './MeridianMark.js';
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
    (window as unknown as { __pollLedgerIntegrity?: () => void }).__pollLedgerIntegrity = pollLedgerIntegrity;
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
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <MeridianMark size={28} />
            <MeridianWordmark size="md" showSubtitle={true} showIcon={false} />
          </div>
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
            padding: '8px 16px',
            minHeight: 36,
            flexShrink: 0,
            lineHeight: 1.4,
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

        {/* Dismissible Start Here Guide Strip */}
        {!startHereDismissed && (
          <div
            className="start-here-panel card"
            style={{
              margin: '12px 24px 0 24px',
              padding: '8px 16px',
              backgroundColor: 'var(--color-bg-card)',
              border: '1px solid rgba(59, 130, 246, 0.3)',
              borderRadius: 6,
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.05)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              flexWrap: 'wrap',
            }}
          >
            {/* Title / Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 4,
                  backgroundColor: 'rgba(59, 130, 246, 0.15)',
                  color: '#60a5fa',
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                First Minute
              </span>
              <h2 style={{ fontSize: '0.84rem', fontWeight: 700, margin: 0, color: 'var(--color-text)' }}>
                Start Here: Evaluating Meridian
              </h2>
            </div>

            {/* 3 Step Action Buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSelectView('agents')}
                style={{
                  fontSize: '0.74rem',
                  padding: '4px 10px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  borderRadius: 4,
                }}
                title="Replay the $4,800 BEC fraud attempt in Agent Lab and see the deterministic cap veto"
              >
                <span style={{ fontWeight: 700, color: '#3b82f6' }}>1.</span>
                <span>Run the fraud scenario</span>
                <span style={{ opacity: 0.6 }}>→</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSelectView('ledger')}
                style={{
                  fontSize: '0.74rem',
                  padding: '4px 10px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  borderRadius: 4,
                }}
                title="Simulate a ledger tamper in Tamper Lab and watch cryptographic SHA-256 verification fail"
              >
                <span style={{ fontWeight: 700, color: '#3b82f6' }}>2.</span>
                <span>See why ledger can't be rewritten</span>
                <span style={{ opacity: 0.6 }}>→</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSelectView('trust')}
                style={{
                  fontSize: '0.74rem',
                  padding: '4px 10px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  borderRadius: 4,
                }}
                title="Inspect real-time telemetry, receivables aging, and ask the Trust Auditor AI assistant"
              >
                <span style={{ fontWeight: 700, color: '#3b82f6' }}>3.</span>
                <span>Open the Trust Report</span>
                <span style={{ opacity: 0.6 }}>→</span>
              </button>
            </div>

            {/* Dismiss Button */}
            <button
              type="button"
              onClick={handleDismissStartHere}
              title="Dismiss guide"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--color-text-dim)',
                cursor: 'pointer',
                fontSize: '0.75rem',
                padding: '4px 8px',
                borderRadius: 4,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
              <span>Dismiss</span>
            </button>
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
