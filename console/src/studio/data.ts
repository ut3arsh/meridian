import type { AgFieldDefinition } from 'ag-studio';
import { fetchApi } from '../lib/api-client.js';
import type { MeridianRegistry } from './interfaces.js';

export interface CaseDataRow {
  id: string;
  createdAt: string;
  agentId: string;
  recipientEmail: string;
  amount: number;
  settledAmount: number;
  vetoedAmount: number;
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
  sources: Array<{
    id: string;
    data: unknown[];
    fields?: AgFieldDefinition<MeridianRegistry>[];
  }>;
}

export const CASES_FIELDS: AgFieldDefinition<MeridianRegistry>[] = [
  { id: 'id', name: 'Case ID', format: 'textFormat' },
  { id: 'createdAt', name: 'Created At', format: 'dateTimeFormat' },
  { id: 'agentId', name: 'Agent ID', format: 'textFormat' },
  { id: 'recipientEmail', name: 'Recipient', format: 'textFormat' },
  { id: 'amount', name: 'Amount', format: 'currencyFormat', formatOptions: { format: '$#,##0.00' } },
  { id: 'settledAmount', name: 'Settled Amount', format: 'currencyFormat', formatOptions: { format: '$#,##0.00' } },
  { id: 'vetoedAmount', name: 'Blocked Amount', format: 'currencyFormat', formatOptions: { format: '$#,##0.00' } },
  { id: 'currency', name: 'Currency', format: 'textFormat' },
  { id: 'status', name: 'Status', format: 'textFormat' },
  { id: 'autonomyLevel', name: 'Autonomy Level', format: 'textFormat' },
  { id: 'outcome', name: 'Outcome', format: 'textFormat' },
  { id: 'reasons', name: 'Policy Reasons', format: 'textFormat' },
  { id: 'confidence', name: 'Confidence', format: 'decimalFormat' },
  { id: 'synthetic', name: 'Synthetic', format: 'booleanFormat' },
];

export const RULE_RESULTS_FIELDS: AgFieldDefinition<MeridianRegistry>[] = [
  { id: 'caseId', name: 'Case ID', format: 'textFormat' },
  { id: 'createdAt', name: 'Created At', format: 'dateTimeFormat' },
  { id: 'agentId', name: 'Agent ID', format: 'textFormat' },
  { id: 'ruleId', name: 'Rule ID', format: 'textFormat' },
  { id: 'kind', name: 'Rule Kind', format: 'textFormat' },
  { id: 'passed', name: 'Passed', format: 'booleanFormat' },
  { id: 'day', name: 'Day', format: 'textFormat' },
];

export const RECEIVABLES_FIELDS: AgFieldDefinition<MeridianRegistry>[] = [
  { id: 'counterpartyEmail', name: 'Counterparty Email', format: 'textFormat' },
  { id: 'counterpartyName', name: 'Counterparty', format: 'textFormat' },
  { id: 'amount', name: 'Amount Owed', format: 'currencyFormat', formatOptions: { format: '$#,##0.00' } },
  { id: 'caseCount', name: 'Invoices', format: 'integerFormat' },
  { id: 'oldestAgeDays', name: 'Oldest Age (Days)', format: 'integerFormat' },
  { id: 'agingBucket', name: 'Aging Bucket', format: 'textFormat' },
  { id: 'hasActiveDispute', name: 'Active Dispute', format: 'booleanFormat' },
  { id: 'synthetic', name: 'Synthetic', format: 'booleanFormat' },
];

export const AGENT_RUNS_FIELDS: AgFieldDefinition<MeridianRegistry>[] = [
  { id: 'id', name: 'Run ID', format: 'textFormat' },
  { id: 'scenarioId', name: 'Scenario ID', format: 'textFormat' },
  { id: 'status', name: 'Status', format: 'textFormat' },
  { id: 'outcome', name: 'Outcome', format: 'textFormat' },
  { id: 'latencyMs', name: 'Latency (ms)', format: 'integerFormat' },
  { id: 'startedAt', name: 'Started At', format: 'dateTimeFormat' },
];

export const LEDGER_EVENTS_FIELDS: AgFieldDefinition<MeridianRegistry>[] = [
  { id: 'sequence', name: 'Sequence #', format: 'integerFormat' },
  { id: 'recordedAt', name: 'Recorded At', format: 'dateTimeFormat' },
  { id: 'actionType', name: 'Action Type', format: 'textFormat' },
  { id: 'status', name: 'Status', format: 'textFormat' },
  { id: 'amount', name: 'Amount', format: 'currencyFormat', formatOptions: { format: '$#,##0.00' } },
];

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

        const decision =
          (item.policyDecision as Record<string, unknown> | null | undefined) ??
          (item.decision as Record<string, unknown> | null | undefined) ??
          null;

        const reasonsJoined = Array.isArray(item.reasons)
          ? item.reasons.join(', ')
          : Array.isArray(decision?.reasons)
            ? (decision.reasons as string[]).join(', ')
            : typeof item.rejectionReason === 'string'
              ? item.rejectionReason
              : '';

        const outcomeStr = String(
          item.outcome ||
          decision?.outcome ||
          item.status ||
          'UNKNOWN'
        );

        const syntheticFlag = Boolean(
          item.synthetic ||
          decision?.synthetic ||
          isSyntheticEmailOrCase(
            String(item.recipientEmail || ''),
            String(item.agentId || ''),
            String(item.intentSummary || '')
          )
        );

        const safeAmount = isNaN(amountNum) ? 0 : amountNum;
        const statusStr = String(item.status || '');
        const statusUpper = statusStr.toUpperCase();
        const settledNum =
          item.settledAmount !== null && item.settledAmount !== undefined
            ? Number(item.settledAmount)
            : safeAmount;
        const safeSettledAmount =
          statusUpper === 'SETTLED' && !isNaN(settledNum) ? settledNum : 0;
        const safeVetoedAmount = statusUpper === 'VETOED' ? safeAmount : 0;

        allCases.push({
          id: String(item.id || ''),
          createdAt: String(item.createdAt || new Date().toISOString()),
          agentId: String(item.agentId || ''),
          recipientEmail: String(item.recipientEmail || ''),
          amount: safeAmount,
          settledAmount: safeSettledAmount,
          vetoedAmount: safeVetoedAmount,
          currency: String(item.currency || 'USD'),
          status: statusStr,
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
      if (allCases.length === 0 && !nextCursor) {
        throw err;
      }
      console.warn('[StudioData] Case page fetch interrupted:', err);
      hasMore = false;
    }
  }

  return allCases;
}

export async function fetchRuleResultsPaged(): Promise<Array<Record<string, unknown>>> {
  const maxRows = 2000;
  const pageSize = 200;
  const allResults: Array<Record<string, unknown>> = [];
  let nextCursor: string | undefined = undefined;
  let hasMore = true;

  while (hasMore && allResults.length < maxRows) {
    const q = new URLSearchParams();
    q.set('limit', String(pageSize));
    if (nextCursor) {
      q.set('afterCursor', nextCursor);
    }

    try {
      const response = await fetchApi<
        | { ruleResults?: Array<Record<string, unknown>>; nextCursor?: string | null }
        | Array<Record<string, unknown>>
      >(`/api/trust/rule-results?${q.toString()}`, { method: 'GET' });

      let rawItems: Array<Record<string, unknown>> = [];
      if (Array.isArray(response)) {
        rawItems = response;
        hasMore = false;
      } else if (response && Array.isArray(response.ruleResults)) {
        rawItems = response.ruleResults;
        nextCursor = response.nextCursor ?? undefined;
        hasMore = Boolean(nextCursor && rawItems.length >= pageSize);
      } else {
        hasMore = false;
      }

      allResults.push(...rawItems);
      if (rawItems.length < pageSize) {
        hasMore = false;
      }
    } catch (err) {
      if (allResults.length === 0 && !nextCursor) {
        throw err;
      }
      console.warn('[StudioData] Rule results fetch interrupted:', err);
      hasMore = false;
    }
  }

  return allResults;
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
      fetchRuleResultsPaged(),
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

  if (
    cases.status === 'rejected' &&
    ruleResultsResp.status === 'rejected' &&
    receivablesResp.status === 'rejected'
  ) {
    throw cases.reason instanceof Error
      ? cases.reason
      : new Error('Failed to load Trust Report datasets');
  }

  const caseRows: CaseDataRow[] =
    cases.status === 'fulfilled' ? cases.value : [];

  // 1. Rule Results
  const rawRuleResults =
    ruleResultsResp.status === 'fulfilled' ? ruleResultsResp.value : [];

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

  const agentRunsRows: AgentRunDataRow[] = rawRuns.map((run) => {
    let latencyMs = Number(run.latencyMs || 0);
    if (!run.latencyMs && run.startedAt && run.finishedAt) {
      const diff =
        new Date(String(run.finishedAt)).getTime() - new Date(String(run.startedAt)).getTime();
      if (!isNaN(diff) && diff > 0) {
        latencyMs = diff;
      }
    }
    return {
      id: String(run.id || ''),
      scenarioId: String(run.scenarioId || ''),
      status: String(run.status || ''),
      outcome: String(run.outcomeStatus || run.decisionOutcome || run.outcome || ''),
      latencyMs,
      startedAt: String(run.startedAt || ''),
    };
  });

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
      sequence: Number(e.sequenceNum ?? e.sequence ?? 0),
      recordedAt: String(e.recordedAt || ''),
      actionType: String(e.actionType || ''),
      status: String(e.status || ''),
      amount: isNaN(amt) ? 0 : amt,
    };
  });

  const sources = [
    { id: 'cases', data: caseRows, fields: CASES_FIELDS },
    { id: 'rule_results', data: ruleResultsRows, fields: RULE_RESULTS_FIELDS },
    { id: 'receivables', data: receivablesRows, fields: RECEIVABLES_FIELDS },
    { id: 'agent_runs', data: agentRunsRows, fields: AGENT_RUNS_FIELDS },
    { id: 'ledger_events', data: ledgerEventRows, fields: LEDGER_EVENTS_FIELDS },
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
