import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, RowSelectedEvent } from 'ag-grid-community';
import { api, StoredLedgerEntry } from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { meridianGridTheme } from '../theme.js';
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
  const [editedPayload, setEditedPayload] = useState<string>('');
  const [editedAmount, setEditedAmount] = useState<string>('');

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
        width: 90,
        cellRenderer: (p: { value: string | number }) => (
          <span className="tabular-nums" style={{ fontWeight: 600 }}>
            #{p.value}
          </span>
        ),
      },
      {
        headerName: 'Recorded At',
        field: 'recordedAt',
        width: 170,
        valueFormatter: (p) => (p.value ? new Date(p.value).toLocaleString() : ''),
      },
      {
        headerName: 'Action Type',
        field: 'actionType',
        width: 160,
        filter: 'agTextColumnFilter',
      },
      {
        headerName: 'Case ID',
        field: 'caseId',
        width: 130,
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
        width: 120,
        cellRenderer: (p: { value: string | number | null; data?: StoredLedgerEntry }) => {
          if (p.value === null || p.value === undefined) return '—';
          const amt = Number(p.value).toFixed(2);
          return (
            <span className="tabular-nums" style={{ fontWeight: 600 }}>
              ${amt} {p.data?.currency ?? ''}
            </span>
          );
        },
      },
      {
        headerName: 'Status',
        field: 'status',
        width: 130,
        cellRenderer: (p: { value: string | null }) => {
          if (!p.value) return '—';
          return <StatusPill status={p.value} />;
        },
      },
      {
        headerName: 'Previous Hash',
        field: 'previousHash',
        width: 140,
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
        width: 140,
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
      // Run browser verifier on pristine entries
      const result = await verifyLedgerEntries(res.entries as unknown as LocalVerifierEntry[]);
      setTamperVerifyResult(result);
      setSelectedTamperIndex(null);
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

  const runLocalVerification = async (currentChain: StoredLedgerEntry[]) => {
    const result = await verifyLedgerEntries(currentChain as unknown as LocalVerifierEntry[]);
    setTamperVerifyResult(result);
  };

  const handleSelectTamperRow = (index: number) => {
    setSelectedTamperIndex(index);
    const entry = tamperEntries[index];
    setEditedPayload(entry.payloadCanonical);
    setEditedAmount(entry.amount !== null ? String(entry.amount) : '');
  };

  const applyLocalTamper = async () => {
    if (selectedTamperIndex === null) return;
    const updated = [...tamperEntries];
    const target = { ...updated[selectedTamperIndex] };

    target.payloadCanonical = editedPayload;
    try {
      target.payloadJson = JSON.parse(editedPayload);
    } catch {
      // invalid JSON remains as string to trigger JSON mismatch
      target.payloadJson = editedPayload;
    }

    if (editedAmount.trim() !== '') {
      target.amount = editedAmount.trim();
    }

    updated[selectedTamperIndex] = target;
    setTamperEntries(updated);
    await runLocalVerification(updated);
  };

  const simulateTamperType = async (type: 'amount' | 'payload' | 'sequence') => {
    if (tamperEntries.length === 0) return;
    const updated = tamperEntries.map((e) => ({ ...e }));
    const targetIdx = 0; // tamper first entry

    if (type === 'amount') {
      updated[targetIdx].amount = '99999.00';
    } else if (type === 'payload') {
      updated[targetIdx].payloadCanonical = '{"tampered":true}';
      updated[targetIdx].payloadJson = { tampered: true };
    } else if (type === 'sequence') {
      updated[targetIdx].sequenceNum = 999;
    }

    setTamperEntries(updated);
    handleSelectTamperRow(targetIdx);
    await runLocalVerification(updated);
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
          Tamper Lab (In-Browser Verifier)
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
              }}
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
        /* --- TAMPER LAB VIEW --- */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            className="card"
            style={{
              backgroundColor: 'var(--color-bg-sidebar)',
              border: '1px solid var(--color-border)',
            }}
          >
            <h3 style={{ fontSize: '0.95rem', fontWeight: 600 }}>
              Tamper Lab: Interactive Client-Side Chain Verification
            </h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: 4 }}>
              Entries are loaded into browser memory. Any modification made here is strictly local and is
              <strong> NEVER transmitted to the server</strong>. Test Meridian&apos;s SHA-256 WebCrypto
              verification engine against unauthorized alterations.
            </p>

            <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <button
                className="btn btn-secondary"
                onClick={loadTamperEntries}
                disabled={tamperLoading}
              >
                {tamperLoading ? 'Loading...' : 'Reset to Pristine Server Chain'}
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => simulateTamperType('amount')}
              >
                Inject: Tamper Amount
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => simulateTamperType('payload')}
              >
                Inject: Tamper Payload
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => simulateTamperType('sequence')}
              >
                Inject: Break Sequence
              </button>
            </div>
          </div>

          {/* Live Verifier Result Banner */}
          {tamperVerifyResult && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 18px',
                borderRadius: 8,
                backgroundColor: tamperVerifyResult.valid
                  ? 'var(--color-success-bg)'
                  : 'var(--color-danger-bg)',
                border: `1px solid ${
                  tamperVerifyResult.valid ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)'
                }`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <StatusPill
                  status={tamperVerifyResult.valid ? 'VALID' : 'BROKEN'}
                  label={tamperVerifyResult.valid ? 'LOCAL CHAIN VALID' : 'TAMPER DETECTED'}
                />
                <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                  {tamperVerifyResult.valid
                    ? `All ${tamperVerifyResult.entriesChecked} entries verified in browser WebCrypto!`
                    : `First broken sequence: #${tamperVerifyResult.firstBrokenSequence} | Reason: ${tamperVerifyResult.reason}`}
                </span>
              </div>

              <span className="font-mono" style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)' }}>
                Head: #{tamperVerifyResult.headSequence ?? 0}
              </span>
            </div>
          )}

          {/* Tamper Grid & Editor split */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 16 }}>
            {/* Table of local entries */}
            <div className="card" style={{ padding: 0, overflow: 'hidden', maxHeight: 420 }}>
              <div
                style={{
                  padding: '10px 14px',
                  borderBottom: '1px solid var(--color-border)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  color: 'var(--color-text-muted)',
                }}
              >
                Select an entry below to tamper its contents:
              </div>
              <div style={{ overflowY: 'auto', maxHeight: 370 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 10px' }}>Seq</th>
                      <th style={{ padding: '6px 10px' }}>Action</th>
                      <th style={{ padding: '6px 10px' }}>Amount</th>
                      <th style={{ padding: '6px 10px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tamperEntries.map((e, idx) => {
                      const isBroken =
                        tamperVerifyResult &&
                        !tamperVerifyResult.valid &&
                        tamperVerifyResult.firstBrokenSequence === Number(e.sequenceNum);
                      const isSelected = selectedTamperIndex === idx;

                      return (
                        <tr
                          key={String(e.sequenceNum)}
                          onClick={() => handleSelectTamperRow(idx)}
                          style={{
                            cursor: 'pointer',
                            backgroundColor: isBroken
                              ? 'rgba(239, 68, 68, 0.2)'
                              : isSelected
                              ? 'var(--color-accent-light)'
                              : 'transparent',
                            borderBottom: '1px solid var(--color-border-subtle)',
                          }}
                        >
                          <td className="tabular-nums" style={{ padding: '6px 10px', fontWeight: 600 }}>
                            #{e.sequenceNum}
                          </td>
                          <td style={{ padding: '6px 10px' }}>{e.actionType}</td>
                          <td className="tabular-nums" style={{ padding: '6px 10px' }}>
                            {e.amount !== null ? `$${Number(e.amount).toFixed(2)}` : '—'}
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            {isBroken ? (
                              <StatusPill status="BROKEN" label="BROKEN" />
                            ) : (
                              <span style={{ color: 'var(--color-text-dim)' }}>OK</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Local Edit Box */}
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h4 style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                {selectedTamperIndex !== null
                  ? `Edit Sequence #${tamperEntries[selectedTamperIndex]?.sequenceNum} (Local Memory Only)`
                  : 'Select an entry to edit locally'}
              </h4>

              {selectedTamperIndex !== null ? (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor="tamper-amount">
                      Amount Cell:
                    </label>
                    <input
                      id="tamper-amount"
                      type="text"
                      className="form-input"
                      value={editedAmount}
                      onChange={(e) => setEditedAmount(e.target.value)}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label" htmlFor="tamper-payload">
                      Payload Canonical JSON:
                    </label>
                    <textarea
                      id="tamper-payload"
                      className="form-textarea"
                      rows={6}
                      value={editedPayload}
                      onChange={(e) => setEditedPayload(e.target.value)}
                    />
                  </div>

                  <button className="btn btn-primary" onClick={applyLocalTamper}>
                    Apply Local Modification & Re-Verify
                  </button>
                </>
              ) : (
                <div style={{ color: 'var(--color-text-dim)', fontSize: '0.85rem' }}>
                  Click any row in the table to modify its amount or payload in memory.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
