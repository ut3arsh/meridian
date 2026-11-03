import React, { useState, useEffect, Suspense, lazy } from 'react';
import { api, getStoredApiKey, clearStoredApiKey } from './lib/api-client.js';
import { LoginScreen } from './components/LoginScreen.js';
import { Shell, ViewType } from './components/Shell.js';
import { CaseQueueView } from './views/CaseQueueView.js';
import { LedgerAuditView } from './views/LedgerAuditView.js';
import { CounterpartiesAndAgentsView } from './views/CounterpartiesAndAgentsView.js';
import { AgentLabView } from './views/AgentLabView.js';
import { PolicyView } from './views/PolicyView.js';

const TrustReportView = lazy(() =>
  import('./views/TrustReportView.js').then((m) => ({ default: m.TrustReportView }))
);

export const App: React.FC = () => {
  const [role, setRole] = useState<'admin' | 'viewer' | null>(null);
  const [activeView, setActiveView] = useState<ViewType>('agents');
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    const checkExistingSession = async () => {
      const storedKey = getStoredApiKey();
      if (!storedKey) {
        setInitializing(false);
        return;
      }

      try {
        const res = await api.getMe();
        setRole(res.role);
      } catch {
        clearStoredApiKey();
        setRole(null);
      } finally {
        setInitializing(false);
      }
    };

    checkExistingSession();
  }, []);

  if (initializing) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          backgroundColor: 'var(--color-bg)',
          color: 'var(--color-text-muted)',
          fontSize: '0.9rem',
        }}
      >
        Initializing Meridian Trust Console...
      </div>
    );
  }

  if (!role) {
    return <LoginScreen onLoginSuccess={(userRole) => setRole(userRole)} />;
  }

  return (
    <Shell
      role={role}
      activeView={activeView}
      onSelectView={setActiveView}
      onLogout={() => setRole(null)}
    >
      {activeView === 'cases' && <CaseQueueView role={role} />}
      {activeView === 'ledger' && <LedgerAuditView />}
      {activeView === 'counterparties' && <CounterpartiesAndAgentsView role={role} />}
      {activeView === 'agents' && <AgentLabView role={role} />}
      {activeView === 'policy' && <PolicyView />}
      {activeView === 'trust' && (
        <Suspense
          fallback={
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '60px 20px',
                color: 'var(--color-text-muted)',
                fontSize: '0.9rem',
              }}
            >
              Loading Trust Report Studio...
            </div>
          }
        >
          <TrustReportView userRole={role} />
        </Suspense>
      )}
    </Shell>
  );
};

export default App;
