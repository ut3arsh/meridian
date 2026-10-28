import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community';

ModuleRegistry.registerModules([AllCommunityModule]);

export const meridianGridTheme = themeQuartz.withParams({
  fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  accentColor: '#3B82F6',
  headerBackgroundColor: '#111827',
  rowHeight: 40,
  headerHeight: 40,
});
