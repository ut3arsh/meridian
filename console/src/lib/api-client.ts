import { z } from 'zod';

const STORAGE_KEY = 'meridian_api_key';

export function getStoredApiKey(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredApiKey(key: string): void {
  sessionStorage.setItem(STORAGE_KEY, key.trim());
}

export function clearStoredApiKey(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {},
  schema?: z.ZodType<T>
): Promise<T> {
  const token = getStoredApiKey();
  const headers = new Headers(options.headers ?? {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(endpoint, {
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await response.json() : await response.text();

  if (!response.ok) {
    let errorCode = 'HTTP_ERROR';
    let errorMessage = `Request failed with status ${response.status}`;
    let errorDetails: unknown = undefined;

    if (isJson && typeof data === 'object' && data !== null) {
      const errObj = (data as { error?: unknown }).error;
      if (typeof errObj === 'string') {
        errorMessage = errObj;
        errorCode = errObj;
      } else if (typeof errObj === 'object' && errObj !== null) {
        const casted = errObj as { code?: string; message?: string; details?: unknown };
        errorCode = casted.code ?? errorCode;
        errorMessage = casted.message ?? errorMessage;
        errorDetails = casted.details;
      }
    }

    throw new ApiError(response.status, errorCode, errorMessage, errorDetails);
  }

  if (schema) {
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new ApiError(500, 'SCHEMA_VALIDATION_ERROR', 'API response schema mismatch', parsed.error);
    }
    return parsed.data;
  }

  return data as T;
}

// Schemas
export const RoleResponseSchema = z.object({
  role: z.enum(['admin', 'viewer']),
});

export const PublicConfigSchema = z.object({
  liveModeEnabled: z.boolean(),
  viewerCanRunReplay: z.boolean(),
  aiAssistantEnabled: z.boolean().optional(),
  aiModelLabel: z.string().optional(),
  judgeLogin: z
    .object({
      enabled: z.boolean(),
      key: z.string().optional(),
    })
    .optional(),
  policySummary: z.record(z.string(), z.unknown()),
});

export const LedgerVerifyResultSchema = z.object({
  valid: z.boolean(),
  entriesChecked: z.number(),
  headSequence: z.number().nullable(),
  headHash: z.string().nullable(),
  firstBrokenSequence: z.number().nullable(),
  reason: z.string().nullable(),
});

export const PolicyTraceItemSchema = z.object({
  ruleId: z.string(),
  kind: z.string(),
  passed: z.boolean(),
  detail: z.string().optional(),
});

export const CaseRecordSchema = z
  .object({
    id: z.string(),
    agentId: z.string(),
    counterpartyId: z.string().optional(),
    recipientEmail: z.string(),
    amount: z.union([z.string(), z.number()]).optional(),
    requestedAmount: z.union([z.string(), z.number()]).optional(),
    currency: z.string(),
    intentSummary: z.string().optional(),
    confidence: z.union([z.string(), z.number()]).nullable().optional(),
    status: z.string(),
    autonomyLevel: z.string().optional(),
    invoiceId: z.string().nullable().optional(),
    paypalInvoiceNumber: z.string().nullable().optional(),
    draftInvoiceId: z.string().nullable().optional(),
    idempotencyKey: z.string(),
    requestHash: z.string(),
    rejectionReason: z.string().nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    policyDecision: z
      .object({
        outcome: z.string().nullable().optional(),
        reasons: z.array(z.string()).optional(),
        trace: z.unknown().optional(),
        configSnapshot: z.unknown().optional(),
        synthetic: z.boolean().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    reasons: z.array(z.string()).optional(),
    decisionTraceJson: z.unknown().optional(),
    configSnapshotJson: z.unknown().optional(),
    agent: z
      .object({
        id: z.string(),
        name: z.string(),
        autonomyLevel: z.string(),
      })
      .optional(),
    counterparty: z
      .object({
        id: z.string(),
        name: z.string(),
        status: z.string(),
      })
      .optional(),
  })
  .passthrough();

export type CaseRecord = z.infer<typeof CaseRecordSchema> & {
  amount: string | number;
};

function normalizeCaseRecord(raw: z.infer<typeof CaseRecordSchema>): CaseRecord {
  const decision =
    raw.policyDecision && typeof raw.policyDecision === 'object'
      ? (raw.policyDecision as Record<string, unknown>)
      : null;

  const reasons: string[] = Array.isArray(raw.reasons)
    ? raw.reasons
    : Array.isArray(decision?.reasons)
    ? (decision.reasons as string[])
    : typeof raw.rejectionReason === 'string' && raw.rejectionReason.trim().length > 0
    ? raw.rejectionReason
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean)
    : [];

  const decisionTraceJson =
    raw.decisionTraceJson !== undefined
      ? raw.decisionTraceJson
      : decision
      ? {
          ruleResults: Array.isArray(decision.trace) ? decision.trace : [],
          synthetic: Boolean(decision.synthetic),
        }
      : undefined;

  const configSnapshotJson =
    raw.configSnapshotJson !== undefined
      ? raw.configSnapshotJson
      : decision?.configSnapshot;

  return {
    ...raw,
    amount: raw.amount ?? raw.requestedAmount ?? '0.00',
    requestedAmount:
      raw.requestedAmount ?? (raw.amount !== undefined ? String(raw.amount) : '0.00'),
    autonomyLevel: raw.autonomyLevel ?? raw.agent?.autonomyLevel,
    reasons,
    decisionTraceJson,
    configSnapshotJson,
  };
}

export const StoredLedgerEntrySchema = z.object({
  sequenceNum: z.union([z.number(), z.string()]),
  entryUuid: z.string().optional(),
  caseId: z.string().nullable(),
  actionType: z.string(),
  amount: z.union([z.string(), z.number()]).nullable(),
  currency: z.string().nullable(),
  status: z.string().nullable(),
  payloadCanonical: z.string(),
  payloadJson: z.unknown(),
  payloadHash: z.string(),
  previousHash: z.string(),
  currentHash: z.string(),
  recordedAt: z.string(),
});

export type StoredLedgerEntry = z.infer<typeof StoredLedgerEntrySchema>;

const CasesListResponseSchema = z.union([
  z.array(CaseRecordSchema),
  z.object({
    cases: z.array(CaseRecordSchema),
    nextCursor: z.string().nullable().optional(),
  }),
]);

const CaseDetailResponseSchema = z.union([
  z.object({
    case: CaseRecordSchema,
  }),
  CaseRecordSchema,
]);

const CaseLedgerResponseSchema = z.union([
  z.array(StoredLedgerEntrySchema),
  z.object({
    entries: z.array(StoredLedgerEntrySchema),
  }),
]);

export const CounterpartyRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  hasActiveDispute: z.boolean(),
  perInvoiceLimit: z.union([z.number(), z.string()]),
  paypalPayerId: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type CounterpartyRecord = z.infer<typeof CounterpartyRecordSchema>;

export const AgentRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  autonomyLevel: z.string(),
  isActive: z.boolean(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type AgentRecord = z.infer<typeof AgentRecordSchema>;

export const ScenarioItemSchema = z
  .object({
    id: z.string(),
    description: z.string(),
    expectedOutcome: z.string().optional(),
    expect: z
      .object({
        status: z.string(),
        reasonsInclude: z.array(z.string()).optional(),
      })
      .optional(),
    request: z
      .object({
        recipientEmail: z.string().optional(),
        amount: z.union([z.number(), z.string()]).optional(),
        currency: z.string().optional(),
        serviceDescription: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

export type ScenarioItem = z.infer<typeof ScenarioItemSchema>;

export const AgentRunResultSchema = z.object({
  id: z.string(),
  scenarioId: z.string(),
  mode: z.string(),
  agentProposal: z.object({
    toolCall: z.unknown(),
    modelText: z.string(),
    provider: z.string(),
    model: z.string(),
    recordedAt: z.string(),
    confidence: z.number().nullable(),
    replayed: z.boolean(),
    aliasApplied: z.boolean().optional(),
    originalRecipient: z.string().nullable().optional(),
  }),
  decisionOutcome: z.string(),
  decisionReasons: z.array(z.string()),
  decisionTrace: z.unknown().optional(),
  caseRecord: z.unknown().optional(),
});

export type AgentRunResult = z.infer<typeof AgentRunResultSchema>;

// Typed API operations
export const api = {
  getMe: () => fetchApi('/api/me', { method: 'GET' }, RoleResponseSchema),
  getPublicConfig: () => fetchApi('/api/config/public', { method: 'GET' }, PublicConfigSchema),
  verifyLedger: () => fetchApi('/api/ledger/verify', { method: 'GET' }, LedgerVerifyResultSchema),

  getCases: async (params?: {
    status?: string;
    agentId?: string;
    recipientEmail?: string;
    from?: string;
    to?: string;
    limit?: number;
    afterCreatedAt?: string;
    cursor?: string;
  }): Promise<CaseRecord[]> => {
    const q = new URLSearchParams();
    if (params?.status) q.set('status', params.status);
    if (params?.agentId) q.set('agentId', params.agentId);
    if (params?.recipientEmail) q.set('recipientEmail', params.recipientEmail);
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.limit) q.set('limit', String(params.limit));
    const cursorVal = params?.afterCreatedAt ?? params?.cursor;
    if (cursorVal) q.set('afterCreatedAt', cursorVal);
    const qs = q.toString();
    const res = await fetchApi(
      `/api/cases${qs ? `?${qs}` : ''}`,
      { method: 'GET' },
      CasesListResponseSchema
    );
    const rawCases = Array.isArray(res) ? res : res.cases;
    return rawCases.map(normalizeCaseRecord);
  },

  getCase: async (id: string): Promise<CaseRecord> => {
    const res = await fetchApi(`/api/cases/${id}`, { method: 'GET' }, CaseDetailResponseSchema);
    const wrapped = res as { case?: z.infer<typeof CaseRecordSchema> };
    const raw =
      wrapped.case && typeof wrapped.case === 'object'
        ? wrapped.case
        : (res as z.infer<typeof CaseRecordSchema>);
    return normalizeCaseRecord(raw);
  },

  getCaseLedger: async (id: string): Promise<StoredLedgerEntry[]> => {
    const res = await fetchApi(
      `/api/cases/${id}/ledger`,
      { method: 'GET' },
      CaseLedgerResponseSchema
    );
    return Array.isArray(res) ? res : res.entries;
  },

  approveCase: (id: string, body: { approver?: string; approverName?: string; note?: string }) =>
    fetchApi<{ case?: CaseRecord; ok?: boolean; caseId?: string; status?: string }>(
      `/api/cases/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({
          approverName: body.approverName ?? body.approver ?? '',
          ...(body.note !== undefined ? { note: body.note } : {}),
        }),
      }
    ),

  rejectCase: (id: string, body: { approver?: string; approverName?: string; note: string }) =>
    fetchApi<{ case?: CaseRecord; ok?: boolean; caseId?: string; status?: string }>(
      `/api/cases/${id}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({
          approverName: body.approverName ?? body.approver ?? '',
          note: body.note,
        }),
      }
    ),

  getLedgerEntries: (params?: { caseId?: string; actionType?: string; afterSequence?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.caseId) q.set('caseId', params.caseId);
    if (params?.actionType) q.set('actionType', params.actionType);
    if (params?.afterSequence !== undefined) q.set('afterSequence', String(params.afterSequence));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return fetchApi<{ entries: StoredLedgerEntry[]; nextCursor: number | null }>(
      `/api/ledger/entries${qs ? `?${qs}` : ''}`,
      { method: 'GET' }
    );
  },

  getCounterparties: () =>
    fetchApi('/api/counterparties', { method: 'GET' }, z.array(CounterpartyRecordSchema)),

  updateCounterparty: (
    id: string,
    data: { status?: string; hasActiveDispute?: boolean; perInvoiceLimit?: number }
  ) =>
    fetchApi<CounterpartyRecord>(`/api/counterparties/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getAgents: () => fetchApi('/api/agents', { method: 'GET' }, z.array(AgentRecordSchema)),

  updateAgent: (id: string, data: { autonomyLevel?: string; isActive?: boolean }) =>
    fetchApi<AgentRecord>(`/api/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getPolicy: () =>
    fetchApi<{
      policyVersion: string;
      config: {
        policyVersion: string;
        perInvoiceCap: string;
        velocityWindowDays: number;
        velocityMax: number;
        cooldownSeconds: number;
        confidenceThreshold: string;
        allowedCurrencies: readonly string[];
        unknownCounterpartyOutcome: 'ESCALATE' | 'VETO';
      };
    }>('/api/policy', { method: 'GET' }),

  getScenarios: () =>
    fetchApi<{ scenarios: ScenarioItem[] }>('/api/scenarios', { method: 'GET' }),

  runAgent: (body: { scenarioId: string; mode: 'replay' | 'live' }) =>
    fetchApi<AgentRunResult>('/api/agent-runs', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getTrustSummary: () =>
    fetchApi<unknown>('/api/trust/summary', { method: 'GET' }),
  getTrustRuleResults: (params?: { page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return fetchApi<unknown>(`/api/trust/rule-results${qs ? `?${qs}` : ''}`, { method: 'GET' });
  },
  getTrustReceivables: () =>
    fetchApi<unknown>('/api/trust/receivables', { method: 'GET' }),
};
