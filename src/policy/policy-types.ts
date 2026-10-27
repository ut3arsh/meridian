import { AutonomyLevel, CounterpartyStatus, Prisma } from '@prisma/client';

export type RuleKind = 'HARD' | 'SOFT';

export type PolicyOutcome = 'CLEARED' | 'ESCALATED' | 'VETOED' | 'OBSERVED';

export interface PolicyRuleTrace {
  ruleId: string;
  kind: RuleKind;
  passed: boolean;
  detail: string;
}

export interface PolicyConfigSnapshot {
  policyVersion: string;
  perInvoiceCap: string;
  velocityWindowDays: number;
  velocityMax: number;
  cooldownSeconds: number;
  confidenceThreshold: string;
  allowedCurrencies: string[];
  unknownCounterpartyOutcome: 'ESCALATE' | 'VETO';
}

export interface PolicyDecision {
  outcome: PolicyOutcome;
  reasons: string[];
  wouldHaveBeen?: 'CLEARED' | 'ESCALATED' | 'VETOED';
  trace: PolicyRuleTrace[];
  policyVersion: string;
  configSnapshot: PolicyConfigSnapshot;
  evaluatedAt: string;
}

export interface PolicyLineItemInput {
  name: string;
  quantity: number;
  unitAmount: Prisma.Decimal;
}

export interface PolicyInput {
  recipientEmail: string;
  amount: Prisma.Decimal;
  currency: string;
  lineItems: PolicyLineItemInput[];
  confidence: Prisma.Decimal;
}

export interface CounterpartyFact {
  status: CounterpartyStatus;
  hasActiveDispute: boolean;
  perInvoiceLimit?: Prisma.Decimal | null;
}

export interface PolicyFacts {
  agentLevel: AutonomyLevel;
  counterparty: CounterpartyFact | null;
  reservingCasesToRecipientInWindow: number;
  lastReservingCaseAtForAgent: Date | null;
}
