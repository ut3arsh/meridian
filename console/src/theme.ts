import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community';
import { AllEnterpriseModule } from 'ag-grid-enterprise';
import { studioTheme } from 'ag-studio';

ModuleRegistry.registerModules([AllCommunityModule, AllEnterpriseModule]);

export const meridianGridTheme = themeQuartz.withParams({
  fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  accentColor: '#3B82F6',
  headerBackgroundColor: '#111827',
  rowHeight: 40,
  headerHeight: 40,
});

export const meridianStudioTheme = studioTheme
  .withParams(
    {
      fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      accentColor: '#3B82F6',
      backgroundColor: '#0B0F19',
      foregroundColor: '#F8FAFC',
      browserColorScheme: 'dark',
    },
    'dark'
  )
  .withParams(
    {
      fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      accentColor: '#2563EB',
      backgroundColor: '#FFFFFF',
      foregroundColor: '#0F172A',
      browserColorScheme: 'light',
    },
    'light'
  );

