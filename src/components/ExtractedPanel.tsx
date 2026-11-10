import { useState } from 'react';
import type { ExtractedInvoice, PurchaseOrder, ReconciliationSnapshot } from '../lib/types';
import { fmtMoney, SEED_POS, VENDORS } from '../lib/referenceData';
import { useStore } from '../lib/store';
import { cn } from './ui';
import { dispatchPdfPageJump } from './PdfPreviewPanel';
import { CheckCircle2, AlertTriangle } from 'lucide-react';

export function ExtractedPanel({
  x,
  originalExtracted,
  matchedPONumber,
  reconciliation,
}: {
  x: ExtractedInvoice;
  originalExtracted?: ExtractedInvoice;
  matchedPONumber?: string | null;
  reconciliation?: ReconciliationSnapshot | null;
}) {
  const [showRuleMatchDetails, setShowRuleMatchDetails] = useState(false);
  const pos = useStore((s) => s.pos);
  const poList = pos?.length ? pos : SEED_POS;
  const poRef = matchedPONumber || x.poNumber.value;
  const matchedPO = poRef ? poList.find((p) => p.poNumber.toUpperCase() === poRef.toUpperCase()) : undefined;

  const orig = originalExtracted;
  const diffStr = (curr: unknown, prev: unknown): string | null => {
    if (!orig) return null;
    const c = curr == null ? '—' : String(curr);
    const p = prev == null ? '—' : String(prev);
    return c !== p ? p : null;
  };
  const diffMoney = (curr: number | null | undefined, prev: number | null | undefined): string | null => {
    if (!orig) return null;
    const c = curr ?? null;
    const p = prev ?? null;
    if (c === p) return null;
    return p != null ? fmtMoney(p, orig.currency) : '—';
  };

  const conflictByField = new Map(
    (x.fieldConflicts ?? []).map((c) => [c.field, c]),
  );

  const fields: {
    label: string;
    conflictKey?: 'vendorName' | 'invoiceNumber' | 'invoiceDate' | 'poNumber' | 'currency' | 'total';
    value: string;
    originalValue: string | null;
    conf: number;
    source: string;
    page?: number;
    mono?: boolean;
    tabular?: boolean;
    flagged?: boolean;
    emphasize?: boolean;
  }[] = [
    {
      label: 'Document type',
      value: x.documentType || 'PAYABLE_INVOICE',
      originalValue: null,
      conf: x.documentTypeConfidence ?? 0.92,
      source: x.documentTypeEvidence || 'Header classification',
      page: x.documentTypePage ?? 1,
      mono: true,
      flagged: Boolean(x.documentType && x.documentType !== 'PAYABLE_INVOICE'),
      emphasize: Boolean(x.documentType && x.documentType !== 'PAYABLE_INVOICE'),
    },
    {
      label: 'Supplier name',
      conflictKey: 'vendorName',
      value: x.vendorName.value || '— not detected',
      originalValue: diffStr(x.vendorName.value, orig?.vendorName.value),
      conf: x.vendorName.confidence,
      source: x.vendorName.source || 'Header scan',
      page: x.vendorName.page,
      flagged: !x.vendorName.value || x.vendorMatchType === 'candidate' || x.vendorAmbiguous,
      emphasize: true,
    },
    {
      label: 'Invoice number',
      conflictKey: 'invoiceNumber',
      value: x.invoiceNumber.value || '— not detected',
      originalValue: diffStr(x.invoiceNumber.value, orig?.invoiceNumber.value),
      conf: x.invoiceNumber.confidence,
      source: x.invoiceNumber.source || 'Header scan',
      page: x.invoiceNumber.page,
      mono: true,
      flagged: !x.invoiceNumber.value || Boolean(conflictByField.get('invoiceNumber') && !conflictByField.get('invoiceNumber')?.resolvedByReviewer),
      emphasize: true,
    },
    {
      label: 'Invoice date',
      conflictKey: 'invoiceDate',
      value: x.invoiceDate.value || (x.invalidDateRaw ? `Invalid (${x.invalidDateRaw})` : '— not detected'),
      originalValue: diffStr(x.invoiceDate.value, orig?.invoiceDate.value),
      conf: x.invoiceDate.confidence,
      source: x.invoiceDate.source || 'Header scan',
      page: x.invoiceDate.page,
      tabular: true,
      flagged:
        !x.invoiceDate.value ||
        Boolean(x.dateAmbiguous) ||
        Boolean(x.invalidDateRaw) ||
        Boolean(conflictByField.get('invoiceDate') && !conflictByField.get('invoiceDate')?.resolvedByReviewer),
    },
    {
      label: 'Due date',
      value: x.dueDate?.value || '— not specified',
      originalValue: diffStr(x.dueDate?.value, orig?.dueDate?.value),
      conf: x.dueDate?.confidence ?? 0,
      source: x.dueDate?.source || 'Not present on document',
      page: x.dueDate?.page,
      tabular: true,
    },
    {
      label: 'PO reference',
      conflictKey: 'poNumber',
      value: x.poNumber.value || '— missing on PDF',
      originalValue: diffStr(x.poNumber.value, orig?.poNumber.value),
      conf: x.poNumber.confidence,
      source: x.poNumber.source || 'Not present on document',
      page: x.poNumber.page,
      mono: Boolean(x.poNumber.value),
      flagged:
        !x.poNumber.value ||
        Boolean(conflictByField.get('poNumber') && !conflictByField.get('poNumber')?.resolvedByReviewer),
    },
    {
      label: 'Currency',
      conflictKey: 'currency',
      value:
        x.currency === 'UNKNOWN'
          ? 'UNKNOWN (missing/unrecognized)'
          : x.currency === 'MIXED'
            ? 'MIXED (contradictory tokens)'
            : x.currency === 'AMBIGUOUS_DOLLAR'
              ? 'AMBIGUOUS_DOLLAR (bare $ without USD evidence)'
              : x.currency,
      originalValue: diffStr(x.currency, orig?.currency),
      conf: x.currency === 'USD' ? 0.95 : x.currency === 'UNKNOWN' || x.currency === 'MIXED' || x.currency === 'AMBIGUOUS_DOLLAR' ? 0.2 : 0.7,
      source: x.currencyEvidence || `Currency token: ${x.currency}`,
      page: x.currencyPage ?? undefined,
      flagged: x.currency !== 'USD',
    },
    {
      label: 'Subtotal',
      value: x.subtotal.value != null ? fmtMoney(x.subtotal.value, x.currency) : '— not stated',
      originalValue: diffMoney(x.subtotal.value, orig?.subtotal.value),
      conf: x.subtotal.confidence,
      source: x.subtotal.source || 'Summary block',
      page: x.subtotal.page,
      tabular: true,
    },
    {
      label: 'Tax / VAT',
      value:
        x.tax.value != null
          ? fmtMoney(x.tax.value, x.currency)
          : x.taxInclusive
            ? 'Included in total'
            : '— none',
      originalValue: diffMoney(x.tax.value, orig?.tax.value),
      conf: x.tax.confidence,
      source: x.tax.source || 'Summary block',
      page: x.tax.page,
      tabular: true,
    },
    {
      label: 'Total due',
      conflictKey: 'total',
      value: x.total.value != null ? fmtMoney(x.total.value, x.currency) : '— not detected',
      originalValue: diffMoney(x.total.value, orig?.total.value),
      conf: x.total.confidence,
      source: x.total.source || 'Summary block',
      page: x.total.page,
      tabular: true,
      flagged:
        x.total.value == null ||
        Boolean(conflictByField.get('total') && !conflictByField.get('total')?.resolvedByReviewer),
      emphasize: true,
    },
  ];

  return (
    <div className="space-y-6">
      {/* 1. Purchase Order Reconciliation Ledger */}
      {(matchedPO || reconciliation) && x.total.value != null && (
        <ReconciliationCard
          po={matchedPO}
          snap={reconciliation ?? undefined}
          invoiceTotal={x.total.value}
          explicitPO={x.poNumber.value}
        />
      )}

      {/* 2. Coherent Extracted Fields & Source Provenance Table */}
      <div className="border border-[#DDE1DB] rounded-[6px] bg-[#FFFFFF] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-[#DDE1DB]">
          <div>
            <h2 className="type-section-title">Extracted document fields</h2>
            <p className="text-[12.5px] text-[#59625D] mt-0.5">
              Select any page reference (e.g., <span className="font-mono">p.1</span>) to focus that page in the PDF viewer.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowRuleMatchDetails((v) => !v)}
            aria-expanded={showRuleMatchDetails}
            className="text-[13px] font-medium text-[#214E50] hover:underline cursor-pointer"
          >
            {showRuleMatchDetails ? 'Hide rule-match scores' : 'Show rule-match scores'}
          </button>
        </div>

        {showRuleMatchDetails && (
          <div className="px-5 py-2.5 bg-[#F9F9F6] border-b border-[#DDE1DB] text-[13px] text-[#59625D]">
            <strong className="font-semibold text-[#202725]">Rule-match scores:</strong> Reflect deterministic pattern quality (explicit label match vs. fallback line scan), not statistical model probability.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px] leading-5 border-collapse">
            <thead>
              <tr className="border-b border-[#DDE1DB] bg-[#F9F9F6] text-[12.5px] text-[#59625D]">
                <th className="py-2.5 px-4 text-left font-medium w-[28%]">Field</th>
                <th className="py-2.5 px-4 text-left font-medium w-[34%]">Extracted value</th>
                <th className="py-2.5 px-4 text-left font-medium">Source reference</th>
                {showRuleMatchDetails && (
                  <th className="py-2.5 px-4 text-right font-medium w-[14%]">Match</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE1DB]">
              {fields.map((f) => {
                const pct = Math.round(f.conf * 100);
                const conflict = f.conflictKey ? conflictByField.get(f.conflictKey) : undefined;
                return (
                  <tr
                    key={f.label}
                    className={cn(
                      'hover:bg-[#F9F9F6] transition-colors',
                      f.flagged && 'bg-[#FBF5E9]/40',
                    )}
                  >
                    <td className="py-2.5 px-4 text-[#59625D] align-top">
                      {f.label}
                    </td>
                    <td
                      className={cn(
                        'py-2.5 px-4 text-[#202725] align-top break-words',
                        f.emphasize ? 'font-semibold' : 'font-normal',
                        f.mono && 'font-mono',
                        f.tabular && 'tabular-nums',
                        f.flagged && 'text-[#8A5300] font-medium',
                      )}
                    >
                      <div>{f.value}</div>
                      {f.originalValue && (
                        <div className="mt-0.5 text-[12px] font-normal text-[#214E50]">
                          Original: <span className="line-through opacity-75">{f.originalValue}</span>
                        </div>
                      )}
                      {conflict && (
                        <div className="mt-1 text-[12px] font-sans font-normal text-[#8A5300] space-y-0.5">
                          <div className="font-medium">
                            {conflict.resolvedByReviewer
                              ? 'Conflict resolved by reviewer — original candidates:'
                              : 'Conflicting candidates detected:'}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {conflict.candidates.map((cand, ci) => (
                              <button
                                key={ci}
                                type="button"
                                onClick={() => cand.page != null && dispatchPdfPageJump(cand.page)}
                                className="font-mono text-[11.5px] px-1.5 py-0.5 rounded bg-[#FFFFFF] border border-[#E6C88A] text-[#202725] hover:underline cursor-pointer"
                                title={cand.source}
                              >
                                {cand.raw ?? cand.value} {cand.page != null ? `(p.${cand.page})` : ''}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-[12.5px] text-[#59625D] align-top">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        {f.page != null && (
                          <button
                            type="button"
                            onClick={() => dispatchPdfPageJump(f.page!)}
                            title={`Jump Source PDF preview to page ${f.page}`}
                            className="font-mono text-[12px] font-medium text-[#214E50] hover:underline shrink-0 cursor-pointer"
                          >
                            p.{f.page}
                          </button>
                        )}
                        <span className="font-mono text-[12px] text-[#59625D] break-words leading-snug">
                          {f.source}
                        </span>
                      </div>
                    </td>
                    {showRuleMatchDetails && (
                      <td className="py-2.5 px-4 text-right tabular-nums text-[12.5px] text-[#59625D] align-top">
                        {pct}%
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 3. Line Items & Arithmetic Verification (Coherent continuation inside the same extracted data surface) */}
        <div className="border-t border-[#DDE1DB]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 bg-[#F9F9F6] border-b border-[#DDE1DB]">
            <h3 className="text-[15px] font-semibold text-[#202725]">
              Line items ({x.lineItems.length})
            </h3>
            <span className="text-[12.5px] text-[#59625D]">
              {x.lineItems.length > 0 ? 'Checked: qty × unit price = line amount' : 'No itemized lines extracted'}
            </span>
          </div>

          {x.lineItems.length === 0 ? (
            <div className="p-4 text-[13.5px] text-[#8A5300] bg-[#FBF5E9]/45">
              No structured line items were extracted from this document. Summary-only invoices cannot pass automated line-item arithmetic verification without human review or manual line keying.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13.5px] leading-5 border-collapse">
                <thead>
                  <tr className="bg-[#F9F9F6]/60 text-[12.5px] text-[#59625D] border-b border-[#DDE1DB]">
                    <th className="text-left font-medium py-2 px-4 w-10">#</th>
                    <th className="text-left font-medium py-2 px-4">Description</th>
                    <th className="text-right font-medium py-2 px-4 w-20">Qty</th>
                    <th className="text-right font-medium py-2 px-4 w-28">Unit price</th>
                    <th className="text-right font-medium py-2 px-4 w-28">Amount</th>
                    <th className="text-center font-medium py-2 px-4 w-20">Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE1DB]">
                  {x.lineItems.map((li, i) => {
                    const expected = +(li.qty * li.unitPrice).toFixed(2);
                    const ok = Math.abs(expected - li.amount) <= 0.01;
                    const origLi = orig?.lineItems?.[i];
                    const lineChanged =
                      orig &&
                      (!origLi ||
                        origLi.description !== li.description ||
                        origLi.qty !== li.qty ||
                        origLi.unitPrice !== li.unitPrice ||
                        origLi.amount !== li.amount);
                    return (
                      <tr
                        key={i}
                        className={cn(
                          'hover:bg-[#F9F9F6]',
                          !ok && 'bg-[#FDF0F0]/55',
                          lineChanged && 'bg-[#ECF2F2]/40',
                        )}
                      >
                        <td className="py-2.5 px-4 tabular-nums text-[12.5px] text-[#5F6863]">{i + 1}</td>
                        <td className="py-2.5 px-4 text-[#202725]">
                          <div>{li.description}</div>
                          {lineChanged && origLi && (
                            <div className="text-[12px] text-[#214E50]">
                              Original: {origLi.description} ({origLi.qty} × {fmtMoney(origLi.unitPrice, orig?.currency)} = {fmtMoney(origLi.amount, orig?.currency)})
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[#59625D]">
                          {li.qty}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[#59625D]">
                          {fmtMoney(li.unitPrice, x.currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums font-medium text-[#202725]">
                          {fmtMoney(li.amount, x.currency)}
                        </td>
                        <td className="py-2.5 px-4 text-center text-[12.5px]">
                          {ok ? (
                            <span className="inline-flex items-center gap-1 text-[#1B5E3A] font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>OK</span>
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[#992626] font-semibold tabular-nums"
                              title={`Expected ${fmtMoney(expected, x.currency)}`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>≠ {fmtMoney(expected, x.currency)}</span>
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
      </div>
    </div>
  );
}

function ReconciliationCard({
  po,
  snap,
  invoiceTotal,
  explicitPO,
}: {
  po?: PurchaseOrder;
  snap?: ReconciliationSnapshot;
  invoiceTotal: number;
  explicitPO: string | null;
}) {
  const poNumber = snap?.poNumber ?? po?.poNumber ?? explicitPO ?? '—';
  const authorized = snap?.poAuthorized ?? po?.amount ?? 0;
  const billedBefore = snap?.billedBefore ?? po?.billedToDate ?? 0;
  const remainingBefore = snap?.remainingBefore ?? Math.max(0, authorized - billedBefore);
  const invAmt = snap?.invoiceAmount ?? invoiceTotal;
  const tolerance = snap?.toleranceApplied ?? 0;
  const afterThis = snap?.proposedBilledAfter ?? billedBefore + invAmt;
  const delta = afterThis - authorized;
  const overCapacity = invAmt > remainingBefore + tolerance + 0.01;
  const committed = snap?.committed ?? false;
  const vendorName = po ? VENDORS.find((v) => v.id === po.vendorId)?.name : undefined;

  const pctBefore = authorized > 0 ? Math.min(100, (billedBefore / authorized) * 100) : 0;
  const pctThis = authorized > 0 ? Math.min(100 - pctBefore, (invAmt / authorized) * 100) : 0;

  return (
    <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-[#DDE1DB]">
        <div>
          <h2 className="type-section-title">
            Purchase order reconciliation · <span className="font-mono">{poNumber}</span>
          </h2>
          {(po?.description || vendorName) && (
            <div className="text-[13px] text-[#59625D] mt-0.5">
              {vendorName ? `${vendorName} · ` : ''}
              {po?.description}
            </div>
          )}
        </div>
        <div className="text-[12.5px] text-[#59625D]">
          <span className={cn('font-medium', explicitPO ? 'text-[#1B5E3A]' : 'text-[#8A5300]')}>
            {explicitPO ? 'Explicit PO on PDF' : 'Inferred PO candidate'}
          </span>
          <span className="mx-1.5">·</span>
          <span>{committed ? 'Committed to demo PO' : 'Uncommitted'}</span>
        </div>
      </div>

      <div className="px-5 py-4 space-y-3.5">
        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px] leading-5 border-collapse">
            <tbody className="divide-y divide-[#DDE1DB]">
              <tr>
                <td className="py-2 text-[#59625D]">Authorized PO ceiling</td>
                <td className="py-2 text-right tabular-nums font-medium text-[#202725]">
                  {fmtMoney(authorized)}
                </td>
              </tr>
              <tr>
                <td className="py-2 text-[#59625D]">Previously billed against PO</td>
                <td className="py-2 text-right tabular-nums text-[#202725]">
                  {fmtMoney(billedBefore)}
                </td>
              </tr>
              <tr>
                <td className="py-2 text-[#59625D]">Remaining balance before this invoice</td>
                <td className="py-2 text-right tabular-nums font-medium text-[#202725]">
                  {fmtMoney(remainingBefore)}
                </td>
              </tr>
              <tr>
                <td className="py-2 text-[#59625D]">This invoice amount</td>
                <td className="py-2 text-right tabular-nums font-semibold text-[#202725]">
                  {fmtMoney(invAmt)}
                </td>
              </tr>
              <tr>
                <td className="py-2 text-[#59625D]">
                  Allowed overbill tolerance <span className="text-[12.5px] text-[#5F6863]">(min(2% remaining, $500))</span>
                </td>
                <td className="py-2 text-right tabular-nums text-[#59625D]">
                  +{fmtMoney(tolerance)}
                </td>
              </tr>
              <tr className={cn(overCapacity ? 'bg-[#FDF0F0]/70' : 'bg-[#F9F9F6]')}>
                <td className="py-2.5 px-2.5 font-semibold text-[#202725]">
                  {committed ? 'Cumulative billed after commitment' : 'Proposed cumulative billed'}
                </td>
                <td
                  className={cn(
                    'py-2.5 px-2.5 text-right tabular-nums font-semibold',
                    overCapacity ? 'text-[#992626]' : delta > 0 ? 'text-[#8A5300]' : 'text-[#1B5E3A]',
                  )}
                >
                  {fmtMoney(afterThis)}{' '}
                  <span className="font-normal text-[12.5px]">
                    {overCapacity
                      ? `(+${fmtMoney(delta)} over PO ceiling)`
                      : delta > 0
                        ? `(+${fmtMoney(delta)} within tolerance)`
                        : `(${fmtMoney(Math.max(0, authorized - afterThis))} remaining)`}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Restrained Capacity Utilization Bar */}
        <div>
          <div className="h-2 w-full bg-[#EAECE6] rounded-[3px] overflow-hidden flex">
            <div
              className="h-full bg-[#59625D]"
              style={{ width: `${pctBefore}%` }}
              title={`Previously billed: ${fmtMoney(billedBefore)}`}
            />
            <div
              className={cn(
                'h-full',
                overCapacity ? 'bg-[#992626]' : delta > 0 ? 'bg-[#8A5300]' : 'bg-[#1B5E3A]',
              )}
              style={{ width: `${pctThis}%` }}
              title={`This invoice: ${fmtMoney(invAmt)}`}
            />
          </div>
          <div className="flex flex-wrap justify-between text-[12.5px] text-[#59625D] mt-1.5 tabular-nums">
            <span>Prior billed: {fmtMoney(billedBefore)}</span>
            <span>This invoice: {fmtMoney(invAmt)}</span>
            <span className={cn(overCapacity && 'text-[#992626] font-medium')}>
              {overCapacity
                ? `Exceeds remaining capacity by ${fmtMoney(invAmt - remainingBefore)} (tolerance +${fmtMoney(tolerance)})`
                : `Remaining after: ${fmtMoney(Math.max(0, authorized - afterThis))}`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
