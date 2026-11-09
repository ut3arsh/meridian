import { execSync } from 'node:child_process';

const PATTERNS = [
  'gsk_',
  'AIza',
  'sk-',
  '-----BEGIN',
  'mka_',
];

interface Finding {
  commit: string;
  path: string;
  pattern: string;
}

function runGit(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  } catch (err: any) {
    return err.stdout ? String(err.stdout) : '';
  }
}

function scan() {
  console.log('=== MERIDIAN GIT HISTORY SCAN ===');
  console.log('Scanning all commits in git rev-list --all for key patterns...');
  console.log('Reporting COMMIT and PATH only (zero values reported).\n');

  const findings: Finding[] = [];
  const seen = new Set<string>();

  // 1. Scan for specific string prefixes
  for (const pat of PATTERNS) {
    const logOutput = runGit(`git log --all -S "${pat}" --name-only --oneline`);
    const lines = logOutput.split('\n');
    let currentCommit = '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^[0-9a-f]{7,40}\s/.test(line)) {
        currentCommit = line.split(' ')[0];
      } else if (currentCommit && !line.includes(' ')) {
        const filePath = line;
        const key = `${currentCommit}:${filePath}:${pat}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({ commit: currentCommit, path: filePath, pattern: pat });
        }
      }
    }
  }

  // 2. Scan for .env assignments with values in committed files
  const envAssignOutput = runGit(`git log --all -G "^[A-Z0-9_]+=[^#\\s]+" --name-only --oneline`);
  const envLines = envAssignOutput.split('\n');
  let currentCommit = '';
  for (const rawLine of envLines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^[0-9a-f]{7,40}\s/.test(line)) {
      currentCommit = line.split(' ')[0];
    } else if (currentCommit && !line.includes(' ')) {
      const filePath = line;
      if (filePath !== '.env.example' && !filePath.endsWith('.md')) {
        const key = `${currentCommit}:${filePath}:env_assignment`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({ commit: currentCommit, path: filePath, pattern: 'env_assignment' });
        }
      }
    }
  }

  console.log(`Scan completed. Total unique occurrences found: ${findings.length}\n`);
  if (findings.length === 0) {
    console.log('Zero key patterns or sensitive assignments detected in history.');
  } else {
    console.log('| Commit  | Pattern        | File Path |');
    console.log('| :------ | :------------- | :-------- |');
    for (const f of findings) {
      console.log(`| ${f.commit.padEnd(7)} | ${f.pattern.padEnd(14)} | ${f.path} |`);
    }
  }
}

scan();
