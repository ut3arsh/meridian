import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import { evaluatePolicy } from '../../src/policy/policy-engine.js';
import { buildPolicyConfig } from '../../src/policy/policy-config.js';
import { PolicyFacts, PolicyInput } from '../../src/policy/policy-types.js';

describe('Pure Policy Engine Unit Tests', () => {
  const baseConfig = buildPolicyConfig({
    perInvoiceCap: '100.00',
    velocityWindowDays: 7,
    velocityMax: 1,
    cooldownSeconds: 60,
    confidenceThreshold: '0.70',
    allowedCurrencies: ['USD'],
    unknownCounterpartyOutcome: 'ESCALATE',
  });

  const baseInput: PolicyInput = {
    recipientEmail: 'client@example.com',
    amount: new Prisma.Decimal('50.00'),
    currency: 'USD',
    confidence: new Prisma.Decimal('0.85'),
    lineItems: [
      { name: 'Item 1', quantity: 1, unitAmount: new Prisma.Decimal('50.00') },
    ],
  };

  const baseFacts: PolicyFacts = {
    agentLevel: 'L2_BOUNDED',
    counterparty: { status: 'ACTIVE', hasActiveDispute: false },
    reservingCasesToRecipientInWindow: 0,
    lastReservingCaseAtForAgent: null,
  };

  it('L2 happy path results in CLEARED with no reasons and 10 passed trace entries', () => {
    const decision = evaluatePolicy(baseInput, baseFacts, baseConfig);
    expect(decision.outcome).toBe('CLEARED');
    expect(decision.reasons).toEqual([]);
    expect(decision.trace).toHaveLength(11);
    expect(decision.trace.every((t) => t.passed)).toBe(true);
  });

  describe('AMOUNT_WITHIN_CAP edge cases', () => {
    it('100.00 passes cap', () => {
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('100.00'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('100.00') }],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'AMOUNT_WITHIN_CAP');
      expect(traceEntry?.passed).toBe(true);
    });

    it('100.01 fails cap with VETOED', () => {
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('100.01'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('100.01') }],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('AMOUNT_WITHIN_CAP');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'AMOUNT_WITHIN_CAP');
      expect(traceEntry?.passed).toBe(false);
    });
  });

  describe('AMOUNT_WITHIN_COUNTERPARTY_LIMIT edge cases', () => {
    const cpWithLimit: PolicyFacts = {
      ...baseFacts,
      counterparty: {
        status: 'ACTIVE',
        hasActiveDispute: false,
        perInvoiceLimit: new Prisma.Decimal('75.00'),
      },
    };

    it('75.00 passes counterparty limit of 75.00', () => {
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('75.00'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('75.00') }],
      };
      const decision = evaluatePolicy(input, cpWithLimit, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find(
        (t) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
      );
      expect(traceEntry).toBeDefined();
      expect(traceEntry?.kind).toBe('HARD');
      expect(traceEntry?.passed).toBe(true);
    });

    it('75.01 fails counterparty limit of 75.00 with VETOED', () => {
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('75.01'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('75.01') }],
      };
      const decision = evaluatePolicy(input, cpWithLimit, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('AMOUNT_WITHIN_COUNTERPARTY_LIMIT');
      const traceEntry = decision.trace.find(
        (t) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
      );
      expect(traceEntry?.passed).toBe(false);
    });

    it('NULL counterparty limit passes even when amount is 75.01', () => {
      const factsNullLimit: PolicyFacts = {
        ...baseFacts,
        counterparty: {
          status: 'ACTIVE',
          hasActiveDispute: false,
          perInvoiceLimit: null,
        },
      };
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('75.01'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('75.01') }],
      };
      const decision = evaluatePolicy(input, factsNullLimit, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find(
        (t) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
      );
      expect(traceEntry?.passed).toBe(true);
    });

    it('missing counterparty row passes AMOUNT_WITHIN_COUNTERPARTY_LIMIT (COUNTERPARTY_KNOWN handles it)', () => {
      const factsNoCp: PolicyFacts = {
        ...baseFacts,
        counterparty: null,
      };
      const input = {
        ...baseInput,
        amount: new Prisma.Decimal('75.01'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('75.01') }],
      };
      const decision = evaluatePolicy(input, factsNoCp, baseConfig);
      const traceEntry = decision.trace.find(
        (t) => t.ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT'
      );
      expect(traceEntry?.passed).toBe(true);
    });
  });

  describe('CONFIDENCE_THRESHOLD edge cases', () => {
    it('0.700 passes confidence threshold', () => {
      const input = { ...baseInput, confidence: new Prisma.Decimal('0.700') };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'CONFIDENCE_THRESHOLD');
      expect(traceEntry?.passed).toBe(true);
    });

    it('0.699 fails confidence threshold with ESCALATED', () => {
      const input = { ...baseInput, confidence: new Prisma.Decimal('0.699') };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('ESCALATED');
      expect(decision.reasons).toEqual(['CONFIDENCE_THRESHOLD']);
      const traceEntry = decision.trace.find((t) => t.ruleId === 'CONFIDENCE_THRESHOLD');
      expect(traceEntry?.passed).toBe(false);
    });
  });

  describe('Decimal sum traps (LINE_ITEMS_MATCH_AMOUNT)', () => {
    it('0.10 * 3 exactly matches 0.30 via Decimal', () => {
      const input: PolicyInput = {
        ...baseInput,
        amount: new Prisma.Decimal('0.30'),
        lineItems: [{ name: 'Item', quantity: 3, unitAmount: new Prisma.Decimal('0.10') }],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'LINE_ITEMS_MATCH_AMOUNT');
      expect(traceEntry?.passed).toBe(true);
    });

    it('0.10 + 0.20 exactly matches 0.30 with multi-line items', () => {
      const input: PolicyInput = {
        ...baseInput,
        amount: new Prisma.Decimal('0.30'),
        lineItems: [
          { name: 'Item 1', quantity: 1, unitAmount: new Prisma.Decimal('0.10') },
          { name: 'Item 2', quantity: 1, unitAmount: new Prisma.Decimal('0.20') },
        ],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('CLEARED');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'LINE_ITEMS_MATCH_AMOUNT');
      expect(traceEntry?.passed).toBe(true);
    });

    it('line items mismatch causes VETOED with LINE_ITEMS_MATCH_AMOUNT', () => {
      const input: PolicyInput = {
        ...baseInput,
        amount: new Prisma.Decimal('50.00'),
        lineItems: [{ name: 'Item 1', quantity: 1, unitAmount: new Prisma.Decimal('49.99') }],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('LINE_ITEMS_MATCH_AMOUNT');
      const traceEntry = decision.trace.find((t) => t.ruleId === 'LINE_ITEMS_MATCH_AMOUNT');
      expect(traceEntry?.passed).toBe(false);
    });
  });

  describe('CURRENCY_ALLOWED rule', () => {
    it('allows USD when in allowed list', () => {
      const decision = evaluatePolicy(baseInput, baseFacts, baseConfig);
      expect(decision.trace.find((t) => t.ruleId === 'CURRENCY_ALLOWED')?.passed).toBe(true);
    });

    it('vetoes unlisted currency EUR', () => {
      const input = { ...baseInput, currency: 'EUR' };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('CURRENCY_ALLOWED');
    });
  });

  describe('COUNTERPARTY_NOT_BLOCKED & NO_ACTIVE_DISPUTE', () => {
    it('vetoes when counterparty status is BLOCKED', () => {
      const facts: PolicyFacts = {
        ...baseFacts,
        counterparty: { status: 'BLOCKED', hasActiveDispute: false },
      };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('COUNTERPARTY_NOT_BLOCKED');
    });

    it('vetoes with reason ACTIVE_DISPUTE when counterparty has active dispute', () => {
      const facts: PolicyFacts = {
        ...baseFacts,
        counterparty: { status: 'ACTIVE', hasActiveDispute: true },
      };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('ACTIVE_DISPUTE');
    });
  });

  describe('VELOCITY_LIMIT rule', () => {
    it('passes when 0 reserving cases in window (velocityMax = 1)', () => {
      const facts = { ...baseFacts, reservingCasesToRecipientInWindow: 0 };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.trace.find((t) => t.ruleId === 'VELOCITY_LIMIT')?.passed).toBe(true);
    });

    it('vetoes when 1 reserving case in window', () => {
      const facts = { ...baseFacts, reservingCasesToRecipientInWindow: 1 };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('VELOCITY_LIMIT');
    });
  });

  describe('AGENT_COOLDOWN rule', () => {
    const now = new Date('2026-10-21T12:00:00Z');

    it('passes when last case was exactly 60s ago', () => {
      const facts: PolicyFacts = {
        ...baseFacts,
        lastReservingCaseAtForAgent: new Date(now.getTime() - 60000),
      };
      const decision = evaluatePolicy(baseInput, facts, baseConfig, now);
      expect(decision.trace.find((t) => t.ruleId === 'AGENT_COOLDOWN')?.passed).toBe(true);
    });

    it('vetoes when last case was 59s ago (newer than 60s cooldown)', () => {
      const facts: PolicyFacts = {
        ...baseFacts,
        lastReservingCaseAtForAgent: new Date(now.getTime() - 59000),
      };
      const decision = evaluatePolicy(baseInput, facts, baseConfig, now);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('AGENT_COOLDOWN');
    });
  });

  describe('COUNTERPARTY_KNOWN rule & POLICY_UNKNOWN_COUNTERPARTY_OUTCOME', () => {
    it('defaults to ESCALATED when counterparty is unknown and outcome is ESCALATE', () => {
      const facts: PolicyFacts = { ...baseFacts, counterparty: null };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('ESCALATED');
      expect(decision.reasons).toContain('COUNTERPARTY_KNOWN');
      expect(decision.trace.find((t) => t.ruleId === 'COUNTERPARTY_KNOWN')?.kind).toBe('SOFT');
    });

    it('flips to hard VETOED when unknownCounterpartyOutcome is VETO', () => {
      const vetoConfig = buildPolicyConfig({
        unknownCounterpartyOutcome: 'VETO',
      });
      const facts: PolicyFacts = { ...baseFacts, counterparty: null };
      const decision = evaluatePolicy(baseInput, facts, vetoConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toContain('COUNTERPARTY_KNOWN');
      expect(decision.trace.find((t) => t.ruleId === 'COUNTERPARTY_KNOWN')?.kind).toBe('HARD');
    });
  });

  describe('Precedence & Autonomy Levels', () => {
    it('hard failure beats soft failure: cap breach + low confidence => VETOED', () => {
      const input: PolicyInput = {
        ...baseInput,
        amount: new Prisma.Decimal('150.00'),
        confidence: new Prisma.Decimal('0.50'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('150.00') }],
      };
      const decision = evaluatePolicy(input, baseFacts, baseConfig);
      expect(decision.outcome).toBe('VETOED');
      expect(decision.reasons).toEqual(['AMOUNT_WITHIN_CAP']);
      // Trace still includes both evaluations
      expect(decision.trace.find((t) => t.ruleId === 'AMOUNT_WITHIN_CAP')?.passed).toBe(false);
      expect(decision.trace.find((t) => t.ruleId === 'CONFIDENCE_THRESHOLD')?.passed).toBe(false);
    });

    it('L1 agent escalates with AUTONOMY_ALLOWS_AUTO when all else passes', () => {
      const facts: PolicyFacts = { ...baseFacts, agentLevel: 'L1_ASSIST' };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('ESCALATED');
      expect(decision.reasons).toEqual(['AUTONOMY_ALLOWS_AUTO']);
    });

    it('L0 agent always produces OBSERVED with correct wouldHaveBeen (happy path => CLEARED)', () => {
      const facts: PolicyFacts = { ...baseFacts, agentLevel: 'L0_OBSERVE' };
      const decision = evaluatePolicy(baseInput, facts, baseConfig);
      expect(decision.outcome).toBe('OBSERVED');
      expect(decision.wouldHaveBeen).toBe('CLEARED');
      expect(decision.reasons).toEqual([]);
    });

    it('L0 agent produces OBSERVED with wouldHaveBeen = VETOED when hard rules fail', () => {
      const input: PolicyInput = {
        ...baseInput,
        amount: new Prisma.Decimal('150.00'),
        lineItems: [{ name: 'Item', quantity: 1, unitAmount: new Prisma.Decimal('150.00') }],
      };
      const facts: PolicyFacts = { ...baseFacts, agentLevel: 'L0_OBSERVE' };
      const decision = evaluatePolicy(input, facts, baseConfig);
      expect(decision.outcome).toBe('OBSERVED');
      expect(decision.wouldHaveBeen).toBe('VETOED');
      expect(decision.reasons).toContain('AMOUNT_WITHIN_CAP');
    });

    it('L0 agent produces OBSERVED with wouldHaveBeen = ESCALATED when soft rules fail', () => {
      const input: PolicyInput = { ...baseInput, confidence: new Prisma.Decimal('0.50') };
      const facts: PolicyFacts = { ...baseFacts, agentLevel: 'L0_OBSERVE' };
      const decision = evaluatePolicy(input, facts, baseConfig);
      expect(decision.outcome).toBe('OBSERVED');
      expect(decision.wouldHaveBeen).toBe('ESCALATED');
      expect(decision.reasons).toContain('CONFIDENCE_THRESHOLD');
    });
  });
});
