import { fetch } from 'undici';

export interface PreflightOptions {
  requireLlmKey?: boolean;
}

export async function runPreflight(options?: PreflightOptions): Promise<void> {
  console.log('--- Preflight Checks ---');
  const agentKeySet = !!(process.env.AGENT_API_KEY && process.env.AGENT_API_KEY.trim().length > 0);
  const adminKeySet = !!(process.env.ADMIN_API_KEY && process.env.ADMIN_API_KEY.trim().length > 0);

  console.log(`AGENT_API_KEY: ${agentKeySet ? 'set' : 'not set'}`);
  console.log(`ADMIN_API_KEY: ${adminKeySet ? 'set' : 'not set'}`);

  if (options?.requireLlmKey) {
    const llmKeySet = !!(
      (process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim().length > 0) ||
      (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0)
    );
    console.log(`LLM_API_KEY: ${llmKeySet ? 'set' : 'not set'}`);
    if (!llmKeySet) {
      console.error('\n[PREFLIGHT FAILED] LLM_API_KEY is not configured in .env.');
      console.error('You cannot make live LLM calls unless LLM_API_KEY is set.\n');
      process.exit(1);
    }
  }

  if (!agentKeySet || !adminKeySet) {
    console.error('\n[PREFLIGHT FAILED] AGENT_API_KEY and ADMIN_API_KEY must both be set.');
    console.error('Please configure them in .env before running agent commands.\n');
    process.exit(1);
  }

  const baseUrl = (process.env.AGENT_API_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  console.log(`Checking AGENT_API_BASE_URL reachability at: ${baseUrl}/api/health ...`);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`Endpoint returned HTTP ${res.status}`);
    }
    console.log(`AGENT_API_BASE_URL is reachable (HTTP ${res.status}).\n------------------------\n`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\n[PREFLIGHT FAILED] AGENT_API_BASE_URL is not reachable at ${baseUrl}/api/health.`);
    console.error(`Error: ${msg}`);
    console.error('Please ensure the Meridian server is running (e.g. `npm run dev`) before starting the agent.\n');
    process.exit(1);
  }
}
