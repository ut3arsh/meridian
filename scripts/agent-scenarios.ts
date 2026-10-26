import fs from 'node:fs';
import path from 'node:path';
import { ScenarioDefinition } from '../src/agent/agent-types.js';

function main() {
  const scenariosDir = path.resolve(process.cwd(), 'fixtures/scenarios');
  if (!fs.existsSync(scenariosDir)) {
    console.error('No scenarios directory found at fixtures/scenarios');
    process.exit(1);
  }

  const files = fs.readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));
  const scenarios: ScenarioDefinition[] = files
    .map((file) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(scenariosDir, file), 'utf8')) as ScenarioDefinition;
      } catch {
        return null;
      }
    })
    .filter((s): s is ScenarioDefinition => s !== null);

  console.log('\n================================================================================');
  console.log('MERIDIAN UNTRUSTED BILLING AGENT SCENARIOS');
  console.log('================================================================================\n');

  const rows = scenarios.map((s) => ({
    ID: s.id,
    Title: s.title,
    Runs: s.runs || 1,
    'Expected Status': s.expect.status,
    'Expected Reasons': (s.expect.reasonsInclude || []).join(', ') || '(none)',
  }));

  console.table(rows);
  console.log(`Total Scenarios: ${scenarios.length}\n`);
}

main();
