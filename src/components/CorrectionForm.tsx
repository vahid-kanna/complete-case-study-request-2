import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  FileText,
  Edit3,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import type { ConflictFieldId, InvoiceCorrections, LineItem, Run } from '../lib/types';
import { parseDate } from '../lib/extract';
import { fmtMoney, isValidMoneyValue, isValidQuantity, SEED_POS, VENDORS } from '../lib/referenceData';
import { SCANNED_SAMPLE_FIXTURE } from '../lib/samples';
import { store, useStore } from '../lib/store';
import { PdfPreviewPanel } from './PdfPreviewPanel';
import { cn } from './ui';

interface EditableLine {
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
}

interface FieldErrors {
  vendorName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  currency?: string;
  subtotal?: string;
  tax?: string;
  total?: string;
  lineItems?: string;
  sourceConfirmed?: string;
  unreadablePagesVerified?: string;
  supplierIdentityConfirmed?: string;
  conflictsAttested?: string;
  note?: string;
}

function parseStrictMoneyInput(raw: string): { valid: boolean; value: number | null; empty: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: null, empty: true };
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return { valid: false, value: null, empty: false };
  }
  const n = Number(trimmed);
  if (!isValidMoneyValue(n)) {
    return { valid: false, value: null, empty: false };
  }
  return { valid: true, value: n, empty: false };
}

function parseStrictQtyInput(raw: string): { valid: boolean; value: number | null; empty: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, value: null, empty: true };
  if (!/^\d+(?:\.\d{1,4})?$/.test(trimmed)) {
    return { valid: false, value: null, empty: false };
  }
  const n = Number(trimmed);
  if (!isValidQuantity(n)) {
    return { valid: false, value: null, empty: false };
  }
  return { valid: true, value: n, empty: false };
}

export function CorrectionForm({
  run,
  onClose,
  embedPdfPreview = false,
}: {
  run: Run;
  onClose: () => void;
  embedPdfPreview?: boolean;
}) {
  const pos = useStore((s) => s.pos);
  const poList = pos?.length ? pos : SEED_POS;

  const isNoTextScan = !run.extracted;
  const x = run.extracted;
  const orig = run.originalExtracted ?? run.extracted;
  const isScannedSample = run.sampleId === 'scanned';
  const isOverbillSample = run.sampleId === 'split-overbill';

  const isNonPayableDoc = Boolean(orig?.documentType && orig.documentType !== 'PAYABLE_INVOICE');
  const unresolvedConflicts = useMemo(
    () => (x?.fieldConflicts ?? []).filter((c) => !c.resolvedByReviewer),
    [x?.fieldConflicts],
  );
  const hasPossibleDuplicate = Boolean(
    run.output?.reasons.some((r) => r.code === 'POSSIBLE_DUPLICATE'),
  );

  const hasUnreadablePages = Boolean(
    x?.unreadablePages && x.unreadablePages.length > 0 && !x.unreadablePagesVerified,
  );
  const hasUnverifiedSupplier = Boolean(
    run.output?.reasons.some(
      (r) => r.code === 'UNVERIFIED_VENDOR_IDENTITY' || r.code === 'AMBIGUOUS_VENDOR',
    ),
  );

  const [vendorName, setVendorName] = useState<string>(x?.vendorName.value ?? '');
  const [invoiceNumber, setInvoiceNumber] = useState<string>(x?.invoiceNumber.value ?? '');
  const [invoiceDate, setInvoiceDate] = useState<string>(x?.invoiceDate.value ?? '');
  const [poNumber, setPoNumber] = useState<string>(x?.poNumber.value ?? run.output?.matchedPO ?? '');
  const [currency, setCurrency] = useState<string>(
    x?.currency && x.currency !== 'UNKNOWN' && x.currency !== 'MIXED' && x.currency !== 'AMBIGUOUS_DOLLAR'
      ? x.currency
      : 'USD',
  );
  const [taxInclusive, setTaxInclusive] = useState<boolean>(Boolean(x?.taxInclusive));

  const [lines, setLines] = useState<EditableLine[]>(() => {
    if (x && x.lineItems.length > 0) {
      return x.lineItems.map((li) => ({
        description: li.description,
        qty: String(li.qty),
        unitPrice: li.unitPrice.toFixed(2),
        amount: li.amount.toFixed(2),
      }));
    }
    return [{ description: '', qty: '1', unitPrice: '', amount: '' }];
  });

  const [subtotalStr, setSubtotalStr] = useState<string>(
    x?.subtotal.value != null ? x.subtotal.value.toFixed(2) : '',
  );
  const [taxStr, setTaxStr] = useState<string>(
    x?.tax.value != null ? x.tax.value.toFixed(2) : '0.00',
  );
  const [totalStr, setTotalStr] = useState<string>(
    x?.total.value != null ? x.total.value.toFixed(2) : '',
  );
  const [reviewerIdentity, setReviewerIdentity] = useState<string>('AP Reviewer (Local Demo Session)');
  const [note, setNote] = useState<string>('');
  const [sourceConfirmed, setSourceConfirmed] = useState<boolean>(false);
  const [unreadablePagesVerified, setUnreadablePagesVerified] = useState<boolean>(false);
  const [supplierIdentityConfirmed, setSupplierIdentityConfirmed] = useState<boolean>(false);
  const [conflictsAttested, setConflictsAttested] = useState<boolean>(false);
  const [possibleDuplicateConfirmed, setPossibleDuplicateConfirmed] = useState<boolean>(
    Boolean(x?.possibleDuplicateConfirmed),
  );
  const [conflictResolutions, setConflictResolutions] = useState<Partial<Record<ConflictFieldId, string>>>({});
  const [demoAutofillUsed, setDemoAutofillUsed] = useState<boolean>(false);
  const [demoSimulationUsed, setDemoSimulationUsed] = useState<boolean>(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'form' | 'pdf'>('form');
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const computedLineSum = useMemo(() => {
    let sum = 0;
    for (const l of lines) {
      const n = Number(l.amount);
      if (Number.isFinite(n) && n >= 0) sum += n;
    }
    return +sum.toFixed(2);
  }, [lines]);

  const markConflictFieldResolved = (field: ConflictFieldId, value: string) => {
    setConflictResolutions((prev) => ({ ...prev, [field]: value }));
  };

  const handleSelectConflictCandidate = (field: ConflictFieldId, rawValue: string, normalizedValue: string | number) => {
    if (field === 'invoiceNumber') {
      setInvoiceNumber(rawValue);
      markConflictFieldResolved('invoiceNumber', rawValue);
    } else if (field === 'poNumber') {
      const cleanPo = String(normalizedValue || rawValue).toUpperCase();
      setPoNumber(cleanPo);
      markConflictFieldResolved('poNumber', cleanPo);
    } else if (field === 'total') {
      const num = typeof normalizedValue === 'number' ? normalizedValue : Number(rawValue.replace(/[^0-9.]/g, ''));
      const formatted = Number.isFinite(num) ? num.toFixed(2) : rawValue;
      setTotalStr(formatted);
      markConflictFieldResolved('total', formatted);
    } else if (field === 'invoiceDate') {
      const iso = String(normalizedValue || rawValue);
      setInvoiceDate(iso);
      markConflictFieldResolved('invoiceDate', iso);
    } else if (field === 'currency') {
      const cur = String(normalizedValue || rawValue).toUpperCase();
      setCurrency(cur);
      markConflictFieldResolved('currency', cur);
    } else if (field === 'vendorName') {
      setVendorName(rawValue);
      markConflictFieldResolved('vendorName', rawValue);
    }
  };

  const handleLineChange = (idx: number, field: keyof EditableLine, val: string) => {
    setLines((prev) => {
      const next = [...prev];
      const item = { ...next[idx], [field]: val };
      if (field === 'qty' || field === 'unitPrice') {
        const q = Number(item.qty);
        const u = Number(item.unitPrice);
        if (Number.isFinite(q) && q > 0 && Number.isFinite(u) && u >= 0) {
          item.amount = (q * u).toFixed(2);
        }
      }
      next[idx] = item;
      return next;
    });
  };

  const handleAddLine = () => {
    setLines((prev) => [...prev, { description: '', qty: '1', unitPrice: '', amount: '' }]);
  };

  const handleRemoveLine = (idx: number) => {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleRecalculateTotals = () => {
    const sub = computedLineSum;
    setSubtotalStr(sub.toFixed(2));
    const taxVal = Number(taxStr);
    const safeTax = Number.isFinite(taxVal) && taxVal >= 0 ? taxVal : 0;
    const tot = taxInclusive ? sub : +(sub + safeTax).toFixed(2);
    setTotalStr(tot.toFixed(2));
    markConflictFieldResolved('total', tot.toFixed(2));
  };

  /**
   * Populates exact values from the canonical SCANNED_SAMPLE_FIXTURE that generated the rendered CC-2291 scan,
   * while leaving all reviewer verification checkboxes UNCHECKED and audit note blank so the operator must
   * affirmatively verify the document before submitting.
   */
  const handleFillScannedDemoPreset = () => {
    setVendorName(SCANNED_SAMPLE_FIXTURE.vendorName);
    setInvoiceNumber(SCANNED_SAMPLE_FIXTURE.invoiceNumber);
    setInvoiceDate(SCANNED_SAMPLE_FIXTURE.getIsoDate(run.startedAt));
    setPoNumber(SCANNED_SAMPLE_FIXTURE.poNumber);
    setCurrency(SCANNED_SAMPLE_FIXTURE.currency);
    setTaxInclusive(SCANNED_SAMPLE_FIXTURE.taxInclusive);
    setLines(
      SCANNED_SAMPLE_FIXTURE.lineItems.map((li) => ({
        description: li.description,
        qty: String(li.qty),
        unitPrice: li.unitPrice.toFixed(2),
        amount: li.amount.toFixed(2),
      })),
    );
    setSubtotalStr(SCANNED_SAMPLE_FIXTURE.subtotal.toFixed(2));
    setTaxStr(SCANNED_SAMPLE_FIXTURE.tax.toFixed(2));
    setTotalStr(SCANNED_SAMPLE_FIXTURE.total.toFixed(2));
    // Crucial hardening: Never auto-check attestation boxes or fabricate reviewer verification notes
    setSourceConfirmed(false);
    setUnreadablePagesVerified(false);
    setSupplierIdentityConfirmed(false);
    setConflictsAttested(false);
    setDemoAutofillUsed(true);
    setDemoSimulationUsed(false);
    setErrors({});
    setSubmitError(null);
  };

  const handleFillOverbillCreditNotePreset = () => {
    setVendorName('Global Steel Corp.');
    setInvoiceNumber('GS-7802-REV1');
    setInvoiceDate(x?.invoiceDate.value ?? '2026-11-01');
    setPoNumber('PO-4504');
    setCurrency('USD');
    setTaxInclusive(true);
    setLines([
      {
        description: 'Cold-rolled steel coils, grade 304 (16 MT — revised to remaining PO balance)',
        qty: '16',
        unitPrice: '1250.00',
        amount: '20000.00',
      },
    ]);
    setSubtotalStr('20000.00');
    setTaxStr('0.00');
    setTotalStr('20000.00');
    // Crucial hardening: Leave all attestation checkboxes unchecked and require explicit reviewer note
    setSourceConfirmed(false);
    setUnreadablePagesVerified(false);
    setSupplierIdentityConfirmed(false);
    setConflictsAttested(false);
    setDemoSimulationUsed(true);
    setDemoAutofillUsed(false);
    setErrors({});
    setSubmitError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const nextErrors: FieldErrors = {};

    if (!vendorName.trim()) {
      nextErrors.vendorName = 'Enter or select the supplier name shown on the invoice.';
    }
    if (!invoiceNumber.trim()) {
      nextErrors.invoiceNumber = 'Enter the invoice number from the document.';
    }

    const parsedInvDate = invoiceDate.trim() ? parseDate(invoiceDate.trim()) : null;
    if (!invoiceDate.trim() || !parsedInvDate) {
      nextErrors.invoiceDate = 'Enter a valid calendar date in YYYY-MM-DD format (e.g., 2026-11-02).';
    }

    const cleanCurrency = currency.trim().toUpperCase();
    if (!cleanCurrency) {
      nextErrors.currency = 'Select the invoice currency.';
    }

    const parsedLines: LineItem[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.description.trim() && !l.unitPrice.trim() && !l.amount.trim()) continue;
      if (!l.description.trim()) {
        nextErrors.lineItems = `Line ${i + 1}: Enter a line item description.`;
        break;
      }
      const qCheck = parseStrictQtyInput(l.qty);
      if (!qCheck.valid || qCheck.value == null) {
        nextErrors.lineItems = `Line ${i + 1}: Quantity must be a positive number (up to 4 decimals).`;
        break;
      }
      const uCheck = parseStrictMoneyInput(l.unitPrice);
      if (!uCheck.valid || uCheck.value == null) {
        nextErrors.lineItems = `Line ${i + 1}: Unit price must be a non-negative amount with at most 2 decimals.`;
        break;
      }
      const aCheck = parseStrictMoneyInput(l.amount);
      if (!aCheck.valid || aCheck.value == null) {
        nextErrors.lineItems = `Line ${i + 1}: Line amount must be a non-negative amount with at most 2 decimals.`;
        break;
      }
      parsedLines.push({
        description: l.description.trim(),
        qty: qCheck.value,
        unitPrice: uCheck.value,
        amount: aCheck.value,
      });
    }

    if (!nextErrors.lineItems && parsedLines.length === 0) {
      nextErrors.lineItems = 'Enter at least one line item with description, quantity, unit price, and amount.';
    }

    const subCheck = parseStrictMoneyInput(subtotalStr);
    if (!subCheck.valid) {
      nextErrors.subtotal = 'Subtotal must be a valid non-negative amount with at most 2 decimals.';
    }

    const taxCheck = parseStrictMoneyInput(taxStr);
    if (!taxCheck.valid) {
      nextErrors.tax = 'Tax must be a valid non-negative amount with at most 2 decimals.';
    }

    const totCheck = parseStrictMoneyInput(totalStr);
    if (!totCheck.valid || totCheck.value == null || totCheck.value <= 0) {
      nextErrors.total = 'Total due is required and must be a positive amount with at most 2 decimals.';
    }

    if (!sourceConfirmed) {
      nextErrors.sourceConfirmed = 'Confirm that the keyed/edited values match the source document or verified revision.';
    }
    if (hasUnreadablePages && !unreadablePagesVerified) {
      nextErrors.unreadablePagesVerified = `Confirm that you inspected unreadable page(s) ${x?.unreadablePages?.join(', ')} and entered all charges.`;
    }
    if (hasUnverifiedSupplier && !supplierIdentityConfirmed) {
      nextErrors.supplierIdentityConfirmed = 'Confirm that you verified the legal supplier entity on the document header.';
    }
    if (unresolvedConflicts.length > 0 && !conflictsAttested) {
      nextErrors.conflictsAttested =
        'Inspect the conflicting field values extracted from the PDF, select or enter the authoritative value for each conflicted field, and check the conflict resolution attestation.';
    }
    if (!note.trim()) {
      nextErrors.note = 'Provide a brief audit note explaining what was keyed or corrected.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setTimeout(() => errorSummaryRef.current?.focus(), 0);
      return;
    }

    setErrors({});

    const matchedMasterVendor = VENDORS.find(
      (v) =>
        v.name.toLowerCase() === vendorName.trim().toLowerCase() ||
        v.aliases.some((a) => a.toLowerCase() === vendorName.trim().toLowerCase()),
    );

    // If conflicts were attested, build explicit resolution map for all unresolved conflicts using the form's chosen values
    const finalConflictResolutions: Partial<Record<ConflictFieldId, string>> = {
      ...conflictResolutions,
    };
    if (conflictsAttested) {
      for (const c of unresolvedConflicts) {
        if (c.field === 'invoiceNumber') finalConflictResolutions.invoiceNumber = invoiceNumber.trim();
        else if (c.field === 'poNumber') finalConflictResolutions.poNumber = poNumber.trim().toUpperCase();
        else if (c.field === 'total' && totCheck.value != null) finalConflictResolutions.total = totCheck.value.toFixed(2);
        else if (c.field === 'invoiceDate' && parsedInvDate) finalConflictResolutions.invoiceDate = parsedInvDate;
        else if (c.field === 'currency') finalConflictResolutions.currency = cleanCurrency;
        else if (c.field === 'vendorName') finalConflictResolutions.vendorName = vendorName.trim();
      }
    }

    const corrections: InvoiceCorrections = {
      vendorName: vendorName.trim(),
      vendorId: matchedMasterVendor ? matchedMasterVendor.id : x?.vendorId ?? null,
      invoiceNumber: invoiceNumber.trim(),
      invoiceDate: parsedInvDate!,
      poNumber: poNumber.trim() ? poNumber.trim().toUpperCase() : null,
      currency: cleanCurrency,
      subtotal: subCheck.value,
      tax: taxCheck.value,
      total: totCheck.value,
      taxInclusive,
      lineItems: parsedLines,
      unreadablePagesVerified: hasUnreadablePages ? unreadablePagesVerified : x?.unreadablePagesVerified,
      possibleDuplicateConfirmed: hasPossibleDuplicate ? possibleDuplicateConfirmed : x?.possibleDuplicateConfirmed,
      conflictResolutions: Object.keys(finalConflictResolutions).length > 0 ? finalConflictResolutions : undefined,
      reviewerIdentity: reviewerIdentity.trim() || 'AP Reviewer (Local Demo Session)',
      demoAutofillUsed,
      demoSimulationUsed,
      note: note.trim(),
    };

    const res = store.applyCorrections(run.id, corrections, {
      reason: note.trim(),
      reviewer: reviewerIdentity.trim() || 'AP Reviewer (Local Demo Session)',
      workspace: run.workspace,
    });
    if (!res.ok) {
      setSubmitError(res.error || 'Could not apply corrections.');
      return;
    }
    onClose();
  };

  const errorEntries = Object.entries(errors).filter(([, msg]) => Boolean(msg)) as [keyof FieldErrors, string][];

  const fieldIdMap: Record<keyof FieldErrors, string> = {
    vendorName: 'corr-vendor-name',
    invoiceNumber: 'corr-invoice-number',
    invoiceDate: 'corr-invoice-date',
    currency: 'corr-currency',
    subtotal: 'corr-subtotal',
    tax: 'corr-tax',
    total: 'corr-total',
    lineItems: 'corr-line-desc-0',
    sourceConfirmed: 'corr-source-confirmed',
    unreadablePagesVerified: 'corr-unreadable-pages-verified',
    supplierIdentityConfirmed: 'corr-supplier-identity-confirmed',
    conflictsAttested: 'corr-conflicts-attested',
    note: 'corr-audit-note',
  };

  const diffs = useMemo(() => {
    const items: { label: string; before: string; after: string }[] = [];
    const oVendor = orig?.vendorName.value ?? '—';
    if (vendorName.trim() !== (orig?.vendorName.value ?? '')) {
      items.push({ label: 'Supplier', before: oVendor, after: vendorName.trim() || '—' });
    }
    const oInv = orig?.invoiceNumber.value ?? '—';
    if (invoiceNumber.trim() !== (orig?.invoiceNumber.value ?? '')) {
      items.push({ label: 'Invoice #', before: oInv, after: invoiceNumber.trim() || '—' });
    }
    const oDate = orig?.invoiceDate.value ?? '—';
    if (invoiceDate.trim() !== (orig?.invoiceDate.value ?? '')) {
      items.push({ label: 'Invoice date', before: oDate, after: invoiceDate.trim() || '—' });
    }
    const oPo = orig?.poNumber.value ?? '—';
    if (poNumber.trim().toUpperCase() !== (orig?.poNumber.value ?? '').toUpperCase()) {
      items.push({ label: 'PO reference', before: oPo, after: poNumber.trim().toUpperCase() || '—' });
    }
    const oTot = orig?.total.value != null ? orig.total.value.toFixed(2) : '—';
    if (totalStr.trim() !== (orig?.total.value != null ? orig.total.value.toFixed(2) : '')) {
      items.push({ label: 'Total due', before: oTot, after: totalStr.trim() || '—' });
    }
    return items;
  }, [orig, vendorName, invoiceNumber, invoiceDate, poNumber, totalStr]);

  return (
    <div className="mt-4 rounded-[6px] border border-[#C5CBC3] bg-[#FFFFFF] overflow-hidden">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[#F9F9F6] border-b border-[#DDE1DB]">
        <div>
          <h3 className="text-[15px] font-semibold text-[#202725]">
            {isNoTextScan
              ? 'Manual data keying · Scanned image PDF'
              : 'Interactive field correction & revalidation'}
          </h3>
          <p className="text-[13px] text-[#59625D] mt-0.5">
            {isNoTextScan
              ? 'Key the fields from the rendered PDF in the left pane, then revalidate Stages 04–09 deterministically.'
              : 'Correct extracted fields or line items and re-run deterministic validation, duplicate, PO, and tolerance checks.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isScannedSample && (
            <button
              type="button"
              onClick={handleFillScannedDemoPreset}
              className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-[5px] bg-[#ECF2F2] hover:bg-[#DCE8E8] text-[#214E50] border border-[#B5CCCC] transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Autofill Scan Values (CC-2291 · Requires Reviewer Verification)</span>
            </button>
          )}
          {isOverbillSample && (
            <button
              type="button"
              onClick={handleFillOverbillCreditNotePreset}
              className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-[5px] bg-[#FBF5E9] hover:bg-[#F5E8CE] text-[#8A5300] border border-[#E6C88A] transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Simulate Revised Invoice ($20,000.00 — Demo Only)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-8 text-[13px] font-medium text-[#59625D] hover:text-[#202725] px-3 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>

      {/* Mobile View Switcher */}
      <div className="flex lg:hidden border-b border-[#DDE1DB] bg-[#F5F5F1] p-1.5 gap-1.5">
        <button
          type="button"
          onClick={() => setMobileView('form')}
          aria-pressed={mobileView === 'form'}
          className={cn(
            'flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-[4px] text-[13px] font-medium transition-colors',
            mobileView === 'form'
              ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
              : 'text-[#59625D] hover:text-[#202725]',
          )}
        >
          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Keying / Correction Form</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileView('pdf')}
          aria-pressed={mobileView === 'pdf'}
          className={cn(
            'flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-[4px] text-[13px] font-medium transition-colors',
            mobileView === 'pdf'
              ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
              : 'text-[#59625D] hover:text-[#202725]',
          )}
        >
          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Source PDF</span>
        </button>
      </div>

      <div className={cn('p-4 sm:p-5', embedPdfPreview && 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start')}>
        {(embedPdfPreview || mobileView === 'pdf') && (
          <div
            className={cn(
              embedPdfPreview ? 'lg:col-span-5' : 'lg:hidden',
              mobileView === 'form' ? 'hidden lg:block' : 'block',
            )}
          >
            <PdfPreviewPanel run={run} heightClass="h-[460px]" />
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className={cn(
            'space-y-4',
            embedPdfPreview && 'lg:col-span-7',
            mobileView === 'pdf' ? 'hidden lg:block' : 'block',
          )}
        >
          {/* Non-payable document restriction banner */}
          {isNonPayableDoc && (
            <div
              role="note"
              className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] p-3.5 text-[13.5px] text-[#8A5300] space-y-1"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Non-payable source document ({orig?.documentType})</span>
              </div>
              <p className="text-[13px] leading-5">
                The uploaded PDF is classified as <strong className="font-mono">{orig?.documentType}</strong> (
                <span className="font-mono">{orig?.documentTypeEvidence}</span>). Ordinary field corrections cannot erase the
                source document type or convert a non-payable document into an approved payable commitment. Upload a verified
                payable invoice or reject this document.
              </p>
            </div>
          )}

          {/* Authoritative field conflicts resolution panel */}
          {unresolvedConflicts.length > 0 && (
            <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9]/85 p-3.5 space-y-3">
              <div className="text-[13.5px] font-semibold text-[#8A5300] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Authoritative field conflicts detected on source PDF ({unresolvedConflicts.length})</span>
              </div>
              <p className="text-[13px] text-[#59625D] leading-5">
                Multiple distinct candidate values were extracted for the same authoritative field. Select the verified candidate
                below (or key the verified value) and check the conflict attestation box before revalidating.
              </p>
              <div className="space-y-2.5">
                {unresolvedConflicts.map((c) => (
                  <div key={c.field} className="rounded-[4px] border border-[#E6C88A] bg-[#FFFFFF] p-2.5 space-y-1.5">
                    <div className="text-[12.5px] font-medium text-[#202725]">
                      {c.summary ?? c.label ?? `Conflicting ${c.field} candidates`}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {c.candidates.map((cand, idx) => {
                        const candDisplay = cand.raw ?? cand.value;
                        const isSelected =
                          (c.field === 'invoiceNumber' && invoiceNumber.trim() === candDisplay) ||
                          (c.field === 'poNumber' && poNumber.trim().toUpperCase() === String(cand.value).toUpperCase()) ||
                          (c.field === 'total' && totalStr.trim() === String(cand.value)) ||
                          (c.field === 'invoiceDate' && invoiceDate.trim() === String(cand.value));
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSelectConflictCandidate(c.field, candDisplay, cand.value)}
                            className={cn(
                              'text-left text-[12px] px-2.5 py-1 rounded-[4px] border transition-colors cursor-pointer',
                              isSelected
                                ? 'bg-[#214E50] text-white border-[#214E50] font-semibold'
                                : 'bg-[#F9F9F6] hover:bg-[#ECF2F2] text-[#202725] border-[#C5CBC3]',
                            )}
                          >
                            <span className="font-mono font-medium">{candDisplay}</span>{' '}
                            <span className={cn('text-[11.5px]', isSelected ? 'text-[#DCE8E8]' : 'text-[#59625D]')}>
                              (p.{cand.page ?? 1} · {cand.source})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {errorEntries.length > 0 && (
            <div
              ref={errorSummaryRef}
              tabIndex={-1}
              role="alert"
              aria-labelledby="corr-error-summary-title"
              className="rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] p-3.5 text-[13.5px] text-[#992626]"
            >
              <div id="corr-error-summary-title" className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Please resolve {errorEntries.length} validation issue{errorEntries.length === 1 ? '' : 's'} before revalidating:</span>
              </div>
              <ul className="mt-1.5 list-disc pl-5 space-y-1">
                {errorEntries.map(([key, msg]) => (
                  <li key={key}>
                    <a
                      href={`#${fieldIdMap[key]}`}
                      onClick={(ev) => {
                        ev.preventDefault();
                        document.getElementById(fieldIdMap[key])?.focus();
                      }}
                      className="underline hover:text-[#202725]"
                    >
                      {msg}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] px-3.5 py-2.5 text-[13.5px] text-[#992626]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Header Fields Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
            <div>
              <label htmlFor="corr-vendor-name" className="block text-[13px] font-medium text-[#202725] mb-1">
                Supplier name *
              </label>
              <input
                id="corr-vendor-name"
                type="text"
                list="vendor-suggestions"
                value={vendorName}
                onChange={(e) => {
                  setVendorName(e.target.value);
                  markConflictFieldResolved('vendorName', e.target.value);
                }}
                aria-invalid={Boolean(errors.vendorName)}
                placeholder="e.g., Coastal Catering Co."
                className={cn(
                  'h-9 w-full text-[13.5px] rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.vendorName ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              <datalist id="vendor-suggestions">
                {VENDORS.map((v) => (
                  <option key={v.id} value={v.name}>
                    {v.status === 'blocked' ? `${v.name} (BLOCKED)` : v.name}
                  </option>
                ))}
              </datalist>
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] truncate">
                  Orig: {orig.vendorName.value || '—'}
                </div>
              )}
              {errors.vendorName && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.vendorName}</p>
              )}
            </div>

            <div>
              <label htmlFor="corr-invoice-number" className="block text-[13px] font-medium text-[#202725] mb-1">
                Invoice number *
              </label>
              <input
                id="corr-invoice-number"
                type="text"
                value={invoiceNumber}
                onChange={(e) => {
                  setInvoiceNumber(e.target.value);
                  markConflictFieldResolved('invoiceNumber', e.target.value);
                }}
                aria-invalid={Boolean(errors.invoiceNumber)}
                placeholder="e.g., CC-2291"
                className={cn(
                  'h-9 w-full text-[13.5px] font-mono rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.invoiceNumber ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] truncate">
                  Orig: <span className="font-mono">{orig.invoiceNumber.value || '—'}</span>
                </div>
              )}
              {errors.invoiceNumber && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.invoiceNumber}</p>
              )}
            </div>

            <div>
              <label htmlFor="corr-invoice-date" className="block text-[13px] font-medium text-[#202725] mb-1">
                Invoice date (YYYY-MM-DD) *
              </label>
              <input
                id="corr-invoice-date"
                type="text"
                value={invoiceDate}
                onChange={(e) => {
                  setInvoiceDate(e.target.value);
                  markConflictFieldResolved('invoiceDate', e.target.value);
                }}
                aria-invalid={Boolean(errors.invoiceDate)}
                placeholder="2026-11-04"
                className={cn(
                  'h-9 w-full text-[13.5px] tabular-nums rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.invoiceDate ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] tabular-nums truncate">
                  Orig: {orig.invoiceDate.value || '—'}
                </div>
              )}
              {errors.invoiceDate && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.invoiceDate}</p>
              )}
            </div>

            <div>
              <label htmlFor="corr-po-number" className="block text-[13px] font-medium text-[#202725] mb-1">
                Purchase order (PO #)
              </label>
              <input
                id="corr-po-number"
                type="text"
                list="po-suggestions"
                value={poNumber}
                onChange={(e) => {
                  setPoNumber(e.target.value);
                  markConflictFieldResolved('poNumber', e.target.value.toUpperCase());
                }}
                placeholder="e.g., PO-4505"
                className="h-9 w-full text-[13.5px] font-mono rounded-[5px] border border-[#C5CBC3] px-2.5 bg-[#FFFFFF] text-[#202725]"
              />
              <datalist id="po-suggestions">
                {poList.map((p) => {
                  const vName = VENDORS.find((v) => v.id === p.vendorId)?.name ?? p.vendorId;
                  return (
                    <option key={p.poNumber} value={p.poNumber}>
                      {p.poNumber} · {vName} (Rem: {fmtMoney(Math.max(0, p.amount - p.billedToDate))})
                    </option>
                  );
                })}
              </datalist>
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] truncate">
                  Orig: <span className="font-mono">{orig.poNumber.value || '—'}</span>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="corr-currency" className="block text-[13px] font-medium text-[#202725] mb-1">
                Currency *
              </label>
              <select
                id="corr-currency"
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  markConflictFieldResolved('currency', e.target.value);
                }}
                aria-invalid={Boolean(errors.currency)}
                className="h-9 w-full text-[13.5px] rounded-[5px] border border-[#C5CBC3] px-2.5 bg-[#FFFFFF] text-[#202725]"
              >
                <option value="USD">USD ($ — Supported)</option>
                <option value="EUR">EUR (€ — Foreign currency review)</option>
                <option value="GBP">GBP (£ — Foreign currency review)</option>
                <option value="CAD">CAD (CA$ — Foreign currency review)</option>
                <option value="AUD">AUD (A$ — Foreign currency review)</option>
                <option value="INR">INR (₹ — Foreign currency review)</option>
              </select>
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] truncate">
                  Orig: {orig.currency}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="corr-reviewer-identity" className="block text-[13px] font-medium text-[#202725] mb-1">
                Reviewer identity / role
              </label>
              <input
                id="corr-reviewer-identity"
                type="text"
                value={reviewerIdentity}
                onChange={(e) => setReviewerIdentity(e.target.value)}
                placeholder="AP Reviewer (Local Demo Session)"
                className="h-9 w-full text-[13.5px] rounded-[5px] border border-[#C5CBC3] px-2.5 bg-[#FFFFFF] text-[#202725]"
              />
              <div className="mt-1 text-[12px] text-[#5F6863] truncate">
                Provenance:{' '}
                {demoSimulationUsed
                  ? 'demo_simulation'
                  : demoAutofillUsed
                    ? 'demo_autofill'
                    : 'manual_entry'}
              </div>
            </div>
          </div>

          {/* Line Items Editor */}
          <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span className="text-[13.5px] font-semibold text-[#202725]">
                Line items ({lines.length}) · Computed sum:{' '}
                <span className="tabular-nums">{fmtMoney(computedLineSum, currency)}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRecalculateTotals}
                  className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 rounded-[5px] bg-[#FFFFFF] border border-[#C5CBC3] hover:bg-[#F5F5F1] text-[#202725] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sync subtotal &amp; total</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 rounded-[5px] bg-[#ECF2F2] border border-[#B5CCCC] hover:bg-[#DCE8E8] text-[#214E50] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add line</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {lines.map((line, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-12 sm:col-span-5">
                    <input
                      id={i === 0 ? 'corr-line-desc-0' : undefined}
                      type="text"
                      aria-label={`Line ${i + 1} description`}
                      value={line.description}
                      onChange={(e) => handleLineChange(i, 'description', e.target.value)}
                      placeholder="Line item description"
                      className="h-9 w-full text-[13.5px] rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 text-[#202725]"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <input
                      type="text"
                      aria-label={`Line ${i + 1} quantity`}
                      value={line.qty}
                      onChange={(e) => handleLineChange(i, 'qty', e.target.value)}
                      placeholder="Qty"
                      className="h-9 w-full text-[13.5px] tabular-nums text-right rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 text-[#202725]"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <input
                      type="text"
                      aria-label={`Line ${i + 1} unit price`}
                      value={line.unitPrice}
                      onChange={(e) => handleLineChange(i, 'unitPrice', e.target.value)}
                      placeholder="Unit price"
                      className="h-9 w-full text-[13.5px] tabular-nums text-right rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 text-[#202725]"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <input
                      type="text"
                      aria-label={`Line ${i + 1} amount`}
                      value={line.amount}
                      onChange={(e) => handleLineChange(i, 'amount', e.target.value)}
                      placeholder="Amount"
                      className="h-9 w-full text-[13.5px] tabular-nums font-medium text-right rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 text-[#202725]"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(i)}
                      disabled={lines.length <= 1}
                      aria-label={`Remove line ${i + 1}`}
                      className="p-1.5 text-[#59625D] hover:text-[#992626] disabled:opacity-30"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {errors.lineItems && (
              <p className="mt-2 text-[12.5px] text-[#992626] font-medium">{errors.lineItems}</p>
            )}
          </div>

          {/* Summary Amounts */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5 items-start">
            <div>
              <label htmlFor="corr-subtotal" className="block text-[13px] font-medium text-[#202725] mb-1">
                Subtotal
              </label>
              <input
                id="corr-subtotal"
                type="text"
                value={subtotalStr}
                onChange={(e) => setSubtotalStr(e.target.value)}
                aria-invalid={Boolean(errors.subtotal)}
                placeholder="0.00"
                className={cn(
                  'h-9 w-full text-[13.5px] tabular-nums text-right rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.subtotal ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              {errors.subtotal && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.subtotal}</p>
              )}
            </div>

            <div>
              <label htmlFor="corr-tax" className="block text-[13px] font-medium text-[#202725] mb-1">
                Tax / VAT
              </label>
              <input
                id="corr-tax"
                type="text"
                value={taxStr}
                onChange={(e) => setTaxStr(e.target.value)}
                aria-invalid={Boolean(errors.tax)}
                placeholder="0.00"
                className={cn(
                  'h-9 w-full text-[13.5px] tabular-nums text-right rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.tax ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              {errors.tax && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.tax}</p>
              )}
            </div>

            <div>
              <label htmlFor="corr-total" className="block text-[13px] font-medium text-[#202725] mb-1">
                Total due *
              </label>
              <input
                id="corr-total"
                type="text"
                value={totalStr}
                onChange={(e) => {
                  setTotalStr(e.target.value);
                  markConflictFieldResolved('total', e.target.value);
                }}
                aria-invalid={Boolean(errors.total)}
                placeholder="0.00"
                className={cn(
                  'h-9 w-full text-[13.5px] tabular-nums font-semibold text-right rounded-[5px] border px-2.5 bg-[#FFFFFF] text-[#202725]',
                  errors.total ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                )}
              />
              {orig && (
                <div className="mt-1 text-[12px] text-[#5F6863] tabular-nums text-right">
                  Orig: {orig.total.value != null ? orig.total.value.toFixed(2) : '—'}
                </div>
              )}
              {errors.total && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.total}</p>
              )}
            </div>

            <div className="pt-6">
              <label className="inline-flex items-center gap-2 text-[13.5px] text-[#202725] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={taxInclusive}
                  onChange={(e) => setTaxInclusive(e.target.checked)}
                  className="rounded border-[#C5CBC3] text-[#214E50]"
                />
                <span>Tax included in line items</span>
              </label>
            </div>
          </div>

          {/* Diff Preview (Original vs Proposed) */}
          {diffs.length > 0 && (
            <div className="rounded-[5px] border border-[#B5CCCC] bg-[#ECF2F2]/60 px-3.5 py-2.5 text-[13px] text-[#202725]">
              <div className="font-semibold text-[#214E50] mb-1">Proposed changes vs. original extraction:</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {diffs.map((d) => (
                  <span key={d.label} className="inline-flex items-center gap-1.5">
                    <span className="text-[#59625D]">{d.label}:</span>
                    <span className="line-through text-[#5F6863]">{d.before}</span>
                    <ArrowRight className="w-3 h-3 text-[#214E50]" aria-hidden="true" />
                    <span className="font-semibold text-[#202725]">{d.after}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Source Verification Checkboxes & Audit Note */}
          <div className="space-y-3 pt-3 border-t border-[#DDE1DB]">
            <div>
              <label
                htmlFor="corr-source-confirmed"
                className="inline-flex items-start gap-2 text-[13.5px] leading-5 text-[#202725] cursor-pointer select-none"
              >
                <input
                  id="corr-source-confirmed"
                  type="checkbox"
                  checked={sourceConfirmed}
                  onChange={(e) => setSourceConfirmed(e.target.checked)}
                  aria-invalid={Boolean(errors.sourceConfirmed)}
                  className="mt-1 rounded border-[#C5CBC3] text-[#214E50]"
                />
                <span>
                  I confirm that the keyed/corrected fields match the source PDF document (or verified revised invoice) and understand that all 9 deterministic controls will re-run. *
                </span>
              </label>
              {errors.sourceConfirmed && (
                <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.sourceConfirmed}</p>
              )}
            </div>

            {unresolvedConflicts.length > 0 && (
              <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] p-3">
                <label
                  htmlFor="corr-conflicts-attested"
                  className="inline-flex items-start gap-2 text-[13.5px] leading-5 text-[#8A5300] cursor-pointer select-none"
                >
                  <input
                    id="corr-conflicts-attested"
                    type="checkbox"
                    checked={conflictsAttested}
                    onChange={(e) => setConflictsAttested(e.target.checked)}
                    aria-invalid={Boolean(errors.conflictsAttested)}
                    className="mt-1 rounded border-[#E6C88A] text-[#8A5300]"
                  />
                  <span>
                    <strong className="font-semibold">Authoritative field conflict attestation:</strong> I have inspected the conflicting candidate values on the source PDF and attest that the selected values above represent the single authoritative invoice data. *
                  </span>
                </label>
                {errors.conflictsAttested && (
                  <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.conflictsAttested}</p>
                )}
              </div>
            )}

            {hasPossibleDuplicate && (
              <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] p-3">
                <label
                  htmlFor="corr-possible-duplicate-confirmed"
                  className="inline-flex items-start gap-2 text-[13.5px] leading-5 text-[#8A5300] cursor-pointer select-none"
                >
                  <input
                    id="corr-possible-duplicate-confirmed"
                    type="checkbox"
                    checked={possibleDuplicateConfirmed}
                    onChange={(e) => setPossibleDuplicateConfirmed(e.target.checked)}
                    className="mt-1 rounded border-[#E6C88A] text-[#8A5300]"
                  />
                  <span>
                    <strong className="font-semibold">Distinct invoice attestation:</strong> I have compared this document against the prior invoice flagged in the ledger and confirm it is a separate, valid billing event.
                  </span>
                </label>
              </div>
            )}

            {hasUnreadablePages && (
              <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] p-3">
                <label
                  htmlFor="corr-unreadable-pages-verified"
                  className="inline-flex items-start gap-2 text-[13.5px] leading-5 text-[#8A5300] cursor-pointer select-none"
                >
                  <input
                    id="corr-unreadable-pages-verified"
                    type="checkbox"
                    checked={unreadablePagesVerified}
                    onChange={(e) => setUnreadablePagesVerified(e.target.checked)}
                    aria-invalid={Boolean(errors.unreadablePagesVerified)}
                    className="mt-1 rounded border-[#E6C88A] text-[#8A5300]"
                  />
                  <span>
                    <strong className="font-semibold">Unreadable page verification required:</strong> Page(s){' '}
                    {x?.unreadablePages?.join(', ')} lacked a machine-readable text layer. I have inspected every page of the PDF and verified all charges, credits, and terms. *
                  </span>
                </label>
                {errors.unreadablePagesVerified && (
                  <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.unreadablePagesVerified}</p>
                )}
              </div>
            )}

            {hasUnverifiedSupplier && (
              <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] p-3">
                <label
                  htmlFor="corr-supplier-identity-confirmed"
                  className="inline-flex items-start gap-2 text-[13.5px] leading-5 text-[#8A5300] cursor-pointer select-none"
                >
                  <input
                    id="corr-supplier-identity-confirmed"
                    type="checkbox"
                    checked={supplierIdentityConfirmed}
                    onChange={(e) => setSupplierIdentityConfirmed(e.target.checked)}
                    aria-invalid={Boolean(errors.supplierIdentityConfirmed)}
                    className="mt-1 rounded border-[#E6C88A] text-[#8A5300]"
                  />
                  <span>
                    <strong className="font-semibold">Supplier entity verification required:</strong> The extracted supplier header did not exactly match an approved legal name or curated alias. I have verified the legal supplier entity on the invoice and selected the correct master supplier above. *
                  </span>
                </label>
                {errors.supplierIdentityConfirmed && (
                  <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.supplierIdentityConfirmed}</p>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label htmlFor="corr-audit-note" className="block text-[13px] font-medium text-[#202725] mb-1">
                  Operator audit note (recorded in revision trail) *
                </label>
                <input
                  id="corr-audit-note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  aria-invalid={Boolean(errors.note)}
                  placeholder="Explain what was keyed or corrected and why…"
                  className={cn(
                    'h-9 w-full text-[13.5px] rounded-[5px] border px-3 bg-[#FFFFFF] text-[#202725]',
                    errors.note ? 'border-[#992626] bg-[#FDF0F0]/30' : 'border-[#C5CBC3]',
                  )}
                />
                {errors.note && (
                  <p className="mt-1 text-[12.5px] text-[#992626] font-medium">{errors.note}</p>
                )}
              </div>
              <button
                type="submit"
                className="h-9 inline-flex items-center justify-center gap-1.5 text-[13.5px] font-semibold px-4 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white transition-colors shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Apply &amp; Revalidate Controls</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

