import React, { useMemo, useState } from 'react';
import type { AgWidgetParams } from 'ag-studio';
import type { ReceivableDataRow } from '../data.js';

export function getAgingBucketBadge(bucket: '0-7 days' | '8-30 days' | '31+ days') {
  switch (bucket) {
    case '0-7 days':
      return {
        label: '0-7d Current',
        bg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
      };
    case '8-30 days':
      return {
        label: '8-30d Aging',
        bg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
      };
    case '31+ days':
    default:
      return {
        label: '31d+ Critical',
        bg: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
      };
  }
}

export const WhoOwesWhatWidget: React.FC<AgWidgetParams> = (props) => {
  const { context, api } = props;
  const [searchTerm, setSearchTerm] = useState('');

  // Retrieve receivables dataset from context or studio sources
  const receivables: ReceivableDataRow[] = useMemo(() => {
    if (context && Array.isArray((context as { receivables?: ReceivableDataRow[] }).receivables)) {
      return (context as { receivables: ReceivableDataRow[] }).receivables;
    }
    try {
      const studioData = (api as unknown as { getData?: () => { sources?: Array<{ id: string; data: ReceivableDataRow[] }> } }).getData?.();
      const recSrc = studioData?.sources?.find((s) => s.id === 'receivables');
      if (recSrc && Array.isArray(recSrc.data)) {
        return recSrc.data;
      }
    } catch {
      // ignore
    }
    return [];
  }, [context, api]);

  const filtered = useMemo(() => {
    if (!searchTerm.trim()) return receivables;
    const term = searchTerm.toLowerCase().trim();
    return receivables.filter(
      (r) =>
        r.counterpartyName.toLowerCase().includes(term) ||
        r.counterpartyEmail.toLowerCase().includes(term)
    );
  }, [receivables, searchTerm]);

  const totalOwed = useMemo(
    () => receivables.reduce((sum, r) => sum + r.amount, 0),
    [receivables]
  );

  return (
    <div
      className="meridian-who-owes-what p-4 h-full flex flex-col overflow-hidden"
      data-testid="who-owes-what-widget"
      style={{ fontFamily: '"Plus Jakarta Sans", sans-serif' }}
    >
      <div className="flex flex-wrap items-center justify-between border-b border-gray-700/50 pb-2 mb-3 gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-wider text-gray-200 uppercase">
            Who Owes What (Receivables Aging)
          </h3>
          <p className="text-xs text-gray-400">
            Per-counterparty exposure, invoice aging, and dispute flags
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="text"
            placeholder="Filter counterparty..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="text-xs px-2.5 py-1 rounded bg-gray-800 border border-gray-700 text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500"
          />
          <div className="text-right">
            <span className="text-xs font-mono font-semibold text-emerald-400">
              ${totalOwed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Total
            </span>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-xs text-gray-500 italic">
          No receivables match the filter.
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto pr-1">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-800 text-gray-400 uppercase text-[10px] tracking-wider">
                <th className="py-1.5 px-2 font-medium">Counterparty</th>
                <th className="py-1.5 px-2 font-medium text-right">Owed Amount</th>
                <th className="py-1.5 px-2 font-medium text-center">Open Invoices</th>
                <th className="py-1.5 px-2 font-medium text-center">Oldest Age</th>
                <th className="py-1.5 px-2 font-medium text-center">Aging Bucket</th>
                <th className="py-1.5 px-2 font-medium text-center">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {filtered.map((r) => {
                const badge = getAgingBucketBadge(r.agingBucket);
                return (
                  <tr
                    key={r.counterpartyEmail}
                    className="hover:bg-gray-800/30 transition-colors"
                  >
                    <td className="py-2 px-2">
                      <div className="font-medium text-gray-200">
                        {r.counterpartyName}
                      </div>
                      <div className="text-[10px] font-mono text-gray-400">
                        {r.counterpartyEmail}
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono font-semibold text-gray-100">
                      ${r.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-gray-300">
                      {r.caseCount}
                    </td>
                    <td className="py-2 px-2 text-center font-mono text-gray-300">
                      {r.oldestAgeDays}d
                    </td>
                    <td className="py-2 px-2 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono font-medium border ${badge.bg}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-center space-x-1 whitespace-nowrap">
                      {r.synthetic && (
                        <span
                          data-testid="synthetic-badge"
                          className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/40"
                          title="Synthetic test or demo seed invoice"
                        >
                          SYNTHETIC
                        </span>
                      )}
                      {r.hasActiveDispute && (
                        <span
                          className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-500/20 text-red-300 border border-red-500/40"
                          title="Counterparty has an active dispute"
                        >
                          DISPUTE
                        </span>
                      )}
                      {!r.synthetic && (
                        <span
                          data-testid="real-badge"
                          className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                          title="Real PayPal sandbox executed invoice"
                        >
                          REAL
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
