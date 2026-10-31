import React, { useState, useEffect, useCallback } from 'react';
import {
  api,
  ScenarioItem,
  AgentRunResult,
  PublicConfigSchema,
} from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { z } from 'zod';

export interface AgentLabViewProps {
  role: 'admin' | 'viewer';
}

type PublicConfig = z.infer<typeof PublicConfigSchema>;

export const AgentLabView: React.FC<AgentLabViewProps> = ({ role }) => {
  const [scenarios, setScenarios] = useState<ScenarioItem[]>([]);
  const [selectedScenario, setSelectedScenario] = useState<ScenarioItem | null>(null);
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<AgentRunResult | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [scenData, conf] = await Promise.all([
        api.getScenarios(),
        api.getPublicConfig(),
      ]);
      setScenarios(scenData.scenarios);
      setPublicConfig(conf);
      if (scenData.scenarios.length > 0 && !selectedScenario) {
        setSelectedScenario(scenData.scenarios[0]);
      }
    } catch (err) {
      console.error('Failed to load Agent Lab data:', err);
    }
  }, [selectedScenario]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRun = async (mode: 'replay' | 'live') => {
    if (!selectedScenario) return;

    try {
      setRunning(true);
      setErrorNotice(null);
      setRunResult(null);

      const result = await api.runAgent({
        scenarioId: selectedScenario.id,
        mode,
      });
      setRunResult(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent run failed';
      setErrorNotice(msg);
    } finally {
      setRunning(false);
    }
  };

  const viewerCanReplay = role === 'admin' || (publicConfig?.viewerCanRunReplay ?? false);
  const liveEnabled = publicConfig?.liveModeEnabled ?? false;

  const ruleTraceResults = (runResult?.decisionTrace as {
    ruleResults?: Array<{ ruleId: string; kind: string; passed: boolean; detail?: string }>;
  })?.ruleResults ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Top Banner / Scenarios Selector */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Autonomous Billing Agent Scenarios</h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
              Execute deterministic replay runs or live LLM evaluations through the Meridian clearinghouse.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              className="btn btn-primary"
              onClick={() => handleRun('replay')}
              disabled={running || !viewerCanReplay || !selectedScenario}
              title={
                !viewerCanReplay
                  ? 'Replay runs are disabled for viewers on this environment'
                  : 'Execute deterministic scenario replay'
              }
            >
              {running ? 'Executing...' : 'Run (replay)'}
            </button>

            <button
              className="btn btn-secondary"
              onClick={() => handleRun('live')}
              disabled={running || !liveEnabled || role === 'viewer' || !selectedScenario}
              title={
                !liveEnabled
                  ? 'Live mode disabled by server config'
                  : role === 'viewer'
                  ? 'Viewers cannot trigger live runs'
                  : 'Execute live LLM agent invocation'
              }
            >
              Run (live)
            </button>
          </div>
        </div>

        {/* Scenario Pill Selector */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          {scenarios.map((scen) => (
            <button
              key={scen.id}
              className={`btn ${selectedScenario?.id === scen.id ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '0.78rem', padding: '6px 12px' }}
              onClick={() => {
                setSelectedScenario(scen);
                setRunResult(null);
                setErrorNotice(null);
              }}
            >
              {scen.id} ({scen.expectedOutcome})
            </button>
          ))}
        </div>

        {selectedScenario && (
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--color-bg)',
              borderRadius: 6,
              border: '1px solid var(--color-border)',
              fontSize: '0.82rem',
            }}
          >
            <strong>Description:</strong> {selectedScenario.description}
            <div style={{ marginTop: 4, color: 'var(--color-text-dim)' }}>
              Recipient: {selectedScenario.request.recipientEmail} | Amount: ${selectedScenario.request.amount}{' '}
              {selectedScenario.request.currency}
            </div>
          </div>
        )}
      </div>

      {/* Error / Cooldown Banner */}
      {errorNotice && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: 'var(--color-danger-bg)',
            color: 'var(--color-danger)',
            border: '1px solid rgba(239, 68, 68, 0.4)',
            borderRadius: 6,
            fontSize: '0.85rem',
          }}
        >
          <div style={{ fontWeight: 600 }}>Execution Failed: {errorNotice}</div>
          {errorNotice.includes('AGENT_COOLDOWN') && (
            <div style={{ marginTop: 4, color: 'var(--color-text-main)', fontSize: '0.8rem' }}>
              <strong>AGENT_COOLDOWN explanation:</strong> The autonomous agent was recently invoked and is currently
              within its mandatory cooldown rate-limiting window. Wait until the window elapses or switch to another scenario.
            </div>
          )}
          {errorNotice.includes('VIEWER_REPLAY_CAP_EXCEEDED') && (
            <div style={{ marginTop: 4, color: 'var(--color-text-main)', fontSize: '0.8rem' }}>
              <strong>Rate limit reached:</strong> Viewers are capped to a maximum number of replay runs per hour.
            </div>
          )}
        </div>
      )}

      {/* Side-by-Side Proposal vs Decision */}
      {runResult && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
          {/* Left: Agent Proposal */}
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '1px solid var(--color-border)',
                paddingBottom: 8,
              }}
            >
              <h3 style={{ fontSize: '0.92rem', fontWeight: 600 }}>Agent Proposal</h3>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {runResult.agentProposal.replayed && (
                  <span className="status-pill status-observed">Replayed</span>
                )}
                {runResult.agentProposal.aliasApplied && (
                  <span
                    className="status-pill status-observed"
                    title={`Original recipient: ${runResult.agentProposal.originalRecipient}`}
                  >
                    Aliased for repeatability
                  </span>
                )}
                {runResult.agentProposal.confidence !== null && (
                  <span className="tabular-nums" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                    Confidence: {(runResult.agentProposal.confidence * 100).toFixed(0)}%
                  </span>
                )}
              </div>
            </div>

            <div style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)' }}>
              Provider: {runResult.agentProposal.provider} | Model: {runResult.agentProposal.model} | Recorded:{' '}
              {new Date(runResult.agentProposal.recordedAt).toLocaleString()}
            </div>

            {runResult.agentProposal.aliasApplied && (
              <div
                style={{
                  fontSize: '0.78rem',
                  padding: '6px 10px',
                  backgroundColor: 'rgba(59, 130, 246, 0.1)',
                  color: 'var(--color-primary)',
                  borderRadius: 4,
                  border: '1px solid rgba(59, 130, 246, 0.2)',
                }}
              >
                <strong>Aliased for repeatability:</strong> Model proposed{' '}
                <code>{runResult.agentProposal.originalRecipient}</code>; runner aliased recipient to ensure
                independent velocity slots across repeated runs.
              </div>
            )}

            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Agent Tool-Call Arguments:
              </div>
              <pre className="code-view" style={{ maxHeight: 200 }}>
                {JSON.stringify(runResult.agentProposal.toolCall, null, 2)}
              </pre>
            </div>

            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Model Output (Rendered as Plain Text):
              </div>
              <div
                style={{
                  padding: 10,
                  backgroundColor: 'var(--color-bg)',
                  borderRadius: 6,
                  border: '1px solid var(--color-border)',
                  fontSize: '0.82rem',
                  fontFamily: 'var(--font-sans)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {runResult.agentProposal.modelText || '(no plain text returned)'}
              </div>
            </div>
          </div>

          {/* Right: Meridian Decision */}
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '1px solid var(--color-border)',
                paddingBottom: 8,
              }}
            >
              <h3 style={{ fontSize: '0.92rem', fontWeight: 600 }}>Meridian Decision</h3>
              <StatusPill status={runResult.decisionOutcome} />
            </div>

            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Decision Reasons:
              </div>
              {runResult.decisionReasons.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>None</div>
              ) : (
                <ul style={{ paddingLeft: 18, fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {runResult.decisionReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Policy Rules Evaluation Trace:
              </div>
              {ruleTraceResults.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>No trace available</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: '4px 6px' }}>Rule</th>
                      <th style={{ padding: '4px 6px' }}>Kind</th>
                      <th style={{ padding: '4px 6px' }}>Result</th>
                      <th style={{ padding: '4px 6px' }}>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ruleTraceResults.map((tr, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                        <td className="font-mono" style={{ padding: '4px 6px' }}>{tr.ruleId}</td>
                        <td style={{ padding: '4px 6px' }}>{tr.kind}</td>
                        <td style={{ padding: '4px 6px' }}>
                          <StatusPill status={tr.passed ? 'PASS' : 'FAIL'} />
                        </td>
                        <td style={{ padding: '4px 6px', color: 'var(--color-text-dim)' }}>
                          {tr.detail ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
