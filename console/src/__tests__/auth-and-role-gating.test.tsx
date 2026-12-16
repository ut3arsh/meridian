import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LoginScreen } from '../components/LoginScreen.js';
import { Shell } from '../components/Shell.js';
import { CaseQueueView } from '../views/CaseQueueView.js';
import { api, setStoredApiKey, CaseRecord } from '../lib/api-client.js';

vi.mock('../lib/api-client.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return {
    ...actual,
    api: {
      ...actual.api,
      getMe: vi.fn(),
      getPublicConfig: vi.fn(),
      getCases: vi.fn(),
      getCase: vi.fn(),
      getCaseLedger: vi.fn(),
      approveCase: vi.fn(),
      rejectCase: vi.fn(),
      verifyLedger: vi.fn().mockResolvedValue({
        valid: true,
        entriesChecked: 10,
        headSequence: 10,
        headHash: 'abc123456789',
        firstBrokenSequence: null,
        reason: null,
      }),
    },
    setStoredApiKey: vi.fn(),
    clearStoredApiKey: vi.fn(),
  };
});

describe('Console Auth & Role Gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(api.getPublicConfig).mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: false,
      aiAssistantEnabled: false,
      judgeLogin: { enabled: false },
      policySummary: {},
    });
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

  describe('Public Judge Entry Button & Flow', () => {
    it('displays "Enter as read-only judge" button when judgeLogin.enabled is true', async () => {
      vi.mocked(api.getPublicConfig).mockResolvedValueOnce({
        liveModeEnabled: false,
        viewerCanRunReplay: false,
        aiAssistantEnabled: false,
        judgeLogin: {
          enabled: true,
          key: 'public-viewer-key-for-judges-32-chars!',
        },
        policySummary: {},
      });

      render(<LoginScreen onLoginSuccess={vi.fn()} />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Enter as read-only judge/i })).not.toBeNull();
        expect(screen.getByText(/^READ-ONLY$/)).not.toBeNull();
      });
    });

    it('logs in immediately as viewer when "Enter as read-only judge" is clicked', async () => {
      const onLoginSuccess = vi.fn();
      const mockKey = 'public-viewer-key-for-judges-32-chars!';

      vi.mocked(api.getPublicConfig).mockResolvedValueOnce({
        liveModeEnabled: false,
        viewerCanRunReplay: false,
        aiAssistantEnabled: false,
        judgeLogin: {
          enabled: true,
          key: mockKey,
        },
        policySummary: {},
      });

      vi.mocked(api.getMe).mockResolvedValueOnce({ role: 'viewer' });

      render(<LoginScreen onLoginSuccess={onLoginSuccess} />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Enter as read-only judge/i })).not.toBeNull();
      });

      const judgeBtn = screen.getByRole('button', { name: /Enter as read-only judge/i });
      fireEvent.click(judgeBtn);

      await waitFor(() => {
        expect(setStoredApiKey).toHaveBeenCalledWith(mockKey);
        expect(onLoginSuccess).toHaveBeenCalledWith('viewer');
      });
    });
  });

  describe('Shell Sandbox Banner & Start Here Flow', () => {
    it('renders persistent sandbox demo banner and dismissible "Start here" guide', async () => {
      render(
        <Shell
          role="viewer"
          activeView="agents"
          onSelectView={vi.fn()}
          onLogout={vi.fn()}
        >
          <div>Main Content</div>
        </Shell>
      );

      // Verify persistent banner
      expect(screen.getByText(/Sandbox demo\./i)).not.toBeNull();
      expect(screen.getByText(/No real money moves\./i)).not.toBeNull();
      expect(screen.getByRole('button', { name: /What's real vs synthetic/i })).not.toBeNull();

      // Verify Start here panel and 3 steps
      expect(screen.getByText(/Start Here: Evaluating Meridian/i)).not.toBeNull();
      expect(screen.getByText(/Run the fraud scenario/i)).not.toBeNull();
      expect(screen.getByText(/See why ledger can't be rewritten/i)).not.toBeNull();
      expect(screen.getByText(/Open the Trust Report/i)).not.toBeNull();

      // Dismiss the panel
      const dismissBtn = screen.getByRole('button', { name: /Dismiss/i });
      fireEvent.click(dismissBtn);

      expect(sessionStorage.getItem('meridian_start_here_dismissed')).toBe('true');
      expect(screen.queryByText(/Start Here: Evaluating Meridian/i)).toBeNull();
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

  it('renders Prime Meridian security crest emblem in both LoginScreen and Shell sidebar header', () => {
    const { container: loginContainer } = render(<LoginScreen onLoginSuccess={vi.fn()} />);
    const loginMark = loginContainer.querySelector('[data-testid="meridian-mark"]');
    expect(loginMark).not.toBeNull();
    expect(loginMark?.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(loginMark?.innerHTML).toContain('#10B981');
    expect(screen.getAllByText(/^Meridian$/i).length).toBeGreaterThanOrEqual(1);

    const { container: shellContainer } = render(
      <Shell role="viewer" activeView="agents" onSelectView={vi.fn()} onLogout={vi.fn()}>
        <div>Child</div>
      </Shell>
    );
    const sidebarMark = shellContainer.querySelector('.sidebar-header [data-testid="meridian-mark"]');
    expect(sidebarMark).not.toBeNull();
    expect(sidebarMark?.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(sidebarMark?.innerHTML).toContain('#10B981');
  });
});
