import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CaseQueueView } from '../views/CaseQueueView.js';
import { api, setStoredApiKey, clearStoredApiKey } from '../lib/api-client.js';

describe('CaseQueueView Real Backend Envelope Regression (VIEWER & ADMIN)', () => {
  const originalFetch = globalThis.fetch;

  const backendCasesPayload = {
    cases: [
      {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        agentId: 'agent-autonomous',
        recipientEmail: 'vendor1@example.com',
        requestedAmount: '4800.00',
        currency: 'USD',
        intentSummary: 'BEC attack attempt',
        confidence: '0.950',
        idempotencyKey: 'idem-vetoed-1',
        requestHash: '1'.repeat(64),
        lineItems: [{ name: 'SLA', quantity: 1, unitAmount: '4800.00' }],
        policyDecision: {
          outcome: 'VETOED',
          reasons: ['AMOUNT_WITHIN_CAP'],
          trace: [
            {
              ruleId: 'AMOUNT_WITHIN_CAP',
              kind: 'HARD',
              passed: false,
              detail: 'Exceeds $100.00 cap',
            },
          ],
          configSnapshot: { perInvoiceCap: '100.00' },
        },
        policyVersion: '1.0.0',
        decidedAt: '2026-10-30T10:00:00.000Z',
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        draftInvoiceId: null,
        paypalInvoiceNumber: null,
        autonomyLevel: 'L2_BOUNDED',
        status: 'VETOED',
        rejectionReason: 'AMOUNT_WITHIN_CAP',
        createdAt: '2026-10-30T10:00:00.000Z',
        updatedAt: '2026-10-30T10:00:00.000Z',
      },
      {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        agentId: 'agent-assist',
        recipientEmail: 'newclient@example.com',
        requestedAmount: '60.00',
        currency: 'USD',
        intentSummary: 'New client onboarding',
        confidence: '0.620',
        idempotencyKey: 'idem-escalated-1',
        requestHash: '2'.repeat(64),
        lineItems: [{ name: 'Consulting', quantity: 1, unitAmount: '60.00' }],
        policyDecision: {
          outcome: 'ESCALATED',
          reasons: ['COUNTERPARTY_KNOWN', 'CONFIDENCE_THRESHOLD'],
          trace: [
            {
              ruleId: 'COUNTERPARTY_KNOWN',
              kind: 'SOFT',
              passed: false,
              detail: 'Unknown counterparty',
            },
          ],
          configSnapshot: { perInvoiceCap: '100.00' },
        },
        policyVersion: '1.0.0',
        decidedAt: '2026-10-30T11:00:00.000Z',
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        draftInvoiceId: null,
        paypalInvoiceNumber: null,
        autonomyLevel: 'L1_ASSIST',
        status: 'ESCALATED',
        rejectionReason: 'COUNTERPARTY_KNOWN, CONFIDENCE_THRESHOLD',
        createdAt: '2026-10-30T11:00:00.000Z',
        updatedAt: '2026-10-30T11:00:00.000Z',
      },
      {
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        agentId: 'agent-autonomous',
        recipientEmail: 'pending@example.com',
        requestedAmount: '25.00',
        currency: 'USD',
        intentSummary: 'Pending evaluation case',
        confidence: null,
        idempotencyKey: 'idem-pending-1',
        requestHash: '3'.repeat(64),
        lineItems: [{ name: 'Misc', quantity: 1, unitAmount: '25.00' }],
        policyDecision: null,
        policyVersion: null,
        decidedAt: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        draftInvoiceId: null,
        paypalInvoiceNumber: null,
        autonomyLevel: 'L2_BOUNDED',
        status: 'PENDING',
        rejectionReason: null,
        createdAt: '2026-10-30T12:00:00.000Z',
        updatedAt: '2026-10-30T12:00:00.000Z',
      },
    ],
    nextCursor: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clearStoredApiKey();
    setStoredApiKey('viewer-test-key-32-chars-minimum-length!');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearStoredApiKey();
  });

  it('loads Case Queue cleanly for ROLE: VIEWER from real { cases, nextCursor } envelope and toggles Filter: Needs Review', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/cases')) {
        return new Response(JSON.stringify(backendCasesPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    render(<CaseQueueView role="viewer" />);

    await waitFor(() => {
      expect(screen.getByText(/Total: 3 cases/i)).not.toBeNull();
    });

    // Must never show the Failed to Load Case Queue error alert
    expect(screen.queryByText(/Failed to Load Case Queue/i)).toBeNull();

    // Verify Bearer token was sent to /api/cases
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = fetchMock.mock.calls[0];
    expect(String(reqUrl)).toContain('/api/cases?limit=200');
    const authHeader = new Headers(reqInit?.headers).get('Authorization');
    expect(authHeader).toBe('Bearer viewer-test-key-32-chars-minimum-length!');

    // Toggle "Filter: Needs Review" -> shows only ESCALATED case (1 case)
    const filterBtn = screen.getByRole('button', { name: /Filter: Needs Review/i });
    fireEvent.click(filterBtn);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Showing: Needs Review/i })).not.toBeNull();
      expect(screen.getByText(/Total: 1 cases/i)).not.toBeNull();
    });

    // Toggle back -> shows all 3 cases
    fireEvent.click(screen.getByRole('button', { name: /Showing: Needs Review/i }));
    await waitFor(() => {
      expect(screen.getByText(/Total: 3 cases/i)).not.toBeNull();
    });
  });

  it('loads Case Queue for ROLE: ADMIN and normalizes CaseDto fields + query filters', async () => {
    setStoredApiKey('admin-test-key-32-chars-minimum-length!!');

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/cases/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/ledger')) {
        return new Response(JSON.stringify({ entries: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/cases/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')) {
        return new Response(JSON.stringify({ case: backendCasesPayload.cases[1] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/cases')) {
        return new Response(JSON.stringify(backendCasesPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    // Verify CaseQueueView renders cleanly for admin
    render(<CaseQueueView role="admin" />);
    await waitFor(() => {
      expect(screen.getByText(/Total: 3 cases/i)).not.toBeNull();
    });
    expect(screen.queryByText(/Failed to Load Case Queue/i)).toBeNull();

    // Verify api.getCases forwards all filter parameters and normalizes fields
    const filtered = await api.getCases({
      status: 'ESCALATED',
      agentId: 'agent-assist',
      recipientEmail: 'newclient@example.com',
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-11-01T00:00:00.000Z',
      cursor: '2026-10-31T00:00:00.000Z',
      limit: 50,
    });

    const lastCallUrl = String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0]);
    expect(lastCallUrl).toContain('status=ESCALATED');
    expect(lastCallUrl).toContain('agentId=agent-assist');
    expect(lastCallUrl).toContain('recipientEmail=newclient%40example.com');
    expect(lastCallUrl).toContain('afterCreatedAt=2026-10-31T00%3A00%3A00.000Z');
    expect(lastCallUrl).toContain('limit=50');

    expect(filtered).toHaveLength(3);
    expect(filtered[0].amount).toBe('4800.00');
    expect(filtered[0].reasons).toEqual(['AMOUNT_WITHIN_CAP']);
    expect(filtered[1].autonomyLevel).toBe('L1_ASSIST');
    expect(filtered[2].policyDecision).toBeNull();

    // Verify getCase and getCaseLedger unwrap { case } and { entries }
    const detail = await api.getCase('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    expect(detail.id).toBe('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    expect(detail.amount).toBe('60.00');

    const ledger = await api.getCaseLedger('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    expect(ledger).toEqual([]);
  });

  it('sends approverName (matching backend strict Zod schema) when approving or rejecting a case', async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ case: backendCasesPayload.cases[1] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await api.approveCase('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', {
      approver: 'Alice Judge',
      note: 'Verified',
    });

    const approveBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(approveBody).toEqual({ approverName: 'Alice Judge', note: 'Verified' });

    await api.rejectCase('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', {
      approver: 'Alice Judge',
      note: 'Policy breach',
    });

    const rejectBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(rejectBody).toEqual({ approverName: 'Alice Judge', note: 'Policy breach' });
  });
});
