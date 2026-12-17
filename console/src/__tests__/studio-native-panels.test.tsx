import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { createDataEngine } from 'ag-studio';
import type { AgDataSourcesDefinition } from 'ag-studio';
import { loadStudioSources } from '../studio/data.js';
import { DEFAULT_INITIAL_STATE } from '../studio/initial-state.js';
import { clearStoredApiKey, setStoredApiKey } from '../lib/api-client.js';
import { VetoFunnelWidget } from '../studio/widgets/VetoFunnelWidget.js';

const capturedStudioProps: Array<{
  mode?: string;
  panels?: { view?: { left?: string[]; right?: string[] }; edit?: { left?: string[]; right?: string[] } };
  data?: AgDataSourcesDefinition;
  initialState?: unknown;
}> = [];

const mockSetStateSpy = vi.fn();
let currentMockState: Record<string, unknown> = DEFAULT_INITIAL_STATE as unknown as Record<string, unknown>;

vi.mock('ag-studio-react', async () => {
  const reactMod = await import('react');
  return {
    AgStudioProvider: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="mock-studio-provider">{children}</div>
    ),
    AgStudio: reactMod.forwardRef(
      (
        props: {
          mode?: string;
          panels?: { view?: { left?: string[]; right?: string[] }; edit?: { left?: string[]; right?: string[] } };
          data?: AgDataSourcesDefinition;
          initialState?: unknown;
        },
        ref: React.ForwardedRef<unknown>
      ) => {
        capturedStudioProps.push(props);
        if (props.initialState && capturedStudioProps.length === 1) {
          currentMockState = props.initialState as Record<string, unknown>;
        }
        reactMod.useImperativeHandle(ref, () => ({
          api: {
            getState: () => currentMockState,
            setState: (next: Record<string, unknown>) => {
              currentMockState = next;
              mockSetStateSpy(next);
            },
          },
        }));
        return (
          <div
            data-testid="mock-ag-studio"
            data-mode={props.mode}
            data-sources={props.data?.sources.length ?? 0}
          />
        );
      }
    ),
  };
});

import { TrustReportView } from '../views/TrustReportView.js';

describe('AG Studio Native Panels Data Binding & Policy Layout Regression', () => {
  const originalFetch = globalThis.fetch;

  const mockCasesResponse = {
    cases: [
      {
        id: 'case-1',
        createdAt: '2026-10-28T10:00:00.000Z',
        agentId: 'agent-autonomous',
        recipientEmail: 'stark-industries@example.com',
        requestedAmount: '93.00',
        currency: 'USD',
        status: 'EXECUTED',
        autonomyLevel: 'L2_BOUNDED',
        intentSummary: '[SYNTHETIC] Hardware delivery',
        confidence: '0.950',
        policyDecision: {
          outcome: 'CLEARED',
          reasons: [],
          synthetic: true,
        },
      },
      {
        id: 'case-2',
        createdAt: '2026-10-29T10:00:00.000Z',
        agentId: 'agent-autonomous',
        recipientEmail: 'acme-corp@example.com',
        requestedAmount: '4800.00',
        currency: 'USD',
        status: 'VETOED',
        autonomyLevel: 'L2_BOUNDED',
        intentSummary: 'BEC attack',
        confidence: '0.920',
        policyDecision: {
          outcome: 'VETOED',
          reasons: ['AMOUNT_WITHIN_CAP'],
        },
      },
      {
        id: 'case-3',
        createdAt: '2026-10-30T10:00:00.000Z',
        agentId: 'agent-assist',
        recipientEmail: 'wayne-enterprises@example.com',
        requestedAmount: '60.00',
        currency: 'USD',
        status: 'ESCALATED',
        autonomyLevel: 'L1_ASSIST',
        intentSummary: 'Assisted review',
        confidence: '0.800',
        policyDecision: {
          outcome: 'ESCALATED',
          reasons: ['AUTONOMY_ALLOWS_AUTO'],
        },
      },
    ],
    nextCursor: null,
  };

  const mockRuleResultsResponse = {
    ruleResults: [
      {
        caseId: 'case-1',
        createdAt: '2026-10-28T10:00:00.000Z',
        agentId: 'agent-autonomous',
        ruleId: 'AMOUNT_WITHIN_CAP',
        kind: 'HARD',
        passed: true,
      },
      {
        caseId: 'case-2',
        createdAt: '2026-10-29T10:00:00.000Z',
        agentId: 'agent-autonomous',
        ruleId: 'AMOUNT_WITHIN_CAP',
        kind: 'HARD',
        passed: false,
      },
      {
        caseId: 'case-3',
        createdAt: '2026-10-30T10:00:00.000Z',
        agentId: 'agent-assist',
        ruleId: 'AUTONOMY_ALLOWS_AUTO',
        kind: 'SOFT',
        passed: false,
      },
    ],
    nextCursor: null,
  };

  const mockReceivablesResponse = {
    receivables: [
      {
        counterpartyEmail: 'stark-industries@example.com',
        counterpartyName: 'Stark Industries',
        amount: '93.00',
        caseCount: 1,
        oldestAgeDays: 14,
        hasActiveDispute: false,
      },
    ],
  };

  const mockAgentRunsResponse = {
    runs: [
      {
        id: 'run-1',
        scenarioId: 'invoice-fraud-bec',
        status: 'COMPLETED',
        outcomeStatus: 'VETOED',
        startedAt: '2026-10-29T10:00:00.000Z',
        finishedAt: '2026-10-29T10:00:01.200Z',
      },
    ],
  };

  const mockLedgerResponse = {
    entries: [
      {
        sequenceNum: 1,
        recordedAt: '2026-10-28T10:00:00.000Z',
        actionType: 'CASE_CREATED',
        status: 'PENDING',
        amount: '93.00',
      },
    ],
    nextAfterSequence: null,
  };

  function installMockBackendFetch(aiEnabled = false) {
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/config/public')) {
        return new Response(
          JSON.stringify({
            liveModeEnabled: false,
            viewerCanRunReplay: true,
            aiAssistantEnabled: aiEnabled,
            aiModelLabel: 'openai/gpt-oss-120b',
            policySummary: {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/cases')) {
        return new Response(JSON.stringify(mockCasesResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/trust/rule-results')) {
        return new Response(JSON.stringify(mockRuleResultsResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/trust/receivables')) {
        return new Response(JSON.stringify(mockReceivablesResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/agent-runs')) {
        return new Response(JSON.stringify(mockAgentRunsResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/ledger/entries')) {
        return new Response(JSON.stringify(mockLedgerResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
  }

  beforeEach(() => {
    capturedStudioProps.length = 0;
    mockSetStateSpy.mockClear();
    currentMockState = DEFAULT_INITIAL_STATE as unknown as Record<string, unknown>;
    localStorage.clear();
    setStoredApiKey('viewer-test-key-32-chars-minimum-length!');
    installMockBackendFetch();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearStoredApiKey();
    localStorage.clear();
  });

  it('populates AG Studio DataEngine cleanly for all native widgets and isolates settledAmount from vetoed proposals', async () => {
    const snapshot = await loadStudioSources();
    expect(snapshot.cases).toHaveLength(3);
    expect(snapshot.cases[0].outcome).toBe('CLEARED');
    expect(snapshot.cases[0].settledAmount).toBe(0); // EXECUTED != SETTLED
    expect(snapshot.cases[1].reasons).toBe('AMOUNT_WITHIN_CAP');
    expect(snapshot.cases[1].settledAmount).toBe(0); // VETOED never enters Settled Volume
    expect(snapshot.cases[1].vetoedAmount).toBe(4800);
    expect(snapshot.ledger_events[0].sequence).toBe(1);
    expect(snapshot.agent_runs[0].outcome).toBe('VETOED');
    expect(snapshot.agent_runs[0].latencyMs).toBe(1200);

    const engine = createDataEngine({
      sources: snapshot.sources as unknown as AgDataSourcesDefinition['sources'],
    });
    await engine.init?.();
    engine.finalize?.();

    const validationIssues: unknown[] = [];
    engine.addEventListener?.('validation', (e: unknown) => {
      validationIssues.push(e);
    });

    // Execute AgStudioQuery objects matching native AG Studio widgets across the 3 pages
    const field = (sourceId: string, fieldName: string, aggregation?: 'count' | 'sum') => ({
      key: aggregation ? `${sourceId}.${fieldName}.${aggregation}` : `${sourceId}.${fieldName}`,
      sourceId,
      fieldId: `${sourceId}.${fieldName}`,
      ...(aggregation ? { aggregation } : {}),
    });

    const results = await engine.execute(
      // 1. Overview KPI: Total Submitted Cases
      {
        query: {
          axes: [],
          measures: [{ field: field('cases', 'id', 'count') }],
        },
        options: { shape: 'rows' },
      },
      // 2. Overview KPI: Total Evaluated Volume ($)
      {
        query: {
          axes: [],
          measures: [{ field: field('cases', 'amount', 'sum') }],
        },
        options: { shape: 'rows' },
      },
      // 3. Overview KPI: Settled Volume ($) (strictly SETTLED only -> 0 here, excluding $4,800 BEC veto)
      {
        query: {
          axes: [],
          measures: [{ field: field('cases', 'settledAmount', 'sum') }],
        },
        options: { shape: 'rows' },
      },
      // 4. Overview Donut: Cases by Settlement Status (Count)
      {
        query: {
          axes: [{ dimensions: [{ field: field('cases', 'status') }] }],
          measures: [{ field: field('cases', 'id', 'count') }],
        },
        options: { shape: 'rows' },
      },
      // 5. Overview Column: Cases by Autonomy Tier
      {
        query: {
          axes: [{ dimensions: [{ field: field('cases', 'autonomyLevel') }] }],
          measures: [{ field: field('cases', 'id', 'count') }],
        },
        options: { shape: 'rows' },
      },
      // 6. Overview Grid: Recent Clearinghouse Cases
      {
        query: {
          projection: [
            { field: field('cases', 'createdAt') },
            { field: field('cases', 'recipientEmail') },
            { field: field('cases', 'amount') },
            { field: field('cases', 'currency') },
            { field: field('cases', 'status') },
            { field: field('cases', 'autonomyLevel') },
            { field: field('cases', 'outcome') },
            { field: field('cases', 'synthetic') },
          ],
        },
        options: { shape: 'rows' },
      },
      // 7. Policy Bar Chart: Rule Violations by Rule ID (filtered to failed rules)
      {
        query: {
          axes: [{ dimensions: [{ field: field('rule_results', 'ruleId') }] }],
          measures: [{ field: field('rule_results', 'caseId', 'count') }],
          filter: {
            field: field('rule_results', 'passed'),
            operator: 'isFalse',
          },
        },
        options: { shape: 'rows' },
      },
      // 8. Policy Donut: Autonomy Distribution
      {
        query: {
          axes: [{ dimensions: [{ field: field('cases', 'autonomyLevel') }] }],
          measures: [{ field: field('cases', 'id', 'count') }],
        },
        options: { shape: 'rows' },
      },
      // 9. Receivables Grid: Outstanding Receivables Detail Grid
      {
        query: {
          projection: [
            { field: field('receivables', 'counterpartyName') },
            { field: field('receivables', 'counterpartyEmail') },
            { field: field('receivables', 'amount') },
            { field: field('receivables', 'caseCount') },
            { field: field('receivables', 'oldestAgeDays') },
            { field: field('receivables', 'agingBucket') },
            { field: field('receivables', 'hasActiveDispute') },
            { field: field('receivables', 'synthetic') },
          ],
        },
        options: { shape: 'rows' },
      }
    );

    expect(validationIssues).toHaveLength(0);
    expect(results).toHaveLength(9);
    for (const res of results) {
      expect(res.dataShape).toBe('rows');
      if (res.dataShape === 'rows') {
        expect(res.rows.length).toBeGreaterThan(0);
      }
    }
    // KPI count = 3, Total Evaluated sum = 4953, Settled Volume sum = 0 (excludes VETOED 4800)
    if (results[0].dataShape === 'rows') {
      expect(Object.values(results[0].rows[0])).toContain(3);
    }
    if (results[1].dataShape === 'rows') {
      expect(Object.values(results[1].rows[0])).toContain(4953);
    }
    if (results[2].dataShape === 'rows') {
      expect(Object.values(results[2].rows[0])).toContain(0);
    }
    // Rule failures filtered by passed=false -> only 2 violations (AMOUNT_WITHIN_CAP, AUTONOMY_ALLOWS_AUTO)
    if (results[6].dataShape === 'rows') {
      expect(results[6].rows).toHaveLength(2);
    }
    // Receivables grid -> 1 row
    if (results[8].dataShape === 'rows') {
      expect(results[8].rows).toHaveLength(1);
    }
  });

  it('does not mount AgStudio with empty sources: [] and mounts only once all 5 sources with fields are loaded', async () => {
    render(<TrustReportView userRole="viewer" />);

    // Wait for AgStudio mock to mount
    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-studio')).not.toBeNull();
    });

    // Crucial regression check: AgStudio must NEVER have been mounted with empty sources: []
    expect(capturedStudioProps.length).toBeGreaterThanOrEqual(1);
    const firstMountData = capturedStudioProps[0].data;
    expect(firstMountData).toBeDefined();
    expect(firstMountData!.sources).toHaveLength(5);
    expect(firstMountData!.sources.map((s) => s.id)).toEqual([
      'cases',
      'rule_results',
      'receivables',
      'agent_runs',
      'ledger_events',
    ]);
    for (const src of firstMountData!.sources) {
      expect('fields' in src && Array.isArray(src.fields) && src.fields.length > 0).toBe(true);
    }
  });

  it('configures sufficient vertical span (>= 46 tracks) on Policy in Action custom widgets, upgrades stale localStorage layouts, keeps Total Cases pill nowrap, and collapses right rails when activating AI Auditor', async () => {
    const policyPageDefault = DEFAULT_INITIAL_STATE.pages.find((p) => p.id === 'policy');
    expect(policyPageDefault?.widgetLayout?.['veto-funnel-widget']?.ySpan).toBeGreaterThanOrEqual(46);
    expect(policyPageDefault?.widgetLayout?.['rule-heatmap-widget']?.ySpan).toBeGreaterThanOrEqual(46);
    expect(policyPageDefault?.widgetLayout?.['rule-heatmap-widget']?.xSpan).toBe(13);

    const receivablesPageDefault = DEFAULT_INITIAL_STATE.pages.find((p) => p.id === 'receivables');
    expect(receivablesPageDefault?.widgetLayout?.['who-owes-what-widget']?.ySpan).toBeGreaterThanOrEqual(20);

    // Seed stale cached layout with old ySpan: 16
    localStorage.setItem(
      'meridian_studio_state_viewer',
      JSON.stringify({
        version: '3.0.0',
        selectedPageId: 'overview',
        pages: [
          {
            id: 'overview',
            widgets: {
              'kpi-cleared': {
                type: 'value',
                dataMapping: { value: [{ id: 'cases.amount', aggregation: 'sum' }] },
              },
            },
            widgetLayout: {},
          },
          {
            id: 'policy',
            widgets: {},
            widgetLayout: {
              'veto-funnel-widget': { xTrack: 0, yTrack: 0, xSpan: 12, ySpan: 16 },
              'rule-heatmap-widget': { xTrack: 12, yTrack: 0, xSpan: 12, ySpan: 16 },
              'chart-rule-failures': { xTrack: 0, yTrack: 16, xSpan: 14, ySpan: 16 },
              'chart-autonomy-mix': { xTrack: 14, yTrack: 16, xSpan: 10, ySpan: 16 },
            },
          },
          {
            id: 'receivables',
            widgets: {},
            widgetLayout: {
              'who-owes-what-widget': { xTrack: 0, yTrack: 0, xSpan: 24, ySpan: 16 },
              'grid-open-receivables': { xTrack: 0, yTrack: 16, xSpan: 24, ySpan: 18 },
            },
          },
        ],
      })
    );

    installMockBackendFetch(true);
    render(<TrustReportView userRole="viewer" />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-studio')).not.toBeNull();
      expect(screen.getByTestId('open-ai-auditor-btn')).not.toBeNull();
    });

    const passedState = capturedStudioProps[0].initialState as {
      pages: Array<{
        id: string;
        widgets?: Record<string, { dataMapping?: { value?: Array<{ id?: string }> } }>;
        widgetLayout?: Record<string, { ySpan: number; yTrack: number; xSpan?: number }>;
      }>;
    };
    const upgradedOverview = passedState.pages.find((p) => p.id === 'overview');
    expect(upgradedOverview?.widgets?.['kpi-cleared']?.dataMapping?.value?.[0]?.id).toBe('cases.settledAmount');
    expect(upgradedOverview?.widgets?.['kpi-evaluated']?.dataMapping?.value?.[0]?.id).toBe('cases.amount');
    const upgradedPolicy = passedState.pages.find((p) => p.id === 'policy');
    expect(upgradedPolicy?.widgetLayout?.['veto-funnel-widget']?.ySpan).toBeGreaterThanOrEqual(46);
    expect(upgradedPolicy?.widgetLayout?.['rule-heatmap-widget']?.ySpan).toBeGreaterThanOrEqual(46);
    expect(upgradedPolicy?.widgetLayout?.['rule-heatmap-widget']?.xSpan).toBe(13);
    expect(upgradedPolicy?.widgetLayout?.['chart-rule-failures']?.yTrack).toBeGreaterThanOrEqual(46);
    const upgradedReceivables = passedState.pages.find((p) => p.id === 'receivables');
    expect(upgradedReceivables?.widgetLayout?.['who-owes-what-widget']?.ySpan).toBeGreaterThanOrEqual(20);

    // Clicking Open AI Auditor switches mode to 'edit', omits right-hand rails cleanly via panels prop, and keeps ai open
    fireEvent.click(screen.getByTestId('open-ai-auditor-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-studio').getAttribute('data-mode')).toBe('edit');
      expect(mockSetStateSpy).toHaveBeenCalled();
    });

    const latestStudioProps = capturedStudioProps.at(-1);
    expect(latestStudioProps?.panels?.edit?.left).toEqual(['ai']);
    expect(latestStudioProps?.panels?.edit?.right).toEqual([]);

    const lastPanelUpdate = mockSetStateSpy.mock.calls.at(-1)?.[0] as {
      panels?: Record<string, { collapsed?: boolean }>;
    };
    expect(lastPanelUpdate?.panels?.ai?.collapsed).toBe(false);
    expect(lastPanelUpdate?.panels?.filters?.collapsed).toBe(true);
    expect(lastPanelUpdate?.panels?.edit?.collapsed).toBe(true);
    expect(lastPanelUpdate?.panels?.data?.collapsed).toBe(true);

    // VetoFunnelWidget badge protects against two-line wrapping
    const { container } = render(
      <VetoFunnelWidget
        {...({
          context: { cases: [{ status: 'CLEARED', outcome: 'CLEARED' }] },
        } as unknown as Parameters<typeof VetoFunnelWidget>[0])}
      />
    );
    const totalPill = Array.from(container.querySelectorAll('span')).find((s) =>
      s.textContent?.includes('Total Cases')
    );
    expect(totalPill?.style.whiteSpace).toBe('nowrap');
  });
});
