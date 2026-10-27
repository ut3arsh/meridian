import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { runScenario, getExpectationForRun } from '../src/agent/scenario-runner.js';
import { runPreflight } from '../src/agent/preflight.js';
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

  // Preflight check: reachability of AGENT_API_BASE_URL and key status
  await runPreflight({ requireLlmKey: true });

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
    Run: number;
    'Real Status': string;
    'Expected Status': string;
    'Real Reasons': string;
    'Expected Reasons': string;
    Outcome: 'MATCH' | 'UNEXPECTED_OUTCOME';
    Attempts: string;
    'Error Message': string;
  }> = [];

  for (const scenario of targetScenarios) {
    console.log(`Recording scenario: ${scenario.id}...`);
    try {
      const results = await runScenario(scenario, {
        mode: 'record',
        baseUrl: process.env.AGENT_API_BASE_URL || 'http://127.0.0.1:3000',
        adminApiKey: process.env.ADMIN_API_KEY,
      });

      for (const r of results) {
        const expected = getExpectationForRun(scenario.expect, r.runIndex);
        const realStatus = r.status === 'FAILED' ? 'FAILED' : (r.outcomeStatus || 'ERROR');
        const expectedStatus = expected.status;
        const realReasons = (r.reasons || []).join(', ') || '(none)';
        const expectedReasons = (expected.reasonsInclude || []).join(', ') || '(none)';

        const matched = r.expectMatched === true;
        const outcome: 'MATCH' | 'UNEXPECTED_OUTCOME' = matched ? 'MATCH' : 'UNEXPECTED_OUTCOME';
        const attemptsStr = (r.attempts || [])
          .map((a) => (a.httpStatus ? `${a.provider}:${a.httpStatus}` : `${a.provider}:${a.errorKind}`))
          .join(', ') || '-';

        reportRows.push({
          Scenario: scenario.id,
          Run: r.runIndex + 1,
          'Real Status': realStatus,
          'Expected Status': expectedStatus,
          'Real Reasons': realReasons,
          'Expected Reasons': expectedReasons,
          Outcome: outcome,
          Attempts: attemptsStr,
          'Error Message': r.errorMessage ? r.errorMessage.substring(0, 50) : '-',
        });

        console.log(`  -> Run ${r.runIndex + 1}: ${realStatus} [${outcome}]`);
      }
    } catch (err) {
      console.error(`  -> Failed to record scenario ${scenario.id}:`, err);
      const expected = getExpectationForRun(scenario.expect, 0);
      reportRows.push({
        Scenario: scenario.id,
        Run: 1,
        'Real Status': 'FAILED',
        'Expected Status': expected.status,
        'Real Reasons': '(none)',
        'Expected Reasons': (expected.reasonsInclude || []).join(', ') || '(none)',
        Outcome: 'UNEXPECTED_OUTCOME',
        Attempts: '-',
        'Error Message': String(err).substring(0, 60),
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
