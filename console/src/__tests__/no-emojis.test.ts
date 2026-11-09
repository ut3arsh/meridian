import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('No Emojis Policy Enforcement (Task 5D)', () => {
  const emojiRegex =
    /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E0}-\u{1F1FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}]/u;

  function scanDirectory(dir: string): Array<{ file: string; line: number; text: string }> {
    const results: Array<{ file: string; line: number; text: string }> = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...scanDirectory(fullPath));
      } else if (
        fullPath.endsWith('.ts') ||
        fullPath.endsWith('.tsx') ||
        fullPath.endsWith('.css') ||
        fullPath.endsWith('.html')
      ) {
        // Exclude the test itself from failing on its own regex definition
        if (fullPath.includes('no-emojis.test.ts')) continue;

        const content = fs.readFileSync(fullPath, 'utf8');
        const lines = content.split('\n');
        lines.forEach((line, index) => {
          if (emojiRegex.test(line)) {
            results.push({
              file: fullPath,
              line: index + 1,
              text: line.trim(),
            });
          }
        });
      }
    }
    return results;
  }

  it('asserts zero emojis exist anywhere in console/src UI code', () => {
    const consoleSrc = path.resolve(process.cwd(), 'src');
    const violations = scanDirectory(consoleSrc);

    expect(
      violations,
      `Found emojis in console UI code:\n${violations
        .map((v) => `  ${v.file}:${v.line} -> ${v.text}`)
        .join('\n')}`
    ).toHaveLength(0);
  });
});
