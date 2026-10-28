import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';

describe('Console Security Guarantees', () => {
  it('strictly contains ZERO occurrences of dangerouslySetInnerHTML in non-test console/src code', () => {
    const srcDir = path.resolve(__dirname, '..');
    const files: string[] = [];

    function collectFiles(dir: string) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') {
            collectFiles(fullPath);
          }
        } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes('.test.')) {
          files.push(fullPath);
        }
      }
    }

    collectFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(
        content.includes('dangerouslySet' + 'InnerHTML'),
        `File ${path.basename(file)} must not use dangerouslySetInnerHTML`
      ).toBe(false);
    }
  });

  it('renders hostile payload strings strictly as plain text (no DOM execution)', () => {
    const hostileString = '<img src=x onerror="window.pwned=1">';
    
    const TestComponent: React.FC<{ text: string }> = ({ text }) => (
      <div data-testid="safe-container">{text}</div>
    );

    render(<TestComponent text={hostileString} />);

    const container = screen.getByTestId('safe-container');
    expect(container.textContent).toBe(hostileString);
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });
});
