import {
  PdfExtractionError,
  extractPdfText,
  isApprovedVendorNameOrAlias,
  normalizeInvoiceNo,
  parseDate,
  parseInvoice,
  sha256,
  type PdfLineWithPage,
} from './extract';
import {
  RULE_VERSION,
  RULES,
  VENDORS,
  centsAdd,
  centsSub,
  fmtMoney,
  fromCents,
  isValidMoneyValue,
  isValidQuantity,
  toCents,
  toleranceCentsFor,
  toleranceFor,
} from './referenceData';
import { store } from './store';
import type {
  Decision,
  ExtractedInvoice,
  InvoiceCorrections,
  LedgerEntry,
  PurchaseOrder,
  Reason,
  ReconciliationSnapshot,
  Run,
  RunOutput,
  StageResult,
  StageStatus,
  WorkspaceId,
} from './types';

export const STAGE_DEFS = [
  { id: 'ingest', name: 'Ingest', description: 'Check the file is a real PDF and fingerprint it' },
  { id: 'ocr', name: 'Read document', description: 'Pull machine-readable text out of every page' },
  { id: 'extract', name: 'Extract fields', description: 'Vendor, invoice #, date, PO, line items, tax, total' },
  { id: 'validate', name: 'Validate', description: 'Required fields present, maths adds up, date is sane' },
  { id: 'vendor', name: 'Vendor check', description: 'Match against the approved vendor master' },
  { id: 'duplicate', name: 'Duplicate check', description: 'Normalised invoice #, file hash, amount fingerprint' },
  { id: 'po', name: 'PO match', description: 'Explicit reference, or infer from open POs' },
  { id: 'amount', name: 'Amount & tolerance', description: 'Compare to PO remaining balance (cumulative)' },
  { id: 'decide', name: 'Decision', description: 'Roll up reasons into one outcome + next action' },
] as const;

export type StageId = (typeof STAGE_DEFS)[number]['id'];
export type EvalStageId = 'validate' | 'vendor' | 'duplicate' | 'po' | 'amount' | 'decide';

const RANK: Record<Decision, number> = { APPROVED: 0, REVIEW: 1, HOLD: 2, REJECTED: 3 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NON_BLOCKING_APPROVAL_CODES = new Set([
  'PO_INFERRED',
  'PO_CONFIRMED',
  'POSSIBLE_DUPLICATE_RESOLVED',
  'PARTIAL',
  'WITHIN_TOLERANCE',
  'CLEAN',
]);

export function deriveInvoiceKey(vendorId: string | null | undefined, invoiceNumber: string | null | undefined, fileHash: string): string {
  const norm = invoiceNumber ? normalizeInvoiceNo(invoiceNumber) : '';
  if (vendorId && norm) return `${vendorId}:${norm}`;
  if (norm) return `UNMATCHED:${norm}`;
  if (fileHash) return `FILE:${fileHash}`;
  return `ANON:${Math.random().toString(36).slice(2, 10)}`;
}

export function applyCorrectionsToInvoice(base: ExtractedInvoice, corrections?: InvoiceCorrections): ExtractedInvoice {
  const next = structuredClone(base);
  if (!corrections || Object.keys(corrections).length === 0) return next;

  // Never allow field corrections to erase the source document type classification
  if (base.documentType) {
    next.documentType = base.documentType;
    next.documentTypeEvidence = base.documentTypeEvidence;
    next.documentTypePage = base.documentTypePage;
  }

  if (corrections.unreadablePagesVerified !== undefined) {
    next.unreadablePagesVerified = corrections.unreadablePagesVerified;
  }

  if (corrections.possibleDuplicateConfirmed !== undefined) {
    next.possibleDuplicateConfirmed = corrections.possibleDuplicateConfirmed;
  }

  if (corrections.vendorId !== undefined) {
    next.vendorId = corrections.vendorId;
    const matchedVendor = corrections.vendorId ? VENDORS.find((v) => v.id === corrections.vendorId) : undefined;
    const baseName = base.vendorName.value;
    const baseIsApprovedForVendor =
      matchedVendor && baseName ? isApprovedVendorNameOrAlias(baseName, matchedVendor).matched : false;

    const resolvedName =
      corrections.vendorName !== undefined
        ? corrections.vendorName?.trim() || null
        : baseName == null || baseIsApprovedForVendor
          ? (matchedVendor?.name ?? baseName)
          : baseName;

    next.vendorName = {
      value: resolvedName,
      confidence: 1,
      source: 'Reviewer correction',
      page: next.vendorName.page ?? 1,
    };

    if (matchedVendor && resolvedName) {
      const check = isApprovedVendorNameOrAlias(resolvedName, matchedVendor);
      if (check.matched) {
        next.vendorMatchType = check.matchType;
        next.vendorCandidateId = null;
        next.vendorCandidateName = null;
      } else {
        next.vendorMatchType = 'candidate';
        next.vendorCandidateId = matchedVendor.id;
        next.vendorCandidateName = matchedVendor.name;
      }
    } else if (!corrections.vendorId) {
      next.vendorMatchType = 'unmatched';
      next.vendorCandidateId = null;
      next.vendorCandidateName = null;
    }

    next.vendorAmbiguous = false;
    next.vendorCandidates = corrections.vendorId ? [corrections.vendorId] : [];
  } else if (corrections.vendorName !== undefined) {
    const trimmedName = corrections.vendorName?.trim() || null;
    next.vendorName = {
      value: trimmedName,
      confidence: trimmedName ? 1 : 0,
      source: 'Reviewer correction',
      page: next.vendorName.page ?? 1,
    };
    const currentVendor = next.vendorId ? VENDORS.find((v) => v.id === next.vendorId) : undefined;
    if (currentVendor && trimmedName) {
      const check = isApprovedVendorNameOrAlias(trimmedName, currentVendor);
      if (check.matched) {
        next.vendorMatchType = check.matchType;
        next.vendorCandidateId = null;
        next.vendorCandidateName = null;
      } else {
        next.vendorMatchType = 'candidate';
        next.vendorCandidateId = currentVendor.id;
        next.vendorCandidateName = currentVendor.name;
      }
    }
  }

  if (corrections.invoiceNumber !== undefined) {
    const trimmedInv = typeof corrections.invoiceNumber === 'string' ? corrections.invoiceNumber.trim() : '';
    const normInv = trimmedInv ? normalizeInvoiceNo(trimmedInv) : '';
    const validInv = trimmedInv && normInv.length > 0 ? trimmedInv : null;
    next.invoiceNumber = {
      value: validInv,
      confidence: validInv ? 1 : 0,
      source: 'Reviewer correction',
      page: next.invoiceNumber.page ?? 1,
    };
    next.normalizedInvoiceNumber = validInv ? normInv : null;
  }

  if (corrections.invoiceDate !== undefined) {
    const rawDt = typeof corrections.invoiceDate === 'string' ? corrections.invoiceDate.trim() : '';
    const parsed = rawDt ? parseDate(rawDt) : null;
    next.invoiceDate = {
      value: parsed,
      confidence: parsed ? 1 : 0,
      source: 'Reviewer correction',
      page: next.invoiceDate.page ?? 1,
    };
    next.invalidDateRaw = rawDt && !parsed ? rawDt : null;
    next.dateAmbiguous = false;
  }

  if (corrections.poNumber !== undefined) {
    const rawPo = typeof corrections.poNumber === 'string' ? corrections.poNumber.trim() : '';
    const normalizedPo = rawPo
      ? /^PO[-\s]?/i.test(rawPo)
        ? `PO-${rawPo.replace(/^PO[-\s]?/i, '').toUpperCase()}`
        : rawPo.toUpperCase()
      : null;
    next.poNumber = {
      value: normalizedPo,
      confidence: normalizedPo ? 1 : 0,
      source: 'Reviewer correction',
      page: next.poNumber.page ?? 1,
    };
  }

  if (corrections.currency !== undefined) {
    const normCur = corrections.currency.trim().toUpperCase() || 'UNKNOWN';
    next.currency = normCur;
    next.currencyEvidence = `Reviewer set currency to ${normCur}`;
  }

  if (corrections.subtotal !== undefined) {
    next.subtotal = {
      value: corrections.subtotal,
      confidence: corrections.subtotal != null ? 1 : 0,
      source: 'Reviewer correction',
      page: next.subtotal.page ?? 1,
    };
  }

  if (corrections.tax !== undefined) {
    next.tax = {
      value: corrections.tax,
      confidence: corrections.tax != null ? 1 : 0,
      source: 'Reviewer correction',
      page: next.tax.page ?? 1,
    };
  }

  if (corrections.total !== undefined) {
    next.total = {
      value: corrections.total,
      confidence: corrections.total != null ? 1 : 0,
      source: 'Reviewer correction',
      page: next.total.page ?? 1,
    };
  }

  if (corrections.taxInclusive !== undefined) {
    next.taxInclusive = corrections.taxInclusive;
  }

  if (corrections.lineItems !== undefined) {
    next.lineItems = structuredClone(corrections.lineItems);
  }

  // Update fieldConflicts resolution status ONLY when the conflicted field is explicitly resolved/attested
  if (next.fieldConflicts && next.fieldConflicts.length > 0) {
    next.fieldConflicts = next.fieldConflicts.map((conflict) => {
      if (conflict.resolvedByReviewer) return conflict;

      const explicitRes = corrections.conflictResolutions?.[conflict.field];
      if (explicitRes && explicitRes.trim().length > 0) {
        return {
          ...conflict,
          resolvedByReviewer: true,
          resolvedValue: explicitRes.trim(),
        };
      }

      const fieldWasProvided =
        conflict.field === 'vendorName'
          ? corrections.vendorId !== undefined || corrections.vendorName !== undefined
          : conflict.field === 'invoiceNumber'
            ? corrections.invoiceNumber !== undefined
            : conflict.field === 'poNumber'
              ? corrections.poNumber !== undefined
              : conflict.field === 'total'
                ? corrections.total !== undefined
                : conflict.field === 'invoiceDate'
                  ? corrections.invoiceDate !== undefined
                  : conflict.field === 'currency'
                    ? corrections.currency !== undefined
                    : false;

      if (!fieldWasProvided) {
        return conflict;
      }

      // If conflictsAttested is explicitly false (e.g. from UI form when conflict attestation is unchecked), do not resolve
      if (corrections.conflictsAttested === false) {
        return conflict;
      }

      const resolvedVal =
        conflict.field === 'vendorName'
          ? next.vendorName.value
          : conflict.field === 'invoiceNumber'
            ? next.invoiceNumber.value
            : conflict.field === 'poNumber'
              ? next.poNumber.value
              : conflict.field === 'total'
                ? next.total.value != null
                  ? next.total.value.toFixed(2)
                  : null
                : conflict.field === 'invoiceDate'
                  ? next.invoiceDate.value
                  : conflict.field === 'currency'
                    ? next.currency !== 'MIXED' && next.currency !== 'UNKNOWN' && next.currency !== 'AMBIGUOUS_DOLLAR'
                      ? next.currency
                      : null
                    : null;

      if (resolvedVal != null && String(resolvedVal).trim().length > 0) {
        return {
          ...conflict,
          resolvedByReviewer: true,
          resolvedValue: String(resolvedVal).trim(),
        };
      }

      return conflict;
    });
  }

  // Retain original invalid/unparsed or malformed financial findings unless the corresponding field/rows were genuinely corrected
  const priorInvalid = base.invalidAmounts ?? [];
  const priorMalformed = base.malformedAmounts ?? [];
  const subtotalGenuinelyCorrected =
    corrections.subtotal !== undefined && corrections.subtotal !== null && isValidMoneyValue(corrections.subtotal);
  const taxGenuinelyCorrected =
    corrections.tax !== undefined && corrections.tax !== null && isValidMoneyValue(corrections.tax);
  const totalGenuinelyCorrected =
    corrections.total !== undefined &&
    corrections.total !== null &&
    isValidMoneyValue(corrections.total) &&
    corrections.total > 0;
  const linesGenuinelyCorrected =
    corrections.lineItems !== undefined &&
    Array.isArray(corrections.lineItems) &&
    corrections.lineItems.length > 0 &&
    corrections.lineItems.every(
      (li) =>
        Boolean(li.description?.trim()) &&
        isValidQuantity(li.qty) &&
        isValidMoneyValue(li.unitPrice) &&
        isValidMoneyValue(li.amount) &&
        li.amount > 0,
    );

  const remainingInvalid: string[] = [];
  for (const issue of priorInvalid) {
    if (/^subtotal\b/i.test(issue)) {
      if (!subtotalGenuinelyCorrected) remainingInvalid.push(issue);
    } else if (/^tax\b/i.test(issue)) {
      if (!taxGenuinelyCorrected) remainingInvalid.push(issue);
    } else if (/^total\b/i.test(issue)) {
      if (!totalGenuinelyCorrected) remainingInvalid.push(issue);
    } else {
      if (!linesGenuinelyCorrected) remainingInvalid.push(issue);
    }
  }

  const remainingMalformed: string[] = [];
  for (const issue of priorMalformed) {
    if (/^subtotal\b/i.test(issue)) {
      if (!subtotalGenuinelyCorrected) remainingMalformed.push(issue);
    } else if (/^tax\b/i.test(issue)) {
      if (!taxGenuinelyCorrected) remainingMalformed.push(issue);
    } else if (/^total\b/i.test(issue)) {
      if (!totalGenuinelyCorrected) remainingMalformed.push(issue);
    } else {
      if (!linesGenuinelyCorrected) remainingMalformed.push(issue);
    }
  }

  if (next.subtotal.value != null && !isValidMoneyValue(next.subtotal.value)) {
    remainingInvalid.push(`Subtotal (${next.subtotal.value})`);
  }
  if (next.tax.value != null && !isValidMoneyValue(next.tax.value)) {
    remainingInvalid.push(`Tax (${next.tax.value})`);
  }
  if (next.total.value != null && (!isValidMoneyValue(next.total.value) || next.total.value <= 0)) {
    remainingInvalid.push(`Total (${next.total.value})`);
  }
  for (const li of next.lineItems) {
    if (!isValidQuantity(li.qty) || !isValidMoneyValue(li.unitPrice) || !isValidMoneyValue(li.amount) || li.amount <= 0) {
      remainingInvalid.push(`Line "${li.description || 'unnamed'}"`);
    }
  }
  next.invalidAmounts = [...new Set(remainingInvalid)];
  next.malformedAmounts = [...new Set(remainingMalformed)];

  return next;
}

export interface StageEvaluation {
  id: EvalStageId;
  status: StageStatus;
  summary: string;
  logs: { level: 'info' | 'ok' | 'warn' | 'error'; text: string }[];
}

export interface EvaluationParams {
  extracted: ExtractedInvoice;
  pos: PurchaseOrder[];
  ledger: LedgerEntry[];
  runs: Run[];
  runId: string;
  fileHash: string;
  invoiceKey?: string;
  excludeRunIds?: string[];
  confirmedPoNumber?: string | null;
  possibleDuplicateConfirmed?: boolean;
  baseConfidence?: number;
  now?: number;
}

export interface EvaluationResult {
  output: RunOutput;
  matchedPO: PurchaseOrder | null;
  stages: Record<EvalStageId, StageEvaluation>;
}

/**
 * Pure, deterministic evaluation of an ExtractedInvoice against a snapshot of POs, Ledger, and Runs.
 * Performs no side effects and never mutates store state.
 */
export function evaluateInvoice(params: EvaluationParams): EvaluationResult {
  const x = params.extracted;
  const nowTs = params.now ?? Date.now();
  const excludedIds = new Set<string>([params.runId, ...(params.excludeRunIds ?? [])]);

  const stages: Record<EvalStageId, StageEvaluation> = {
    validate: { id: 'validate', status: 'pending', summary: '', logs: [] },
    vendor: { id: 'vendor', status: 'pending', summary: '', logs: [] },
    duplicate: { id: 'duplicate', status: 'pending', summary: '', logs: [] },
    po: { id: 'po', status: 'pending', summary: '', logs: [] },
    amount: { id: 'amount', status: 'pending', summary: '', logs: [] },
    decide: { id: 'decide', status: 'pending', summary: '', logs: [] },
  };

  const reasons: Reason[] = [];
  let floor: Decision = 'APPROVED';
  let owner = 'AP Team';
  let nextAction = '';
  let matchedPO: PurchaseOrder | null = null;
  let poMatchMethod: RunOutput['poMatchMethod'] = 'none';

  const foundKeyFields = [x.vendorName, x.invoiceNumber, x.invoiceDate, x.total].filter((f) => f.value != null);
  let confidence =
    params.baseConfidence !== undefined
      ? params.baseConfidence
      : foundKeyFields.length
        ? foundKeyFields.reduce((a, b) => a + b.confidence, 0) / 4
        : 0;

  const log = (id: EvalStageId, level: 'info' | 'ok' | 'warn' | 'error', text: string) => {
    stages[id].logs.push({ level, text });
  };

  const raise = (d: Decision, r: Reason, meta?: { owner: string; nextAction: string }) => {
    reasons.push(r);
    if (RANK[d] >= RANK[floor]) {
      if (RANK[d] > RANK[floor]) floor = d;
      if (meta) {
        owner = meta.owner;
        nextAction = meta.nextAction;
      }
    }
  };

  const skipStagesFrom = (ids: EvalStageId[], why: string) => {
    for (const id of ids) {
      if (stages[id].status === 'pending') {
        stages[id].status = 'skipped';
        stages[id].summary = why;
      }
    }
  };

  // ── 4. VALIDATE ──────────────────────────────────────────────────────────
  let valStatus: StageStatus = 'pass';

  // Contextual document-type check: block non-payable documents from auto-approving or consuming PO balance
  const docType = x.documentType ?? 'PAYABLE_INVOICE';
  const isNonPayableDoc = docType !== 'PAYABLE_INVOICE';
  if (isNonPayableDoc) {
    const docLabel =
      docType === 'CREDIT_NOTE'
        ? 'Credit Note / Credit Memo'
        : docType === 'DEBIT_NOTE'
          ? 'Debit Note'
          : docType === 'PRO_FORMA'
            ? 'Pro Forma Invoice'
            : docType === 'STATEMENT'
              ? 'Statement of Account'
              : docType === 'QUOTATION'
                ? 'Quotation / Estimate'
                : docType === 'PURCHASE_ORDER'
                  ? 'Purchase Order Document'
                  : 'Payment Receipt / Remittance Advice';
    const docEv = x.documentTypeEvidence
      ? ` ("${x.documentTypeEvidence}"${x.documentTypePage ? ` [p.${x.documentTypePage}]` : ''})`
      : '';
    log(
      'validate',
      'error',
      `Non-payable document type detected: ${docLabel}${docEv}. Positive PO commitment is blocked.`,
    );
    raise(
      'REVIEW',
      {
        code: 'NON_PAYABLE_DOCUMENT',
        severity: 'block',
        text: `Document is classified as a ${docLabel}${docEv}, not a payable vendor invoice. Automated payable approval and positive PO commitment are disabled for non-payable document types; credit-note reversal accounting is not enabled in this workflow.`,
      },
      {
        owner: 'AP Team · Vendor Billing',
        nextAction:
          docType === 'CREDIT_NOTE'
            ? 'Do not approve as a positive payable. Route the credit note to the credit-memo adjustment queue or request a net-adjusted payable invoice from the supplier.'
            : docType === 'PRO_FORMA' || docType === 'QUOTATION'
              ? 'Do not pay against a pro forma or quotation. Request a final commercial/tax invoice after goods or services are delivered.'
              : 'Do not pay against this non-payable document. Request an itemized payable vendor invoice.',
      },
    );
    valStatus = 'fail';
  }

  // Authoritative field conflict check (invoiceNumber, poNumber, total, invoiceDate)
  const unresolvedFieldConflicts = (x.fieldConflicts ?? []).filter(
    (c) => !c.resolvedByReviewer && c.field !== 'vendorName' && c.field !== 'currency',
  );
  for (const conflict of unresolvedFieldConflicts) {
    const candDesc = conflict.candidates
      .map((c) => `"${c.value}" [p.${c.page}: ${c.source}]`)
      .join(' vs. ');
    const fieldLabel =
      conflict.field === 'invoiceNumber'
        ? 'invoice number'
        : conflict.field === 'poNumber'
          ? 'PO reference'
          : conflict.field === 'total'
            ? 'total due'
            : 'invoice date';
    log(
      'validate',
      'warn',
      `Conflicting authoritative ${fieldLabel} candidates on document: ${candDesc}`,
    );
    raise(
      'REVIEW',
      {
        code: conflict.code,
        severity: 'block',
        text: `Multiple distinct authoritative ${fieldLabel} values appear on this document (${candDesc}). First-match selection is disabled; explicit reviewer disambiguation is required before any PO commitment.`,
      },
      {
        owner: 'AP Team',
        nextAction: `Inspect the source PDF, select or enter the single authoritative ${fieldLabel} in the correction form, and attest to the conflict resolution before re-evaluating.`,
      },
    );
    if (valStatus === 'pass') valStatus = 'warn';
  }

  // Per-page readability check for mixed text + scanned/image-only multi-page PDFs
  const unreadablePagesList = x.unreadablePages ?? [];
  const hasUnreadablePages = unreadablePagesList.length > 0 && !x.unreadablePagesVerified;
  if (hasUnreadablePages) {
    const pageLabels = unreadablePagesList.map((p) => `Page ${p}`).join(', ');
    const pageWarnings = (x.pageReadability ?? [])
      .filter((pe) => unreadablePagesList.includes(pe.page) && pe.warning)
      .map((pe) => pe.warning!)
      .join(' ');
    log(
      'validate',
      'warn',
      `Unreadable or image-only page(s) detected (${pageLabels} of ${x.pageCount ?? 'multi'}-page PDF). Extracted totals on readable pages may omit continuation charges.`,
    );
    raise(
      'REVIEW',
      {
        code: 'UNREADABLE_PAGES',
        severity: 'block',
        text: `${pageLabels} of this ${x.pageCount ?? 'multi'}-page PDF ${unreadablePagesList.length === 1 ? 'contains' : 'contain'} embedded scan/image content or insufficient machine-readable text.${pageWarnings ? ` (${pageWarnings})` : ''} Automated approval is blocked because additional charges or revised totals on ${pageLabels.toLowerCase()} cannot be read without OCR.`,
      },
      {
        owner: 'AP Data Entry / Review Queue',
        nextAction: `Inspect all pages (${pageLabels}) in the PDF preview, key in any additional line items or revised invoice totals, and check "All PDF pages verified" before re-evaluating.`,
      },
    );
    if (valStatus === 'pass') valStatus = 'warn';
  } else if (unreadablePagesList.length > 0 && x.unreadablePagesVerified) {
    log('validate', 'ok', `Reviewer verified completeness across all ${x.pageCount ?? unreadablePagesList.length} PDF page(s)`);
  }

  // Validate monetary formatting (comma grouping / decimal separators) before normalization
  const malformedAmountIssues = [...new Set(x.malformedAmounts ?? [])];
  const hasMalformedAmounts = malformedAmountIssues.length > 0;
  if (hasMalformedAmounts) {
    log('validate', 'warn', `Malformed or ambiguous monetary formatting: ${malformedAmountIssues.join('; ')}`);
    raise(
      'REVIEW',
      {
        code: 'MALFORMED_MONEY_FORMAT',
        severity: 'block',
        text: `Invoice contains malformed or ambiguous monetary formatting (${malformedAmountIssues.join('; ')}). Thousands separators must group exactly three digits (e.g., $1,000.00) with a standard dot decimal.`,
      },
      {
        owner: 'AP Team',
        nextAction: 'Inspect the source PDF to confirm the intended monetary amount and enter the verified value in the correction form.',
      },
    );
    if (valStatus === 'pass') valStatus = 'warn';
  }

  // Validate monetary precision, signs, and finite numbers before running cents helpers
  const invalidAmountIssues: string[] = [...(x.invalidAmounts ?? [])];
  if (x.subtotal.value != null && !isValidMoneyValue(x.subtotal.value)) {
    invalidAmountIssues.push(`Subtotal (${x.subtotal.value}) is non-finite, negative, or exceeds 2 decimal places`);
  }
  if (x.tax.value != null && !isValidMoneyValue(x.tax.value)) {
    invalidAmountIssues.push(`Tax (${x.tax.value}) is non-finite, negative, or exceeds 2 decimal places`);
  }
  if (x.total.value != null && (!isValidMoneyValue(x.total.value) || x.total.value <= 0)) {
    invalidAmountIssues.push(`Total (${x.total.value}) must be a positive finite amount with at most 2 decimal places`);
  }
  for (const li of x.lineItems) {
    if (!isValidQuantity(li.qty) || !isValidMoneyValue(li.unitPrice) || !isValidMoneyValue(li.amount) || li.amount <= 0) {
      invalidAmountIssues.push(`Line item "${li.description}" has invalid quantity or monetary precision`);
    }
  }

  const hasInvalidAmounts = invalidAmountIssues.length > 0;
  if (hasInvalidAmounts) {
    const uniqueIssues = [...new Set(invalidAmountIssues)];
    log('validate', 'error', `Invalid monetary or quantity value(s): ${uniqueIssues.join('; ')}`);
    raise(
      'HOLD',
      {
        code: 'INVALID_AMOUNT',
        severity: 'block',
        text: `Invoice contains invalid, negative, or sub-cent monetary/quantity values: ${uniqueIssues.join('; ')}.`,
      },
      {
        owner: 'AP Team → vendor',
        nextAction: 'Request a corrected invoice with positive standard 2-decimal currency amounts (or issue a separate credit memo).',
      },
    );
    valStatus = 'fail';
  }

  // Calendar date validity check
  const parsedDateCheck = x.invoiceDate.value ? parseDate(x.invoiceDate.value) : null;
  const dateTimestamp = parsedDateCheck ? Date.parse(parsedDateCheck + 'T00:00:00Z') : Number.NaN;
  const hasInvalidDate = Boolean(x.invalidDateRaw) || (x.invoiceDate.value != null && (!parsedDateCheck || Number.isNaN(dateTimestamp)));

  if (hasInvalidDate) {
    const rawBad = x.invalidDateRaw ?? String(x.invoiceDate.value);
    log('validate', 'error', `Invalid calendar date on invoice: "${rawBad}"`);
    raise(
      'HOLD',
      {
        code: 'INVALID_DATE',
        severity: 'block',
        text: `The invoice date ("${rawBad}") is not a valid calendar date.`,
      },
      {
        owner: 'AP Team → vendor',
        nextAction: 'Request a corrected invoice with a valid calendar issue date.',
      },
    );
    valStatus = 'fail';
  }

  const trimmedInvNo = typeof x.invoiceNumber.value === 'string' ? x.invoiceNumber.value.trim() : '';
  const normInvNoCheck = trimmedInvNo ? normalizeInvoiceNo(trimmedInvNo) : '';
  const hasValidInvoiceNumber = Boolean(trimmedInvNo && normInvNoCheck.length > 0);

  const totalHadMalformedToken = malformedAmountIssues.some((m) => /^total\b/i.test(m));
  const missing: string[] = [];
  if (!hasValidInvoiceNumber) missing.push('invoice number');
  if ((x.total.value == null || x.total.value <= 0) && !totalHadMalformedToken) missing.push('total amount');
  if (!x.invoiceDate.value && !hasInvalidDate) missing.push('invoice date');
  if (missing.length) {
    log('validate', 'error', `Missing required: ${missing.join(', ')}`);
    raise(
      'HOLD',
      { code: 'MISSING_FIELDS', severity: 'block', text: `The invoice is missing: ${missing.join(', ')}. It can't be posted without these.` },
      { owner: 'AP Team → vendor', nextAction: `Ask the vendor for a corrected invoice that includes ${missing.join(', ')}.` },
    );
    valStatus = 'fail';
  } else if (!hasInvalidDate && !hasInvalidAmounts && !hasMalformedAmounts && !hasUnreadablePages && !isNonPayableDoc && unresolvedFieldConflicts.length === 0) {
    log('validate', 'ok', 'All required fields present');
  }

  // Currency check against USD-denominated PO register
  if (x.currency !== 'USD') {
    const evSuffix = x.currencyEvidence ? ` (${x.currencyEvidence})` : '';
    const currencyDesc =
      x.currency === 'UNKNOWN'
        ? `does not specify an explicit currency symbol or ISO code${evSuffix}`
        : x.currency === 'AMBIGUOUS_DOLLAR'
          ? `uses an ambiguous bare "$" symbol without explicit USD or supported US jurisdiction evidence${evSuffix}`
          : x.currency === 'MIXED'
            ? `contains contradictory currency symbols/codes on the same document${evSuffix}`
            : `is billed in ${x.currency}${evSuffix}`;
    log('validate', 'error', `Invoice ${currencyDesc}, but the PO register is denominated in USD`);
    raise(
      'HOLD',
      {
        code: 'CURRENCY_MISMATCH',
        severity: 'block',
        text: `Invoice ${currencyDesc}, whereas corporate purchase orders are issued in USD. Automated FX conversion and silent USD fallback are disabled.`,
      },
      {
        owner: 'AP Treasury / Procurement',
        nextAction: 'Confirm the contracted settlement currency for this vendor or apply an authorized treasury conversion before posting.',
      },
    );
    valStatus = 'fail';
  }

  // Heuristic rule-match indicator gate on present required fields (skip redundant warning on fields already flagged for conflict)
  const conflictFieldSet = new Set(unresolvedFieldConflicts.map((c) => c.field));
  const lowConfFields = [
    { name: 'vendor name', f: x.vendorName, key: 'vendorName' as const },
    { name: 'invoice number', f: x.invoiceNumber, key: 'invoiceNumber' as const },
    { name: 'invoice date', f: x.invoiceDate, key: 'invoiceDate' as const },
    { name: 'total amount', f: x.total, key: 'total' as const },
  ].filter(
    (item) =>
      !conflictFieldSet.has(item.key) &&
      item.f.value != null &&
      item.f.confidence > 0 &&
      item.f.confidence < RULES.minFieldConfidence,
  );
  if (lowConfFields.length && x.vendorId != null) {
    const names = lowConfFields.map((i) => `${i.name} (${Math.round(i.f.confidence * 100)}%)`).join(', ');
    log('validate', 'warn', `Low heuristic rule-match indicator on: ${names}`);
    raise(
      'REVIEW',
      {
        code: 'LOW_CONFIDENCE_EXTRACTION',
        severity: 'warn',
        text: `Heuristic rule-match indicator is below the ${Math.round(RULES.minFieldConfidence * 100)}% threshold for: ${names}.`,
      },
      { owner: 'AP Team', nextAction: 'Visually verify the flagged fields against the source PDF before approving.' },
    );
    if (valStatus === 'pass') valStatus = 'warn';
  }

  // Line-item internal arithmetic & sum reconciliation
  let arithmeticVerified = false;
  let arithmeticIssueRaised = false;

  if (!hasInvalidAmounts && !hasMalformedAmounts && x.lineItems.length > 0) {
    const bad = x.lineItems.filter((l) => Math.abs(Math.round(l.qty * toCents(l.unitPrice)) - toCents(l.amount)) > 1);
    if (bad.length) {
      arithmeticIssueRaised = true;
      log('validate', 'warn', `${bad.length} line(s) where qty × unit price ≠ amount`);
      raise(
        'REVIEW',
        { code: 'LINE_MATH', severity: 'warn', text: `Line arithmetic is wrong on: ${bad.map((b) => b.description).join(', ')}.` },
        { owner: 'AP Team', nextAction: 'Verify the line-item quantities and unit prices against the vendor invoice.' },
      );
      if (valStatus === 'pass') valStatus = 'warn';
    } else {
      log('validate', 'ok', `Verified qty × unit price = amount across ${x.lineItems.length} line item(s)`);
    }

    const sumCents = x.lineItems.reduce((acc, l) => acc + toCents(l.amount), 0);
    const sum = fromCents(sumCents);

    if (x.subtotal.value != null) {
      if (Math.abs(sumCents - toCents(x.subtotal.value)) > 1) {
        arithmeticIssueRaised = true;
        log('validate', 'warn', `Line items sum to ${fmtMoney(sum, x.currency)} but subtotal says ${fmtMoney(x.subtotal.value, x.currency)}`);
        raise(
          'REVIEW',
          {
            code: 'SUBTOTAL_MISMATCH',
            severity: 'warn',
            text: `Line items (${fmtMoney(sum, x.currency)}) don't add up to the stated subtotal (${fmtMoney(x.subtotal.value, x.currency)}).`,
          },
          { owner: 'AP Team', nextAction: 'Confirm whether a line item or discount was omitted from the invoice table.' },
        );
        if (valStatus === 'pass') valStatus = 'warn';
      } else {
        log('validate', 'ok', `Line items sum to subtotal ${fmtMoney(sum, x.currency)}`);
      }
    } else if (x.total.value != null) {
      const totalCents = toCents(x.total.value);
      const taxCents = toCents(x.tax.value ?? 0);
      if (!x.taxInclusive) {
        const expectedTotalCents = sumCents + taxCents;
        if (Math.abs(expectedTotalCents - totalCents) > 1) {
          arithmeticIssueRaised = true;
          const expectedTotal = fromCents(expectedTotalCents);
          log('validate', 'warn', `Line items + tax = ${fmtMoney(expectedTotal, x.currency)} ≠ total ${fmtMoney(x.total.value, x.currency)}`);
          raise(
            'REVIEW',
            {
              code: 'TOTAL_MISMATCH',
              severity: 'warn',
              text: `Line items + tax (${fmtMoney(expectedTotal, x.currency)}) don't equal the stated total (${fmtMoney(x.total.value, x.currency)}).`,
            },
            { owner: 'AP Team', nextAction: 'Check for unparsed fees/discounts or request a corrected invoice.' },
          );
          if (valStatus === 'pass') valStatus = 'warn';
        } else {
          log(
            'validate',
            'ok',
            x.tax.value != null && taxCents > 0
              ? `Line items + tax reconcile to total ${fmtMoney(x.total.value, x.currency)} (no separate subtotal line)`
              : `Line items sum directly to total ${fmtMoney(x.total.value, x.currency)} (no separate subtotal or tax lines)`,
          );
        }
      } else {
        // Tax-inclusive presentation without subtotal: line items (or line items + explicit tax) must reconcile to total
        const matchesInclusive = Math.abs(sumCents - totalCents) <= 1;
        const matchesWithExplicitTax = x.tax.value != null && Math.abs(sumCents + taxCents - totalCents) <= 1;
        if (!matchesInclusive && !matchesWithExplicitTax) {
          arithmeticIssueRaised = true;
          log('validate', 'warn', `Tax-inclusive line items (${fmtMoney(sum, x.currency)}) do not reconcile to total ${fmtMoney(x.total.value, x.currency)}`);
          raise(
            'REVIEW',
            {
              code: 'TOTAL_MISMATCH',
              severity: 'warn',
              text: `Line items (${fmtMoney(sum, x.currency)}) do not reconcile to the tax-inclusive total (${fmtMoney(x.total.value, x.currency)}).`,
            },
            { owner: 'AP Team', nextAction: 'Verify the tax-inclusive breakdown and line-item amounts against the invoice total.' },
          );
          if (valStatus === 'pass') valStatus = 'warn';
        } else {
          log('validate', 'ok', `Tax-inclusive line items reconcile to total ${fmtMoney(x.total.value, x.currency)}`);
        }
      }
    }
  } else if (!hasInvalidAmounts && !hasMalformedAmounts && x.taxInclusive && x.subtotal.value == null && x.total.value != null) {
    // Tax-inclusive invoice with neither line items nor subtotal cannot be reconciled automatically
    arithmeticIssueRaised = true;
    log('validate', 'warn', `Tax-inclusive total ${fmtMoney(x.total.value, x.currency)} has no line items or subtotal to reconcile`);
    raise(
      'REVIEW',
      {
        code: 'TOTAL_MISMATCH',
        severity: 'warn',
        text: `Tax-inclusive total (${fmtMoney(x.total.value, x.currency)}) cannot be reconciled without line items or a subtotal breakdown.`,
      },
      { owner: 'AP Team', nextAction: 'Verify the line-item and tax breakdown before posting.' },
    );
    if (valStatus === 'pass') valStatus = 'warn';
  }

  if (!hasInvalidAmounts && !hasMalformedAmounts && x.subtotal.value != null && x.total.value != null) {
    const subCents = toCents(x.subtotal.value);
    const taxCents = toCents(x.tax.value ?? 0);
    const totalCents = toCents(x.total.value);
    const expectedCents = subCents + taxCents;
    const expected = fromCents(expectedCents);
    if (!x.taxInclusive) {
      if (Math.abs(expectedCents - totalCents) > 1) {
        arithmeticIssueRaised = true;
        log('validate', 'warn', `Subtotal + tax = ${fmtMoney(expected, x.currency)} ≠ total ${fmtMoney(x.total.value, x.currency)}`);
        raise(
          'REVIEW',
          {
            code: 'TOTAL_MISMATCH',
            severity: 'warn',
            text: `Subtotal + tax (${fmtMoney(expected, x.currency)}) doesn't equal the total (${fmtMoney(x.total.value, x.currency)}).`,
          },
          { owner: 'AP Team', nextAction: 'Check for unparsed shipping/handling fees or request a corrected invoice.' },
        );
        if (valStatus === 'pass') valStatus = 'warn';
      } else {
        log('validate', 'ok', x.tax.value ? 'Subtotal + tax = total ✓' : 'No separate tax line · subtotal = total ✓');
      }
    } else {
      const matchesWithTax = Math.abs(expectedCents - totalCents) <= 1;
      const matchesSubtotalDirectly = Math.abs(subCents - totalCents) <= 1;
      if (!matchesWithTax && !matchesSubtotalDirectly) {
        arithmeticIssueRaised = true;
        log('validate', 'warn', `Subtotal (${fmtMoney(x.subtotal.value, x.currency)}) does not reconcile to tax-inclusive total ${fmtMoney(x.total.value, x.currency)}`);
        raise(
          'REVIEW',
          {
            code: 'TOTAL_MISMATCH',
            severity: 'warn',
            text: `Subtotal (${fmtMoney(x.subtotal.value, x.currency)}) does not reconcile to the tax-inclusive total (${fmtMoney(x.total.value, x.currency)}).`,
          },
          { owner: 'AP Team', nextAction: 'Verify the tax amount included in the total or request an itemized tax breakdown.' },
        );
        if (valStatus === 'pass') valStatus = 'warn';
      } else {
        log('validate', 'ok', 'Tax-inclusive subtotal reconciles to total ✓');
      }
    }
  }

  // Prevent silent approval when arithmetic cannot be verified due to missing line items / breakdown
  if (!hasInvalidAmounts && !hasMalformedAmounts && x.total.value != null && x.total.value > 0) {
    if (x.lineItems.length > 0 && !arithmeticIssueRaised) {
      arithmeticVerified = true;
    } else if (x.lineItems.length === 0 && !arithmeticIssueRaised) {
      if (x.subtotal.value == null) {
        log(
          'validate',
          'warn',
          `Total-only invoice (${fmtMoney(x.total.value, x.currency)}): no line items, subtotal, or tax breakdown found — internal arithmetic could not be verified`,
        );
        raise(
          'REVIEW',
          {
            code: 'UNVERIFIED_ARITHMETIC',
            severity: 'warn',
            text: 'Invoice states a total amount without any line items or subtotal/tax breakdown; internal arithmetic could not be verified automatically.',
          },
          {
            owner: 'AP Team',
            nextAction: 'Inspect the source PDF and enter or confirm the line-item breakdown before approving.',
          },
        );
      } else {
        log(
          'validate',
          'warn',
          'No line items extracted — summary amounts match total, but line-item quantities and unit prices could not be verified',
        );
        raise(
          'REVIEW',
          {
            code: 'UNVERIFIED_ARITHMETIC',
            severity: 'warn',
            text: 'No line items were extracted from the invoice; summary amounts match the total, but line-item quantities and unit prices could not be verified automatically.',
          },
          {
            owner: 'AP Team',
            nextAction: 'Inspect the source PDF and enter or confirm the line-item schedule before approving.',
          },
        );
      }
      if (valStatus === 'pass') valStatus = 'warn';
    }
  }

  // Date ambiguity & age checks (never report "Date OK" if invalid or NaN)
  if (!hasInvalidDate && parsedDateCheck && !Number.isNaN(dateTimestamp)) {
    if (x.dateAmbiguous) {
      log('validate', 'warn', `Ambiguous numeric date "${x.invoiceDate.source ?? parsedDateCheck}" (could be MM/DD or DD/MM)`);
      raise(
        'REVIEW',
        {
          code: 'AMBIGUOUS_DATE',
          severity: 'warn',
          text: `Invoice date uses an ambiguous numeric format (${x.invoiceDate.source ?? parsedDateCheck}). Confirm whether month-first or day-first was intended.`,
        },
        { owner: 'AP Team', nextAction: 'Verify the intended issue date on the vendor PDF and confirm before posting.' },
      );
      if (valStatus === 'pass') valStatus = 'warn';
    } else {
      const age = (nowTs - dateTimestamp) / 86400000;
      if (age < -RULES.maxFutureDays) {
        log('validate', 'warn', `Invoice is dated ${Math.round(-age)} days in the future`);
        raise(
          'REVIEW',
          { code: 'FUTURE_DATED', severity: 'warn', text: 'Invoice is future-dated.' },
          { owner: 'AP Team', nextAction: 'Confirm the invoice issue date before posting to the current accounting period.' },
        );
        if (valStatus === 'pass') valStatus = 'warn';
      } else if (age > RULES.maxInvoiceAgeDays) {
        log('validate', 'warn', `Invoice is ${Math.round(age)} days old (limit ${RULES.maxInvoiceAgeDays})`);
        raise(
          'REVIEW',
          { code: 'STALE', severity: 'warn', text: `Invoice is ${Math.round(age)} days old. Check whether it was already paid outside the system.` },
          { owner: 'AP Team', nextAction: 'Verify in historical bank remittances that this stale invoice was not paid previously.' },
        );
        if (valStatus === 'pass') valStatus = 'warn';
      } else {
        log('validate', 'ok', `Date OK (${Math.max(0, Math.round(age))} days old)`);
      }
    }
  }

  stages.validate.status = valStatus;
  stages.validate.summary =
    valStatus === 'pass'
      ? 'Fields & arithmetic verified'
      : isNonPayableDoc
        ? `Non-payable (${docType.replace(/_/g, ' ').toLowerCase()})`
        : unresolvedFieldConflicts.length > 0
          ? `Field conflict (${unresolvedFieldConflicts.map((c) => c.field).join(', ')})`
          : hasUnreadablePages
            ? 'Unreadable page(s) flagged'
            : hasMalformedAmounts
              ? 'Malformed amount format'
              : reasons.some((r) => r.code === 'UNVERIFIED_ARITHMETIC')
                ? 'Arithmetic unverified'
                : valStatus === 'warn'
                  ? 'Passed with warnings'
                  : 'Validation failed';

  // ── 5. VENDOR ────────────────────────────────────────────────────────────
  if (x.vendorAmbiguous) {
    const candNames = (x.vendorCandidates ?? [])
      .map((id) => VENDORS.find((vv) => vv.id === id)?.name ?? id)
      .join(', ');
    log('vendor', 'error', `Ambiguous supplier identity in issuer lines: ${candNames || 'multiple vendors matched'}`);
    raise(
      'REVIEW',
      {
        code: 'AMBIGUOUS_VENDOR',
        severity: 'block',
        text: `Multiple approved vendors matched in the document's issuer region (${candNames}). Automated posting is blocked until the issuing supplier is disambiguated.`,
      },
      {
        owner: 'AP Team · Vendor Management',
        nextAction: 'Inspect the invoice header and confirm the single legal supplier issuing this invoice.',
      },
    );
    stages.vendor.status = 'fail';
    stages.vendor.summary = 'Ambiguous vendor';
    skipStagesFrom(['duplicate', 'po', 'amount'], 'Vendor identity ambiguous');
    return finalizeEvaluation();
  }

  const v = VENDORS.find((vv) => vv.id === x.vendorId);
  const nameAgainstMasterCheck =
    v && x.vendorName.value ? isApprovedVendorNameOrAlias(x.vendorName.value, v) : { matched: true, matchType: 'exact' as const };

  if (x.vendorMatchType === 'candidate' || (!v && x.vendorCandidateId) || (v && !nameAgainstMasterCheck.matched)) {
    const candVendor = v ?? VENDORS.find((vv) => vv.id === x.vendorCandidateId);
    const sourceIssuer = x.extractedIssuerName ?? x.vendorName.value ?? 'Unknown issuer';
    const candLabel = candVendor ? `${candVendor.name} (${candVendor.id})` : (x.vendorCandidateName ?? 'approved supplier');
    log(
      'vendor',
      'error',
      `Source issuer "${sourceIssuer}" does not match an approved legal name or curated alias (closest candidate: ${candLabel})`,
    );
    raise(
      'REVIEW',
      {
        code: 'UNVERIFIED_VENDOR_IDENTITY',
        severity: 'block',
        text: `Document issuer "${sourceIssuer}" does not match an approved vendor legal name or curated alias. Candidate master match ${candLabel} is a substring/partial suggestion only and cannot auto-approve (could be a reseller, subsidiary, or distinct legal entity).`,
      },
      {
        owner: 'AP Team · Vendor Management',
        nextAction:
          'Compare the source issuer on the PDF against the vendor master. Confirm whether the issuer is an authorized alias or onboard the distinct legal entity before approving.',
      },
    );
    stages.vendor.status = 'fail';
    stages.vendor.summary = 'Unverified supplier identity';
    skipStagesFrom(['duplicate', 'po', 'amount'], 'Supplier identity unverified');
    return finalizeEvaluation();
  }

  if (!v) {
    log('vendor', 'error', `"${x.vendorName.value ?? 'unknown'}" is not in the vendor master`);
    raise(
      'HOLD',
      {
        code: 'UNKNOWN_VENDOR',
        severity: 'block',
        text: `"${x.vendorName.value ?? 'Unknown vendor'}" is not an approved vendor. It must be onboarded before any payment.`,
      },
      {
        owner: 'Procurement · Vendor Management',
        nextAction: 'Start vendor onboarding (KYC, bank verification) or confirm the vendor name.',
      },
    );
    stages.vendor.status = 'fail';
    stages.vendor.summary = 'Unknown vendor';
    skipStagesFrom(['duplicate', 'po', 'amount'], 'Vendor not payable');
    return finalizeEvaluation();
  }

  if (x.extractedIssuerName && x.extractedIssuerName !== v.name) {
    log('vendor', 'info', `Source issuer "${x.extractedIssuerName}" verified via curated alias for ${v.name} (${v.id})`);
  }
  log('vendor', 'ok', `Matched ${v.name} (${v.id}) · terms ${v.paymentTerms}`);
  if (v.status === 'blocked') {
    log('vendor', 'error', 'Vendor status: BLOCKED');
    raise(
      'REJECTED',
      {
        code: 'VENDOR_BLOCKED',
        severity: 'block',
        text: `${v.name} is blocked in the vendor master. Invoices from this vendor can't be paid.`,
      },
      {
        owner: 'Procurement · Vendor Management',
        nextAction: 'Notify the requester. Do not pay. Vendor Management decides whether to reinstate the vendor.',
      },
    );
    stages.vendor.status = 'fail';
    stages.vendor.summary = 'Vendor blocked';
    skipStagesFrom(['duplicate', 'po', 'amount'], 'Vendor not payable');
    return finalizeEvaluation();
  }
  log('vendor', 'ok', 'Vendor status: approved');
  stages.vendor.status = 'pass';
  stages.vendor.summary = v.name;

  // ── 6. DUPLICATE ─────────────────────────────────────────────────────────
  const activeLedger = params.ledger.filter(
    (l) => l.decision !== 'REJECTED' && !l.supersededByRunId && !excludedIds.has(l.runId),
  );
  const normNo = hasValidInvoiceNumber ? normInvNoCheck : null;
  if (normNo) log('duplicate', 'info', `Normalised invoice # "${trimmedInvNo}" → "${normNo}"`);
  const exactLedger = normNo
    ? activeLedger.find((l) => l.vendorId === x.vendorId && normalizeInvoiceNo(l.invoiceNumber || l.normalizedNumber) === normNo)
    : undefined;
  const exactPendingRun =
    !exactLedger && normNo
      ? params.runs.find(
          (r) =>
            !excludedIds.has(r.id) &&
            !r.supersededByRunId &&
            r.status === 'done' &&
            r.output?.decision !== 'REJECTED' &&
            r.extracted?.vendorId === x.vendorId &&
            r.extracted?.invoiceNumber?.value &&
            normalizeInvoiceNo(r.extracted.invoiceNumber.value) === normNo,
        )
      : undefined;
  const exact =
    exactLedger ??
    (exactPendingRun
      ? {
          vendorId: x.vendorId!,
          invoiceNumber: exactPendingRun.extracted!.invoiceNumber.value!,
          normalizedNumber: normNo!,
          amount: exactPendingRun.extracted?.total?.value ?? 0,
          date: exactPendingRun.extracted?.invoiceDate?.value ?? null,
          poNumber: exactPendingRun.output?.matchedPO ?? null,
          runId: exactPendingRun.id,
          decision: exactPendingRun.output?.decision ?? 'HOLD',
          processedAt: exactPendingRun.finishedAt ?? exactPendingRun.startedAt,
        }
      : undefined);
  if (exact) {
    log(
      'duplicate',
      'error',
      `Matches ${exact.invoiceNumber} already processed on ${new Date(exact.processedAt).toLocaleDateString()} (${exact.decision}, ${fmtMoney(exact.amount)})`,
    );
    raise(
      'REJECTED',
      {
        code: 'DUPLICATE',
        severity: 'block',
        text: `Duplicate of invoice ${exact.invoiceNumber} (${fmtMoney(exact.amount)}), already ${exact.decision === 'APPROVED' ? 'approved in local ledger' : 'in review/hold'} on ${new Date(exact.processedAt).toLocaleDateString()}. ${exact.invoiceNumber !== trimmedInvNo ? `The number was formatted differently ("${trimmedInvNo}").` : ''}`,
      },
      {
        owner: 'AP Team',
        nextAction:
          'Do not create another payable. Check the original invoice record and payment status; provide a remittance reference only if payment has occurred.',
      },
    );
    stages.duplicate.status = 'fail';
    stages.duplicate.summary = `Duplicate of ${exact.invoiceNumber}`;
    skipStagesFrom(['po', 'amount'], 'Duplicate, not processed further');
    return finalizeEvaluation();
  }
  log('duplicate', 'ok', 'No invoice with the same vendor + normalised number');

  const seenInLedger = Boolean(params.fileHash) && activeLedger.some((l) => l.fileHash && l.fileHash === params.fileHash);
  const seenInRuns =
    Boolean(params.fileHash) &&
    params.runs.some(
      (r) =>
        !excludedIds.has(r.id) &&
        !r.supersededByRunId &&
        r.status === 'done' &&
        r.fileHash &&
        r.fileHash === params.fileHash &&
        r.output?.decision !== 'REJECTED',
    );
  if (seenInLedger || seenInRuns) {
    log('duplicate', 'error', 'Identical file hash previously processed');
    raise(
      'REJECTED',
      { code: 'DUPLICATE_FILE', severity: 'block', text: 'This exact PDF has already been processed.' },
      {
        owner: 'AP Team',
        nextAction:
          'Do not create another payable. Check the original invoice record and payment status; provide a remittance reference only if payment has occurred.',
      },
    );
    stages.duplicate.status = 'fail';
    stages.duplicate.summary = 'Same file seen before';
    skipStagesFrom(['po', 'amount'], 'Duplicate, not processed further');
    return finalizeEvaluation();
  }

  const fuzzy =
    !hasInvalidAmounts && !hasMalformedAmounts && x.total.value != null
      ? activeLedger.find(
          (l) =>
            l.vendorId === x.vendorId &&
            Math.abs(toCents(l.amount) - toCents(x.total.value!)) <= 1 &&
            Math.abs(nowTs - l.processedAt) < RULES.duplicateWindowDays * 86400000,
        )
      : undefined;
  const isPossibleDupConfirmed = Boolean(params.possibleDuplicateConfirmed || x.possibleDuplicateConfirmed);
  if (fuzzy && !isPossibleDupConfirmed) {
    log('duplicate', 'warn', `Same vendor and same amount as ${fuzzy.invoiceNumber} within ${RULES.duplicateWindowDays} days, but a different number`);
    raise(
      'REVIEW',
      {
        code: 'POSSIBLE_DUPLICATE',
        severity: 'warn',
        text: `Possible duplicate: same vendor and amount as ${fuzzy.invoiceNumber}, processed recently.`,
      },
      {
        owner: 'AP Team',
        nextAction: `Compare against invoice ${fuzzy.invoiceNumber} to confirm this is a distinct billing period or shipment.`,
      },
    );
    stages.duplicate.status = 'warn';
    stages.duplicate.summary = 'Possible duplicate';
  } else if (fuzzy && isPossibleDupConfirmed) {
    log(
      'duplicate',
      'ok',
      `Reviewer verified distinct invoice against recent ${fuzzy.invoiceNumber} (${fmtMoney(fuzzy.amount)}) — possible duplicate resolved`,
    );
    reasons.push({
      code: 'POSSIBLE_DUPLICATE_RESOLVED',
      severity: 'info',
      text: `Same vendor and amount as ${fuzzy.invoiceNumber} (${fmtMoney(fuzzy.amount)}) within ${RULES.duplicateWindowDays} days was explicitly verified by reviewer as a distinct billing event.`,
    });
    stages.duplicate.status = 'pass';
    stages.duplicate.summary = 'Distinct (verified)';
  } else {
    log('duplicate', 'ok', `No vendor + amount fingerprint collision in last ${RULES.duplicateWindowDays} days`);
    stages.duplicate.status = 'pass';
    stages.duplicate.summary = 'Unique';
  }

  // ── 7. PO MATCH ──────────────────────────────────────────────────────────
  const unresolvedPoConflict = (x.fieldConflicts ?? []).find(
    (c) => c.field === 'poNumber' && !c.resolvedByReviewer,
  );
  if (unresolvedPoConflict) {
    const poList = unresolvedPoConflict.candidates.map((c) => c.value).join(', ');
    log(
      'po',
      'warn',
      `Multiple distinct PO references detected (${poList}). Single-PO auto-matching is blocked until an authoritative PO is confirmed.`,
    );
    stages.po.status = 'warn';
    stages.po.summary = `Conflicting POs (${poList})`;
    skipStagesFrom(['amount'], 'Multiple conflicting PO references require resolution');
    return finalizeEvaluation();
  }

  const words = new Set(x.rawText.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
  const explicitPoNo = x.poNumber.value ?? null;
  const targetConfirmedPo = params.confirmedPoNumber ?? null;

  if (explicitPoNo) {
    const po = params.pos.find((p) => p.poNumber === explicitPoNo);
    log('po', 'info', `Invoice references ${explicitPoNo}`);
    if (!po) {
      log('po', 'error', `${explicitPoNo} does not exist in the PO register`);
      raise(
        'HOLD',
        { code: 'PO_NOT_FOUND', severity: 'block', text: `Referenced ${explicitPoNo} doesn't exist in the Purchase Order register.` },
        { owner: 'Procurement', nextAction: 'Confirm the correct PO with the requester or the vendor.' },
      );
      stages.po.status = 'fail';
      stages.po.summary = 'PO not found';
      skipStagesFrom(['amount'], 'No PO to compare against');
      return finalizeEvaluation();
    }
    if (po.vendorId !== x.vendorId) {
      const ownerVendor = VENDORS.find((vv) => vv.id === po.vendorId);
      log('po', 'error', `${po.poNumber} belongs to a different vendor (${ownerVendor?.name ?? po.vendorId})`);
      raise(
        'HOLD',
        {
          code: 'PO_VENDOR_MISMATCH',
          severity: 'block',
          text: `${po.poNumber} was issued to ${ownerVendor?.name ?? po.vendorId}, not ${x.vendorName.value ?? 'this vendor'}.`,
        },
        { owner: 'Procurement', nextAction: 'Check the PO reference with the vendor. This could be a typo or misdirected billing.' },
      );
      stages.po.status = 'fail';
      stages.po.summary = 'PO / vendor mismatch';
      skipStagesFrom(['amount'], 'No PO to compare against');
      return finalizeEvaluation();
    }
    if (po.status === 'closed') {
      log('po', 'error', `${po.poNumber} is CLOSED (fully billed ${fmtMoney(po.billedToDate)})`);
      raise(
        'HOLD',
        { code: 'PO_CLOSED', severity: 'block', text: `${po.poNumber} is closed. Nothing more can be billed against it.` },
        { owner: po.owner, nextAction: `Ask ${po.owner} whether a new PO is needed.` },
      );
      stages.po.status = 'fail';
      stages.po.summary = 'PO closed';
      skipStagesFrom(['amount'], 'No PO to compare against');
      return finalizeEvaluation();
    }
    matchedPO = po;
    poMatchMethod = 'explicit';
    const kwHits = po.keywords.filter((k) => [...words].some((w) => w.startsWith(k.toLowerCase())));
    log(
      'po',
      'ok',
      `${po.poNumber} · ${po.description} · open · ${fmtMoney(po.amount)}${kwHits.length ? ` · scope keywords [${kwHits.join(', ')}]` : ''}`,
    );
    stages.po.status = 'pass';
    stages.po.summary = `${po.poNumber} (explicit)`;
  } else {
    // Inference path
    log('po', 'warn', 'No PO number on the invoice. Trying to infer it from open POs for this vendor');
    if (targetConfirmedPo) {
      const confirmedCandidate = params.pos.find((p) => p.poNumber === targetConfirmedPo);
      if (!confirmedCandidate) {
        log('po', 'error', `Confirmed PO ${targetConfirmedPo} does not exist in the PO register`);
        raise(
          'HOLD',
          { code: 'PO_NOT_FOUND', severity: 'block', text: `Confirmed ${targetConfirmedPo} doesn't exist in the Purchase Order register.` },
          { owner: 'Procurement', nextAction: 'Select an existing open PO for this vendor.' },
        );
        stages.po.status = 'fail';
        stages.po.summary = 'PO not found';
        skipStagesFrom(['amount'], 'No PO to compare against');
        return finalizeEvaluation();
      }
      if (confirmedCandidate.vendorId !== x.vendorId) {
        const ownerVendor = VENDORS.find((vv) => vv.id === confirmedCandidate.vendorId);
        log('po', 'error', `${confirmedCandidate.poNumber} belongs to ${ownerVendor?.name ?? confirmedCandidate.vendorId}`);
        raise(
          'HOLD',
          {
            code: 'PO_VENDOR_MISMATCH',
            severity: 'block',
            text: `${confirmedCandidate.poNumber} was issued to ${ownerVendor?.name ?? confirmedCandidate.vendorId}, not ${x.vendorName.value ?? 'this vendor'}.`,
          },
          { owner: 'Procurement', nextAction: 'Confirm a PO issued to this vendor.' },
        );
        stages.po.status = 'fail';
        stages.po.summary = 'PO / vendor mismatch';
        skipStagesFrom(['amount'], 'No PO to compare against');
        return finalizeEvaluation();
      }
      if (confirmedCandidate.status === 'closed') {
        log('po', 'error', `${confirmedCandidate.poNumber} is CLOSED (fully billed ${fmtMoney(confirmedCandidate.billedToDate)})`);
        raise(
          'HOLD',
          { code: 'PO_CLOSED', severity: 'block', text: `${confirmedCandidate.poNumber} is closed. Nothing more can be billed against it.` },
          { owner: confirmedCandidate.owner, nextAction: `Ask ${confirmedCandidate.owner} whether a new PO is needed.` },
        );
        stages.po.status = 'fail';
        stages.po.summary = 'PO closed';
        skipStagesFrom(['amount'], 'No PO to compare against');
        return finalizeEvaluation();
      }
      matchedPO = confirmedCandidate;
      poMatchMethod = 'inferred';
      log('po', 'ok', `Reviewer confirmed inferred ${confirmedCandidate.poNumber} (${confirmedCandidate.description})`);
      reasons.push({
        code: 'PO_CONFIRMED',
        severity: 'info',
        text: `Inferred ${confirmedCandidate.poNumber} (${confirmedCandidate.description}) was explicitly confirmed by reviewer against current PO state.`,
      });
      stages.po.status = 'pass';
      stages.po.summary = `${confirmedCandidate.poNumber} (confirmed)`;
    } else {
      const cands = params.pos.filter((p) => p.vendorId === x.vendorId && p.status === 'open');
      if (!cands.length) {
        log('po', 'error', 'Vendor has no open POs');
        raise(
          'HOLD',
          { code: 'NO_PO', severity: 'block', text: 'No PO on the invoice and no open PO for this vendor (non-PO spend).' },
          { owner: 'Budget owner', nextAction: 'Find the requester and either raise a PO or get a non-PO approval.' },
        );
        stages.po.status = 'fail';
        stages.po.summary = 'No PO';
        skipStagesFrom(['amount'], 'No PO to compare against');
        return finalizeEvaluation();
      }
      const safeTotal = !hasInvalidAmounts && !hasMalformedAmounts && x.total.value != null && x.total.value > 0 ? x.total.value : 0;
      const safeSub = !hasInvalidAmounts && !hasMalformedAmounts && x.subtotal.value != null && x.subtotal.value > 0 ? x.subtotal.value : safeTotal;
      const scored = cands
        .map((p) => {
          const remaining = centsSub(p.amount, p.billedToDate);
          const diffTotal = Math.abs(centsSub(remaining, safeTotal));
          const diffSub = Math.abs(centsSub(remaining, safeSub));
          const bestDiff = Math.min(diffTotal, diffSub);
          const tol = toleranceFor(remaining);
          const amountScore = safeTotal > 0 ? (bestDiff <= tol ? 1 : Math.max(0, 1 - bestDiff / Math.max(remaining, 1))) : 0;
          const kwHits = p.keywords.filter((k) => [...words].some((w) => w.startsWith(k.toLowerCase())));
          const kwScore = p.keywords.length ? kwHits.length / p.keywords.length : 0;
          return { p, score: +(amountScore * RULES.poAmountWeight + kwScore * RULES.poKeywordWeight).toFixed(2), amountScore, kwHits };
        })
        .sort((a, b) => b.score - a.score);
      scored.forEach((c) =>
        log(
          'po',
          'info',
          `Candidate ${c.p.poNumber} "${c.p.description}": score ${c.score} (amount fit ${Math.round(c.amountScore * 100)}%, keywords [${c.kwHits.join(', ') || 'none'}])`,
        ),
      );
      const best = scored[0];
      const margin = +(best.score - (scored[1]?.score ?? 0)).toFixed(2);
      if (best.score >= RULES.poInferenceMinScore && margin >= RULES.poInferenceMinMargin) {
        matchedPO = best.p;
        poMatchMethod = 'inferred';
        confidence = Math.min(confidence, best.score);
        log('po', 'ok', `Best match ${best.p.poNumber} (PO match score ${best.score}, margin ${margin.toFixed(2)})`);
        log('po', 'warn', 'Inferred matches are never auto-approved. Routing to the PO owner to confirm');
        raise(
          'REVIEW',
          {
            code: 'PO_INFERRED',
            severity: 'warn',
            text: `No PO on the invoice. The engine matched it to ${best.p.poNumber} (${best.p.description}) with a ${Math.round(best.score * 100)}% PO match score, based on amount fit and keywords [${best.kwHits.join(', ')}].`,
          },
          {
            owner: best.p.owner,
            nextAction: `${best.p.owner}: confirm ${best.p.poNumber} is the right PO. Once confirmed against current PO capacity, the invoice will be approved in the local ledger.`,
          },
        );
        stages.po.status = 'warn';
        stages.po.summary = `${best.p.poNumber} (inferred, ${Math.round(best.score * 100)}% score)`;
      } else {
        log('po', 'error', 'No candidate is clearly better than the others');
        raise(
          'HOLD',
          { code: 'PO_AMBIGUOUS', severity: 'block', text: `No PO on the invoice and ${cands.length} open POs could fit. Can't infer one safely.` },
          { owner: 'AP Team', nextAction: 'Ask the vendor for the PO number.' },
        );
        stages.po.status = 'fail';
        stages.po.summary = 'Ambiguous';
        skipStagesFrom(['amount'], 'No PO to compare against');
        return finalizeEvaluation();
      }
    }
  }

  if (hasInvalidAmounts || hasMalformedAmounts || x.total.value == null || x.total.value <= 0 || x.currency !== 'USD') {
    skipStagesFrom(
      ['amount'],
      x.currency !== 'USD'
        ? 'Non-USD currency requires treasury conversion'
        : hasMalformedAmounts
          ? 'Malformed monetary formatting requires review'
          : 'Missing or invalid invoice total',
    );
    return finalizeEvaluation();
  }

  // ── 8. AMOUNT ────────────────────────────────────────────────────────────
  const po = matchedPO!;
  const total = x.total.value!;
  const remainingCents = toCents(po.amount) - toCents(po.billedToDate);
  const remaining = fromCents(remainingCents);
  const tolCents = toleranceCentsFor(remaining);
  const tol = fromCents(tolCents);
  log('amount', 'info', `PO value ${fmtMoney(po.amount)} · billed to date ${fmtMoney(po.billedToDate)} · remaining ${fmtMoney(remaining)}`);
  log(
    'amount',
    'info',
    `This invoice ${fmtMoney(total)} · max overbilling allowance +${fmtMoney(tol)} (min(${RULES.priceTolerancePct * 100}% of remaining PO balance, ${fmtMoney(RULES.priceToleranceAbs)}); partial billing permitted)`,
  );
  const overCents = toCents(total) - remainingCents;
  const over = fromCents(overCents);
  const newCumulative = centsAdd(po.billedToDate, total);
  if (overCents > tolCents) {
    if (toCents(po.billedToDate) > 0) {
      log('amount', 'error', `Cumulative billing would be ${fmtMoney(newCumulative)}, which is ${fmtMoney(over)} over the PO`);
      raise(
        'HOLD',
        {
          code: 'CUMULATIVE_OVERBILL',
          severity: 'block',
          text: `Split billing on ${po.poNumber}: ${fmtMoney(po.billedToDate)} has already been billed. This invoice (${fmtMoney(total)}) would take the total to ${fmtMoney(newCumulative)}, which is ${fmtMoney(over)} over the ${fmtMoney(po.amount)} PO. Only ${fmtMoney(remaining)} remains.`,
        },
        {
          owner: po.owner,
          nextAction: `${po.owner}: approve a PO change order for +${fmtMoney(over)}, or ask the vendor for a credit note / invoice corrected to ${fmtMoney(remaining)}.`,
        },
      );
    } else {
      log('amount', 'error', `Over the PO by ${fmtMoney(over)}, outside overbilling allowance`);
      raise(
        'HOLD',
        {
          code: 'PRICE_VARIANCE',
          severity: 'block',
          text: `Invoice is ${fmtMoney(over)} (${((over / po.amount) * 100).toFixed(1)}%) over ${po.poNumber}, which exceeds the maximum overbilling allowance (+${fmtMoney(tol)}).`,
        },
        { owner: po.owner, nextAction: `${po.owner}: approve the variance or ask the vendor for a corrected invoice.` },
      );
    }
    stages.amount.status = 'fail';
    stages.amount.summary = `Over by ${fmtMoney(over)}`;
  } else if (overCents > 0) {
    log('amount', 'warn', `Over by ${fmtMoney(over)} (${((over / po.amount) * 100).toFixed(2)}%), within +${fmtMoney(tol)} overbilling allowance`);
    raise('APPROVED', {
      code: 'WITHIN_TOLERANCE',
      severity: 'info',
      text: `Invoice is ${fmtMoney(over)} over ${po.poNumber}. That is inside the +${fmtMoney(tol)} maximum overbilling allowance, so the variance is accepted and logged.`,
    });
    stages.amount.status = 'warn';
    stages.amount.summary = `+${fmtMoney(over)} within allowance`;
  } else if (overCents < 0) {
    const under = fromCents(-overCents);
    log('amount', 'ok', `Partial billing: ${fmtMoney(under)} will remain open on ${po.poNumber}`);
    reasons.push({ code: 'PARTIAL', severity: 'info', text: `Partial billing. ${fmtMoney(under)} stays open on ${po.poNumber}.` });
    stages.amount.status = 'pass';
    stages.amount.summary = 'Partial, within PO';
  } else {
    log('amount', 'ok', 'Exact match to PO remaining balance');
    stages.amount.status = 'pass';
    stages.amount.summary = 'Exact match';
  }

  return finalizeEvaluation();

  function finalizeEvaluation(): EvaluationResult {
    const d = floor;
    const cur = x.currency ?? 'USD';
    const matchedVendor = VENDORS.find((vv) => vv.id === x.vendorId);

    if (d === 'APPROVED') {
      owner = 'AP Payments';
      const poLabel = matchedPO?.poNumber ?? 'matched PO';
      nextAction = `Recorded in local demo ledger against ${poLabel} (not a bank payment or ERP posting); ready for payment review of ${fmtMoney(x.total.value, cur)} on ${matchedVendor?.paymentTerms ?? 'standard'} terms.`;
      if (arithmeticVerified && !reasons.some((r) => r.code !== 'PO_CONFIRMED' && r.code !== 'POSSIBLE_DUPLICATE_RESOLVED')) {
        reasons.push({
          code: 'CLEAN',
          severity: 'info',
          text: 'Verified supplier, unique invoice, open PO capacity within tolerance, and invoice arithmetic reconciled.',
        });
      }
    }

    const headline =
      d === 'APPROVED'
        ? `Approved in local demo ledger: ${fmtMoney(x.total.value, cur)} against ${matchedPO?.poNumber} (not paid)`
        : d === 'REVIEW'
          ? `Needs human review: ${reasons.find((r) => r.severity !== 'info')?.code.replace(/_/g, ' ').toLowerCase()}`
          : d === 'HOLD'
            ? `On hold: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`
            : `Rejected: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`;

    const canCalculateReconciliation =
      matchedPO != null &&
      !isNonPayableDoc &&
      unresolvedFieldConflicts.length === 0 &&
      !hasInvalidAmounts &&
      !hasMalformedAmounts &&
      x.total.value != null &&
      x.total.value > 0 &&
      x.currency === 'USD';

    const committed = d === 'APPROVED' && canCalculateReconciliation;
    const reconciliation: ReconciliationSnapshot | null = canCalculateReconciliation
      ? {
          poNumber: matchedPO!.poNumber,
          poAuthorized: matchedPO!.amount,
          billedBefore: matchedPO!.billedToDate,
          invoiceAmount: x.total.value!,
          remainingBefore: fromCents(Math.max(0, toCents(matchedPO!.amount) - toCents(matchedPO!.billedToDate))),
          toleranceApplied: fromCents(toleranceCentsFor(fromCents(toCents(matchedPO!.amount) - toCents(matchedPO!.billedToDate)))),
          proposedBilledAfter: centsAdd(matchedPO!.billedToDate, x.total.value!),
          billedAfter: committed ? centsAdd(matchedPO!.billedToDate, x.total.value!) : matchedPO!.billedToDate,
          committed,
          ruleVersion: RULE_VERSION,
          evaluatedAt: nowTs,
        }
      : null;

    // Determine whether this run is eligible for direct PO confirmation or possible-duplicate resolution without data correction
    const blockingReasons = reasons.filter((r) => !NON_BLOCKING_APPROVAL_CODES.has(r.code));
    const hasAllRequired =
      !isNonPayableDoc &&
      unresolvedFieldConflicts.length === 0 &&
      Boolean(x.vendorId) &&
      x.vendorMatchType !== 'candidate' &&
      !x.vendorAmbiguous &&
      hasValidInvoiceNumber &&
      Boolean(x.invoiceDate.value) &&
      !hasInvalidDate &&
      !x.dateAmbiguous &&
      !hasInvalidAmounts &&
      !hasMalformedAmounts &&
      !hasUnreadablePages &&
      arithmeticVerified &&
      x.total.value != null &&
      x.total.value > 0 &&
      x.currency === 'USD';

    const approvableIfPoConfirmed =
      d === 'REVIEW' &&
      poMatchMethod === 'inferred' &&
      matchedPO != null &&
      hasAllRequired &&
      blockingReasons.length === 0 &&
      reasons.some((r) => r.code === 'PO_INFERRED');

    const nonDuplicateBlockingReasons = blockingReasons.filter((r) => r.code !== 'POSSIBLE_DUPLICATE');
    const approvableIfDuplicateConfirmed =
      d === 'REVIEW' &&
      matchedPO != null &&
      hasAllRequired &&
      nonDuplicateBlockingReasons.length === 0 &&
      reasons.some((r) => r.code === 'POSSIBLE_DUPLICATE');

    let approvalBlockedReason: string | null = null;
    if ((d === 'REVIEW' || d === 'HOLD') && !approvableIfPoConfirmed && !approvableIfDuplicateConfirmed) {
      const codes = blockingReasons.map((r) => r.code);
      approvalBlockedReason = codes.length
        ? `Direct approval is blocked by policy (${codes.join(', ')}). Resolve the underlying control failure or reject this invoice.`
        : 'Direct approval is blocked until all required fields, supplier checks, and PO capacity validations pass.';
    }

    log('decide', d === 'APPROVED' ? 'ok' : d === 'REVIEW' ? 'warn' : 'error', `Decision: ${d}`);
    reasons.forEach((r) => log('decide', r.severity === 'block' ? 'error' : r.severity === 'warn' ? 'warn' : 'info', r.text));
    stages.decide.status = d === 'APPROVED' ? 'pass' : d === 'REVIEW' ? 'warn' : 'fail';
    stages.decide.summary = d;

    const output: RunOutput = {
      decision: d,
      headline,
      reasons,
      nextAction,
      owner,
      matchedPO: matchedPO?.poNumber ?? null,
      poMatchMethod,
      confidence: +confidence.toFixed(2),
      reconciliation,
      approvableIfPoConfirmed,
      approvableIfDuplicateConfirmed,
      approvalBlockedReason,
    };

    return { output, matchedPO, stages };
  }
}

export interface PipelineOptions {
  stepDelayMs?: number;
  source: 'upload' | 'sample';
  sampleId?: string;
  workspace?: WorkspaceId;
  now?: number | (() => number);
  signal?: AbortSignal;
  onUpdate: (run: Run) => void;
}

function resolveNow(nowOpt?: number | (() => number)): number {
  if (typeof nowOpt === 'function') return nowOpt();
  if (typeof nowOpt === 'number') return nowOpt;
  return Date.now();
}

export async function runPipeline(file: File, opts: PipelineOptions): Promise<Run> {
  const delay = opts.stepDelayMs ?? 0;
  const workspace: WorkspaceId = opts.workspace ?? store.getActiveWorkspace();
  const safeFileName = (file.name || 'unnamed_invoice.pdf').replace(/[\x00-\x1f\x7f]/g, '').trim() || 'unnamed_invoice.pdf';
  const startedAt = resolveNow(opts.now);

  const run: Run = {
    id: 'RUN-' + startedAt.toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase(),
    invoiceKey: '',
    revision: 1,
    workspace,
    fileName: safeFileName,
    fileSize: file.size,
    fileHash: '',
    source: opts.source,
    sampleId: opts.sampleId,
    startedAt,
    status: 'running',
    stages: STAGE_DEFS.map((s) => ({ ...s, status: 'pending' as StageStatus, logs: [] })),
    auditTrail: [],
    poCommitted: null,
  };

  store.beginRun(run.id);

  try {
    const reasons: Reason[] = [];
    let floor: Decision = 'APPROVED';
    let owner = 'AP Team';
    let nextAction = '';
    let confidence = 1;
    let inv: ExtractedInvoice | undefined;

    const push = () => {
      const snap = structuredClone(run);
      store.upsertRun(snap, workspace);
      opts.onUpdate(snap);
    };
    const stage = (id: StageId) => run.stages.find((s) => s.id === id)!;
    const log = (s: StageResult, level: 'info' | 'ok' | 'warn' | 'error', text: string) => {
      s.logs.push({ level, text });
      push();
    };
    const raise = (d: Decision, r: Reason, meta?: { owner: string; nextAction: string }) => {
      reasons.push(r);
      if (RANK[d] >= RANK[floor]) {
        if (RANK[d] > RANK[floor]) floor = d;
        if (meta) {
          owner = meta.owner;
          nextAction = meta.nextAction;
        }
      }
    };

    let sleptDuringStage = 0;
    const pause = async (ms: number) => {
      if (delay <= 0 || ms <= 0) return;
      const t0 = performance.now();
      await sleep(ms);
      sleptDuringStage += performance.now() - t0;
    };

    async function step(id: StageId, fn: (s: StageResult) => Promise<StageStatus | void>) {
      const s = stage(id);
      s.status = 'running';
      s.startedAt = performance.now();
      sleptDuringStage = 0;
      push();
      if (delay > 0) await sleep(Math.round(delay * 0.35));
      const computeStart = performance.now();
      let status: StageStatus = 'pass';
      try {
        status = (await fn(s)) ?? 'pass';
      } catch (e) {
        status = 'fail';
        log(s, 'error', `Unhandled error: ${(e as Error).message}`);
        raise(
          'REVIEW',
          { code: 'SYSTEM_ERROR', severity: 'block', text: `Processing error in "${s.name}": ${(e as Error).message}` },
          { owner: 'AP Engineering / Operations', nextAction: 'Inspect the document format and retry processing.' },
        );
      }
      const computeDuration = Math.max(1, Math.round(performance.now() - computeStart - sleptDuringStage));
      if (delay > 0) await sleep(Math.round(delay * 0.35));
      s.status = status;
      s.durationMs = computeDuration;
      push();
      return status;
    }

    const skipRest = (from: StageId, why: string) => {
      let hit = false;
      for (const s of run.stages) {
        if (s.id === from) hit = true;
        if (hit && s.status === 'pending' && s.id !== 'decide') {
          s.status = 'skipped';
          s.summary = why;
        }
      }
      push();
    };

    push();
    let buf: ArrayBuffer;

    // 1. INGEST ─────────────────────────────────────────────────────────────
    const ingest = await step('ingest', async (s) => {
      log(s, 'info', `Received "${safeFileName}" (${(file.size / 1024).toFixed(1)} KB)`);
      if (file.size === 0) {
        log(s, 'error', 'Uploaded file is empty (0 bytes)');
        raise(
          'REJECTED',
          { code: 'EMPTY_FILE', severity: 'block', text: 'The uploaded attachment is empty (0 bytes).' },
          { owner: 'AP Inbox', nextAction: 'Ask the vendor to resend a valid non-empty PDF invoice.' },
        );
        s.summary = 'Empty file';
        return 'fail';
      }
      if (file.size > RULES.maxFileSizeBytes) {
        const mb = (file.size / (1024 * 1024)).toFixed(1);
        const maxMb = Math.round(RULES.maxFileSizeBytes / (1024 * 1024));
        log(s, 'error', `File size ${mb} MB exceeds intake limit (${maxMb} MB)`);
        raise(
          'REJECTED',
          { code: 'FILE_TOO_LARGE', severity: 'block', text: `Attachment size (${mb} MB) exceeds the ${maxMb} MB intake boundary.` },
          { owner: 'AP Inbox', nextAction: 'Request a standard compressed PDF invoice from the vendor.' },
        );
        s.summary = 'Exceeds size limit';
        return 'fail';
      }
      buf = await file.arrayBuffer();
      const head = new TextDecoder().decode(buf.slice(0, 5));
      if (head !== '%PDF-') {
        log(s, 'error', `File signature is "${head.replace(/[^\x20-\x7e]/g, '?')}", not a PDF`);
        raise(
          'REJECTED',
          { code: 'NOT_PDF', severity: 'block', text: 'The attachment is not a PDF. Ask the vendor to resend the invoice as a PDF.' },
          { owner: 'AP Inbox', nextAction: 'Reply to the vendor asking for a PDF invoice.' },
        );
        s.summary = 'Not a PDF';
        return 'fail';
      }
      run.fileHash = await sha256(buf);
      run.invoiceKey = deriveInvoiceKey(null, null, run.fileHash);
      await pause(Math.min(60, Math.round(delay * 0.15)));
      log(s, 'ok', `Valid PDF · SHA-256 ${run.fileHash.slice(0, 16)}…`);
      const wsState = store.getWorkspace(workspace);
      const sameFile = wsState.ledger.find((l) => l.fileHash && l.fileHash === run.fileHash && l.decision !== 'REJECTED');
      if (sameFile) {
        log(s, 'warn', `This exact file was already processed in ${sameFile.runId}`);
      }
      s.summary = 'PDF fingerprinted';
    });
    if (ingest === 'fail') {
      skipRest('ocr', 'Stopped at ingest');
      return await finishEarly();
    }

    // 2. READ DOCUMENT ──────────────────────────────────────────────────────
    let text = '';
    let pageLines: PdfLineWithPage[] = [];
    let pdfRes: Awaited<ReturnType<typeof extractPdfText>> | undefined;
    const ocr = await step('ocr', async (s) => {
      let res;
      try {
        res = await extractPdfText(buf!, { signal: opts.signal });
        pdfRes = res;
      } catch (err) {
        const faultCode = err instanceof PdfExtractionError ? err.code : 'CORRUPT_PDF';
        const errMsg = (err as Error).message || 'parse error';
        log(s, 'error', `${faultCode}: ${errMsg}`);

        if (faultCode === 'ENCRYPTED_PDF') {
          raise(
            'REJECTED',
            {
              code: 'ENCRYPTED_PDF',
              severity: 'block',
              text: 'The PDF is password-protected or encrypted and cannot be read without decryption credentials.',
            },
            {
              owner: 'AP Inbox',
              nextAction: 'Ask the vendor to export and resend an unencrypted PDF invoice.',
            },
          );
          s.summary = 'Encrypted PDF';
        } else if (faultCode === 'PDF_PAGE_LIMIT_EXCEEDED') {
          raise(
            'HOLD',
            {
              code: 'PDF_PAGE_LIMIT_EXCEEDED',
              severity: 'block',
              text: errMsg,
            },
            {
              owner: 'AP Operations',
              nextAction: `Split the batch PDF into individual invoices or request an invoice document within the ${RULES.maxPdfPages}-page intake limit.`,
            },
          );
          s.summary = 'Exceeds page limit';
        } else if (faultCode === 'PDF_TEXT_LIMIT_EXCEEDED') {
          raise(
            'HOLD',
            {
              code: 'PDF_TEXT_LIMIT_EXCEEDED',
              severity: 'block',
              text: errMsg,
            },
            {
              owner: 'AP Operations',
              nextAction: 'Inspect the document manually; extracted text volume exceeds the 200,000-character safety limit.',
            },
          );
          s.summary = 'Exceeds text limit';
        } else if (faultCode === 'PDF_PARSE_TIMEOUT') {
          raise(
            'HOLD',
            {
              code: 'PDF_PARSE_TIMEOUT',
              severity: 'block',
              text: errMsg,
            },
            {
              owner: 'AP Operations',
              nextAction: 'Retry with a simplified PDF export; parsing exceeded the 15-second timeout limit.',
            },
          );
          s.summary = 'Parse timed out';
        } else if (faultCode === 'RUN_CANCELLED') {
          raise(
            'HOLD',
            {
              code: 'RUN_CANCELLED',
              severity: 'block',
              text: errMsg,
            },
            {
              owner: 'AP Team',
              nextAction: 'Re-run the invoice when ready; parsing was cancelled before completion.',
            },
          );
          s.summary = 'Cancelled';
        } else {
          raise(
            'REJECTED',
            {
              code: 'CORRUPT_PDF',
              severity: 'block',
              text: 'The file has a PDF header, but its internal PDF structure is corrupted or unreadable and cannot be parsed.',
            },
            {
              owner: 'AP Inbox',
              nextAction: 'Ask the vendor to export a fresh, unencrypted PDF invoice and resend.',
            },
          );
          s.summary = 'Corrupt or unreadable PDF';
        }
        confidence = 0;
        return 'fail';
      }
      text = res.text;
      pageLines = res.pageLines;
      const nonWhitespaceChars = text.replace(/\s/g, '').length;
      log(s, 'info', `${res.pages} page(s) parsed · ${res.lines.length} text lines · ${nonWhitespaceChars} non-whitespace character(s)`);
      if (nonWhitespaceChars < RULES.minTextChars) {
        log(
          s,
          'error',
          res.hasImages
            ? `Not enough readable text was found (${nonWhitespaceChars} character(s); minimum ${RULES.minTextChars} required) and page contains embedded image(s).`
            : `Not enough readable text was found (${nonWhitespaceChars} character(s); minimum ${RULES.minTextChars} required).`,
        );
        log(s, 'warn', 'Not guessing fields or amounts. Routing to manual review and field entry (no OCR engine is bundled).');
        raise(
          'REVIEW',
          {
            code: 'SCANNED_NO_TEXT',
            severity: 'block',
            text: `Not enough readable text was found in this PDF (${nonWhitespaceChars} non-whitespace character(s); minimum ${RULES.minTextChars} required). Automated extraction cannot safely verify fields without a readable text layer.`,
          },
          {
            owner: 'AP Data Entry queue',
            nextAction: 'Inspect the PDF preview and manually enter the invoice fields and line items below, then revalidate all controls.',
          },
        );
        confidence = 0;
        s.summary = `Not enough readable text (${nonWhitespaceChars} chars)`;
        return 'fail';
      }
      if (res.unreadablePages.length > 0) {
        for (const pe of res.pageEvidence) {
          if (pe.unreadableOrScannedPage && pe.warning) {
            log(s, 'warn', pe.warning);
          }
        }
        log(
          s,
          'warn',
          `${res.unreadablePages.length} of ${res.pages} page(s) (${res.unreadablePages.map((p) => `p.${p}`).join(', ')}) lack a readable text layer — flagging for multi-page manual verification`,
        );
        await pause(Math.min(60, Math.round(delay * 0.15)));
        s.summary = `${res.lines.length} lines · p.${res.unreadablePages.join(',')} unreadable`;
        return 'warn';
      }
      await pause(Math.min(60, Math.round(delay * 0.15)));
      log(s, 'ok', `Readable text layer found across all ${res.pages} page(s)`);
      s.summary = `${res.lines.length} lines of text`;
    });
    if (ocr === 'fail') {
      skipRest('extract', 'Stopped at document read');
      return await finishEarly();
    }

    // 3. EXTRACT ────────────────────────────────────────────────────────────
    await step('extract', async (s) => {
      inv = parseInvoice(text, pageLines, {
        pages: pdfRes?.pages,
        pageEvidence: pdfRes?.pageEvidence,
        unreadablePages: pdfRes?.unreadablePages,
      });
      run.extracted = structuredClone(inv);
      run.originalExtracted = structuredClone(inv);
      run.invoiceKey = deriveInvoiceKey(inv.vendorId, inv.invoiceNumber.value, run.fileHash);
      if (inv.documentType && inv.documentType !== 'PAYABLE_INVOICE') {
        log(
          s,
          'warn',
          `Document type classified as ${inv.documentType.replace(/_/g, ' ')}${inv.documentTypeEvidence ? ` ("${inv.documentTypeEvidence}")` : ''}`,
        );
      }
      const fmt = (n: number) => fmtMoney(n, inv?.currency ?? 'USD');
      const f = async (label: string, v: { value: unknown; confidence: number; page?: number }, formatFn?: (x: never) => string) => {
        if (v.value == null) log(s, 'warn', `${label}: not found`);
        else {
          const pageSuffix = v.page ? ` [p.${v.page}]` : '';
          log(s, 'ok', `${label}: ${formatFn ? formatFn(v.value as never) : String(v.value)}  (${Math.round(v.confidence * 100)}% rule-match)${pageSuffix}`);
        }
        await pause(Math.min(55, Math.round(delay * 0.12)));
      };
      await f('Vendor', inv.vendorName);
      if (inv.vendorMatchType === 'candidate' && inv.vendorCandidateName) {
        log(
          s,
          'warn',
          `Source issuer "${inv.extractedIssuerName ?? inv.vendorName.value}" differs from candidate master supplier "${inv.vendorCandidateName}" (${inv.vendorCandidateId}) — requires review`,
        );
      } else if (inv.extractedIssuerName && inv.vendorName.value && inv.extractedIssuerName !== inv.vendorName.value) {
        log(s, 'info', `Source issuer "${inv.extractedIssuerName}" mapped via approved alias to "${inv.vendorName.value}"`);
      }
      await f('Invoice #', inv.invoiceNumber);
      await f('Invoice date', inv.invoiceDate);
      await f('PO reference', inv.poNumber);
      if (inv.fieldConflicts && inv.fieldConflicts.length > 0) {
        for (const c of inv.fieldConflicts) {
          log(
            s,
            'warn',
            `Conflicting ${c.field} candidates detected: ${c.candidates.map((cand) => `"${cand.value}" [p.${cand.page}]`).join(' vs. ')}`,
          );
        }
      }
      log(s, 'info', `Line items: ${inv.lineItems.length} · Currency: ${inv.currency}`);
      await pause(Math.min(55, Math.round(delay * 0.12)));
      await f('Subtotal', inv.subtotal, fmt);
      if (inv.taxInclusive) log(s, 'info', 'Tax: included in total (tax-inclusive invoice)');
      else await f('Tax', inv.tax, fmt);
      await f('Total', inv.total, fmt);
      const found = [inv.vendorName, inv.invoiceNumber, inv.invoiceDate, inv.total].filter((x) => x.value != null);
      confidence = found.length ? found.reduce((a, b) => a + b.confidence, 0) / 4 : 0;
      s.summary = `${found.length}/4 key fields · ${Math.round(confidence * 100)}% rule-match`;
      const hasConflictsOrNonPayable =
        Boolean(inv.fieldConflicts?.length) || (inv.documentType && inv.documentType !== 'PAYABLE_INVOICE');
      return found.length === 4 && inv.vendorMatchType !== 'candidate' && !(inv.malformedAmounts?.length) && !hasConflictsOrNonPayable
        ? 'pass'
        : 'warn';
    });

    // 4–8. Preview evaluation stages step-by-step for UI timeline animation
    const evalStageOrder: EvalStageId[] = ['validate', 'vendor', 'duplicate', 'po', 'amount'];
    const previewState = store.getWorkspace(workspace);
    const previewEval = evaluateInvoice({
      extracted: inv!,
      pos: previewState.pos,
      ledger: previewState.ledger,
      runs: previewState.runs,
      runId: run.id,
      fileHash: run.fileHash,
      invoiceKey: run.invoiceKey,
      baseConfidence: confidence,
      now: resolveNow(opts.now),
    });

    for (const stId of evalStageOrder) {
      const stageEval = previewEval.stages[stId];
      if (stageEval.status === 'skipped') {
        const s = stage(stId);
        s.status = 'skipped';
        s.summary = stageEval.summary;
        push();
        continue;
      }
      await step(stId, async (s) => {
        for (let i = 0; i < stageEval.logs.length; i++) {
          s.logs.push(stageEval.logs[i]);
          push();
          if (i < stageEval.logs.length - 1) {
            await pause(Math.min(75, Math.round(delay * 0.18)));
          }
        }
        s.summary = stageEval.summary;
        push();
        return stageEval.status;
      });
    }

    // 9. DECIDE & ATOMIC COMMITMENT ─────────────────────────────────────────
    const decideStage = stage('decide');
    decideStage.status = 'running';
    decideStage.startedAt = performance.now();
    push();
    if (delay > 0) await sleep(Math.round(delay * 0.5));
    const decideComputeStart = performance.now();

    const committedRun = await store.commitPipelineRun({
      run,
      workspace,
      baseConfidence: confidence,
      now: resolveNow(opts.now),
      decideDurationMs: Math.max(1, Math.round(performance.now() - decideComputeStart)),
    });

    opts.onUpdate(committedRun);
    return committedRun;

    async function finishEarly(): Promise<Run> {
      await step('decide', async (s) => {
        const d = floor;
        const headline =
          d === 'REVIEW'
            ? `Needs human review: ${reasons.find((r) => r.severity !== 'info')?.code.replace(/_/g, ' ').toLowerCase()}`
            : d === 'HOLD'
              ? `On hold: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`
              : `Rejected: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`;
        const blockingCodes = reasons.map((r) => r.code).join(', ');
        run.output = {
          decision: d,
          headline,
          reasons,
          nextAction,
          owner,
          matchedPO: null,
          poMatchMethod: 'none',
          confidence: +confidence.toFixed(2),
          reconciliation: null,
          approvableIfPoConfirmed: false,
          approvalBlockedReason: `Direct approval is blocked by policy (${blockingCodes || 'INGEST_FAILURE'}). Key in or re-upload valid invoice data before re-evaluating.`,
        };
        run.originalOutput = structuredClone(run.output);
        log(s, d === 'REVIEW' ? 'warn' : 'error', `Decision: ${d}`);
        reasons.forEach((r) => log(s, r.severity === 'block' ? 'error' : r.severity === 'warn' ? 'warn' : 'info', r.text));
        s.summary = d;
        return d === 'REVIEW' ? 'warn' : 'fail';
      });
      const finishTs = resolveNow(opts.now);
      run.status = 'done';
      run.finishedAt = finishTs;
      const detailedEarlyReason = run.output!.reasons.length
        ? `${run.output!.headline} — ${run.output!.reasons.map((r) => r.text).join(' ')}`
        : run.output!.headline;
      run.auditTrail = [
        {
          id: `AUD-${finishTs.toString(36).toUpperCase()}-1`,
          timestamp: finishTs,
          actor: 'System Pipeline (PS1-RULES-v1.1)',
          action: 'EVALUATION',
          decisionBefore: null,
          decisionAfter: run.output!.decision,
          reason: detailedEarlyReason,
        },
      ];
      push();
      return structuredClone(run);
    }
  } finally {
    store.endRun(run.id);
  }
}
