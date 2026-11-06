import './polyfills';
import type { ExtractedField, ExtractedInvoice, LineItem } from './types';
import { VENDORS } from './referenceData';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      // Run pdf.js's worker in the main thread (single-file build friendly).
      const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
      (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = worker;
      return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
    })();
  }
  return pdfjsPromise;
}

export interface PdfText {
  pages: number;
  lines: string[];
  text: string;
  hasImages: boolean;
}

/** Extracts machine-readable text from a PDF, reconstructing lines by y-position. */
export async function extractPdfText(buf: ArrayBuffer): Promise<PdfText> {
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
  const lines: string[] = [];
  let hasImages = false;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 3) * 3;
      const x = item.transform[4];
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y)!.push({ x, s: item.str.trim() });
    }
    [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .forEach(([, items]) => {
        lines.push(
          items
            .sort((a, b) => a.x - b.x)
            .map((i) => i.s)
            .join('  '),
        );
      });
    try {
      const ops = await page.getOperatorList();
      if (ops.fnArray.includes(pdfjs.OPS.paintImageXObject)) hasImages = true;
    } catch {
      /* ignore */
    }
  }
  return { pages: doc.numPages, lines, text: lines.join('\n'), hasImages };
}

// ── Parsing helpers ─────────────────────────────────────────────────────────
const money = (s: string) => parseFloat(s.replace(/[^0-9.\-]/g, ''));
const MONEY = String.raw`\$?\s*(-?[\d,]+\.\d{2})`;

export const normalizeInvoiceNo = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^INV(?=\d)/, '');

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function findLine(lines: string[], re: RegExp, pick: 'first' | 'last' = 'first') {
  const hits = lines.map((l) => ({ l, m: l.match(re) })).filter((h) => h.m);
  if (!hits.length) return null;
  return pick === 'first' ? hits[0] : hits[hits.length - 1];
}

function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const d = new Date(s);
  if (!isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return null;
}

export function matchVendor(text: string): { id: string | null; name: string | null; confidence: number; line?: string } {
  const lines = text.split('\n');
  const t = norm(text);
  for (const v of VENDORS) {
    if (t.includes(norm(v.name))) {
      return { id: v.id, name: v.name, confidence: 0.98, line: lines.find((l) => norm(l).includes(norm(v.name))) };
    }
  }
  for (const v of VENDORS) {
    for (const a of v.aliases) {
      if (t.includes(a)) return { id: v.id, name: v.name, confidence: 0.8, line: lines.find((l) => norm(l).includes(a)) };
    }
  }
  // Unknown vendor → fall back to the first non-"invoice" line as the letterhead
  const first = lines.find((l) => l.trim() && !/invoice/i.test(l));
  return { id: null, name: first?.trim() ?? null, confidence: first ? 0.45 : 0, line: first };
}

export function parseInvoice(text: string): ExtractedInvoice {
  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const field = <T,>(value: T | null, confidence: number, source?: string): ExtractedField<T> => ({ value, confidence: value == null ? 0 : confidence, source });

  // Vendor
  const v = matchVendor(lines.join('\n'));

  // Invoice number
  const inv = findLine(lines, /invoice\s*(?:number|num|no\.?|#)\s*[:#]?\s*([A-Z0-9][A-Z0-9\- /]{1,24})/i);
  const invoiceNumber = inv ? field(inv.m![1].trim().replace(/\s+date.*$/i, ''), 0.95, inv.l) : field<string>(null, 0);

  // Date
  const dt = findLine(lines, /(?:invoice\s*)?date(?:\s*of\s*issue)?\s*[:]?\s*([A-Za-z0-9,\/\- ]{6,})/i);
  const dateVal = dt ? parseDate(dt.m![1]) : null;
  const invoiceDate = field(dateVal, 0.92, dt?.l);

  // PO reference — explicit formats
  const po = findLine(lines, /\b(?:P\.?O\.?|purchase\s*order)(?!\s*box)\s*(?:number|no\.?|#|ref\.?)?\s*[:#]?\s*(?:PO[-\s]?)?(\d{4,6})\b/i);
  const poNumber = po ? field(`PO-${po.m![1]}`, 0.95, po.l) : field<string>(null, 0);

  // Amounts
  const sub = findLine(lines, new RegExp(String.raw`sub[\s-]?total\s*[:]?\s*` + MONEY, 'i'));
  const tax = findLine(lines, new RegExp(String.raw`\b(?:sales\s*)?(?:tax|vat|gst)\b[^$\d]*(?:\d+(?:\.\d+)?%\s*)?[^$\d]*` + MONEY, 'i'));
  const tot = findLine(
    lines,
    new RegExp(String.raw`(?<!sub[\s-]?)(?:total\s*(?:due|amount|payable)?|amount\s*due|balance\s*due)(?:\s*\([^)]*\))?\s*[:]?\s*(?:USD\s*)?` + MONEY, 'i'),
    'last',
  );

  const taxInclusive = /incl(?:\.|uding|usive)?\s*(?:of\s*)?(?:\d+%\s*)?(?:sales\s*)?tax/i.test(text);

  // Line items: "<desc> <qty> <unit> <amount>"
  const lineItems: LineItem[] = [];
  const LI = new RegExp(String.raw`^(.{3,}?)\s+(\d{1,5})\s+` + MONEY + String.raw`\s+` + MONEY + '$');
  for (const l of lines) {
    const m = l.match(LI);
    if (m && !/total|tax|subtotal/i.test(m[1])) {
      lineItems.push({ description: m[1].trim(), qty: +m[2], unitPrice: money(m[3]), amount: money(m[4]) });
    }
  }

  return {
    vendorName: field(v.name, v.confidence, v.line),
    vendorId: v.id,
    invoiceNumber,
    invoiceDate,
    poNumber,
    subtotal: sub ? field(money(sub.m![1]), 0.93, sub.l) : field<number>(null, 0),
    tax: tax && !/incl/i.test(tax.l) ? field(money(tax.m![1]), 0.9, tax.l) : field<number>(null, 0),
    total: tot ? field(money(tot.m![1]), 0.95, tot.l) : field<number>(null, 0),
    currency: /€|EUR/.test(text) ? 'EUR' : 'USD',
    taxInclusive,
    lineItems,
    rawText: text,
  };
}

export async function sha256(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
