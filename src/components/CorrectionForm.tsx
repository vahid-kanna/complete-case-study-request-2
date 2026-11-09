import { AlertCircle, Calculator, CheckCircle2, Plus, RotateCcw, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { VENDORS, centsSub, fmtMoney } from '../lib/referenceData';
import { DEFAULT_DEMO_REVIEWER, store, useStore } from '../lib/store';
import type { InvoiceCorrections, LineItem, Run } from '../lib/types';

export function CorrectionForm({ run, onApplied }: { run: Run; onApplied?: (updated: Run) => void }) {
  const pos = useStore((s) => s.pos);
  const orig = run.originalExtracted ?? run.extracted;
  const curr = run.extracted;

  const isScannedNoText = Boolean(
    run.originalOutput?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT') ||
      run.output?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT'),
  );

  const isCumulativeOverbill = Boolean(
    run.output?.reasons.some((r) => r.code === 'CUMULATIVE_OVERBILL' || r.code === 'OVER_PO'),
  );

  const [vendorId, setVendorId] = useState<string>(curr?.vendorId ?? '');
  const [customVendorName, setCustomVendorName] = useState<string>(
    !curr?.vendorId && curr?.vendorName.value ? curr.vendorName.value : '',
  );
  const [invoiceNumber, setInvoiceNumber] = useState<string>(curr?.invoiceNumber.value ?? '');
  const [invoiceDate, setInvoiceDate] = useState<string>(curr?.invoiceDate.value ?? '');
  const [poNumber, setPoNumber] = useState<string>(curr?.poNumber.value ?? '');
  const [currency, setCurrency] = useState<string>(
    curr?.currency && curr.currency !== 'UNKNOWN' && curr.currency !== 'MIXED' ? curr.currency : 'USD',
  );
  const [subtotalStr, setSubtotalStr] = useState<string>(
    curr?.subtotal.value != null ? String(curr.subtotal.value) : '',
  );
  const [taxStr, setTaxStr] = useState<string>(curr?.tax.value != null ? String(curr.tax.value) : '');
  const [totalStr, setTotalStr] = useState<string>(curr?.total.value != null ? String(curr.total.value) : '');
  const [taxInclusive, setTaxInclusive] = useState<boolean>(curr?.taxInclusive ?? false);
  const [lineItems, setLineItems] = useState<LineItem[]>(
    curr?.lineItems?.length ? structuredClone(curr.lineItems) : [],
  );
  const [reason, setReason] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const vendorOpenPos = pos.filter((p) => (!vendorId || p.vendorId === vendorId) && p.status === 'open');
  const invalidAmountWarnings = curr?.invalidAmounts ?? [];

  const matchedPoRecord = pos.find((p) => p.poNumber === (poNumber || run.output?.matchedPO));
  const remainingPoCapacity = matchedPoRecord
    ? Math.max(0, centsSub(matchedPoRecord.amount, matchedPoRecord.billedToDate))
    : (run.output?.reconciliation?.remainingBefore ?? null);

  const addLineItem = () => {
    setLineItems((prev) => [...prev, { description: '', qty: 1, unitPrice: 0, amount: 0 }]);
  };

  const updateLineItem = (idx: number, patch: Partial<LineItem>) => {
    setLineItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        if (patch.qty !== undefined || patch.unitPrice !== undefined) {
          const q = Number(next.qty);
          const up = Number(next.unitPrice);
          if (Number.isFinite(q) && Number.isFinite(up) && q >= 0 && up >= 0) {
            next.amount = Math.round(q * up * 100) / 100;
          }
        }
        return next;
      }),
    );
  };

  const removeLineItem = (idx: number) => {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const syncTotalsFromLines = () => {
    if (!lineItems.length) return;
    const sumCents = lineItems.reduce((acc, li) => acc + Math.round((Number(li.amount) || 0) * 100), 0);
    const subVal = sumCents / 100;
    setSubtotalStr(subVal.toFixed(2));
    const taxCents = taxInclusive ? 0 : Math.round((Number(taxStr) || 0) * 100);
    setTotalStr(((sumCents + taxCents) / 100).toFixed(2));
  };

  // 1-Click Quick-Fill for Scanned Coastal Catering Invoice (CC-2291)
  const handleAutoFillScannedInvoice = () => {
    const sixDaysAgoIso = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    setVendorId('V-1005');
    setCustomVendorName('');
    setInvoiceNumber('CC-2291');
    setInvoiceDate(sixDaysAgoIso);
    setPoNumber('PO-4505');
    setCurrency('USD');
    setSubtotalStr('2850.00');
    setTaxStr('0.00');
    setTotalStr('2850.00');
    setTaxInclusive(false);
    setLineItems([
      { description: 'All-hands offsite lunch', qty: 95, unitPrice: 28, amount: 2660 },
      { description: 'Coffee & pastry service', qty: 1, unitPrice: 190, amount: 190 },
    ]);
    setReason('Keyed header and line items from scanned Coastal Catering invoice CC-2291 against open PO-4505');
    setError(null);
  };

  // 1-Click Quick-Fill for Cumulative Overbill / Credit Memo Adjustment to Remaining PO Capacity
  const handleAdjustToRemainingPoCapacity = () => {
    if (remainingPoCapacity == null || remainingPoCapacity <= 0) return;
    const capStr = remainingPoCapacity.toFixed(2);
    setSubtotalStr(capStr);
    setTaxStr('0.00');
    setTotalStr(capStr);
    if (lineItems.length === 1) {
      const li = lineItems[0];
      const unit = li.unitPrice > 0 ? li.unitPrice : remainingPoCapacity;
      const adjustedQty = Math.round((remainingPoCapacity / unit) * 100) / 100;
      if (Math.abs(adjustedQty * unit - remainingPoCapacity) < 0.01) {
        setLineItems([{ ...li, qty: adjustedQty, unitPrice: unit, amount: remainingPoCapacity }]);
      } else {
        setLineItems([{ ...li, qty: 1, unitPrice: remainingPoCapacity, amount: remainingPoCapacity }]);
      }
    } else if (lineItems.length > 1) {
      setLineItems([
        {
          description: `${lineItems[0].description} (adjusted to remaining PO balance)`,
          qty: 1,
          unitPrice: remainingPoCapacity,
          amount: remainingPoCapacity,
        },
      ]);
    }
    const targetPoLabel = poNumber || run.output?.matchedPO || 'PO';
    setReason(
      `Applied vendor credit memo to cap invoice at remaining ${targetPoLabel} balance (${fmtMoney(remainingPoCapacity)})`,
    );
    setError(null);
  };

  const parseOptionalMoney = (raw: string): { ok: boolean; value: number | null } => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return { ok: false, value: null };
    return { ok: true, value: n };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    const subParsed = parseOptionalMoney(subtotalStr);
    const taxParsed = parseOptionalMoney(taxStr);
    const totParsed = parseOptionalMoney(totalStr);

    if (!subParsed.ok || !taxParsed.ok || !totParsed.ok) {
      setError('Subtotal, tax, and total must be valid numeric amounts.');
      return;
    }

    const selectedVendor = VENDORS.find((v) => v.id === vendorId);
    const corrections: InvoiceCorrections = {
      vendorId: vendorId || null,
      vendorName: selectedVendor ? selectedVendor.name : customVendorName.trim() || null,
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate.trim() || null,
      poNumber: poNumber.trim() || null,
      currency: currency.trim().toUpperCase() || 'USD',
      subtotal: subParsed.value,
      tax: taxParsed.value,
      total: totParsed.value,
      taxInclusive,
    };

    if (lineItems.length > 0 || (curr?.lineItems?.length ?? 0) > 0) {
      corrections.lineItems = lineItems.map((li) => ({
        description: li.description.trim(),
        qty: Number(li.qty),
        unitPrice: Number(li.unitPrice),
        amount: Number(li.amount),
      }));
    }

    const res = store.applyCorrections(run.id, corrections, {
      reason,
      reviewer: DEFAULT_DEMO_REVIEWER,
      workspace: run.workspace,
    });

    if (!res.ok) {
      setError(res.error ?? 'Failed to apply corrections.');
      return;
    }

    if (res.run) {
      setReason('');
      setFeedback(
        `Revision #${res.run.revision} evaluated: ${res.run.output?.decision} — ${res.run.output?.headline}`,
      );
      onApplied?.(res.run);
    }
  };

  const origVendorLabel = orig?.vendorName.value
    ? `${orig.vendorName.value}${orig.vendorId ? ` (${orig.vendorId})` : orig.vendorAmbiguous ? ' (Ambiguous)' : ' (Unmatched)'}`
    : isScannedNoText
      ? 'No text layer (Scanned PDF)'
      : 'Missing';

  const origDateLabel = orig?.invalidDateRaw
    ? `Invalid ("${orig.invalidDateRaw}")`
    : orig?.invoiceDate.value
      ? `${orig.invoiceDate.value}${orig.dateAmbiguous ? ' (Ambiguous MM/DD vs DD/MM)' : ''}`
      : 'Missing';

  const origCurrencyLabel = orig?.currency
    ? `${orig.currency}${orig.currencyEvidence ? ` · ${orig.currencyEvidence}` : ''}`
    : 'UNKNOWN';

  const reasonSuggestions = isScannedNoText
    ? [
        'Keyed header and line items from scanned Coastal Catering invoice CC-2291 against open PO-4505',
        'Verified physical scan totals and PO reference with requester',
      ]
    : isCumulativeOverbill && remainingPoCapacity != null && remainingPoCapacity > 0
      ? [
          `Applied vendor credit memo to cap invoice at remaining ${poNumber || run.output?.matchedPO || 'PO'} balance (${fmtMoney(remainingPoCapacity)})`,
          'Approved partial billing up to remaining open PO authorization',
        ]
      : [
          'Corrected field values after visual inspection of source vendor PDF',
          'Confirmed amended line-item arithmetic and PO assignment with buyer',
        ];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div>
          <div className="text-xs font-semibold text-slate-900">
            {isScannedNoText
              ? 'Manual Data Keying (Image-Only / Scanned PDF)'
              : 'Structured Field Correction & Revalidation'}
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            {isScannedNoText
              ? 'Stage 02 detected a raster scan with no text layer. Key the fields from the PDF preview (or use 1-click Auto-Key below), then run Stages 04–09.'
              : 'Original extracted values remain preserved in the audit record. Submitting re-runs supplier, duplicate, math, currency, and PO balance controls.'}
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500">
          Next Revision: #{(run.revision ?? 1) + 1}
        </span>
      </div>

      {/* 1-Click Operator / Demo Accelerators */}
      {isScannedNoText && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs">
          <div className="text-slate-800">
            <span className="font-semibold text-blue-950">Quick Keying Assist: </span>
            <span>Populate the visible fields from the scanned Coastal Catering Co. invoice (`CC-2291` · `PO-4505` · `$2,850.00`) in one click.</span>
          </div>
          <button
            type="button"
            onClick={handleAutoFillScannedInvoice}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Auto-Fill from Scan (CC-2291 · $2,850.00)</span>
          </button>
        </div>
      )}

      {!isScannedNoText && isCumulativeOverbill && remainingPoCapacity != null && remainingPoCapacity > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs">
          <div className="text-slate-800">
            <span className="font-semibold text-blue-950">Credit Memo / Partial Cap Assist: </span>
            <span>
              Adjust this invoice to the remaining open capacity on {poNumber || run.output?.matchedPO || 'the PO'} ({fmtMoney(remainingPoCapacity)}) to clear the overbill hold.
            </span>
          </div>
          <button
            type="button"
            onClick={handleAdjustToRemainingPoCapacity}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cap at Remaining PO Balance ({fmtMoney(remainingPoCapacity)})</span>
          </button>
        </div>
      )}

      {invalidAmountWarnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
          <div>
            <span className="font-semibold">Uncorrected Financial Row / Precision Findings: </span>
            <span>{invalidAmountWarnings.join('; ')}. Provide valid 2-decimal positive values for the affected fields/rows to clear this hold.</span>
          </div>
        </div>
      )}

      {/* Header Fields Grid showing Original vs Proposed */}
      <div className="grid gap-3 sm:grid-cols-2">
        {/* 1. Issuing Supplier */}
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <label htmlFor={`corr-vendor-${run.id}`} className="font-semibold text-slate-800 whitespace-nowrap">
              Issuing Supplier <span className="text-rose-600">*</span>
            </label>
            <span className="font-mono text-xs text-slate-500 truncate max-w-[180px]" title={origVendorLabel}>
              Orig: {origVendorLabel}
            </span>
          </div>
          <select
            id={`corr-vendor-${run.id}`}
            aria-label="Issuing Supplier"
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
            className="mt-1.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-700"
          >
            <option value="">— Unlisted / Custom Supplier —</option>
            {VENDORS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.id} · {v.status})
              </option>
            ))}
          </select>
          {!vendorId && (
            <input
              type="text"
              aria-label="Custom supplier name"
              value={customVendorName}
              onChange={(e) => setCustomVendorName(e.target.value)}
              placeholder="Enter unlisted supplier name…"
              className="mt-1.5 w-full rounded-xs border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-700 focus:bg-white"
            />
          )}
        </div>

        {/* 2. Invoice Number */}
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <label htmlFor={`corr-invno-${run.id}`} className="font-semibold text-slate-800 whitespace-nowrap">
              Invoice Number <span className="text-rose-600">*</span>
            </label>
            <span className="font-mono text-xs text-slate-500">
              Orig: {orig?.invoiceNumber.value ?? 'Missing'}
            </span>
          </div>
          <input
            id={`corr-invno-${run.id}`}
            type="text"
            aria-label="Invoice Number"
            value={invoiceNumber}
            onChange={(e) => setInvoiceNumber(e.target.value)}
            placeholder="e.g. INV-2026-0142"
            className="mt-1.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
          />
        </div>

        {/* 3. Issue Date */}
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <label htmlFor={`corr-date-${run.id}`} className="font-semibold text-slate-800 whitespace-nowrap">
              Issue Date (YYYY-MM-DD) <span className="text-rose-600">*</span>
            </label>
            <span className="font-mono text-xs text-slate-500 truncate max-w-[160px]" title={origDateLabel}>
              Orig: {origDateLabel}
            </span>
          </div>
          <input
            id={`corr-date-${run.id}`}
            type="text"
            aria-label="Issue Date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
            placeholder="YYYY-MM-DD (e.g. 2026-03-14)"
            className="mt-1.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
          />
        </div>

        {/* 4. Purchase Order Reference */}
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <label htmlFor={`corr-po-${run.id}`} className="font-semibold text-slate-800 whitespace-nowrap">
              PO Reference
            </label>
            <span className="font-mono text-xs text-slate-500">
              Orig: {orig?.poNumber.value ?? 'None on PDF'}
            </span>
          </div>
          <input
            id={`corr-po-${run.id}`}
            type="text"
            aria-label="PO Reference"
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
            placeholder="e.g. PO-4501 (or leave blank to infer)"
            className="mt-1.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
          />
          {vendorOpenPos.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span>Open POs:</span>
              {vendorOpenPos.map((p) => (
                <button
                  key={p.poNumber}
                  type="button"
                  onClick={() => setPoNumber(p.poNumber)}
                  className="font-mono font-medium text-blue-700 hover:underline"
                >
                  {p.poNumber} ({fmtMoney(Math.max(0, p.amount - p.billedToDate))} rem)
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 5. Currency & 6. Subtotal, Tax & Total */}
        <div className="rounded-md border border-slate-200 bg-white p-3 sm:col-span-2">
          <div className="grid gap-3 sm:grid-cols-[200px_1fr] items-start">
            <div>
              <div className="flex items-center justify-between gap-1 text-xs">
                <label htmlFor={`corr-cur-${run.id}`} className="font-semibold text-slate-800">
                  Currency <span className="text-rose-600">*</span>
                </label>
                <span className="font-mono text-xs text-slate-500 truncate max-w-[100px]" title={origCurrencyLabel}>
                  Orig: {origCurrencyLabel}
                </span>
              </div>
              <select
                id={`corr-cur-${run.id}`}
                aria-label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
              >
                <option value="USD">USD — US Dollar</option>
                <option value="CAD">CAD — Canadian Dollar</option>
                <option value="EUR">EUR — Euro</option>
                <option value="GBP">GBP — British Pound</option>
                <option value="AUD">AUD — Australian Dollar</option>
                <option value="JPY">JPY — Japanese Yen</option>
              </select>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                <span className="font-semibold text-slate-800">
                  Amounts: Subtotal / Tax / Invoice Total <span className="text-rose-600">*</span>
                </span>
                <span className="font-mono text-xs text-slate-500">
                  Orig Total: {orig?.total.value != null ? fmtMoney(orig.total.value, orig.currency) : 'Missing'}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                <input
                  type="number"
                  step="0.01"
                  aria-label="Subtotal"
                  value={subtotalStr}
                  onChange={(e) => setSubtotalStr(e.target.value)}
                  placeholder="Subtotal"
                  className="w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-700"
                />
                <input
                  type="number"
                  step="0.01"
                  aria-label="Tax"
                  value={taxStr}
                  onChange={(e) => setTaxStr(e.target.value)}
                  placeholder="Tax"
                  className="w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-700"
                />
                <input
                  type="number"
                  step="0.01"
                  aria-label="Invoice Total"
                  value={totalStr}
                  onChange={(e) => setTotalStr(e.target.value)}
                  placeholder="Total *"
                  className="w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-slate-900 focus:border-blue-700"
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={taxInclusive}
                    onChange={(e) => setTaxInclusive(e.target.checked)}
                    className="rounded-xs border-slate-300 text-blue-700"
                  />
                  <span>Tax-inclusive total</span>
                </label>
                {lineItems.length > 0 && (
                  <button
                    type="button"
                    onClick={syncTotalsFromLines}
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:text-blue-900"
                  >
                    <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sum from lines</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Line Item Schedule Editor */}
      <div className="rounded-md border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800">
            Line Items ({lineItems.length})
            {orig?.lineItems && (
              <span className="ml-2 font-mono text-xs font-normal text-slate-400">
                (Original extracted: {orig.lineItems.length} row{orig.lineItems.length === 1 ? '' : 's'})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={addLineItem}
            className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Plus className="h-3 w-3" /> Add Line Item
          </button>
        </div>

        {lineItems.length > 0 ? (
          <div className="mt-2.5 space-y-2">
            {lineItems.map((li, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-[1fr_80px_110px_110px_32px] gap-2 items-center">
                <input
                  type="text"
                  aria-label={`Line ${idx + 1} description`}
                  value={li.description}
                  onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                  placeholder="Item description"
                  className="rounded-xs border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <input
                  type="number"
                  step="any"
                  aria-label={`Line ${idx + 1} quantity`}
                  value={li.qty}
                  onChange={(e) => updateLineItem(idx, { qty: Number(e.target.value) })}
                  placeholder="Qty"
                  className="rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-right text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <input
                  type="number"
                  step="0.01"
                  aria-label={`Line ${idx + 1} unit price`}
                  value={li.unitPrice}
                  onChange={(e) => updateLineItem(idx, { unitPrice: Number(e.target.value) })}
                  placeholder="Unit price"
                  className="rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-right text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <input
                  type="number"
                  step="0.01"
                  aria-label={`Line ${idx + 1} amount`}
                  value={li.amount}
                  onChange={(e) => updateLineItem(idx, { amount: Number(e.target.value) })}
                  placeholder="Amount"
                  className="rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs font-medium tabular-nums text-right text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => removeLineItem(idx)}
                  aria-label={`Remove line ${idx + 1}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 text-xs text-slate-500">
            No line items entered. Click &ldquo;Add Line Item&rdquo; to key item rows from the invoice PDF.
          </div>
        )}
      </div>

      {/* Mandatory Reviewer Audit Reason & 1-Click Quick-Fill Suggestions */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-slate-500">Quick-fill audit note:</span>
          {reasonSuggestions.map((sugg, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setReason(sugg);
                if (error) setError(null);
              }}
              className="rounded-xs border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-900 text-left"
            >
              + &ldquo;{sugg.length > 68 ? `${sugg.slice(0, 68)}…` : sugg}&rdquo;
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            aria-label="Correction audit reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Mandatory audit reason (e.g., Keyed fields from scanned PDF / Corrected PO typo after buyer check)…"
            className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Apply &amp; Revalidate Controls
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      {feedback && (
        <div role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
    </form>
  );
}
