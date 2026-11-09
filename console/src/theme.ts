import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community';
import { AllEnterpriseModule } from 'ag-grid-enterprise';
import { studioTheme } from 'ag-studio';

ModuleRegistry.registerModules([AllCommunityModule, AllEnterpriseModule]);

export const meridianGridTheme = themeQuartz
  .withParams(
    {
      fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      accentColor: '#3B82F6',
      backgroundColor: '#0B0F19',
      foregroundColor: '#F8FAFC',
      headerBackgroundColor: '#111827',
      headerTextColor: '#94A3B8',
      borderColor: '#1E293B',
      rowBorder: { color: '#1E293B', width: 1, style: 'solid' },
      oddRowBackgroundColor: 'rgba(255, 255, 255, 0.015)',
      rowHoverColor: 'rgba(59, 130, 246, 0.08)',
      selectedRowBackgroundColor: 'rgba(59, 130, 246, 0.15)',
      rowHeight: 40,
      headerHeight: 40,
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
      headerBackgroundColor: '#F8FAFC',
      headerTextColor: '#475569',
      borderColor: '#E2E8F0',
      rowBorder: { color: '#E2E8F0', width: 1, style: 'solid' },
      oddRowBackgroundColor: '#FAFAFA',
      rowHoverColor: 'rgba(37, 99, 235, 0.05)',
      selectedRowBackgroundColor: 'rgba(37, 99, 235, 0.1)',
      rowHeight: 40,
      headerHeight: 40,
      browserColorScheme: 'light',
    },
    'light'
  );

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

