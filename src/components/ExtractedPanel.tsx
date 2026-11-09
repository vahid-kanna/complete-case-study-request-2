import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { RULES, centsSub, fmtMoney, isValidMoneyValue, isValidQuantity, toCentsSafe, toleranceFor } from '../lib/referenceData';
import { useStore } from '../lib/store';
import type { ExtractedField, ExtractedInvoice, ReconciliationSnapshot } from '../lib/types';
import { ConfidenceBar, cn } from './ui';

export function ExtractedPanel({
  x,
  originalExtracted,
  matchedPONumber,
  reconciliation,
}: {
  x: ExtractedInvoice;
  originalExtracted?: ExtractedInvoice | null;
  matchedPONumber?: string | null;
  reconciliation?: ReconciliationSnapshot | null;
}) {
  const [tab, setTab] = useState<'fields' | 'raw'>('fields');
  const pos = useStore((s) => s.pos);
  const targetPoNo = reconciliation?.poNumber ?? matchedPONumber ?? x.poNumber.value;
  const po = targetPoNo ? pos.find((p) => p.poNumber === targetPoNo) : undefined;
  const fmt = (v: number) => fmtMoney(v, x.currency);

  const rows: {
    label: string;
    field: ExtractedField<string | number>;
    origField?: ExtractedField<string | number>;
    mono?: boolean;
    rightAlign?: boolean;
    fmt?: (v: number) => string;
  }[] = [
    { label: 'Supplier Name', field: x.vendorName, origField: originalExtracted?.vendorName },
    { label: 'Invoice Number', field: x.invoiceNumber, origField: originalExtracted?.invoiceNumber, mono: true },
    { label: 'Issue Date', field: x.invoiceDate, origField: originalExtracted?.invoiceDate, mono: true },
    { label: 'PO Reference', field: x.poNumber, origField: originalExtracted?.poNumber, mono: true },
    { label: 'Subtotal', field: x.subtotal, origField: originalExtracted?.subtotal, mono: true, rightAlign: true, fmt },
    { label: 'Tax', field: x.tax, origField: originalExtracted?.tax, mono: true, rightAlign: true, fmt },
    { label: 'Invoice Total', field: x.total, origField: originalExtracted?.total, mono: true, rightAlign: true, fmt },
  ];

  return (
    <div>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Evidence display mode" className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs font-medium">
          {(['fields', 'raw'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                'rounded-xs px-3 py-1 transition-colors whitespace-nowrap shrink-0',
                tab === t ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900',
              )}
            >
              {t === 'fields' ? 'Extracted Fields & PO Math' : 'Raw PDF Text Layer'}
            </button>
          ))}
        </div>
        <span className="font-mono text-xs text-slate-600">
          Currency: <strong>{x.currency}</strong>
          {originalExtracted && originalExtracted.currency !== x.currency ? ` (orig: ${originalExtracted.currency})` : ''}
        </span>
      </div>

      {tab === 'fields' ? (
        <div className="space-y-4">
          {x.invalidAmounts && x.invalidAmounts.length > 0 && (
            <div className="rounded-md border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-900">
              <div className="font-semibold">Unresolved Amount / Row Findings:</div>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 font-mono text-xs">
                {x.invalidAmounts.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Header fields table with tabular financial alignment */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="pb-2 pr-3 font-medium">Field</th>
                  <th className="pb-2 pr-3 font-medium">Extracted / Active Value</th>
                  <th className="pb-2 text-right font-medium" title="Deterministic rule/pattern extraction score">
                    Match Score
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ label, field: f, origField, mono, fmt: formatValue }) => {
                  const displayVal =
                    f.value == null
                      ? label === 'Issue Date' && x.invalidDateRaw
                        ? `Invalid (${x.invalidDateRaw})`
                        : label === 'Tax' && x.taxInclusive
                          ? 'Included in total'
                          : 'Missing'
                      : formatValue
                        ? formatValue(f.value as number)
                        : String(f.value);

                  const isCorrected = origField && origField.value !== f.value;
                  const origDisplay =
                    origField?.value == null
                      ? 'Missing'
                      : formatValue
                        ? formatValue(origField.value as number)
                        : String(origField.value);

                  return (
                    <tr key={label} className="hover:bg-slate-50/70">
                      <td className="py-2 pr-3 text-xs font-medium text-slate-600 whitespace-nowrap">{label}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'font-medium text-sm',
                              mono && 'font-mono tabular-nums',
                              f.value == null ? 'text-slate-400 italic font-sans text-xs' : 'text-slate-900',
                            )}
                          >
                            {displayVal}
                          </span>
                          {isCorrected && (
                            <span className="font-mono text-xs text-blue-700">
                              (orig: {origDisplay})
                            </span>
                          )}
                        </div>
                        {f.source && (
                          <div className="mt-0.5 max-w-[280px] truncate font-mono text-xs text-slate-500" title={f.source}>
                            {f.page ? `[p.${f.page}] ` : ''}src: {f.source}
                          </div>
                        )}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {f.value != null ? <ConfidenceBar v={f.confidence} /> : <span className="font-mono text-xs text-slate-400">0%</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Decision-Time PO Reconciliation Snapshot */}
          {reconciliation ? (
            <div className="border-t border-slate-200 pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                <span>PO Reconciliation ({reconciliation.poNumber})</span>
                <span className="font-mono text-xs font-normal text-slate-500">
                  {reconciliation.ruleVersion} · {reconciliation.committed ? 'Committed to PO' : 'Uncommitted preview'}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-md border border-slate-200/80 bg-slate-50/70 p-3 text-xs">
                <div>
                  <div className="text-slate-500">Authorized PO</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    {fmtMoney(reconciliation.poAuthorized)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Billed Before</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    {fmtMoney(reconciliation.billedBefore)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Remaining Before</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    {fmtMoney(reconciliation.remainingBefore)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Invoice Amount</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    {fmtMoney(reconciliation.invoiceAmount)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Allowed Tolerance</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    ±{fmtMoney(reconciliation.toleranceApplied)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{reconciliation.committed ? 'Billed After' : 'Proposed Billed After'}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                    {fmtMoney(reconciliation.committed ? reconciliation.billedAfter : reconciliation.proposedBilledAfter)}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            po &&
            x.total.value != null &&
            isValidMoneyValue(x.total.value) && (
              <div className="border-t border-slate-200 pt-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                  <span>PO Reconciliation Preview ({po.poNumber})</span>
                  <span className="font-mono font-normal text-slate-500">{po.status === 'open' ? 'Open PO' : 'Closed PO'}</span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-3 rounded-md border border-slate-200/80 bg-slate-50/70 p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Authorized PO</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">{fmtMoney(po.amount)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Remaining Balance</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {fmtMoney(Math.max(0, centsSub(po.amount, po.billedToDate)))}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Tolerance ({RULES.priceTolerancePct * 100}% / $500)</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      ±{fmtMoney(toleranceFor(Math.max(0, centsSub(po.amount, po.billedToDate))))}
                    </div>
                  </div>
                </div>
              </div>
            )
          )}

          {/* Line items schedule */}
          {x.lineItems.length > 0 && (
            <div className="border-t border-slate-200 pt-3.5">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Line Items ({x.lineItems.length})</span>
                <span className="font-normal text-slate-500">Qty × Unit Price = Extended</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-2 font-medium">Description</th>
                      <th className="py-1.5 px-2 text-right font-medium">Qty</th>
                      <th className="py-1.5 px-2 text-right font-medium">Unit Price</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {x.lineItems.map((l, i) => {
                      const unitCents = toCentsSafe(l.unitPrice);
                      const amtCents = toCentsSafe(l.amount);
                      const mathOk =
                        isValidQuantity(l.qty) &&
                        unitCents != null &&
                        amtCents != null &&
                        Math.abs(Math.round(l.qty * unitCents) - amtCents) <= 1;
                      return (
                        <tr key={i} className="hover:bg-slate-50/70">
                          <td className="py-2 pr-2 text-slate-800">
                            {l.description}
                            {l.page && <span className="ml-1.5 font-mono text-xs text-slate-400">[p.{l.page}]</span>}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700">{l.qty}</td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700">{fmt(l.unitPrice)}</td>
                          <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            <span className="inline-flex items-center justify-end gap-1">
                              {fmt(l.amount)}
                              {mathOk ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-label="Line arithmetic verified" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-label="Line arithmetic mismatch" />
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <pre className="max-h-96 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
          {x.rawText || 'No machine-readable text layer extracted from document.'}
        </pre>
      )}
    </div>
  );
}
