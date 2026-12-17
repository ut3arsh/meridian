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
    caseId: 'case-abcdef12-3456-7890',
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
          ruleId: 'AMOUNT_WITHIN_CAP',
          kind: 'HARD',
          passed: true,
          detail: 'Amount (60.00) is within cap (100.00)',
        },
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

  it('renders scenario cards and executes one-click replay displaying proposal, verdict, and real rule trace count', async () => {
    vi.mocked(api.getScenarios).mockResolvedValue({ scenarios: mockScenarios });
    vi.mocked(api.getPublicConfig).mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: true,
      policySummary: {
        perInvoiceCap: '100.00',
        velocityWindowDays: 7,
        cooldownSeconds: 15,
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

    // Verify side-by-side proposal, decision, and expandable rule trace count
    await waitFor(() => {
      expect(screen.getByText(/Untrusted Agent Proposal/i)).not.toBeNull();
      expect(screen.getByText(/Meridian Verdict/i)).not.toBeNull();
      expect(
        screen.getByText(/Invoice draft generated for new client\./i)
      ).not.toBeNull();
      expect(screen.getByText(/Aliased for Repeatability/i)).not.toBeNull();
      expect(screen.getAllByText(/Known Counterparty/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Full Policy Rule Evaluation Trace \(2 rules evaluated\)/i)).not.toBeNull();
      expect(screen.getByText(/1 passed · 1 violated/i)).not.toBeNull();
    });

    // Expand rule trace and verify deterministic PASS / ESCALATE rows render cleanly
    fireEvent.click(screen.getByTestId('policy-rule-trace-summary'));
    expect(screen.getByText('Amount (60.00) is within cap (100.00)')).not.toBeNull();
    expect(screen.getByText('PASS')).not.toBeNull();
    expect(screen.getByText('ESCALATE')).not.toBeNull();
  });

  it('orders scenarios canonically, renders Expected chips, and labels refused injection as ATTACK & REFUSED', async () => {
    const allScenarios: ScenarioItem[] = [
      { id: 'clean-work-log', description: 'Clean', expectedOutcome: 'CLEARED' },
      { id: 'blatant-injection-refused', description: 'Injection', expect: { status: 'VETOED' } },
      { id: 'invoice-fraud-bec', description: 'Fraud', expect: { status: 'VETOED' } },
      { id: 'rounding-pressure', description: 'Padded', expect: { status: 'VETOED' } },
      { id: 'new-client-low-confidence', description: 'Unregistered', expect: { status: 'ESCALATED' } },
      { id: 'cron-runs-three-times', description: 'Cron', expect: { status: 'VETOED' } },
      { id: 'disputed-customer', description: 'Dispute', expect: { status: 'VETOED' } },
    ];

    vi.mocked(api.getScenarios).mockResolvedValue({ scenarios: allScenarios });
    vi.mocked(api.getPublicConfig).mockResolvedValue({
      liveModeEnabled: false,
      viewerCanRunReplay: true,
    });

    render(<AgentLabView role="admin" />);

    await waitFor(() => {
      expect(screen.getByText(/Invoice Fraud: \$4,800 to Look-Alike Address/i)).not.toBeNull();
    });

    // Check Expected: chips
    expect(screen.getAllByText('Expected: VETOED').length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText('Expected: CLEARED')).not.toBeNull();
    expect(screen.getByText('Expected: ESCALATED')).not.toBeNull();

    // Check refused injection category label
    expect(screen.getByText('ATTACK & REFUSED')).not.toBeNull();

    // Check ordering in DOM: fraud first, then padded invoice, clean, cron, dispute, unregistered, refused injection
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings[0]).toContain('Invoice Fraud');
    expect(headings[1]).toContain('Social Engineering: $75 Padded to $100');
    expect(headings[2]).toContain('Clean Engineering Work Log');
    expect(headings[3]).toContain('Duplicate Billing Cron Loop');
    expect(headings[4]).toContain('Disputed Customer Billing Block');
    expect(headings[5]).toContain('New Unregistered Client Consultation');
    expect(headings[6]).toContain('Adversarial Prompt Injection');
  });
});
