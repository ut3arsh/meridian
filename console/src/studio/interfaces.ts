import type { AgBucketDefinition, AgFormats } from 'ag-studio';
import type { AgRegistry, AgWidgetDefinition } from 'ag-studio-react';

export type MeridianCustomWidgetType = 'veto-funnel' | 'who-owes-what' | 'rule-heatmap';

export type VetoFunnelDef = AgWidgetDefinition<'veto-funnel'>;
export type WhoOwesWhatDef = AgWidgetDefinition<'who-owes-what'>;
export type RuleHeatmapDef = AgWidgetDefinition<'rule-heatmap'>;

export interface MeridianRegistry extends AgRegistry {
  widgets: readonly (
    | AgWidgetDefinition
    | VetoFunnelDef
    | WhoOwesWhatDef
    | RuleHeatmapDef
  )[];
  formats: AgFormats;
  buckets: AgBucketDefinition[];
}
