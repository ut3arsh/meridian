import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { runScenario } from '../src/agent/scenario-runner.js';
import { runPreflight } from '../src/agent/preflight.js';
import { ScenarioDefinition } from '../src/agent/agent-types.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function parseArgs(): { all: boolean; scenarioId?: string; mode: 'replay' | 'live' } {
  const args = process.argv.slice(2);
  let all = false;
  let scenarioId: string | undefined;
  let mode: 'replay' | 'live' = 'replay';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--all') {
      all = true;
    } else if (args[i] === '--scenario' && args[i + 1]) {
      scenarioId = args[i + 1];
      i++;
    } else if (args[i] === '--mode' && args[i + 1]) {
      const m = args[i + 1].toLowerCase();
      if (m === 'live' || m === 'replay') {
        mode = m;
      }
      i++;
    }
  }

  return { all, scenarioId, mode };
}

async function main() {
  const { all, scenarioId, mode } = parseArgs();

  if (!all && !scenarioId) {
    console.error('Usage: npm run agent:run -- --all | --scenario <scenario-id> [--mode replay|live]');
    process.exit(1);
  }

  // Preflight check: reachability of AGENT_API_BASE_URL and key status
  await runPreflight({ requireLlmKey: mode === 'live' });

  const scenariosDir = path.resolve(process.cwd(), 'fixtures/scenarios');
  let targetScenarios: ScenarioDefinition[] = [];

  if (all) {
    const files = fs.readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));
    targetScenarios = files
      .map((f) => JSON.parse(fs.readFileSync(path.join(scenariosDir, f), 'utf8')) as ScenarioDefinition)
      .sort((a, b) => a.id.localeCompare(b.id));
  } else if (scenarioId) {
    const scPath = path.join(scenariosDir, `${scenarioId}.json`);
    if (!fs.existsSync(scPath)) {
      console.error(`Error: Scenario file not found: fixtures/scenarios/${scenarioId}.json`);
      process.exit(1);
    }
    targetScenarios = [JSON.parse(fs.readFileSync(scPath, 'utf8')) as ScenarioDefinition];
  }

  // In replay mode, check if recording exists for each scenario
  if (mode === 'replay') {
    for (const sc of targetScenarios) {
      const recordingPath = path.resolve(process.cwd(), `fixtures/llm-recordings/${sc.id}.json`);
      if (!fs.existsSync(recordingPath)) {
        console.error(`\n[ERROR] Recording not found for scenario '${sc.id}' at:`);
        console.error(`  fixtures/llm-recordings/${sc.id}.json`);
        console.error('\nTo record this scenario with a live model, ensure LLM_API_KEY is configured and run:');
        console.error(`  npm run agent:record -- --scenario ${sc.id}`);
        process.exit(1);
      }
    }
  }

  console.log('================================================================================');
  console.log(`RUNNING BILLING AGENT SCENARIOS (${targetScenarios.length} scenarios)`);
  console.log(`Mode: ${mode.toUpperCase()}`);
  console.log('================================================================================\n');

  try {
    const summaryTable: Array<{
      Scenario: string;
      Run: number;
      Mode: string;
      Replayed: boolean;
      Provider: string;
      Model: string;
      Status: string;
      Outcome: string;
      Reasons: string;
      Attempts: string;
      'Error Message': string;
      'Expect Matched': string;
    }> = [];

    let allMatched = true;

    for (const scenario of targetScenarios) {
      const results = await runScenario(scenario, {
        mode,
        baseUrl: process.env.AGENT_API_BASE_URL || 'http://127.0.0.1:3000',
        adminApiKey: process.env.ADMIN_API_KEY,
      });

      for (const r of results) {
        if (!r.expectMatched) allMatched = false;
        summaryTable.push({
          Scenario: scenario.id,
          Run: r.runIndex + 1,
          Mode: r.mode,
          Replayed: r.replayed,
          Provider: r.provider,
          Model: r.model,
          Status: r.status,
          Outcome: r.outcomeStatus || 'N/A',
          Reasons: (r.reasons || []).join(', ') || '(none)',
          Attempts:
            (r.attempts || [])
              .map((a) => (a.httpStatus ? `${a.provider}:${a.httpStatus}` : `${a.provider}:${a.errorKind}`))
              .join(', ') || '-',
          'Error Message': r.errorMessage ? r.errorMessage.substring(0, 50) : '-',
          'Expect Matched': r.expectMatched ? 'YES' : 'NO',
        });
      }
    }

    console.table(summaryTable);

    if (allMatched) {
      console.log('✔ All scenario runs matched expected outcome!\n');
    } else {
      console.log('✖ One or more runs did not match expected outcome.\n');
    }
  } catch (err) {
    console.error('Fatal scenario execution error:', err);
    process.exit(1);
  }
}

main();
