import type { AgDefaultRegistry, AgWidgetsConfig } from 'ag-studio';
import { createWidgets } from 'ag-studio-react';
import type { MeridianRegistry } from '../interfaces.js';
import { RuleHeatmapWidget } from './RuleHeatmapWidget.js';
import { VetoFunnelWidget } from './VetoFunnelWidget.js';
import { WhoOwesWhatWidget } from './WhoOwesWhatWidget.js';

export { RuleHeatmapWidget } from './RuleHeatmapWidget.js';
export { VetoFunnelWidget } from './VetoFunnelWidget.js';
export { WhoOwesWhatWidget } from './WhoOwesWhatWidget.js';

export function createMeridianWidgets(): (
  widgetsConfig: AgWidgetsConfig<AgDefaultRegistry>
) => AgWidgetsConfig<MeridianRegistry> {
  return (widgetConfig: AgWidgetsConfig<AgDefaultRegistry>) =>
    createWidgets<MeridianRegistry>({
      additionalTypes: [
        {
          id: 'veto-funnel',
          label: 'Veto Funnel',
          comp: VetoFunnelWidget,
          form: (f) => f.createDefaults({}),
          defaultSize: { width: 500, height: 320 },
          minSize: { width: 300, height: 200 },
          ai: {
            description:
              'Visualizes the decision pipeline from submitted cases through hard rule validation to Cleared, Escalated, or Vetoed outcomes with counts and percentages.',
          },
        },
        {
          id: 'who-owes-what',
          label: 'Who Owes What',
          comp: WhoOwesWhatWidget,
          form: (f) => f.createDefaults({}),
          defaultSize: { width: 650, height: 350 },
          minSize: { width: 350, height: 220 },
          ai: {
            description:
              'Displays outstanding receivables grouped by counterparty, open invoice count, and color-coded aging buckets (0-7, 8-30, 31+ days) with synthetic invoice badges.',
          },
        },
        {
          id: 'rule-heatmap',
          label: 'Rule Heatmap',
          comp: RuleHeatmapWidget,
          form: (f) => f.createDefaults({}),
          defaultSize: { width: 650, height: 350 },
          minSize: { width: 350, height: 220 },
          ai: {
            description:
              '2D heatmap matrix showing ruleId rows across calendar day columns colored by failure violation counts.',
          },
        },
      ],
      menu: [
        {
          label: 'Trust Analytics',
          widgetIds: ['veto-funnel', 'who-owes-what', 'rule-heatmap'],
        },
        ...(widgetConfig.menu || []),
      ],
    });
}
