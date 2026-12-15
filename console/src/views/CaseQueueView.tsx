import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, RowSelectedEvent } from 'ag-grid-community';
import { api, CaseRecord, StoredLedgerEntry } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { getRuleMeta } from '../lib/rule-labels.js';
import { meridianGridTheme } from '../theme.js';
import { ErrorAlert } from '../components/ErrorAlert.js';

export interface CaseQueueViewProps {
  role: 'admin' | 'viewer';
}

function formatAge(dateStr: string): string {
  try {
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `${diffDays}d ago`;
  } catch {
    return dateStr;
  }
}

export const CaseQueueView: React.FC<CaseQueueViewProps> = ({ role }) => {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);
  const [showTechnicalColumns, setShowTechnicalColumns] = useState(false);
  const [selectedCase, setSelectedCase] = useState<CaseRecord | null>(null);
  const [caseLedger, setCaseLedger] = useState<StoredLedgerEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);

  // Approval/Rejection Dialog States
  const [actionType, setActionType] = useState<'approve' | 'reject' | null>(null);
  const [approverName, setApproverName] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadCases = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.getCases({ limit: 200 });
      setCases(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch cases');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const filteredCases = useMemo(() => {
    if (!needsReviewOnly) return cases;
    return cases.filter((c) => c.status === 'ESCALATED');
  }, [cases, needsReviewOnly]);

  const handleRowSelected = async (e: RowSelectedEvent<CaseRecord>) => {
    if (e.node.isSelected() && e.data) {
      const selected = e.data;
      setSelectedCase(selected);
      try {
        setLoadingLedger(true);
        const entries = await api.getCaseLedger(selected.id);
        setCaseLedger(entries);
      } catch (err) {
        console.error('Failed to load case ledger entries:', err);
        setCaseLedger([]);
      } finally {
        setLoadingLedger(false);
      }
    }
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !actionType) return;

    if (!approverName.trim()) {
      setActionError('Approver name is required.');
      return;
    }

    if (actionType === 'reject' && !actionNote.trim()) {
      setActionError('Reason note is required for rejections.');
      return;
    }

    try {
      setActionSubmitting(true);
      setActionError(null);

      if (actionType === 'approve') {
        await api.approveCase(selectedCase.id, {
          approver: approverName.trim(),
          note: actionNote.trim() || undefined,
        });
      } else {
        await api.rejectCase(selectedCase.id, {
          approver: approverName.trim(),
          note: actionNote.trim(),
        });
      }

      // Close modal and refresh
      setActionType(null);
      setApproverName('');
      setActionNote('');
      await loadCases();

      // Refresh selected case details
      const updated = await api.getCase(selectedCase.id);
      setSelectedCase(updated);
      const updatedLedger = await api.getCaseLedger(selectedCase.id);
      setCaseLedger(updatedLedger);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setActionSubmitting(false);
    }
  };

  const isSyntheticCase = (c: CaseRecord): boolean => {
    if (c.invoiceId?.startsWith('SYNTH-')) return true;
    if (c.draftInvoiceId?.startsWith('SYNTH-') || c.draftInvoiceId?.startsWith('INV2-DEMO-')) {
      return true;
    }
    if (c.paypalInvoiceNumber?.startsWith('SYNTH-') || c.paypalInvoiceNumber?.startsWith('INV2-DEMO-')) {
      return true;
    }
    if (c.recipientEmail?.includes('example.com')) return true;
    if (typeof c.decisionTraceJson === 'object' && c.decisionTraceJson !== null) {
      const trace = c.decisionTraceJson as { synthetic?: boolean };
      if (trace.synthetic) return true;
    }
    if (typeof c.policyDecision === 'object' && c.policyDecision !== null) {
      const decision = c.policyDecision as { synthetic?: boolean };
      if (decision.synthetic) return true;
    }
    return false;
  };

  const isRealCase = (c: CaseRecord): boolean => {
    return Boolean(
      c.paypalInvoiceNumber &&
        !c.paypalInvoiceNumber.startsWith('SYNTH-') &&
        !c.paypalInvoiceNumber.startsWith('INV2-DEMO-') &&
        !isSyntheticCase(c)
    );
  };

  const columnDefs = useMemo<ColDef<CaseRecord>[]>(() => {
    const cols: ColDef<CaseRecord>[] = [
      {
        headerName: 'Created',
        field: 'createdAt',
        width: 140,
        valueGetter: (p) => (p.data?.createdAt ? formatAge(p.data.createdAt) : ''),
        tooltipValueGetter: (p) =>
          p.data?.createdAt ? new Date(p.data.createdAt).toLocaleString() : '',
      },
    ];

    if (showTechnicalColumns) {
      cols.push({
        headerName: 'Case ID',
        field: 'id',
        width: 130,
        cellRenderer: (p: { value: string }) => {
          return (
            <span
              className="font-mono"
              style={{ fontSize: '0.78rem', cursor: 'pointer' }}
              title={`Click to copy: ${p.value}`}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(p.value);
              }}
            >
              {p.value ? `${p.value.slice(0, 8)}...` : ''}
            </span>
          );
        },
      });
    }

    cols.push(
      {
        headerName: 'Recipient',
        field: 'recipientEmail',
        width: 220,
        filter: 'agTextColumnFilter',
        cellRenderer: (p: { data?: CaseRecord }) => {
          if (!p.data) return null;
          const isReal = isRealCase(p.data);
          const isSynth = isSyntheticCase(p.data);
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {p.data.recipientEmail}
              </span>
              {isReal ? (
                <span
                  style={{
                    fontSize: '0.64rem',
                    fontWeight: 700,
                    padding: '1px 5px',
                    borderRadius: 3,
                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                    color: '#10b981',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                  }}
                  title="Real PayPal sandbox invoice dispatched"
                >
                  REAL
                </span>
              ) : isSynth ? (
                <span
                  style={{
                    fontSize: '0.64rem',
                    fontWeight: 600,
                    padding: '1px 5px',
                    borderRadius: 3,
                    backgroundColor: 'rgba(99, 102, 241, 0.12)',
                    color: '#818cf8',
                    border: '1px solid rgba(99, 102, 241, 0.25)',
                  }}
                  title="Synthetic simulation test case"
                >
                  SYNTH
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        headerName: 'Amount',
        field: 'amount',
        width: 130,
        headerClass: 'text-right',
        cellClass: 'tabular-nums text-right',
        cellRenderer: (p: { data?: CaseRecord }) => {
          if (!p.data) return null;
          const amt = Number(p.data.amount).toFixed(2);
          return (
            <span style={{ fontWeight: 600 }}>
              ${amt} <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>{p.data.currency}</span>
            </span>
          );
        },
      },
      {
        headerName: 'Status',
        field: 'status',
        width: 170,
        filter: 'agTextColumnFilter',
        cellRenderer: (p: { data?: CaseRecord }) => {
          if (!p.data) return null;
          const isReal = isRealCase(p.data);
          const isSynth = isSyntheticCase(p.data);
          return (
            <StatusPill
              status={p.data.status}
              synthetic={!isReal && isSynth}
              isReal={isReal}
            />
          );
        },
      },
      {
        headerName: 'Policy Reasons',
        field: 'reasons',
        width: 240,
        valueFormatter: (p) => (Array.isArray(p.value) ? p.value.join(', ') : ''),
        cellRenderer: (p: { data?: CaseRecord }) => {
          const rawReasons = p.data?.reasons ?? [];
          if (rawReasons.length === 0) {
            return <span style={{ color: 'var(--color-text-dim)', fontSize: '0.78rem' }}>None</span>;
          }
          return (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', overflow: 'hidden' }}>
              {rawReasons.map((r, i) => {
                const meta = getRuleMeta(r);
                return (
                  <span
                    key={i}
                    title={`${meta.label}: ${meta.shortExplanation} (${r})`}
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      padding: '2px 6px',
                      borderRadius: 4,
                      backgroundColor:
                        meta.colorToken === 'red'
                          ? 'rgba(239, 68, 68, 0.15)'
                          : meta.colorToken === 'amber'
                          ? 'rgba(245, 158, 11, 0.15)'
                          : 'rgba(148, 163, 184, 0.15)',
                      color:
                        meta.colorToken === 'red'
                          ? '#ef4444'
                          : meta.colorToken === 'amber'
                          ? '#f59e0b'
                          : 'var(--color-text)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <span>{meta.label}</span>
                    <span className="font-mono" style={{ fontSize: '0.64rem', opacity: 0.65 }}>
                      {r}
                    </span>
                  </span>
                );
              })}
            </div>
          );
        },
      }
    );

    if (showTechnicalColumns) {
      cols.push(
        {
          headerName: 'Agent',
          field: 'agentId',
          width: 140,
          valueGetter: (p) => p.data?.agent?.name ?? p.data?.agentId ?? '',
        },
        {
          headerName: 'Autonomy',
          field: 'autonomyLevel',
          width: 130,
          valueGetter: (p) =>
            p.data?.autonomyLevel ?? p.data?.agent?.autonomyLevel ?? 'L2_BOUNDED',
        }
      );
    }

    return cols;
  }, [showTechnicalColumns]);

  // Policy trace items for detail panel
  const policyTraceItems = useMemo(() => {
    if (!selectedCase?.decisionTraceJson) return [];
    const trace = selectedCase.decisionTraceJson as {
      ruleResults?: Array<{
        ruleId: string;
        kind: string;
        passed: boolean;
        detail?: string;
      }>;
    };
    return trace.ruleResults ?? [];
  }, [selectedCase]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            className={`btn ${needsReviewOnly ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setNeedsReviewOnly((prev) => !prev)}
            style={{ fontSize: '0.8rem' }}
          >
            {needsReviewOnly ? 'Showing: Needs Review' : 'Filter: Needs Review'}
          </button>

          <button
            className={`btn ${showTechnicalColumns ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setShowTechnicalColumns((prev) => !prev)}
            style={{ fontSize: '0.8rem' }}
            title="Toggle technical IDs and autonomy metadata columns"
          >
            {showTechnicalColumns ? 'Hide Tech Columns' : 'Show Tech Columns'}
          </button>

          <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
            Total: {filteredCases.length} cases
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {selectedCase && selectedCase.status === 'ESCALATED' && (
            <>
              <button
                className="btn btn-success"
                disabled={role === 'viewer'}
                title={role === 'viewer' ? 'Read-only viewer role' : 'Approve escalated case'}
                onClick={() => {
                  setActionType('approve');
                  setActionError(null);
                }}
                style={{ fontSize: '0.8rem' }}
              >
                Approve Case
              </button>
              <button
                className="btn btn-danger"
                disabled={role === 'viewer'}
                title={role === 'viewer' ? 'Read-only viewer role' : 'Reject escalated case'}
                onClick={() => {
                  setActionType('reject');
                  setActionError(null);
                }}
                style={{ fontSize: '0.8rem' }}
              >
                Reject Case
              </button>
            </>
          )}

          <button
            className="btn btn-secondary"
            onClick={loadCases}
            disabled={loading}
            style={{ fontSize: '0.8rem' }}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Error state with retry button */}
      {error && (
        <ErrorAlert
          title="Failed to Load Case Queue"
          message="Could not retrieve cases from the clearinghouse database. The service may be restarting or temporarily unreachable."
          error={error}
          onRetry={loadCases}
        />
      )}

      {/* Skeleton Loading State */}
      {loading && cases.length === 0 && (
        <div
          className="card"
          style={{
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            backgroundColor: 'var(--color-bg-card)',
          }}
        >
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              style={{
                height: 38,
                borderRadius: 4,
                backgroundColor: 'var(--color-bg-subtle, rgba(255, 255, 255, 0.04))',
                animation: 'pulse 1.5s infinite',
              }}
            />
          ))}
        </div>
      )}

      {/* Empty State (rendered ONLY when not loading and no error occurred) */}
      {!loading && !error && filteredCases.length === 0 && (
        <div
          className="card"
          style={{
            padding: 48,
            textAlign: 'center',
            backgroundColor: 'var(--color-bg-card)',
            border: '1px dashed var(--color-border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12, color: 'var(--color-text-dim)' }}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
          </div>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, margin: '0 0 6px 0' }}>
            No Cases Found
          </h3>
          <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', margin: '0 0 16px 0' }}>
            {needsReviewOnly
              ? 'There are currently no cases awaiting human review.'
              : 'The clearinghouse queue has no active cases.'}
          </p>
          {needsReviewOnly ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setNeedsReviewOnly(false)}
            >
              Show All Cases
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={loadCases}
            >
              Refresh Case Queue
            </button>
          )}
        </div>
      )}

      {/* Main Grid */}
      {(!loading || cases.length > 0) && filteredCases.length > 0 && (
        <div className="card" style={{ height: 440, padding: 0, overflow: 'hidden' }}>
          <AgGridReact<CaseRecord>
            theme={meridianGridTheme}
            rowData={filteredCases}
            columnDefs={columnDefs}
            rowHeight={42}
            rowSelection={{ mode: 'singleRow' }}
            onRowSelected={handleRowSelected}
            defaultColDef={{
              sortable: true,
              resizable: true,
              suppressHeaderMenuButton: true,
            }}
            overlayNoRowsTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600; margin-bottom: 4px;">No cases found</div><div>No clearinghouse cases match the active filter criteria</div></div>'
            overlayLoadingTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600;">Loading clearinghouse cases...</div></div>'
          />
        </div>
      )}

      {/* Detail Panel */}
      {selectedCase && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: '1px solid var(--color-border)',
              paddingBottom: 12,
            }}
          >
            <div>
              <h2 style={{ fontSize: '1rem', fontWeight: 600, margin: 0 }}>Case Detail</h2>
              <div
                className="font-mono"
                style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginTop: 2 }}
              >
                UUID: {selectedCase.id}
              </div>
            </div>
            <StatusPill
              status={selectedCase.status}
              synthetic={!isRealCase(selectedCase) && isSyntheticCase(selectedCase)}
              isReal={isRealCase(selectedCase)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            {/* Policy Trace Table */}
            <div>
              <h3 style={{ fontSize: '0.88rem', fontWeight: 600, marginBottom: 8 }}>
                Policy Rules Evaluation Trace
              </h3>
              {policyTraceItems.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                  No trace results available for this case.
                </div>
              ) : (
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '0.8rem',
                  }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px' }}>Rule</th>
                      <th style={{ padding: '6px 8px' }}>Kind</th>
                      <th style={{ padding: '6px 8px' }}>Result</th>
                      <th style={{ padding: '6px 8px' }}>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {policyTraceItems.map((r, i) => {
                      const meta = getRuleMeta(r.ruleId);
                      return (
                        <tr key={i} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                          <td style={{ padding: '6px 8px' }}>
                            <div style={{ fontWeight: 600 }}>{meta.label}</div>
                            <div className="font-mono" style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)' }}>
                              {r.ruleId}
                            </div>
                          </td>
                          <td style={{ padding: '6px 8px' }}>{r.kind}</td>
                          <td style={{ padding: '6px 8px' }}>
                            <StatusPill status={r.passed ? 'PASS' : 'FAIL'} />
                          </td>
                          <td style={{ padding: '6px 8px', color: 'var(--color-text-muted)' }}>
                            {r.detail ?? '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Config Snapshot (Collapsed in disclosure) */}
            <div>
              <h3 style={{ fontSize: '0.88rem', fontWeight: 600, marginBottom: 8 }}>
                Configuration & Metadata
              </h3>
              <details style={{ marginTop: 4 }}>
                <summary
                  style={{
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    color: 'var(--color-text-dim)',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  View Active Policy Configuration Snapshot (JSON)
                </summary>
                <pre className="code-view" style={{ maxHeight: 200, marginTop: 8 }}>
                  {JSON.stringify(selectedCase.configSnapshotJson ?? {}, null, 2)}
                </pre>
              </details>
            </div>
          </div>

          {/* Case Ledger Entries */}
          <div>
            <h3 style={{ fontSize: '0.88rem', fontWeight: 600, marginBottom: 8 }}>
              Audit Ledger Chain for Case
            </h3>
            {loadingLedger ? (
              <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                Loading ledger entries...
              </div>
            ) : caseLedger.length === 0 ? (
              <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                No ledger entries found for this case.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '0.8rem',
                  }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px' }}># Seq</th>
                      <th style={{ padding: '6px 8px' }}>Timestamp</th>
                      <th style={{ padding: '6px 8px' }}>Action</th>
                      <th style={{ padding: '6px 8px' }}>Amount</th>
                      <th style={{ padding: '6px 8px' }}>Status</th>
                      <th style={{ padding: '6px 8px' }}>Current Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {caseLedger.map((e) => (
                      <tr key={String(e.sequenceNum)} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                        <td className="tabular-nums" style={{ padding: '6px 8px', fontWeight: 600 }}>
                          #{e.sequenceNum}
                        </td>
                        <td style={{ padding: '6px 8px', color: 'var(--color-text-dim)' }}>
                          {new Date(e.recordedAt).toLocaleTimeString()}
                        </td>
                        <td style={{ padding: '6px 8px' }}>{e.actionType}</td>
                        <td className="tabular-nums" style={{ padding: '6px 8px' }}>
                          ${Number(e.amount).toFixed(2)}
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <StatusPill status={e.status || 'RECORDED'} />
                        </td>
                        <td
                          className="font-mono"
                          style={{ padding: '6px 8px', fontSize: '0.72rem', color: 'var(--color-text-dim)' }}
                        >
                          {e.currentHash.slice(0, 10)}...
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Approval/Rejection Modal */}
      {actionType && (
        <div
          className="modal-overlay"
          onClick={() => setActionType(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
        >
          <div
            className="card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 460, padding: 24 }}
          >
            <h2 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: 12 }}>
              {actionType === 'approve' ? 'Approve Escalated Case' : 'Reject Escalated Case'}
            </h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--color-text-dim)', marginBottom: 16 }}>
              {actionType === 'approve'
                ? 'Approving mints a single-use dispatch action token authorizing invoice execution.'
                : 'Rejecting halts the transaction and records a deterministic rejection reason.'}
            </p>

            {actionError && (
              <div
                style={{
                  padding: '8px 12px',
                  backgroundColor: 'var(--color-danger-bg)',
                  color: 'var(--color-danger)',
                  borderRadius: 4,
                  fontSize: '0.8rem',
                  marginBottom: 12,
                }}
              >
                {actionError}
              </div>
            )}

            <form onSubmit={handleActionSubmit}>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label className="form-label" htmlFor="approver-input">
                  Approver Name *
                </label>
                <input
                  id="approver-input"
                  className="form-input"
                  type="text"
                  placeholder="e.g. Finance Supervisor Jane Doe"
                  value={approverName}
                  onChange={(e) => setApproverName(e.target.value)}
                  disabled={actionSubmitting}
                  autoFocus
                />
              </div>

              <div className="form-group" style={{ marginBottom: 20 }}>
                <label className="form-label" htmlFor="action-note-input">
                  {actionType === 'reject' ? 'Rejection Reason *' : 'Audit Note (Optional)'}
                </label>
                <textarea
                  id="action-note-input"
                  className="form-input"
                  rows={3}
                  placeholder={
                    actionType === 'reject'
                      ? 'Explain why this invoice is being rejected...'
                      : 'Optional supervisor review context...'
                  }
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  disabled={actionSubmitting}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setActionType(null)}
                  disabled={actionSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`btn ${actionType === 'approve' ? 'btn-success' : 'btn-danger'}`}
                  disabled={actionSubmitting}
                >
                  {actionSubmitting
                    ? 'Submitting...'
                    : actionType === 'approve'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
