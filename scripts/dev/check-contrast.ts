/**
 * WCAG 2.1 Contrast Ratio Verification Script
 * Validates that all Meridian text/background token pairs in dark and light modes
 * meet or exceed the WCAG AA minimum contrast ratio of 4.5:1 for normal text.
 */

function hexToRgb(hex: string): [number, number, number] {
  const cleanHex = hex.replace('#', '');
  const r = parseInt(cleanHex.substring(0, 2), 16) / 255;
  const g = parseInt(cleanHex.substring(2, 4), 16) / 255;
  const b = parseInt(cleanHex.substring(4, 6), 16) / 255;
  return [r, g, b];
}

function sRgbToLinear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * sRgbToLinear(r) + 0.7152 * sRgbToLinear(g) + 0.0722 * sRgbToLinear(b);
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface ColorPair {
  name: string;
  fg: string;
  bg: string;
  mode: 'dark' | 'light';
}

export const TOKEN_PAIRS: ColorPair[] = [
  // --- Dark Mode ---
  { name: 'Dark: Body Text on Background', fg: '#f9fafb', bg: '#0b0f17', mode: 'dark' },
  { name: 'Dark: Body Text on Card', fg: '#f9fafb', bg: '#111827', mode: 'dark' },
  { name: 'Dark: Muted Text on Card', fg: '#9ca3af', bg: '#111827', mode: 'dark' },
  { name: 'Dark: VETO Red on Card', fg: '#f87171', bg: '#111827', mode: 'dark' },
  { name: 'Dark: ESCALATE Amber on Card', fg: '#fbbf24', bg: '#111827', mode: 'dark' },
  { name: 'Dark: CLEARED Green on Card', fg: '#34d399', bg: '#111827', mode: 'dark' },
  { name: 'Dark: OBSERVED Slate on Card', fg: '#94a3b8', bg: '#111827', mode: 'dark' },
  { name: 'Dark: SYNTHETIC Indigo on Card', fg: '#a5b4fc', bg: '#111827', mode: 'dark' },
  { name: 'Dark: Accent Blue on Card', fg: '#60a5fa', bg: '#111827', mode: 'dark' },

  // --- Light Mode ---
  { name: 'Light: Body Text on Background', fg: '#0f172a', bg: '#f8fafc', mode: 'light' },
  { name: 'Light: Body Text on Card', fg: '#0f172a', bg: '#ffffff', mode: 'light' },
  { name: 'Light: Muted Text on Card', fg: '#475569', bg: '#ffffff', mode: 'light' },
  { name: 'Light: VETO Red on Card', fg: '#b91c1c', bg: '#ffffff', mode: 'light' },
  { name: 'Light: ESCALATE Amber on Card', fg: '#b45309', bg: '#ffffff', mode: 'light' },
  { name: 'Light: CLEARED Green on Card', fg: '#047857', bg: '#ffffff', mode: 'light' },
  { name: 'Light: OBSERVED Slate on Card', fg: '#475569', bg: '#ffffff', mode: 'light' },
  { name: 'Light: SYNTHETIC Indigo on Card', fg: '#4338ca', bg: '#ffffff', mode: 'light' },
  { name: 'Light: Accent Blue on Card', fg: '#1d4ed8', bg: '#ffffff', mode: 'light' },
];

export function runContrastVerification(): { allPassed: boolean; results: Array<{ name: string; ratio: number; passed: boolean }> } {
  const results: Array<{ name: string; ratio: number; passed: boolean }> = [];
  let allPassed = true;

  console.log('================================================================');
  console.log(' MERIDIAN DESIGN SYSTEM - WCAG 2.1 AA CONTRAST RATIO AUDIT');
  console.log(' Required minimum contrast ratio: >= 4.5:1 for normal text');
  console.log('================================================================\n');

  for (const pair of TOKEN_PAIRS) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    const passed = ratio >= 4.5;
    if (!passed) allPassed = false;
    results.push({ name: pair.name, ratio, passed });

    const status = passed ? 'PASS' : 'FAIL';
    const indicator = passed ? '✓' : '✗';
    console.log(
      `${indicator} [${status}] ${pair.name.padEnd(38)} | FG: ${pair.fg} BG: ${pair.bg} | Ratio: ${ratio.toFixed(2)}:1`
    );
  }

  console.log('\n----------------------------------------------------------------');
  console.log(allPassed ? 'ALL TOKENS PASS WCAG 2.1 AA (>= 4.5:1)' : 'FAILURES DETECTED');
  console.log('----------------------------------------------------------------\n');

  return { allPassed, results };
}

if (process.argv[1]?.endsWith('check-contrast.ts')) {
  const { allPassed } = runContrastVerification();
  if (!allPassed) {
    process.exit(1);
  }
}
