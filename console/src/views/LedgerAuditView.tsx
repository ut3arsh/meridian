import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, RowSelectedEvent } from 'ag-grid-community';
import { api, StoredLedgerEntry } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { meridianGridTheme } from '../theme.js';
import { ErrorAlert } from '../components/ErrorAlert.js';
import {
  verifyLedgerEntries,
  VerifyResult,
  StoredLedgerEntry as LocalVerifierEntry,
} from '../lib/ledger-verifier.js';

export const LedgerAuditView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'audit' | 'tamper'>('audit');

  // Audit Tab States
  const [entries, setEntries] = useState<StoredLedgerEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterAction, setFilterAction] = useState<string>('');
  const [filterCaseId, setFilterCaseId] = useState<string>('');
  const [selectedEntry, setSelectedEntry] = useState<StoredLedgerEntry | null>(null);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);

  // Tamper Lab States
  const [tamperEntries, setTamperEntries] = useState<StoredLedgerEntry[]>([]);
  const [tamperLoading, setTamperLoading] = useState(false);
  const [tamperVerifyResult, setTamperVerifyResult] = useState<VerifyResult | null>(null);
  const [selectedTamperIndex, setSelectedTamperIndex] = useState<number | null>(null);
  const [editedAmount, setEditedAmount] = useState<string>('');
  const [tamperedSeq, setTamperedSeq] = useState<number | null>(null);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);

  const loadEntries = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.getLedgerEntries({
        actionType: filterAction || undefined,
        caseId: filterCaseId || undefined,
        limit: 100,
      });
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch ledger entries');
    } finally {
      setLoading(false);
    }
  }, [filterAction, filterCaseId]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  const handleVerifyChain = async () => {
    try {
      setVerifyNotice('Verifying chain via server...');
      const res = await api.verifyLedger();
      if (res.valid) {
        setVerifyNotice(`Chain Verified! Checked ${res.entriesChecked} entries. Head: #${res.headSequence}`);
      } else {
        setVerifyNotice(`Chain Tamper Detected at sequence #${res.firstBrokenSequence}! Reason: ${res.reason}`);
      }
    } catch (err) {
      setVerifyNotice(`Verify failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  const handleAuditRowSelected = (e: RowSelectedEvent<StoredLedgerEntry>) => {
    if (e.node.isSelected() && e.data) {
      setSelectedEntry(e.data);
    }
  };

  const auditColDefs = useMemo<ColDef<StoredLedgerEntry>[]>(() => {
    return [
      {
        headerName: 'Seq',
        field: 'sequenceNum',
        width: 80,
        cellRenderer: (p: { value: string | number }) => (
          <span className="tabular-nums" style={{ fontWeight: 600 }}>
            #{p.value}
          </span>
        ),
      },
      {
        headerName: 'Recorded At',
        field: 'recordedAt',
        width: 210,
        minWidth: 195,
        valueFormatter: (p) => (p.value ? new Date(p.value).toLocaleString() : ''),
      },
      {
        headerName: 'Action Type',
        field: 'actionType',
        width: 220,
        minWidth: 205,
        filter: 'agTextColumnFilter',
      },
      {
        headerName: 'Case ID',
        field: 'caseId',
        width: 115,
        cellRenderer: (p: { value: string | null }) => {
          if (!p.value) return '—';
          return (
            <span
              className="font-mono"
              style={{ fontSize: '0.78rem', cursor: 'pointer' }}
              title={`Click to copy: ${p.value}`}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(p.value!);
              }}
            >
              {p.value.slice(0, 8)}...
            </span>
          );
        },
      },
      {
        headerName: 'Amount',
        field: 'amount',
        width: 115,
        headerClass: 'text-right',
        cellClass: 'tabular-nums text-right',
        cellRenderer: (p: { value: string | number | null; data?: StoredLedgerEntry }) => {
          if (p.value === null || p.value === undefined) return '—';
          const amt = Number(p.value).toFixed(2);
          return (
            <span style={{ fontWeight: 600 }}>
              ${amt} <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>{p.data?.currency ?? ''}</span>
            </span>
          );
        },
      },
      {
        headerName: 'Status',
        field: 'status',
        width: 255,
        minWidth: 225,
        cellRenderer: (p: { value: string | null }) => {
          if (!p.value) return '—';
          return <StatusPill status={p.value} />;
        },
      },
      {
        headerName: 'Previous Hash',
        field: 'previousHash',
        width: 120,
        cellRenderer: (p: { value: string }) => {
          return (
            <span
              className="font-mono"
              style={{ fontSize: '0.75rem', cursor: 'pointer' }}
              title={`Click to copy: ${p.value}`}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(p.value);
              }}
            >
              {p.value.slice(0, 8)}...
            </span>
          );
        },
      },
      {
        headerName: 'Current Hash',
        field: 'currentHash',
        width: 120,
        cellRenderer: (p: { value: string }) => {
          return (
            <span
              className="font-mono"
              style={{ fontSize: '0.75rem', cursor: 'pointer', color: 'var(--color-accent)' }}
              title={`Click to copy: ${p.value}`}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(p.value);
              }}
            >
              {p.value.slice(0, 8)}...
            </span>
          );
        },
      },
    ];
  }, []);

  // --- TAMPER LAB LOGIC ---
  const loadTamperEntries = useCallback(async () => {
    try {
      setTamperLoading(true);
      const res = await api.getLedgerEntries({ limit: 20 });
      setTamperEntries(res.entries);
      setTamperedSeq(null);
      setSelectedTamperIndex(null);
      setEditedAmount('');
      setActiveStep(1);
      setTamperVerifyResult(null);
    } catch (err) {
      console.error('Failed to load entries for tamper lab:', err);
    } finally {
      setTamperLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'tamper' && tamperEntries.length === 0) {
      loadTamperEntries();
    }
  }, [activeTab, loadTamperEntries, tamperEntries.length]);

  // Step 1: Verify Pristine Chain
  const handleStep1Verify = async () => {
    const result = await verifyLedgerEntries(tamperEntries as unknown as LocalVerifierEntry[]);
    setTamperVerifyResult(result);
    if (result.valid) {
      setActiveStep(2);
    }
  };

  // Step 2: Edit amount inline
  const handleSelectTamperRow = (index: number) => {
    setSelectedTamperIndex(index);
    const entry = tamperEntries[index];
    setEditedAmount(entry.amount !== null ? String(entry.amount) : '100.00');
  };

  const applyLocalAmountEdit = (amountToSet?: string) => {
    if (tamperEntries.length === 0) return;
    const targetIdx = selectedTamperIndex !== null ? selectedTamperIndex : 0;
    const val = amountToSet !== undefined ? amountToSet : editedAmount.trim();
    if (!val) return;

    const updated = tamperEntries.map((e, idx) => {
      if (idx === targetIdx) {
        return {
          ...e,
          amount: val,
        };
      }
      return { ...e };
    });

    const targetSeq = Number(updated[targetIdx].sequenceNum);
    setTamperEntries(updated);
    setTamperedSeq(targetSeq);
    setSelectedTamperIndex(targetIdx);
    setTamperVerifyResult(null);
    setActiveStep(3);
  };

  // Step 3: Verify Again (Fails)
  const handleStep3VerifyAgain = async () => {
    const result = await verifyLedgerEntries(tamperEntries as unknown as LocalVerifierEntry[]);
    setTamperVerifyResult(result);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Navigation Tabs */}
      <div
        style={{
          display: 'flex',
          gap: 8,
          borderBottom: '1px solid var(--color-border)',
          paddingBottom: 8,
        }}
      >
        <button
          className={`btn ${activeTab === 'audit' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('audit')}
        >
          Ledger Chain Audit
        </button>
        <button
          className={`btn ${activeTab === 'tamper' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('tamper')}
        >
          Tamper Lab (Guided Flow)
        </button>
      </div>

      {activeTab === 'audit' ? (
        <>
          {/* Audit Controls */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input
                type="text"
                className="form-input"
                placeholder="Filter by Action Type..."
                value={filterAction}
                onChange={(e) => setFilterAction(e.target.value)}
                style={{ width: 180 }}
              />
              <input
                type="text"
                className="form-input"
                placeholder="Filter by Case ID..."
                value={filterCaseId}
                onChange={(e) => setFilterCaseId(e.target.value)}
                style={{ width: 180 }}
              />
              <button className="btn btn-secondary" onClick={loadEntries} disabled={loading}>
                {loading ? 'Loading...' : 'Filter'}
              </button>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button className="btn btn-primary" onClick={handleVerifyChain}>
                Verify Server Chain
              </button>
            </div>
          </div>

          {verifyNotice && (
            <div
              style={{
                padding: '10px 14px',
                backgroundColor: 'var(--color-bg-card)',
                border: '1px solid var(--color-border)',
                borderRadius: 6,
                fontSize: '0.85rem',
              }}
            >
              {verifyNotice}
            </div>
          )}

          {error && (
            <ErrorAlert
              title="Failed to Load Ledger Entries"
              message="Could not stream cryptographic audit ledger records from the database. The clearinghouse service may be temporarily unavailable."
              error={error}
              onRetry={loadEntries}
            />
          )}

          {/* Audit Grid */}
          <div className="card" style={{ height: 440, padding: 0, overflow: 'hidden' }}>
            <AgGridReact<StoredLedgerEntry>
              theme={meridianGridTheme}
              rowData={entries}
              columnDefs={auditColDefs}
              rowSelection={{ mode: 'singleRow' }}
              onRowSelected={handleAuditRowSelected}
              defaultColDef={{
                sortable: true,
                resizable: true,
                suppressHeaderMenuButton: true,
              }}
              overlayNoRowsTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600; margin-bottom: 4px;">No ledger entries found</div><div>No cryptographic audit entries recorded yet</div></div>'
              overlayLoadingTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600;">Loading ledger chain records...</div></div>'
            />
          </div>

          {/* Selected Entry Detail */}
          {selectedEntry && (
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
                <h3 style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  Ledger Entry #{selectedEntry.sequenceNum} Detail
                </h3>
                <span className="font-mono" style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
                  Hash: {selectedEntry.currentHash}
                </span>
              </div>

              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 500, color: 'var(--color-text-muted)', marginBottom: 6 }}>
                  Canonical JSON Payload:
                </div>
                <pre className="code-view" style={{ maxHeight: 220 }}>
                  {selectedEntry.payloadCanonical}
                </pre>
              </div>
            </div>
          )}
        </>
      ) : (
        /* --- GUIDED 3-STEP TAMPER LAB FLOW --- */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Header & Reset Action */}
          <div
            className="card"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 16px',
              backgroundColor: 'var(--color-bg-card)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div>
              <h2 style={{ fontSize: '0.98rem', fontWeight: 600, margin: '0 0 2px 0' }}>
                Tamper Lab: Interactive Chain Verification Walkthrough
              </h2>
              <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: 0 }}>
                Test Meridian&apos;s SHA-256 WebCrypto verification engine locally without touching PostgreSQL.
              </p>
            </div>
            <button
              className="btn btn-secondary"
              onClick={loadTamperEntries}
              disabled={tamperLoading}
              style={{ padding: '6px 12px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
              title="Discard local memory changes and reload genuine server chain"
            >
              {tamperLoading ? 'Loading...' : 'Action: Reset to pristine'}
            </button>
          </div>

          {/* Guided 3-Step Container */}
          <div className="tamper-steps-grid">
            {/* Step 1 */}
            <div
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '12px 14px',
                border: activeStep === 1 ? '1.5px solid var(--color-accent)' : '1px solid var(--color-border)',
                backgroundColor: activeStep === 1 ? 'var(--color-accent-light)' : 'var(--color-bg-card)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: 'var(--color-accent)',
                    color: '#fff',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  1
                </span>
                <h3 style={{ fontSize: '0.86rem', fontWeight: 600, margin: 0 }}>
                  Step 1: Verify pristine chain (passes)
                </h3>
              </div>
              <p style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', margin: 0, lineHeight: 1.35 }}>
                Verify unmodified SHA-256 chain entries via client WebCrypto.
              </p>
              <button
                className="btn btn-primary"
                onClick={handleStep1Verify}
                disabled={tamperEntries.length === 0}
                style={{ alignSelf: 'flex-start', fontSize: '0.78rem', padding: '5px 12px' }}
              >
                Verify ledger chain
              </button>

              {tamperVerifyResult?.valid && (
                <div
                  style={{
                    padding: '6px 8px',
                    borderRadius: 4,
                    backgroundColor: 'var(--color-success-bg)',
                    border: '1px solid rgba(16, 185, 129, 0.4)',
                    fontSize: '0.74rem',
                    color: '#10b981',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>Chain Verified (Passes)</span>
                  </div>
                  <div className="font-mono" style={{ color: 'var(--color-text-muted)' }}>
                    Checked {tamperVerifyResult.entriesChecked} entries. Head: #{tamperVerifyResult.headSequence} ({tamperVerifyResult.headHash?.slice(0, 12)}...)
                  </div>
                </div>
              )}
            </div>

            {/* Step 2 */}
            <div
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '12px 14px',
                border: activeStep === 2 ? '1.5px solid var(--color-accent)' : '1px solid var(--color-border)',
                backgroundColor: activeStep === 2 ? 'var(--color-accent-light)' : 'var(--color-bg-card)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: '#f59e0b',
                    color: '#000',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  2
                </span>
                <h3 style={{ fontSize: '0.86rem', fontWeight: 600, margin: 0 }}>
                  Step 2: Edit one amount inline below
                </h3>
              </div>
              <p style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', margin: 0, lineHeight: 1.35 }}>
                Mutates <strong>local memory only</strong>; database stays untouched.
              </p>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-secondary"
                  onClick={() => applyLocalAmountEdit('999.00')}
                  disabled={tamperEntries.length === 0}
                  style={{ fontSize: '0.78rem', padding: '5px 12px' }}
                >
                  Quick Tamper Seq #1 ($999.00)
                </button>
              </div>

              {tamperedSeq !== null && (
                <div
                  style={{
                    padding: '5px 8px',
                    borderRadius: 4,
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    fontSize: '0.74rem',
                    color: '#f59e0b',
                  }}
                >
                  Sequence #{tamperedSeq} amount tampered in local memory. Proceed to Step 3.
                </div>
              )}
            </div>

            {/* Step 3 */}
            <div
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '12px 14px',
                border: activeStep === 3 ? '1.5px solid #ef4444' : '1px solid var(--color-border)',
                backgroundColor: activeStep === 3 ? 'rgba(239, 68, 68, 0.08)' : 'var(--color-bg-card)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: '#ef4444',
                    color: '#fff',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  3
                </span>
                <h3 style={{ fontSize: '0.86rem', fontWeight: 600, margin: 0 }}>
                  Step 3: Verify again (fails)
                </h3>
              </div>
              <p style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', margin: 0, lineHeight: 1.35 }}>
                Recomputes digests and catches `ENTRY_HASH_MISMATCH`.
              </p>
              <button
                className="btn btn-danger"
                onClick={handleStep3VerifyAgain}
                disabled={tamperEntries.length === 0}
                style={{ alignSelf: 'flex-start', fontSize: '0.78rem', padding: '5px 12px' }}
              >
                Verify again
              </button>

              {tamperVerifyResult && !tamperVerifyResult.valid && (
                <div
                  style={{
                    padding: '6px 8px',
                    borderRadius: 4,
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    fontSize: '0.74rem',
                    color: 'var(--color-danger)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                    <span>Verification Failed!</span>
                  </div>
                  <div>Reason Code: <strong>{tamperVerifyResult.reason}</strong></div>
                  <div>Broken Sequence: <strong>#{tamperVerifyResult.firstBrokenSequence}</strong></div>
                </div>
              )}
            </div>
          </div>

          {/* Tamper Detection Banner with Side-by-Side Expected vs Computed Hashes */}
          {tamperVerifyResult && !tamperVerifyResult.valid && (
            <div
              className="card"
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1.5px solid #ef4444',
                padding: '10px 14px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                <StatusPill status="BROKEN" label="ENTRY_HASH_MISMATCH" />
                <h3 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: '#ef4444' }}>
                  Cryptographic Tamper Detected at Sequence #{tamperVerifyResult.firstBrokenSequence}
                </h3>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: '0 0 8px 0' }}>
                Meridian&apos;s WebCrypto verifier recomputed SHA-256 over Entry #{tamperVerifyResult.firstBrokenSequence}; digest mismatches the immutable ledger record.
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    padding: '7px 10px',
                    backgroundColor: 'var(--color-bg-sidebar)',
                    borderRadius: 6,
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <div style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--color-text-dim)', marginBottom: 2 }}>
                    EXPECTED HASH (Recorded in Chain)
                  </div>
                  <div className="font-mono" style={{ fontSize: '0.74rem', color: '#10b981', wordBreak: 'break-all' }}>
                    {tamperVerifyResult.expectedHash ?? 'None'}
                  </div>
                </div>

                <div
                  style={{
                    padding: '7px 10px',
                    backgroundColor: 'var(--color-bg-sidebar)',
                    borderRadius: 6,
                    border: '1px solid #ef4444',
                  }}
                >
                  <div style={{ fontSize: '0.7rem', fontWeight: 600, color: '#ef4444', marginBottom: 2 }}>
                    COMPUTED HASH (Recalculated from Modified Row)
                  </div>
                  <div className="font-mono" style={{ fontSize: '0.74rem', color: '#ef4444', wordBreak: 'break-all' }}>
                    {tamperVerifyResult.computedHash ?? 'None'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tamper Table & Inline Editor */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 12 }}>
            {/* Table of Entries */}
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '8px 12px',
                  borderBottom: '1px solid var(--color-border)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: 'var(--color-text-muted)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>Click any row to edit its amount in local memory:</span>
                <span style={{ fontSize: '0.74rem', color: 'var(--color-text-dim)' }}>
                  Total: {tamperEntries.length} entries
                </span>
              </div>

              <div style={{ overflowY: 'auto', maxHeight: 245 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left', color: 'var(--color-text-muted)' }}>
                      <th style={{ padding: '6px 10px' }}>Seq</th>
                      <th style={{ padding: '6px 10px' }}>Action</th>
                      <th style={{ padding: '6px 10px', textAlign: 'right' }}>Amount</th>
                      <th style={{ padding: '6px 10px' }}>Hash Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tamperEntries.map((e, idx) => {
                      const seqNum = Number(e.sequenceNum);
                      const isBroken =
                        tamperVerifyResult &&
                        !tamperVerifyResult.valid &&
                        tamperVerifyResult.firstBrokenSequence === seqNum;
                      const isTamperedRow = tamperedSeq === seqNum;
                      const isSelected = selectedTamperIndex === idx;

                      let rowBg = 'transparent';
                      let rowBorder = '1px solid var(--color-border-subtle)';
                      if (isBroken) {
                        rowBg = 'rgba(239, 68, 68, 0.22)';
                        rowBorder = '2px solid #ef4444';
                      } else if (isSelected) {
                        rowBg = 'var(--color-accent-light)';
                      } else if (isTamperedRow) {
                        rowBg = 'rgba(245, 158, 11, 0.12)';
                      }

                      return (
                        <tr
                          key={String(e.sequenceNum)}
                          onClick={() => handleSelectTamperRow(idx)}
                          style={{
                            cursor: 'pointer',
                            backgroundColor: rowBg,
                            borderBottom: rowBorder,
                            transition: 'background-color 0.15s ease',
                          }}
                        >
                          <td className="tabular-nums" style={{ padding: '5px 10px', fontWeight: 600 }}>
                            #{e.sequenceNum}
                          </td>
                          <td style={{ padding: '5px 10px' }}>{e.actionType}</td>
                          <td className="tabular-nums text-right" style={{ padding: '5px 10px', fontWeight: 600 }}>
                            {e.amount !== null ? `$${Number(e.amount).toFixed(2)}` : '—'}
                          </td>
                          <td style={{ padding: '5px 10px' }}>
                            {isBroken ? (
                              <StatusPill status="BROKEN" label="ENTRY_HASH_MISMATCH" />
                            ) : isTamperedRow ? (
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 600,
                                  color: '#f59e0b',
                                  backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                  padding: '2px 6px',
                                  borderRadius: 3,
                                }}
                              >
                                EDITED (UNVERIFIED)
                              </span>
                            ) : (
                              <span style={{ color: 'var(--color-text-dim)', fontSize: '0.76rem' }}>
                                Pristine
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Inline Amount Editor */}
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px' }}>
              <h4 style={{ fontSize: '0.86rem', fontWeight: 600, margin: 0 }}>
                {selectedTamperIndex !== null
                  ? `Edit Sequence #${tamperEntries[selectedTamperIndex]?.sequenceNum} (Local Memory Only)`
                  : 'Inline Amount Editor (Local Memory)'}
              </h4>
              <p style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', margin: 0 }}>
                Changes made here exist only in browser RAM. No HTTP requests are sent to the backend.
              </p>

              <div className="form-group">
                <label className="form-label" htmlFor="inline-amount-input">
                  Amount ($):
                </label>
                <input
                  id="inline-amount-input"
                  type="text"
                  className="form-input"
                  placeholder="e.g. 999.00"
                  value={editedAmount}
                  onChange={(e) => setEditedAmount(e.target.value)}
                  disabled={tamperEntries.length === 0}
                />
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  className="btn btn-primary"
                  onClick={() => applyLocalAmountEdit()}
                  disabled={!editedAmount || tamperEntries.length === 0}
                  style={{ fontSize: '0.78rem', padding: '6px 12px' }}
                >
                  Set Local Amount
                </button>
              </div>

              {selectedTamperIndex !== null && (
                <div style={{ fontSize: '0.74rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
                  <div>Action: {tamperEntries[selectedTamperIndex]?.actionType}</div>
                  <div className="font-mono" style={{ marginTop: 2 }}>
                    Current Hash: {tamperEntries[selectedTamperIndex]?.currentHash.slice(0, 16)}...
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
