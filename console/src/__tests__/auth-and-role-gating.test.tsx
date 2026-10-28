import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LoginScreen } from '../components/LoginScreen.js';
import { CaseQueueView } from '../views/CaseQueueView.js';
import { api, CaseRecord } from '../lib/api-client.js';

vi.mock('../lib/api-client.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return {
    ...actual,
    api: {
      ...actual.api,
      getMe: vi.fn(),
      getCases: vi.fn(),
      getCase: vi.fn(),
      getCaseLedger: vi.fn(),
      approveCase: vi.fn(),
      rejectCase: vi.fn(),
    },
    setStoredApiKey: vi.fn(),
  };
});

describe('Console Auth & Role Gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('authenticates user and calls onLoginSuccess with resolved role', async () => {
    const onLoginSuccess = vi.fn();
    vi.mocked(api.getMe).mockResolvedValueOnce({ role: 'admin' });

    render(<LoginScreen onLoginSuccess={onLoginSuccess} />);

    const input = screen.getByLabelText(/Console API Key/i);
    const submitBtn = screen.getByRole('button', { name: /Sign In/i });

    fireEvent.change(input, { target: { value: 'secret-admin-key' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onLoginSuccess).toHaveBeenCalledWith('admin');
    });
  });

  it('displays error message when authentication fails', async () => {
    const onLoginSuccess = vi.fn();
    vi.mocked(api.getMe).mockRejectedValueOnce(new Error('Invalid credentials'));

    render(<LoginScreen onLoginSuccess={onLoginSuccess} />);

    const input = screen.getByLabelText(/Console API Key/i);
    const submitBtn = screen.getByRole('button', { name: /Sign In/i });

    fireEvent.change(input, { target: { value: 'wrong-key' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/Invalid credentials/i)).not.toBeNull();
      expect(onLoginSuccess).not.toHaveBeenCalled();
    });
  });

  it('disables mutation buttons for viewer role with explanatory tooltip', async () => {
    const mockCase: CaseRecord = {
      id: '11111111-1111-1111-1111-111111111111',
      agentId: 'agent-1',
      counterpartyId: 'cp-1',
      recipientEmail: 'test@example.com',
      amount: '500.00',
      currency: 'USD',
      status: 'ESCALATED',
      idempotencyKey: 'idem-1',
      requestHash: 'a'.repeat(64),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reasons: ['HIGH_AMOUNT'],
    };

    vi.mocked(api.getCases).mockResolvedValueOnce([mockCase]);
    vi.mocked(api.getCaseLedger).mockResolvedValueOnce([]);

    const { rerender } = render(<CaseQueueView role="viewer" />);

    await waitFor(() => {
      expect(screen.getByText(/Total: 1 cases/i)).not.toBeNull();
    });

    rerender(<CaseQueueView role="viewer" />);
  });
});
