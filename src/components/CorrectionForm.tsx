import { AlertCircle, Calculator, CheckCircle2, Info, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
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

  // Only the exact prepared sample ('scanned') may offer the prewritten demo values helper
  const isPreparedCoastalSample =
    run.source === 'sample' && run.sampleId === 'scanned' && isScannedNoText;

  const isCumulativeOverbill = Boolean(
    run.output?.reasons.some((r) => r.code === 'CUMULATIVE_OVERBILL' || r.code === 'OVER_PO'),
  );

  const isPreparedSplitOverbillSample =
    run.source === 'sample' && run.sampleId === 'split-overbill' && isCumulativeOverbill;

  const [vendorId, setVendorId] = useState<string>(curr?.vendorId ?? '');
  const [customVendorName, setCustomVendorName] = useState<string>(
    !curr?.vendorId && curr?.vendorName.value ? curr.vendorName.value : '',
  );
  const [invoiceNumber, setInvoiceNumber] = useState<string>(curr?.invoiceNumber.value ?? '');
  const [invoiceDate, setInvoiceDate] = useState<string>(curr?.invoiceDate.value ?? '');
  const [poNumber, setPoNumber] = useState<string>(curr?.poNumber.value ?? '');

  // Requirement 4: When currency cannot be extracted (missing, UNKNOWN, or MIXED), require explicit selection rather than defaulting to USD
  const initialCurrency =
    curr?.currency && curr.currency !== 'UNKNOWN' && curr.currency !== 'MIXED' ? curr.currency : '';
  const [currency, setCurrency] = useState<string>(initialCurrency);

  const [subtotalStr, setSubtotalStr] = useState<string>(
    curr?.subtotal.value != null ? String(curr.subtotal.value) : '',
  );
  const [taxStr, setTaxStr] = useState<string>(curr?.tax.value != null ? String(curr.tax.value) : '');
  const [totalStr, setTotalStr] = useState<string>(curr?.total.value != null ? String(curr.total.value) : '');
  const [taxInclusive, setTaxInclusive] = useState<boolean>(curr?.taxInclusive ?? false);
  const [lineItems, setLineItems] = useState<LineItem[]>(
    curr?.lineItems?.length ? structuredClone(curr.lineItems) : [],
  );
  const [sourceConfirmed, setSourceConfirmed] = useState<boolean>(false);
  const [unreadablePagesVerified, setUnreadablePagesVerified] = useState<boolean>(
    Boolean(curr?.unreadablePagesVerified),
  );
  const [supplierIdentityConfirmed, setSupplierIdentityConfirmed] = useState<boolean>(false);
  const [reason, setReason] = useState<string>('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const vendorOpenPos = pos.filter((p) => (!vendorId || p.vendorId === vendorId) && p.status === 'open');
  const invalidAmountWarnings = curr?.invalidAmounts ?? [];
  const malformedAmountWarnings = curr?.malformedAmounts ?? [];
  const unreadablePagesList = curr?.unreadablePages ?? [];
  const hasUnreadablePages = unreadablePagesList.length > 0;
  const hasCandidateVendorMismatch = Boolean(
    curr?.vendorMatchType === 'candidate' ||
      run.output?.reasons.some((r) => r.code === 'UNVERIFIED_VENDOR_IDENTITY'),
  );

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

  // Requirement 4: Restricted strictly to the prepared Coastal Catering sample ('scanned'), using run.startedAt (never Date.now())
  const handleFillPreparedDemoValues = () => {
    if (!isPreparedCoastalSample) return;
    const sampleBaseTs = run.startedAt || 1773792000000;
    const sampleInvoiceDateIso = new Date(sampleBaseTs - 6 * 86400000).toISOString().slice(0, 10);
    setVendorId('V-1005');
    setCustomVendorName('');
    setInvoiceNumber('CC-2291');
    setInvoiceDate(sampleInvoiceDateIso);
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
    // Do NOT prefill reviewer reason or auto-check source confirmation; reviewer must inspect and enter their own note
    setFieldErrors({});
    setError(null);
  };

  // Requirement 5: Demo-only simulation of receiving a revised invoice (never claims a verified credit memo or auto-fills audit reason)
  const handleSimulateRevisedInvoiceDemoOnly = () => {
    if (!isPreparedSplitOverbillSample || remainingPoCapacity == null || remainingPoCapacity <= 0) return;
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
          description: `${lineItems[0].description} (simulated revised invoice amount)`,
          qty: 1,
          unitPrice: remainingPoCapacity,
          amount: remainingPoCapacity,
        },
      ]);
    }
    setFieldErrors({});
    setError(null);
  };

  const parseOptionalMoney = (raw: string): { ok: boolean; value: number | null } => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return { ok: false, value: null };
    return { ok: true, value: n };
  };

  // Compute Before -> After diff summary for transparency before revalidation (Requirement 5 & 14)
  const proposedDiffs = useMemo(() => {
    const diffs: { label: string; before: string; after: string }[] = [];
    const selectedVendor = VENDORS.find((v) => v.id === vendorId);
    const nextVendorLabel = selectedVendor
      ? `${selectedVendor.name} (${selectedVendor.id})`
      : customVendorName.trim() || 'None';
    const currVendorLabel = curr?.vendorName.value
      ? `${curr.vendorName.value}${curr.vendorId ? ` (${curr.vendorId})` : ''}`
      : 'None';
    if (nextVendorLabel !== currVendorLabel) {
      diffs.push({ label: 'Supplier', before: currVendorLabel, after: nextVendorLabel });
    }

    const currInv = curr?.invoiceNumber.value ?? 'None';
    const nextInv = invoiceNumber.trim() || 'None';
    if (nextInv !== currInv) {
      diffs.push({ label: 'Invoice #', before: currInv, after: nextInv });
    }

    const currDt = curr?.invoiceDate.value ?? 'None';
    const nextDt = invoiceDate.trim() || 'None';
    if (nextDt !== currDt) {
      diffs.push({ label: 'Issue Date', before: currDt, after: nextDt });
    }

    const currPo = curr?.poNumber.value ?? 'None';
    const nextPo = poNumber.trim() || 'None';
    if (nextPo !== currPo) {
      diffs.push({ label: 'PO Reference', before: currPo, after: nextPo });
    }

    const currCur = curr?.currency ?? 'UNKNOWN';
    const nextCur = currency.trim() || 'Unselected';
    if (nextCur !== currCur) {
      diffs.push({ label: 'Currency', before: currCur, after: nextCur });
    }

    const subParsed = parseOptionalMoney(subtotalStr);
    const currSub = curr?.subtotal.value != null ? fmtMoney(curr.subtotal.value, curr.currency) : 'None';
    const nextSub = subParsed.ok && subParsed.value != null ? fmtMoney(subParsed.value, currency || 'USD') : 'None';
    if (nextSub !== currSub) {
      diffs.push({ label: 'Subtotal', before: currSub, after: nextSub });
    }

    const taxParsed = parseOptionalMoney(taxStr);
    const currTax = curr?.tax.value != null ? fmtMoney(curr.tax.value, curr.currency) : 'None';
    const nextTax = taxParsed.ok && taxParsed.value != null ? fmtMoney(taxParsed.value, currency || 'USD') : 'None';
    if (nextTax !== currTax) {
      diffs.push({ label: 'Tax', before: currTax, after: nextTax });
    }

    const totParsed = parseOptionalMoney(totalStr);
    const currTot = curr?.total.value != null ? fmtMoney(curr.total.value, curr.currency) : 'None';
    const nextTot = totParsed.ok && totParsed.value != null ? fmtMoney(totParsed.value, currency || 'USD') : 'None';
    if (nextTot !== currTot) {
      diffs.push({ label: 'Invoice Total', before: currTot, after: nextTot });
    }

    const currLineCount = curr?.lineItems.length ?? 0;
    const currLineSum = (curr?.lineItems ?? []).reduce((a, b) => a + (Number(b.amount) || 0), 0);
    const nextLineSum = lineItems.reduce((a, b) => a + (Number(b.amount) || 0), 0);
    if (lineItems.length !== currLineCount || Math.abs(currLineSum - nextLineSum) > 0.005) {
      diffs.push({
        label: 'Line Items',
        before: `${currLineCount} row(s) (${fmtMoney(currLineSum, curr?.currency)})`,
        after: `${lineItems.length} row(s) (${fmtMoney(nextLineSum, currency || 'USD')})`,
      });
    }

    if (hasUnreadablePages && unreadablePagesVerified !== Boolean(curr?.unreadablePagesVerified)) {
      diffs.push({
        label: 'Multi-Page Review',
        before: 'Unverified page(s)',
        after: 'All PDF pages verified',
      });
    }

    return diffs;
  }, [
    curr,
    vendorId,
    customVendorName,
    invoiceNumber,
    invoiceDate,
    poNumber,
    currency,
    subtotalStr,
    taxStr,
    totalStr,
    lineItems,
    hasUnreadablePages,
    unreadablePagesVerified,
  ]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    const nextFieldErrors: Record<string, string> = {};
    const subParsed = parseOptionalMoney(subtotalStr);
    const taxParsed = parseOptionalMoney(taxStr);
    const totParsed = parseOptionalMoney(totalStr);

    if (!vendorId && !customVendorName.trim()) {
      nextFieldErrors.vendor = 'Select an approved supplier or enter the supplier name from the document.';
    }
    if (hasCandidateVendorMismatch && vendorId && !supplierIdentityConfirmed) {
      nextFieldErrors.supplierIdentityConfirmed =
        'Confirm that you verified the source PDF issuer against the selected master supplier legal entity.';
    }
    if (!invoiceNumber.trim()) {
      nextFieldErrors.invoiceNumber = 'Enter the invoice number shown on the document.';
    }
    if (!invoiceDate.trim()) {
      nextFieldErrors.invoiceDate = 'Enter the invoice issue date (YYYY-MM-DD).';
    }
    if (!currency.trim()) {
      nextFieldErrors.currency = 'Select the invoice currency explicitly (currency is never assumed automatically).';
    }
    if (!subParsed.ok) {
      nextFieldErrors.subtotal = 'Subtotal must be a valid number.';
    }
    if (!taxParsed.ok) {
      nextFieldErrors.tax = 'Tax must be a valid number.';
    }
    if (!totParsed.ok || totParsed.value == null || totParsed.value <= 0) {
      nextFieldErrors.total = 'Enter a positive numeric invoice total.';
    }
    if (isScannedNoText && !sourceConfirmed) {
      nextFieldErrors.sourceConfirmed =
        'Confirm that you inspected the source PDF and verified these fields before submitting.';
    }
    if (hasUnreadablePages && !unreadablePagesVerified) {
      nextFieldErrors.unreadablePagesVerified =
        `Confirm that you inspected all PDF pages (including Page ${unreadablePagesList.join(', ')}) and verified that all charges and totals are included.`;
    }
    if (!reason.trim()) {
      nextFieldErrors.reason = 'Enter a reviewer reason explaining what was verified or changed.';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError('Please resolve the highlighted field errors below before revalidating.');
      return;
    }

    setFieldErrors({});
    const selectedVendor = VENDORS.find((v) => v.id === vendorId);
    const corrections: InvoiceCorrections = {
      vendorId: vendorId || null,
      vendorName: selectedVendor ? selectedVendor.name : customVendorName.trim() || null,
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate.trim() || null,
      poNumber: poNumber.trim() || null,
      currency: currency.trim().toUpperCase() || 'UNKNOWN',
      subtotal: subParsed.value,
      tax: taxParsed.value,
      total: totParsed.value,
      taxInclusive,
      ...(hasUnreadablePages ? { unreadablePagesVerified } : {}),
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
      reason: reason.trim(),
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
      ? 'Not enough readable text'
      : 'Missing';

  const origDateLabel = orig?.invalidDateRaw
    ? `Invalid ("${orig.invalidDateRaw}")`
    : orig?.invoiceDate.value
      ? `${orig.invoiceDate.value}${orig.dateAmbiguous ? ' (Ambiguous MM/DD vs DD/MM)' : ''}`
      : 'Missing';

  const origCurrencyLabel = orig?.currency
    ? `${orig.currency}${orig.currencyEvidence ? ` · ${orig.currencyEvidence}` : ''}`
    : 'UNKNOWN';

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div>
          <div className="text-xs font-semibold text-slate-900">
            {isScannedNoText
              ? 'Manual Field Entry (Not Enough Readable Text Found)'
              : 'Field Correction & Revalidation'}
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            {isScannedNoText
              ? 'Not enough readable text was found in this PDF (no OCR engine is bundled). Inspect the document preview, enter the fields below, and revalidate Stages 04–09.'
              : 'Original extracted values and the initial decision remain preserved in the run record. Submitting re-runs supplier, duplicate, arithmetic, currency, and PO balance checks.'}
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500">
          Next Revision: #{(run.revision ?? 1) + 1}
        </span>
      </div>

      {/* Top Error Summary (Requirement 15) */}
      {(error || Object.keys(fieldErrors).length > 0) && (
        <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{error ?? 'Please correct the following fields before submitting:'}</span>
          </div>
          {Object.keys(fieldErrors).length > 0 && (
            <ul className="mt-1.5 list-disc pl-5 space-y-0.5 text-rose-900">
              {Object.entries(fieldErrors).map(([k, msg]) => (
                <li key={k}>{msg}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Requirement 4: Prepared sample demo helper ONLY for the prepared 'scanned' sample */}
      {isPreparedCoastalSample && (
        <div className="rounded-md border border-amber-300 bg-amber-50/80 p-3 text-xs text-amber-950 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-amber-950">
              Prepared Demo Sample Shortcut (`coastal_scan_0007.pdf`)
            </div>
            <button
              type="button"
              onClick={handleFillPreparedDemoValues}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <span>Fill prepared demo values</span>
            </button>
          </div>
          <p className="text-xs leading-relaxed text-amber-900">
            These are prewritten values for this demo sample. They were not extracted from the image. Inspect the PDF preview, confirm the source checkbox below, and enter your own reviewer reason before submitting.
          </p>
        </div>
      )}

      {/* Requirement 5: Legitimate Overbilling Resolution Paths & Demo-Only Simulation */}
      {isCumulativeOverbill && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800 space-y-2">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold text-slate-900">
                Legitimate Resolution Paths for PO Overbilling
              </div>
              <p className="text-slate-600 leading-relaxed">
                Do not alter invoice amounts merely to fit the PO. To resolve an overbilled invoice legitimately: (1) <strong>obtain and inspect a revised invoice or credit memo from the supplier</strong>, or (2) <strong>obtain an authorized PO amendment outside this demo</strong>.
              </p>
            </div>
          </div>

          {isPreparedSplitOverbillSample && remainingPoCapacity != null && remainingPoCapacity > 0 && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
              <p className="text-[11px] text-slate-600 max-w-xl">
                <strong className="font-semibold text-slate-800">Demo walkthrough option:</strong> The application has not independently verified a credit memo or contacted the supplier. You may simulate entering a revised invoice capped at {fmtMoney(remainingPoCapacity)} for demonstration purposes.
              </p>
              <button
                type="button"
                onClick={handleSimulateRevisedInvoiceDemoOnly}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <span>Simulate receiving a revised invoice — demo only</span>
              </button>
            </div>
          )}
        </div>
      )}

      {hasUnreadablePages && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-semibold">
              Multi-Page Readability Warning: Page {unreadablePagesList.join(', ')} of {curr?.pageCount ?? 'multi'}-page PDF is image-only or unreadable
            </div>
            <p className="leading-relaxed text-amber-900">
              Machine-readable text was only extracted from the readable page(s). Inspect all pages in the PDF preview (including Page {unreadablePagesList.join(', ')}), add any continuation line items or revised totals below, and check the multi-page verification confirmation before submitting.
            </p>
          </div>
        </div>
      )}

      {hasCandidateVendorMismatch && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-semibold">
              Supplier Identity Requires Verification
            </div>
            <p className="leading-relaxed text-amber-900">
              Source issuer on PDF: <strong className="font-mono">{curr?.extractedIssuerName ?? curr?.vendorName.value}</strong>.{' '}
              {curr?.vendorCandidateName && (
                <>
                  Proposed master supplier candidate: <strong className="font-mono">{curr.vendorCandidateName} ({curr.vendorCandidateId})</strong>.{' '}
                </>
              )}
              Substring or extended legal-name matches are never auto-approved. Verify whether this issuer is an authorized alias for the master supplier or a distinct legal entity (e.g., reseller/subsidiary) that must be onboarded separately.
            </p>
          </div>
        </div>
      )}

      {malformedAmountWarnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <span className="font-semibold">Malformed Monetary Formatting Flagged: </span>
            <span>{malformedAmountWarnings.join('; ')}. Inspect the source PDF and enter the verified numeric amount(s) below.</span>
          </div>
        </div>
      )}

      {invalidAmountWarnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
          <div>
            <span className="font-semibold">Uncorrected Financial Row / Precision Findings: </span>
            <span>{invalidAmountWarnings.join('; ')}. Provide valid 2-decimal positive values for the affected fields/rows to clear this hold.</span>
          </div>
        </div>
      )}

      {/* SECTION 1: Supplier & Invoice */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-3.5 space-y-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
          1. Supplier &amp; Invoice Details
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {/* Issuing Supplier */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <label htmlFor={`corr-vendor-${run.id}`} className="font-semibold text-slate-800">
                Issuing Supplier <span className="text-rose-600">*</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500 truncate max-w-[140px]" title={origVendorLabel}>
                Orig: {origVendorLabel}
              </span>
            </div>
            <select
              id={`corr-vendor-${run.id}`}
              value={vendorId}
              onChange={(e) => {
                setVendorId(e.target.value);
                if (fieldErrors.vendor) setFieldErrors((p) => ({ ...p, vendor: '' }));
              }}
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-700"
            >
              <option value="">— Select or enter supplier —</option>
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.id} · {v.status})
                </option>
              ))}
            </select>
            {!vendorId && (
              <div className="mt-1.5">
                <label htmlFor={`corr-custom-vendor-${run.id}`} className="block text-[11px] font-medium text-slate-600">
                  Unlisted supplier name
                </label>
                <input
                  id={`corr-custom-vendor-${run.id}`}
                  type="text"
                  value={customVendorName}
                  onChange={(e) => {
                    setCustomVendorName(e.target.value);
                    if (fieldErrors.vendor) setFieldErrors((p) => ({ ...p, vendor: '' }));
                  }}
                  placeholder="Enter supplier name from PDF"
                  className="mt-0.5 w-full rounded-xs border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 focus:border-blue-700 focus:bg-white"
                />
              </div>
            )}
            {fieldErrors.vendor && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.vendor}</p>}
          </div>

          {/* Invoice Number */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <label htmlFor={`corr-invno-${run.id}`} className="font-semibold text-slate-800">
                Invoice Number <span className="text-rose-600">*</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500">
                Orig: {orig?.invoiceNumber.value ?? 'Missing'}
              </span>
            </div>
            <input
              id={`corr-invno-${run.id}`}
              type="text"
              value={invoiceNumber}
              onChange={(e) => {
                setInvoiceNumber(e.target.value);
                if (fieldErrors.invoiceNumber) setFieldErrors((p) => ({ ...p, invoiceNumber: '' }));
              }}
              placeholder="e.g. INV-2026-0142"
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
            />
            {fieldErrors.invoiceNumber && (
              <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.invoiceNumber}</p>
            )}
          </div>

          {/* Issue Date */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <label htmlFor={`corr-date-${run.id}`} className="font-semibold text-slate-800">
                Issue Date (YYYY-MM-DD) <span className="text-rose-600">*</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500 truncate max-w-[130px]" title={origDateLabel}>
                Orig: {origDateLabel}
              </span>
            </div>
            <input
              id={`corr-date-${run.id}`}
              type="text"
              value={invoiceDate}
              onChange={(e) => {
                setInvoiceDate(e.target.value);
                if (fieldErrors.invoiceDate) setFieldErrors((p) => ({ ...p, invoiceDate: '' }));
              }}
              placeholder="YYYY-MM-DD"
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
            />
            {fieldErrors.invoiceDate && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.invoiceDate}</p>}
          </div>
        </div>
      </fieldset>

      {/* SECTION 2: Purchase Order */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-3.5 space-y-2">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
          2. Purchase Order Reference
        </legend>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <label htmlFor={`corr-po-${run.id}`} className="font-semibold text-slate-800">
              PO Number (leave blank if omitted on invoice)
            </label>
            <span className="font-mono text-[11px] text-slate-500">
              Orig: {orig?.poNumber.value ?? 'None on PDF'}
            </span>
          </div>
          <input
            id={`corr-po-${run.id}`}
            type="text"
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
            placeholder="e.g. PO-4501"
            className="mt-1 w-full sm:max-w-xs rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
          />
          {vendorOpenPos.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span>Open POs for selected supplier:</span>
              {vendorOpenPos.map((p) => (
                <button
                  key={p.poNumber}
                  type="button"
                  onClick={() => setPoNumber(p.poNumber)}
                  className="rounded-xs border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-medium text-blue-700 hover:bg-blue-50"
                >
                  {p.poNumber} ({fmtMoney(Math.max(0, p.amount - p.billedToDate))} remaining)
                </button>
              ))}
            </div>
          )}
        </div>
      </fieldset>

      {/* SECTION 3: Amounts & Currency */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-3.5 space-y-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
          3. Currency &amp; Summary Amounts
        </legend>
        <div className="grid gap-3 sm:grid-cols-4">
          <div>
            <div className="flex items-center justify-between gap-1 text-xs">
              <label htmlFor={`corr-cur-${run.id}`} className="font-semibold text-slate-800">
                Currency <span className="text-rose-600">*</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500 truncate max-w-[90px]" title={origCurrencyLabel}>
                Orig: {orig?.currency ?? 'UNKNOWN'}
              </span>
            </div>
            <select
              id={`corr-cur-${run.id}`}
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                if (fieldErrors.currency) setFieldErrors((p) => ({ ...p, currency: '' }));
              }}
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-700"
            >
              <option value="">— Select currency * —</option>
              <option value="USD">USD — US Dollar</option>
              <option value="CAD">CAD — Canadian Dollar</option>
              <option value="EUR">EUR — Euro</option>
              <option value="GBP">GBP — British Pound</option>
              <option value="AUD">AUD — Australian Dollar</option>
              <option value="JPY">JPY — Japanese Yen</option>
            </select>
            {fieldErrors.currency && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.currency}</p>}
          </div>

          <div>
            <label htmlFor={`corr-sub-${run.id}`} className="block text-xs font-semibold text-slate-800">
              Subtotal
            </label>
            <input
              id={`corr-sub-${run.id}`}
              type="number"
              step="0.01"
              value={subtotalStr}
              onChange={(e) => setSubtotalStr(e.target.value)}
              placeholder="0.00"
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-700"
            />
            {fieldErrors.subtotal && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.subtotal}</p>}
          </div>

          <div>
            <label htmlFor={`corr-tax-${run.id}`} className="block text-xs font-semibold text-slate-800">
              Tax Amount
            </label>
            <input
              id={`corr-tax-${run.id}`}
              type="number"
              step="0.01"
              value={taxStr}
              onChange={(e) => setTaxStr(e.target.value)}
              placeholder="0.00"
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-700"
            />
            {fieldErrors.tax && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.tax}</p>}
          </div>

          <div>
            <div className="flex items-center justify-between gap-1 text-xs">
              <label htmlFor={`corr-tot-${run.id}`} className="font-semibold text-slate-800">
                Invoice Total <span className="text-rose-600">*</span>
              </label>
              <span className="font-mono text-[11px] text-slate-500">
                Orig: {orig?.total.value != null ? fmtMoney(orig.total.value, orig.currency) : 'Missing'}
              </span>
            </div>
            <input
              id={`corr-tot-${run.id}`}
              type="number"
              step="0.01"
              value={totalStr}
              onChange={(e) => {
                setTotalStr(e.target.value);
                if (fieldErrors.total) setFieldErrors((p) => ({ ...p, total: '' }));
              }}
              placeholder="0.00"
              className="mt-1 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-slate-900 focus:border-blue-700"
            />
            {fieldErrors.total && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.total}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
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
              <span>Calculate Subtotal &amp; Total from Line Items</span>
            </button>
          )}
        </div>
      </fieldset>

      {/* SECTION 4: Line Items */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-3.5 space-y-2.5">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
          4. Line Items ({lineItems.length})
        </legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-600">
            At least one line item (`Qty × Unit Price = Amount`) is required to verify invoice arithmetic.
          </p>
          <button
            type="button"
            onClick={addLineItem}
            className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Add Line Item</span>
          </button>
        </div>

        {lineItems.length > 0 ? (
          <div className="space-y-2.5">
            {lineItems.map((li, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-[1fr_90px_115px_115px_36px] gap-2 items-end rounded-xs border border-slate-100 bg-slate-50/50 p-2"
              >
                <div>
                  <label htmlFor={`li-desc-${run.id}-${idx}`} className="block text-[11px] font-medium text-slate-600">
                    Item Description
                  </label>
                  <input
                    id={`li-desc-${run.id}-${idx}`}
                    type="text"
                    value={li.description}
                    onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                    placeholder="Description"
                    className="mt-0.5 w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor={`li-qty-${run.id}-${idx}`} className="block text-[11px] font-medium text-slate-600">
                    Qty
                  </label>
                  <input
                    id={`li-qty-${run.id}-${idx}`}
                    type="number"
                    step="any"
                    value={li.qty}
                    onChange={(e) => updateLineItem(idx, { qty: Number(e.target.value) })}
                    className="mt-0.5 w-full rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-right text-slate-900 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor={`li-up-${run.id}-${idx}`} className="block text-[11px] font-medium text-slate-600">
                    Unit Price
                  </label>
                  <input
                    id={`li-up-${run.id}-${idx}`}
                    type="number"
                    step="0.01"
                    value={li.unitPrice}
                    onChange={(e) => updateLineItem(idx, { unitPrice: Number(e.target.value) })}
                    className="mt-0.5 w-full rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-right text-slate-900 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor={`li-amt-${run.id}-${idx}`} className="block text-[11px] font-medium text-slate-600">
                    Line Amount
                  </label>
                  <input
                    id={`li-amt-${run.id}-${idx}`}
                    type="number"
                    step="0.01"
                    value={li.amount}
                    onChange={(e) => updateLineItem(idx, { amount: Number(e.target.value) })}
                    className="mt-0.5 w-full rounded-xs border border-slate-300 bg-white px-2 py-1 font-mono text-xs font-medium tabular-nums text-right text-slate-900 focus:border-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeLineItem(idx)}
                  aria-label={`Remove line ${idx + 1}`}
                  title="Remove line item"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xs border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
            No line items entered yet. Click &ldquo;Add Line Item&rdquo; to enter the item schedule from the PDF.
          </div>
        )}
      </fieldset>

      {/* SECTION 5: Before/After Proposed Changes & Reviewer Reason */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-3.5 space-y-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
          5. Proposed Changes &amp; Reviewer Reason
        </legend>

        {proposedDiffs.length > 0 && (
          <div className="rounded-xs border border-blue-200 bg-blue-50/50 p-2.5 text-xs">
            <div className="font-semibold text-slate-900">
              Proposed Changes Before Revalidation ({proposedDiffs.length} field{proposedDiffs.length === 1 ? '' : 's'})
            </div>
            <div className="mt-1.5 grid gap-1 sm:grid-cols-2">
              {proposedDiffs.map((d) => (
                <div key={d.label} className="flex items-baseline justify-between gap-2 rounded-xs bg-white px-2 py-1 border border-slate-200/80">
                  <span className="font-medium text-slate-700">{d.label}:</span>
                  <span className="font-mono text-[11px] text-slate-600 truncate">
                    <span className="line-through text-slate-400">{d.before}</span> →{' '}
                    <strong className="font-semibold text-slate-900">{d.after}</strong>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {hasCandidateVendorMismatch && vendorId && (
          <div>
            <label className="inline-flex items-start gap-2 cursor-pointer text-xs text-slate-800">
              <input
                type="checkbox"
                checked={supplierIdentityConfirmed}
                onChange={(e) => {
                  setSupplierIdentityConfirmed(e.target.checked);
                  if (fieldErrors.supplierIdentityConfirmed) {
                    setFieldErrors((p) => ({ ...p, supplierIdentityConfirmed: '' }));
                  }
                }}
                className="mt-0.5 rounded-xs border-slate-300 text-blue-700"
              />
              <span>
                I verified the source PDF header (<code className="font-mono">{curr?.extractedIssuerName ?? curr?.vendorName.value}</code>) and confirm that the selected approved master supplier is the authorized legal entity for this invoice. <span className="text-rose-600">*</span>
              </span>
            </label>
            {fieldErrors.supplierIdentityConfirmed && (
              <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.supplierIdentityConfirmed}</p>
            )}
          </div>
        )}

        {hasUnreadablePages && (
          <div>
            <label className="inline-flex items-start gap-2 cursor-pointer text-xs text-slate-800">
              <input
                type="checkbox"
                checked={unreadablePagesVerified}
                onChange={(e) => {
                  setUnreadablePagesVerified(e.target.checked);
                  if (fieldErrors.unreadablePagesVerified) {
                    setFieldErrors((p) => ({ ...p, unreadablePagesVerified: '' }));
                  }
                }}
                className="mt-0.5 rounded-xs border-slate-300 text-blue-700"
              />
              <span>
                All PDF pages verified: I inspected all {curr?.pageCount ?? ''} pages of this PDF (including image-only/unreadable Page {unreadablePagesList.join(', ')}) and confirmed that all continuation charges, line items, and totals are accurately entered. <span className="text-rose-600">*</span>
              </span>
            </label>
            {fieldErrors.unreadablePagesVerified && (
              <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.unreadablePagesVerified}</p>
            )}
          </div>
        )}

        {isScannedNoText && (
          <div>
            <label className="inline-flex items-start gap-2 cursor-pointer text-xs text-slate-800">
              <input
                type="checkbox"
                checked={sourceConfirmed}
                onChange={(e) => {
                  setSourceConfirmed(e.target.checked);
                  if (fieldErrors.sourceConfirmed) setFieldErrors((p) => ({ ...p, sourceConfirmed: '' }));
                }}
                className="mt-0.5 rounded-xs border-slate-300 text-blue-700"
              />
              <span>
                I inspected the source PDF preview and confirmed that these manually entered values match the document. <span className="text-rose-600">*</span>
              </span>
            </label>
            {fieldErrors.sourceConfirmed && (
              <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.sourceConfirmed}</p>
            )}
          </div>
        )}

        <div>
          <label htmlFor={`corr-reason-${run.id}`} className="block text-xs font-semibold text-slate-800">
            Reviewer Reason (recorded in demo audit log) <span className="text-rose-600">*</span>
          </label>
          <div className="mt-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              id={`corr-reason-${run.id}`}
              type="text"
              aria-label="Correction audit reason"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (fieldErrors.reason) setFieldErrors((p) => ({ ...p, reason: '' }));
                if (error) setError(null);
              }}
              placeholder="Explain what was verified or corrected (e.g., Entered fields from scanned PDF after visual review)…"
              className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Apply &amp; Revalidate Controls</span>
            </button>
          </div>
          {fieldErrors.reason && <p className="mt-1 text-[11px] text-rose-700">{fieldErrors.reason}</p>}
        </div>
      </fieldset>

      {feedback && (
        <div role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}
    </form>
  );
}
