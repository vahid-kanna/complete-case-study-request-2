import { extractPdfText, normalizeInvoiceNo, parseInvoice, sha256 } from './extract';
import { RULES, VENDORS, fmtMoney, toleranceFor } from './referenceData';
import { store } from './store';
import type { Decision, ExtractedInvoice, PurchaseOrder, Reason, Run, RunOutput, StageResult, StageStatus } from './types';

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

type StageId = (typeof STAGE_DEFS)[number]['id'];

const RANK: Record<Decision, number> = { APPROVED: 0, REVIEW: 1, HOLD: 2, REJECTED: 3 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PipelineOptions {
  stepDelayMs?: number;
  source: 'upload' | 'sample';
  sampleId?: string;
  onUpdate: (run: Run) => void;
}

export async function runPipeline(file: File, opts: PipelineOptions): Promise<Run> {
  const delay = opts.stepDelayMs ?? 450;
  const run: Run = {
    id: 'RUN-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(),
    fileName: file.name,
    fileSize: file.size,
    fileHash: '',
    source: opts.source,
    sampleId: opts.sampleId,
    startedAt: Date.now(),
    status: 'running',
    stages: STAGE_DEFS.map((s) => ({ ...s, status: 'pending' as StageStatus, logs: [] })),
  };
  const reasons: Reason[] = [];
  let floor: Decision = 'APPROVED';
  let owner = 'AP Team';
  let nextAction = '';
  let matchedPO: PurchaseOrder | null = null;
  let poMatchMethod: RunOutput['poMatchMethod'] = 'none';
  let confidence = 1;
  let inv: ExtractedInvoice | undefined;

  const push = () => {
    const snap = structuredClone(run);
    store.upsertRun(snap);
    opts.onUpdate(snap);
  };
  const stage = (id: StageId) => run.stages.find((s) => s.id === id)!;
  const log = (s: StageResult, level: 'info' | 'ok' | 'warn' | 'error', text: string) => {
    s.logs.push({ level, text });
    push();
  };
  const raise = (d: Decision, r: Reason) => {
    reasons.push(r);
    if (RANK[d] > RANK[floor]) floor = d;
  };

  async function step(id: StageId, fn: (s: StageResult) => Promise<StageStatus | void>) {
    const s = stage(id);
    s.status = 'running';
    s.startedAt = performance.now();
    push();
    await sleep(delay * 0.5);
    let status: StageStatus = 'pass';
    try {
      status = (await fn(s)) ?? 'pass';
    } catch (e) {
      status = 'fail';
      log(s, 'error', `Unhandled error: ${(e as Error).message}`);
      raise('REVIEW', { code: 'SYSTEM_ERROR', severity: 'block', text: `Processing error in "${s.name}": ${(e as Error).message}` });
    }
    await sleep(delay * 0.5);
    s.status = status;
    s.durationMs = Math.round(performance.now() - s.startedAt);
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
    buf = await file.arrayBuffer();
    const head = new TextDecoder().decode(buf.slice(0, 5));
    log(s, 'info', `Received "${file.name}" (${(file.size / 1024).toFixed(1)} KB)`);
    if (head !== '%PDF-') {
      log(s, 'error', `File signature is "${head.replace(/[^\x20-\x7e]/g, '?')}", not a PDF`);
      raise('REJECTED', { code: 'NOT_PDF', severity: 'block', text: 'The attachment is not a PDF. Ask the vendor to resend the invoice as a PDF.' });
      owner = 'AP Inbox';
      nextAction = 'Reply to the vendor asking for a PDF invoice.';
      s.summary = 'Not a PDF';
      return 'fail';
    }
    run.fileHash = await sha256(buf);
    log(s, 'ok', `Valid PDF · SHA-256 ${run.fileHash.slice(0, 16)}…`);
    const sameFile = store.get().ledger.find((l) => l.fileHash === run.fileHash);
    if (sameFile) {
      log(s, 'warn', `This exact file was already processed in ${sameFile.runId}`);
    }
    s.summary = 'PDF fingerprinted';
  });
  if (ingest === 'fail') {
    skipRest('ocr', 'Stopped at ingest');
    return finish();
  }

  // 2. READ DOCUMENT ──────────────────────────────────────────────────────
  let text = '';
  const ocr = await step('ocr', async (s) => {
    const res = await extractPdfText(buf!);
    text = res.text;
    log(s, 'info', `${res.pages} page(s) parsed · ${res.lines.length} text lines · ${text.length} characters`);
    if (text.replace(/\s/g, '').length < RULES.minTextChars) {
      log(s, 'error', res.hasImages ? 'Page is an embedded image with no text layer, so this is a scanned document' : 'No usable text found in document');
      log(s, 'warn', 'Not guessing amounts from an image. Sending to the manual keying / OCR queue.');
      raise('REVIEW', {
        code: 'SCANNED_NO_TEXT',
        severity: 'block',
        text: 'Scanned / image-only PDF. There is no machine-readable text, so none of the amounts can be trusted for an automated decision.',
      });
      owner = 'AP Data Entry queue';
      nextAction = 'Key in the header fields (or run them through OCR), then re-submit. All financial checks will run again on the keyed data.';
      confidence = 0;
      s.summary = 'Image-only PDF, routed to manual queue';
      return 'fail';
    }
    log(s, 'ok', 'Text layer found');
    s.summary = `${res.lines.length} lines of text`;
  });
  if (ocr === 'fail') {
    skipRest('extract', 'No readable text');
    return finish();
  }

  // 3. EXTRACT ────────────────────────────────────────────────────────────
  await step('extract', async (s) => {
    inv = parseInvoice(text);
    run.extracted = inv;
    const f = (label: string, v: { value: unknown; confidence: number }, fmt?: (x: never) => string) => {
      if (v.value == null) log(s, 'warn', `${label}: not found`);
      else log(s, 'ok', `${label}: ${fmt ? fmt(v.value as never) : String(v.value)}  (${Math.round(v.confidence * 100)}%)`);
    };
    f('Vendor', inv.vendorName);
    f('Invoice #', inv.invoiceNumber);
    f('Invoice date', inv.invoiceDate);
    f('PO reference', inv.poNumber);
    log(s, 'info', `Line items: ${inv.lineItems.length}`);
    f('Subtotal', inv.subtotal, fmtMoney);
    if (inv.taxInclusive) log(s, 'info', 'Tax: included in total (tax-inclusive invoice)');
    else f('Tax', inv.tax, fmtMoney);
    f('Total', inv.total, fmtMoney);
    const found = [inv.vendorName, inv.invoiceNumber, inv.invoiceDate, inv.total].filter((x) => x.value != null);
    confidence = found.length ? found.reduce((a, b) => a + b.confidence, 0) / 4 : 0;
    s.summary = `${found.length}/4 key fields · ${Math.round(confidence * 100)}% confidence`;
    return found.length === 4 ? 'pass' : 'warn';
  });

  // 4. VALIDATE ───────────────────────────────────────────────────────────
  await step('validate', async (s) => {
    const x = inv!;
    let st: StageStatus = 'pass';
    const missing: string[] = [];
    if (!x.invoiceNumber.value) missing.push('invoice number');
    if (!x.total.value) missing.push('total amount');
    if (!x.invoiceDate.value) missing.push('invoice date');
    if (missing.length) {
      log(s, 'error', `Missing required: ${missing.join(', ')}`);
      raise('HOLD', { code: 'MISSING_FIELDS', severity: 'block', text: `The invoice is missing: ${missing.join(', ')}. It can't be posted without these.` });
      owner = 'AP Team → vendor';
      nextAction = `Ask the vendor for a corrected invoice that includes ${missing.join(', ')}.`;
      st = 'fail';
    } else log(s, 'ok', 'All required fields present');

    if (x.lineItems.length && x.subtotal.value != null) {
      const sum = +x.lineItems.reduce((a, l) => a + l.amount, 0).toFixed(2);
      const bad = x.lineItems.filter((l) => Math.abs(l.qty * l.unitPrice - l.amount) > 0.01);
      if (bad.length) {
        log(s, 'warn', `${bad.length} line(s) where qty × unit price ≠ amount`);
        raise('REVIEW', { code: 'LINE_MATH', severity: 'warn', text: `Line arithmetic is wrong on: ${bad.map((b) => b.description).join(', ')}.` });
        st = 'warn';
      }
      if (Math.abs(sum - x.subtotal.value) > 0.01) {
        log(s, 'warn', `Line items sum to ${fmtMoney(sum)} but subtotal says ${fmtMoney(x.subtotal.value)}`);
        raise('REVIEW', { code: 'SUBTOTAL_MISMATCH', severity: 'warn', text: `Line items (${fmtMoney(sum)}) don't add up to the stated subtotal (${fmtMoney(x.subtotal.value)}).` });
        st = 'warn';
      } else log(s, 'ok', `Line items sum to subtotal ${fmtMoney(sum)}`);
    }
    if (x.subtotal.value != null && x.total.value != null) {
      const expected = +(x.subtotal.value + (x.tax.value ?? 0)).toFixed(2);
      if (Math.abs(expected - x.total.value) > 0.01 && !x.taxInclusive) {
        log(s, 'warn', `Subtotal + tax = ${fmtMoney(expected)} ≠ total ${fmtMoney(x.total.value)}`);
        raise('REVIEW', { code: 'TOTAL_MISMATCH', severity: 'warn', text: `Subtotal + tax (${fmtMoney(expected)}) doesn't equal the total (${fmtMoney(x.total.value)}).` });
        st = 'warn';
      } else log(s, 'ok', x.tax.value ? `Subtotal + tax = total ✓` : 'No separate tax line · subtotal = total ✓');
    }
    if (x.invoiceDate.value) {
      const age = (Date.now() - Date.parse(x.invoiceDate.value)) / 86400000;
      if (age < -7) {
        log(s, 'warn', `Invoice is dated ${Math.round(-age)} days in the future`);
        raise('REVIEW', { code: 'FUTURE_DATED', severity: 'warn', text: 'Invoice is future-dated.' });
        st = 'warn';
      } else if (age > RULES.maxInvoiceAgeDays) {
        log(s, 'warn', `Invoice is ${Math.round(age)} days old (limit ${RULES.maxInvoiceAgeDays})`);
        raise('REVIEW', { code: 'STALE', severity: 'warn', text: `Invoice is ${Math.round(age)} days old. Check whether it was already paid outside the system.` });
        st = 'warn';
      } else log(s, 'ok', `Date OK (${Math.max(0, Math.round(age))} days old)`);
    }
    s.summary = st === 'pass' ? 'All checks passed' : st === 'warn' ? 'Passed with warnings' : 'Required data missing';
    return st;
  });

  // 5. VENDOR ─────────────────────────────────────────────────────────────
  const vend = await step('vendor', async (s) => {
    const x = inv!;
    const v = VENDORS.find((vv) => vv.id === x.vendorId);
    if (!v) {
      log(s, 'error', `"${x.vendorName.value ?? 'unknown'}" is not in the vendor master`);
      raise('HOLD', { code: 'UNKNOWN_VENDOR', severity: 'block', text: `"${x.vendorName.value ?? 'Unknown vendor'}" is not an approved vendor. It must be onboarded before any payment.` });
      owner = 'Procurement · Vendor Management';
      nextAction = 'Start vendor onboarding (KYC, bank verification) or confirm the vendor name.';
      s.summary = 'Unknown vendor';
      return 'fail';
    }
    log(s, 'ok', `Matched ${v.name} (${v.id}) · terms ${v.paymentTerms}`);
    if (v.status === 'blocked') {
      log(s, 'error', `Vendor status: BLOCKED`);
      raise('REJECTED', { code: 'VENDOR_BLOCKED', severity: 'block', text: `${v.name} is blocked in the vendor master. Invoices from this vendor can't be paid.` });
      owner = 'Procurement · Vendor Management';
      nextAction = 'Notify the requester. Do not pay. Vendor Management decides whether to reinstate the vendor.';
      s.summary = 'Vendor blocked';
      return 'fail';
    }
    log(s, 'ok', 'Vendor status: approved');
    s.summary = v.name;
  });
  if (vend === 'fail') {
    skipRest('duplicate', 'Vendor not payable');
    return finish();
  }

  // 6. DUPLICATE ──────────────────────────────────────────────────────────
  const dup = await step('duplicate', async (s) => {
    const x = inv!;
    const ledger = store.get().ledger.filter((l) => l.decision !== 'REJECTED');
    const n = x.invoiceNumber.value ? normalizeInvoiceNo(x.invoiceNumber.value) : null;
    if (n) log(s, 'info', `Normalised invoice # "${x.invoiceNumber.value}" → "${n}"`);
    const exact = n ? ledger.find((l) => l.vendorId === x.vendorId && l.normalizedNumber === n) : undefined;
    if (exact) {
      log(s, 'error', `Matches ${exact.invoiceNumber} already processed on ${new Date(exact.processedAt).toLocaleDateString()} (${exact.decision}, ${fmtMoney(exact.amount)})`);
      raise('REJECTED', {
        code: 'DUPLICATE',
        severity: 'block',
        text: `Duplicate of invoice ${exact.invoiceNumber} (${fmtMoney(exact.amount)}), already ${exact.decision === 'APPROVED' ? 'approved for payment' : 'in review'} on ${new Date(exact.processedAt).toLocaleDateString()}. ${exact.invoiceNumber !== x.invoiceNumber.value ? `The number was formatted differently ("${x.invoiceNumber.value}").` : ''}`,
      });
      owner = 'AP Team';
      nextAction = 'Do not pay. Reply to the vendor with the original payment reference / remittance date.';
      s.summary = `Duplicate of ${exact.invoiceNumber}`;
      return 'fail';
    }
    log(s, 'ok', 'No invoice with the same vendor + normalised number');
    if (store.get().ledger.some((l) => l.fileHash && l.fileHash === run.fileHash)) {
      log(s, 'error', 'Identical file hash previously processed');
      raise('REJECTED', { code: 'DUPLICATE_FILE', severity: 'block', text: 'This exact PDF has already been processed.' });
      s.summary = 'Same file seen before';
      return 'fail';
    }
    const fuzzy = ledger.find(
      (l) => l.vendorId === x.vendorId && x.total.value != null && Math.abs(l.amount - x.total.value) < 0.01 && Math.abs(Date.now() - l.processedAt) < 45 * 86400000,
    );
    if (fuzzy) {
      log(s, 'warn', `Same vendor and same amount as ${fuzzy.invoiceNumber} within 45 days, but a different number`);
      raise('REVIEW', { code: 'POSSIBLE_DUPLICATE', severity: 'warn', text: `Possible duplicate: same vendor and amount as ${fuzzy.invoiceNumber}, processed recently.` });
      s.summary = 'Possible duplicate';
      return 'warn';
    }
    log(s, 'ok', 'No vendor + amount fingerprint collision in last 45 days');
    s.summary = 'Unique';
  });
  if (dup === 'fail') {
    skipRest('po', 'Duplicate, not processed further');
    return finish();
  }

  // 7. PO MATCH ───────────────────────────────────────────────────────────
  const poRes = await step('po', async (s) => {
    const x = inv!;
    const pos = store.get().pos;
    if (x.poNumber.value) {
      const po = pos.find((p) => p.poNumber === x.poNumber.value);
      log(s, 'info', `Invoice references ${x.poNumber.value}`);
      if (!po) {
        log(s, 'error', `${x.poNumber.value} does not exist in the PO register`);
        raise('HOLD', { code: 'PO_NOT_FOUND', severity: 'block', text: `Referenced ${x.poNumber.value} doesn't exist.` });
        owner = 'Procurement';
        nextAction = 'Confirm the correct PO with the requester or the vendor.';
        s.summary = 'PO not found';
        return 'fail';
      }
      if (po.vendorId !== x.vendorId) {
        log(s, 'error', `${po.poNumber} belongs to a different vendor (${po.vendorId})`);
        raise('HOLD', { code: 'PO_VENDOR_MISMATCH', severity: 'block', text: `${po.poNumber} was issued to a different vendor.` });
        owner = 'Procurement';
        nextAction = 'Check the PO reference with the vendor. This could be a typo or misdirected billing.';
        s.summary = 'PO / vendor mismatch';
        return 'fail';
      }
      if (po.status === 'closed') {
        log(s, 'error', `${po.poNumber} is CLOSED (fully billed ${fmtMoney(po.billedToDate)})`);
        raise('HOLD', { code: 'PO_CLOSED', severity: 'block', text: `${po.poNumber} is closed. Nothing more can be billed against it.` });
        owner = po.owner;
        nextAction = `Ask ${po.owner} whether a new PO is needed.`;
        s.summary = 'PO closed';
        return 'fail';
      }
      matchedPO = po;
      poMatchMethod = 'explicit';
      log(s, 'ok', `${po.poNumber} · ${po.description} · open · ${fmtMoney(po.amount)}`);
      s.summary = `${po.poNumber} (explicit)`;
      return 'pass';
    }

    // Inference
    log(s, 'warn', 'No PO number on the invoice. Trying to infer it from open POs for this vendor');
    const cands = pos.filter((p) => p.vendorId === x.vendorId && p.status === 'open');
    if (!cands.length) {
      log(s, 'error', 'Vendor has no open POs');
      raise('HOLD', { code: 'NO_PO', severity: 'block', text: 'No PO on the invoice and no open PO for this vendor (non-PO spend).' });
      owner = 'Budget owner';
      nextAction = 'Find the requester and either raise a PO or get a non-PO approval.';
      s.summary = 'No PO';
      return 'fail';
    }
    const words = new Set(x.rawText.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const scored = cands
      .map((p) => {
        const remaining = p.amount - p.billedToDate;
        const total = x.total.value ?? 0;
        const diff = Math.abs(remaining - total);
        const amountScore = diff <= toleranceFor(remaining) ? 1 : Math.max(0, 1 - diff / Math.max(remaining, 1));
        const kwHits = p.keywords.filter((k) => [...words].some((w) => w.startsWith(k)));
        const kwScore = p.keywords.length ? kwHits.length / p.keywords.length : 0;
        return { p, score: +(amountScore * 0.6 + kwScore * 0.4).toFixed(2), amountScore, kwHits };
      })
      .sort((a, b) => b.score - a.score);
    scored.forEach((c) =>
      log(s, 'info', `Candidate ${c.p.poNumber} "${c.p.description}": score ${c.score} (amount fit ${Math.round(c.amountScore * 100)}%, keywords [${c.kwHits.join(', ') || 'none'}])`),
    );
    const best = scored[0];
    const margin = best.score - (scored[1]?.score ?? 0);
    if (best.score >= 0.6 && margin >= 0.2) {
      matchedPO = best.p;
      poMatchMethod = 'inferred';
      confidence = Math.min(confidence, best.score);
      log(s, 'ok', `Best match ${best.p.poNumber} (score ${best.score}, margin ${margin.toFixed(2)})`);
      log(s, 'warn', 'Inferred matches are never auto-paid. Sending to the PO owner to confirm');
      raise('REVIEW', {
        code: 'PO_INFERRED',
        severity: 'warn',
        text: `No PO on the invoice. The engine matched it to ${best.p.poNumber} (${best.p.description}) with ${Math.round(best.score * 100)}% confidence, based on amount fit and keywords [${best.kwHits.join(', ')}].`,
      });
      owner = best.p.owner;
      nextAction = `${best.p.owner}: confirm ${best.p.poNumber} is the right PO. Once confirmed, the invoice is approved for payment with no other changes.`;
      s.summary = `${best.p.poNumber} (inferred, ${Math.round(best.score * 100)}%)`;
      return 'warn';
    }
    log(s, 'error', 'No candidate is clearly better than the others');
    raise('HOLD', { code: 'PO_AMBIGUOUS', severity: 'block', text: `No PO on the invoice and ${cands.length} open POs could fit. Can't infer one safely.` });
    owner = 'AP Team';
    nextAction = 'Ask the vendor for the PO number.';
    s.summary = 'Ambiguous';
    return 'fail';
  });
  if (poRes === 'fail') {
    skipRest('amount', 'No PO to compare against');
    return finish();
  }

  // 8. AMOUNT ─────────────────────────────────────────────────────────────
  await step('amount', async (s) => {
    const x = inv!;
    const po = matchedPO!;
    const total = x.total.value!;
    const remaining = +(po.amount - po.billedToDate).toFixed(2);
    const tol = toleranceFor(po.amount);
    log(s, 'info', `PO value ${fmtMoney(po.amount)} · billed to date ${fmtMoney(po.billedToDate)} · remaining ${fmtMoney(remaining)}`);
    log(s, 'info', `This invoice ${fmtMoney(total)} · tolerance ±${fmtMoney(tol)} (min of ${RULES.priceTolerancePct * 100}% / ${fmtMoney(RULES.priceToleranceAbs)})`);
    const over = +(total - remaining).toFixed(2);
    if (over > tol) {
      if (po.billedToDate > 0) {
        log(s, 'error', `Cumulative billing would be ${fmtMoney(po.billedToDate + total)}, which is ${fmtMoney(over)} over the PO`);
        raise('HOLD', {
          code: 'CUMULATIVE_OVERBILL',
          severity: 'block',
          text: `Split billing on ${po.poNumber}: ${fmtMoney(po.billedToDate)} has already been billed. This invoice (${fmtMoney(total)}) would take the total to ${fmtMoney(po.billedToDate + total)}, which is ${fmtMoney(over)} over the ${fmtMoney(po.amount)} PO. Only ${fmtMoney(remaining)} remains.`,
        });
        nextAction = `${po.owner}: approve a PO change order for +${fmtMoney(over)}, or ask the vendor for a credit note / invoice corrected to ${fmtMoney(remaining)}.`;
      } else {
        log(s, 'error', `Over the PO by ${fmtMoney(over)}, outside tolerance`);
        raise('HOLD', { code: 'PRICE_VARIANCE', severity: 'block', text: `Invoice is ${fmtMoney(over)} (${((over / po.amount) * 100).toFixed(1)}%) over ${po.poNumber}, which is outside tolerance.` });
        nextAction = `${po.owner}: approve the variance or ask the vendor for a corrected invoice.`;
      }
      owner = po.owner;
      s.summary = `Over by ${fmtMoney(over)}`;
      return 'fail';
    }
    if (over > 0.009) {
      log(s, 'warn', `Over by ${fmtMoney(over)} (${((over / po.amount) * 100).toFixed(2)}%), within tolerance`);
      raise('APPROVED', { code: 'WITHIN_TOLERANCE', severity: 'info', text: `Invoice is ${fmtMoney(over)} over ${po.poNumber}. That is inside the ${fmtMoney(tol)} tolerance, so the variance is accepted and logged.` });
      s.summary = `+${fmtMoney(over)} within tolerance`;
      return 'warn';
    }
    if (over < -0.009) {
      log(s, 'ok', `Partial billing: ${fmtMoney(-over)} will remain open on ${po.poNumber}`);
      reasons.push({ code: 'PARTIAL', severity: 'info', text: `Partial billing. ${fmtMoney(-over)} stays open on ${po.poNumber}.` });
      s.summary = 'Partial, within PO';
      return 'pass';
    }
    log(s, 'ok', 'Exact match to PO remaining balance');
    s.summary = 'Exact match';
  });

  return finish();

  // ── DECIDE ────────────────────────────────────────────────────────────
  async function finish(): Promise<Run> {
    await step('decide', async (s) => {
      const d = floor;
      const x = inv;
      if (d === 'APPROVED') {
        owner = 'AP Payments';
        const v = VENDORS.find((vv) => vv.id === x?.vendorId);
        nextAction = `Post to ${matchedPO?.poNumber} and schedule payment of ${fmtMoney(x?.total.value)} on ${v?.paymentTerms ?? 'standard'} terms.`;
        if (!reasons.length) reasons.push({ code: 'CLEAN', severity: 'info', text: 'Every check passed: known vendor, unique invoice, explicit PO, and amounts match.' });
      }
      const headline =
        d === 'APPROVED'
          ? `Approved for payment: ${fmtMoney(x?.total.value)} against ${matchedPO?.poNumber}`
          : d === 'REVIEW'
            ? `Needs human review: ${reasons.find((r) => r.severity !== 'info')?.code.replace(/_/g, ' ').toLowerCase()}`
            : d === 'HOLD'
              ? `On hold: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`
              : `Rejected: ${reasons.find((r) => r.severity === 'block')?.code.replace(/_/g, ' ').toLowerCase()}`;
      run.output = { decision: d, headline, reasons, nextAction, owner, matchedPO: matchedPO?.poNumber ?? null, poMatchMethod, confidence: +confidence.toFixed(2) };
      log(s, d === 'APPROVED' ? 'ok' : d === 'REVIEW' ? 'warn' : 'error', `Decision: ${d}`);
      reasons.forEach((r) => log(s, r.severity === 'block' ? 'error' : r.severity === 'warn' ? 'warn' : 'info', r.text));

      // Side effects: write to ledger, bill the PO
      if (x?.invoiceNumber.value && x.vendorId && (d === 'APPROVED' || d === 'REVIEW' || d === 'HOLD')) {
        store.addLedger({
          vendorId: x.vendorId,
          invoiceNumber: x.invoiceNumber.value,
          normalizedNumber: normalizeInvoiceNo(x.invoiceNumber.value),
          amount: x.total.value ?? 0,
          date: x.invoiceDate.value,
          poNumber: matchedPO?.poNumber ?? null,
          fileHash: run.fileHash,
          runId: run.id,
          decision: d,
          processedAt: Date.now(),
        });
        log(s, 'info', `Recorded in invoice ledger as ${d}`);
      }
      if (d === 'APPROVED' && matchedPO && x?.total.value) {
        store.billPO(matchedPO.poNumber, x.total.value);
        log(s, 'ok', `${matchedPO.poNumber} billed-to-date +${fmtMoney(x.total.value)}`);
      }
      s.summary = d;
      return d === 'APPROVED' ? 'pass' : d === 'REVIEW' ? 'warn' : 'fail';
    });
    run.status = 'done';
    run.finishedAt = Date.now();
    push();
    return run;
  }
}
