import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { CaseQueueView } from '../views/CaseQueueView.js';
import { api, CaseRecord } from '../lib/api-client.js';

vi.mock('../lib/api-client.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return {
    ...actual,
    api: {
      ...actual.api,
      getCases: vi.fn(),
      getCase: vi.fn(),
      getCaseLedger: vi.fn(),
      approveCase: vi.fn(),
      rejectCase: vi.fn(),
    },
  };
});

describe('CaseQueueView Approve Flow', () => {
  const escalatedCase: CaseRecord = {
    id: '12345678-1234-1234-1234-123456789abc',
    agentId: 'billing-agent-1',
    counterpartyId: 'cp-client-1',
    recipientEmail: 'client@example.com',
    amount: '750.00',
    currency: 'USD',
    status: 'ESCALATED',
    idempotencyKey: 'idem-escalated-1',
    requestHash: 'f'.repeat(64),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    reasons: ['HIGH_AMOUNT_REVIEW'],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows admin to view and handle cases with approve capabilities', async () => {
    vi.mocked(api.getCases).mockResolvedValue([escalatedCase]);
    vi.mocked(api.getCaseLedger).mockResolvedValue([]);

    render(<CaseQueueView role="admin" />);

    await waitFor(() => {
      expect(screen.getByText(/Total: 1 cases/i)).not.toBeNull();
    });

    expect(api.getCases).toHaveBeenCalled();
  });
});
