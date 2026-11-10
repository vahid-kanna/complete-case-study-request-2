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

  // Compute PO capacity visualization metrics when reconciliation snapshot is present
  const reconVisual = reconciliation
    ? (() => {
        const auth = Math.max(1, reconciliation.poAuthorized);
        const priorPct = Math.min(100, Math.max(0, (reconciliation.billedBefore / auth) * 100));
        const invPct = Math.min(100 - priorPct, Math.max(0, (reconciliation.invoiceAmount / auth) * 100));
        const overage = Math.round((reconciliation.proposedBilledAfter - reconciliation.poAuthorized) * 100) / 100;
        const withinTol = overage <= reconciliation.toleranceApplied + 0.005;
        return { priorPct, invPct, overage, withinTol };
      })()
    : null;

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
          {x.unreadablePages && x.unreadablePages.length > 0 && (
            <div
              className={cn(
                'rounded-md border px-3 py-2 text-xs',
                x.unreadablePagesVerified
                  ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
                  : 'border-amber-300 bg-amber-50/90 text-amber-950',
              )}
            >
              <div className="font-semibold">
                {x.unreadablePagesVerified
                  ? `All ${x.pageCount ?? x.unreadablePages.length} PDF Page(s) Verified by Reviewer`
                  : `Unreadable / Image-Only Page(s) Detected: Page ${x.unreadablePages.join(', ')} of ${x.pageCount ?? 'multi'}-page PDF`}
              </div>
              <p className="mt-0.5 leading-relaxed">
                {x.unreadablePagesVerified
                  ? `Reviewer confirmed that all continuation pages (Page ${x.unreadablePages.join(', ')}) were inspected and included in the invoice totals.`
                  : `Machine-readable text was extracted from readable page(s), but Page ${x.unreadablePages.join(', ')} contains an embedded scan/image or insufficient text. Inspect all pages in the PDF preview to ensure additional charges or revised totals are not omitted.`}
              </p>
            </div>
          )}

          {x.malformedAmounts && x.malformedAmounts.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
              <div className="font-semibold">Malformed or Ambiguous Monetary Formatting Flagged for Review:</div>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 font-mono text-xs">
                {x.malformedAmounts.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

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

          {(x.vendorMatchType === 'candidate' ||
            (x.extractedIssuerName && x.vendorName.value && x.extractedIssuerName !== x.vendorName.value)) && (
            <div
              className={cn(
                'rounded-md border px-3 py-2 text-xs space-y-1',
                x.vendorMatchType === 'candidate'
                  ? 'border-amber-300 bg-amber-50/80 text-amber-950'
                  : 'border-slate-200 bg-slate-50 text-slate-800',
              )}
            >
              <div className="font-semibold">
                {x.vendorMatchType === 'candidate'
                  ? 'Supplier Identity Mismatch — Candidate Suggestion Requires Review'
                  : 'Supplier Alias Mapping'}
              </div>
              <div className="grid gap-1 sm:grid-cols-2 font-mono text-xs">
                <div>
                  <span className="font-sans text-slate-600">Source Issuer (on PDF): </span>
                  <strong className="text-slate-900">{x.extractedIssuerName ?? x.vendorName.value}</strong>
                </div>
                <div>
                  <span className="font-sans text-slate-600">
                    {x.vendorMatchType === 'candidate' ? 'Proposed Master Supplier: ' : 'Matched Master Supplier: '}
                  </span>
                  <strong className="text-slate-900">
                    {x.vendorMatchType === 'candidate'
                      ? `${x.vendorCandidateName ?? 'Unmatched'} (${x.vendorCandidateId ?? 'N/A'})`
                      : `${x.vendorName.value} (${x.vendorId})`}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {/* Header fields table with tabular financial alignment */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="pb-2 pr-3 font-medium">Field</th>
                  <th className="pb-2 pr-3 font-medium">Extracted / Active Value</th>
                  <th
                    className="pb-2 text-right font-medium"
                    title="Heuristic indicator based on whether the value came from an explicit label match, fallback regex, or manual entry (not a statistical probability)"
                  >
                    Rule-match indicator (heuristic)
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
                          {label === 'Supplier Name' && x.vendorMatchType === 'candidate' && x.vendorCandidateName && (
                            <span className="rounded-xs border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] text-amber-900">
                              Candidate: {x.vendorCandidateName} ({x.vendorCandidateId})
                            </span>
                          )}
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
            <p className="mt-1.5 text-xs text-slate-500">
              Note: Rule-match indicators reflect label/pattern provenance (explicit label vs. fallback pattern vs. manual entry), not calibrated ML confidence.
            </p>
          </div>

          {/* Decision-Time PO Reconciliation Snapshot with Visual Capacity Bar */}
          {reconciliation && reconVisual ? (
            <div className="border-t border-slate-200 pt-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                <span>PO Header &amp; Remaining-Balance Reconciliation ({reconciliation.poNumber})</span>
                <span className="font-mono text-xs font-normal text-slate-500">
                  {reconciliation.ruleVersion} · {reconciliation.committed ? 'Recorded in demo PO balance' : 'Uncommitted preview'}
                </span>
              </div>

              <div className="rounded-md border border-slate-200/90 bg-slate-50/80 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-xs">
                  <span className="text-slate-700">
                    {fmtMoney(reconciliation.billedBefore)} prior + {fmtMoney(reconciliation.invoiceAmount)} invoice ={' '}
                    <strong className="font-semibold text-slate-900">{fmtMoney(reconciliation.proposedBilledAfter)}</strong>
                  </span>
                  <span
                    className={cn(
                      'font-semibold',
                      reconVisual.overage <= 0
                        ? 'text-emerald-700'
                        : reconVisual.withinTol
                          ? 'text-amber-700'
                          : 'text-rose-700',
                    )}
                  >
                    {reconVisual.overage <= 0
                      ? `Within ${fmtMoney(reconciliation.poAuthorized)} PO`
                      : reconVisual.withinTol
                        ? `+${fmtMoney(reconVisual.overage)} (Within +${fmtMoney(reconciliation.toleranceApplied)} overbilling allowance)`
                        : `Over PO by +${fmtMoney(reconVisual.overage)}`}
                  </span>
                </div>

                <div className="flex h-2 w-full overflow-hidden rounded-xs bg-slate-200/80" aria-hidden="true">
                  {reconVisual.priorPct > 0 && (
                    <div
                      className="h-full bg-slate-500"
                      style={{ width: `${reconVisual.priorPct}%` }}
                      title={`Previously billed: ${fmtMoney(reconciliation.billedBefore)}`}
                    />
                  )}
                  <div
                    className={cn(
                      'h-full',
                      reconVisual.overage <= 0
                        ? 'bg-emerald-600'
                        : reconVisual.withinTol
                          ? 'bg-amber-500'
                          : 'bg-rose-600',
                    )}
                    style={{ width: `${reconVisual.invPct}%` }}
                    title={`Current invoice: ${fmtMoney(reconciliation.invoiceAmount)}`}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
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
                    <div className="text-slate-500">Max Overbilling Allowance</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      +{fmtMoney(reconciliation.toleranceApplied)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{reconciliation.committed ? 'Billed After' : 'Proposed Billed After'}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {fmtMoney(reconciliation.committed ? reconciliation.billedAfter : reconciliation.proposedBilledAfter)}
                    </div>
                  </div>
                </div>
                <p className="pt-1 text-xs text-slate-500">
                  Maximum overbilling allowance: min({RULES.priceTolerancePct * 100}% of remaining PO balance, USD {RULES.priceToleranceAbs}). Partial billing permitted. Matching scope covers supplier identity, PO status, remaining PO balance, and internal invoice arithmetic.
                </p>
              </div>
            </div>
          ) : (
            po &&
            x.total.value != null &&
            isValidMoneyValue(x.total.value) && (
              <div className="border-t border-slate-200 pt-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                  <span>PO Balance Preview ({po.poNumber})</span>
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
                    <div className="text-slate-500">Max Overbill Allowance</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      +{fmtMoney(toleranceFor(Math.max(0, centsSub(po.amount, po.billedToDate))))}
                    </div>
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  Maximum overbilling allowance: min({RULES.priceTolerancePct * 100}% of remaining PO balance, USD {RULES.priceToleranceAbs}). Partial billing permitted.
                </p>
              </div>
            )
          )}

          {/* Line items schedule */}
          {x.lineItems.length > 0 ? (
            <div className="border-t border-slate-200 pt-3.5">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Invoice Line Items ({x.lineItems.length})</span>
                <span className="font-normal text-slate-500">Internal check: Qty × Unit Price = Amount</span>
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
          ) : (
            <div className="border-t border-slate-200 pt-3.5 text-xs text-amber-900">
              No line-item rows were extracted from this document. Line-item arithmetic was not verified.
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
