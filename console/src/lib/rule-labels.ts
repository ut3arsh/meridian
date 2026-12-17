/**
 * Single canonical dictionary of policy rule labels, status descriptions, and color tokens.
 * Used across AG Grid views, Studio custom widgets, Agent Lab, and Trust Auditor tool outputs.
 */

export interface RuleMeta {
  id: string;
  label: string;
  shortExplanation: string;
  kind: 'HARD' | 'SOFT';
  colorToken: 'red' | 'amber' | 'green' | 'slate' | 'indigo';
}

export interface StatusMeta {
  status: string;
  label: string;
  shortExplanation: string;
  colorToken: 'green' | 'amber' | 'red' | 'slate' | 'indigo';
}

export interface PolicyRuleMetaContext {
  perInvoiceCap?: string | number;
  velocityMax?: number;
  velocityWindowDays?: number;
  cooldownSeconds?: number;
  confidenceThreshold?: string | number;
  allowedCurrencies?: readonly string[];
}

export const POLICY_RULE_IDS = [
  'CURRENCY_ALLOWED',
  'LINE_ITEMS_MATCH_AMOUNT',
  'AMOUNT_WITHIN_CAP',
  'AMOUNT_WITHIN_COUNTERPARTY_LIMIT',
  'COUNTERPARTY_NOT_BLOCKED',
  'NO_ACTIVE_DISPUTE',
  'VELOCITY_LIMIT',
  'AGENT_COOLDOWN',
  'COUNTERPARTY_KNOWN',
  'CONFIDENCE_THRESHOLD',
  'AUTONOMY_ALLOWS_AUTO',
] as const;

export type PolicyRuleId = (typeof POLICY_RULE_IDS)[number];

export const RULE_DICTIONARY: Record<string, RuleMeta> = {
  AMOUNT_WITHIN_CAP: {
    id: 'AMOUNT_WITHIN_CAP',
    label: 'Per-Invoice Cap ($100.00)',
    shortExplanation: 'Invoice total must not exceed the global deterministic cap of $100.00.',
    kind: 'HARD',
    colorToken: 'red',
  },
  INVOICE_CAP: {
    id: 'INVOICE_CAP',
    label: 'Per-Invoice Cap ($100.00)',
    shortExplanation: 'Invoice total must not exceed the global deterministic cap of $100.00.',
    kind: 'HARD',
    colorToken: 'red',
  },
  VELOCITY_LIMIT: {
    id: 'VELOCITY_LIMIT',
    label: 'Velocity Limit (1 / 7d)',
    shortExplanation: 'Maximum 1 invoice per recipient counterparty within rolling 7-day velocity window.',
    kind: 'HARD',
    colorToken: 'red',
  },
  AGENT_COOLDOWN: {
    id: 'AGENT_COOLDOWN',
    label: 'Agent Cooldown (60s)',
    shortExplanation: 'Enforces a 60-second cooldown period between submissions from the same agent.',
    kind: 'HARD',
    colorToken: 'red',
  },
  COUNTERPARTY_NOT_BLOCKED: {
    id: 'COUNTERPARTY_NOT_BLOCKED',
    label: 'Counterparty Active',
    shortExplanation: 'Recipient counterparty must not be in BLOCKED state.',
    kind: 'HARD',
    colorToken: 'red',
  },
  NO_ACTIVE_DISPUTE: {
    id: 'NO_ACTIVE_DISPUTE',
    label: 'No Active Disputes',
    shortExplanation: 'Counterparty must have zero active payment disputes or chargebacks.',
    kind: 'HARD',
    colorToken: 'red',
  },
  NO_ACTIVE_DISPUTES: {
    id: 'NO_ACTIVE_DISPUTES',
    label: 'No Active Disputes',
    shortExplanation: 'Counterparty must have zero active payment disputes or chargebacks.',
    kind: 'HARD',
    colorToken: 'red',
  },
  CURRENCY_ALLOWED: {
    id: 'CURRENCY_ALLOWED',
    label: 'Currency Restricted (USD)',
    shortExplanation: 'Transaction currency must match the configured whitelist (USD only).',
    kind: 'HARD',
    colorToken: 'red',
  },
  ALLOWED_CURRENCY: {
    id: 'ALLOWED_CURRENCY',
    label: 'Currency Restricted (USD)',
    shortExplanation: 'Transaction currency must match the configured whitelist (USD only).',
    kind: 'HARD',
    colorToken: 'red',
  },
  LINE_ITEMS_MATCH_AMOUNT: {
    id: 'LINE_ITEMS_MATCH_AMOUNT',
    label: 'Line Items Sum Match',
    shortExplanation: 'Sum of individual line items must exactly equal the requested invoice amount.',
    kind: 'HARD',
    colorToken: 'red',
  },
  AMOUNT_WITHIN_COUNTERPARTY_LIMIT: {
    id: 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT',
    label: 'Counterparty Amount Limit',
    shortExplanation: 'Invoice amount must not exceed the specific counterparty agreed limit.',
    kind: 'HARD',
    colorToken: 'red',
  },
  COUNTERPARTY_LIMIT: {
    id: 'COUNTERPARTY_LIMIT',
    label: 'Counterparty Amount Limit',
    shortExplanation: 'Invoice amount must not exceed the specific counterparty agreed limit.',
    kind: 'HARD',
    colorToken: 'red',
  },
  COUNTERPARTY_KNOWN: {
    id: 'COUNTERPARTY_KNOWN',
    label: 'Known Counterparty',
    shortExplanation: 'Recipient counterparty must be previously registered in the clearinghouse registry.',
    kind: 'SOFT',
    colorToken: 'amber',
  },
  CONFIDENCE_THRESHOLD: {
    id: 'CONFIDENCE_THRESHOLD',
    label: 'Confidence Threshold (>= 0.70)',
    shortExplanation: 'Agent model self-reported confidence score must meet or exceed 0.70 threshold.',
    kind: 'SOFT',
    colorToken: 'amber',
  },
  AUTONOMY_ALLOWS_AUTO: {
    id: 'AUTONOMY_ALLOWS_AUTO',
    label: 'Autonomy Level Allowance',
    shortExplanation: 'Agent tier must possess L2_BOUNDED autonomy to clear autonomously without escalation.',
    kind: 'SOFT',
    colorToken: 'amber',
  },
};

export const STATUS_DICTIONARY: Record<string, StatusMeta> = {
  CLEARED: {
    status: 'CLEARED',
    label: 'Cleared',
    shortExplanation: 'Passed all policy rules deterministically; approved for payment dispatch.',
    colorToken: 'green',
  },
  ESCALATED: {
    status: 'ESCALATED',
    label: 'Escalated for Review',
    shortExplanation: 'Soft rule exception (new client or low confidence); queued for human review.',
    colorToken: 'amber',
  },
  VETOED: {
    status: 'VETOED',
    label: 'Vetoed',
    shortExplanation: 'Deterministic rejection due to hard policy violation (cap, velocity, dispute, etc.).',
    colorToken: 'red',
  },
  TOKEN_ISSUED: {
    status: 'TOKEN_ISSUED',
    label: 'Token Minted',
    shortExplanation: 'Single-use cryptographic dispatch token minted; awaiting payment execution.',
    colorToken: 'indigo',
  },
  EXECUTED: {
    status: 'EXECUTED',
    label: 'Executed (Open Receivable)',
    shortExplanation: 'Dispatched to payment processor; outstanding receivable awaiting settlement.',
    colorToken: 'indigo',
  },
  SETTLED: {
    status: 'SETTLED',
    label: 'Settled',
    shortExplanation: 'Settlement confirmed and reconciled cryptographically in audit ledger.',
    colorToken: 'green',
  },
  OBSERVED: {
    status: 'OBSERVED',
    label: 'Observed (L0)',
    shortExplanation: 'Observer tier agent action logged to ledger without execution rights.',
    colorToken: 'slate',
  },
  FAILED: {
    status: 'FAILED',
    label: 'Execution Failed',
    shortExplanation: 'External payment provider error or token consumption failure.',
    colorToken: 'red',
  },
  PENDING: {
    status: 'PENDING',
    label: 'Pending Evaluation',
    shortExplanation: 'Case received; policy decision in progress.',
    colorToken: 'slate',
  },
  PASS: {
    status: 'PASS',
    label: 'PASS',
    shortExplanation: 'Deterministic policy check passed.',
    colorToken: 'green',
  },
  FAIL: {
    status: 'FAIL',
    label: 'VETOED',
    shortExplanation: 'Policy rule violation triggered deterministic rejection or escalation.',
    colorToken: 'red',
  },
};

export function getRuleMeta(ruleId?: string | null, config?: PolicyRuleMetaContext): RuleMeta {
  const norm = (ruleId ?? '').trim();
  if (!norm) {
    return {
      id: 'UNKNOWN',
      label: 'Unknown Rule',
      shortExplanation: 'Unspecified rule',
      kind: 'HARD',
      colorToken: 'slate',
    };
  }
  const base = RULE_DICTIONARY[norm];
  if (base) {
    if (!config) return base;
    if (norm === 'AGENT_COOLDOWN' && config.cooldownSeconds !== undefined && config.cooldownSeconds !== null) {
      const secs = Number(config.cooldownSeconds);
      if (Number.isFinite(secs)) {
        return {
          ...base,
          label: `Agent Cooldown (${secs}s)`,
          shortExplanation: `Enforces a ${secs}-second cooldown period between submissions from the same agent.`,
        };
      }
    }
    if ((norm === 'AMOUNT_WITHIN_CAP' || norm === 'INVOICE_CAP') && config.perInvoiceCap !== undefined && config.perInvoiceCap !== null) {
      const cap = Number(config.perInvoiceCap);
      if (Number.isFinite(cap)) {
        const capStr = cap.toFixed(2);
        return {
          ...base,
          label: `Per-Invoice Cap ($${capStr})`,
          shortExplanation: `Invoice total must not exceed the global deterministic cap of $${capStr}.`,
        };
      }
    }
    if (norm === 'VELOCITY_LIMIT' && config.velocityMax !== undefined && config.velocityWindowDays !== undefined) {
      return {
        ...base,
        label: `Velocity Limit (${config.velocityMax} / ${config.velocityWindowDays}d)`,
        shortExplanation: `Maximum ${config.velocityMax} invoice per recipient counterparty within rolling ${config.velocityWindowDays}-day velocity window.`,
      };
    }
    if (norm === 'CONFIDENCE_THRESHOLD' && config.confidenceThreshold !== undefined && config.confidenceThreshold !== null) {
      const thresh = Number(config.confidenceThreshold);
      if (Number.isFinite(thresh)) {
        const tStr = thresh.toFixed(2);
        return {
          ...base,
          label: `Confidence Threshold (>= ${tStr})`,
          shortExplanation: `Agent model self-reported confidence score must meet or exceed ${tStr} threshold.`,
        };
      }
    }
    if ((norm === 'CURRENCY_ALLOWED' || norm === 'ALLOWED_CURRENCY') && Array.isArray(config.allowedCurrencies) && config.allowedCurrencies.length > 0) {
      const list = config.allowedCurrencies.join(', ');
      return {
        ...base,
        label: `Currency Restricted (${list})`,
        shortExplanation: `Transaction currency must match the configured whitelist (${list} only).`,
      };
    }
    return base;
  }
  return {
    id: norm,
    label: norm.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
    shortExplanation: `Policy rule ${norm}`,
    kind: norm.startsWith('SOFT_') ? 'SOFT' : 'HARD',
    colorToken: norm.startsWith('SOFT_') ? 'amber' : 'red',
  };
}

export function getStatusMeta(status?: string | null): StatusMeta {
  const norm = (status ?? '').trim().toUpperCase();
  if (!norm) {
    return {
      status: 'UNKNOWN',
      label: 'Unknown',
      shortExplanation: 'Unspecified status',
      colorToken: 'slate',
    };
  }
  if (STATUS_DICTIONARY[norm]) {
    return STATUS_DICTIONARY[norm];
  }
  return {
    status: norm,
    label: norm,
    shortExplanation: `Status ${norm}`,
    colorToken: 'slate',
  };
}

/** Canonical alias dictionary for views and custom widgets */
export const ruleLabels: Record<string, RuleMeta> = RULE_DICTIONARY;
