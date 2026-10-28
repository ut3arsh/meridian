import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, RowSelectedEvent } from 'ag-grid-community';
import { api, CaseRecord, StoredLedgerEntry } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { meridianGridTheme } from '../theme.js';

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
      const data = await api.getCases({ limit: 100 });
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
    if (typeof c.decisionTraceJson === 'object' && c.decisionTraceJson !== null) {
      const trace = c.decisionTraceJson as { synthetic?: boolean };
      if (trace.synthetic) return true;
    }
    return false;
  };

  const columnDefs = useMemo<ColDef<CaseRecord>[]>(() => {
    return [
      {
        headerName: 'Created',
        field: 'createdAt',
        width: 140,
        valueFormatter: (p) => (p.value ? new Date(p.value).toLocaleString() : ''),
      },
      {
        headerName: 'Case ID',
        field: 'id',
        width: 120,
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
      },
      {
        headerName: 'Agent',
        field: 'agentId',
        width: 130,
        valueGetter: (p) => p.data?.agent?.name ?? p.data?.agentId ?? '',
      },
      {
        headerName: 'Recipient',
        field: 'recipientEmail',
        width: 200,
        filter: 'agTextColumnFilter',
      },
      {
        headerName: 'Amount',
        field: 'amount',
        width: 130,
        cellRenderer: (p: { data?: CaseRecord }) => {
          if (!p.data) return null;
          const amt = Number(p.data.amount).toFixed(2);
          return (
            <span className="tabular-nums" style={{ fontWeight: 600 }}>
              ${amt} {p.data.currency}
            </span>
          );
        },
      },
      {
        headerName: 'Status',
        field: 'status',
        width: 160,
        filter: 'agTextColumnFilter',
        cellRenderer: (p: { data?: CaseRecord }) => {
          if (!p.data) return null;
          return (
            <StatusPill
              status={p.data.status}
              synthetic={isSyntheticCase(p.data)}
            />
          );
        },
      },
      {
        headerName: 'Autonomy',
        field: 'agentId',
        width: 140,
        valueGetter: (p) => p.data?.agent?.autonomyLevel ?? 'AUTONOMOUS',
      },
      {
        headerName: 'Reasons',
        field: 'reasons',
        width: 180,
        valueGetter: (p) => (p.data?.reasons ?? []).join(', '),
      },
      {
        headerName: 'Age',
        field: 'createdAt',
        width: 100,
        valueGetter: (p) => (p.data?.createdAt ? formatAge(p.data.createdAt) : ''),
      },
    ];
  }, []);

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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            className={`btn ${needsReviewOnly ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setNeedsReviewOnly((prev) => !prev)}
          >
            {needsReviewOnly ? 'Showing: Needs Review' : 'Filter: Needs Review'}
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
              >
                Reject Case
              </button>
            </>
          )}

          <button
            className="btn btn-secondary"
            onClick={loadCases}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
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

      {/* Main Grid */}
      <div className="card" style={{ height: 420, padding: 0, overflow: 'hidden' }}>
        <AgGridReact<CaseRecord>
          theme={meridianGridTheme}
          rowData={filteredCases}
          columnDefs={columnDefs}
          rowSelection={{ mode: 'singleRow' }}
          onRowSelected={handleRowSelected}
          defaultColDef={{
            sortable: true,
            resizable: true,
          }}
        />
      </div>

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
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Case Detail</h2>
              <div
                className="font-mono"
                style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginTop: 2 }}
              >
                ID: {selectedCase.id}
              </div>
            </div>
            <StatusPill
              status={selectedCase.status}
              synthetic={isSyntheticCase(selectedCase)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            {/* Policy Trace Table */}
            <div>
              <h3 style={{ fontSize: '0.88rem', fontWeight: 600, marginBottom: 8 }}>
                Policy Trace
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
                      <th style={{ padding: '6px 8px' }}>Rule ID</th>
                      <th style={{ padding: '6px 8px' }}>Kind</th>
                      <th style={{ padding: '6px 8px' }}>Result</th>
                      <th style={{ padding: '6px 8px' }}>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {policyTraceItems.map((r, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                        <td className="font-mono" style={{ padding: '6px 8px' }}>{r.ruleId}</td>
                        <td style={{ padding: '6px 8px' }}>{r.kind}</td>
                        <td style={{ padding: '6px 8px' }}>
                          <StatusPill status={r.passed ? 'PASS' : 'FAIL'} />
                        </td>
                        <td style={{ padding: '6px 8px', color: 'var(--color-text-muted)' }}>
                          {r.detail ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Config Snapshot */}
            <div>
              <h3 style={{ fontSize: '0.88rem', fontWeight: 600, marginBottom: 8 }}>
                Config Snapshot
              </h3>
              <pre className="code-view" style={{ maxHeight: 200 }}>
                {JSON.stringify(selectedCase.configSnapshotJson ?? {}, null, 2)}
              </pre>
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
                        <td style={{ padding: '6px 8px' }}>
                          {new Date(e.recordedAt).toLocaleString()}
                        </td>
                        <td style={{ padding: '6px 8px', fontWeight: 500 }}>
                          {e.actionType}
                        </td>
                        <td className="tabular-nums" style={{ padding: '6px 8px' }}>
                          {e.amount !== null ? `$${Number(e.amount).toFixed(2)}` : '—'}
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          {e.status ? <StatusPill status={e.status} /> : '—'}
                        </td>
                        <td className="font-mono" style={{ padding: '6px 8px', fontSize: '0.72rem' }}>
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

      {/* Approve / Reject Dialog */}
      {actionType && selectedCase && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-content">
            <div className="modal-header">
              <h2 className="modal-title">
                {actionType === 'approve' ? 'Approve Case' : 'Reject Case'}
              </h2>
              <button
                className="btn btn-secondary"
                onClick={() => setActionType(null)}
                style={{ padding: '4px 8px' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleActionSubmit}>
              <div className="modal-body">
                <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                  Case ID: <span className="font-mono">{selectedCase.id}</span>
                  <br />
                  Amount:{' '}
                  <span className="tabular-nums" style={{ fontWeight: 600 }}>
                    ${Number(selectedCase.amount).toFixed(2)} {selectedCase.currency}
                  </span>
                </div>

                {actionError && (
                  <div
                    style={{
                      padding: '8px 12px',
                      backgroundColor: 'var(--color-danger-bg)',
                      color: 'var(--color-danger)',
                      borderRadius: 6,
                      fontSize: '0.8rem',
                    }}
                  >
                    {actionError}
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label" htmlFor="approver-name">
                    Approver Name *
                  </label>
                  <input
                    id="approver-name"
                    type="text"
                    className="form-input"
                    value={approverName}
                    onChange={(e) => setApproverName(e.target.value)}
                    placeholder="e.g. Finance Officer Alice"
                    required
                    autoFocus
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="action-note">
                    {actionType === 'approve' ? 'Note (Optional)' : 'Rejection Reason *'}
                  </label>
                  <textarea
                    id="action-note"
                    className="form-textarea"
                    rows={3}
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    placeholder={
                      actionType === 'approve'
                        ? 'Optional rationale...'
                        : 'Required rationale for audit log...'
                    }
                    required={actionType === 'reject'}
                  />
                </div>
              </div>

              <div className="modal-footer">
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
