import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, CellValueChangedEvent } from 'ag-grid-community';
import {
  api,
  CounterpartyRecord,
  AgentRecord,
} from '../lib/api-client.js';
import { StatusPill } from '../components/StatusPill.js';
import { meridianGridTheme } from '../theme.js';
import { ErrorAlert } from '../components/ErrorAlert.js';

export interface CounterpartiesAndAgentsViewProps {
  role: 'admin' | 'viewer';
}

export const CounterpartiesAndAgentsView: React.FC<CounterpartiesAndAgentsViewProps> = ({
  role,
}) => {
  const [counterparties, setCounterparties] = useState<CounterpartyRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const showToast = (text: string, type: 'success' | 'error') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [cps, ags] = await Promise.all([api.getCounterparties(), api.getAgents()]);
      setCounterparties(cps);
      setAgents(ags);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load records';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle Counterparty Cell Edit
  const handleCounterpartyCellValueChanged = async (e: CellValueChangedEvent<CounterpartyRecord>) => {
    if (role === 'viewer') return;
    const item = e.data;
    if (!item) return;

    try {
      const updated = await api.updateCounterparty(item.id, {
        status: item.status,
        hasActiveDispute: item.hasActiveDispute,
        perInvoiceLimit: Number(item.perInvoiceLimit),
      });
      showToast(`Updated counterparty "${updated.name}" successfully`, 'success');
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Counterparty update failed', 'error');
      loadData(); // revert
    }
  };

  // Handle Agent Cell Edit
  const handleAgentCellValueChanged = async (e: CellValueChangedEvent<AgentRecord>) => {
    if (role === 'viewer') return;
    const item = e.data;
    if (!item) return;

    try {
      const updated = await api.updateAgent(item.id, {
        autonomyLevel: item.autonomyLevel,
        isActive: item.isActive,
      });
      showToast(`Updated agent "${updated.name}" successfully`, 'success');
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Agent update failed', 'error');
      loadData(); // revert
    }
  };

  const isEditable = role === 'admin';

  const counterpartyColDefs = useMemo<ColDef<CounterpartyRecord>[]>(() => {
    return [
      {
        headerName: 'Name',
        field: 'name',
        width: 170,
        editable: false,
      },
      {
        headerName: 'Status',
        field: 'status',
        width: 130,
        editable: isEditable,
        cellEditor: 'agSelectCellEditor',
        cellEditorParams: {
          values: ['ACTIVE', 'BLOCKED'],
        },
        cellRenderer: (p: { value: string }) => <StatusPill status={p.value} />,
      },
      {
        headerName: 'Active Dispute?',
        field: 'hasActiveDispute',
        width: 140,
        editable: isEditable,
        cellEditor: 'agSelectCellEditor',
        cellEditorParams: {
          values: [true, false],
        },
        cellRenderer: (p: { value: boolean }) => (
          <span style={{ fontWeight: 600, color: p.value ? 'var(--color-danger)' : 'var(--color-success)' }}>
            {p.value ? 'DISPUTED' : 'CLEAR'}
          </span>
        ),
      },
      {
        headerName: 'Per-Invoice Limit',
        field: 'perInvoiceLimit',
        width: 150,
        editable: isEditable,
        cellRenderer: (p: { value: string | number }) => (
          <span className="tabular-nums" style={{ fontWeight: 600 }}>
            ${Number(p.value).toFixed(2)}
          </span>
        ),
      },
      {
        headerName: 'PayPal Payer ID',
        field: 'paypalPayerId',
        width: 160,
        editable: false,
        valueGetter: (p) => p.data?.paypalPayerId ?? '—',
      },
    ];
  }, [isEditable]);

  const agentColDefs = useMemo<ColDef<AgentRecord>[]>(() => {
    return [
      {
        headerName: 'Name',
        field: 'name',
        width: 180,
        editable: false,
      },
      {
        headerName: 'Autonomy Level',
        field: 'autonomyLevel',
        width: 170,
        editable: isEditable,
        cellEditor: 'agSelectCellEditor',
        cellEditorParams: {
          values: ['AUTONOMOUS', 'HUMAN_APPROVAL', 'ESCALATE_ALL'],
        },
        cellRenderer: (p: { value: string }) => (
          <span className="status-pill status-observed">{p.value}</span>
        ),
      },
      {
        headerName: 'Active Status',
        field: 'isActive',
        width: 130,
        editable: isEditable,
        cellEditor: 'agSelectCellEditor',
        cellEditorParams: {
          values: [true, false],
        },
        cellRenderer: (p: { value: boolean }) => (
          <span style={{ fontWeight: 600, color: p.value ? 'var(--color-success)' : 'var(--color-danger)' }}>
            {p.value ? 'ACTIVE' : 'INACTIVE'}
          </span>
        ),
      },
      {
        headerName: 'Agent ID',
        field: 'id',
        width: 180,
        editable: false,
        cellRenderer: (p: { value: string }) => (
          <span className="font-mono" style={{ fontSize: '0.78rem' }}>
            {p.value}
          </span>
        ),
      },
    ];
  }, [isEditable]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Toast Notification */}
      {toastMessage && (
        <div className="toast-container">
          <div className={`toast ${toastMessage.type === 'success' ? 'toast-success' : 'toast-error'}`}>
            {toastMessage.text}
          </div>
        </div>
      )}

      {/* Header bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Counterparties & Autonomous Agents</h2>
          <p style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)', marginTop: 2 }}>
            {isEditable
              ? 'Admin role active: Double click editable cells to modify and persist changes.'
              : 'Read-only viewer role: Modifications disabled.'}
          </p>
        </div>
        <button className="btn btn-secondary" onClick={loadData} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {error && (
        <ErrorAlert
          title="Failed to Load Counterparties & Agents"
          message="Could not retrieve directory records from the database. The clearinghouse service may be temporarily unavailable."
          error={error}
          onRetry={loadData}
        />
      )}

      {/* Counterparties Section */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: '0.9rem', fontWeight: 600 }}>Counterparties Directory</h3>
        <div className="card" style={{ height: 260, padding: 0, overflow: 'hidden' }}>
          <AgGridReact<CounterpartyRecord>
            theme={meridianGridTheme}
            rowData={counterparties}
            columnDefs={counterpartyColDefs}
            onCellValueChanged={handleCounterpartyCellValueChanged}
            defaultColDef={{
              sortable: true,
              resizable: true,
              suppressHeaderMenuButton: true,
            }}
            overlayNoRowsTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600; margin-bottom: 4px;">No counterparties registered</div><div>Directory is currently empty</div></div>'
            overlayLoadingTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600;">Loading counterparties...</div></div>'
          />
        </div>
      </div>

      {/* Agents Section */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: '0.9rem', fontWeight: 600 }}>Billing Agents Configuration</h3>
        <div className="card" style={{ height: 260, padding: 0, overflow: 'hidden' }}>
          <AgGridReact<AgentRecord>
            theme={meridianGridTheme}
            rowData={agents}
            columnDefs={agentColDefs}
            onCellValueChanged={handleAgentCellValueChanged}
            defaultColDef={{
              sortable: true,
              resizable: true,
              suppressHeaderMenuButton: true,
            }}
            overlayNoRowsTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600; margin-bottom: 4px;">No billing agents found</div><div>No agent policies provisioned</div></div>'
            overlayLoadingTemplate='<div style="padding: 24px; text-align: center; color: var(--color-text-muted); font-size: 0.85rem;"><div style="font-weight: 600;">Loading agent configurations...</div></div>'
          />
        </div>
      </div>
    </div>
  );
};
