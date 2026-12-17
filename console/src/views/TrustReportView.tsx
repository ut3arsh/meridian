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
  AgPanelConfig,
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
import type { PolicyRuleMetaContext } from '../lib/rule-labels.js';

import type { MeridianRegistry } from '../studio/interfaces.js';

interface TrustReportViewProps {
  userRole?: 'admin' | 'viewer';
}

export const TrustReportView: React.FC<TrustReportViewProps> = ({
  userRole = 'admin',
}) => {
  const studioRef = useRef<AgStudio<MeridianRegistry>>(null);

  const [studioMode, setStudioMode] = useState<'view' | 'edit'>('view');
  const [panelPreset, setPanelPreset] = useState<'auditor' | 'customize'>('auditor');
  const [dataSnapshot, setDataSnapshot] = useState<StudioSourcesSnapshot | null>(null);
  const [dataSources, setDataSources] = useState<AgDataSourcesDefinition<MeridianRegistry>>({ sources: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [progressCount, setProgressCount] = useState(0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState<boolean | null>(null);
  const [aiModelLabel, setAiModelLabel] = useState<string>('Groq LLM');
  const [policyConfig, setPolicyConfig] = useState<PolicyRuleMetaContext | undefined>(undefined);
  const [activePageId, setActivePageId] = useState<string>('overview');
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (overflowRef.current && !overflowRef.current.contains(event.target as Node)) {
        setIsOverflowOpen(false);
      }
    }
    if (isOverflowOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOverflowOpen]);

  const storageKey = `meridian_studio_state_${userRole}`;

  // 1. Initial State resolution from LocalStorage with fallback to 3-page default
  const initialState = useMemo<AgReportState<MeridianRegistry>>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored) as AgReportState<MeridianRegistry>;
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
          // Upgrade stale Overview metrics & donut aggregation from earlier builds
          const overviewPage = parsed.pages.find((p) => p.id === 'overview');
          if (overviewPage?.widgets) {
            const clearedWidget = overviewPage.widgets['kpi-cleared'] as
              | { dataMapping?: { value?: Array<{ id?: string; aggregation?: string }> }; format?: { title?: { text?: string } } }
              | undefined;
            const statusChart = overviewPage.widgets['chart-status-mix'] as
              | { dataMapping?: { valueKey?: Array<{ id?: string; aggregation?: string }> } }
              | undefined;
            const needsVolumeUpgrade =
              clearedWidget?.dataMapping?.value?.[0]?.id === 'cases.amount' ||
              !overviewPage.widgets['kpi-evaluated'] ||
              statusChart?.dataMapping?.valueKey?.[0]?.id === 'cases.amount';

            if (needsVolumeUpgrade) {
              overviewPage.widgets = {
                ...overviewPage.widgets,
                'kpi-cleared': {
                  type: 'value',
                  dataMapping: {
                    value: [{ id: 'cases.settledAmount', aggregation: 'sum' }],
                  },
                  format: {
                    title: { enabled: true, text: 'Settled Volume ($)' },
                  },
                },
                'kpi-evaluated': {
                  type: 'value',
                  dataMapping: {
                    value: [{ id: 'cases.amount', aggregation: 'sum' }],
                  },
                  format: {
                    title: { enabled: true, text: 'Total Evaluated Volume ($)' },
                  },
                },
                'chart-status-mix': {
                  type: 'donut-chart',
                  dataMapping: {
                    categoryKey: [{ id: 'cases.status' }],
                    valueKey: [{ id: 'cases.id', aggregation: 'count' }],
                  },
                  format: {
                    title: { enabled: true, text: 'Cases by Settlement Status' },
                  },
                },
              };
              overviewPage.widgetLayout = {
                ...overviewPage.widgetLayout,
                'kpi-cases': { xTrack: 0, yTrack: 0, xSpan: 8, ySpan: 6 },
                'kpi-cleared': { xTrack: 8, yTrack: 0, xSpan: 8, ySpan: 6 },
                'kpi-evaluated': { xTrack: 16, yTrack: 0, xSpan: 8, ySpan: 6 },
                'chart-status-mix': { xTrack: 0, yTrack: 6, xSpan: 12, ySpan: 14 },
                'chart-autonomy': { xTrack: 12, yTrack: 6, xSpan: 12, ySpan: 14 },
                'grid-cases-overview': { xTrack: 0, yTrack: 20, xSpan: 24, ySpan: 16 },
              };
            }
          }

          // Upgrade stale Policy in Action widget spans & panel collapse keys from earlier builds
          const policyPage = parsed.pages.find((p) => p.id === 'policy');
          if (policyPage?.widgetLayout) {
            const funnel = policyPage.widgetLayout['veto-funnel-widget'];
            const heatmap = policyPage.widgetLayout['rule-heatmap-widget'];
            if (
              (funnel && (funnel.ySpan < 46 || funnel.xSpan !== 11)) ||
              (heatmap && (heatmap.ySpan < 46 || heatmap.xSpan !== 13))
            ) {
              policyPage.widgetLayout = {
                ...policyPage.widgetLayout,
                'veto-funnel-widget': { ...(funnel ?? { xTrack: 0, yTrack: 0, xSpan: 11, ySpan: 46 }), xTrack: 0, xSpan: 11, ySpan: 46 },
                'rule-heatmap-widget': { ...(heatmap ?? { xTrack: 11, yTrack: 0, xSpan: 13, ySpan: 46 }), xTrack: 11, xSpan: 13, ySpan: 46 },
                'chart-rule-failures': {
                  ...(policyPage.widgetLayout['chart-rule-failures'] ?? { xTrack: 0, yTrack: 46, xSpan: 14, ySpan: 20 }),
                  yTrack: 46,
                  ySpan: 20,
                },
                'chart-autonomy-mix': {
                  ...(policyPage.widgetLayout['chart-autonomy-mix'] ?? { xTrack: 14, yTrack: 46, xSpan: 10, ySpan: 20 }),
                  yTrack: 46,
                  ySpan: 20,
                },
              };
            }
            if (!policyPage.filter?.widget?.['chart-rule-failures']) {
              policyPage.filter = {
                ...policyPage.filter,
                widget: {
                  ...policyPage.filter?.widget,
                  'chart-rule-failures': [
                    {
                      field: { id: 'rule_results.passed' },
                      model: { operator: 'isFalse' },
                    },
                  ],
                },
              };
            }
          }

          // Upgrade Receivables height and detail grid column sizing so headers/rows remain readable
          const receivablesPage = parsed.pages.find((p) => p.id === 'receivables');
          if (receivablesPage?.widgetLayout) {
            const matrixLayout = receivablesPage.widgetLayout['who-owes-what-widget'];
            if (matrixLayout && matrixLayout.ySpan < 20) {
              receivablesPage.widgetLayout = {
                ...receivablesPage.widgetLayout,
                'who-owes-what-widget': { ...matrixLayout, ySpan: 20 },
                'grid-open-receivables': {
                  ...(receivablesPage.widgetLayout['grid-open-receivables'] ?? { xTrack: 0, yTrack: 20, xSpan: 24, ySpan: 18 }),
                  yTrack: 20,
                },
              };
            }
          }
          if (receivablesPage?.widgets?.['grid-open-receivables']) {
            const recGrid = receivablesPage.widgets['grid-open-receivables'] as {
              format?: { title?: { enabled?: boolean; text?: string }; style?: { columnAutoSize?: boolean } };
              [key: string]: unknown;
            };
            if (!recGrid.format?.style?.columnAutoSize) {
              receivablesPage.widgets['grid-open-receivables'] = {
                ...recGrid,
                format: {
                  ...recGrid.format,
                  title: recGrid.format?.title ?? { enabled: true, text: 'Outstanding Receivables Detail Grid' },
                  style: {
                    ...(recGrid.format?.style ?? {}),
                    columnAutoSize: true,
                    headerRow: { wrapText: true },
                  },
                },
              } as typeof recGrid;
            }
          }
          parsed.panels = {
            ...parsed.panels,
            ai: { ...(parsed.panels?.ai ?? {}), collapsed: false },
            filters: { ...(parsed.panels?.filters ?? {}), collapsed: true },
            edit: { ...(parsed.panels?.edit ?? {}), collapsed: true },
            data: { ...(parsed.panels?.data ?? {}), collapsed: true },
          };
          return parsed;
        }
      }
    } catch (e) {
      console.warn('[TrustReport] Failed to read stored state from localStorage:', e);
    }
    return DEFAULT_INITIAL_STATE;
  }, [storageKey]);

  useEffect(() => {
    setActivePageId(initialState.selectedPageId || 'overview');
  }, [initialState]);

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

  // 2. Fetch public config to determine AI assistant status
  useEffect(() => {
    let mounted = true;
    api
      .getPublicConfig()
      .then((cfg) => {
        if (!mounted) return;
        setAiAssistantEnabled(Boolean(cfg.aiAssistantEnabled));
        if (cfg.aiModelLabel) setAiModelLabel(cfg.aiModelLabel);
        if (cfg.policySummary) setPolicyConfig(cfg.policySummary as PolicyRuleMetaContext);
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
      policyConfig,
    }),
    [dataSnapshot, policyConfig]
  );

  const pendingPromptRef = useRef<string | null>(null);

  const applyAuditorPanelsState = useCallback((promptText?: string | null) => {
    const apply = () => {
      if (studioRef.current?.api) {
        try {
          const cur = studioRef.current.api.getState();
          studioRef.current.api.setState({
            ...cur,
            panels: {
              ...cur.panels,
              ai: { ...(cur.panels?.ai ?? {}), collapsed: false },
              filters: { ...(cur.panels?.filters ?? {}), collapsed: true },
              edit: { ...(cur.panels?.edit ?? {}), collapsed: true },
              data: { ...(cur.panels?.data ?? {}), collapsed: true },
            },
          });
        } catch (err) {
          console.warn('[TrustReport] Failed to apply AI panel layout:', err);
        }
      }
      const promptToFill = promptText ?? pendingPromptRef.current;
      if (promptToFill && typeof document !== 'undefined') {
        const input = document.querySelector<HTMLTextAreaElement>(
          'textarea[placeholder="Ask the AI Assistant..."]'
        );
        if (input) {
          input.value = promptToFill;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
          pendingPromptRef.current = null;
        }
      }
    };

    apply();
    const rafId = requestAnimationFrame(() => {
      requestAnimationFrame(apply);
    });
    const timerId = setTimeout(apply, 60);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
    };
  }, []);

  useEffect(() => {
    if (studioMode !== 'edit' || dataSources.sources.length === 0) return;
    return applyAuditorPanelsState();
  }, [studioMode, dataSources.sources.length, applyAuditorPanelsState]);

  const handleOpenAuditor = useCallback(() => {
    setPanelPreset('auditor');
    setStudioMode((prev) => (prev === 'edit' && panelPreset === 'auditor' ? 'view' : 'edit'));
  }, [panelPreset]);

  const handleToggleCustomize = useCallback(() => {
    setPanelPreset('customize');
    setStudioMode((prev) => (prev === 'view' ? 'edit' : 'view'));
  }, []);

  const studioPanelsConfig = useMemo<AgPanelConfig>(() => {
    if (panelPreset === 'auditor') {
      return {
        view: { left: [], right: [] },
        edit: { left: ['ai'], right: [] },
      };
    }
    return {
      view: { left: [], right: ['filters'] },
      edit: { left: ['ai'], right: ['filters', 'edit', 'data'] },
    };
  }, [panelPreset]);

  const handleCopyPrompt = (promptText: string) => {
    navigator.clipboard?.writeText(promptText).catch(() => {});
    setCopiedPrompt(promptText);
    setTimeout(() => setCopiedPrompt(null), 2500);
    pendingPromptRef.current = promptText;
    setPanelPreset('auditor');
    if (studioMode === 'edit') {
      applyAuditorPanelsState(promptText);
    } else {
      setStudioMode('edit');
    }
  };

  return (
    <div
      className="meridian-trust-report flex flex-col gap-3 h-full"
      data-testid="trust-report-view"
      style={{ minHeight: 0, flex: 1, width: '100%' }}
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
        {/* Left: Studio Version Pill and Page Switcher Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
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
        </div>

        {/* Status Indicators & Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Studio View / Edit (Customize) Mode Toggle */}
          <button
            type="button"
            onClick={handleToggleCustomize}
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
            {studioMode === 'edit' ? (
              <>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>View Mode</span>
              </>
            ) : (
              <>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                </svg>
                <span>Customize</span>
              </>
            )}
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
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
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
            style={{ padding: '6px 12px', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}
            title="Refresh datasets without blocking UI"
          >
            <svg
              className={refreshing ? 'animate-spin' : ''}
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
            </svg>
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          {/* Overflow Menu Button */}
          <div ref={overflowRef} style={{ position: 'relative' }}>
            <button
              type="button"
              data-testid="studio-overflow-menu-btn"
              onClick={() => setIsOverflowOpen((prev) => !prev)}
              className="btn btn-secondary"
              style={{
                padding: '6px 10px',
                fontSize: '0.78rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              title="More actions"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                <circle cx="19" cy="12" r="1.5" fill="currentColor" />
                <circle cx="5" cy="12" r="1.5" fill="currentColor" />
              </svg>
            </button>

            {isOverflowOpen && (
              <div
                style={{
                  position: 'absolute',
                  right: 0,
                  top: '100%',
                  marginTop: 6,
                  backgroundColor: 'var(--color-bg-card, #0f172a)',
                  border: '1px solid var(--color-border, #334155)',
                  borderRadius: 6,
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
                  zIndex: 50,
                  minWidth: 160,
                  padding: 4,
                }}
              >
                <button
                  type="button"
                  data-testid="reset-dashboard-btn"
                  onClick={() => {
                    setIsOverflowOpen(false);
                    handleResetDashboard();
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    fontSize: '0.76rem',
                    borderRadius: 4,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-text-dim, #94a3b8)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    transition: 'all 0.12s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                    e.currentTarget.style.color = 'var(--color-text, #f8fafc)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'transparent';
                    e.currentTarget.style.color = 'var(--color-text-dim, #94a3b8)';
                  }}
                  title="Reset dashboard pages and layout to default state"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                  <span>Reset Dashboard</span>
                </button>
              </div>
            )}
          </div>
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
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#60a5fa' }}>
              <rect x="3" y="11" width="18" height="10" rx="2" />
              <circle cx="12" cy="5" r="2" />
              <path d="M12 7v4" />
              <line x1="8" y1="16" x2="8" y2="16" />
              <line x1="16" y1="16" x2="16" y2="16" />
            </svg>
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
            <button
              type="button"
              data-testid="open-ai-auditor-btn"
              onClick={handleOpenAuditor}
              style={{
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '3px 10px',
                borderRadius: 4,
                border: '1px solid rgba(99, 102, 241, 0.35)',
                backgroundColor:
                  studioMode === 'edit' && panelPreset === 'auditor'
                    ? 'rgba(99, 102, 241, 0.22)'
                    : 'rgba(99, 102, 241, 0.1)',
                color: '#a5b4fc',
                cursor: 'pointer',
              }}
            >
              {studioMode === 'edit' && panelPreset === 'auditor' ? 'Close AI Auditor' : 'Open AI Auditor'}
            </button>
            {copiedPrompt && (
              <span style={{ color: '#10b981', fontWeight: 600, fontSize: '0.72rem' }}>
                Loaded into Auditor AI & copied!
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
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7 }}>
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <span>"{sp.prompt}"</span>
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
          <div className="animate-spin" style={{ marginBottom: 12, color: '#3b82f6' }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </div>
          <p style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>
            Loading Studio Data Sources... ({progressCount} records loaded)
          </p>
          <p style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginTop: 4 }}>
            Streaming cases, policy outcomes, and ledger telemetry
          </p>
        </div>
      )}

      {/* AG Studio Root Container (mount only after dataSources schema + initial rows are ready) */}
      {dataSources.sources.length > 0 && (
        <div
          className="flex-1 rounded-lg border border-gray-800 overflow-hidden bg-gray-950"
          style={{ minHeight: '540px', height: 'calc(100vh - 275px)' }}
        >
          <AgStudioProvider
            licenseKey={import.meta.env.VITE_AG_LICENSE_KEY || undefined}
            modules={[AgStudioAiModule]}
          >
            <AgStudio<MeridianRegistry>
              ref={studioRef}
              mode={studioMode}
              panels={studioPanelsConfig}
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
      )}
    </div>
  );
};
