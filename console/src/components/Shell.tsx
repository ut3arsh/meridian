import React, { useState, useEffect, useCallback } from 'react';
import { api, clearStoredApiKey } from '../lib/api-client.js';
import { StatusPill } from './StatusPill.js';
import { LedgerIntegrityModal, VerifyResultData } from './LedgerIntegrityModal.js';

export type ViewType =
  | 'cases'
  | 'ledger'
  | 'counterparties'
  | 'agents'
  | 'policy'
  | 'trust';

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
  const [isModalOpen, setIsModalOpen] = useState(false);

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
      const res = await api.verifyLedger();
      setVerifyResult(res);
    } catch (err) {
      console.error('Ledger verification poll failed:', err);
      setVerifyResult({
        valid: false,
        entriesChecked: 0,
        headSequence: null,
        headHash: null,
        firstBrokenSequence: null,
        reason: 'VERIFY_REQUEST_FAILED',
      });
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
      case 'cases':
        return 'Case Queue';
      case 'ledger':
        return 'Ledger Audit & Tamper Lab';
      case 'counterparties':
        return 'Counterparties & Agents';
      case 'agents':
        return 'Agent Lab';
      case 'policy':
        return 'Policy Rules & Thresholds';
      case 'trust':
        return 'Trust Report & Analytics';
      default:
        return 'Console';
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="sidebar-logo">Meridian</div>
          <div className="sidebar-tagline">Trust Console</div>
        </div>

        <nav className="sidebar-nav">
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
            <span>Ledger Audit</span>
          </button>
          <button
            className={`nav-item ${activeView === 'counterparties' ? 'active' : ''}`}
            onClick={() => onSelectView('counterparties')}
          >
            <span>Counterparties & Agents</span>
          </button>
          <button
            className={`nav-item ${activeView === 'agents' ? 'active' : ''}`}
            onClick={() => onSelectView('agents')}
          >
            <span>Agent Lab</span>
          </button>
          <button
            className={`nav-item ${activeView === 'policy' ? 'active' : ''}`}
            onClick={() => onSelectView('policy')}
          >
            <span>Policy</span>
          </button>
          <button
            className={`nav-item ${activeView === 'trust' ? 'active' : ''}`}
            onClick={() => onSelectView('trust')}
          >
            <span>Trust Report</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div>Meridian v1.0.0</div>
          <div style={{ marginTop: 4 }}>Autonomous AR Engine</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="main-content">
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
              {verifyResult ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'var(--color-bg-input)',
                    padding: '4px 10px',
                    borderRadius: 9999,
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <StatusPill
                    status={verifyResult.valid ? 'VALID' : 'BROKEN'}
                    label={verifyResult.valid ? 'LEDGER VALID' : 'LEDGER BROKEN'}
                  />
                  {verifyResult.headSequence !== null && (
                    <span
                      className="tabular-nums"
                      style={{ fontSize: '0.75rem', fontWeight: 600 }}
                    >
                      #{verifyResult.headSequence}
                    </span>
                  )}
                  {verifyResult.headHash && (
                    <span
                      className="font-mono"
                      style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}
                    >
                      {verifyResult.headHash.slice(0, 8)}...
                    </span>
                  )}
                </span>
              ) : (
                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                  Verifying chain...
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

        {/* View body */}
        <div className="view-container">{children}</div>
      </div>

      {/* Ledger Integrity Modal */}
      <LedgerIntegrityModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        result={verifyResult}
        onRefresh={pollLedgerIntegrity}
        loading={verifyLoading}
      />
    </div>
  );
};
