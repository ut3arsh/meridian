import type { AgReportState } from 'ag-studio';
import type { MeridianRegistry } from './interfaces.js';

export const DEFAULT_INITIAL_STATE: AgReportState<MeridianRegistry> = {
  version: '3.0.0',
  selectedPageId: 'overview',
  pages: [
    // Page 1: OVERVIEW
    {
      id: 'overview',
      widgets: {
        'kpi-cases': {
          type: 'value',
          dataMapping: {
            value: [{ id: 'cases.id', aggregation: 'count' }],
          },
          format: {
            title: { enabled: true, text: 'Total Submitted Cases' },
          },
        },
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
        'chart-autonomy': {
          type: 'column-chart-grouped',
          dataMapping: {
            categoryKey: [{ id: 'cases.autonomyLevel' }],
            valueKey: [{ id: 'cases.id', aggregation: 'count' }],
          },
          format: {
            title: { enabled: true, text: 'Cases by Autonomy Tier (L0 / L1 / L2)' },
          },
        },
        'grid-cases-overview': {
          type: 'grid',
          dataMapping: {
            cols: [
              { id: 'cases.createdAt' },
              { id: 'cases.recipientEmail' },
              { id: 'cases.amount' },
              { id: 'cases.currency' },
              { id: 'cases.status' },
              { id: 'cases.autonomyLevel' },
              { id: 'cases.outcome' },
              { id: 'cases.synthetic' },
            ],
          },
          format: {
            title: { enabled: true, text: 'Recent Clearinghouse Cases' },
          },
        },
      },
      widgetLayout: {
        'kpi-cases': { xTrack: 0, yTrack: 0, xSpan: 8, ySpan: 6 },
        'kpi-cleared': { xTrack: 8, yTrack: 0, xSpan: 8, ySpan: 6 },
        'kpi-evaluated': { xTrack: 16, yTrack: 0, xSpan: 8, ySpan: 6 },
        'chart-status-mix': { xTrack: 0, yTrack: 6, xSpan: 12, ySpan: 14 },
        'chart-autonomy': { xTrack: 12, yTrack: 6, xSpan: 12, ySpan: 14 },
        'grid-cases-overview': { xTrack: 0, yTrack: 20, xSpan: 24, ySpan: 16 },
      },
    },

    // Page 2: POLICY IN ACTION
    {
      id: 'policy',
      widgets: {
        'veto-funnel-widget': {
          type: 'veto-funnel',
          dataMapping: {},
          format: {
            title: { enabled: true, text: 'Deterministic Policy Veto Funnel' },
          },
        },
        'rule-heatmap-widget': {
          type: 'rule-heatmap',
          dataMapping: {},
          format: {
            title: { enabled: true, text: 'Rule Violation Heatmap by Day' },
          },
        },
        'chart-rule-failures': {
          type: 'bar-chart-grouped',
          dataMapping: {
            categoryKey: [{ id: 'rule_results.ruleId' }],
            valueKey: [{ id: 'rule_results.caseId', aggregation: 'count' }],
          },
          format: {
            title: { enabled: true, text: 'Rule Violations by Rule ID' },
          },
        },
        'chart-autonomy-mix': {
          type: 'donut-chart',
          dataMapping: {
            categoryKey: [{ id: 'cases.autonomyLevel' }],
            valueKey: [{ id: 'cases.id', aggregation: 'count' }],
          },
          format: {
            title: { enabled: true, text: 'Autonomy Distribution' },
          },
        },
      },
      widgetLayout: {
        'veto-funnel-widget': { xTrack: 0, yTrack: 0, xSpan: 11, ySpan: 46 },
        'rule-heatmap-widget': { xTrack: 11, yTrack: 0, xSpan: 13, ySpan: 46 },
        'chart-rule-failures': { xTrack: 0, yTrack: 46, xSpan: 14, ySpan: 20 },
        'chart-autonomy-mix': { xTrack: 14, yTrack: 46, xSpan: 10, ySpan: 20 },
      },
      filter: {
        widget: {
          'chart-rule-failures': [
            {
              field: { id: 'rule_results.passed' },
              model: { operator: 'isFalse' },
            },
          ],
        },
      },
    },

    // Page 3: RECEIVABLES
    {
      id: 'receivables',
      widgets: {
        'who-owes-what-widget': {
          type: 'who-owes-what',
          dataMapping: {},
          format: {
            title: { enabled: true, text: 'Who Owes What (Aging Matrix)' },
          },
        },
        'grid-open-receivables': {
          type: 'grid',
          dataMapping: {
            cols: [
              { id: 'receivables.counterpartyName' },
              { id: 'receivables.counterpartyEmail' },
              { id: 'receivables.amount' },
              { id: 'receivables.caseCount' },
              { id: 'receivables.oldestAgeDays' },
              { id: 'receivables.agingBucket' },
              { id: 'receivables.hasActiveDispute' },
              { id: 'receivables.synthetic' },
            ],
          },
          format: {
            title: { enabled: true, text: 'Outstanding Receivables Detail Grid' },
            style: {
              columnAutoSize: true,
              headerRow: { wrapText: true },
            },
          },
        },
      },
      widgetLayout: {
        'who-owes-what-widget': { xTrack: 0, yTrack: 0, xSpan: 24, ySpan: 20 },
        'grid-open-receivables': { xTrack: 0, yTrack: 20, xSpan: 24, ySpan: 18 },
      },
    },
  ],
  panels: {
    ai: { collapsed: false },
    filters: { collapsed: true },
    edit: { collapsed: true },
    data: { collapsed: true },
  },
};
