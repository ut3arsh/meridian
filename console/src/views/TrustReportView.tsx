import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AgStudio, AgStudioProvider } from 'ag-studio-react';
import type {
  AgAiHarnessSetup,
  AgDataSourcesDefinition,
  AgReportState,
  AgStudioStateUpdatedEvent,
} from 'ag-studio';
import { AgStudioAiModule, createAiHarness } from 'ag-studio';
import { meridianStudioTheme } from '../theme.js';
import { DEFAULT_INITIAL_STATE } from '../studio/initial-state.js';
import { createMeridianWidgets } from '../studio/widgets/index.js';
import {
  loadStudioSources,
  StudioSourcesSnapshot,
} from '../studio/data.js';
import {
  createMeridianLlmAdapter,
  createTrustAuditorAgent,
  AUDITOR_PROMPT_STARTERS,
} from '../studio/auditor-agent.js';
import { api } from '../lib/api-client.js';
import { ErrorAlert } from '../components/ErrorAlert.js';

import type { MeridianRegistry } from '../studio/interfaces.js';

interface TrustReportViewProps {
  userRole?: 'admin' | 'viewer';
}

export const TrustReportView: React.FC<TrustReportViewProps> = ({
  userRole = 'admin',
}) => {
  const studioRef = useRef<AgStudio<MeridianRegistry>>(null);

  const [studioMode, setStudioMode] = useState<'view' | 'edit'>('view');
  const [dataSnapshot, setDataSnapshot] = useState<StudioSourcesSnapshot | null>(null);
  const [dataSources, setDataSources] = useState<AgDataSourcesDefinition<MeridianRegistry>>({ sources: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [progressCount, setProgressCount] = useState(0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState<boolean | null>(null);
  const [aiModelLabel, setAiModelLabel] = useState<string>('Groq LLM');
  const [activePageId, setActivePageId] = useState<string>('overview');
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const storageKey = `meridian_studio_state_${userRole}`;

  const handleSelectPage = useCallback((pageId: string) => {
    setActivePageId(pageId);
    if (studioRef.current?.api) {
      try {
        const cur = studioRef.current.api.getState();
        studioRef.current.api.setState({
          ...cur,
          selectedPageId: pageId,
        });
      } catch (err) {
        console.warn('[TrustReport] Failed to set page via API:', err);
      }
    }
  }, []);

  // 1. Initial State resolution from LocalStorage with fallback to 3-page default
  const initialState = useMemo<AgReportState<MeridianRegistry>>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored) as AgReportState<MeridianRegistry>;
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('[TrustReport] Failed to read stored state from localStorage:', e);
    }
    return DEFAULT_INITIAL_STATE;
  }, [storageKey]);

  // 2. Fetch public config to determine AI assistant status
  useEffect(() => {
    let mounted = true;
    api
      .getPublicConfig()
      .then((cfg) => {
        if (!mounted) return;
        setAiAssistantEnabled(Boolean(cfg.aiAssistantEnabled));
        if (cfg.aiModelLabel) setAiModelLabel(cfg.aiModelLabel);
      })
      .catch((err) => {
        console.warn('[TrustReport] Could not check public config for AI status:', err);
        if (mounted) setAiAssistantEnabled(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // 3. Data loading function
  const refreshData = useCallback(async (isBackground = false) => {
    if (isBackground) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      setError(null);
      const snapshot = await loadStudioSources((p) => {
        setProgressCount(p.loaded);
      });

      setDataSnapshot(snapshot);
      const def: AgDataSourcesDefinition<MeridianRegistry> = {
        sources: snapshot.sources as unknown as AgDataSourcesDefinition<MeridianRegistry>['sources'],
      };
      setDataSources(def);

      // If Studio API is already active, reload data
      if (studioRef.current?.api) {
        studioRef.current.api.reload();
      }

      setLastRefreshedAt(new Date().toLocaleTimeString());
    } catch (err) {
      console.error('[TrustReport] Data refresh failed:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch Trust Report datasets');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // 4. Initial load + 60s auto refresh interval
  useEffect(() => {
    refreshData(false);

    const interval = setInterval(() => {
      refreshData(true);
    }, 60000);

    return () => clearInterval(interval);
  }, [refreshData]);

  // 5. State update listener (LocalStorage persistence per role)
  const onStateUpdated = useCallback(
    ({ state }: AgStudioStateUpdatedEvent): void => {
      try {
        if (state && Array.isArray(state.pages)) {
          localStorage.setItem(storageKey, JSON.stringify(state));
        }
      } catch (err) {
        console.warn('[TrustReport] Failed to persist state to localStorage:', err);
      }
    },
    [storageKey]
  );

  // 6. Reset dashboard action
  const handleResetDashboard = useCallback(() => {
    try {
      localStorage.removeItem(storageKey);
      if (studioRef.current?.api) {
        studioRef.current.api.setState(DEFAULT_INITIAL_STATE);
      }
    } catch (err) {
      console.warn('[TrustReport] Failed to reset dashboard:', err);
    }
  }, [storageKey]);

  // 7. Custom Widgets configuration
  const widgets = useMemo(() => createMeridianWidgets(), []);

  // 8. AI Harness configuration (Trust Auditor Agent with custom read-only tools)
  const aiHarness = useMemo<AgAiHarnessSetup | undefined>(() => {
    // If AI assistant is explicitly disabled, do not wire LLM runner
    if (aiAssistantEnabled === false) {
      return undefined;
    }

    const adapter = createMeridianLlmAdapter();

    return ({ api: studioApi }) =>
      createAiHarness(studioApi, () => ({
        agents: [createTrustAuditorAgent(studioApi, adapter)],
        primary: 'trust-auditor',
        promptStarters: AUDITOR_PROMPT_STARTERS,
      }));
  }, [aiAssistantEnabled]);

  // Build context object containing raw records for custom widgets
  const widgetContext = useMemo(
    () => ({
      cases: dataSnapshot?.cases || [],
      rule_results: dataSnapshot?.rule_results || [],
      receivables: dataSnapshot?.receivables || [],
      agent_runs: dataSnapshot?.agent_runs || [],
      ledger_events: dataSnapshot?.ledger_events || [],
    }),
    [dataSnapshot]
  );

  const handleCopyPrompt = (promptText: string) => {
    navigator.clipboard?.writeText(promptText).catch(() => {});
    setCopiedPrompt(promptText);
    setTimeout(() => setCopiedPrompt(null), 2500);
  };

  return (
    <div
      className="meridian-trust-report flex flex-col gap-3 h-full"
      data-testid="trust-report-view"
      style={{ minHeight: '800px', width: '100%' }}
    >
      {error && (
        <ErrorAlert
          title="Failed to Load Trust Report Datasets"
          message="Could not stream cases, policy decisions, and ledger events from the clearinghouse database. The service may be restarting or temporarily unreachable."
          error={error}
          onRetry={() => refreshData(true)}
          style={{ marginBottom: 14 }}
        />
      )}

      {/* Top Header & Analytics Control Bar */}
      <div
        className="card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '12px 18px',
          border: '1px solid var(--color-border)',
          borderRadius: 8,
          backgroundColor: 'var(--color-bg-card)',
        }}
      >
        {/* Title and Studio Version Label with Distinct Spacing */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <h1
            style={{
              fontSize: '1.15rem',
              fontWeight: 700,
              color: 'var(--color-text)',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span>Meridian Trust Report</span>
          </h1>

          <span
            style={{
              fontSize: '0.72rem',
              fontFamily: 'monospace',
              padding: '3px 8px',
              borderRadius: 4,
              backgroundColor: 'rgba(59, 130, 246, 0.12)',
              color: '#60a5fa',
              border: '1px solid rgba(59, 130, 246, 0.25)',
              fontWeight: 600,
            }}
          >
            AG Studio v3.0
          </span>

          <span
            style={{
              fontSize: '0.75rem',
              color: 'var(--color-text-dim)',
              borderLeft: '1px solid var(--color-border)',
              paddingLeft: 12,
            }}
          >
            Role: <strong style={{ textTransform: 'uppercase', color: 'var(--color-text)' }}>{userRole}</strong>
          </span>
        </div>

        {/* Page Switcher Tabs */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 3,
            borderRadius: 6,
            backgroundColor: 'var(--color-bg)',
            border: '1px solid var(--color-border)',
          }}
        >
          {[
            { id: 'overview', label: '1. Overview' },
            { id: 'policy', label: '2. Policy in Action' },
            { id: 'receivables', label: '3. Receivables' },
          ].map((page) => (
            <button
              key={page.id}
              type="button"
              data-testid={`page-tab-${page.id}`}
              onClick={() => handleSelectPage(page.id)}
              style={{
                fontSize: '0.78rem',
                padding: '5px 12px',
                borderRadius: 4,
                fontWeight: activePageId === page.id ? 700 : 500,
                backgroundColor:
                  activePageId === page.id ? '#3b82f6' : 'transparent',
                color: activePageId === page.id ? '#ffffff' : 'var(--color-text-muted)',
                border: 'none',
                cursor: 'pointer',
                transition: 'all 0.12s ease',
              }}
            >
              {page.label}
            </button>
          ))}
        </div>

        {/* Status Indicators & Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Studio View / Edit (Customize) Mode Toggle */}
          <button
            type="button"
            onClick={() => setStudioMode((prev) => (prev === 'view' ? 'edit' : 'view'))}
            className={`btn ${studioMode === 'edit' ? 'btn-primary' : 'btn-secondary'}`}
            style={{
              padding: '6px 12px',
              fontSize: '0.78rem',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontWeight: 600,
            }}
            title="Toggle between Clean View Mode and Customize / Edit Mode"
          >
            <span>{studioMode === 'edit' ? '✓ View Mode' : '✏️ Customize'}</span>
          </button>

          {aiAssistantEnabled === false && (
            <div
              data-testid="ai-disabled-note"
              style={{
                fontSize: '0.74rem',
                padding: '4px 10px',
                borderRadius: 4,
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                color: '#f59e0b',
                border: '1px solid rgba(245, 158, 11, 0.25)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span>ℹ️</span>
              <span>AI assistant is off in this deployment</span>
            </div>
          )}

          {aiAssistantEnabled === true && (
            <div
              style={{
                fontSize: '0.74rem',
                padding: '4px 10px',
                borderRadius: 4,
                backgroundColor: 'rgba(99, 102, 241, 0.1)',
                color: '#818cf8',
                border: '1px solid rgba(99, 102, 241, 0.25)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  backgroundColor: '#10b981',
                  boxShadow: '0 0 6px #10b981',
                }}
              />
              <span>Trust Auditor Active ({aiModelLabel})</span>
            </div>
          )}

          <div
            className="tabular-nums"
            style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}
          >
            {lastRefreshedAt && <span>Refreshed: {lastRefreshedAt}</span>}
          </div>

          <button
            type="button"
            onClick={() => refreshData(true)}
            disabled={refreshing || loading}
            className="btn btn-secondary"
            style={{ padding: '6px 12px', fontSize: '0.78rem' }}
            title="Refresh datasets without blocking UI"
          >
            <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetDashboard}
            className="btn btn-secondary"
            style={{
              padding: '6px 12px',
              fontSize: '0.78rem',
              color: 'var(--color-danger)',
              borderColor: 'rgba(239, 68, 68, 0.3)',
            }}
            title="Reset dashboard pages and layout to default state"
          >
            Reset Dashboard
          </button>
        </div>
      </div>

      {/* Trust Auditor AI Assistant Helper Bar & Visible Starter Prompts */}
      {aiAssistantEnabled && (
        <div
          className="card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 16px',
            borderRadius: 6,
            border: '1px solid rgba(59, 130, 246, 0.25)',
            backgroundColor: 'var(--color-bg-card)',
            fontSize: '0.78rem',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1rem' }}>🤖</span>
            <strong style={{ color: 'var(--color-text)' }}>Trust Auditor AI:</strong>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                color: '#60a5fa',
                border: '1px solid rgba(59, 130, 246, 0.25)',
              }}
            >
              Read-only assistant. It can explain and chart, never approve.
            </span>
            {copiedPrompt && (
              <span style={{ color: '#10b981', fontWeight: 600, fontSize: '0.72rem' }}>
                ✓ Copied to clipboard! Paste into Auditor chat.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--color-text-dim)', fontSize: '0.72rem' }}>
              Starter prompts:
            </span>
            {AUDITOR_PROMPT_STARTERS.map((sp, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleCopyPrompt(sp.prompt)}
                title={`Click to copy: "${sp.prompt}"`}
                style={{
                  fontSize: '0.74rem',
                  padding: '3px 8px',
                  borderRadius: 4,
                  backgroundColor: 'var(--color-bg)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text)',
                  cursor: 'pointer',
                  userSelect: 'none',
                  transition: 'border-color 0.12s ease',
                }}
              >
                💬 "{sp.prompt}"
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Loading Progress State */}
      {loading && dataSources.sources.length === 0 && (
        <div
          className="card"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 48,
            border: '1px solid var(--color-border)',
            borderRadius: 8,
          }}
        >
          <div className="animate-spin" style={{ fontSize: '2rem', marginBottom: 12 }}>
            ⚙️
          </div>
          <p style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>
            Loading Studio Data Sources... ({progressCount} records loaded)
          </p>
          <p style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginTop: 4 }}>
            Streaming cases, policy outcomes, and ledger telemetry
          </p>
        </div>
      )}

      {/* AG Studio Root Container */}
      <div
        className="flex-1 rounded-lg border border-gray-800 overflow-hidden bg-gray-950"
        style={{ minHeight: '700px', height: 'calc(100vh - 230px)' }}
      >
        <AgStudioProvider
          licenseKey={import.meta.env.VITE_AG_LICENSE_KEY || undefined}
          modules={[AgStudioAiModule]}
        >
          <AgStudio<MeridianRegistry>
            ref={studioRef}
            mode={studioMode}
            theme={meridianStudioTheme}
            data={dataSources}
            initialState={initialState}
            widgets={widgets}
            ai={aiHarness}
            context={widgetContext}
            onStateUpdated={onStateUpdated}
            style={{ width: '100%', height: '100%' }}
          />
        </AgStudioProvider>
      </div>
    </div>
  );
};
