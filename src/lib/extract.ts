import './polyfills';
import type { ExtractedField, ExtractedInvoice, LineItem, PdfPageEvidence, Vendor } from './types';
import { RULES, VENDORS } from './referenceData';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

export async function getPdfjs() {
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

export interface PdfLineWithPage {
  page: number;
  line: string;
}

export interface PdfText {
  pages: number;
  lines: string[];
  pageLines: PdfLineWithPage[];
  text: string;
  hasImages: boolean;
  pageEvidence: PdfPageEvidence[];
  unreadablePages: number[];
}

export async function destroyPdfLoadingTask(
  doc: unknown,
  loadingTask: { destroy?: () => Promise<void> } | null | undefined,
): Promise<void> {
  try {
    const maybeDoc = doc as { destroy?: () => Promise<void> } | null | undefined;
    if (maybeDoc && typeof maybeDoc.destroy === 'function') {
      await maybeDoc.destroy();
    } else if (loadingTask && typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  } catch {
    /* ignore cleanup errors */
  }
}

/**
 * Extracts machine-readable text and per-page image/readability evidence from a PDF,
 * reconstructing lines by y-position and preserving 1-indexed page numbers.
 */
export async function extractPdfText(buf: ArrayBuffer): Promise<PdfText> {
  const pdfjs = await getPdfjs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buf),
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const lines: string[] = [];
  const pageLines: PdfLineWithPage[] = [];
  const pageEvidence: PdfPageEvidence[] = [];
  let hasImages = false;
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const pageArea = Math.max(1, viewport.width * viewport.height);
      const content = await page.getTextContent();
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5] / 3) * 3;
        const x = item.transform[4];
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y)!.push({ x, s: item.str.trim() });
      }
      const thisPageLines: string[] = [];
      [...rows.entries()]
        .sort((a, b) => b[0] - a[0])
        .forEach(([, items]) => {
          const reconstructed = items
            .sort((a, b) => a.x - b.x)
            .map((i) => i.s)
            .join('  ');
          lines.push(reconstructed);
          thisPageLines.push(reconstructed);
          pageLines.push({ page: p, line: reconstructed });
        });

      const pageNonWhitespaceChars = thisPageLines.join('').replace(/\s/g, '').length;
      let pageHasImages = false;
      let pageImageCount = 0;
      let largeImageDetected = false;

      try {
        const ops = await page.getOperatorList();
        let lastTransform: number[] = [1, 0, 0, 1, 0, 0];
        const transformStack: number[][] = [];
        for (let i = 0; i < ops.fnArray.length; i++) {
          const fn = ops.fnArray[i];
          const args = ops.argsArray[i];
          if (fn === pdfjs.OPS.save) {
            transformStack.push([...lastTransform]);
          } else if (fn === pdfjs.OPS.restore) {
            lastTransform = transformStack.pop() ?? [1, 0, 0, 1, 0, 0];
          } else if (fn === pdfjs.OPS.transform && Array.isArray(args) && args.length >= 4) {
            lastTransform = args.map((n: unknown) => Number(n) || 0);
          } else if (
            fn === pdfjs.OPS.paintImageXObject ||
            (pdfjs.OPS.paintInlineImageXObject && fn === pdfjs.OPS.paintInlineImageXObject)
          ) {
            hasImages = true;
            pageHasImages = true;
            pageImageCount++;
            const w = Math.hypot(lastTransform[0] || 0, lastTransform[1] || 0);
            const h = Math.hypot(lastTransform[2] || 0, lastTransform[3] || 0);
            const renderedArea = w * h;
            const areaRatio = renderedArea / pageArea;
            // Distinguish ordinary small logos/signatures from substantial page scans or table images (>= 18% page area or >= 220x140 pt)
            if (areaRatio >= 0.18 || (w >= 220 && h >= 140)) {
              largeImageDetected = true;
            } else if (renderedArea <= 4 && Array.isArray(args) && args[0] && typeof args[0] === 'object') {
              const inlineObj = args[0] as { width?: number; height?: number };
              if ((inlineObj.width ?? 0) >= 300 && (inlineObj.height ?? 0) >= 200) {
                largeImageDetected = true;
              }
            }
          }
        }
      } catch {
        /* ignore operator list errors */
      }

      // A page is flagged as unreadable/scanned if:
      // 1. It contains an image and has fewer than minTextChars (40) non-whitespace characters (e.g., image-only continuation page), OR
      // 2. It contains a substantial/large image (>= 18% of page area) and sparse text (< 120 chars), OR
      // 3. In a multi-page PDF, the page has almost no machine-readable text (< 20 chars).
      // Normal pages with >= 40 chars of text and only a small logo (!largeImageDetected) are NOT flagged.
      const unreadableOrScannedPage =
        (pageHasImages && pageNonWhitespaceChars < RULES.minTextChars) ||
        (largeImageDetected && pageNonWhitespaceChars < 120) ||
        (doc.numPages > 1 && pageNonWhitespaceChars < 20);

      let warning: string | undefined;
      if (unreadableOrScannedPage) {
        if (pageHasImages && pageNonWhitespaceChars === 0) {
          warning = `Page ${p} is image-only (0 readable characters; ${pageImageCount} embedded image(s)).`;
        } else if (pageHasImages) {
          warning = `Page ${p} contains embedded image content with insufficient readable text (${pageNonWhitespaceChars} character(s)).`;
        } else {
          warning = `Page ${p} contains insufficient machine-readable text (${pageNonWhitespaceChars} character(s)).`;
        }
      }

      pageEvidence.push({
        page: p,
        lineCount: thisPageLines.length,
        nonWhitespaceChars: pageNonWhitespaceChars,
        hasImages: pageHasImages,
        imageCount: pageImageCount,
        largeImageDetected,
        unreadableOrScannedPage,
        ...(warning ? { warning } : {}),
      });
    }
    const unreadablePages = pageEvidence.filter((pe) => pe.unreadableOrScannedPage).map((pe) => pe.page);
    return {
      pages: doc.numPages,
      lines,
      pageLines,
      text: lines.join('\n'),
      hasImages,
      pageEvidence,
      unreadablePages,
    };
  } finally {
    await destroyPdfLoadingTask(doc as unknown as { destroy?: () => Promise<void> }, loadingTask);
  }
}

// ── Parsing & validation helpers ────────────────────────────────────────────
const ISO_CUR_CODES = 'USD|EUR|GBP|CAD|AUD|JPY|CHF|INR|SGD|NZD|MXN|BRL|SEK|NOK|DKK|PLN|HKD|CNY|KRW|ZAR';
const STRIP_CURRENCY_RE = new RegExp(
  String.raw`(?:C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹|\b(?:${ISO_CUR_CODES})\b)`,
  'gi',
);

export interface ParsedMoneyResult {
  value: number | null;
  valid: boolean;
  invalidPrecision: boolean;
  negative: boolean;
  malformedFormat: boolean;
}

/**
 * Validates monetary formatting BEFORE stripping grouping separators or converting to minor units.
 * Supported format: US dot-decimal with optional 3-digit comma thousands grouping (e.g. $1,234.56 or $100.00).
 * Malformed groupings (e.g. $1,00.00, $12,34.56, $1,,000.00) or non-US comma decimals (e.g. 1.234,56 or 100,00)
 * return `malformedFormat: true` and `value: null` so they route to human review rather than being silently coerced.
 */
export const parseMoneyStrict = (s: string): ParsedMoneyResult => {
  const withoutCur = s.replace(STRIP_CURRENCY_RE, '').trim();
  if (!withoutCur || !/\d/.test(withoutCur)) {
    return { value: null, valid: false, invalidPrecision: false, negative: false, malformedFormat: true };
  }

  const minusCount = (withoutCur.match(/-/g) ?? []).length;
  if (minusCount > 1) {
    return { value: null, valid: false, invalidPrecision: false, negative: false, malformedFormat: true };
  }
  const isNegative = withoutCur.startsWith('-') || withoutCur.endsWith('-');
  if (minusCount === 1 && !isNegative) {
    return { value: null, valid: false, invalidPrecision: false, negative: false, malformedFormat: true };
  }

  const unsigned = withoutCur.replace(/^-|-$/g, '').trim();
  if (!unsigned || /[^0-9.,]/.test(unsigned)) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }

  // Reject European/other locale comma-decimal formats (e.g. "1.234,56" or "100,00")
  if (unsigned.includes('.') && unsigned.lastIndexOf(',') > unsigned.lastIndexOf('.')) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }
  if (!unsigned.includes('.') && /,\d{1,4}$/.test(unsigned)) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }

  const dotParts = unsigned.split('.');
  if (dotParts.length > 2) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }

  const [intPart, fracPart] = dotParts;
  if (!intPart) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }

  // Validate integer grouping before removing commas
  if (intPart.includes(',')) {
    if (!/^[1-9]\d{0,2}(?:,\d{3})+$/.test(intPart)) {
      return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
    }
  } else if (!/^(?:0|[1-9]\d*)$/.test(intPart)) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }

  if (fracPart !== undefined) {
    if (!/^\d+$/.test(fracPart) || fracPart.length < 2) {
      return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
    }
    if (fracPart.length > 2) {
      return { value: null, valid: false, invalidPrecision: true, negative: isNegative, malformedFormat: false };
    }
  }

  const normalizedNumeric = (isNegative ? '-' : '') + intPart.replace(/,/g, '') + (fracPart !== undefined ? `.${fracPart}` : '');
  const val = Number(normalizedNumeric);
  if (!Number.isFinite(val)) {
    return { value: null, valid: false, invalidPrecision: false, negative: isNegative, malformedFormat: true };
  }
  const neg = val < 0;
  return {
    value: val,
    valid: !neg,
    invalidPrecision: false,
    negative: neg,
    malformedFormat: false,
  };
};

const MONEY_TOKEN = String.raw`(-?\s*(?:C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹|(?:${ISO_CUR_CODES})\s*)?\s*-?[\d.,]+[.,]\d{1,6})(?:\s*(?:${ISO_CUR_CODES})\b)?`;
const HAS_CURRENCY_MARKER_RE = new RegExp(
  String.raw`(?:C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹|\b(?:${ISO_CUR_CODES})\b)`,
  'i',
);

/**
 * Deliberate invoice-number canonicalization:
 * - Uppercases and trims input.
 * - Strips recognized presentation prefixes ("INVOICE", "INV", "INV NO", "INVOICE #") ONLY when:
 *   (a) separated from the core identifier by explicit punctuation/whitespace ("INV-NW88213", "INV 2026/0142", "INVOICE # NW-88213")
 *       and followed by an identifier containing at least one digit, OR
 *   (b) immediately followed by digits ("INV20260142", "INV88213") or a known 2-letter vendor prefix + digits ("INVNW88213").
 * - Does NOT strip "INV" from legitimate words/stems where "INV" is part of a longer alphabetic token (e.g. "INVENTORY-01", "INVEST-200", "INVL-8821").
 */
export const normalizeInvoiceNo = (s: string): string => {
  const upper = s.trim().toUpperCase();
  if (!upper) return '';

  let body = upper;
  const delimitedPrefixMatch = upper.match(
    /^(?:INVOICE|INV)(?:[\s\-_#:./]+(?:NO\.?|NUM(?:BER)?|#)?[\s\-_#:./]*|[\s\-_#:./]+)(.+)$/,
  );
  if (delimitedPrefixMatch) {
    const tail = delimitedPrefixMatch[1].trim();
    const tailAlnum = tail.replace(/[^A-Z0-9]/g, '');
    if (/\d/.test(tailAlnum) && tailAlnum.length >= 2) {
      body = tail;
    }
  } else {
    const compactPrefixMatch = upper.match(/^(?:INVOICE(?=[A-Z0-9]*\d)|INV(?=\d|(?:NW|GS|BL|CC|PCG)\d))(.+)$/);
    if (compactPrefixMatch) {
      const tailAlnum = compactPrefixMatch[1].replace(/[^A-Z0-9]/g, '');
      if (/\d/.test(tailAlnum) && tailAlnum.length >= 2) {
        body = compactPrefixMatch[1];
      }
    }
  }

  return body.replace(/[^A-Z0-9]/g, '');
};

/**
 * Conservative entity-name normalizer for supplier identity verification:
 * Normalizes case, punctuation, and whitespace without discarding legal-entity or subsidiary/reseller tokens.
 */
export const normEntityName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function cleanIssuerHeaderBanner(s: string): string {
  return s
    .replace(
      /\s+(?:document\s+type|voucher\s+ref|invoice\s*(?:number|num|no\.?|#)|issue\s+date|invoice\s+date|billing\s+date|due\s+date|contract\s+po|p\.?o\.?\s*(?:number|no\.?|#|ref)|purchase\s+order)\s*[:#].*$/i,
      '',
    )
    .replace(
      /\s{2,}(?:tax\s+invoice|commercial\s+invoice|invoice|second\s+notice|final\s+notice|past\s+due\s+notice|credit\s+note|debit\s+note|billing\s+statement|statement|receipt)\b.*$/i,
      '',
    )
    .replace(/\s+(?:tax\s+invoice|second\s+notice|final\s+notice|credit\s+note)$/i, '')
    .trim();
}

export function isApprovedVendorNameOrAlias(
  issuerName: string | null | undefined,
  vendor: Vendor,
): { matched: true; matchType: 'exact' | 'alias' } | { matched: false; matchType: 'none' } {
  if (!issuerName) return { matched: false, matchType: 'none' };
  const cleaned = cleanIssuerHeaderBanner(issuerName);
  const nIssuer = normEntityName(cleaned);
  if (!nIssuer) return { matched: false, matchType: 'none' };
  if (nIssuer === normEntityName(vendor.name)) {
    return { matched: true, matchType: 'exact' };
  }
  for (const alias of vendor.aliases) {
    if (nIssuer === normEntityName(alias)) {
      return { matched: true, matchType: 'alias' };
    }
  }
  return { matched: false, matchType: 'none' };
}

// ── Strict Calendar Validation & Date Parsing ───────────────────────────────
const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return isLeap ? 29 : 28;
  }
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  return true;
}

function fmtIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface ParsedDateResult {
  value: string | null;
  iso: string | null;
  ambiguous: boolean;
  invalid: boolean;
  rawToken: string;
}

/**
 * Parses a date string with strict calendar validation (rejecting Feb 30, month 13, etc.).
 * Numeric slash/dash dates where both first and second components are <= 12 and unequal
 * follow the US MM/DD/YYYY convention for `value` while setting `ambiguous: true` so
 * downstream validation can flag ambiguous numeric dates for review.
 */
export function parseDateWithMeta(raw: string): ParsedDateResult {
  const candidate = raw
    .trim()
    .split(/\s{2,}|\s+(?:po\b|p\.?o\.?|purchase|terms|due|invoice|customer|bill\s*to|ship\s*to)\b/i)[0]
    .trim();

  if (!candidate) {
    return { value: null, iso: null, ambiguous: false, invalid: false, rawToken: '' };
  }

  // 1. ISO YYYY-MM-DD (or YYYY/MM/DD)
  let m = candidate.match(/^(\d{4})[\-\/](\d{1,2})[\-\/](\d{1,2})(?:\b|$)/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!isValidCalendarDate(y, mo, d)) {
      return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
    }
    const iso = fmtIsoDate(y, mo, d);
    return { value: iso, iso, ambiguous: false, invalid: false, rawToken: m[0] };
  }

  // 2a. Named month first: "November 2, 2026" or "Feb 30, 2026"
  m = candidate.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i,
  );
  if (m) {
    const mo = MONTH_MAP[m[1].slice(0, 3).toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (!mo || !isValidCalendarDate(y, mo, d)) {
      return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
    }
    const iso = fmtIsoDate(y, mo, d);
    return { value: iso, iso, ambiguous: false, invalid: false, rawToken: m[0] };
  }

  // 2b. Day first with named month: "14-Mar-2026" or "30 Feb 2026"
  m = candidate.match(
    /\b(\d{1,2})[\s\-]+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?[,]?[\s\-]+(\d{4})\b/i,
  );
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].slice(0, 3).toLowerCase()];
    const y = Number(m[3]);
    if (!mo || !isValidCalendarDate(y, mo, d)) {
      return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
    }
    const iso = fmtIsoDate(y, mo, d);
    return { value: iso, iso, ambiguous: false, invalid: false, rawToken: m[0] };
  }

  // 3. Numeric slash or hyphen: MM/DD/YYYY or DD/MM/YYYY
  m = candidate.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (m) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    const y = Number(m[3]);
    if (first > 12 && second <= 12) {
      // Unambiguously DD/MM/YYYY
      if (!isValidCalendarDate(y, second, first)) {
        return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
      }
      const iso = fmtIsoDate(y, second, first);
      return { value: iso, iso, ambiguous: false, invalid: false, rawToken: m[0] };
    }
    if (second > 12 && first <= 12) {
      // Unambiguously MM/DD/YYYY
      if (!isValidCalendarDate(y, first, second)) {
        return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
      }
      const iso = fmtIsoDate(y, first, second);
      return { value: iso, iso, ambiguous: false, invalid: false, rawToken: m[0] };
    }
    if (first >= 1 && first <= 12 && second >= 1 && second <= 12) {
      if (!isValidCalendarDate(y, first, second)) {
        return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
      }
      const iso = fmtIsoDate(y, first, second);
      return {
        value: iso,
        iso,
        ambiguous: first !== second,
        invalid: false,
        rawToken: m[0],
      };
    }
    return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: m[0] };
  }

  return { value: null, iso: null, ambiguous: false, invalid: true, rawToken: candidate };
}

export function parseDate(raw: string): string | null {
  return parseDateWithMeta(raw).value;
}

// ── Issuer-Aware Vendor Matching ────────────────────────────────────────────
export interface VendorMatchResult {
  id: string | null;
  name: string | null;
  extractedIssuer: string | null;
  matchType: 'exact' | 'alias' | 'candidate' | 'ambiguous' | 'unmatched';
  candidateVendorId: string | null;
  candidateVendorName: string | null;
  confidence: number;
  line?: string;
  page?: number;
  ambiguous: boolean;
  candidates: string[];
}

function hasBoundaryPhrase(haystackNorm: string, phrase: string): boolean {
  const target = normEntityName(phrase);
  if (!target) return false;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i').test(haystackNorm);
}

const RECIPIENT_HEADER_RE = /^\s*(?:bill(?:ed)?\s*to|ship(?:ped)?\s*to|sold\s*to|deliver(?:ed)?\s*to|customer|client|buyer|recipient)\b/i;
const ISSUER_PREFIX_RE = /^\s*(?:from|vendor|supplier|issuer|issued\s*by|seller|remit\s*from)\s*[:#]?\s*/i;
const FOOTER_OR_INCIDENTAL_RE = /^\s*(?:remit(?:\s+payment)?\s+to|thank\s+you|note\s*:|re\s*:|reference\s*:|questions\b|wire\s+transfer|bank\s*:|routing\b|please\s+remit|our\s+records\s+show)/i;
const META_OR_TABLE_START_RE = /^\s*(?:invoice\b|inv\b|bill\s*#|document\b|date\b|issue\s*date|billing\s*date|due\s*date|p\.?o\.?\b|purchase\s*order|terms\b|description\b|item\b|qty\b|quantity\b|sub[\s-]?total\b|total\b|amount\s*due\b|balance\s*due\b|sales\s*tax\b|vat\b|gst\b|customer\s*ref|shipment\b)/i;

function isAddressOrTaxMetadataLine(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed) return true;
  if (/^(?:tax\s+invoice|invoice|second\s+notice|final\s+notice|credit\s+note|statement|bill|receipt)$/i.test(trimmed)) return true;
  if (/^\d+\s+[A-Za-z0-9\s.,]+(?:street|st|avenue|ave|road|rd|blvd|lane|ln|way|plaza|suite|ste|fl|floor|dr|drive|court|ct|parkway|pkwy)\b/i.test(trimmed)) return true;
  if (/^[A-Za-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?$/i.test(trimmed)) return true;
  if (/^(?:tax\s*id|ein|vat\s*id|phone|tel|email|web|www\.)\b/i.test(trimmed)) return true;
  return false;
}

/**
 * Removes any inline recipient clause ("Bill To: ...", "Ship To: ...", "Sold To: ...", "Customer: ...", etc.)
 * from a line so that a recipient appearing on the same horizontal row as the supplier is never matched as the issuer.
 */
function stripInlineRecipientSegment(s: string): string {
  return s
    .replace(/\s+(?:bill(?:ed)?\s*to|ship(?:ped)?\s*to|sold\s*to|deliver(?:ed)?\s*to|customer|client|buyer|recipient)\s*[:#].*$/i, '')
    .replace(/\s{2,}(?:bill(?:ed)?\s*to|ship(?:ped)?\s*to|sold\s*to|deliver(?:ed)?\s*to)\b.*$/i, '')
    .trim();
}

export function matchVendor(text: string, pageLines?: PdfLineWithPage[]): VendorMatchResult {
  const rawLines = pageLines
    ? pageLines.map((pl) => ({ line: pl.line.trim(), page: pl.page })).filter((pl) => Boolean(pl.line))
    : text
        .split('\n')
        .map((l) => ({ line: l.trim(), page: 1 }))
        .filter((pl) => Boolean(pl.line));

  // Classify each line into 'issuer', 'recipient', 'footer', or 'other'
  const issuerLines: { line: string; cleanLine: string; page?: number; explicitFrom: boolean }[] = [];
  let inRecipientBlock = false;
  let recipientLinesRemaining = 0;
  let inTableOrTotals = false;

  for (const { line, page } of rawLines) {
    if (ISSUER_PREFIX_RE.test(line)) {
      inRecipientBlock = false;
      recipientLinesRemaining = 0;
      const strippedPrefix = line.replace(ISSUER_PREFIX_RE, '').trim();
      const issuerOnly = cleanIssuerHeaderBanner(stripInlineRecipientSegment(strippedPrefix));
      if (issuerOnly) {
        issuerLines.push({ line: issuerOnly, cleanLine: issuerOnly, page, explicitFrom: true });
      }
      continue;
    }

    if (RECIPIENT_HEADER_RE.test(line)) {
      // Check if an explicit Supplier/Vendor/From column appears later on the same line
      const inlineIssuerMatch = line.match(/\s{2,}(?:from|vendor|supplier|issuer|issued\s*by|seller)\s*[:#]\s*(.+)$/i);
      if (inlineIssuerMatch) {
        const issuerOnly = cleanIssuerHeaderBanner(stripInlineRecipientSegment(inlineIssuerMatch[1]));
        if (issuerOnly) {
          issuerLines.push({ line: issuerOnly, cleanLine: issuerOnly, page, explicitFrom: true });
        }
      }
      inRecipientBlock = true;
      recipientLinesRemaining = 3;
      continue;
    }

    if (FOOTER_OR_INCIDENTAL_RE.test(line)) {
      continue;
    }

    if (/^\s*(?:description\s+qty|sub[\s-]?total\b|(?<!sub[\s-]?)total\s*(?:due|amount|payable)?\b|amount\s*due\b|balance\s*due\b)/i.test(line)) {
      inTableOrTotals = true;
      inRecipientBlock = false;
      continue;
    }

    if (inRecipientBlock) {
      if (META_OR_TABLE_START_RE.test(line)) {
        inRecipientBlock = false;
        recipientLinesRemaining = 0;
      } else {
        recipientLinesRemaining--;
        if (recipientLinesRemaining <= 0) inRecipientBlock = false;
        continue;
      }
    }

    if (!inTableOrTotals && !META_OR_TABLE_START_RE.test(line)) {
      const withoutInlineRecipient = cleanIssuerHeaderBanner(stripInlineRecipientSegment(line));
      if (withoutInlineRecipient && !isAddressOrTaxMetadataLine(withoutInlineRecipient)) {
        issuerLines.push({ line: withoutInlineRecipient, cleanLine: withoutInlineRecipient, page, explicitFrom: false });
      }
    }
  }

  // Primary extracted issuer name from the top/explicit issuer line
  const primaryIssuerEntry = issuerLines.find((c) => c.explicitFrom) ?? issuerLines[0] ?? null;
  const primaryIssuerName = primaryIssuerEntry?.cleanLine ?? null;

  // Evaluate vendor matches strictly on issuer-eligible lines:
  // - 'exact' / 'alias': normalized full-line equality with v.name or v.aliases (eligible for touchless approval)
  // - 'candidate': boundary substring match inside a longer entity name (e.g. "Acme Office Supplies Inc. Reseller Partners LLC")
  const matchedByVendor = new Map<
    string,
    {
      vendor: (typeof VENDORS)[number];
      matchType: 'exact' | 'alias' | 'candidate';
      extractedIssuer: string;
      confidence: number;
      line: string;
      page?: number;
    }
  >();

  for (const cand of issuerLines) {
    const nLine = normEntityName(cand.cleanLine);
    if (!nLine) continue;

    for (const v of VENDORS) {
      const exactOrAlias = isApprovedVendorNameOrAlias(cand.cleanLine, v);
      if (exactOrAlias.matched) {
        const existing = matchedByVendor.get(v.id);
        // Do not overwrite an earlier 'candidate' match on the primary issuer line with a secondary mention
        if (existing && existing.matchType === 'candidate' && cand !== primaryIssuerEntry) {
          continue;
        }
        const conf = exactOrAlias.matchType === 'exact' ? 0.98 : 0.92;
        if (!existing || existing.confidence < conf) {
          matchedByVendor.set(v.id, {
            vendor: v,
            matchType: exactOrAlias.matchType,
            extractedIssuer: cand.cleanLine,
            confidence: conf,
            line: cand.line,
            page: cand.page,
          });
        }
      } else {
        const hasNameSubstring = hasBoundaryPhrase(nLine, v.name);
        const hasAliasSubstring = !hasNameSubstring && v.aliases.some((a) => hasBoundaryPhrase(nLine, a));
        if (hasNameSubstring || hasAliasSubstring) {
          if (!matchedByVendor.has(v.id)) {
            matchedByVendor.set(v.id, {
              vendor: v,
              matchType: 'candidate',
              extractedIssuer: cand.cleanLine,
              confidence: 0.55,
              line: cand.line,
              page: cand.page,
            });
          }
        }
      }
    }
  }

  if (matchedByVendor.size > 1) {
    const hits = [...matchedByVendor.values()];
    return {
      id: null,
      name: primaryIssuerName ?? hits.map((h) => h.vendor.name).join(' / '),
      extractedIssuer: primaryIssuerName ?? hits[0].extractedIssuer,
      matchType: 'ambiguous',
      candidateVendorId: null,
      candidateVendorName: hits.map((h) => h.vendor.name).join(' / '),
      confidence: 0.4,
      line: hits[0].line,
      page: hits[0].page,
      ambiguous: true,
      candidates: hits.map((h) => h.vendor.id),
    };
  }

  if (matchedByVendor.size === 1) {
    const hit = [...matchedByVendor.values()][0];
    // If the primary issuer line was a different company entirely (and hit came from a secondary line), treat as candidate
    const effectiveMatchType =
      primaryIssuerEntry &&
      primaryIssuerEntry.cleanLine !== hit.extractedIssuer &&
      !isApprovedVendorNameOrAlias(primaryIssuerEntry.cleanLine, hit.vendor).matched
        ? 'candidate'
        : hit.matchType;
    const effectiveIssuer =
      effectiveMatchType === 'candidate' && primaryIssuerName ? primaryIssuerName : hit.extractedIssuer;

    if (effectiveMatchType === 'candidate') {
      return {
        id: null,
        name: effectiveIssuer,
        extractedIssuer: effectiveIssuer,
        matchType: 'candidate',
        candidateVendorId: hit.vendor.id,
        candidateVendorName: hit.vendor.name,
        confidence: 0.55,
        line: hit.line,
        page: hit.page,
        ambiguous: false,
        candidates: [hit.vendor.id],
      };
    }

    return {
      id: hit.vendor.id,
      name: hit.vendor.name,
      extractedIssuer: hit.extractedIssuer,
      matchType: effectiveMatchType,
      candidateVendorId: hit.vendor.id,
      candidateVendorName: hit.vendor.name,
      confidence: hit.confidence,
      line: hit.line,
      page: hit.page,
      ambiguous: false,
      candidates: [hit.vendor.id],
    };
  }

  // No approved/blocked vendor matched in issuer lines.
  return {
    id: null,
    name: primaryIssuerName || null,
    extractedIssuer: primaryIssuerName || null,
    matchType: 'unmatched',
    candidateVendorId: null,
    candidateVendorName: null,
    confidence: primaryIssuerName ? 0.45 : 0,
    line: primaryIssuerEntry?.line,
    page: primaryIssuerEntry?.page,
    ambiguous: false,
    candidates: [],
  };
}

// ── Currency Detection (Preserving Unsupported, Unknown & Contradictory) ────
const DOLLAR_FAMILY_ISO = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']);

function symbolToCurrencyCode(sym: string): string {
  return sym === '€'
    ? 'EUR'
    : sym === '£'
      ? 'GBP'
      : sym === '¥'
        ? 'JPY'
        : sym === '₹'
          ? 'INR'
          : sym === 'C$' || sym === 'CA$'
            ? 'CAD'
            : sym === 'A$' || sym === 'AU$'
              ? 'AUD'
              : sym === 'NZ$'
                ? 'NZD'
                : sym === 'S$'
                  ? 'SGD'
                  : sym === 'HK$'
                    ? 'HKD'
                    : sym === 'MX$'
                      ? 'MXN'
                      : sym === 'R$'
                        ? 'BRL'
                        : 'USD';
}

function detectCurrencyFromLines(rawLines: string[]): { currency: string; evidence?: string } {
  const explicitCodes = new Set<string>();
  const explicitSnippets: string[] = [];
  const bareDollarSnippets: string[] = [];
  let hasBareDollar = false;

  const prefixIsoRe = new RegExp(String.raw`\b(${ISO_CUR_CODES})\b(?=\s*[:$]?\s*-?[\d,]|\s*\))`, 'gi');
  const amountWithCurRe = new RegExp(
    String.raw`(C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹)?\s*(-?[\d,]+(?:\.\d{1,6})?)(?:\s*(${ISO_CUR_CODES})\b)?`,
    'gi',
  );

  for (const line of rawLines) {
    const hdr =
      line.match(/\bcurrency\s*[:#]?\s*([A-Z]{3})\b/i) ??
      line.match(/\ball\s+(?:amounts|figures|prices|totals)\s+(?:are\s+)?in\s+([A-Z]{3})\b/i) ??
      line.match(/\b(?:total|subtotal|amount\s*due|balance\s*due|grand\s*total)\s*\(\s*([A-Z]{3})\s*\)/i);
    if (hdr) {
      const code = hdr[1].toUpperCase();
      if (!/^(?:INV|TAX|VAT|GST|QTY|NET|DUE|FOR|AND|THE)$/.test(code)) {
        explicitCodes.add(code);
        explicitSnippets.push(hdr[0].trim());
      }
    }

    for (const m of line.matchAll(prefixIsoRe)) {
      explicitCodes.add(m[1].toUpperCase());
      explicitSnippets.push(m[0].trim());
    }

    for (const m of line.matchAll(amountWithCurRe)) {
      const sym = m[1];
      const numPart = m[2];
      const trailingIso = m[3]?.toUpperCase();
      if (!sym && !trailingIso) continue;
      if (!/\d/.test(numPart)) continue;
      // When only a symbol is present without a trailing ISO code, require either a decimal or comma or explicit monetary context
      if (sym && !trailingIso && !/\.\d/.test(numPart) && !/,/.test(numPart) && numPart.length < 2) {
        continue;
      }

      const snippet = m[0].trim();

      if (sym && trailingIso) {
        explicitCodes.add(trailingIso);
        explicitSnippets.push(snippet);
        if (sym === '$') {
          // "$" paired with a non-dollar ISO code (e.g. "$4,536.00 EUR") is contradictory
          if (!DOLLAR_FAMILY_ISO.has(trailingIso)) {
            explicitCodes.add('USD');
          }
        } else {
          explicitCodes.add(symbolToCurrencyCode(sym));
        }
      } else if (trailingIso) {
        explicitCodes.add(trailingIso);
        explicitSnippets.push(snippet);
      } else if (sym) {
        if (sym === '$') {
          hasBareDollar = true;
          if (bareDollarSnippets.length < 4) bareDollarSnippets.push(snippet);
        } else {
          explicitCodes.add(symbolToCurrencyCode(sym));
          explicitSnippets.push(snippet);
        }
      }
    }
  }

  if (explicitCodes.size === 0) {
    if (hasBareDollar) {
      return { currency: 'USD', evidence: bareDollarSnippets[0] };
    }
    return { currency: 'UNKNOWN', evidence: 'No currency symbol or ISO code found on invoice amounts' };
  }

  if (explicitCodes.size === 1) {
    const onlyCode = [...explicitCodes][0];
    if (hasBareDollar && !DOLLAR_FAMILY_ISO.has(onlyCode)) {
      return {
        currency: 'MIXED',
        evidence: `Contradictory currencies detected: USD ($), ${onlyCode} (${explicitSnippets[0] ?? ''})`.trim(),
      };
    }
    return { currency: onlyCode, evidence: explicitSnippets[0] ?? bareDollarSnippets[0] };
  }

  const list = [...explicitCodes];
  return {
    currency: 'MIXED',
    evidence: `Contradictory currencies detected: ${list.join(', ')}${explicitSnippets.length ? ` (${explicitSnippets.slice(0, 2).join(' vs. ')})` : ''}`,
  };
}

export function parseInvoice(
  text: string,
  pageLines?: PdfLineWithPage[],
  pdfMeta?: { pages?: number; pageEvidence?: PdfPageEvidence[]; unreadablePages?: number[] },
): ExtractedInvoice {
  const rawEntries: { raw: string; normLine: string; page: number }[] = pageLines
    ? pageLines
        .map((pl) => ({ raw: pl.line.trim(), normLine: pl.line.replace(/\s+/g, ' ').trim(), page: pl.page }))
        .filter((e) => Boolean(e.normLine))
    : text
        .split('\n')
        .map((l) => ({ raw: l.trim(), normLine: l.replace(/\s+/g, ' ').trim(), page: 1 }))
        .filter((e) => Boolean(e.normLine));

  const field = <T,>(value: T | null, confidence: number, source?: string, page?: number): ExtractedField<T> => ({
    value,
    confidence: value == null ? 0 : confidence,
    source,
    ...(page != null ? { page } : {}),
  });

  function findEntry(re: RegExp, pick: 'first' | 'last' = 'first', useRaw = false) {
    const hits = rawEntries
      .map((e) => ({ e, m: (useRaw ? e.raw : e.normLine).match(re) }))
      .filter((h) => h.m != null);
    if (!hits.length) return null;
    return pick === 'first' ? hits[0] : hits[hits.length - 1];
  }

  const invalidAmounts: string[] = [];
  const malformedAmounts: string[] = [];

  // 1. Vendor (issuer-aware, conservative exact/alias matching vs candidate suggestion)
  const v = matchVendor(text, pageLines);

  // 2. Invoice number — handles "Invoice Number:", "Inv #:", "Invoice No.", "Document No:", "Voucher Ref #:", "Bill #:"
  const inv = findEntry(
    /(?:invoice|inv\.?|bill|document|voucher)\s*(?:number|num|no\.?|ref(?:erence)?(?:\s*#)?|#|id)\s*[:#]?\s*([A-Z0-9][A-Z0-9\- /]{0,24})/i,
  );
  const rawInvNo = inv
    ? inv.m![1]
        .trim()
        .replace(/\s+(?:invoice\s*)?(?:date|issue\s*date|due\s*date|po\b|p\.o\.|purchase\s*order|terms|due|bill\s*to|ship\s*to|customer).*$/i, '')
        .trim()
    : null;
  const cleanedInvNo = rawInvNo && normalizeInvoiceNo(rawInvNo).length > 0 ? rawInvNo : null;
  const invoiceNumber = cleanedInvNo ? field(cleanedInvNo, 0.95, inv!.e.normLine, inv!.e.page) : field<string>(null, 0);

  // 3. Date — Invoice Date / Issue Date / Billing Date MUST take precedence over Due Date
  const explicitInvDt = findEntry(
    /\b(?:(?:invoice|issue|billing)\s*date|date\s*of\s*issue)\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i,
  );
  const genericDt =
    explicitInvDt ??
    findEntry(/(?<!\b(?:due|payment|maturity|delivery|ship(?:ping)?|service|order)\s+)\bdate\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i);

  let invoiceDate = field<string>(null, 0);
  let invalidDateRaw: string | undefined;
  let dateAmbiguous = false;

  if (genericDt) {
    const rawDateSegment = genericDt.m![1]
      .replace(/\s+(?:due\s*date|payment\s*due|terms|po\b|p\.?o\.?|purchase\s*order).*$/i, '')
      .trim();
    const parsed = parseDateWithMeta(rawDateSegment);
    if (parsed.invalid) {
      invalidDateRaw = parsed.rawToken || rawDateSegment;
      invoiceDate = field<string>(null, 0, genericDt.e.normLine, genericDt.e.page);
    } else if (parsed.value) {
      dateAmbiguous = parsed.ambiguous;
      invoiceDate = field(parsed.value, parsed.ambiguous ? 0.55 : 0.92, genericDt.e.normLine, genericDt.e.page);
    }
  }

  const dueDtEntry = findEntry(/\b(?:due\s*date|payment\s*due)\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i);
  const dueDateVal = dueDtEntry ? parseDate(dueDtEntry.m![1]) : null;
  const dueDate = dueDateVal ? field(dueDateVal, 0.9, dueDtEntry!.e.normLine, dueDtEntry!.e.page) : undefined;

  // 4. PO reference — explicit formats ("PO #: PO-4401", "Purchase Order: 4401", "P.O. Ref: PO-2026A")
  const po = findEntry(
    /\b(?:P\.?O\.?|purchase\s*order)(?!\s*box)\s*(?:number|no\.?|#|ref(?:erence)?\.?)?\s*[:#]?\s*(?:PO[-\s]?)?([A-Z0-9]{4,10})\b/i,
  );
  const poRaw = po ? po.m![1].toUpperCase() : null;
  const poNumber =
    poRaw && /\d/.test(poRaw) ? field(`PO-${poRaw.replace(/^PO[-\s]?/i, '')}`, 0.95, po!.e.normLine, po!.e.page) : field<string>(null, 0);

  // 5. Amounts (Subtotal, Tax, Total) with strict formatting, precision & sign validation
  const sub = findEntry(new RegExp(String.raw`sub[\s-]?total(?:\s*\([^)]*\))?\s*[:]?\s*` + MONEY_TOKEN, 'i'));
  let subtotal = field<number>(null, 0);
  if (sub) {
    const p = parseMoneyStrict(sub.m![1]);
    if (p.malformedFormat) {
      malformedAmounts.push(`Subtotal (${sub.m![1]})`);
    } else if (p.invalidPrecision || p.negative || p.value == null) {
      invalidAmounts.push(`Subtotal (${sub.m![1]})`);
    } else {
      subtotal = field(p.value, 0.93, sub.e.normLine, sub.e.page);
    }
  }

  const taxEntry = findEntry(
    new RegExp(String.raw`\b(?:sales\s*)?(?:tax|vat|gst)\b[^$\d€£¥₹]*(?:\d+(?:\.\d+)?%\s*)?[^$\d€£¥₹]*` + MONEY_TOKEN, 'i'),
  );
  let tax = field<number>(null, 0);
  if (taxEntry && !/incl/i.test(taxEntry.e.normLine)) {
    const p = parseMoneyStrict(taxEntry.m![1]);
    if (p.malformedFormat) {
      malformedAmounts.push(`Tax (${taxEntry.m![1]})`);
    } else if (p.invalidPrecision || p.negative || p.value == null) {
      invalidAmounts.push(`Tax (${taxEntry.m![1]})`);
    } else {
      tax = field(p.value, 0.9, taxEntry.e.normLine, taxEntry.e.page);
    }
  }

  const tot = findEntry(
    new RegExp(
      String.raw`(?<!sub[\s-]?)(?:total\s*(?:due|amount|payable)?|amount\s*due|balance\s*due|grand\s*total)(?:\s*\([^)]*\))?\s*[:]?\s*` +
        MONEY_TOKEN,
      'i',
    ),
    'last',
  );
  let total = field<number>(null, 0);
  if (tot) {
    const p = parseMoneyStrict(tot.m![1]);
    if (p.malformedFormat) {
      malformedAmounts.push(`Total (${tot.m![1]})`);
    } else if (p.invalidPrecision || p.negative || p.value == null || p.value <= 0) {
      invalidAmounts.push(`Total (${tot.m![1]})`);
    } else {
      total = field(p.value, 0.95, tot.e.normLine, tot.e.page);
    }
  }

  const taxInclusive =
    /(?:incl(?:\.|uded|uding|usive)?\s*(?:in\s+total\s*)?(?:of\s*)?(?:\d+(?:\.\d+)?%\s*)?(?:sales\s*)?(?:tax|vat|gst)|(?:tax|vat|gst)\b[^.\n]{0,40}\bincl(?:\.|uded|uding|usive)\b)/i.test(
      text,
    );
  const taxRateMatch = text.match(/\b(?:(?:sales\s*)?(?:tax|vat|gst)\s*\(?|incl(?:\.|uding|usive)?\s*(?:of\s*)?)(\d+(?:\.\d+)?)%\s*(?:(?:sales\s*)?(?:tax|vat|gst))?/i);
  const taxRatePct = taxRateMatch ? Number(taxRateMatch[1]) : null;

  // 6. Line items: 4-column "<desc> <qty [unit]> <unitPrice> <amount>"
  const lineItems: LineItem[] = [];
  const LI = new RegExp(
    String.raw`^(?:\d+[\.\)]\s+)?(.{3,}?)\s+(-?\d+(?:\.\d+)?)(?:\s*(?:hrs?|hours?|ea|units?|days?|mos?|lic(?:enses?)?|seats?))?(?:\s*[@x×])?\s+` +
      MONEY_TOKEN +
      String.raw`\s+` +
      MONEY_TOKEN +
      '$',
    'i',
  );
  const SUMMARY_LINE_RE =
    /^(?:sub[\s-]?total|total|tax|vat|gst|sales\s*tax|amount\s*due|balance\s*due|grand\s*total|discount|shipping)\b/i;

  for (const e of rawEntries) {
    const m = e.normLine.match(LI);
    if (m && !SUMMARY_LINE_RE.test(m[1].trim())) {
      const desc = m[1].trim();
      const qty = Number(m[2]);
      const up = parseMoneyStrict(m[3]);
      const amt = parseMoneyStrict(m[4]);
      const qtyValid = Number.isFinite(qty) && qty > 0 && Math.abs(qty * 10000 - Math.round(qty * 10000)) < 1e-6;
      const upValid = !up.malformedFormat && !up.invalidPrecision && !up.negative && up.value != null;
      const amtValid = !amt.malformedFormat && !amt.invalidPrecision && !amt.negative && amt.value != null && amt.value > 0;
      if (!qtyValid) {
        invalidAmounts.push(`Line "${desc}" quantity (${m[2]})`);
      }
      if (up.malformedFormat) {
        malformedAmounts.push(`Line "${desc}" unit price (${m[3]})`);
      } else if (!upValid) {
        invalidAmounts.push(`Line "${desc}" unit price (${m[3]})`);
      }
      if (amt.malformedFormat) {
        malformedAmounts.push(`Line "${desc}" amount (${m[4]})`);
      } else if (!amtValid) {
        invalidAmounts.push(`Line "${desc}" amount (${m[4]})`);
      }
      if (qtyValid && upValid && amtValid) {
        lineItems.push({
          description: desc,
          qty,
          unitPrice: up.value!,
          amount: amt.value!,
          ...(e.page != null ? { page: e.page } : {}),
          source: e.normLine,
        });
      }
    }
  }

  // 7. Two-column flat-fee fallback ("<description>   $12,500.00" or "<description> $12,500.00" inside item block)
  if (lineItems.length === 0) {
    const NON_ITEM_LINE_RE =
      /\b(?:sub[\s-]?total|total|tax|vat|gst|amount\s*due|balance\s*due|grand\s*total|invoice|date|due\s*date|issue\s*date|purchase\s*order|p\.?o\.?|remit|payment|bank|routing|account|iban|swift|bill\s*to|ship\s*to|sold\s*to|terms|tax\s*id|ein|credit\s*note|second\s*notice|statement)\b/i;

    // Pass A: Match rawLines with 2+ spaces separating description and amount
    const FLAT_RAW_RE = new RegExp(String.raw`^(?:\d+[\.\)]\s+)?([A-Za-z][A-Za-z0-9 ,.&()\/\-]{4,}?)\s{2,}(` + MONEY_TOKEN + ')$', 'i');
    // Pass B: Match normalized lines where a currency symbol/code accompanies the amount
    const FLAT_CUR_RE = new RegExp(String.raw`^(?:\d+[\.\)]\s+)?([A-Za-z][A-Za-z0-9 ,.&()\/\-]{4,}?)\s+(` + MONEY_TOKEN + ')$', 'i');

    for (const e of rawEntries) {
      const rawMatch = e.raw.match(FLAT_RAW_RE);
      const normMatch = !rawMatch ? e.normLine.match(FLAT_CUR_RE) : null;
      const m = rawMatch ?? (normMatch && HAS_CURRENCY_MARKER_RE.test(normMatch[2]) ? normMatch : null);
      if (m) {
        const desc = m[1].trim();
        const numToken = m[3];
        if (!NON_ITEM_LINE_RE.test(desc) && desc !== v.name && desc !== v.extractedIssuer) {
          const parsedAmt = parseMoneyStrict(numToken);
          if (parsedAmt.malformedFormat) {
            malformedAmounts.push(`Line "${desc}" amount (${numToken})`);
          } else if (parsedAmt.invalidPrecision || parsedAmt.negative || parsedAmt.value == null || parsedAmt.value <= 0) {
            invalidAmounts.push(`Line "${desc}" amount (${numToken})`);
          } else {
            lineItems.push({
              description: desc,
              qty: 1,
              unitPrice: parsedAmt.value,
              amount: parsedAmt.value,
              ...(e.page != null ? { page: e.page } : {}),
              source: e.normLine,
            });
          }
        }
      }
    }
  }

  const { currency, evidence: currencyEvidence } = detectCurrencyFromLines(rawEntries.map((e) => e.raw));

  return {
    vendorName: field(v.name, v.confidence, v.line, v.page),
    vendorId: v.id,
    extractedIssuerName: v.extractedIssuer,
    vendorMatchType: v.matchType,
    vendorCandidateId: v.candidateVendorId,
    vendorCandidateName: v.candidateVendorName,
    ...(v.ambiguous ? { vendorAmbiguous: true, vendorCandidates: v.candidates } : {}),
    invoiceNumber,
    normalizedInvoiceNumber: invoiceNumber.value ? normalizeInvoiceNo(invoiceNumber.value) : null,
    invoiceDate,
    ...(invalidDateRaw ? { invalidDateRaw } : {}),
    ...(dateAmbiguous ? { dateAmbiguous: true } : {}),
    ...(dueDate ? { dueDate } : {}),
    poNumber,
    subtotal,
    tax,
    ...(taxRatePct != null ? { taxRatePct } : {}),
    total,
    currency,
    ...(currencyEvidence ? { currencyEvidence } : {}),
    taxInclusive,
    lineItems,
    ...(invalidAmounts.length ? { invalidAmounts } : {}),
    ...(malformedAmounts.length ? { malformedAmounts } : {}),
    ...(pdfMeta?.pages != null ? { pageCount: pdfMeta.pages } : {}),
    ...(pdfMeta?.pageEvidence ? { pageReadability: pdfMeta.pageEvidence } : {}),
    ...(pdfMeta?.unreadablePages ? { unreadablePages: pdfMeta.unreadablePages } : {}),
    rawText: text,
  };
}

export async function sha256(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
