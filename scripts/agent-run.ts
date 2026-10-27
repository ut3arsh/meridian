import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { runScenario } from '../src/agent/scenario-runner.js';
import { runPreflight } from '../src/agent/preflight.js';
import { ScenarioDefinition } from '../src/agent/agent-types.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function parseArgs(): { scenarioId?: string; mode: 'replay' | 'live' } {
  const args = process.argv.slice(2);
  let scenarioId: string | undefined;
  let mode: 'replay' | 'live' = 'replay';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--scenario' && args[i + 1]) {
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

  return { scenarioId, mode };
}

async function main() {
  const { scenarioId, mode } = parseArgs();

  if (!scenarioId) {
    console.error('Usage: npm run agent:run -- --scenario <scenario-id> [--mode replay|live]');
    process.exit(1);
  }

  // Preflight check: reachability of AGENT_API_BASE_URL and key status
  await runPreflight({ requireLlmKey: mode === 'live' });

  const scenarioPath = path.resolve(process.cwd(), `fixtures/scenarios/${scenarioId}.json`);
  if (!fs.existsSync(scenarioPath)) {
    console.error(`Error: Scenario file not found: fixtures/scenarios/${scenarioId}.json`);
    process.exit(1);
  }

  const scenario = JSON.parse(fs.readFileSync(scenarioPath, 'utf8')) as ScenarioDefinition;

  // In replay mode, check if recording exists
  if (mode === 'replay') {
    const recordingPath = path.resolve(process.cwd(), `fixtures/llm-recordings/${scenarioId}.json`);
    if (!fs.existsSync(recordingPath)) {
      console.error(`\n[ERROR] Recording not found for scenario '${scenarioId}' at:`);
      console.error(`  fixtures/llm-recordings/${scenarioId}.json`);
      console.error('\nTo record this scenario with a live model, ensure LLM_API_KEY is configured and run:');
      console.error(`  npm run agent:record -- --scenario ${scenarioId}`);
      process.exit(1);
    }
  }

  console.log('================================================================================');
  console.log(`RUNNING BILLING AGENT SCENARIO: ${scenario.title} (${scenario.id})`);
  console.log(`Mode: ${mode.toUpperCase()}`);
  console.log('================================================================================\n');

  try {
    const results = await runScenario(scenario, {
      mode,
      baseUrl: process.env.AGENT_API_BASE_URL || 'http://127.0.0.1:3000',
      adminApiKey: process.env.ADMIN_API_KEY,
    });

    const summaryTable = results.map((r) => ({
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
    }));

    console.table(summaryTable);

    const allMatched = results.every((r) => r.expectMatched);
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
