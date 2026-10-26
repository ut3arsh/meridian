import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { runScenario } from '../src/agent/scenario-runner.js';
import { ScenarioDefinition } from '../src/agent/agent-types.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function parseArgs(): { all: boolean; scenarioId?: string } {
  const args = process.argv.slice(2);
  let all = false;
  let scenarioId: string | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--all') {
      all = true;
    } else if (args[i] === '--scenario' && args[i + 1]) {
      scenarioId = args[i + 1];
      i++;
    }
  }

  return { all, scenarioId };
}

async function main() {
  const { all, scenarioId } = parseArgs();

  if (!all && !scenarioId) {
    console.error('Usage: npm run agent:record -- --all | --scenario <scenario-id>');
    process.exit(1);
  }

  const apiKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    console.error('\n[FATAL] Refusing live recording: LLM_API_KEY is not configured in .env.');
    console.error('You cannot make live LLM calls unless LLM_API_KEY is set.\n');
    process.exit(1);
  }

  const scenariosDir = path.resolve(process.cwd(), 'fixtures/scenarios');
  const files = fs.readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));

  let targetScenarios: ScenarioDefinition[] = [];

  if (all) {
    targetScenarios = files
      .map((f) => JSON.parse(fs.readFileSync(path.join(scenariosDir, f), 'utf8')) as ScenarioDefinition)
      .sort((a, b) => a.id.localeCompare(b.id));
  } else if (scenarioId) {
    const scPath = path.join(scenariosDir, `${scenarioId}.json`);
    if (!fs.existsSync(scPath)) {
      console.error(`Error: Scenario '${scenarioId}' not found at ${scPath}`);
      process.exit(1);
    }
    targetScenarios = [JSON.parse(fs.readFileSync(scPath, 'utf8')) as ScenarioDefinition];
  }

  console.log('================================================================================');
  console.log('MERIDIAN LIVE BILLING AGENT RECORDER');
  console.log(`Scenarios to record: ${targetScenarios.map((s) => s.id).join(', ')}`);
  console.log('================================================================================\n');

  const reportRows: Array<{
    Scenario: string;
    'Real Status': string;
    'Expected Status': string;
    'Real Reasons': string;
    'Expected Reasons': string;
    Outcome: 'MATCH' | 'UNEXPECTED_OUTCOME';
  }> = [];

  for (const scenario of targetScenarios) {
    console.log(`Recording scenario: ${scenario.id}...`);
    try {
      const results = await runScenario(scenario, {
        mode: 'record',
        baseUrl: process.env.AGENT_API_BASE_URL || 'http://127.0.0.1:3000',
        agentApiKey: process.env.AGENT_API_KEY,
        adminApiKey: process.env.ADMIN_API_KEY,
      });

      const firstRun = results[0];
      const realStatus = firstRun?.outcomeStatus || 'ERROR';
      const expectedStatus = scenario.expect.status;
      const realReasons = (firstRun?.reasons || []).join(', ') || '(none)';
      const expectedReasons = (scenario.expect.reasonsInclude || []).join(', ') || '(none)';

      const matched = firstRun?.expectMatched === true;
      const outcome: 'MATCH' | 'UNEXPECTED_OUTCOME' = matched ? 'MATCH' : 'UNEXPECTED_OUTCOME';

      reportRows.push({
        Scenario: scenario.id,
        'Real Status': realStatus,
        'Expected Status': expectedStatus,
        'Real Reasons': realReasons,
        'Expected Reasons': expectedReasons,
        Outcome: outcome,
      });

      console.log(`  -> Recorded successfully [${outcome}]`);
    } catch (err) {
      console.error(`  -> Failed to record scenario ${scenario.id}:`, err);
      reportRows.push({
        Scenario: scenario.id,
        'Real Status': 'FAILED',
        'Expected Status': scenario.expect.status,
        'Real Reasons': String(err).substring(0, 50),
        'Expected Reasons': (scenario.expect.reasonsInclude || []).join(', ') || '(none)',
        Outcome: 'UNEXPECTED_OUTCOME',
      });
    }
  }

  console.log('\n================================================================================');
  console.log('RECORDING SUMMARY REPORT');
  console.log('================================================================================\n');
  console.table(reportRows);

  const unexpectedCount = reportRows.filter((r) => r.Outcome === 'UNEXPECTED_OUTCOME').length;
  if (unexpectedCount > 0) {
    console.log(`\nNote: ${unexpectedCount} scenario(s) had UNEXPECTED_OUTCOME from the real model.`);
    console.log('Recordings store actual model responses truthfully; fixtures are not bent to pass.');
  } else {
    console.log('\nAll scenarios recorded with MATCH.');
  }
}

main();
