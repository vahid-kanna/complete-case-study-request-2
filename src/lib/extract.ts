import './polyfills';
import type {
  DocumentType,
  ExtractedField,
  ExtractedInvoice,
  FieldCandidate,
  FieldConflict,
  LineItem,
  PdfPageEvidence,
  Vendor,
} from './types';
import { RULES, VENDORS } from './referenceData';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

export type PdfFaultCode =
  | 'ENCRYPTED_PDF'
  | 'PDF_PAGE_LIMIT_EXCEEDED'
  | 'PDF_TEXT_LIMIT_EXCEEDED'
  | 'PDF_PARSE_TIMEOUT'
  | 'RUN_CANCELLED'
  | 'CORRUPT_PDF';

export class PdfExtractionError extends Error {
  code: PdfFaultCode;
  pages?: number;
  constructor(code: PdfFaultCode, message: string, pages?: number) {
    super(message);
    this.name = 'PdfExtractionError';
    this.code = code;
    this.pages = pages;
  }
}

export interface ExtractPdfOptions {
  maxPages?: number;
  maxChars?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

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

function hasPdfEncryptDictionary(buf: ArrayBuffer): boolean {
  try {
    // Check head and tail slices where trailer / Encrypt dictionary typically resides
    const headBytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 32768));
    const headStr = new TextDecoder('latin1').decode(headBytes);
    if (/\/Encrypt\b/.test(headStr)) return true;
    if (buf.byteLength > 32768) {
      const tailOffset = Math.max(0, buf.byteLength - 32768);
      const tailBytes = new Uint8Array(buf, tailOffset, buf.byteLength - tailOffset);
      const tailStr = new TextDecoder('latin1').decode(tailBytes);
      if (/\/Encrypt\b/.test(tailStr)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, remainingMs: number, onTimeoutMsg: string): Promise<T> {
  if (remainingMs <= 0) {
    return Promise.reject(new PdfExtractionError('PDF_PARSE_TIMEOUT', onTimeoutMsg));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new PdfExtractionError('PDF_PARSE_TIMEOUT', onTimeoutMsg));
    }, remainingMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Extracts machine-readable text and per-page image/readability evidence from a PDF,
 * reconstructing lines by y-position and preserving 1-indexed page numbers.
 * Enforces strict page-count, character-count, timeout, and encryption safety bounds.
 */
export async function extractPdfText(buf: ArrayBuffer, opts?: ExtractPdfOptions): Promise<PdfText> {
  const maxPages = opts?.maxPages ?? RULES.maxPdfPages;
  const maxChars = opts?.maxChars ?? RULES.maxExtractedChars;
  const timeoutMs = opts?.timeoutMs ?? RULES.maxParseDurationMs;
  const signal = opts?.signal;
  const startMs = performance.now();

  const checkGuards = (pages?: number) => {
    if (signal?.aborted) {
      throw new PdfExtractionError('RUN_CANCELLED', 'Invoice processing run was cancelled before completion.', pages);
    }
    if (performance.now() - startMs > timeoutMs) {
      throw new PdfExtractionError(
        'PDF_PARSE_TIMEOUT',
        `PDF parsing exceeded the ${Math.round(timeoutMs / 1000)}s execution timeout boundary.`,
        pages,
      );
    }
  };

  checkGuards();

  if (hasPdfEncryptDictionary(buf)) {
    throw new PdfExtractionError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted (/Encrypt dictionary present). Upload an unencrypted standard PDF.',
    );
  }

  const pdfjs = await getPdfjs();
  checkGuards();

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buf.slice(0)),
    verbosity: 0,
  });

  let doc: Awaited<typeof loadingTask.promise> | null = null;
  try {
    try {
      const remMs = timeoutMs - (performance.now() - startMs);
      doc = await withTimeout(
        loadingTask.promise,
        remMs,
        `PDF loading exceeded the ${Math.round(timeoutMs / 1000)}s execution timeout boundary.`,
      );
    } catch (err) {
      if (err instanceof PdfExtractionError) throw err;
      const errName = (err as { name?: string })?.name ?? '';
      const errMsg = (err as Error)?.message ?? 'parse error';
      if (errName === 'PasswordException' || /password|encrypt/i.test(errMsg)) {
        throw new PdfExtractionError(
          'ENCRYPTED_PDF',
          'This PDF is password-protected or encrypted and cannot be read without credentials. Upload an unencrypted PDF.',
        );
      }
      throw new PdfExtractionError('CORRUPT_PDF', `Malformed or unreadable PDF structure: ${errMsg}`);
    }

    if (doc.numPages > maxPages) {
      throw new PdfExtractionError(
        'PDF_PAGE_LIMIT_EXCEEDED',
        `Document contains ${doc.numPages} pages, which exceeds the ${maxPages}-page intake safety limit.`,
        doc.numPages,
      );
    }

    const lines: string[] = [];
    const pageLines: PdfLineWithPage[] = [];
    const pageEvidence: PdfPageEvidence[] = [];
    let hasImages = false;
    let totalExtractedChars = 0;

    for (let p = 1; p <= doc.numPages; p++) {
      checkGuards(doc.numPages);
      const remPageMs = timeoutMs - (performance.now() - startMs);
      const page = await withTimeout(
        doc.getPage(p),
        remPageMs,
        `PDF page ${p} loading exceeded the ${Math.round(timeoutMs / 1000)}s timeout boundary.`,
      );
      const viewport = page.getViewport({ scale: 1 });
      const pageArea = Math.max(1, viewport.width * viewport.height);
      const content = await withTimeout(
        page.getTextContent(),
        timeoutMs - (performance.now() - startMs),
        `PDF text extraction on page ${p} exceeded the ${Math.round(timeoutMs / 1000)}s timeout boundary.`,
      );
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
          totalExtractedChars += reconstructed.length;
          if (totalExtractedChars > maxChars) {
            throw new PdfExtractionError(
              'PDF_TEXT_LIMIT_EXCEEDED',
              `Extracted text exceeds the ${maxChars.toLocaleString()}-character intake safety limit.`,
              doc!.numPages,
            );
          }
          lines.push(reconstructed);
          thisPageLines.push(reconstructed);
          pageLines.push({ page: p, line: reconstructed });
        });

      const pageNonWhitespaceChars = thisPageLines.join('').replace(/\s/g, '').length;
      let pageHasImages = false;
      let pageImageCount = 0;
      let largeImageDetected = false;

      try {
        const ops = await withTimeout(
          page.getOperatorList(),
          Math.min(3500, Math.max(200, timeoutMs - (performance.now() - startMs))),
          'Operator list inspection timed out',
        );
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
      } catch (opErr) {
        if (opErr instanceof PdfExtractionError && opErr.code !== 'PDF_PARSE_TIMEOUT') {
          throw opErr;
        }
        /* ignore non-fatal operator list inspection errors */
      }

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

const MONEY_TOKEN = String.raw`(-?\s*(?:US\$|C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹|(?:${ISO_CUR_CODES})\s*)?\s*-?[\d.,]+[.,]\d{1,6})(?:\s*(?:${ISO_CUR_CODES})\b)?`;
const HAS_CURRENCY_MARKER_RE = new RegExp(
  String.raw`(?:US\$|C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹|\b(?:${ISO_CUR_CODES})\b)`,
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
      /\s{2,}(?:tax\s+invoice|commercial\s+invoice|pro[\s-]?forma\s+invoice|pro[\s-]?forma|invoice|second\s+notice|final\s+notice|past\s+due\s+notice|tax\s+credit\s+note|credit\s+note|credit\s+memo(?:randum)?|debit\s+note|debit\s+memo(?:randum)?|statement\s+of\s+account|account\s+statement|billing\s+statement|statement|sales\s+quote|price\s+quote|quotation|quote|estimate|payment\s+receipt|official\s+receipt|remittance\s+advice|receipt)\b.*$/i,
      '',
    )
    .replace(
      /\s+(?:tax\s+invoice|pro[\s-]?forma\s+invoice|pro[\s-]?forma|second\s+notice|final\s+notice|credit\s+note|credit\s+memo|debit\s+note|statement\s+of\s+account|quotation|estimate|remittance\s+advice)$/i,
      '',
    )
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
const META_OR_TABLE_START_RE = /^\s*(?:invoice\b|inv\b|bill\s*#|document\b|date\b|issue\s*date|billing\s*date|due\s*date|p\.?o\.?\b|purchase\s*order|terms\b|description\b|item\b|qty\b|quantity\b|sub[\s-]?total\b|total\b|amount\s*due\b|balance\s*due\b|sales\s*tax\b|vat\b|gst\b|customer\s*ref|shipment\b|credit\s+note\b|debit\s+note\b|pro[\s-]?forma\b|statement\b|quotation\b|quote\b|estimate\b)/i;

function isAddressOrTaxMetadataLine(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed) return true;
  if (
    /^(?:tax\s+invoice|commercial\s+invoice|pro[\s-]?forma\s+invoice|pro[\s-]?forma|invoice|second\s+notice|final\s+notice|tax\s+credit\s+note|credit\s+note|credit\s+memo|debit\s+note|debit\s+memo|statement\s+of\s+account|account\s+statement|billing\s+statement|statement|(?:(?:sales|price|vendor|commercial)\s+)?(?:quotation|quote|estimate)(?:\s*[\/\-–—]\s*(?:quotation|quote|estimate))?|bill|payment\s+receipt|official\s+receipt|remittance\s+advice|receipt)$/i.test(
      trimmed,
    )
  ) {
    return true;
  }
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

// ── Contextual Document-Type Classification ──────────────────────────────────
const LINE_ITEM_SHAPE_RE = new RegExp(
  String.raw`^(?:\d+[\.\)]\s+)?(.{3,}?)\s+(-?\d+(?:\.\d+)?)(?:\s*(?:hrs?|hours?|ea|units?|days?|mos?|lic(?:enses?)?|seats?))?(?:\s*[@x×])?\s+` +
    MONEY_TOKEN +
    String.raw`\s+` +
    MONEY_TOKEN +
    '$',
  'i',
);

const PRIOR_DOC_REFERENCE_RE =
  /\b(?:per|prior|previous|original|old|less|applied|against|referencing|ref(?:erence)?\s*(?:to)?|adjustment\s+for|see|from)\s+(?:your\s+|our\s+|prior\s+|previous\s+)?(?:credit\s*(?:note|memo)|debit\s*(?:note|memo)|pro[\s-]?forma|quote|quotation|estimate|statement)\b/i;

export function classifyDocumentType(
  rawEntries: { raw: string; normLine: string; page: number }[],
): { documentType: DocumentType; evidence?: string; page?: number } {
  let hasPayableInvoiceHeader = false;
  let hasInvoiceNumberLabel = false;

  for (let i = 0; i < rawEntries.length; i++) {
    const { raw, normLine } = rawEntries[i];
    if (i < 12) {
      if (
        /^(?:tax\s+invoice|commercial\s+invoice|final\s+invoice|invoice|second\s+notice|past\s+due\s+invoice)$/i.test(
          normLine,
        ) ||
        /\s{2,}(?:tax\s+invoice|commercial\s+invoice|final\s+invoice|invoice|second\s+notice)$/i.test(raw)
      ) {
        hasPayableInvoiceHeader = true;
      }
    }
    if (/^(?:invoice|inv\.?)\s*(?:number|num|no\.?|#)\s*[:#]/i.test(normLine)) {
      hasInvoiceNumberLabel = true;
    }
  }

  for (let i = 0; i < rawEntries.length; i++) {
    const { raw, normLine, page } = rawEntries[i];
    if (LINE_ITEM_SHAPE_RE.test(normLine)) continue;
    if (PRIOR_DOC_REFERENCE_RE.test(normLine)) continue;

    // 1. Explicit "Document Type:" / "Billing Type:" / "Transaction Type:" label
    const explicitTypeMatch = normLine.match(
      /^(?:document|billing|transaction|voucher)\s*type\s*[:#]?\s*(.+)$/i,
    );
    if (explicitTypeMatch) {
      const val = explicitTypeMatch[1].trim();
      if (/\bcredit\s*(?:note|memo|memorandum)\b/i.test(val)) {
        return { documentType: 'CREDIT_NOTE', evidence: normLine, page };
      }
      if (/\bdebit\s*(?:note|memo|memorandum)\b/i.test(val)) {
        return { documentType: 'DEBIT_NOTE', evidence: normLine, page };
      }
      if (/\bpro[\s-]?forma\b/i.test(val)) {
        return { documentType: 'PRO_FORMA', evidence: normLine, page };
      }
      if (/\b(?:statement|account\s+statement)\b/i.test(val)) {
        return { documentType: 'STATEMENT', evidence: normLine, page };
      }
      if (/\b(?:quotation|quote|estimate)\b/i.test(val)) {
        return { documentType: 'QUOTATION', evidence: normLine, page };
      }
      if (/\b(?:receipt|payment\s+receipt|remittance\s+advice)\b/i.test(val)) {
        return { documentType: 'RECEIPT', evidence: normLine, page };
      }
      if (/\bpurchase\s+order\b/i.test(val)) {
        return { documentType: 'PURCHASE_ORDER', evidence: normLine, page };
      }
    }

    // 2. Top-of-document banner / title (first 12 lines or page-top lines)
    if (i < 12) {
      if (
        /^(?:tax\s+)?credit\s*(?:note|memo|memorandum)$/i.test(normLine) ||
        /\s{2,}(?:tax\s+)?credit\s*(?:note|memo|memorandum)$/i.test(raw) ||
        /\b(?:credit\s+note|credit\s+memo)\b$/i.test(normLine) && !/invoice|adjustment|discount|line/i.test(normLine.replace(/\b(?:credit\s+note|credit\s+memo)\b$/i, ''))
      ) {
        return { documentType: 'CREDIT_NOTE', evidence: normLine, page };
      }
      if (
        /^debit\s*(?:note|memo|memorandum)$/i.test(normLine) ||
        /\s{2,}debit\s*(?:note|memo|memorandum)$/i.test(raw)
      ) {
        return { documentType: 'DEBIT_NOTE', evidence: normLine, page };
      }
      if (
        /^pro[\s-]?forma(?:\s+invoice)?$/i.test(normLine) ||
        /\s{2,}pro[\s-]?forma(?:\s+invoice)?$/i.test(raw) ||
        /\bpro[\s-]?forma\s+invoice\b/i.test(normLine)
      ) {
        return { documentType: 'PRO_FORMA', evidence: normLine, page };
      }
      if (
        /^(?:statement\s+of\s+account|account\s+statement|monthly\s+statement|billing\s+statement|statement)$/i.test(
          normLine,
        ) ||
        /\s{2,}(?:statement\s+of\s+account|account\s+statement|monthly\s+statement|billing\s+statement|statement)$/i.test(
          raw,
        )
      ) {
        return { documentType: 'STATEMENT', evidence: normLine, page };
      }
      if (
        /^(?:(?:sales|price|vendor|commercial)\s+)?(?:quotation|quote|estimate)(?:\s*[\/\-–—]\s*(?:quotation|quote|estimate))?$/i.test(
          normLine,
        ) ||
        /\s{2,}(?:(?:sales|price|vendor|commercial)\s+)?(?:quotation|quote|estimate)(?:\s*[\/\-–—]\s*(?:quotation|quote|estimate))?$/i.test(
          raw,
        )
      ) {
        return { documentType: 'QUOTATION', evidence: normLine, page };
      }
      if (
        !hasPayableInvoiceHeader &&
        !hasInvoiceNumberLabel &&
        (/^purchase\s+order$/i.test(normLine) || /\s{2,}purchase\s+order$/i.test(raw))
      ) {
        return { documentType: 'PURCHASE_ORDER', evidence: normLine, page };
      }
      if (
        !hasPayableInvoiceHeader &&
        (/^(?:payment\s+receipt|official\s+receipt|receipt|remittance\s+advice)$/i.test(normLine) ||
          /\s{2,}(?:payment\s+receipt|official\s+receipt|receipt|remittance\s+advice)$/i.test(raw))
      ) {
        return { documentType: 'RECEIPT', evidence: normLine, page };
      }
    }

    // 3. Authoritative non-payable metadata labels & notices anywhere in document
    if (
      /^(?:credit\s*(?:note|memo)\s*(?:number|num|no\.?|#|id|date)|total\s+credit|credit\s+amount|amount\s+credited)\s*[:#]/i.test(
        normLine,
      )
    ) {
      return { documentType: 'CREDIT_NOTE', evidence: normLine, page };
    }
    if (/^(?:debit\s*(?:note|memo)\s*(?:number|num|no\.?|#|id|date))\s*[:#]/i.test(normLine)) {
      return { documentType: 'DEBIT_NOTE', evidence: normLine, page };
    }
    if (
      /^(?:pro[\s-]?forma\s*(?:invoice\s*)?(?:number|num|no\.?|#|id|date))\s*[:#]/i.test(normLine) ||
      /\b(?:this\s+is\s+a\s+pro[\s-]?forma(?:\s+invoice)?|not\s+a\s+tax\s+invoice|do\s+not\s+pay\s*[—\-–]?\s*pro[\s-]?forma)\b/i.test(
        normLine,
      )
    ) {
      return { documentType: 'PRO_FORMA', evidence: normLine, page };
    }
    if (
      /^(?:statement\s*(?:number|num|no\.?|#|date|period)|closing\s+balance|account\s+summary)\s*[:#]/i.test(
        normLine,
      ) &&
      !hasPayableInvoiceHeader
    ) {
      return { documentType: 'STATEMENT', evidence: normLine, page };
    }
    if (
      /^(?:quotation|quote|estimate)\s*(?:number|num|no\.?|#|id|valid\s+until|expiry)\s*[:#]/i.test(
        normLine,
      ) &&
      !hasPayableInvoiceHeader
    ) {
      return { documentType: 'QUOTATION', evidence: normLine, page };
    }
  }

  return { documentType: 'PAYABLE_INVOICE' };
}

// ── Currency Detection (Contextual, Preserving Unsupported, Unknown & Contradictory) ──
const DOLLAR_FAMILY_ISO = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']);

function symbolToCurrencyCode(sym: string): string {
  const normalized = sym.toUpperCase();
  return normalized === '€'
    ? 'EUR'
    : normalized === '£'
      ? 'GBP'
      : normalized === '¥'
        ? 'JPY'
        : normalized === '₹'
          ? 'INR'
          : normalized === 'US$'
            ? 'USD'
            : normalized === 'C$' || normalized === 'CA$'
              ? 'CAD'
              : normalized === 'A$' || normalized === 'AU$'
                ? 'AUD'
                : normalized === 'NZ$'
                  ? 'NZD'
                  : normalized === 'S$'
                    ? 'SGD'
                    : normalized === 'HK$'
                      ? 'HKD'
                      : normalized === 'MX$'
                        ? 'MXN'
                        : normalized === 'R$'
                          ? 'BRL'
                          : 'USD';
}

// Strip non-monetary identifier segments ("Invoice No: AUD-1001", "PO Number: EUR-4501", "Ref: CAD-99", etc.)
// and hyphenated identifier tokens ("AUD-1001", "EUR-4501") before scanning a line for currency markers.
function stripIdentifierTokensForCurrency(line: string): string {
  return line
    .replace(
      /\b(?:invoice|inv\.?|bill|document|voucher|credit\s*note|pro\s*forma|quote|quotation|p\.?o\.?|purchase\s*order|ref(?:erence)?|customer\s*ref|order|account|acct|routing|iban|swift|tax\s*id|ein|abn|gst\s*reg|vat\s*reg|sku|item|part|model|contract|project)\s*(?:number|num|no\.?|ref(?:erence)?(?:\s*#)?|#|id|code)?\s*[:#]?\s*[A-Z0-9][A-Z0-9\-_/]{1,24}/gi,
      ' ',
    )
    .replace(/\b[A-Z]{2,4}-[A-Z0-9\-]+\b/g, ' ');
}

const FOREIGN_DOLLAR_JURISDICTION_RE =
  /\b(?:australia|sydney|melbourne|brisbane|perth|adelaide|canberra|new\s+south\s+wales|\bnsw\b|victoria|\bvic\b|queensland|\bqld\b|\babn\b|\bacn\b|pty\s+ltd|canada|toronto|vancouver|montreal|ottawa|calgary|edmonton|ontario|quebec|british\s+columbia|alberta|gst\/hst|\bhst\b|new\s+zealand|auckland|wellington|christchurch|\bnzbn\b|singapore|\buen\b|hong\s+kong|kowloon|taiwan|taipei|mexico|\brfc\b)\b|\.(?:com\.au|co\.nz|com\.sg|com\.hk|ca)\b/i;

const US_JURISDICTION_RE =
  /\b(?:united\s+states(?:\s+of\s+america)?|\busa\b|\bu\.s\.a\.?\b|\bein\b|tax\s*id\s*[:#]?\s*\d{2}-\d{7}|(?:san\s+francisco|oakland|alameda|long\s+beach|los\s+angeles|san\s+diego|san\s+jose|sacramento|austin|dallas|houston|new\s+york|chicago|gary|seattle|boston|atlanta|denver|phoenix|miami|portland)[,\s]+(?:CA|TX|IN|NY|IL|WA|MA|GA|CO|AZ|FL|OR)\b|[,\s]+(?:CA|TX|IN|NY|IL|WA|MA|GA|CO|AZ|FL|OR|PA|OH|MI|NC|NJ|VA)\s+\d{5}(?:-\d{4})?\b)\b/i;

const AMBIGUOUS_DOLLAR_DECLARATION_RE =
  /\b(?:currency\s*[:#]?\s*(?:\$|dollars?|dlr)\b|all\s+(?:amounts|figures|prices|totals)\s+(?:are\s+)?in\s+(?:\$|dollars?)\b)/i;

function detectCurrencyFromEntries(
  rawEntries: { raw: string; normLine: string; page: number }[],
  vendorMatch: VendorMatchResult,
  fullText: string,
): {
  currency: string;
  evidence?: string;
  page?: number;
  candidates: FieldCandidate[];
} {
  const codeEvidenceMap = new Map<string, { line: string; page: number; priority: number }>();
  const candidates: FieldCandidate[] = [];
  const seenCandidateKeys = new Set<string>();
  let bareDollarBest: { line: string; page: number; priority: number } | null = null;
  let hasBareDollar = false;

  const recordCodeEvidence = (code: string, line: string, page: number, priority: number, label?: string) => {
    const upper = code.toUpperCase();
    const existing = codeEvidenceMap.get(upper);
    if (!existing || priority > existing.priority) {
      codeEvidenceMap.set(upper, { line, page, priority });
    }
    const key = `${upper}::${page}::${line}`;
    if (!seenCandidateKeys.has(key)) {
      seenCandidateKeys.add(key);
      candidates.push({
        value: upper,
        normalized: upper,
        source: line,
        page,
        ...(label ? { label } : {}),
      });
    }
  };

  // Prefix ISO code followed by whitespace or $ before a number (never matches "AUD-1001")
  const prefixIsoRe = new RegExp(
    String.raw`\b(${ISO_CUR_CODES})(?:(?:\s+|\s*:\s*)(?:US\$|C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$)?|(?=\$))\s*(-?\d[\d,]*(?:\.\d{1,6})?)\b`,
    'gi',
  );
  const amountWithCurRe = new RegExp(
    String.raw`(US\$|C\$|CA\$|A\$|AU\$|NZ\$|S\$|HK\$|MX\$|R\$|\$|€|£|¥|₹)?\s*(-?[\d,]+(?:\.\d{1,6})?)(?:\s+(${ISO_CUR_CODES})\b)?`,
    'gi',
  );

  for (const entry of rawEntries) {
    const { normLine, page } = entry;
    const isSummaryLine =
      /\b(?:total\s*(?:due|amount|payable|credit)?|amount\s*(?:due|credited)|balance\s*due|closing\s*balance|grand\s*total|sub[\s-]?total)\b/i.test(
        normLine,
      );
    const basePriority = isSummaryLine ? 3 : 1;

    // 1. Authoritative header / summary currency declarations ("Currency: USD", "Total (USD)", "All amounts in EUR")
    const hdr =
      normLine.match(/\b(?:settlement\s+|billing\s+|invoice\s+)?currency\s*[:#]?\s*([A-Z]{3})\b/i) ??
      normLine.match(/\ball\s+(?:amounts|figures|prices|totals)\s+(?:are\s+)?in\s+([A-Z]{3})\b/i) ??
      normLine.match(
        /\b(?:total|sub[\s-]?total|amount\s*due|balance\s*due|grand\s*total)\s*\(\s*([A-Z]{3})\s*\)/i,
      );
    if (hdr) {
      const code = hdr[1].toUpperCase();
      if (!/^(?:INV|TAX|VAT|GST|QTY|NET|DUE|FOR|AND|THE|REF|NUM|DOC)$/.test(code)) {
        recordCodeEvidence(code, normLine, page, 4, hdr[0].trim());
      }
    }

    // 2. Scan amount-adjacent tokens on identifier-stripped line
    const cleanedLine = stripIdentifierTokensForCurrency(normLine);

    for (const m of cleanedLine.matchAll(prefixIsoRe)) {
      recordCodeEvidence(m[1].toUpperCase(), normLine, page, basePriority + 1, m[0].trim());
    }

    for (const m of cleanedLine.matchAll(amountWithCurRe)) {
      const sym = m[1];
      const numPart = m[2];
      const trailingIso = m[3]?.toUpperCase();
      if (!sym && !trailingIso) continue;
      if (!/\d/.test(numPart)) continue;
      if (sym && !trailingIso && !/\.\d/.test(numPart) && !/,/.test(numPart) && numPart.length < 2) {
        continue;
      }

      if (sym && trailingIso) {
        recordCodeEvidence(trailingIso, normLine, page, basePriority + 1, m[0].trim());
        if (sym === '$') {
          if (!DOLLAR_FAMILY_ISO.has(trailingIso)) {
            recordCodeEvidence('USD', normLine, page, basePriority, m[0].trim());
          }
        } else {
          recordCodeEvidence(symbolToCurrencyCode(sym), normLine, page, basePriority + 1, m[0].trim());
        }
      } else if (trailingIso) {
        recordCodeEvidence(trailingIso, normLine, page, basePriority + 1, m[0].trim());
      } else if (sym) {
        if (sym === '$') {
          hasBareDollar = true;
          if (!bareDollarBest || basePriority > bareDollarBest.priority) {
            bareDollarBest = { line: normLine, page, priority: basePriority };
          }
        } else {
          recordCodeEvidence(symbolToCurrencyCode(sym), normLine, page, basePriority + 1, m[0].trim());
        }
      }
    }
  }

  const explicitCodes = [...codeEvidenceMap.keys()];

  if (explicitCodes.length === 0) {
    if (hasBareDollar && bareDollarBest) {
      const hasForeignJurisdiction = FOREIGN_DOLLAR_JURISDICTION_RE.test(fullText);
      const hasAmbiguousDeclaration = AMBIGUOUS_DOLLAR_DECLARATION_RE.test(fullText);
      const hasUsJurisdiction = US_JURISDICTION_RE.test(fullText);
      const hasKnownUsVendorContext = Boolean(
        vendorMatch.id || vendorMatch.candidateVendorId || vendorMatch.candidates.length > 0,
      );
      const hasKnownUsPoContext = /\bPO-450[1-7]\b/i.test(fullText);
      const hasSupportedUsdContext =
        !hasForeignJurisdiction &&
        !hasAmbiguousDeclaration &&
        (hasUsJurisdiction || hasKnownUsVendorContext || hasKnownUsPoContext);

      if (!hasSupportedUsdContext) {
        return {
          currency: 'AMBIGUOUS_DOLLAR',
          evidence: `${bareDollarBest.line} (bare "$" without explicit USD or supported US jurisdiction evidence)`,
          page: bareDollarBest.page,
          candidates,
        };
      }
      return {
        currency: 'USD',
        evidence: bareDollarBest.line,
        page: bareDollarBest.page,
        candidates,
      };
    }
    return {
      currency: 'UNKNOWN',
      evidence: 'No currency symbol or ISO code found on invoice amounts',
      candidates,
    };
  }

  if (explicitCodes.length === 1) {
    const onlyCode = explicitCodes[0];
    const info = codeEvidenceMap.get(onlyCode)!;
    if (hasBareDollar && !DOLLAR_FAMILY_ISO.has(onlyCode)) {
      const bareLine = bareDollarBest?.line ?? '$';
      return {
        currency: 'MIXED',
        evidence: `Contradictory currencies detected: USD (${bareLine}) vs. ${onlyCode} (${info.line})`,
        page: info.page,
        candidates: [
          ...(bareDollarBest
            ? [{ value: 'USD', normalized: 'USD', source: bareDollarBest.line, page: bareDollarBest.page }]
            : []),
          ...candidates,
        ],
      };
    }
    return {
      currency: onlyCode,
      evidence: info.line,
      page: info.page,
      candidates,
    };
  }

  const snippetParts = explicitCodes.map((c) => {
    const info = codeEvidenceMap.get(c)!;
    return `${c} (${info.line})`;
  });
  const firstPage = codeEvidenceMap.get(explicitCodes[0])?.page;
  return {
    currency: 'MIXED',
    evidence: `Contradictory currencies detected: ${explicitCodes.join(', ')} — ${snippetParts.slice(0, 2).join(' vs. ')}`,
    page: firstPage,
    candidates,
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
  const fieldConflicts: FieldConflict[] = [];

  // 0. Contextual Document Type Classification
  const docTypeInfo = classifyDocumentType(rawEntries);

  // 1. Vendor (issuer-aware, conservative exact/alias matching vs candidate suggestion)
  const v = matchVendor(text, pageLines);
  if (v.ambiguous && v.candidates.length >= 2) {
    fieldConflicts.push({
      field: 'vendorName',
      code: 'AMBIGUOUS_VENDOR',
      candidates: v.candidates.map((cand) => ({
        value: cand,
        normalized: cand.toUpperCase(),
        source: v.line ?? cand,
        page: v.page ?? 1,
        label: 'Issuer Header',
      })),
    });
  }

  // 2. Invoice number — collect all authoritative candidates, deduplicate by normalized identity
  const INV_LABEL_RE =
    /(?:invoice|inv\.?|bill|document|voucher|credit\s*(?:note|memo)|pro[\s-]?forma|statement|quote|quotation)\s*(?:number|num|no\.?|ref(?:erence)?(?:\s*#)?|#|id)\s*[:#]?\s*([A-Z0-9][A-Z0-9\- /]{0,24})/i;
  const NON_AUTH_INV_CONTEXT_RE =
    /\b(?:prior|previous|original|old|ref(?:erencing|erence\s+to)?|against|replaces|supersedes|credit\s+for|applied\s+to|per)\s+(?:invoice|inv\.?|bill|credit\s*(?:note|memo))\b|\b(?:account|acct|routing|iban|swift|aba)\b/i;

  const invCandidates: FieldCandidate[] = [];
  const invNormMap = new Map<string, FieldCandidate>();

  for (const e of rawEntries) {
    if (LINE_ITEM_SHAPE_RE.test(e.normLine)) continue;
    if (NON_AUTH_INV_CONTEXT_RE.test(e.normLine)) continue;
    const m = e.normLine.match(INV_LABEL_RE);
    if (!m) continue;
    const rawVal = m[1]
      .trim()
      .replace(
        /\s+(?:invoice\s*)?(?:date|issue\s*date|due\s*date|po\b|p\.o\.|purchase\s*order|terms|due|bill\s*to|ship\s*to|customer|invoice\s*(?:no|number|#)).*$/i,
        '',
      )
      .trim();
    const normVal = normalizeInvoiceNo(rawVal);
    if (!rawVal || !normVal) continue;
    const cand: FieldCandidate = {
      value: rawVal,
      normalized: normVal,
      source: e.normLine,
      page: e.page,
      label: 'Invoice Number',
    };
    if (!invNormMap.has(normVal)) {
      invNormMap.set(normVal, cand);
      invCandidates.push(cand);
    }
  }

  const primaryInv = invCandidates[0] ?? null;
  const invoiceNumber = primaryInv
    ? field(primaryInv.value, invCandidates.length > 1 ? 0.5 : 0.95, primaryInv.source, primaryInv.page)
    : field<string>(null, 0);

  if (invCandidates.length > 1) {
    fieldConflicts.push({
      field: 'invoiceNumber',
      code: 'CONFLICTING_INVOICE_NUMBER',
      candidates: invCandidates,
    });
  }

  // 3. Date — Invoice Date / Issue Date / Billing Date MUST take precedence over Due Date; collect all distinct candidates
  const EXPLICIT_INV_DATE_RE =
    /\b(?:(?:invoice|issue|billing)\s*date|date\s*of\s*issue)\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i;
  const GENERIC_DATE_RE =
    /(?<!\b(?:due|payment|maturity|delivery|ship(?:ping)?|service|order|prior|original|po|purchase\s+order)\s+)\bdate\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i;

  const dateCandidates: FieldCandidate[] = [];
  const dateNormMap = new Map<string, FieldCandidate>();
  let invalidDateRaw: string | undefined;
  let invalidDateEntry = null as { normLine: string; page: number } | null;
  let dateAmbiguous = false;

  const collectDateCandidates = (re: RegExp, labelName: string) => {
    for (const e of rawEntries) {
      if (LINE_ITEM_SHAPE_RE.test(e.normLine)) continue;
      const m = e.normLine.match(re);
      if (!m) continue;
      const rawDateSegment = m[1]
        .replace(
          /\s+(?:due\s*date|payment\s*due|invoice\s*date|issue\s*date|terms|po\b|p\.?o\.?|purchase\s*order).*$/i,
          '',
        )
        .trim();
      const parsed = parseDateWithMeta(rawDateSegment);
      if (parsed.invalid) {
        if (!invalidDateRaw) {
          invalidDateRaw = parsed.rawToken || rawDateSegment;
          invalidDateEntry = { normLine: e.normLine, page: e.page };
        }
      } else if (parsed.value) {
        if (parsed.ambiguous) dateAmbiguous = true;
        if (!dateNormMap.has(parsed.value)) {
          const cand: FieldCandidate = {
            value: parsed.value,
            normalized: parsed.value,
            source: e.normLine,
            page: e.page,
            label: labelName,
          };
          dateNormMap.set(parsed.value, cand);
          dateCandidates.push(cand);
        }
      }
    }
  };

  collectDateCandidates(EXPLICIT_INV_DATE_RE, 'Invoice Date');
  if (dateCandidates.length === 0 && !invalidDateRaw) {
    collectDateCandidates(GENERIC_DATE_RE, 'Date');
  }

  let invoiceDate = field<string>(null, 0);
  if (invalidDateRaw && dateCandidates.length === 0) {
    invoiceDate = field<string>(null, 0, invalidDateEntry?.normLine, invalidDateEntry?.page);
  } else if (dateCandidates.length > 0) {
    const primaryDt = dateCandidates[0];
    invoiceDate = field(
      primaryDt.value,
      dateAmbiguous || dateCandidates.length > 1 ? 0.55 : 0.92,
      primaryDt.source,
      primaryDt.page,
    );
  }

  if (dateCandidates.length > 1) {
    fieldConflicts.push({
      field: 'invoiceDate',
      code: 'CONFLICTING_DATE',
      candidates: dateCandidates,
    });
  }

  const dueDtEntry = findEntry(/\b(?:due\s*date|payment\s*due)\s*[:]?\s*([A-Za-z0-9,\/\- ]{5,})/i);
  const dueDateVal = dueDtEntry ? parseDate(dueDtEntry.m![1]) : null;
  const dueDate = dueDateVal ? field(dueDateVal, 0.9, dueDtEntry!.e.normLine, dueDtEntry!.e.page) : undefined;

  // 4. PO reference — collect all authoritative PO references across lines and multi-PO lists ("PO-4501 / PO-4502")
  const PO_LINE_RE =
    /\b(?:P\.?O\.?|purchase\s*order)(?!\s*box)\s*(?:number|numbers|no\.?|#|ref(?:erence)?\.?|s)?\s*[:#]?\s*(.+)$/i;
  const NON_AUTH_PO_CONTEXT_RE =
    /\b(?:prior|previous|old|superseded|cancelled|canceled)\s+(?:P\.?O\.?|purchase\s*order)\b/i;

  const poCandidates: FieldCandidate[] = [];
  const poNormMap = new Map<string, FieldCandidate>();

  for (const e of rawEntries) {
    if (LINE_ITEM_SHAPE_RE.test(e.normLine)) continue;
    if (NON_AUTH_PO_CONTEXT_RE.test(e.normLine)) continue;
    const m = e.normLine.match(PO_LINE_RE);
    if (!m) continue;
    const tail = m[1]
      .replace(/\s+(?:terms|invoice\s*(?:date|no|number|#)|due\s*date|ship\s*to|bill\s*to|payment).*$/i, '')
      .trim();

    // Extract one or more PO tokens on the PO line (e.g. "PO-4501", "4501", "PO-4501 / PO-4502", "PO-4501, PO-4502")
    const explicitPoTokens = [...tail.matchAll(/\b(?:PO[-\s]?)([A-Z0-9]{4,10})\b/gi)].map((x) =>
      x[1].toUpperCase(),
    );
    const tokensToRecord: string[] = [];
    if (explicitPoTokens.length > 0) {
      tokensToRecord.push(...explicitPoTokens);
    } else {
      const bareMatch = tail.match(/^([A-Z0-9]{4,10})\b/i);
      if (bareMatch) tokensToRecord.push(bareMatch[1].toUpperCase());
    }

    for (const rawTok of tokensToRecord) {
      if (!/\d/.test(rawTok)) continue;
      const cleanCode = `PO-${rawTok.replace(/^PO[-\s]?/i, '')}`;
      if (!poNormMap.has(cleanCode)) {
        const cand: FieldCandidate = {
          value: cleanCode,
          normalized: cleanCode,
          source: e.normLine,
          page: e.page,
          label: 'PO Number',
        };
        poNormMap.set(cleanCode, cand);
        poCandidates.push(cand);
      }
    }
  }

  const primaryPo = poCandidates[0] ?? null;
  const poNumber = primaryPo
    ? field(primaryPo.value, poCandidates.length > 1 ? 0.5 : 0.95, primaryPo.source, primaryPo.page)
    : field<string>(null, 0);

  if (poCandidates.length > 1) {
    fieldConflicts.push({
      field: 'poNumber',
      code: 'CONFLICTING_PO_NUMBER',
      candidates: poCandidates,
    });
  }

  // 5. Amounts (Subtotal, Tax, Total) with strict formatting, precision & sign validation + Total conflict detection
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

  const TOTAL_LINE_RE = new RegExp(
    String.raw`(?<!(?:sub|page|running|carried|prior|previous|original|paid|discount|tax|shipping|line|item|po|authorized|remaining)[\s-]?)\b(?:total\s*(?:due|amount|payable|credit)?|amount\s*(?:due|credited)|balance\s*due|closing\s*balance|grand\s*total)(?:\s*\([^)]*\))?\s*[:]?\s*` +
      MONEY_TOKEN,
    'i',
  );
  const NON_AUTH_TOTAL_LINE_RE =
    /\b(?:sub[\s-]?total|page\s+total|running\s+total|prior\s+balance|previous\s+balance|opening\s+balance|original\s+total|total\s+(?:tax|vat|gst|qty|quantity|hours|weight|items|units|discount|paid))\b/i;

  const totalCandidates: FieldCandidate[] = [];
  const totalCentsMap = new Map<string, FieldCandidate>();
  let lastValidTotal: { value: number; source: string; page: number } | null = null;

  for (const e of rawEntries) {
    if (LINE_ITEM_SHAPE_RE.test(e.normLine)) continue;
    if (NON_AUTH_TOTAL_LINE_RE.test(e.normLine)) continue;
    const m = e.normLine.match(TOTAL_LINE_RE);
    if (!m) continue;
    const p = parseMoneyStrict(m[1]);
    if (p.malformedFormat) {
      malformedAmounts.push(`Total (${m[1]})`);
    } else if (p.invalidPrecision || p.negative || p.value == null || p.value <= 0) {
      invalidAmounts.push(`Total (${m[1]})`);
    } else {
      lastValidTotal = { value: p.value, source: e.normLine, page: e.page };
      const centsKey = String(Math.round(p.value * 100));
      if (!totalCentsMap.has(centsKey)) {
        const cand: FieldCandidate = {
          value: p.value.toFixed(2),
          normalized: centsKey,
          source: e.normLine,
          page: e.page,
          label: 'Total Due',
        };
        totalCentsMap.set(centsKey, cand);
        totalCandidates.push(cand);
      }
    }
  }

  let total = field<number>(null, 0);
  if (lastValidTotal) {
    total = field(
      lastValidTotal.value,
      totalCandidates.length > 1 ? 0.5 : 0.95,
      lastValidTotal.source,
      lastValidTotal.page,
    );
  }

  if (totalCandidates.length > 1) {
    fieldConflicts.push({
      field: 'total',
      code: 'CONFLICTING_TOTAL',
      candidates: totalCandidates,
    });
  }

  const taxInclusive =
    /(?:incl(?:\.|uded|uding|usive)?\s*(?:in\s+total\s*)?(?:of\s*)?(?:\d+(?:\.\d+)?%\s*)?(?:sales\s*)?(?:tax|vat|gst)|(?:tax|vat|gst)\b[^.\n]{0,40}\bincl(?:\.|uded|uding|usive)\b)/i.test(
      text,
    );
  const taxRateMatch = text.match(
    /\b(?:(?:sales\s*)?(?:tax|vat|gst)\s*\(?|incl(?:\.|uding|usive)?\s*(?:of\s*)?)(\d+(?:\.\d+)?)%\s*(?:(?:sales\s*)?(?:tax|vat|gst))?/i,
  );
  const taxRatePct = taxRateMatch ? Number(taxRateMatch[1]) : null;

  // 6. Line items: 4-column "<desc> <qty [unit]> <unitPrice> <amount>"
  const lineItems: LineItem[] = [];
  const SUMMARY_LINE_RE =
    /^(?:sub[\s-]?total|total|tax|vat|gst|sales\s*tax|amount\s*due|balance\s*due|grand\s*total|discount|shipping)\b/i;

  for (const e of rawEntries) {
    const m = e.normLine.match(LINE_ITEM_SHAPE_RE);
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
      /\b(?:sub[\s-]?total|total|tax|vat|gst|amount\s*due|balance\s*due|grand\s*total|invoice|date|due\s*date|issue\s*date|purchase\s*order|p\.?o\.?|remit|payment|bank|routing|account|iban|swift|bill\s*to|ship\s*to|sold\s*to|terms|tax\s*id|ein|credit\s*note|pro\s*forma|second\s*notice|statement)\b/i;

    const FLAT_RAW_RE = new RegExp(
      String.raw`^(?:\d+[\.\)]\s+)?([A-Za-z][A-Za-z0-9 ,.&()\/\-]{4,}?)\s{2,}(` + MONEY_TOKEN + ')$',
      'i',
    );
    const FLAT_CUR_RE = new RegExp(
      String.raw`^(?:\d+[\.\)]\s+)?([A-Za-z][A-Za-z0-9 ,.&()\/\-]{4,}?)\s+(` + MONEY_TOKEN + ')$',
      'i',
    );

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
          } else if (
            parsedAmt.invalidPrecision ||
            parsedAmt.negative ||
            parsedAmt.value == null ||
            parsedAmt.value <= 0
          ) {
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

  const {
    currency,
    evidence: currencyEvidence,
    page: currencyPage,
    candidates: currencyCandidates,
  } = detectCurrencyFromEntries(rawEntries, v, text);

  if (currency === 'MIXED' && currencyCandidates.length > 1) {
    fieldConflicts.push({
      field: 'currency',
      code: 'CONFLICTING_CURRENCY',
      candidates: currencyCandidates,
    });
  }

  return {
    documentType: docTypeInfo.documentType,
    ...(docTypeInfo.evidence ? { documentTypeEvidence: docTypeInfo.evidence } : {}),
    ...(docTypeInfo.page != null ? { documentTypePage: docTypeInfo.page } : {}),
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
    ...(poCandidates.length > 1 ? { referencedPoNumbers: poCandidates.map((c) => c.value) } : {}),
    subtotal,
    tax,
    ...(taxRatePct != null ? { taxRatePct } : {}),
    total,
    currency,
    ...(currencyEvidence ? { currencyEvidence } : {}),
    ...(currencyPage != null ? { currencyPage } : {}),
    taxInclusive,
    lineItems,
    ...(invalidAmounts.length ? { invalidAmounts } : {}),
    ...(malformedAmounts.length ? { malformedAmounts } : {}),
    ...(fieldConflicts.length ? { fieldConflicts } : {}),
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
