import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { PolicyConfigSnapshot } from './policy-types.js';

export const POLICY_VERSION = '1.0.0';

export interface PolicyConfig {
  readonly policyVersion: string;
  readonly perInvoiceCap: Prisma.Decimal;
  readonly velocityWindowDays: number;
  readonly velocityMax: number;
  readonly cooldownSeconds: number;
  readonly confidenceThreshold: Prisma.Decimal;
  readonly allowedCurrencies: readonly string[];
  readonly unknownCounterpartyOutcome: 'ESCALATE' | 'VETO';
  snapshot(): PolicyConfigSnapshot;
}

export function buildPolicyConfig(overrides: Partial<{
  policyVersion: string;
  perInvoiceCap: string | Prisma.Decimal;
  velocityWindowDays: number;
  velocityMax: number;
  cooldownSeconds: number;
  confidenceThreshold: string | Prisma.Decimal;
  allowedCurrencies: string[] | readonly string[];
  unknownCounterpartyOutcome: 'ESCALATE' | 'VETO';
}> = {}): PolicyConfig {
  const version = overrides.policyVersion ?? POLICY_VERSION;
  const perInvoiceCap = overrides.perInvoiceCap
    ? overrides.perInvoiceCap instanceof Prisma.Decimal
      ? overrides.perInvoiceCap
      : new Prisma.Decimal(overrides.perInvoiceCap)
    : new Prisma.Decimal(env.POLICY_PER_INVOICE_CAP);
  const velocityWindowDays = overrides.velocityWindowDays ?? env.POLICY_VELOCITY_WINDOW_DAYS;
  const velocityMax = overrides.velocityMax ?? env.POLICY_VELOCITY_MAX;
  const cooldownSeconds = overrides.cooldownSeconds ?? env.POLICY_COOLDOWN_SECONDS;
  const confidenceThreshold = overrides.confidenceThreshold
    ? overrides.confidenceThreshold instanceof Prisma.Decimal
      ? overrides.confidenceThreshold
      : new Prisma.Decimal(overrides.confidenceThreshold)
    : new Prisma.Decimal(env.POLICY_CONFIDENCE_THRESHOLD);
  const allowedCurrencies = Object.freeze(
    (overrides.allowedCurrencies ?? env.POLICY_ALLOWED_CURRENCIES.split(','))
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
  );
  const unknownCounterpartyOutcome =
    overrides.unknownCounterpartyOutcome ?? (env.POLICY_UNKNOWN_COUNTERPARTY_OUTCOME as 'ESCALATE' | 'VETO');

  const config: PolicyConfig = Object.freeze({
    policyVersion: version,
    perInvoiceCap,
    velocityWindowDays,
    velocityMax,
    cooldownSeconds,
    confidenceThreshold,
    allowedCurrencies,
    unknownCounterpartyOutcome,
    snapshot(): PolicyConfigSnapshot {
      return Object.freeze({
        policyVersion: version,
        perInvoiceCap: perInvoiceCap.toFixed(2),
        velocityWindowDays,
        velocityMax,
        cooldownSeconds,
        confidenceThreshold: confidenceThreshold.toFixed(3),
        allowedCurrencies: [...allowedCurrencies],
        unknownCounterpartyOutcome,
      });
    },
  });

  return config;
}

export const defaultPolicyConfig = buildPolicyConfig();
