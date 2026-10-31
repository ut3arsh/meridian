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

import type { MeridianRegistry } from '../studio/interfaces.js';

interface TrustReportViewProps {
  userRole?: 'admin' | 'viewer';
}

export const TrustReportView: React.FC<TrustReportViewProps> = ({
  userRole = 'admin',
}) => {
  const studioRef = useRef<AgStudio<MeridianRegistry>>(null);

  const [dataSnapshot, setDataSnapshot] = useState<StudioSourcesSnapshot | null>(null);
  const [dataSources, setDataSources] = useState<AgDataSourcesDefinition<MeridianRegistry>>({ sources: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [progressCount, setProgressCount] = useState(0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState<boolean | null>(null);
  const [aiModelLabel, setAiModelLabel] = useState<string>('Groq LLM');
  const [activePageId, setActivePageId] = useState<string>('overview');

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

  return (
    <div
      className="meridian-trust-report flex flex-col gap-3 h-full"
      data-testid="trust-report-view"
      style={{ minHeight: '800px', width: '100%' }}
    >
      {/* Top Header & Analytics Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-900/80 border border-gray-800 rounded-lg p-3">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-lg font-bold text-gray-100 flex items-center gap-2">
              <span>Meridian Trust Report</span>
              <span className="text-xs font-mono font-normal px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                AG Studio v3.0
              </span>
            </h1>
            <p className="text-xs text-gray-400">
              Interactive Clearinghouse Telemetry &bull; Role:{' '}
              <span className="font-semibold text-gray-200 uppercase">{userRole}</span>
            </p>
          </div>
        </div>

        {/* Page Switcher Tabs */}
        <div className="flex items-center gap-1 bg-gray-950/70 p-1 rounded-lg border border-gray-800">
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
              className={`text-xs px-3 py-1 rounded font-medium transition-colors ${
                activePageId === page.id
                  ? 'bg-blue-600 text-white font-semibold shadow'
                  : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800/60'
              }`}
            >
              {page.label}
            </button>
          ))}
        </div>

        {/* Status Indicators & Action Buttons */}
        <div className="flex items-center gap-3">
          {aiAssistantEnabled === false && (
            <div
              data-testid="ai-disabled-note"
              className="text-xs px-3 py-1 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 flex items-center gap-1.5"
            >
              <span>ℹ️</span>
              <span>AI assistant is off in this deployment</span>
            </div>
          )}

          {aiAssistantEnabled === true && (
            <div className="text-xs px-2.5 py-1 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Trust Auditor Active ({aiModelLabel})</span>
            </div>
          )}

          <div className="text-xs text-gray-400 font-mono">
            {lastRefreshedAt && <span>Refreshed: {lastRefreshedAt}</span>}
          </div>

          <button
            type="button"
            onClick={() => refreshData(true)}
            disabled={refreshing || loading}
            className="text-xs px-3 py-1.5 rounded font-medium bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            title="Refresh datasets without blocking UI"
          >
            <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetDashboard}
            className="text-xs px-3 py-1.5 rounded font-medium bg-gray-800 hover:bg-gray-700 text-rose-300 border border-gray-700 hover:border-rose-500/50 transition-colors"
            title="Reset dashboard pages and layout to default state"
          >
            Reset Dashboard
          </button>
        </div>
      </div>

      {/* Loading Progress State */}
      {loading && dataSources.sources.length === 0 && (
        <div className="flex-1 flex flex-col items-center justify-center p-12 bg-gray-900/40 border border-gray-800 rounded-lg">
          <div className="animate-spin text-3xl mb-3">⚙️</div>
          <p className="text-sm font-medium text-gray-300">
            Loading Studio Data Sources... ({progressCount} cases loaded)
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Streaming cases, policy outcomes, and ledger telemetry
          </p>
        </div>
      )}

      {/* AG Studio Root Container */}
      <div
        className="flex-1 rounded-lg border border-gray-800 overflow-hidden bg-gray-950"
        style={{ minHeight: '700px', height: 'calc(100vh - 190px)' }}
      >
        <AgStudioProvider
          licenseKey={import.meta.env.VITE_AG_LICENSE_KEY || undefined}
          modules={[AgStudioAiModule]}
        >
          <AgStudio<MeridianRegistry>
            ref={studioRef}
            mode="edit"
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
