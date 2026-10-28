import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';

interface PolicyData {
  activePolicy: {
    softFloorAmount: number;
    hardCeilingAmount: number;
    rules: Record<string, { kind: string; threshold?: number; allowed?: boolean }>;
  };
  isFrozen: boolean;
  sha256: string;
}

export const PolicyView: React.FC = () => {
  const [policyData, setPolicyData] = useState<PolicyData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPolicy = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.getPolicy();
      setPolicyData(res as PolicyData);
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
    ? Object.entries(policyData.activePolicy.rules).map(([name, conf]) => ({
        name,
        kind: conf.kind,
        details: conf.threshold !== undefined ? `Threshold: ${conf.threshold}` : 'Active',
      }))
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Policy Meta Card */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Policy Rules & Guardrails</h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
              Immutable policy configuration enforcing clearinghouse risk boundaries.
            </p>
          </div>
          <button className="btn btn-secondary" onClick={loadPolicy} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--color-danger-bg)',
              color: 'var(--color-danger)',
              borderRadius: 6,
              fontSize: '0.85rem',
            }}
          >
            {error}
          </div>
        )}

        {policyData && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 14,
              padding: '12px 16px',
              backgroundColor: 'var(--color-bg)',
              borderRadius: 6,
              border: '1px solid var(--color-border)',
            }}
          >
            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Status</div>
              <div style={{ marginTop: 4 }}>
                <StatusPill
                  status={policyData.isFrozen ? 'VALID' : 'PENDING'}
                  label={policyData.isFrozen ? 'FROZEN / IMMUTABLE' : 'UNFROZEN'}
                />
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Soft Floor Amount</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                ${policyData.activePolicy.softFloorAmount.toFixed(2)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>Hard Ceiling Amount</div>
              <div className="tabular-nums" style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: 2 }}>
                ${policyData.activePolicy.hardCeilingAmount.toFixed(2)}
              </div>
            </div>

            <div style={{ gridColumn: 'span 3', marginTop: 6 }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>Policy SHA-256 Fingerprint</div>
              <div
                className="font-mono"
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--color-accent)',
                  wordBreak: 'break-all',
                  marginTop: 2,
                }}
              >
                {policyData.sha256}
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
              <th style={{ padding: '8px 12px' }}>Enforcement</th>
            </tr>
          </thead>
          <tbody>
            {rulesList.map((rule) => (
              <tr key={rule.name} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                <td className="font-mono" style={{ padding: '8px 12px', fontWeight: 600 }}>
                  {rule.name}
                </td>
                <td style={{ padding: '8px 12px' }}>
                  <span
                    className="status-pill status-observed"
                    style={{
                      color: rule.kind === 'HARD' ? 'var(--color-danger)' : 'var(--color-warning)',
                    }}
                  >
                    {rule.kind}
                  </span>
                </td>
                <td style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>{rule.details}</td>
                <td style={{ padding: '8px 12px' }}>
                  <StatusPill status="ACTIVE" label="ENFORCED" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
