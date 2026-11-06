export type Decision = 'APPROVED' | 'REVIEW' | 'HOLD' | 'REJECTED';

export type StageStatus = 'pending' | 'running' | 'pass' | 'warn' | 'fail' | 'skipped';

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
}

export interface ExtractedField<T> {
  value: T | null;
  confidence: number; // 0..1
  source?: string; // the raw line we pulled it from
}

export interface ExtractedInvoice {
  vendorName: ExtractedField<string>;
  vendorId: string | null;
  invoiceNumber: ExtractedField<string>;
  invoiceDate: ExtractedField<string>;
  poNumber: ExtractedField<string>;
  subtotal: ExtractedField<number>;
  tax: ExtractedField<number>;
  total: ExtractedField<number>;
  currency: string;
  taxInclusive: boolean;
  lineItems: LineItem[];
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

export interface RunOutput {
  decision: Decision;
  headline: string;
  reasons: Reason[];
  nextAction: string;
  owner: string;
  matchedPO: string | null;
  poMatchMethod: 'explicit' | 'inferred' | 'none';
  confidence: number;
}

export interface Run {
  id: string;
  fileName: string;
  fileSize: number;
  fileHash: string;
  source: 'upload' | 'sample';
  sampleId?: string;
  startedAt: number;
  finishedAt?: number;
  stages: StageResult[];
  extracted?: ExtractedInvoice;
  output?: RunOutput;
  status: 'running' | 'done' | 'error';
}
