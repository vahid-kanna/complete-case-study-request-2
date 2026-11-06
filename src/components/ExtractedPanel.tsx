import { useState } from 'react';
import { fmtMoney } from '../lib/referenceData';
import type { ExtractedField, ExtractedInvoice } from '../lib/types';
import { ConfidenceBar, cn } from './ui';

export function ExtractedPanel({ x }: { x: ExtractedInvoice }) {
  const [tab, setTab] = useState<'fields' | 'raw'>('fields');
  const rows: [string, ExtractedField<string | number>, ((v: number) => string)?][] = [
    ['Vendor', x.vendorName],
    ['Invoice #', x.invoiceNumber],
    ['Invoice date', x.invoiceDate],
    ['PO reference', x.poNumber],
    ['Subtotal', x.subtotal, fmtMoney],
    ['Tax', x.tax, fmtMoney],
    ['Total', x.total, fmtMoney],
  ];
  return (
    <div>
      <div className="mb-3 flex gap-1 rounded-lg bg-slate-100 p-0.5 text-xs font-medium w-fit">
        {(['fields', 'raw'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn('rounded-md px-3 py-1', tab === t ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500')}>
            {t === 'fields' ? 'Extracted fields' : 'Raw text from PDF'}
          </button>
        ))}
      </div>
      {tab === 'fields' ? (
        <>
          <table className="w-full text-sm">
            <tbody>
              {rows.map(([label, f, fmt]) => (
                <tr key={label} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 text-slate-500">{label}</td>
                  <td className={cn('py-2 pr-3 font-medium', f.value == null ? 'text-slate-300 italic' : 'text-slate-900')}>
                    {f.value == null
                      ? label === 'Tax' && x.taxInclusive
                        ? 'included in total'
                        : 'not found'
                      : fmt
                        ? fmt(f.value as number)
                        : String(f.value)}
                  </td>
                  <td className="py-2 text-right">{f.value != null && <ConfidenceBar v={f.confidence} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {x.lineItems.length > 0 && (
            <div className="mt-4 overflow-hidden rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5 text-left font-medium">Line item</th>
                    <th className="px-3 py-1.5 text-right font-medium">Qty</th>
                    <th className="px-3 py-1.5 text-right font-medium">Unit</th>
                    <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {x.lineItems.map((l, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 text-slate-700">{l.description}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{l.qty}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(l.unitPrice)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums font-medium">{fmtMoney(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <pre className="max-h-80 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap">{x.rawText}</pre>
      )}
    </div>
  );
}
