import { useState } from 'react';
import type { ExtractedInvoice, PurchaseOrder, ReconciliationSnapshot } from '../lib/types';
import { fmtMoney, SEED_POS, VENDORS } from '../lib/referenceData';
import { useStore } from '../lib/store';
import { cn, SectionLabel } from './ui';
import { dispatchPdfPageJump } from './PdfPreviewPanel';
import { FileSearch, CheckCircle2, AlertTriangle } from 'lucide-react';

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

  const fields: {
    label: string;
    value: string;
    originalValue: string | null;
    conf: number;
    source: string;
    page?: number;
    mono?: boolean;
    flagged?: boolean;
  }[] = [
    {
      label: 'Supplier name',
      value: x.vendorName.value || '— not detected',
      originalValue: diffStr(x.vendorName.value, orig?.vendorName.value),
      conf: x.vendorName.confidence,
      source: x.vendorName.source || 'Header scan',
      page: x.vendorName.page,
      flagged: !x.vendorName.value || x.vendorMatchType === 'candidate' || x.vendorAmbiguous,
    },
    {
      label: 'Invoice number',
      value: x.invoiceNumber.value || '— not detected',
      originalValue: diffStr(x.invoiceNumber.value, orig?.invoiceNumber.value),
      conf: x.invoiceNumber.confidence,
      source: x.invoiceNumber.source || 'Header scan',
      page: x.invoiceNumber.page,
      mono: true,
      flagged: !x.invoiceNumber.value,
    },
    {
      label: 'Invoice date',
      value: x.invoiceDate.value || (x.invalidDateRaw ? `Invalid (${x.invalidDateRaw})` : '— not detected'),
      originalValue: diffStr(x.invoiceDate.value, orig?.invoiceDate.value),
      conf: x.invoiceDate.confidence,
      source: x.invoiceDate.source || 'Header scan',
      page: x.invoiceDate.page,
      mono: true,
      flagged: !x.invoiceDate.value || Boolean(x.dateAmbiguous) || Boolean(x.invalidDateRaw),
    },
    {
      label: 'Due date',
      value: x.dueDate?.value || '— not specified',
      originalValue: diffStr(x.dueDate?.value, orig?.dueDate?.value),
      conf: x.dueDate?.confidence ?? 0,
      source: x.dueDate?.source || 'Not present on document',
      page: x.dueDate?.page,
      mono: true,
    },
    {
      label: 'PO reference',
      value: x.poNumber.value || '— missing on PDF',
      originalValue: diffStr(x.poNumber.value, orig?.poNumber.value),
      conf: x.poNumber.confidence,
      source: x.poNumber.source || 'Not present on document',
      page: x.poNumber.page,
      mono: true,
      flagged: !x.poNumber.value,
    },
    {
      label: 'Currency',
      value:
        x.currency === 'UNKNOWN'
          ? 'UNKNOWN (missing/unrecognized)'
          : x.currency === 'MIXED'
            ? 'MIXED (contradictory tokens)'
            : x.currency,
      originalValue: diffStr(x.currency, orig?.currency),
      conf: x.currency === 'USD' ? 0.95 : x.currency === 'UNKNOWN' || x.currency === 'MIXED' ? 0.2 : 0.7,
      source: x.currencyEvidence || `Currency token: ${x.currency}`,
      mono: true,
      flagged: x.currency !== 'USD',
    },
    {
      label: 'Subtotal',
      value: x.subtotal.value != null ? fmtMoney(x.subtotal.value, x.currency) : '— not stated',
      originalValue: diffMoney(x.subtotal.value, orig?.subtotal.value),
      conf: x.subtotal.confidence,
      source: x.subtotal.source || 'Summary block',
      page: x.subtotal.page,
      mono: true,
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
      mono: true,
    },
    {
      label: 'Total due',
      value: x.total.value != null ? fmtMoney(x.total.value, x.currency) : '— not detected',
      originalValue: diffMoney(x.total.value, orig?.total.value),
      conf: x.total.confidence,
      source: x.total.source || 'Summary block',
      page: x.total.page,
      mono: true,
      flagged: x.total.value == null,
    },
  ];

  return (
    <div className="space-y-5">
      {/* 1. Purchase Order Reconciliation Ledger */}
      {(matchedPO || reconciliation) && x.total.value != null && (
        <ReconciliationCard
          po={matchedPO}
          snap={reconciliation ?? undefined}
          invoiceTotal={x.total.value}
          explicitPO={x.poNumber.value}
        />
      )}

      {/* 2. Extracted Fields & Source Provenance */}
      <div className="border border-[#DDE1DB] rounded-[6px] bg-[#FFFFFF] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6]">
          <div>
            <SectionLabel>Extracted Document Fields</SectionLabel>
            <div className="text-xs text-[#59625D] mt-0.5">
              Click any page reference (<span className="font-mono">p.1</span>) to jump the Source PDF preview.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRuleMatchDetails((v) => !v)}
            aria-expanded={showRuleMatchDetails}
            className="text-xs font-medium text-[#214E50] hover:underline px-2 py-1 rounded-[4px] border border-[#DDE1DB] bg-[#FFFFFF] cursor-pointer"
          >
            {showRuleMatchDetails ? 'Hide rule-match scores' : 'Show rule-match scores'}
          </button>
        </div>

        {showRuleMatchDetails && (
          <div className="px-4 py-2.5 bg-[#F9F9F6] border-b border-[#DDE1DB] text-xs text-[#59625D] leading-relaxed">
            <strong className="text-[#202725]">Heuristic rule-match note:</strong> Scores reflect deterministic pattern quality (explicit label match vs. fallback line scan), not statistical model probability.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#DDE1DB] bg-[#F9F9F6] text-[#59625D]">
                <th className="py-2 px-3.5 text-left font-semibold w-[28%]">Field</th>
                <th className="py-2 px-3.5 text-left font-semibold w-[36%]">Extracted value</th>
                <th className="py-2 px-3.5 text-left font-semibold">Source provenance</th>
                {showRuleMatchDetails && (
                  <th className="py-2 px-3.5 text-right font-semibold w-[14%]">Rule match</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE1DB]">
              {fields.map((f) => {
                const pct = Math.round(f.conf * 100);
                return (
                  <tr
                    key={f.label}
                    className={cn(
                      'hover:bg-[#F9F9F6] transition-colors',
                      f.flagged && 'bg-[#FBF5E9]/45',
                    )}
                  >
                    <td className="py-2.5 px-3.5 font-medium text-[#59625D] align-top">
                      {f.label}
                    </td>
                    <td
                      className={cn(
                        'py-2.5 px-3.5 font-semibold text-[#202725] align-top break-words',
                        f.mono && 'font-mono tabular-nums',
                        f.flagged && 'text-[#8A5300]',
                      )}
                    >
                      <div>{f.value}</div>
                      {f.originalValue && (
                        <div className="mt-0.5 text-xs font-normal text-[#214E50] font-mono">
                          orig: <span className="line-through opacity-75">{f.originalValue}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-[#59625D] font-mono align-top">
                      <div className="flex items-start gap-1.5 flex-wrap">
                        {f.page != null && (
                          <button
                            type="button"
                            onClick={() => dispatchPdfPageJump(f.page!)}
                            title={`Jump Source PDF preview to page ${f.page}`}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-[#B5CCCC] bg-[#ECF2F2] px-1.5 py-0.5 text-xs font-semibold text-[#214E50] hover:bg-[#DCE8E8] transition-colors shrink-0 cursor-pointer"
                          >
                            <FileSearch className="w-3 h-3" aria-hidden="true" />
                            <span>p.{f.page}</span>
                          </button>
                        )}
                        <span className="break-words text-xs text-[#59625D] leading-snug">
                          {f.source}
                        </span>
                      </div>
                    </td>
                    {showRuleMatchDetails && (
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-[#59625D] align-top">
                        {pct}%
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Line Items & Arithmetic Verification Table */}
      <div className="border border-[#DDE1DB] rounded-[6px] bg-[#FFFFFF] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6]">
          <SectionLabel>Extracted Line Items ({x.lineItems.length})</SectionLabel>
          <span className="text-xs font-mono text-[#59625D]">
            {x.lineItems.length > 0 ? 'Checked: qty × unit price = line amount' : 'No itemized lines extracted'}
          </span>
        </div>

        {x.lineItems.length === 0 ? (
          <div className="p-4 text-xs text-[#8A5300] bg-[#FBF5E9]/50">
            No structured line items were extracted from this document. Summary-only invoices cannot pass automated line-item arithmetic verification without human review or manual line keying.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="text-left font-semibold py-2 px-3 w-8">#</th>
                  <th className="text-left font-semibold py-2 px-3">Description</th>
                  <th className="text-right font-semibold py-2 px-3">Qty</th>
                  <th className="text-right font-semibold py-2 px-3">Unit price</th>
                  <th className="text-right font-semibold py-2 px-3">Amount</th>
                  <th className="text-center font-semibold py-2 px-3 w-20">Math</th>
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
                      <td className="py-2.5 px-3 font-mono text-[#5F6863]">{i + 1}</td>
                      <td className="py-2.5 px-3 text-[#202725] font-medium">
                        <div>{li.description}</div>
                        {lineChanged && origLi && (
                          <div className="text-xs font-mono text-[#214E50]">
                            orig: {origLi.description} ({origLi.qty} × {fmtMoney(origLi.unitPrice, orig?.currency)} = {fmtMoney(origLi.amount, orig?.currency)})
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#59625D]">
                        {li.qty}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#59625D]">
                        {fmtMoney(li.unitPrice, x.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#202725]">
                        {fmtMoney(li.amount, x.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {ok ? (
                          <span className="inline-flex items-center gap-1 text-[#1B5E3A] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>OK</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[#992626] font-semibold"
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
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6]">
        <div>
          <SectionLabel>Purchase Order Reconciliation · {poNumber}</SectionLabel>
          {(po?.description || vendorName) && (
            <div className="text-xs text-[#59625D] mt-0.5">
              {vendorName ? `${vendorName} · ` : ''}
              {po?.description}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={cn(
              'text-xs font-medium px-2 py-0.5 rounded-[4px] border',
              explicitPO
                ? 'bg-[#EDF5F0] text-[#1B5E3A] border-[#B8D8C5]'
                : 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A]',
            )}
          >
            {explicitPO ? 'Explicit PO on PDF' : 'Inferred PO candidate'}
          </span>
          <span
            className={cn(
              'text-xs font-semibold px-2 py-0.5 rounded-[4px] border',
              committed
                ? 'bg-[#EDF5F0] text-[#1B5E3A] border-[#B8D8C5]'
                : 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]',
            )}
          >
            {committed ? 'Committed to demo PO' : 'Uncommitted (held/review)'}
          </span>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <tbody className="divide-y divide-[#DDE1DB]">
              <tr>
                <td className="py-1.5 text-[#59625D]">Authorized PO ceiling</td>
                <td className="py-1.5 text-right font-mono tabular-nums font-semibold text-[#202725]">
                  {fmtMoney(authorized)}
                </td>
              </tr>
              <tr>
                <td className="py-1.5 text-[#59625D]">Previously billed against PO</td>
                <td className="py-1.5 text-right font-mono tabular-nums text-[#202725]">
                  {fmtMoney(billedBefore)}
                </td>
              </tr>
              <tr>
                <td className="py-1.5 text-[#59625D]">Remaining balance before this invoice</td>
                <td className="py-1.5 text-right font-mono tabular-nums font-semibold text-[#202725]">
                  {fmtMoney(remainingBefore)}
                </td>
              </tr>
              <tr>
                <td className="py-1.5 text-[#59625D]">This invoice amount</td>
                <td className="py-1.5 text-right font-mono tabular-nums font-semibold text-[#202725]">
                  {fmtMoney(invAmt)}
                </td>
              </tr>
              <tr>
                <td className="py-1.5 text-[#59625D]">
                  Allowed overbill tolerance <span className="font-mono text-[#5F6863]">(min(2% remaining, $500))</span>
                </td>
                <td className="py-1.5 text-right font-mono tabular-nums text-[#59625D]">
                  +{fmtMoney(tolerance)}
                </td>
              </tr>
              <tr className={cn(overCapacity ? 'bg-[#FDF0F0]/70' : 'bg-[#F9F9F6]')}>
                <td className="py-2 px-2 font-semibold text-[#202725]">
                  {committed ? 'Cumulative billed after commitment' : 'Proposed cumulative billed'}
                </td>
                <td
                  className={cn(
                    'py-2 px-2 text-right font-mono tabular-nums font-semibold',
                    overCapacity ? 'text-[#992626]' : delta > 0 ? 'text-[#8A5300]' : 'text-[#1B5E3A]',
                  )}
                >
                  {fmtMoney(afterThis)}{' '}
                  {overCapacity
                    ? `(+${fmtMoney(delta)} over PO ceiling)`
                    : delta > 0
                      ? `(+${fmtMoney(delta)} within tolerance)`
                      : `(${fmtMoney(Math.max(0, authorized - afterThis))} remaining)`}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Restrained Capacity Utilization Bar */}
        <div>
          <div className="h-2 w-full bg-[#EAECE6] rounded-[3px] overflow-hidden flex border border-[#DDE1DB]">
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
          <div className="flex flex-wrap justify-between text-xs text-[#59625D] mt-1.5 font-mono">
            <span>Prior billed: {fmtMoney(billedBefore)}</span>
            <span>This invoice: {fmtMoney(invAmt)}</span>
            <span className={cn(overCapacity && 'text-[#992626] font-semibold')}>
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
