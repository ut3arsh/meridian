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

describe('AgentLabView Replay Execution', () => {
  const mockScenarios: ScenarioItem[] = [
    {
      id: 'clean-cleared',
      description: 'Standard recurring monthly retainer',
      expectedOutcome: 'CLEARED',
      request: {
        recipientEmail: 'client@example.com',
        amount: 250,
        currency: 'USD',
        serviceDescription: 'Monthly retainer invoice',
      },
    },
  ];

  const mockRunResult: AgentRunResult = {
    id: 'run-123',
    scenarioId: 'clean-cleared',
    mode: 'replay',
    agentProposal: {
      toolCall: {
        recipient_email: 'client@example.com',
        amount: 250,
        currency: 'USD',
      },
      modelText: 'Invoice draft prepared for client retainer.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      recordedAt: '2026-01-01T00:00:00.000Z',
      confidence: 0.98,
      replayed: true,
    },
    decisionOutcome: 'CLEARED',
    decisionReasons: [],
    decisionTrace: {
      ruleResults: [
        {
          ruleId: 'HARD_CEILING',
          kind: 'HARD',
          passed: true,
          detail: 'Amount 250 <= 5000',
        },
      ],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders scenarios and executes replay run displaying proposal and decision side-by-side', async () => {
    vi.mocked(api.getScenarios).mockResolvedValue({ scenarios: mockScenarios });
    vi.mocked(api.getPublicConfig).mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: true,
      policySummary: {
        softFloor: 100,
        hardCeiling: 5000,
        hardRules: ['HARD_CEILING'],
        softRules: ['SOFT_FLOOR'],
      },
    });
    vi.mocked(api.runAgent).mockResolvedValue(mockRunResult);

    render(<AgentLabView role="admin" />);

    // Wait for scenario button to appear
    await waitFor(() => {
      expect(screen.getByText(/clean-cleared \(CLEARED\)/i)).not.toBeNull();
    });

    // Click Run (replay)
    const runBtn = screen.getByRole('button', { name: /Run \(replay\)/i });
    fireEvent.click(runBtn);

    // Verify side-by-side proposal and decision
    await waitFor(() => {
      expect(screen.getByText(/Agent Proposal/i)).not.toBeNull();
      expect(screen.getByText(/Meridian Decision/i)).not.toBeNull();
      expect(
        screen.getByText(/Invoice draft prepared for client retainer\./i)
      ).not.toBeNull();
      expect(screen.getByText(/98%/i)).not.toBeNull();
      expect(screen.getByText(/HARD_CEILING/i)).not.toBeNull();
    });
  });
});
