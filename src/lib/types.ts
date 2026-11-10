export type Decision = 'APPROVED' | 'REVIEW' | 'HOLD' | 'REJECTED';

export type StageStatus = 'pending' | 'running' | 'pass' | 'warn' | 'fail' | 'skipped';

export type WorkspaceId = 'primary' | 'suite';

export interface StageLog {
  level: 'info' | 'ok' | 'warn' | 'error';
  text: string;
}

export interface StageResult {
  id: string;
  name: string;
  description: string;
  status: StageStatus;
  startedAt?: number;
  durationMs?: number;
  logs: StageLog[];
  summary?: string;
}

export interface LineItem {
  description: string;
  qty: number;
  unitPrice: number;
  amount: number;
  page?: number;
  source?: string;
}

export interface ExtractedField<T> {
  value: T | null;
  confidence: number; // 0..1
  source?: string; // the raw line we pulled it from
  page?: number; // 1-indexed PDF page number when known
}

export interface PdfPageEvidence {
  page: number;
  lineCount: number;
  nonWhitespaceChars: number;
  hasImages: boolean;
  imageCount: number;
  largeImageDetected: boolean;
  unreadableOrScannedPage: boolean;
  warning?: string;
}

export type DocumentType =
  | 'PAYABLE_INVOICE'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'PRO_FORMA'
  | 'STATEMENT'
  | 'QUOTATION'
  | 'PURCHASE_ORDER'
  | 'RECEIPT';

export interface FieldCandidate<T = string> {
  value: T;
  normalized: string;
  normalizedValue?: string;
  raw?: string;
  source: string;
  page?: number;
  label?: string;
}

export type ConflictFieldId =
  | 'invoiceNumber'
  | 'poNumber'
  | 'total'
  | 'invoiceDate'
  | 'currency'
  | 'vendorName';

export interface FieldConflict {
  field: ConflictFieldId;
  label?: string;
  summary?: string;
  code:
    | 'CONFLICTING_INVOICE_NUMBER'
    | 'CONFLICTING_PO_NUMBER'
    | 'CONFLICTING_TOTAL'
    | 'CONFLICTING_DATE'
    | 'CONFLICTING_CURRENCY'
    | 'AMBIGUOUS_VENDOR';
  candidates: FieldCandidate[];
  resolvedByReviewer?: boolean;
  resolvedValue?: string;
}

export interface ExtractedInvoice {
  documentType?: DocumentType;
  documentTypeConfidence?: number;
  documentTypeEvidence?: string | null;
  documentTypePage?: number | null;
  vendorName: ExtractedField<string>;
  extractedIssuerName?: string | null;
  vendorId: string | null;
  vendorMatchType?: 'exact' | 'alias' | 'candidate' | 'ambiguous' | 'unmatched' | 'manual';
  vendorCandidateId?: string | null;
  vendorCandidateName?: string | null;
  vendorAmbiguous?: boolean;
  vendorCandidates?: string[];
  invoiceNumber: ExtractedField<string>;
  normalizedInvoiceNumber?: string | null;
  invoiceDate: ExtractedField<string>;
  invalidDateRaw?: string | null;
  dateAmbiguous?: boolean;
  dueDate?: ExtractedField<string> | null;
  poNumber: ExtractedField<string>;
  referencedPoNumbers?: string[];
  subtotal: ExtractedField<number>;
  tax: ExtractedField<number>;
  taxRatePct?: number | null;
  total: ExtractedField<number>;
  currency: string;
  currencyEvidence?: string;
  currencyPage?: number;
  taxInclusive: boolean;
  lineItems: LineItem[];
  invalidAmounts?: string[];
  malformedAmounts?: string[];
  fieldConflicts?: FieldConflict[];
  possibleDuplicateConfirmed?: boolean;
  pageCount?: number;
  pageReadability?: PdfPageEvidence[];
  unreadablePages?: number[];
  unreadablePagesVerified?: boolean;
  rawText: string;
}

export interface Vendor {
  id: string;
  name: string;
  aliases: string[];
  status: 'approved' | 'blocked';
  paymentTerms: string;
}

export interface PurchaseOrder {
  poNumber: string;
  vendorId: string;
  description: string;
  keywords: string[];
  amount: number;
  billedToDate: number;
  status: 'open' | 'closed';
  owner: string;
}

export interface LedgerEntry {
  vendorId: string;
  invoiceNumber: string;
  normalizedNumber: string;
  invoiceKey?: string;
  revision?: number;
  supersededByRunId?: string | null;
  amount: number;
  date: string | null;
  poNumber: string | null;
  fileHash?: string;
  runId: string;
  decision: Decision;
  processedAt: number;
}

export interface Reason {
  code: string;
  severity: 'info' | 'warn' | 'block';
  text: string;
}

export interface ReconciliationSnapshot {
  poNumber: string;
  poAuthorized: number;
  billedBefore: number;
  invoiceAmount: number;
  remainingBefore: number;
  toleranceApplied: number;
  proposedBilledAfter: number;
  billedAfter: number;
  committed: boolean;
  ruleVersion: string;
  evaluatedAt: number;
}

export interface InvoiceCorrections {
  vendorId?: string | null;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  poNumber?: string | null;
  confirmedPoNumber?: string | null;
  currency?: string;
  subtotal?: number | null;
  tax?: number | null;
  total?: number | null;
  taxInclusive?: boolean;
  lineItems?: LineItem[];
  unreadablePagesVerified?: boolean;
  possibleDuplicateConfirmed?: boolean;
  conflictsAttested?: boolean;
  conflictResolutions?: Partial<Record<ConflictFieldId, string>>;
  reviewerIdentity?: string;
  demoAutofillUsed?: boolean;
  demoSimulationUsed?: boolean;
  note?: string;
}

export interface AuditEvent {
  id: string;
  type?: 'EXTRACTION' | 'EVALUATION' | 'CORRECTION' | 'RESOLUTION';
  timestamp: number;
  actor: string;
  action: 'EXTRACTION' | 'EVALUATION' | 'CORRECTION' | 'RESOLUTION' | string;
  reason: string;
  provenance?: 'manual_entry' | 'demo_autofill' | 'demo_simulation' | 'system' | 'reviewer_resolution';
  revision?: number;
  decision?: Decision;
  decisionBefore?: Decision | null;
  decisionAfter?: Decision;
  confirmedPO?: string | null;
  corrections?: Partial<InvoiceCorrections>;
  changes?: Partial<InvoiceCorrections>;
  reconciliation?: ReconciliationSnapshot | null;
}

export interface RunOutput {
  decision: Decision;
  headline: string;
  reasons: Reason[];
  nextAction: string;
  owner: string;
  matchedPO: string | null;
  poMatchMethod: 'explicit' | 'inferred' | 'confirmed' | 'none';
  confidence: number;
  reconciliation?: ReconciliationSnapshot | null;
  approvableIfPoConfirmed?: boolean;
  approvableIfDuplicateConfirmed?: boolean;
  approvalBlockedReason?: string | null;
}

export interface Run {
  id: string;
  invoiceKey?: string;
  revision?: number;
  supersedesRunId?: string;
  supersededByRunId?: string | null;
  workspace?: WorkspaceId;
  fileName: string;
  fileSize: number;
  fileHash: string;
  source: 'upload' | 'sample';
  sampleId?: string;
  startedAt: number;
  finishedAt?: number;
  stages: StageResult[];
  extracted?: ExtractedInvoice;
  originalExtracted?: ExtractedInvoice;
  corrections?: InvoiceCorrections;
  output?: RunOutput;
  originalOutput?: RunOutput;
  auditTrail?: AuditEvent[];
  poCommitted?: { poNumber: string; amount: number } | boolean | null;
  status: 'running' | 'done' | 'error';
}
