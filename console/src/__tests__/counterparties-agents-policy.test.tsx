import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import {
  CounterpartiesAndAgentsView,
  buildCounterpartyColDefs,
  buildAgentColDefs,
} from '../views/CounterpartiesAndAgentsView.js';
import { PolicyView } from '../views/PolicyView.js';
import { api, ApiError, setStoredApiKey } from '../lib/api-client.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BACKEND_COUNTERPARTIES = [
  {
    id: 'cp-uuid-1',
    email: 'acme-corp@example.com',
    name: 'Acme Corporation',
    status: 'ACTIVE',
    hasActiveDispute: false,
    perInvoiceLimit: '75.00',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
  {
    id: 'cp-uuid-2',
    email: 'initech-disputed@example.com',
    name: 'Initech Disputed',
    status: 'BLOCKED',
    hasActiveDispute: true,
    perInvoiceLimit: null,
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
  },
];

const BACKEND_AGENTS = [
  {
    id: 'ag-uuid-1',
    agentId: 'agent-autonomous',
    displayName: 'Primary Billing Autonomous',
    autonomyLevel: 'L2_BOUNDED',
    isActive: true,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  },
  {
    id: 'ag-uuid-2',
    agentId: 'agent-assist',
    displayName: 'Assist Billing Agent',
    autonomyLevel: 'L1_ASSIST',
    isActive: false,
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
  },
];

const BACKEND_POLICY = {
  policyVersion: '1.0.0',
  config: {
    policyVersion: '1.0.0',
    perInvoiceCap: '100.00',
    velocityWindowDays: 7,
    velocityMax: 1,
    cooldownSeconds: 15,
    confidenceThreshold: '0.700',
    allowedCurrencies: ['USD'],
    unknownCounterpartyOutcome: 'ESCALATE',
  },
};

const BACKEND_TRUST_SUMMARY = {
  countsByStatus: { CLEARED: 10, VETOED: 5 },
  ruleFailureCounts: {
    AMOUNT_WITHIN_CAP: 4,
    COUNTERPARTY_LIMIT: 2,
  },
  settledCount: 6,
  avgTimeToSettleSeconds: 120,
};

describe('CounterpartiesAndAgentsView & PolicyView Backend Envelope Regression', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessionStorage.clear();
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('loads Counterparties & Agents cleanly for ROLE: VIEWER from { counterparties, agents } envelopes including nullable perInvoiceLimit', async () => {
    setStoredApiKey('viewer-key-test');

    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/counterparties') {
        return jsonResponse({ counterparties: BACKEND_COUNTERPARTIES });
      }
      if (url === '/api/agents') {
        return jsonResponse({ agents: BACKEND_AGENTS });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<CounterpartiesAndAgentsView role="viewer" />);

    await waitFor(() => {
      expect(screen.getByTestId('counterparties-total').textContent).toBe('Total: 2 counterparties');
      expect(screen.getByTestId('agents-total').textContent).toBe('Total: 2 agents');
    });

    expect(screen.queryByText(/Failed to Load Counterparties & Agents/i)).toBeNull();
    expect(screen.getByText(/Read-only viewer role/i)).not.toBeNull();

    // Verify column definitions and cell renderers handle normalized rows and null limits accurately
    const cps = await api.getCounterparties();
    expect(cps).toHaveLength(2);
    expect(cps[0].email).toBe('acme-corp@example.com');
    expect(cps[0].perInvoiceLimit).toBe('75.00');
    expect(cps[1].perInvoiceLimit).toBeNull();

    const cpCols = buildCounterpartyColDefs(false);
    const limitCol = cpCols.find((c) => c.field === 'perInvoiceLimit');
    const limitRenderer = limitCol?.cellRenderer as (p: { value: string | null }) => JSX.Element;
    const { container: limitDom } = render(
      <>
        {limitRenderer({ value: cps[0].perInvoiceLimit })}
        {limitRenderer({ value: cps[1].perInvoiceLimit })}
      </>
    );
    expect(limitDom.textContent).toContain('$75.00');
    expect(limitDom.textContent).toContain('Global Cap');

    const agents = await api.getAgents();
    expect(agents).toHaveLength(2);
    expect(agents[0].agentId).toBe('agent-autonomous');
    expect(agents[0].displayName).toBe('Primary Billing Autonomous');

    const agCols = buildAgentColDefs(true);
    const autonomyCol = agCols.find((c) => c.field === 'autonomyLevel');
    expect((autonomyCol?.cellEditorParams as { values: string[] }).values).toEqual([
      'L0_OBSERVE',
      'L1_ASSIST',
      'L2_BOUNDED',
    ]);
  });

  it('loads Counterparties & Agents for ROLE: ADMIN and normalizes create/patch payloads & wrapped envelopes', async () => {
    setStoredApiKey('admin-key-test');
    const capturedCalls: Array<{ url: string; method: string; body?: unknown }> = [];

    fetchSpy.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      capturedCalls.push({ url, method, body });

      if (url === '/api/counterparties' && method === 'GET') {
        return jsonResponse({ counterparties: BACKEND_COUNTERPARTIES });
      }
      if (url === '/api/counterparties' && method === 'POST') {
        return jsonResponse(
          {
            counterparty: {
              ...BACKEND_COUNTERPARTIES[0],
              id: 'cp-uuid-new',
              email: body.email,
              name: body.name,
              perInvoiceLimit: null,
            },
          },
          201
        );
      }
      if (url === '/api/counterparties/cp-uuid-2' && method === 'PATCH') {
        return jsonResponse({
          counterparty: {
            ...BACKEND_COUNTERPARTIES[1],
            hasActiveDispute: body.hasActiveDispute,
            perInvoiceLimit: body.perInvoiceLimit,
          },
        });
      }
      if (url === '/api/agents' && method === 'GET') {
        return jsonResponse({ agents: BACKEND_AGENTS });
      }
      if (url === '/api/agents/agent-autonomous' && method === 'PATCH') {
        return jsonResponse({
          agent: {
            ...BACKEND_AGENTS[0],
            autonomyLevel: body.autonomyLevel,
            isActive: body.isActive,
          },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    render(<CounterpartiesAndAgentsView role="admin" />);

    await waitFor(() => {
      expect(screen.getByTestId('counterparties-total').textContent).toBe('Total: 2 counterparties');
      expect(screen.getByTestId('agents-total').textContent).toBe('Total: 2 agents');
    });
    expect(screen.queryByText(/Failed to Load Counterparties & Agents/i)).toBeNull();

    const createdCp = await api.createCounterparty({
      email: 'new-client@example.com',
      name: 'New Client',
      perInvoiceLimit: null,
    });
    expect(createdCp.id).toBe('cp-uuid-new');
    expect(createdCp.perInvoiceLimit).toBeNull();

    // Preserves null instead of sending Number(null) === 0
    const updatedCp = await api.updateCounterparty('cp-uuid-2', {
      status: 'ACTIVE',
      hasActiveDispute: false,
      perInvoiceLimit: null,
    });
    expect(updatedCp.name).toBe('Initech Disputed');
    expect(updatedCp.perInvoiceLimit).toBeNull();

    const cpPatchCall = capturedCalls.find(
      (c) => c.url === '/api/counterparties/cp-uuid-2' && c.method === 'PATCH'
    );
    expect(cpPatchCall?.body).toEqual({
      status: 'ACTIVE',
      hasActiveDispute: false,
      perInvoiceLimit: null,
    });

    // Uses agentId in PATCH /api/agents/:agentId and unwraps { agent }
    const updatedAgent = await api.updateAgent('agent-autonomous', {
      autonomyLevel: 'L1_ASSIST',
      isActive: false,
    });
    expect(updatedAgent.agentId).toBe('agent-autonomous');
    expect(updatedAgent.displayName).toBe('Primary Billing Autonomous');
    expect(updatedAgent.autonomyLevel).toBe('L1_ASSIST');
    expect(updatedAgent.isActive).toBe(false);
  });

  it('renders PolicyView cleanly from { policyVersion, config } and unwraps { policy: ... } envelopes', async () => {
    setStoredApiKey('viewer-key-test');

    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/policy') {
        return jsonResponse(BACKEND_POLICY);
      }
      if (url === '/api/trust/summary') {
        return jsonResponse(BACKEND_TRUST_SUMMARY);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<PolicyView />);

    await waitFor(() => {
      expect(screen.getByText('$100.00')).not.toBeNull();
      expect(screen.getByText('AMOUNT_WITHIN_CAP')).not.toBeNull();
    });

    expect(screen.getByText('1 / 7d')).not.toBeNull();
    expect(screen.getByText('15s')).not.toBeNull();
    expect(screen.getByText('Agent Cooldown (15s)')).not.toBeNull();
    expect(screen.getByText(/Enforces a 15-second cooldown period/i)).not.toBeNull();
    expect(screen.queryByText(/Agent Cooldown \(60s\)/i)).toBeNull();
    expect(screen.queryByText(/60-second cooldown/i)).toBeNull();
    expect(screen.getByText('0.700')).not.toBeNull();
    expect(screen.getByText('v1.0.0')).not.toBeNull();
    expect(screen.getByTestId('rule-hits-AMOUNT_WITHIN_CAP').textContent).toMatch(/4\s*triggers/i);
    expect(screen.getByTestId('rule-hits-AMOUNT_WITHIN_COUNTERPARTY_LIMIT').textContent).toMatch(
      /2\s*triggers/i
    );
    expect(screen.queryByText(/Failed to Load Policy Configuration/i)).toBeNull();

    // Wrapped { policy: { policyVersion, config } } envelope support
    fetchSpy.mockResolvedValueOnce(jsonResponse({ policy: BACKEND_POLICY }));
    const wrappedPolicy = await api.getPolicy();
    expect(wrappedPolicy.policyVersion).toBe('1.0.0');
    expect(wrappedPolicy.config.perInvoiceCap).toBe('100.00');

    // Genuine schema mismatch still surfaces SCHEMA_VALIDATION_ERROR
    fetchSpy.mockResolvedValueOnce(jsonResponse({ invalid: true }));
    await expect(api.getPolicy()).rejects.toMatchObject<Partial<ApiError>>({
      code: 'SCHEMA_VALIDATION_ERROR',
    });
  });
});
