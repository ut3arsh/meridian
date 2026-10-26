import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Trust Boundary: Billing Agent Import Isolation', () => {
  const forbiddenKeywords = [
    '/services',
    '../services',
    '/db',
    '../db',
    '/paypal',
    '../paypal',
    '/tokens',
    '../tokens',
    '/policy',
    '../policy',
  ];

  function getFiles(dir: string): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...getFiles(fullPath));
      } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.js'))) {
        files.push(fullPath);
      }
    }
    return files;
  }

  it('scans all files under src/agent/** and fails on any forbidden import', () => {
    const agentDir = path.resolve(process.cwd(), 'src/agent');
    expect(fs.existsSync(agentDir)).toBe(true);

    const files = getFiles(agentDir);
    expect(files.length).toBeGreaterThan(0);

    const violations: Array<{ file: string; line: string }> = [];

    const importRegex = /(?:import|export)\s+.*?from\s+['"](.*?)['"]/g;
    const requireRegex = /require\(['"](.*?)['"]\)/g;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');

      for (const line of lines) {
        let match: RegExpExecArray | null;

        while ((match = importRegex.exec(line)) !== null) {
          const importPath = match[1];
          for (const forbidden of forbiddenKeywords) {
            if (importPath.includes(forbidden)) {
              violations.push({ file: path.relative(process.cwd(), file), line: line.trim() });
            }
          }
        }

        while ((match = requireRegex.exec(line)) !== null) {
          const requirePath = match[1];
          for (const forbidden of forbiddenKeywords) {
            if (requirePath.includes(forbidden)) {
              violations.push({ file: path.relative(process.cwd(), file), line: line.trim() });
            }
          }
        }
      }
    }

    expect(
      violations,
      `Trust boundary violated! Found forbidden imports under src/agent/:\n${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  });

  it('verifies billing agent never sees paypal credentials or database directly', () => {
    const agentDir = path.resolve(process.cwd(), 'src/agent');
    const files = getFiles(agentDir);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('PAYPAL_CLIENT_ID');
      expect(content).not.toContain('PAYPAL_CLIENT_SECRET');
      expect(content).not.toContain('PAYPAL_WEBHOOK_ID');
      expect(content).not.toContain('DATABASE_URL');
      expect(content).not.toContain('@prisma/client');
    }
  });
});
