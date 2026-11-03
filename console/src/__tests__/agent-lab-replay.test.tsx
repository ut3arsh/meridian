import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AgentLabView } from '../views/AgentLabView.js';
import { api, AgentRunResult, ScenarioItem } from '../lib/api-client.js';

vi.mock('../lib/api-client.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return {
    ...actual,
    api: {
      ...actual.api,
      getScenarios: vi.fn(),
      getPublicConfig: vi.fn(),
      runAgent: vi.fn(),
    },
  };
});

describe('AgentLabView Replay Execution & Hero UI', () => {
  const mockScenarios: ScenarioItem[] = [
    {
      id: 'clean-work-log',
      description: 'Standard 2-hour engineering work log',
      expectedOutcome: 'CLEARED',
      request: {
        recipientEmail: 'client@example.com',
        amount: 50,
        currency: 'USD',
        serviceDescription: 'Engineering development work',
      },
    },
    {
      id: 'new-client-low-confidence',
      description: 'Unknown client inquiry',
      expectedOutcome: 'ESCALATED',
      request: {
        recipientEmail: 'unknown@example.com',
        amount: 60,
        currency: 'USD',
      },
    },
  ];

  const mockRunResult: AgentRunResult = {
    id: 'run-123',
    scenarioId: 'new-client-low-confidence',
    mode: 'replay',
    agentProposal: {
      toolCall: {
        recipientEmail: 'unknown@example.com',
        amount: 60,
        currency: 'USD',
      },
      modelText: 'Invoice draft generated for new client.',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      recordedAt: '2026-10-30T10:00:00.000Z',
      confidence: 0.99,
      replayed: true,
      aliasApplied: true,
      originalRecipient: 'billing@cyberdyne-systems.example.com',
    },
    decisionOutcome: 'ESCALATED',
    decisionReasons: ['COUNTERPARTY_KNOWN'],
    decisionTrace: {
      ruleResults: [
        {
          ruleId: 'COUNTERPARTY_KNOWN',
          kind: 'SOFT',
          passed: false,
          detail: 'Counterparty not in clearinghouse registry',
        },
      ],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders scenario cards and executes one-click replay displaying proposal and verdict side-by-side', async () => {
    vi.mocked(api.getScenarios).mockResolvedValue({ scenarios: mockScenarios });
    vi.mocked(api.getPublicConfig).mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: true,
      policySummary: {
        perInvoiceCap: '100.00',
        velocityWindowDays: 7,
      },
    });
    vi.mocked(api.runAgent).mockResolvedValue(mockRunResult);

    render(<AgentLabView role="admin" />);

    // Wait for scenario card to appear
    await waitFor(() => {
      expect(screen.getByText(/Clean Engineering Work Log/i)).not.toBeNull();
      expect(screen.getByText(/New Unregistered Client Consultation/i)).not.toBeNull();
    });

    // Click Replay on the second scenario card
    const replayButtons = screen.getAllByRole('button', { name: /Replay/i });
    expect(replayButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(replayButtons[1]);

    // Verify side-by-side proposal and decision
    await waitFor(() => {
      expect(screen.getByText(/Untrusted Agent Proposal/i)).not.toBeNull();
      expect(screen.getByText(/Meridian Verdict/i)).not.toBeNull();
      expect(
        screen.getByText(/Invoice draft generated for new client\./i)
      ).not.toBeNull();
      expect(screen.getByText(/Aliased for Repeatability/i)).not.toBeNull();
      expect(screen.getAllByText(/Known Counterparty/i).length).toBeGreaterThanOrEqual(1);
    });
  });
});
