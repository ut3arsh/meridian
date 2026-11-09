import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { ErrorAlert } from '../components/ErrorAlert.js';
import { getRuleMeta } from '../lib/rule-labels.js';

interface TrustSummaryResponse {
  countsByStatus?: Record<string, number>;
  ruleFailureCounts?: Record<string, number>;
  settledCount?: number;
  avgTimeToSettleSeconds?: number | null;
}

interface PolicyResponse {
  policyVersion: string;
  config: {
    policyVersion: string;
    perInvoiceCap: string;
    velocityWindowDays: number;
    velocityMax: number;
    cooldownSeconds: number;
    confidenceThreshold: string;
    allowedCurrencies: readonly string[];
    unknownCounterpartyOutcome: 'ESCALATE' | 'VETO';
  };
}

function getRuleHitCount(ruleId: string, counts?: Record<string, number>): number {
  if (!counts) return 0;
  if (typeof counts[ruleId] === 'number') return counts[ruleId];
  // Check common aliases
  if (ruleId === 'AMOUNT_WITHIN_CAP' && typeof counts['POLICY_INVOICE_CAP'] === 'number') {
    return counts['POLICY_INVOICE_CAP'];
  }
  if (ruleId === 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT' && typeof counts['COUNTERPARTY_LIMIT'] === 'number') {
    return counts['COUNTERPARTY_LIMIT'];
  }
  if (ruleId === 'NO_ACTIVE_DISPUTE' && typeof counts['ACTIVE_DISPUTE'] === 'number') {
    return counts['ACTIVE_DISPUTE'];
  }
  if (ruleId === 'CURRENCY_ALLOWED' && typeof counts['ALLOWED_CURRENCY'] === 'number') {
    return counts['ALLOWED_CURRENCY'];
  }
  return 0;
}

export const PolicyView: React.FC = () => {
  const [policyData, setPolicyData] = useState<PolicyResponse | null>(null);
  const [trustSummary, setTrustSummary] = useState<TrustSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPolicy = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [res, summary] = await Promise.all([
        api.getPolicy(),
        api.getTrustSummary().catch((e) => {
          console.warn('[PolicyView] Could not load trust summary hit counts:', e);
          return null;
        }),
      ]);
      setPolicyData(res as PolicyResponse);
      setTrustSummary(summary as TrustSummaryResponse | null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load policy');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPolicy();
  }, [loadPolicy]);

  const rulesList = policyData
    ? [
        {
          name: 'AMOUNT_WITHIN_CAP',
          kind: 'HARD',
          details: `Max $${policyData.config.perInvoiceCap} per invoice (POLICY_PER_INVOICE_CAP)`,
        },
        {
          name: 'LINE_ITEMS_MATCH_AMOUNT',
          kind: 'HARD',
          details: 'Exact decimal sum of line items matches total amount',
        },
        {
          name: 'CURRENCY_ALLOWED',
          kind: 'HARD',
          details: `Allowed currencies: ${policyData.config.allowedCurrencies.join(', ')}`,
        },
        {
          name: 'AMOUNT_WITHIN_COUNTERPARTY_LIMIT',
          kind: 'HARD',
          details: 'Amount <= counterparty perInvoiceLimit (if configured)',
        },
        {
          name: 'COUNTERPARTY_NOT_BLOCKED',
          kind: 'HARD',
          details: 'Counterparty status must not be BLOCKED',
        },
        {
          name: 'NO_ACTIVE_DISPUTE',
          kind: 'HARD',
          details: 'Counterparty hasActiveDispute must be false',
        },
        {
          name: 'VELOCITY_LIMIT',
          kind: 'HARD',
          details: `Max ${policyData.config.velocityMax} case(s) per recipient per ${policyData.config.velocityWindowDays} days`,
        },
        {
          name: 'AGENT_COOLDOWN',
          kind: 'HARD',
          details: `Minimum ${policyData.config.cooldownSeconds}s between submissions for same agent`,
        },
        {
          name: 'COUNTERPARTY_KNOWN',
          kind: 'SOFT',
          details: `Counterparty exists in directory (${policyData.config.unknownCounterpartyOutcome === 'VETO' ? 'VETO' : 'ESCALATE'} if unknown)`,
        },
        {
          name: 'CONFIDENCE_THRESHOLD',
          kind: 'SOFT',
          details: `Agent declared confidence >= ${policyData.config.confidenceThreshold} (escalates below)`,
        },
        {
          name: 'AUTONOMY_ALLOWS_AUTO',
          kind: 'SOFT',
          details: 'Requires L2_BOUNDED autonomy tier (L1_ASSIST always escalates)',
        },
      ]
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Policy Meta Card */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Policy Rules & Guardrails</h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
              Deterministic clearinghouse policy boundaries. Configuration snapshots are immutably bound into every decision audit trail.
            </p>
          </div>
          <button className="btn btn-secondary" onClick={loadPolicy} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {error && (
          <ErrorAlert
            title="Failed to Load Policy Configuration"
            message="Could not retrieve policy parameters from the database. The clearinghouse service may be temporarily unavailable."
            error={error}
            onRetry={loadPolicy}
          />
        )}

        {policyData && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: 14,
              padding: '12px 16px',
              backgroundColor: 'var(--color-bg)',
              borderRadius: 6,
              border: '1px solid var(--color-border)',
            }}
          >
            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Policy Status</div>
              <div style={{ marginTop: 4 }}>
                <StatusPill status="VALID" label="Config snapshot recorded in every decision" />
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Per-Invoice Cap</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                ${policyData.config.perInvoiceCap}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Velocity Limit</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                {policyData.config.velocityMax} / {policyData.config.velocityWindowDays}d
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Agent Cooldown</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                {policyData.config.cooldownSeconds}s
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Confidence Floor</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                {policyData.config.confidenceThreshold}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Allowed Currencies</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                {policyData.config.allowedCurrencies.join(', ')}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Unknown Counterparty</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                {policyData.config.unknownCounterpartyOutcome}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Policy Version</div>
              <div className="font-mono" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                v{policyData.policyVersion}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Rules Table */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={{ fontSize: '0.92rem', fontWeight: 600 }}>Active Decision Rules</h3>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
              <th style={{ padding: '8px 12px' }}>Rule Identifier</th>
              <th style={{ padding: '8px 12px' }}>Kind</th>
              <th style={{ padding: '8px 12px' }}>Parameters / Threshold</th>
              <th style={{ padding: '8px 12px' }}>7-Day Violations</th>
            </tr>
          </thead>
          <tbody>
            {rulesList.map((rule) => {
              const meta = getRuleMeta(rule.name);
              const hitCount = getRuleHitCount(rule.name, trustSummary?.ruleFailureCounts);
              return (
                <tr key={rule.name} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                  <td style={{ padding: '8px 12px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                        {meta.label}
                      </span>
                      <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>
                        {rule.name}
                      </span>
                    </div>
                  </td>
                  <td style={{ padding: '8px 12px' }}>
                    <span
                      className="status-pill status-observed"
                      style={{
                        color: rule.kind === 'HARD' ? 'var(--color-danger)' : 'var(--color-warning)',
                        fontWeight: 600,
                      }}
                    >
                      {rule.kind}
                    </span>
                  </td>
                  <td style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>
                    <div>{rule.details}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
                      {meta.shortExplanation}
                    </div>
                  </td>
                  <td style={{ padding: '8px 12px' }}>
                    <span
                      data-testid={`rule-hits-${rule.name}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontFamily: 'monospace',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        padding: '3px 8px',
                        borderRadius: 4,
                        backgroundColor: hitCount > 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(255, 255, 255, 0.04)',
                        color: hitCount > 0 ? '#f87171' : 'var(--color-text-dim, #94a3b8)',
                        border: hitCount > 0 ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid var(--color-border)',
                      }}
                      title={`${hitCount} violation triggers recorded in the past 7 days`}
                    >
                      <span className="tabular-nums" style={{ fontWeight: 700 }}>
                        {hitCount}
                      </span>
                      <span>{hitCount === 1 ? 'trigger' : 'triggers'} (7d)</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
