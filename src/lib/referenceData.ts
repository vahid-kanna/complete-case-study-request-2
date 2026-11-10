import type { LedgerEntry, PurchaseOrder, Vendor } from './types';

// ── Vendor master (what procurement has approved) ───────────────────────────
export const VENDORS: Vendor[] = [
  { id: 'V-1001', name: 'Acme Office Supplies Inc.', aliases: ['acme office supplies', 'acme office'], status: 'approved', paymentTerms: 'Net 30' },
  { id: 'V-1002', name: 'Northwind Logistics LLC', aliases: ['northwind logistics', 'northwind'], status: 'approved', paymentTerms: 'Net 45' },
  { id: 'V-1003', name: 'Brightline IT Services', aliases: ['brightline it', 'brightline'], status: 'approved', paymentTerms: 'Net 30' },
  { id: 'V-1004', name: 'Global Steel Corp.', aliases: ['global steel corporation', 'global steel'], status: 'approved', paymentTerms: 'Net 60' },
  { id: 'V-1005', name: 'Coastal Catering Co.', aliases: ['coastal catering'], status: 'approved', paymentTerms: 'Net 15' },
  { id: 'V-1006', name: 'Pinnacle Consulting Group', aliases: ['pinnacle consulting'], status: 'blocked', paymentTerms: 'Net 30' },
];

// ── Purchase orders (the "spreadsheet" AP matches against) ──────────────────
export const SEED_POS: PurchaseOrder[] = [
  { poNumber: 'PO-4501', vendorId: 'V-1001', description: 'Q1 office consumables & ergonomic chairs', keywords: ['paper', 'toner', 'chair', 'office'], amount: 4536.0, billedToDate: 0, status: 'open', owner: 'Priya Shah (Facilities)' },
  { poNumber: 'PO-4502', vendorId: 'V-1002', description: 'Inbound freight — March consolidation', keywords: ['freight', 'pallet', 'shipping', 'fuel'], amount: 12000.0, billedToDate: 0, status: 'open', owner: 'Marcus Lee (Supply Chain)' },
  { poNumber: 'PO-4503', vendorId: 'V-1003', description: 'Laptop refresh — 10x developer laptops', keywords: ['laptop', 'refresh', 'imaging', 'device'], amount: 18920.0, billedToDate: 0, status: 'open', owner: 'Dana Ortiz (IT)' },
  { poNumber: 'PO-4507', vendorId: 'V-1003', description: 'Managed helpdesk retainer — Q1', keywords: ['helpdesk', 'retainer', 'support', 'managed'], amount: 9000.0, billedToDate: 0, status: 'open', owner: 'Dana Ortiz (IT)' },
  { poNumber: 'PO-4504', vendorId: 'V-1004', description: 'Structural steel beams — Plant 2 expansion', keywords: ['steel', 'beam', 'shipment', 'structural'], amount: 50000.0, billedToDate: 30000.0, status: 'open', owner: 'Ken Watanabe (Ops)' },
  { poNumber: 'PO-4505', vendorId: 'V-1005', description: 'All-hands offsite catering', keywords: ['catering', 'lunch', 'event'], amount: 2850.0, billedToDate: 0, status: 'open', owner: 'Priya Shah (Facilities)' },
  { poNumber: 'PO-4506', vendorId: 'V-1002', description: 'February freight (closed)', keywords: ['freight'], amount: 9800.0, billedToDate: 9800.0, status: 'closed', owner: 'Marcus Lee (Supply Chain)' },
];

// ── Invoice ledger — previously processed invoices (for dupe detection) ─────
export const SEED_LEDGER: LedgerEntry[] = [
  {
    vendorId: 'V-1004',
    invoiceNumber: 'GS-7781',
    normalizedNumber: 'GS7781',
    invoiceKey: 'V-1004:GS7781',
    revision: 1,
    amount: 30000,
    date: '2026-02-10',
    poNumber: 'PO-4504',
    runId: 'historical',
    decision: 'APPROVED',
    processedAt: Date.parse('2026-02-11'),
  },
  {
    vendorId: 'V-1002',
    invoiceNumber: 'NW-88213',
    normalizedNumber: 'NW88213',
    invoiceKey: 'V-1002:NW88213',
    revision: 1,
    amount: 9800,
    date: '2026-02-27',
    poNumber: 'PO-4506',
    runId: 'historical',
    decision: 'APPROVED',
    processedAt: Date.parse('2026-02-28'),
  },
];

export const RULE_VERSION = 'PS1-RULES-v1.1';

// ── Business rules (single place, shown in the UI) ──────────────────────────
export const RULES = {
  ruleVersion: RULE_VERSION,
  priceTolerancePct: 0.02, // 2%
  priceToleranceAbs: 500, // ...or $500, whichever is lower
  mathRoundingToleranceCents: 1, // 1-cent ($0.01) arithmetic rounding tolerance
  minTextChars: 40, // below this the PDF is treated as scanned / image-only
  minFieldConfidence: 0.6,
  maxInvoiceAgeDays: 120,
  maxFutureDays: 7,
  duplicateWindowDays: 45,
  poInferenceMinScore: 0.6,
  poInferenceMinMargin: 0.2,
  poAmountWeight: 0.6,
  poKeywordWeight: 0.4,
  maxFileSizeBytes: 15 * 1024 * 1024, // 15 MB intake boundary
  maxPdfPages: 25, // Maximum PDF page count parsed per document
  maxExtractedChars: 200_000, // Maximum extracted character budget per document
  maxParseDurationMs: 15_000, // Maximum PDF extraction duration in ms
};

// ── Financial value & precision validation ──────────────────────────────────
export const isValidSignedMoneyValue = (n: unknown): n is number =>
  typeof n === 'number' &&
  Number.isFinite(n) &&
  Math.abs(n) <= 1_000_000_000 &&
  Math.abs(Math.round(n * 100) - n * 100) <= 1e-6;

export const isValidMoneyValue = (n: unknown): n is number =>
  isValidSignedMoneyValue(n) && n >= 0;

export const isValidQuantity = (q: unknown): q is number =>
  typeof q === 'number' &&
  Number.isFinite(q) &&
  q > 0 &&
  q <= 1_000_000 &&
  Math.abs(Math.round(q * 10000) - q * 10000) <= 1e-6;

// ── Safe integer-cents financial arithmetic (fail-closed on NaN/Infinity) ───
export const toCents = (dollars: number): number => {
  if (typeof dollars !== 'number' || !Number.isFinite(dollars)) {
    throw new RangeError(`Invalid monetary value: ${String(dollars)}`);
  }
  return Math.round(dollars * 100);
};

export const toCentsSafe = (dollars: number | null | undefined): number | null => {
  if (dollars == null || !isValidSignedMoneyValue(dollars)) return null;
  return Math.round(dollars * 100);
};

export const fromCents = (cents: number): number => {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) {
    throw new RangeError(`Invalid cents value: ${String(cents)}`);
  }
  return +(Math.round(cents) / 100).toFixed(2);
};

export const centsAdd = (aDollars: number, bDollars: number): number => fromCents(toCents(aDollars) + toCents(bDollars));

export const centsSub = (aDollars: number, bDollars: number): number => fromCents(toCents(aDollars) - toCents(bDollars));

export const toleranceCentsFor = (amountDollars: number): number => {
  const baseCents = Math.max(0, toCents(amountDollars));
  const pctCents = Math.round(baseCents * RULES.priceTolerancePct);
  const absCents = toCents(RULES.priceToleranceAbs);
  return Math.min(pctCents, absCents);
};

export const toleranceFor = (amount: number): number => fromCents(toleranceCentsFor(amount));

const STANDARD_SYMBOL_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD']);

export const fmtMoney = (n: number | null | undefined, currency = 'USD'): string => {
  if (n == null || typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const code = (currency || 'USD').toUpperCase();
  if (STANDARD_SYMBOL_CURRENCIES.has(code)) {
    return n.toLocaleString('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  const formattedNum = n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${code} ${formattedNum}`;
};
