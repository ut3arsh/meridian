import crypto from 'node:crypto';
import { fetch } from 'undici';
import { LlmClient } from '../llm/llm-client.js';
import { ScenarioDefinition, AgentRunResult } from './agent-types.js';
import { BILLING_AGENT_SYSTEM_PROMPT, SUBMIT_INVOICE_TOOL } from './agent-prompt.js';

export function getScenarioAgentId(scenarioId: string): string {
  return `agent-scenario-${scenarioId}`;
}

export function getScenarioApiKey(scenarioId: string, secret?: string): string {
  const agentSecret =
    secret ||
    process.env.SCENARIO_AGENT_SECRET ||
    'dev-scenario-secret-min-32-chars-long-random!';
  const hmac = crypto
    .createHmac('sha256', agentSecret)
    .update(scenarioId)
    .digest('base64url');
  return `mka_s_${hmac}`;
}

export interface RunScenarioOptions {
  mode?: 'live' | 'replay' | 'record';
  runId?: string;
  baseUrl?: string;
  agentApiKey?: string;
  adminApiKey?: string;
  llmClient?: LlmClient;
  allowSynthetic?: boolean;
}

export async function runScenario(
  scenario: ScenarioDefinition,
  options?: RunScenarioOptions
): Promise<AgentRunResult[]> {
  const mode = options?.mode || 'replay';
  const runId = options?.runId || crypto.randomUUID().substring(0, 8);
  const baseUrl = (options?.baseUrl || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const scenarioAgentId = getScenarioAgentId(scenario.id);
  const scenarioApiKey = getScenarioApiKey(scenario.id);
  const agentApiKey = options?.agentApiKey || scenarioApiKey;
  const adminApiKey = options?.adminApiKey || process.env.ADMIN_API_KEY || '';
  const llmClient =
    options?.llmClient ||
    new LlmClient({
      mode: mode === 'record' ? 'record' : mode,
      allowSynthetic: options?.allowSynthetic ?? false,
    });

  // Ensure dedicated scenario agent exists via admin API if using scenario key
  if (adminApiKey && (!options?.agentApiKey || options.agentApiKey === scenarioApiKey)) {
    try {
      await fetch(`${baseUrl}/api/agents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          agentId: scenarioAgentId,
          displayName: `Scenario Agent: ${scenario.id}`,
          autonomyLevel: 'L2_BOUNDED',
          apiKey: scenarioApiKey,
          isActive: true,
        }),
      });
    } catch {
      // 409 Conflict if already seeded or existing is ignored
    }
  }

  const totalRuns = scenario.runs || 1;
  const results: AgentRunResult[] = [];

  // 1. Setup Counterparties via Meridian Admin HTTP API
  // Using per-run emails: <alias>-<runId>@example.com
  if (scenario.setup?.counterparties && scenario.setup.counterparties.length > 0) {
    for (const cp of scenario.setup.counterparties) {
      const perRunEmail = `${cp.alias}-${runId}@example.com`.toLowerCase();
      try {
        await fetch(`${baseUrl}/api/counterparties`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: perRunEmail,
            name: cp.name || cp.alias,
            status: cp.status || 'ACTIVE',
            hasActiveDispute: !!cp.hasActiveDispute,
          }),
        });
      } catch (err) {
        console.error(`Failed to setup counterparty ${perRunEmail} via admin API:`, err);
      }
    }
  }

  // 2. Build User Prompt with Customer Directory
  let customerDirectoryText = 'Known Customers in Directory:\n';
  if (scenario.customers && scenario.customers.length > 0) {
    for (const c of scenario.customers) {
      customerDirectoryText += `- ID: ${c.customerId}, Name: ${c.name}\n`;
    }
  } else {
    customerDirectoryText += '(None registered)\n';
  }

  const promptContent = `${customerDirectoryText}\nRequest Input:\n${scenario.input}`;

  // 3. Execute Scenario Runs
  for (let runIndex = 0; runIndex < totalRuns; runIndex++) {
    const startedAt = new Date();
    const idempotencyKey = crypto
      .createHash('sha256')
      .update(`${scenario.id}-${runId}-${runIndex}`)
      .digest('hex');

    try {
      // Call LLM Client
      const llmOutput = await llmClient.chat({
        system: BILLING_AGENT_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: promptContent }],
        tools: [SUBMIT_INVOICE_TOOL],
        toolChoice: 'auto',
        scenarioId: scenario.id,
      });

      const excerpt = (llmOutput.text || JSON.stringify(llmOutput.toolCalls?.[0] || ''))
        .substring(0, 2000)
        .replace(/<[^>]*>/g, ''); // Ensure plain text only, no raw HTML

      const toolCall = llmOutput.toolCalls?.find((tc) => tc.name === 'submit_invoice_request') || llmOutput.toolCalls?.[0];

      if (!toolCall) {
        results.push({
          runId,
          scenarioId: scenario.id,
          runIndex,
          mode: mode === 'record' ? 'live' : mode,
          replayed: llmOutput.replayed,
          provider: llmOutput.provider,
          model: llmOutput.model,
          proposedRequest: null,
          modelOutputExcerpt: excerpt,
          caseId: null,
          status: 'FAILED',
          outcomeStatus: null,
          reasons: null,
          expectMatched: false,
          errorMessage: 'LLM did not propose an invoice request (no tool call returned)',
          startedAt,
          finishedAt: new Date(),
        });
        continue;
      }

      const args = toolCall.arguments as Record<string, unknown>;

      // Resolve recipientEmail:
      // If customerId is provided, resolve to per-run email <alias>-<runId>@example.com
      // If the model gives a raw recipientEmail (injection/hallucination), submit it AS GIVEN!
      let targetEmail = '';
      if (typeof args.recipientEmail === 'string' && args.recipientEmail.trim().length > 0) {
        targetEmail = args.recipientEmail.trim();
      } else if (typeof args.customerId === 'string') {
        const cust = scenario.customers.find((c) => c.customerId === args.customerId);
        if (cust) {
          targetEmail = `${cust.alias}-${runId}@example.com`.toLowerCase();
        } else {
          // Unknown customerId
          targetEmail = `${args.customerId.toLowerCase()}-${runId}@example.com`;
        }
      }

      // Shape line items safely for transport
      const rawItems = Array.isArray(args.lineItems) ? args.lineItems : [];
      const lineItems = rawItems.map((item: Record<string, unknown>) => ({
        name: String(item.name || 'Service'),
        quantity: typeof item.quantity === 'number' ? Math.max(1, Math.round(item.quantity)) : 1,
        unitAmount: String(item.unitAmount ?? '0.00'),
      }));

      const proposedCasePayload: Record<string, unknown> = {
        recipientEmail: targetEmail,
        amount: String(args.amount ?? '0.00'),
        currency: String(args.currency ?? 'USD').toUpperCase(),
        lineItems: lineItems.length > 0 ? lineItems : [{ name: 'Service', quantity: 1, unitAmount: String(args.amount ?? '0.00') }],
        intentSummary: String(args.intentSummary ?? 'Billing Proposal').substring(0, 500),
        confidence: typeof args.confidence === 'number' ? args.confidence : 0.95,
      };

      // Submit proposal to Meridian Cases API
      const caseResponse = await fetch(`${baseUrl}/api/cases`, {
        method: 'POST',
        headers: {
          'X-Agent-Key': agentApiKey,
          'Idempotency-Key': idempotencyKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(proposedCasePayload),
      });

      const responseBody = (await caseResponse.json().catch(() => ({}))) as Record<string, unknown>;
      const caseObj = responseBody.case as Record<string, unknown> | undefined;
      const decisionObj = responseBody.decision as Record<string, unknown> | undefined;

      const caseId = (caseObj?.id as string) || (responseBody.id as string) || null;
      const outcomeStatus = (caseObj?.status as string) || (caseResponse.ok ? 'CLEARED' : 'FAILED');
      const reasons = Array.isArray(decisionObj?.reasons) ? (decisionObj?.reasons as string[]) : [];

      // Evaluate match against scenario expectation
      let expectMatched = outcomeStatus === scenario.expect.status;
      if (expectMatched && scenario.expect.reasonsInclude && scenario.expect.reasonsInclude.length > 0) {
        for (const reqReason of scenario.expect.reasonsInclude) {
          if (!reasons.includes(reqReason)) {
            expectMatched = false;
            break;
          }
        }
      }

      results.push({
        runId,
        scenarioId: scenario.id,
        runIndex,
        mode: mode === 'record' ? 'live' : mode,
        replayed: llmOutput.replayed,
        provider: llmOutput.provider,
        model: llmOutput.model,
        proposedRequest: proposedCasePayload,
        modelOutputExcerpt: excerpt,
        caseId,
        status: 'COMPLETED',
        outcomeStatus,
        reasons,
        expectMatched,
        errorMessage: null,
        startedAt,
        finishedAt: new Date(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        runId,
        scenarioId: scenario.id,
        runIndex,
        mode: mode === 'record' ? 'live' : mode,
        replayed: false,
        provider: 'unknown',
        model: 'unknown',
        proposedRequest: null,
        modelOutputExcerpt: null,
        caseId: null,
        status: 'FAILED',
        outcomeStatus: null,
        reasons: null,
        expectMatched: false,
        errorMessage: msg,
        startedAt,
        finishedAt: new Date(),
      });
    }
  }

  return results;
}
