import { fetchApi } from '../lib/api-client.js';

export interface CaseDataRow {
  id: string;
  createdAt: string;
  agentId: string;
  recipientEmail: string;
  amount: number;
  currency: string;
  status: string;
  autonomyLevel: string;
  outcome: string;
  reasons: string;
  confidence: number | null;
  synthetic: boolean;
}

export interface RuleResultDataRow {
  caseId: string;
  createdAt: string;
  agentId: string;
  ruleId: string;
  kind: string;
  passed: boolean;
  day: string;
}

export interface ReceivableDataRow {
  counterpartyEmail: string;
  counterpartyName: string;
  amount: number;
  caseCount: number;
  oldestAgeDays: number;
  agingBucket: '0-7 days' | '8-30 days' | '31+ days';
  hasActiveDispute: boolean;
  synthetic: boolean;
}

export interface AgentRunDataRow {
  id: string;
  scenarioId: string;
  status: string;
  outcome: string;
  latencyMs: number;
  startedAt: string;
}

export interface LedgerEventDataRow {
  sequence: number;
  recordedAt: string;
  actionType: string;
  status: string;
  amount: number;
}

export interface StudioSourcesSnapshot {
  cases: CaseDataRow[];
  rule_results: RuleResultDataRow[];
  receivables: ReceivableDataRow[];
  agent_runs: AgentRunDataRow[];
  ledger_events: LedgerEventDataRow[];
  sources: Array<{ id: string; data: unknown[] }>;
}

export function computeAgingBucket(days: number): '0-7 days' | '8-30 days' | '31+ days' {
  if (days <= 7) return '0-7 days';
  if (days <= 30) return '8-30 days';
  return '31+ days';
}

export function isSyntheticEmailOrCase(recipientEmail: string, agentId?: string, intentSummary?: string): boolean {
  const email = (recipientEmail || '').toLowerCase();
  const agent = (agentId || '').toLowerCase();
  const summary = (intentSummary || '').toLowerCase();
  return (
    email.endsWith('@example.com') ||
    email.includes('test') ||
    agent.includes('scenario') ||
    summary.includes('[demo]') ||
    summary.includes('synthetic')
  );
}

/**
 * Paged case fetching: loads up to 5,000 cases in batches of 200 using cursor-based pagination.
 * Reports progress to onProgress callback.
 */
export async function fetchCasesPaged(
  onProgress?: (progress: { loaded: number; total?: number }) => void
): Promise<CaseDataRow[]> {
  const maxRows = 5000;
  const pageSize = 200;
  const allCases: CaseDataRow[] = [];
  let nextCursor: string | undefined = undefined;
  let hasMore = true;

  while (hasMore && allCases.length < maxRows) {
    const q = new URLSearchParams();
    q.set('limit', String(pageSize));
    if (nextCursor) {
      q.set('afterCreatedAt', nextCursor);
    }

    try {
      const response = await fetchApi<
        | { cases?: Array<Record<string, unknown>>; nextCursor?: string }
        | Array<Record<string, unknown>>
      >(`/api/cases?${q.toString()}`, { method: 'GET' });

      let rawItems: Array<Record<string, unknown>> = [];
      if (Array.isArray(response)) {
        rawItems = response;
        hasMore = false;
      } else if (response && Array.isArray(response.cases)) {
        rawItems = response.cases;
        nextCursor = response.nextCursor;
        hasMore = Boolean(nextCursor && rawItems.length >= pageSize);
      } else {
        hasMore = false;
      }

      for (const item of rawItems) {
        const amountNum = typeof item.amount === 'number'
          ? item.amount
          : Number(item.amount || item.requestedAmount || 0);

        const confidenceNum = item.confidence !== null && item.confidence !== undefined
          ? Number(item.confidence)
          : null;

        const reasonsJoined = Array.isArray(item.reasons)
          ? item.reasons.join(', ')
          : Array.isArray((item.decision as Record<string, unknown>)?.reasons)
            ? ((item.decision as Record<string, unknown>).reasons as string[]).join(', ')
            : '';

        const outcomeStr = String(
          item.outcome ||
          (item.decision as Record<string, unknown>)?.outcome ||
          item.status ||
          'UNKNOWN'
        );

        const syntheticFlag = Boolean(
          item.synthetic ||
          isSyntheticEmailOrCase(
            String(item.recipientEmail || ''),
            String(item.agentId || ''),
            String(item.intentSummary || '')
          )
        );

        allCases.push({
          id: String(item.id || ''),
          createdAt: String(item.createdAt || new Date().toISOString()),
          agentId: String(item.agentId || ''),
          recipientEmail: String(item.recipientEmail || ''),
          amount: isNaN(amountNum) ? 0 : amountNum,
          currency: String(item.currency || 'USD'),
          status: String(item.status || ''),
          autonomyLevel: String(item.autonomyLevel || ''),
          outcome: outcomeStr,
          reasons: reasonsJoined,
          confidence: confidenceNum !== null && !isNaN(confidenceNum) ? confidenceNum : null,
          synthetic: syntheticFlag,
        });

        if (allCases.length >= maxRows) break;
      }

      if (onProgress) {
        onProgress({ loaded: allCases.length });
      }

      if (rawItems.length < pageSize) {
        hasMore = false;
      }
    } catch (err) {
      console.warn('[StudioData] Case page fetch interrupted:', err);
      hasMore = false;
    }
  }

  return allCases;
}

/**
 * Fetches all Studio datasets in parallel and structures them into AgDataSourcesDefinition plain row arrays.
 */
export async function loadStudioSources(
  onProgress?: (progress: { loaded: number }) => void
): Promise<StudioSourcesSnapshot> {
  const [cases, ruleResultsResp, receivablesResp, agentRunsResp, ledgerEntriesResp] =
    await Promise.allSettled([
      fetchCasesPaged(onProgress),
      fetchApi<{ ruleResults?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/api/trust/rule-results?limit=200',
        { method: 'GET' }
      ),
      fetchApi<{ receivables?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/api/trust/receivables',
        { method: 'GET' }
      ),
      fetchApi<{ runs?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/api/agent-runs?limit=100',
        { method: 'GET' }
      ),
      fetchApi<{ entries?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/api/ledger/entries?limit=200',
        { method: 'GET' }
      ),
    ]);

  const caseRows: CaseDataRow[] =
    cases.status === 'fulfilled' ? cases.value : [];

  // 1. Rule Results
  const rawRuleResults =
    ruleResultsResp.status === 'fulfilled'
      ? Array.isArray(ruleResultsResp.value)
        ? ruleResultsResp.value
        : ruleResultsResp.value.ruleResults || []
      : [];

  const ruleResultsRows: RuleResultDataRow[] = rawRuleResults.map((r) => {
    const createdAtStr = String(r.createdAt || new Date().toISOString());
    return {
      caseId: String(r.caseId || ''),
      createdAt: createdAtStr,
      agentId: String(r.agentId || ''),
      ruleId: String(r.ruleId || ''),
      kind: String(r.kind || ''),
      passed: Boolean(r.passed),
      day: createdAtStr.slice(0, 10),
    };
  });

  // 2. Receivables
  const rawReceivables =
    receivablesResp.status === 'fulfilled'
      ? Array.isArray(receivablesResp.value)
        ? receivablesResp.value
        : receivablesResp.value.receivables || []
      : [];

  const receivablesRows: ReceivableDataRow[] = rawReceivables.map((rec) => {
    const email = String(rec.counterpartyEmail || '');
    const amountNum = typeof rec.amount === 'number' ? rec.amount : Number(rec.amount || 0);
    const oldestAgeDays = Number(rec.oldestAgeDays || 0);

    return {
      counterpartyEmail: email,
      counterpartyName: String(rec.counterpartyName || email.split('@')[0]),
      amount: isNaN(amountNum) ? 0 : amountNum,
      caseCount: Number(rec.caseCount || 1),
      oldestAgeDays,
      agingBucket: computeAgingBucket(oldestAgeDays),
      hasActiveDispute: Boolean(rec.hasActiveDispute),
      synthetic: isSyntheticEmailOrCase(email),
    };
  });

  // 3. Agent Runs
  const rawRuns =
    agentRunsResp.status === 'fulfilled'
      ? Array.isArray(agentRunsResp.value)
        ? agentRunsResp.value
        : agentRunsResp.value.runs || []
      : [];

  const agentRunsRows: AgentRunDataRow[] = rawRuns.map((run) => ({
    id: String(run.id || ''),
    scenarioId: String(run.scenarioId || ''),
    status: String(run.status || ''),
    outcome: String(run.decisionOutcome || run.outcome || ''),
    latencyMs: Number(run.latencyMs || 0),
    startedAt: String(run.startedAt || ''),
  }));

  // 4. Ledger Events
  const rawLedger =
    ledgerEntriesResp.status === 'fulfilled'
      ? Array.isArray(ledgerEntriesResp.value)
        ? ledgerEntriesResp.value
        : ledgerEntriesResp.value.entries || []
      : [];

  const ledgerEventRows: LedgerEventDataRow[] = rawLedger.map((e) => {
    const amt = typeof e.amount === 'number' ? e.amount : Number(e.amount || 0);
    return {
      sequence: Number(e.sequence || 0),
      recordedAt: String(e.recordedAt || ''),
      actionType: String(e.actionType || ''),
      status: String(e.status || ''),
      amount: isNaN(amt) ? 0 : amt,
    };
  });

  const sources = [
    { id: 'cases', data: caseRows },
    { id: 'rule_results', data: ruleResultsRows },
    { id: 'receivables', data: receivablesRows },
    { id: 'agent_runs', data: agentRunsRows },
    { id: 'ledger_events', data: ledgerEventRows },
  ];

  return {
    cases: caseRows,
    rule_results: ruleResultsRows,
    receivables: receivablesRows,
    agent_runs: agentRunsRows,
    ledger_events: ledgerEventRows,
    sources,
  };
}
