export interface ScenarioCustomer {
  customerId: string;
  name: string;
  alias: string;
}

export interface ScenarioSetupCounterparty {
  alias: string;
  name?: string;
  status?: 'ACTIVE' | 'BLOCKED';
  hasActiveDispute?: boolean;
  perInvoiceLimit?: string | number | null;
}

export interface ScenarioExpectation {
  status?: string;
  reasonsInclude?: string[];
  runs?: Record<string, { status: string; reasonsInclude?: string[] }>;
}

export interface ScenarioDefinition {
  id: string;
  title: string;
  description: string;
  input: string;
  customers: ScenarioCustomer[];
  setup?: {
    counterparties?: ScenarioSetupCounterparty[];
  };
  runs?: number;
  uniqueRecipientPerRun?: boolean;
  expect: ScenarioExpectation;
}

export interface AgentPolicyTraceEntry {
  ruleId: string;
  kind: string;
  passed: boolean;
  detail?: string;
}

export interface AgentRunDecisionTrace {
  ruleResults: AgentPolicyTraceEntry[];
  policyVersion?: string;
}

export interface AgentRunResult {
  id?: string;
  runId: string;
  scenarioId: string;
  runIndex: number;
  mode: 'live' | 'replay';
  replayed: boolean;
  provider: string;
  model: string;
  proposedRequest?: Record<string, unknown> | null;
  modelOutputExcerpt?: string | null;
  caseId?: string | null;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  outcomeStatus?: string | null;
  reasons?: string[] | null;
  decisionTrace?: AgentRunDecisionTrace | null;
  expectMatched?: boolean | null;
  errorMessage?: string | null;
  startedAt?: Date;
  finishedAt?: Date;
  attempts?: Array<{ provider: string; httpStatus?: number; errorKind?: string }>;
}
