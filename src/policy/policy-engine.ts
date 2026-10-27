import { Prisma } from '@prisma/client';
import { PolicyConfig } from './policy-config.js';
import {
  PolicyDecision,
  PolicyFacts,
  PolicyInput,
  PolicyOutcome,
  PolicyRuleTrace,
  RuleKind,
} from './policy-types.js';

export function evaluatePolicy(
  input: PolicyInput,
  facts: PolicyFacts,
  config: PolicyConfig,
  now: Date = new Date()
): PolicyDecision {
  const trace: PolicyRuleTrace[] = [];
  const hardFailures: string[] = [];
  const softFailures: string[] = [];

  // 1. CURRENCY_ALLOWED (HARD)
  const currencyUpper = input.currency.toUpperCase();
  const currencyAllowed = config.allowedCurrencies.includes(currencyUpper);
  trace.push({
    ruleId: 'CURRENCY_ALLOWED',
    kind: 'HARD',
    passed: currencyAllowed,
    detail: currencyAllowed
      ? `Currency '${input.currency}' is in allowed list [${config.allowedCurrencies.join(', ')}]`
      : `Currency '${input.currency}' is not in allowed list [${config.allowedCurrencies.join(', ')}]`,
  });
  if (!currencyAllowed) {
    hardFailures.push('CURRENCY_ALLOWED');
  }

  // 2. LINE_ITEMS_MATCH_AMOUNT (HARD)
  let itemsSum = new Prisma.Decimal(0);
  for (const item of input.lineItems) {
    const itemTotal = item.unitAmount.mul(item.quantity);
    itemsSum = itemsSum.add(itemTotal);
  }
  const lineItemsMatch = itemsSum.equals(input.amount);
  trace.push({
    ruleId: 'LINE_ITEMS_MATCH_AMOUNT',
    kind: 'HARD',
    passed: lineItemsMatch,
    detail: lineItemsMatch
      ? `Line items sum (${itemsSum.toFixed(2)}) equals invoice amount (${input.amount.toFixed(2)})`
      : `Line items sum (${itemsSum.toFixed(2)}) does not match invoice amount (${input.amount.toFixed(2)})`,
  });
  if (!lineItemsMatch) {
    hardFailures.push('LINE_ITEMS_MATCH_AMOUNT');
  }

  // 3. AMOUNT_WITHIN_CAP (HARD)
  const amountWithinCap = input.amount.lte(config.perInvoiceCap);
  trace.push({
    ruleId: 'AMOUNT_WITHIN_CAP',
    kind: 'HARD',
    passed: amountWithinCap,
    detail: amountWithinCap
      ? `Amount (${input.amount.toFixed(2)}) is within cap (${config.perInvoiceCap.toFixed(2)})`
      : `Amount (${input.amount.toFixed(2)}) exceeds cap (${config.perInvoiceCap.toFixed(2)})`,
  });
  if (!amountWithinCap) {
    hardFailures.push('AMOUNT_WITHIN_CAP');
  }

  // 4. AMOUNT_WITHIN_COUNTERPARTY_LIMIT (HARD)
  const counterpartyLimit = facts.counterparty?.perInvoiceLimit ?? null;
  const withinCounterpartyLimit =
    counterpartyLimit === null || input.amount.lte(counterpartyLimit);
  trace.push({
    ruleId: 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT',
    kind: 'HARD',
    passed: withinCounterpartyLimit,
    detail:
      counterpartyLimit === null
        ? 'Counterparty has no per-invoice limit (or counterparty row missing)'
        : withinCounterpartyLimit
        ? `Amount (${input.amount.toFixed(2)}) is within counterparty limit (${counterpartyLimit.toFixed(2)})`
        : `Amount (${input.amount.toFixed(2)}) exceeds counterparty limit (${counterpartyLimit.toFixed(2)})`,
  });
  if (!withinCounterpartyLimit) {
    hardFailures.push('AMOUNT_WITHIN_COUNTERPARTY_LIMIT');
  }

  // 5. COUNTERPARTY_NOT_BLOCKED (HARD)
  const notBlocked = !facts.counterparty || facts.counterparty.status !== 'BLOCKED';
  trace.push({
    ruleId: 'COUNTERPARTY_NOT_BLOCKED',
    kind: 'HARD',
    passed: notBlocked,
    detail: notBlocked
      ? `Counterparty is not blocked (status: ${facts.counterparty ? facts.counterparty.status : 'NOT_FOUND'})`
      : `Counterparty is BLOCKED`,
  });
  if (!notBlocked) {
    hardFailures.push('COUNTERPARTY_NOT_BLOCKED');
  }

  // 5. NO_ACTIVE_DISPUTE (HARD)
  const noDispute = !facts.counterparty || !facts.counterparty.hasActiveDispute;
  trace.push({
    ruleId: 'NO_ACTIVE_DISPUTE',
    kind: 'HARD',
    passed: noDispute,
    detail: noDispute
      ? `Counterparty dispute check passed`
      : `Counterparty has active dispute`,
  });
  if (!noDispute) {
    hardFailures.push('ACTIVE_DISPUTE');
  }

  // 6. VELOCITY_LIMIT (HARD)
  const velocityPassed = facts.reservingCasesToRecipientInWindow < config.velocityMax;
  trace.push({
    ruleId: 'VELOCITY_LIMIT',
    kind: 'HARD',
    passed: velocityPassed,
    detail: velocityPassed
      ? `Trailing reserving cases (${facts.reservingCasesToRecipientInWindow}) < limit (${config.velocityMax})`
      : `Velocity limit exceeded: ${facts.reservingCasesToRecipientInWindow} reserving case(s) found (max allowed: < ${config.velocityMax})`,
  });
  if (!velocityPassed) {
    hardFailures.push('VELOCITY_LIMIT');
  }

  // 7. AGENT_COOLDOWN (HARD)
  let cooldownPassed = true;
  let elapsedSeconds: number | null = null;
  if (facts.lastReservingCaseAtForAgent !== null) {
    elapsedSeconds = Math.max(0, (now.getTime() - facts.lastReservingCaseAtForAgent.getTime()) / 1000);
    cooldownPassed = elapsedSeconds >= config.cooldownSeconds;
  }
  trace.push({
    ruleId: 'AGENT_COOLDOWN',
    kind: 'HARD',
    passed: cooldownPassed,
    detail: cooldownPassed
      ? `Cooldown check passed (elapsed: ${elapsedSeconds !== null ? elapsedSeconds.toFixed(1) : 'none'}s, requirement: ${config.cooldownSeconds}s)`
      : `Agent cooldown active (elapsed: ${elapsedSeconds !== null ? elapsedSeconds.toFixed(1) : '0'}s < required ${config.cooldownSeconds}s)`,
  });
  if (!cooldownPassed) {
    hardFailures.push('AGENT_COOLDOWN');
  }

  // 8. COUNTERPARTY_KNOWN (SOFT by default, HARD if POLICY_UNKNOWN_COUNTERPARTY_OUTCOME=VETO)
  const counterpartyKnown = facts.counterparty !== null;
  const counterpartyKnownKind: RuleKind =
    config.unknownCounterpartyOutcome === 'VETO' ? 'HARD' : 'SOFT';
  trace.push({
    ruleId: 'COUNTERPARTY_KNOWN',
    kind: counterpartyKnownKind,
    passed: counterpartyKnown,
    detail: counterpartyKnown
      ? `Counterparty is registered`
      : `Counterparty is unknown in registry (outcome: ${config.unknownCounterpartyOutcome})`,
  });
  if (!counterpartyKnown) {
    if (counterpartyKnownKind === 'HARD') {
      hardFailures.push('COUNTERPARTY_KNOWN');
    } else {
      softFailures.push('COUNTERPARTY_KNOWN');
    }
  }

  // 9. CONFIDENCE_THRESHOLD (SOFT)
  const confidencePassed = input.confidence.gte(config.confidenceThreshold);
  trace.push({
    ruleId: 'CONFIDENCE_THRESHOLD',
    kind: 'SOFT',
    passed: confidencePassed,
    detail: confidencePassed
      ? `Confidence ${input.confidence.toFixed(3)} >= threshold ${config.confidenceThreshold.toFixed(3)}`
      : `Confidence ${input.confidence.toFixed(3)} < threshold ${config.confidenceThreshold.toFixed(3)}`,
  });
  if (!confidencePassed) {
    softFailures.push('CONFIDENCE_THRESHOLD');
  }

  // 10. AUTONOMY_ALLOWS_AUTO (SOFT)
  const autonomyPassed = facts.agentLevel === 'L2_BOUNDED';
  trace.push({
    ruleId: 'AUTONOMY_ALLOWS_AUTO',
    kind: 'SOFT',
    passed: autonomyPassed,
    detail: autonomyPassed
      ? `Agent autonomy level '${facts.agentLevel}' allows autonomous clearance`
      : `Agent autonomy level '${facts.agentLevel}' does not allow autonomous clearance`,
  });
  if (!autonomyPassed) {
    softFailures.push('AUTONOMY_ALLOWS_AUTO');
  }

  // Determine wouldHaveBeen at L2 (where AUTONOMY_ALLOWS_AUTO passes)
  const l2SoftFailures = softFailures.filter((id) => id !== 'AUTONOMY_ALLOWS_AUTO');
  let wouldHaveBeen: 'CLEARED' | 'ESCALATED' | 'VETOED';
  if (hardFailures.length > 0) {
    wouldHaveBeen = 'VETOED';
  } else if (l2SoftFailures.length > 0) {
    wouldHaveBeen = 'ESCALATED';
  } else {
    wouldHaveBeen = 'CLEARED';
  }

  // Final outcome determination
  let outcome: PolicyOutcome;
  let reasons: string[];

  if (facts.agentLevel === 'L0_OBSERVE') {
    outcome = 'OBSERVED';
    reasons = wouldHaveBeen === 'VETOED' ? hardFailures : wouldHaveBeen === 'ESCALATED' ? l2SoftFailures : [];
  } else if (hardFailures.length > 0) {
    outcome = 'VETOED';
    reasons = hardFailures;
  } else if (softFailures.length > 0) {
    outcome = 'ESCALATED';
    reasons = softFailures;
  } else {
    outcome = 'CLEARED';
    reasons = [];
  }

  return {
    outcome,
    reasons,
    ...(facts.agentLevel === 'L0_OBSERVE' ? { wouldHaveBeen } : {}),
    trace,
    policyVersion: config.policyVersion,
    configSnapshot: config.snapshot(),
    evaluatedAt: now.toISOString(),
  };
}
