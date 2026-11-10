import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { evaluateInvoice, runPipeline } from './engine';
import {
  extractPdfText,
  matchVendor,
  normalizeInvoiceNo,
  parseDate,
  parseDateWithMeta,
  parseInvoice,
  parseMoneyStrict,
} from './extract';
import {
  centsAdd,
  centsSub,
  fmtMoney,
  fromCents,
  isValidMoneyValue,
  isValidQuantity,
  RULES,
  toCents,
  toleranceCentsFor,
  toleranceFor,
} from './referenceData';
import { SAMPLES, SCANNED_SAMPLE_FIXTURE } from './samples';
import { store } from './store';
import { pdfStore } from './pdfStore';
import { isTouchlessApproval, sanitizeCsvCell } from '../views/Dashboard';

// Controllable reference clock for deterministic tests: 2026-11-06T12:00:00Z
const FIXED_NOW = Date.parse('2026-11-06T12:00:00Z');
const FIXED_DATE_STR = '2026-11-02';

function makePdfFile(lines: string[], fileName = 'test.pdf'): File {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  lines.forEach((line, idx) => {
    doc.text(line, 50, 60 + idx * 18);
  });
  const blob = doc.output('blob');
  return new File([blob], fileName, { type: 'application/pdf' });
}

test('normalizeInvoiceNo canonicalizes presentation prefixes while preserving genuine INV identifiers', () => {
  // Advertised variations of Northwind NW-88213
  assert.equal(normalizeInvoiceNo('NW-88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('NW 88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INV-NW88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INV-NW-88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INV NW 88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INVOICE-NW88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INVOICE # NW-88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INV NO: NW-88213'), 'NW88213');
  assert.equal(normalizeInvoiceNo('INVNW88213'), 'NW88213');

  // Numeric INV-prefixed identifiers
  assert.equal(normalizeInvoiceNo('INV-2026-0142'), '20260142');
  assert.equal(normalizeInvoiceNo('inv 2026/0142'), '20260142');
  assert.equal(normalizeInvoiceNo('GS-7781'), 'GS7781');
  assert.equal(normalizeInvoiceNo('INV-GS-7781'), 'GS7781');

  // Genuine identifiers beginning with INV that are NOT presentation prefixes must remain intact
  assert.equal(normalizeInvoiceNo('INVENTORY-01'), 'INVENTORY01');
  assert.equal(normalizeInvoiceNo('INVEST-200'), 'INVEST200');
  assert.equal(normalizeInvoiceNo('INVL-8821'), 'INVL8821');
});

test('parseDate validates calendar components, rejects impossible dates, and flags ambiguous numeric dates', () => {
  assert.equal(parseDate('2026-03-15'), '2026-03-15');
  assert.equal(parseDate('03-15-2026'), '2026-03-15');
  assert.equal(parseDate('14-Mar-2026'), '2026-03-14');
  assert.equal(parseDate('November 2, 2026'), '2026-11-02');
  assert.equal(parseDate('November 2, 2026   PO Number: PO-4501'), '2026-11-02');
  assert.equal(parseDate('March 14, 2026  Terms: Net 30'), '2026-03-14');

  // Impossible calendar dates must return null
  assert.equal(parseDate('2026-13-01'), null);
  assert.equal(parseDate('2026-00-10'), null);
  assert.equal(parseDate('2026-02-30'), null);
  assert.equal(parseDate('February 30, 2026'), null);
  assert.equal(parseDate('2026-02-29'), null); // 2026 is not a leap year
  assert.equal(parseDate('2024-02-29'), '2024-02-29'); // 2024 is a leap year
  assert.equal(parseDate('April 31, 2026'), null);

  // Ambiguous numeric date (both components <= 12 and unequal)
  const ambig = parseDateWithMeta('03/04/2026');
  assert.equal(ambig.iso, '2026-03-04');
  assert.equal(ambig.ambiguous, true);

  // Unambiguous numeric date (second component > 12, or equal month/day)
  const unambig = parseDateWithMeta('03/15/2026');
  assert.equal(unambig.iso, '2026-03-15');
  assert.equal(unambig.ambiguous, false);
  const sameDayMonth = parseDateWithMeta('05/05/2026');
  assert.equal(sameDayMonth.iso, '2026-05-05');
  assert.equal(sameDayMonth.ambiguous, false);
});

test('Due Date before Invoice Date never overrides Invoice Date, and impossible dates never report Date OK', async () => {
  store.reset({ force: true });

  // 1. Due Date appears on an earlier line than Invoice Date
  const dueFirstText = [
    'Acme Office Supplies Inc.',
    'Invoice Number: INV-2026-7701',
    'Due Date: December 2, 2026',
    'Invoice Date: November 2, 2026',
    'PO Number: PO-4501',
    'Copy paper A4   10   $45.00   $450.00',
    'Total Due: $450.00',
  ].join('\n');
  const parsed = parseInvoice(dueFirstText);
  assert.equal(parsed.invoiceDate.value, '2026-11-02');
  assert.equal(parsed.dueDate?.value, '2026-12-02');

  // 2. Impossible calendar date -> HOLD with INVALID_DATE, never logs "Date OK"
  const impossibleDatePdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-7702',
      'Invoice Date: 2026-02-30',
      'PO Number: PO-4501',
      'Copy paper A4   10   $45.00   $450.00',
      'Total Due: $450.00',
    ],
    'impossible_date.pdf',
  );
  const badDateRun = await runPipeline(impossibleDatePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(badDateRun.output?.decision, 'HOLD');
  assert.ok(badDateRun.output?.reasons.some((r) => r.code === 'INVALID_DATE'));
  const validateStage = badDateRun.stages.find((s) => s.id === 'validate')!;
  assert.ok(!validateStage.logs.some((l) => l.text.includes('Date OK')));

  // 3. Ambiguous numeric date -> REVIEW with AMBIGUOUS_DATE
  const ambigDatePdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-7703',
      'Invoice Date: 03/04/2026',
      'PO Number: PO-4501',
      'Copy paper A4   10   $45.00   $450.00',
      'Total Due: $450.00',
    ],
    'ambig_date.pdf',
  );
  const ambigRun = await runPipeline(ambigDatePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(ambigRun.output?.decision, 'REVIEW');
  assert.ok(ambigRun.output?.reasons.some((r) => r.code === 'AMBIGUOUS_DATE'));

  store.reset({ force: true });
});

test('matchVendor ignores Bill To / Ship To / footer mentions and routes ambiguous multi-vendor headers for review', async () => {
  store.reset({ force: true });

  // 1. Vendor name appears ONLY in Bill To / Ship To / Footer -> must not establish issuer
  const billToOnly = matchVendor(
    [
      'Apex Cloud Hosting Ltd.',
      '900 Server Way, Seattle WA',
      'INVOICE',
      'Bill To: Acme Office Supplies Inc.',
      'Ship To: Northwind Logistics LLC',
      'Thank you for your business. Remit inquiries to Global Steel.',
    ].join('\n'),
  );
  assert.equal(billToOnly.id, null);
  assert.equal(billToOnly.name, 'Apex Cloud Hosting Ltd.');
  assert.equal(billToOnly.ambiguous, false);

  // 2. Multiple approved vendors in issuer header -> ambiguous: true -> REVIEW with AMBIGUOUS_VENDOR
  const multiIssuerPdf = makePdfFile(
    [
      'Acme Office Supplies Inc. / Brightline IT Services Joint Billing',
      '1200 Market Street',
      'Invoice Number: JV-2026-100',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Consulting service   1   $450.00   $450.00',
      'Total Due: $450.00',
    ],
    'ambig_vendor.pdf',
  );
  const ambigVendorRun = await runPipeline(multiIssuerPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(ambigVendorRun.output?.decision, 'REVIEW');
  assert.ok(ambigVendorRun.output?.reasons.some((r) => r.code === 'AMBIGUOUS_VENDOR'));
  assert.equal(ambigVendorRun.output?.approvableIfPoConfirmed, false);

  store.reset({ force: true });
});

test('currency handling preserves unsupported, unknown, and mixed currencies without silent USD fallback', async () => {
  store.reset({ force: true });

  // 1. Explicit unsupported ISO currency (JPY)
  const jpyInv = parseInvoice(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-JPY-1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   450.00   4500.00',
      'Currency: JPY',
      'Total Due: JPY 4,500.00',
    ].join('\n'),
  );
  assert.equal(jpyInv.currency, 'JPY');

  // 2. Missing currency (no symbol or ISO code anywhere) -> UNKNOWN -> HOLD with CURRENCY_MISMATCH
  const noCurrencyPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-NOCUR-1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   45.00   450.00',
      'Subtotal: 450.00',
      'Total Due: 450.00',
    ],
    'no_currency.pdf',
  );
  const noCurRun = await runPipeline(noCurrencyPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(noCurRun.extracted?.currency, 'UNKNOWN');
  assert.equal(noCurRun.output?.decision, 'HOLD');
  assert.ok(noCurRun.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));

  // 3. Contradictory currencies ($ and € on same invoice) -> MIXED -> HOLD with CURRENCY_MISMATCH
  const mixedCurrencyPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-MIXED-1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   $45.00   $450.00',
      'Total Due: €450.00',
    ],
    'mixed_currency.pdf',
  );
  const mixedCurRun = await runPipeline(mixedCurrencyPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(mixedCurRun.extracted?.currency, 'MIXED');
  assert.equal(mixedCurRun.output?.decision, 'HOLD');
  assert.ok(mixedCurRun.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));

  store.reset({ force: true });
});

test('two-column flat-fee line items are extracted cleanly without capturing totals or bank details', () => {
  const flatFeeText = [
    'Acme Office Supplies Inc.',
    '1200 Market Street, Suite 400',
    'Invoice No: INV-2026-FLAT1',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Description                       Amount',
    'Monthly managed print retainer    $3,000.00',
    'On-site equipment calibration     $1,200.00',
    'Subtotal:                         $4,200.00',
    'Sales Tax (8%):                   $336.00',
    'Total Due:                        $4,536.00',
    'Remit to First Republic Bank Routing 121000358 Account 4421',
  ].join('\n');

  const inv = parseInvoice(flatFeeText);
  assert.equal(inv.lineItems.length, 2);
  assert.equal(inv.lineItems[0].description, 'Monthly managed print retainer');
  assert.equal(inv.lineItems[0].qty, 1);
  assert.equal(inv.lineItems[0].unitPrice, 3000);
  assert.equal(inv.lineItems[0].amount, 3000);
  assert.equal(inv.lineItems[1].description, 'On-site equipment calibration');
  assert.equal(inv.lineItems[1].amount, 1200);
  assert.equal(inv.invoiceNumber.page, 1);
  assert.equal(inv.lineItems[0].page, 1);
});

test('contradictory tax-inclusive invoices are flagged as TOTAL_MISMATCH and never receive clean approval', async () => {
  store.reset({ force: true });

  const contradictoryTaxIncPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-TAXINC1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   $100.00   $1,000.00',
      'Tax: Included in total (8% GST included)',
      'Total Due: $4,536.00',
    ],
    'contradictory_tax_inclusive.pdf',
  );

  const run = await runPipeline(contradictoryTaxIncPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(run.extracted?.taxInclusive, true);
  assert.equal(run.output?.decision, 'REVIEW');
  assert.ok(run.output?.reasons.some((r) => r.code === 'TOTAL_MISMATCH'));
  assert.ok(!run.output?.reasons.some((r) => r.code === 'CLEAN'));

  store.reset({ force: true });
});

test('financial helpers and evaluateInvoice fail closed on non-finite, negative, or >2-decimal inputs', () => {
  assert.equal(toCents(19.99), 1999);
  assert.equal(centsAdd(0.1, 0.2), 0.3);
  assert.equal(centsSub(50000, 30000.01), 19999.99);
  assert.equal(fromCents(toleranceCentsFor(12000)), 240);
  assert.equal(toleranceFor(12000), 240);
  assert.equal(toleranceFor(50000), 500);
  assert.equal(toleranceFor(0), 0);
  assert.equal(toleranceFor(-500), 0);
  assert.equal(fmtMoney(1234.5), '$1,234.50');
  assert.equal(fmtMoney(1234.5, 'EUR'), '€1,234.50');
  assert.equal(fmtMoney(1234.5, 'JPY'), 'JPY 1,234.50');
  assert.equal(fmtMoney(null), '—');

  // Fail closed on non-finite values
  assert.throws(() => toCents(Number.NaN), RangeError);
  assert.throws(() => toCents(Number.POSITIVE_INFINITY), RangeError);

  // Validators reject negative and >2 decimal precision
  assert.equal(isValidMoneyValue(100.25), true);
  assert.equal(isValidMoneyValue(-50), false);
  assert.equal(isValidMoneyValue(12.345), false);
  assert.equal(isValidQuantity(5), true);
  assert.equal(isValidQuantity(0), false);
  assert.equal(isValidQuantity(-2), false);

  // Invoice with sub-cent / negative line items holds with INVALID_AMOUNT
  const badAmountsInv = parseInvoice(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-BAD-AMT',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper   10   $45.125   $451.25',
      'Total Due: $451.25',
    ].join('\n'),
  );
  assert.ok((badAmountsInv.invalidAmounts ?? []).length > 0);
  const ws = store.getWorkspace('primary');
  const evalRes = evaluateInvoice({
    extracted: badAmountsInv,
    pos: ws.pos,
    ledger: ws.ledger,
    runs: ws.runs,
    runId: 'RUN-BAD-AMT',
    fileHash: 'hash-bad-amt',
    now: FIXED_NOW,
  });
  assert.equal(evalRes.output.decision, 'HOLD');
  assert.ok(evalRes.output.reasons.some((r) => r.code === 'INVALID_AMOUNT'));
});

test('policy-enforced review: blocks manual override on invalid/held/scanned runs, allows valid inferred PO confirmation, and blocks stale PO confirmation when balance was consumed', async () => {
  store.reset({ force: true });

  // 1. Scanned invoice (SCANNED_NO_TEXT) cannot be approved via reviewRun or resolveRun
  const scannedInv = parseInvoice('');
  store.upsertRun({
    id: 'RUN-SCANNED-1',
    invoiceKey: 'FILE:scanhash',
    revision: 1,
    workspace: 'primary',
    fileName: 'coastal_scan.pdf',
    fileSize: 2048,
    fileHash: 'scanhash',
    source: 'sample',
    startedAt: FIXED_NOW,
    finishedAt: FIXED_NOW,
    status: 'done',
    stages: [{ id: 'decide', name: 'Decision', description: '', status: 'warn', logs: [] }],
    extracted: scannedInv,
    output: {
      decision: 'REVIEW',
      headline: 'Needs human review: scanned no text',
      reasons: [{ code: 'SCANNED_NO_TEXT', severity: 'block', text: 'Scanned PDF with no text layer' }],
      nextAction: 'Key in fields',
      owner: 'AP Data Entry queue',
      matchedPO: null,
      poMatchMethod: 'none',
      confidence: 0,
      reconciliation: null,
      approvableIfPoConfirmed: false,
      approvalBlockedReason: 'Direct approval is blocked by policy (SCANNED_NO_TEXT).',
    },
  });

  const scanApproveAttempt = store.reviewRun('RUN-SCANNED-1', {
    action: 'CONFIRM_PO_AND_APPROVE',
    reason: 'Trying to force approve scan',
    now: FIXED_NOW,
  });
  assert.equal(scanApproveAttempt.ok, false);
  assert.equal(store.get().runs.find((r) => r.id === 'RUN-SCANNED-1')?.output?.decision, 'REVIEW');

  // 2. Overbilled split-PO run (HOLD with CUMULATIVE_OVERBILL) cannot be approved via generic override
  const splitSample = SAMPLES.find((s) => s.id === 'split-overbill')!;
  const splitFile = new File([splitSample.build(FIXED_NOW)], splitSample.fileName, { type: 'application/pdf' });
  const splitRun = await runPipeline(splitFile, {
    stepDelayMs: 0,
    source: 'sample',
    sampleId: splitSample.id,
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(splitRun.output?.decision, 'HOLD');
  assert.equal(store.canApproveRun(splitRun.id).allowed, false);
  const overbillApproveAttempt = store.resolveRun(splitRun.id, 'APPROVED', 'Trying to force approve overbill');
  assert.equal(overbillApproveAttempt.ok, false);
  assert.equal(store.get().runs.find((r) => r.id === splitRun.id)?.output?.decision, 'HOLD');

  // 3. Valid inferred-PO run (implied-po) CAN be confirmed and approved when PO-4503 has capacity
  store.reset({ force: true });
  const impliedSample = SAMPLES.find((s) => s.id === 'implied-po')!;
  const impliedFile = new File([impliedSample.build(FIXED_NOW)], impliedSample.fileName, { type: 'application/pdf' });
  const impliedRun = await runPipeline(impliedFile, {
    stepDelayMs: 0,
    source: 'sample',
    sampleId: impliedSample.id,
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(impliedRun.output?.decision, 'REVIEW');
  assert.equal(impliedRun.output?.matchedPO, 'PO-4503');
  assert.equal(store.canApproveRun(impliedRun.id).allowed, true);

  // Empty reason is rejected
  const emptyReasonAttempt = store.reviewRun(impliedRun.id, {
    action: 'CONFIRM_PO_AND_APPROVE',
    reason: '   ',
    now: FIXED_NOW,
  });
  assert.equal(emptyReasonAttempt.ok, false);

  // Valid confirmation with reason succeeds and bills PO-4503 exactly once
  const validConfirm = store.reviewRun(impliedRun.id, {
    action: 'CONFIRM_PO_AND_APPROVE',
    reason: 'Confirmed PO-4503 with Dana Ortiz for IT laptop refresh.',
    now: FIXED_NOW + 1000,
  });
  assert.equal(validConfirm.ok, true);
  assert.equal(validConfirm.run?.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4503')?.billedToDate, 18920);
  assert.ok(validConfirm.run?.originalOutput);
  assert.equal(validConfirm.run?.originalOutput?.decision, 'REVIEW');
  assert.ok((validConfirm.run?.auditTrail?.length ?? 0) >= 2);

  // 4. Stale PO confirmation: if PO-4503 capacity is consumed BEFORE confirming the inferred-PO run, approval is blocked!
  store.reset({ force: true });
  const staleImpliedRun = await runPipeline(impliedFile, {
    stepDelayMs: 0,
    source: 'sample',
    sampleId: impliedSample.id,
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(staleImpliedRun.output?.decision, 'REVIEW');
  assert.equal(store.canApproveRun(staleImpliedRun.id).allowed, true);

  // Another invoice consumes $15,000 of the $19,000 PO-4503 while staleImpliedRun ($18,920) is sitting in REVIEW
  store.billPO('PO-4503', 15000);
  assert.equal(store.canApproveRun(staleImpliedRun.id).allowed, false);

  const staleConfirmAttempt = store.reviewRun(staleImpliedRun.id, {
    action: 'CONFIRM_PO_AND_APPROVE',
    reason: 'Trying to approve against outdated PO balance',
    now: FIXED_NOW + 5000,
  });
  assert.equal(staleConfirmAttempt.ok, false);
  assert.equal(staleConfirmAttempt.run?.output?.decision, 'HOLD');
  assert.ok(staleConfirmAttempt.run?.output?.reasons.some((r) => r.code === 'CUMULATIVE_OVERBILL'));
  // PO-4503 billedToDate must remain $15,000 (not overbilled to $33,920)
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4503')?.billedToDate, 15000);

  store.reset({ force: true });
});

test('corrected invoice revision does not self-collide as a duplicate or double-bill PO, while true duplicate resubmission is rejected', async () => {
  store.reset({ force: true });

  // Submit an invoice with a missing PO reference -> lands in HOLD (NO_PO for Acme since PO-4501 is $4,536 and this is $500 with no keywords, or wrong PO)
  const typoPoPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-REV1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-9999', // typo PO
      'Copy paper A4 (case of 10 reams)   40   $45.00   $1,800.00',
      'Toner cartridge HP 58A             12   $100.00  $1,200.00',
      'Ergonomic task chair                4   $300.00  $1,200.00',
      'Subtotal: $4,200.00',
      'Sales Tax (8%): $336.00',
      'Total Due: $4,536.00',
    ],
    'acme_rev1.pdf',
  );

  const initialRun = await runPipeline(typoPoPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(initialRun.output?.decision, 'HOLD');
  assert.ok(initialRun.output?.reasons.some((r) => r.code === 'PO_NOT_FOUND'));
  assert.equal(initialRun.revision, 1);

  // Correct the PO number to PO-4501 on the same logical invoice -> revision becomes 2, does NOT collide with its own revision 1 ledger entry, and approves!
  const corrRes = store.applyCorrections(
    initialRun.id,
    { poNumber: 'PO-4501' },
    { reason: 'Corrected PO typo from PO-9999 to PO-4501 per buyer confirmation.', now: FIXED_NOW + 2000 },
  );
  assert.equal(corrRes.ok, true);
  assert.equal(corrRes.run?.revision, 2);
  assert.equal(corrRes.run?.output?.decision, 'APPROVED');
  assert.equal(corrRes.run?.originalExtracted?.poNumber.value, 'PO-9999');
  assert.equal(corrRes.run?.extracted?.poNumber.value, 'PO-4501');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 4536);

  // Attempting to apply corrections or approve again on an already-approved run is blocked (no double-billing)
  const secondCorrAttempt = store.applyCorrections(
    initialRun.id,
    { poNumber: 'PO-4501' },
    { reason: 'Duplicate correction attempt', now: FIXED_NOW + 3000 },
  );
  assert.equal(secondCorrAttempt.ok, false);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 4536);

  // Now submit a true duplicate resubmission of INV-2026-REV1 -> must be REJECTED as DUPLICATE
  const dupResubmissionPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV 2026/REV1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4 (case of 10 reams)   40   $45.00   $1,800.00',
      'Toner cartridge HP 58A             12   $100.00  $1,200.00',
      'Ergonomic task chair                4   $300.00  $1,200.00',
      'Subtotal: $4,200.00',
      'Sales Tax (8%): $336.00',
      'Total Due: $4,536.00',
    ],
    'acme_rev1_resubmit.pdf',
  );
  const dupRun = await runPipeline(dupResubmissionPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 4000,
    onUpdate: () => {},
  });
  assert.equal(dupRun.output?.decision, 'REJECTED');
  assert.ok(dupRun.output?.reasons.some((r) => r.code === 'DUPLICATE'));

  store.reset({ force: true });
});

test('serialized commitment prevents concurrent duplicate submissions and concurrent PO over-consumption', async () => {
  store.reset({ force: true });

  // 1. Two concurrent submissions of the exact same PDF: only one can approve, the other must be REJECTED
  const happySample = SAMPLES.find((s) => s.id === 'happy')!;
  const fileA = new File([happySample.build(FIXED_NOW)], happySample.fileName, { type: 'application/pdf' });
  const [res1, res2] = await Promise.all([
    runPipeline(fileA, { stepDelayMs: 5, source: 'upload', now: FIXED_NOW, onUpdate: () => {} }),
    runPipeline(fileA, { stepDelayMs: 5, source: 'upload', now: FIXED_NOW, onUpdate: () => {} }),
  ]);
  const decisions = [res1.output?.decision, res2.output?.decision].sort();
  assert.deepEqual(decisions, ['APPROVED', 'REJECTED']);
  // PO-4501 must be billed once ($4,536), not twice ($9,072)
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 4536);

  // 2. Two different invoices concurrently competing for the same remaining PO-4501 ($4,536) capacity
  store.reset({ force: true });
  const invCompete1 = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-COMP-1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Office chairs batch 1   10   $300.00   $3,000.00',
      'Subtotal: $3,000.00',
      'Total Due: $3,000.00',
    ],
    'compete1.pdf',
  );
  const invCompete2 = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-COMP-2',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Office chairs batch 2   10   $300.00   $3,000.00',
      'Subtotal: $3,000.00',
      'Total Due: $3,000.00',
    ],
    'compete2.pdf',
  );
  const [comp1, comp2] = await Promise.all([
    runPipeline(invCompete1, { stepDelayMs: 5, source: 'upload', now: FIXED_NOW, onUpdate: () => {} }),
    runPipeline(invCompete2, { stepDelayMs: 5, source: 'upload', now: FIXED_NOW, onUpdate: () => {} }),
  ]);
  const compDecisions = [comp1.output?.decision, comp2.output?.decision].sort();
  assert.deepEqual(compDecisions, ['APPROVED', 'HOLD']);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 3000);

  store.reset({ force: true });
});

test('historical reconciliation snapshot remains immutable after subsequent PO balance changes', async () => {
  store.reset({ force: true });

  // Run partial invoice ($2,000) against PO-4501 ($4,536 authorized, $0 billed before)
  const partialPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-SNAP-1',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Desk lamps   20   $100.00   $2,000.00',
      'Subtotal: $2,000.00',
      'Total Due: $2,000.00',
    ],
    'snap1.pdf',
  );
  const firstRun = await runPipeline(partialPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(firstRun.output?.decision, 'APPROVED');
  const snapBefore = firstRun.output?.reconciliation;
  assert.ok(snapBefore);
  assert.equal(snapBefore.poAuthorized, 4536);
  assert.equal(snapBefore.billedBefore, 0);
  assert.equal(snapBefore.remainingBefore, 4536);
  assert.equal(snapBefore.invoiceAmount, 2000);
  assert.equal(snapBefore.billedAfter, 2000);
  assert.equal(snapBefore.committed, true);

  // Now run a second partial invoice ($1,500) against PO-4501
  const secondPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-SNAP-2',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Monitor arms   15   $100.00   $1,500.00',
      'Subtotal: $1,500.00',
      'Total Due: $1,500.00',
    ],
    'snap2.pdf',
  );
  const secondRun = await runPipeline(secondPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 10000,
    onUpdate: () => {},
  });
  assert.equal(secondRun.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 3500);

  // Verify the first run's saved reconciliation snapshot in the store has NOT mutated
  const storedFirstRun = store.get().runs.find((r) => r.id === firstRun.id)!;
  assert.deepEqual(storedFirstRun.output?.reconciliation, snapBefore);
  assert.equal(storedFirstRun.output?.reconciliation?.billedBefore, 0);
  assert.equal(storedFirstRun.output?.reconciliation?.remainingBefore, 4536);
  assert.equal(storedFirstRun.output?.reconciliation?.billedAfter, 2000);

  // And the second run's snapshot accurately reflects the state after the first run
  assert.equal(secondRun.output?.reconciliation?.billedBefore, 2000);
  assert.equal(secondRun.output?.reconciliation?.remainingBefore, 2536);
  assert.equal(secondRun.output?.reconciliation?.billedAfter, 3500);

  store.reset({ force: true });
});

test('localStorage persistence migrates v1 state, recovers interrupted running runs, and backs up corrupt state safely', () => {
  const map = new Map<string, string>();
  const prevStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
      clear: () => map.clear(),
    },
  });

  try {
    // 1. Corrupt JSON in zamp-ap-agent-v1 -> backed up to zamp-ap-agent-v1-corrupt-backup and clean state restored with storageWarning
    map.set('zamp-ap-agent-v1', '{not-valid-json');
    const afterCorrupt = store.reloadFromStorage();
    assert.equal(map.get('zamp-ap-agent-v1-corrupt-backup'), '{not-valid-json');
    assert.ok(afterCorrupt.storageWarning?.includes('zamp-ap-agent-v1-corrupt-backup'));
    assert.equal(afterCorrupt.runs.length, 0);

    // 2. Legacy v1 state with an interrupted 'running' run -> migrated to v2 and recovered as HOLD with INTERRUPTED_RUN
    const v1WithInterruptedRun = {
      runs: [
        {
          id: 'RUN-INTERRUPTED-99',
          fileName: 'interrupted_invoice.pdf',
          fileSize: 4096,
          fileHash: 'interrupted-hash',
          source: 'upload',
          startedAt: FIXED_NOW - 5000,
          status: 'running',
          stages: [
            { id: 'ingest', name: 'Ingest', description: '', status: 'pass', logs: [] },
            { id: 'ocr', name: 'Read document', description: '', status: 'running', logs: [] },
            { id: 'decide', name: 'Decision', description: '', status: 'pending', logs: [] },
          ],
        },
      ],
      pos: store.get().pos,
      ledger: store.get().ledger,
    };
    map.set('zamp-ap-agent-v1', JSON.stringify(v1WithInterruptedRun));
    const afterRecovery = store.reloadFromStorage();
    assert.equal(afterRecovery.runs.length, 1);
    const recoveredRun = afterRecovery.runs[0];
    assert.equal(recoveredRun.id, 'RUN-INTERRUPTED-99');
    assert.equal(recoveredRun.status, 'done');
    assert.equal(recoveredRun.output?.decision, 'HOLD');
    assert.ok(recoveredRun.output?.reasons.some((r) => r.code === 'INTERRUPTED_RUN'));
    assert.equal(recoveredRun.output?.approvableIfPoConfirmed, false);

    // 3. Active run prevents accidental store.reset()
    store.beginRun('RUN-IN-FLIGHT');
    const blockedReset = store.reset();
    assert.equal(blockedReset.ok, false);
    store.endRun('RUN-IN-FLIGHT');
    const allowedReset = store.reset();
    assert.equal(allowedReset.ok, true);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: prevStorage,
    });
    store.reset({ force: true });
  }
});

test('runPipeline end-to-end: evaluates all built-in vector PDF scenarios accurately in isolated suite workspace', async () => {
  store.reset({ force: true });
  const vectorSamples = SAMPLES.filter((s) => s.id !== 'scanned');
  for (const s of vectorSamples) {
    store.resetWorkspace('suite');
    const blob = s.build(FIXED_NOW);
    const file = new File([blob], s.fileName, { type: 'application/pdf' });
    const result = await runPipeline(file, {
      stepDelayMs: 0,
      source: 'sample',
      sampleId: s.id,
      workspace: 'suite',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    assert.equal(
      result.output?.decision,
      s.expected,
      `Sample "${s.id}" expected ${s.expected} but got ${result.output?.decision} (${result.output?.reasons.map((r) => r.code).join(',')})`,
    );
  }
  // Primary workspace remains untouched
  assert.equal(store.getWorkspace('primary').runs.length, 0);
  store.reset({ force: true });
});

test('runPipeline end-to-end: catches line-item math errors, EUR currency mismatch, non-PDF, empty, and corrupt files', async () => {
  store.reset({ force: true });

  // 1. Invoice with no Subtotal line, where 10 * $100.00 is wrongly billed as $1,250.00
  const badMathFile = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-9901',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      ' Standing desk frame   10   $100.00   $1,250.00',
      'Total Due: $1,250.00',
    ],
    'acme_no_subtotal_bad_math.pdf',
  );
  const run1 = await runPipeline(badMathFile, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run1.output?.decision, 'REVIEW');
  assert.ok(run1.output?.reasons.some((r) => r.code === 'LINE_MATH'));

  // 2. Invoice billed in EUR against USD PO register -> HOLD with CURRENCY_MISMATCH
  store.reset({ force: true });
  const eurFile = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-2026-9902',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   €45.00   €450.00',
      'Subtotal: €450.00',
      'Total Due: €450.00',
    ],
    'acme_eur.pdf',
  );
  const run2 = await runPipeline(eurFile, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run2.output?.decision, 'HOLD');
  assert.ok(run2.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));

  // 3. Non-PDF attachment -> REJECTED with NOT_PDF
  store.reset({ force: true });
  const nonPdf = new File(['Hello world, this is a plain text email attachment'], 'invoice.txt', { type: 'text/plain' });
  const run3 = await runPipeline(nonPdf, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run3.output?.decision, 'REJECTED');
  assert.ok(run3.output?.reasons.some((r) => r.code === 'NOT_PDF'));

  // 4. Empty 0-byte attachment -> REJECTED with EMPTY_FILE
  store.reset({ force: true });
  const emptyFile = new File([], 'empty.pdf', { type: 'application/pdf' });
  const run4 = await runPipeline(emptyFile, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run4.output?.decision, 'REJECTED');
  assert.ok(run4.output?.reasons.some((r) => r.code === 'EMPTY_FILE'));

  // 5. Corrupt PDF binary -> REJECTED with CORRUPT_PDF
  store.reset({ force: true });
  const corruptPdf = new File(['%PDF-1.4\n%%corrupted-binary-stream-no-xref'], 'corrupt.pdf', { type: 'application/pdf' });
  const run5 = await runPipeline(corruptPdf, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run5.output?.decision, 'REJECTED');
  assert.ok(run5.output?.reasons.some((r) => r.code === 'CORRUPT_PDF'));

  store.reset({ force: true });
});

test('Section A.1: Supplier-prefixed line with inline Bill To recipient never identifies the recipient as the supplier', async () => {
  store.reset({ force: true });

  const sameLineText = [
    'Supplier: Scam Consulting Company   Bill To: Acme Office Supplies Inc.',
    'Invoice Number: INV-SCAM-101',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Advisory retainer   1   $4,536.00   $4,536.00',
    'Subtotal: $4,536.00',
    'Total Due: $4,536.00',
  ].join('\n');

  const vMatch = matchVendor(sameLineText);
  assert.equal(vMatch.id, null);
  assert.equal(vMatch.name, 'Scam Consulting Company');
  assert.equal(vMatch.ambiguous, false);

  const pdfFile = makePdfFile(sameLineText.split('\n'), 'scam_inline_billto.pdf');
  const run = await runPipeline(pdfFile, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(run.extracted?.vendorId, null);
  assert.equal(run.extracted?.vendorName.value, 'Scam Consulting Company');
  assert.equal(run.output?.decision, 'HOLD');
  assert.ok(run.output?.reasons.some((r) => r.code === 'UNKNOWN_VENDOR'));

  store.reset({ force: true });
});

test('Section A.2: Recognizes trailing currency after amounts ("Total Due: $4,536.00 CAD") and contradictory currencies without approving as USD', async () => {
  store.reset({ force: true });

  // 1. Trailing CAD on Total Due with "$" amounts -> detected as CAD (never silently approved as USD)
  const cadLines = [
    'Acme Office Supplies Inc.',
    'Invoice Number: INV-CAD-01',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4 (case of 10 reams)   40   $45.00   $1,800.00',
    'Toner cartridge HP 58A             12   $100.00  $1,200.00',
    'Ergonomic task chair                4   $300.00  $1,200.00',
    'Subtotal: $4,200.00',
    'Sales Tax (8%): $336.00',
    'Total Due: $4,536.00 CAD',
  ];
  const parsedCad = parseInvoice(cadLines.join('\n'));
  assert.equal(parsedCad.currency, 'CAD');
  assert.equal(parsedCad.total.value, 4536);
  assert.ok(parsedCad.currencyEvidence?.includes('CAD'));

  const cadRun = await runPipeline(makePdfFile(cadLines, 'acme_cad_total.pdf'), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(cadRun.output?.decision, 'HOLD');
  assert.ok(cadRun.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 2. Contradictory explicit currencies ("Subtotal: $4,200.00 USD" + "Total Due: $4,536.00 CAD") -> MIXED -> HOLD
  const mixedParsed = parseInvoice(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-MIX-02',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Subtotal: $4,200.00 USD',
      'Total Due: $4,536.00 CAD',
    ].join('\n'),
  );
  assert.equal(mixedParsed.currency, 'MIXED');
  assert.ok(mixedParsed.currencyEvidence?.includes('USD') && mixedParsed.currencyEvidence?.includes('CAD'));

  store.reset({ force: true });
});

test('Section A.3: Correction invariants — empty corrections retain invalid amounts, intake/rejected runs cannot reopen, whitespace invoice numbers are missing, and unrelated pending runs are not ignored', async () => {
  store.reset({ force: true });

  // 1. Empty/no-op or unrelated field correction must NOT clear original invalid-amount findings
  const invalidSubAndRowPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-INVAMT-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   40   $45.125   $1,805.00', // 3-decimal unit price
      'Subtotal: -$4,200.00', // negative subtotal
      'Total Due: $4,536.00',
    ],
    'invalid_amt_row.pdf',
  );
  const badAmtRun = await runPipeline(invalidSubAndRowPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(badAmtRun.output?.decision, 'HOLD');
  assert.ok(badAmtRun.output?.reasons.some((r) => r.code === 'INVALID_AMOUNT'));
  assert.ok((badAmtRun.extracted?.invalidAmounts?.length ?? 0) >= 2);

  // Apply an empty correction {} -> must still have INVALID_AMOUNT and stay on HOLD
  const emptyCorr = store.applyCorrections(badAmtRun.id, {}, { reason: 'No-op check', now: FIXED_NOW + 1000 });
  assert.equal(emptyCorr.ok, true);
  assert.equal(emptyCorr.run?.output?.decision, 'HOLD');
  assert.ok(emptyCorr.run?.output?.reasons.some((r) => r.code === 'INVALID_AMOUNT'));
  assert.ok((emptyCorr.run?.extracted?.invalidAmounts?.length ?? 0) >= 2);

  // Correcting only subtotal while leaving the invalid line item untouched -> must retain the line-item invalid finding
  const partialCorr = store.applyCorrections(
    badAmtRun.id,
    { subtotal: 4200, tax: 336 },
    { reason: 'Fixed subtotal only', now: FIXED_NOW + 2000 },
  );
  assert.equal(partialCorr.run?.output?.decision, 'HOLD');
  assert.ok(partialCorr.run?.output?.reasons.some((r) => r.code === 'INVALID_AMOUNT'));
  assert.ok(partialCorr.run?.extracted?.invalidAmounts?.some((i) => i.startsWith('Line')));

  // Now genuinely correct the line items as well -> passes all checks and approves!
  const fullCorr = store.applyCorrections(
    badAmtRun.id,
    {
      lineItems: [{ description: 'Copy paper A4', qty: 84, unitPrice: 50, amount: 4200 }],
    },
    { reason: 'Corrected line item unit price and quantity from vendor clarification', now: FIXED_NOW + 3000 },
  );
  assert.equal(fullCorr.run?.output?.decision, 'APPROVED');
  assert.equal(fullCorr.run?.extracted?.invalidAmounts?.length ?? 0, 0);

  // 2. Intake failures (NOT_PDF, EMPTY_FILE, CORRUPT_PDF) must NEVER be approvable via applyCorrections
  store.reset({ force: true });
  const notPdfRun = await runPipeline(new File(['not a pdf'], 'bad.txt', { type: 'text/plain' }), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  const emptyFileRun = await runPipeline(new File([], 'empty.pdf', { type: 'application/pdf' }), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  const corruptRun = await runPipeline(new File(['%PDF-1.4\nbroken'], 'corrupt.pdf', { type: 'application/pdf' }), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });

  for (const badIntake of [notPdfRun, emptyFileRun, corruptRun]) {
    assert.equal(store.canCorrectRun(badIntake.id).allowed, false);
    const attempt = store.applyCorrections(
      badIntake.id,
      {
        vendorId: 'V-ACME',
        invoiceNumber: 'INV-BYPASS-1',
        invoiceDate: FIXED_DATE_STR,
        poNumber: 'PO-4501',
        currency: 'USD',
        subtotal: 4200,
        tax: 336,
        total: 4536,
      },
      { reason: 'Attempting to bypass intake failure via field edits' },
    );
    assert.equal(attempt.ok, false);
    assert.equal(store.get().runs.find((r) => r.id === badIntake.id)?.output?.decision, 'REJECTED');
  }

  // 3. A manually rejected invoice must NOT silently reopen through field editing
  store.reset({ force: true });
  const holdPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-REJ-LOCK',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-9999',
      'Subtotal: $1,000.00',
      'Total Due: $1,000.00',
    ],
    'rej_lock.pdf',
  );
  const holdRun = await runPipeline(holdPdf, { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} });
  assert.equal(holdRun.output?.decision, 'HOLD');

  const rejectRes = store.reviewRun(holdRun.id, {
    action: 'REJECT',
    reason: 'Confirmed invalid charge with buyer; rejecting invoice.',
    now: FIXED_NOW + 1000,
  });
  assert.equal(rejectRes.ok, true);
  assert.equal(rejectRes.run?.output?.decision, 'REJECTED');
  assert.equal(store.canCorrectRun(holdRun.id).allowed, false);

  const reopenAttempt = store.applyCorrections(
    holdRun.id,
    { poNumber: 'PO-4501' },
    { reason: 'Trying to reopen rejected invoice', now: FIXED_NOW + 2000 },
  );
  assert.equal(reopenAttempt.ok, false);
  assert.equal(store.get().runs.find((r) => r.id === holdRun.id)?.output?.decision, 'REJECTED');

  // 4. Whitespace-only or punctuation-only invoice numbers are treated as missing
  store.reset({ force: true });
  const wsRun = await runPipeline(
    makePdfFile(
      [
        'Acme Office Supplies Inc.',
        'Invoice Number: INV-WS-01',
        `Invoice Date: ${FIXED_DATE_STR}`,
        'PO Number: PO-9999',
        'Subtotal: $1,000.00',
        'Total Due: $1,000.00',
      ],
      'ws_inv.pdf',
    ),
    { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} },
  );
  const wsCorr = store.applyCorrections(
    wsRun.id,
    { invoiceNumber: '    ', poNumber: 'PO-4501' },
    { reason: 'Set whitespace invoice number', now: FIXED_NOW + 1000 },
  );
  assert.equal(wsCorr.ok, true);
  assert.equal(wsCorr.run?.extracted?.invoiceNumber.value, null);
  assert.equal(wsCorr.run?.output?.decision, 'HOLD');
  assert.ok(wsCorr.run?.output?.reasons.some((r) => r.code === 'MISSING_FIELDS'));

  // 5. Unrelated pending runs sharing an invoiceKey must NOT be ignored during duplicate checks
  store.reset({ force: true });
  const pendingRunA = await runPipeline(
    makePdfFile(
      [
        'Acme Office Supplies Inc.',
        'Invoice Number: INV-COLLIDE-77',
        `Invoice Date: ${FIXED_DATE_STR}`,
        'PO Number: PO-9999', // puts pendingRunA on HOLD
        'Copy paper A4   10   $100.00   $1,000.00',
        'Subtotal: $1,000.00',
        'Total Due: $1,000.00',
      ],
      'pending_a.pdf',
    ),
    { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} },
  );
  assert.equal(pendingRunA.output?.decision, 'HOLD');

  // Separate unrelated upload with a different number initially, then edited to INV-COLLIDE-77
  const pendingRunB = await runPipeline(
    makePdfFile(
      [
        'Acme Office Supplies Inc.',
        'Invoice Number: INV-OTHER-88',
        `Invoice Date: ${FIXED_DATE_STR}`,
        'PO Number: PO-9999',
        'Copy paper A4   10   $100.00   $1,000.00',
        'Subtotal: $1,000.00',
        'Total Due: $1,000.00',
      ],
      'pending_b.pdf',
    ),
    { stepDelayMs: 0, source: 'upload', now: FIXED_NOW + 1000, onUpdate: () => {} },
  );
  assert.equal(pendingRunB.output?.decision, 'HOLD');

  // Correcting pendingRunB to have invoiceNumber INV-COLLIDE-77 and valid PO-4501 must catch that INV-COLLIDE-77 is already active in pendingRunA!
  const collideAttempt = store.applyCorrections(
    pendingRunB.id,
    { invoiceNumber: 'INV-COLLIDE-77', poNumber: 'PO-4501' },
    { reason: 'Changing invoice number to match unrelated pending run A', now: FIXED_NOW + 2000 },
  );
  assert.equal(collideAttempt.ok, true);
  assert.equal(collideAttempt.run?.output?.decision, 'REJECTED');
  assert.ok(collideAttempt.run?.output?.reasons.some((r) => r.code === 'DUPLICATE'));

  store.reset({ force: true });
});

test('Section A.4: Multi-tab storage reconciliation prevents stale tab from overwriting financial state or double-billing a PO', async () => {
  const map = new Map<string, string>();
  const prevStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
      clear: () => map.clear(),
    },
  });

  try {
    store.reset({ force: true });
    const impliedSample = SAMPLES.find((s) => s.id === 'implied-po')!;
    const impliedFile = new File([impliedSample.build(FIXED_NOW)], impliedSample.fileName, { type: 'application/pdf' });
    const run = await runPipeline(impliedFile, {
      stepDelayMs: 0,
      source: 'sample',
      sampleId: impliedSample.id,
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    assert.equal(run.output?.decision, 'REVIEW');

    // Simulate another browser tab ("Tab B") consuming $15,000 of PO-4503 ($19,000 authorized) directly in localStorage
    const rawPersisted = JSON.parse(map.get('zamp-ap-agent-v1')!);
    const po4503 = rawPersisted.workspaces.primary.pos.find((p: { poNumber: string }) => p.poNumber === 'PO-4503');
    po4503.billedToDate = 15000;
    map.set('zamp-ap-agent-v1', JSON.stringify(rawPersisted));

    // Now "Tab A" attempts to confirm and approve the $18,920 inferred-PO run without having manually reloaded
    const tabAConfirm = store.reviewRun(run.id, {
      action: 'CONFIRM_PO_AND_APPROVE',
      reason: 'Approving from Tab A after Tab B billed PO-4503',
      now: FIXED_NOW + 3000,
    });
    // Tab A must reconcile with localStorage first, see PO-4503 has $15,000 billed, and block the $18,920 approval!
    assert.equal(tabAConfirm.ok, false);
    assert.equal(tabAConfirm.run?.output?.decision, 'HOLD');
    assert.ok(tabAConfirm.run?.output?.reasons.some((r) => r.code === 'CUMULATIVE_OVERBILL'));
    // And Tab B's $15,000 billedToDate must be preserved, never overwritten or double-billed
    assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4503')?.billedToDate, 15000);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: prevStorage,
    });
    store.reset({ force: true });
  }
});

test('Section B & D: Manual Data Keying on no-text PDF revalidates all controls, preserves original state, and KPIs/CSV export remain accurate', async () => {
  store.reset({ force: true });

  // 1. Blank/no-text PDF routes to REVIEW (NO_TEXT_LAYER / OCR_MANUAL_ENTRY)
  const blankDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  const blankFile = new File([blankDoc.output('blob')], 'scan_no_text.pdf', { type: 'application/pdf' });
  const scanRun = await runPipeline(blankFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(scanRun.output?.decision, 'REVIEW');
  assert.ok(scanRun.output?.reasons.some((r) => r.code === 'NO_TEXT_LAYER' || r.code === 'SCANNED_NO_TEXT'));
  assert.equal(store.canCorrectRun(scanRun.id).allowed, true);

  // 2. Manual Data Keying with valid Acme fields & PO-4501 revalidates Stages 04-09 -> APPROVED, preserving originalOutput & auditTrail
  const keyedRes = store.applyCorrections(
    scanRun.id,
    {
      vendorId: 'V-1001',
      vendorName: 'Acme Office Supplies Inc.',
      invoiceNumber: 'INV-SCAN-2026-01',
      invoiceDate: FIXED_DATE_STR,
      poNumber: 'PO-4501',
      currency: 'USD',
      subtotal: 4200,
      tax: 336,
      total: 4536,
      lineItems: [{ description: 'Keyed office supplies schedule', qty: 42, unitPrice: 100, amount: 4200 }],
    },
    { reason: 'Manually keyed invoice header and line items from scanned vendor document.', now: FIXED_NOW + 2000 },
  );
  assert.equal(keyedRes.ok, true);
  assert.equal(keyedRes.run?.output?.decision, 'APPROVED');
  assert.equal(keyedRes.run?.originalOutput?.decision, 'REVIEW');
  assert.equal(keyedRes.run?.originalExtracted?.invoiceNumber.value, null);
  assert.equal(keyedRes.run?.extracted?.invoiceNumber.value, 'INV-SCAN-2026-01');
  assert.ok((keyedRes.run?.auditTrail?.length ?? 0) >= 2);
  assert.ok(keyedRes.run?.auditTrail?.some((a) => a.action === 'CORRECTION'));

  // 3. Touchless approval rate distinguishes first-pass automatic approvals from human-corrected/confirmed approvals
  const happySample = SAMPLES.find((s) => s.id === 'happy')!;
  const happyRun = await runPipeline(new File([happySample.build(FIXED_NOW)], happySample.fileName, { type: 'application/pdf' }), {
    stepDelayMs: 0,
    source: 'sample',
    sampleId: happySample.id,
    workspace: 'suite',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(isTouchlessApproval(happyRun), true);
  assert.equal(isTouchlessApproval(keyedRes.run!), false);

  // 4. CSV formula injection defense prefixes dangerous formula starters with "'" while leaving normal text and negative numbers intact
  assert.equal(sanitizeCsvCell('=1+1'), "'=1+1");
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('@cmd'), "'@cmd");
  assert.equal(sanitizeCsvCell('-cmd|"/c calc"!A0'), "\"'-cmd|\"\"/c calc\"\"!A0\"");
  assert.equal(sanitizeCsvCell('  =HYPERLINK("http://evil")'), "\"'  =HYPERLINK(\"\"http://evil\"\")\"");
  assert.equal(sanitizeCsvCell('-450.25'), '-450.25');
  assert.equal(sanitizeCsvCell(4536.0), '4536');
  assert.equal(sanitizeCsvCell('Acme Office Supplies, Inc.'), '"Acme Office Supplies, Inc."');

  store.reset({ force: true });
});

test('Complete User Journey & External Layout Verification: happy path, distinct external layout, 3 core edge cases, duplicate check, PDF retention & workspace isolation', async () => {
  store.reset({ force: true });

  // A. Distinct External PDF Layout (right-aligned header metadata box, numbered @ unit-suffixed service rows, bottom summary box)
  const extDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  extDoc.setFont('courier', 'bold');
  extDoc.setFontSize(14);
  extDoc.text('FROM: Brightline IT Services', 40, 50);
  extDoc.setFont('courier', 'normal');
  extDoc.setFontSize(10);
  extDoc.text('Document Type: COMMERCIAL SERVICE VOUCHER', 320, 50);
  extDoc.text('Voucher Ref #: BL-RET-2026-Q1', 320, 68);
  extDoc.text(`Issue Date: ${FIXED_DATE_STR}`, 320, 86);
  extDoc.text('Contract PO: PO-4507', 320, 104);
  extDoc.text('Ship To: Helios Manufacturing Inc.  Bill To: Acme Office Supplies Inc.', 40, 135);
  extDoc.text('1. Tier-2 Managed Helpdesk Retainer   60 hrs @ $100.00   $6,000.00', 40, 180);
  extDoc.text('2. After-Hours Incident Response      20 hrs @ $150.00   $3,000.00', 40, 200);
  extDoc.text('Net Subtotal (USD): $9,000.00', 350, 250);
  extDoc.text('Tax (0% Exempt): $0.00', 350, 268);
  extDoc.setFont('courier', 'bold');
  extDoc.text('Amount Due: $9,000.00 USD', 350, 290);

  const extFile = new File([extDoc.output('blob')], 'brightline_external_voucher.pdf', { type: 'application/pdf' });
  const extRun = await runPipeline(extFile, {
    stepDelayMs: 0,
    source: 'upload',
    workspace: 'primary',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  await pdfStore.registerFile(extFile, { runId: extRun.id, fileHash: extRun.fileHash });

  assert.equal(extRun.extracted?.vendorId, 'V-1003'); // Brightline (ignores Acme in Bill To)
  assert.equal(extRun.extracted?.invoiceNumber.value, 'BL-RET-2026-Q1');
  assert.equal(extRun.extracted?.lineItems.length, 2);
  assert.equal(extRun.output?.decision, 'APPROVED');
  assert.ok(extRun.output?.reasons.some((r) => r.code === 'CLEAN'));
  assert.equal(store.getWorkspace('primary').pos.find((p) => p.poNumber === 'PO-4507')?.billedToDate, 9000);
  assert.ok(pdfStore.getBufferForRun(extRun) instanceof ArrayBuffer);

  // B. Execute Happy Path + 3 Core Edge Cases + Duplicate Check in Isolated Suite Sandbox
  const journeyIds = ['happy', 'implied-po', 'split-overbill', 'scanned', 'duplicate'] as const;
  const journeyRuns: Record<string, Awaited<ReturnType<typeof runPipeline>>> = {};

  for (const id of journeyIds) {
    const s = SAMPLES.find((x) => x.id === id)!;
    const f = new File([s.build(FIXED_NOW)], s.fileName, { type: 'application/pdf' });
    const r = await runPipeline(f, {
      stepDelayMs: 0,
      source: 'sample',
      sampleId: s.id,
      workspace: 'suite',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    await pdfStore.registerFile(f, { runId: r.id, fileHash: r.fileHash });
    journeyRuns[id] = r;
    assert.equal(r.output?.decision, s.expected, `Scenario ${id} expected ${s.expected} but got ${r.output?.decision}`);
  }

  // Verify expected reason codes on each scenario
  assert.ok(journeyRuns['happy'].output?.reasons.some((r) => r.code === 'CLEAN'));
  assert.ok(journeyRuns['implied-po'].output?.reasons.some((r) => r.code === 'PO_INFERRED'));
  assert.ok(journeyRuns['split-overbill'].output?.reasons.some((r) => r.code === 'CUMULATIVE_OVERBILL'));
  assert.ok(journeyRuns['scanned'].output?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT' || r.code === 'NO_TEXT_LAYER'));
  assert.ok(journeyRuns['duplicate'].output?.reasons.some((r) => r.code === 'DUPLICATE'));

  // C. Edge Case 1 Resolution: Confirm Inferred PO-4503 on 'implied-po' -> APPROVED
  const confirmRes = store.reviewRun(journeyRuns['implied-po'].id, {
    action: 'CONFIRM_PO_AND_APPROVE',
    reason: 'Confirmed PO-4503 with Dana Ortiz (IT)',
    workspace: 'suite',
    now: FIXED_NOW + 1000,
  });
  assert.equal(confirmRes.ok, true);
  assert.equal(confirmRes.run?.output?.decision, 'APPROVED');
  assert.equal(confirmRes.run?.originalOutput?.decision, 'REVIEW');
  assert.ok(confirmRes.run?.output?.reasons.some((r) => r.code === 'PO_CONFIRMED'));

  // D. Edge Case 2 Resolution: Split-Billing Over-Capacity ('split-overbill') -> Revised to remaining $20,000 capacity -> APPROVED
  const splitReviseRes = store.applyCorrections(
    journeyRuns['split-overbill'].id,
    {
      subtotal: 20000,
      total: 20000,
      lineItems: [{ description: 'W12x26 structural steel beam (credit-adjusted to PO cap)', qty: 40, unitPrice: 500, amount: 20000 }],
    },
    {
      reason: 'Vendor issued $5,000 credit memo to cap Shipment 2 at remaining $20,000 PO-4504 balance.',
      workspace: 'suite',
      now: FIXED_NOW + 2000,
    },
  );
  assert.equal(splitReviseRes.ok, true);
  assert.equal(splitReviseRes.run?.output?.decision, 'APPROVED');
  assert.equal(splitReviseRes.run?.originalOutput?.decision, 'HOLD');
  assert.equal(store.getWorkspace('suite').pos.find((p) => p.poNumber === 'PO-4504')?.billedToDate, 50000);

  // E. Edge Case 3 Resolution: Manual Data Keying on 'scanned' -> APPROVED
  const scanKeyRes = store.applyCorrections(
    journeyRuns['scanned'].id,
    {
      vendorId: 'V-1005',
      vendorName: 'Coastal Catering Co.',
      invoiceNumber: 'CC-2291',
      invoiceDate: FIXED_DATE_STR,
      poNumber: 'PO-4505',
      currency: 'USD',
      subtotal: 2850,
      tax: 0,
      total: 2850,
      lineItems: [
        { description: 'All-hands offsite lunch', qty: 95, unitPrice: 28, amount: 2660 },
        { description: 'Coffee & pastry service', qty: 1, unitPrice: 190, amount: 190 },
      ],
    },
    {
      reason: 'Keyed Coastal Catering scan CC-2291 against PO-4505.',
      workspace: 'suite',
      now: FIXED_NOW + 3000,
    },
  );
  assert.equal(scanKeyRes.ok, true);
  assert.equal(scanKeyRes.run?.output?.decision, 'APPROVED');
  assert.equal(scanKeyRes.run?.originalOutput?.decision, 'REVIEW');

  // F. Verify Workspace Isolation: Primary Workbench still has only 1 run (extRun) and untouched PO-4501/4503/4504/4505
  assert.equal(store.getWorkspace('primary').runs.length, 1);
  assert.equal(store.getWorkspace('primary').pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);
  assert.equal(store.getWorkspace('suite').runs.length, 5);

  store.reset({ force: true });
});

test('Requirement 3: Total-only and summary-only invoices without line items route to REVIEW (UNVERIFIED_ARITHMETIC) and never claim arithmetic passed', async () => {
  store.reset({ force: true });

  // 1. Total-only invoice: known supplier, valid invoice #, valid date, explicit PO-4501, and Total Due, but NO line items, subtotal, or tax
  const totalOnlyPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-TOTAL-ONLY-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Total Due: $4,536.00 USD',
    ],
    'acme_total_only.pdf',
  );
  const totalOnlyRun = await runPipeline(totalOnlyPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });

  assert.equal(totalOnlyRun.output?.decision, 'REVIEW');
  assert.ok(totalOnlyRun.output?.reasons.some((r) => r.code === 'UNVERIFIED_ARITHMETIC'));
  assert.ok(!totalOnlyRun.output?.reasons.some((r) => r.code === 'CLEAN'));
  // Must NOT commit against PO-4501
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);
  assert.equal(totalOnlyRun.output?.reconciliation?.committed, false);
  // Direct one-click approval must be blocked until arithmetic breakdown is supplied
  assert.equal(store.canApproveRun(totalOnlyRun.id).allowed, false);

  const validateStage = totalOnlyRun.stages.find((s) => s.id === 'validate')!;
  assert.equal(validateStage.status, 'warn');
  assert.equal(validateStage.summary, 'Arithmetic unverified');
  const allStageLogs = totalOnlyRun.stages.flatMap((s) => s.logs.map((l) => l.text)).join(' ');
  assert.ok(!/all checks passed/i.test(allStageLogs));
  assert.ok(!/amounts reconcile/i.test(allStageLogs));
  assert.ok(!/allChecksPassed = true/i.test(allStageLogs));

  // 2. Manual correction & revalidation on total-only invoice: supplying valid line items transitions to APPROVED
  const correctedTotalOnly = store.applyCorrections(
    totalOnlyRun.id,
    {
      subtotal: 4200,
      tax: 336,
      total: 4536,
      lineItems: [
        { description: 'Copy paper A4 (case of 10 reams)', qty: 40, unitPrice: 45, amount: 1800 },
        { description: 'Toner cartridge HP 58A', qty: 12, unitPrice: 100, amount: 1200 },
        { description: 'Ergonomic task chair', qty: 4, unitPrice: 300, amount: 1200 },
      ],
    },
    {
      reason: 'Entered itemized schedule from attached packing slip and revalidated.',
      now: FIXED_NOW + 2000,
    },
  );
  assert.equal(correctedTotalOnly.ok, true);
  assert.equal(correctedTotalOnly.run?.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 4536);

  // 3. Summary-only invoice (Subtotal + Tax = Total, but zero line items) also routes to REVIEW (UNVERIFIED_ARITHMETIC)
  store.reset({ force: true });
  const summaryOnlyPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-SUMMARY-ONLY-02',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Subtotal: $4,200.00',
      'Sales Tax (8%): $336.00',
      'Total Due: $4,536.00 USD',
    ],
    'acme_summary_only.pdf',
  );
  const summaryOnlyRun = await runPipeline(summaryOnlyPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(summaryOnlyRun.output?.decision, 'REVIEW');
  assert.ok(summaryOnlyRun.output?.reasons.some((r) => r.code === 'UNVERIFIED_ARITHMETIC'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 4. Valid bundled / flat-fee 2-column service invoice (Description + Amount) approves cleanly
  store.reset({ force: true });
  const bundledServicePdf = makePdfFile(
    [
      'Brightline IT Services',
      'Invoice Number: INV-BUNDLED-2026',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4507',
      'Description                              Amount',
      'Quarterly managed SOC monitoring         $9,000.00',
      'Subtotal: $9,000.00',
      'Total Due: $9,000.00 USD',
    ],
    'brightline_bundled.pdf',
  );
  const bundledRun = await runPipeline(bundledServicePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(bundledRun.extracted?.lineItems.length, 1);
  assert.equal(bundledRun.output?.decision, 'APPROVED');
  assert.ok(bundledRun.output?.reasons.some((r) => r.code === 'CLEAN'));

  // 5. Missing subtotal or tax where reconciliation is still possible from line items + total
  store.reset({ force: true });
  const noSubtotalWithLinesPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-NOSUB-OK',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   40   $45.00   $1,800.00',
      'Toner cartridge 12   $100.00  $1,200.00',
      'Task chair       4   $300.00  $1,200.00',
      'Sales Tax: $336.00',
      'Total Due: $4,536.00 USD',
    ],
    'acme_no_subtotal_reconciles.pdf',
  );
  const noSubRun = await runPipeline(noSubtotalWithLinesPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(noSubRun.extracted?.subtotal.value, null);
  assert.equal(noSubRun.output?.decision, 'APPROVED');
  const noSubValidateLogs = noSubRun.stages.find((s) => s.id === 'validate')!.logs.map((l) => l.text).join(' ');
  assert.ok(noSubValidateLogs.includes('no separate subtotal line'));

  // 6. Contradictory totals (line items sum to $4,200, tax $336, but Total Due says $4,900) -> REVIEW (TOTAL_MISMATCH)
  store.reset({ force: true });
  const contradictoryTotalPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-CONTRADICT-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   40   $45.00   $1,800.00',
      'Subtotal: $1,800.00',
      'Sales Tax: $144.00',
      'Total Due: $2,500.00 USD',
    ],
    'acme_contradictory_total.pdf',
  );
  const contradictRun = await runPipeline(contradictoryTotalPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(contradictRun.output?.decision, 'REVIEW');
  assert.ok(contradictRun.output?.reasons.some((r) => r.code === 'TOTAL_MISMATCH'));

  store.reset({ force: true });
});

test('Requirement 4 & 19: Synthetic raster scan without text layer routes to REVIEW and unknown currency is never silently assumed as USD', async () => {
  store.reset({ force: true });

  // Build an independent synthetic scan PDF containing an embedded PNG image and zero text operators
  const scanDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  // 1x1 white PNG data URI
  const png1x1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  scanDoc.addImage(png1x1, 'PNG', 40, 40, 200, 100);
  const syntheticScanFile = new File([scanDoc.output('blob')], 'independent_synthetic_scan.pdf', {
    type: 'application/pdf',
  });

  const scanRun = await runPipeline(syntheticScanFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(scanRun.output?.decision, 'REVIEW');
  assert.ok(scanRun.output?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT'));

  // Keying fields on the scan WITHOUT specifying currency leaves currency as UNKNOWN -> routes to HOLD (CURRENCY_MISMATCH)
  const noCurKeyed = store.applyCorrections(
    scanRun.id,
    {
      vendorId: 'V-1001',
      vendorName: 'Acme Office Supplies Inc.',
      invoiceNumber: 'INV-SYNTH-SCAN-1',
      invoiceDate: FIXED_DATE_STR,
      poNumber: 'PO-4501',
      subtotal: 1800,
      tax: 0,
      total: 1800,
      lineItems: [{ description: 'Keyed paper cases', qty: 40, unitPrice: 45, amount: 1800 }],
    },
    { reason: 'Keyed fields without currency selection', now: FIXED_NOW + 1000 },
  );
  assert.equal(noCurKeyed.ok, true);
  assert.equal(noCurKeyed.run?.extracted?.currency, 'UNKNOWN');
  assert.equal(noCurKeyed.run?.output?.decision, 'HOLD');
  assert.ok(noCurKeyed.run?.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));

  store.reset({ force: true });
});

test('Requirement 6 & 7: Historical PDF SHA-256 integrity, cache eviction behavior, and scoped workspace reset protection', async () => {
  const sessionMap = new Map<string, string>();
  const prevSession = globalThis.sessionStorage;
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => sessionMap.get(k) ?? null,
      setItem: (k: string, v: string) => sessionMap.set(k, v),
      removeItem: (k: string) => sessionMap.delete(k),
      clear: () => sessionMap.clear(),
    },
  });

  try {
    store.reset({ force: true });
    pdfStore.clearMemoryCache();

    // 1. Run a sample PDF in primary workspace and register its original bytes
    const happySample = SAMPLES.find((s) => s.id === 'happy')!;
    const originalFile = new File([happySample.build(FIXED_NOW)], happySample.fileName, { type: 'application/pdf' });
    const run = await runPipeline(originalFile, {
      stepDelayMs: 0,
      source: 'sample',
      sampleId: happySample.id,
      workspace: 'primary',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    const regBuf = await pdfStore.registerFile(originalFile, { runId: run.id, fileHash: run.fileHash });
    assert.ok(regBuf instanceof ArrayBuffer);

    // 2. Clearing in-memory cache still restores the exact original bytes from sessionStorage
    pdfStore.clearMemoryCache();
    const restoredBuf = pdfStore.getBufferForRun(run);
    assert.ok(restoredBuf instanceof ArrayBuffer);
    assert.equal(restoredBuf.byteLength, originalFile.size);

    // 3. Evicting both memory and persisted storage returns null (NEVER silently substitutes a regenerated sample with a new timestamp/hash)
    pdfStore.evictRunBuffer(run.id, run.fileHash);
    assert.equal(pdfStore.getBufferForRun(run), null);

    // 4. Attempting to register or reattach a different PDF (e.g., regenerated with a different timestamp) is rejected
    const differentFile = new File([happySample.build(FIXED_NOW + 86400_000 * 5)], happySample.fileName, {
      type: 'application/pdf',
    });
    const mismatchReg = await pdfStore.registerFile(differentFile, { runId: run.id, fileHash: run.fileHash });
    assert.equal(mismatchReg, null);
    const mismatchReattach = await pdfStore.reattachVerifiedPdf(run, differentFile);
    assert.equal(mismatchReattach.ok, false);
    assert.equal(pdfStore.getBufferForRun(run), null);

    // 5. Reattaching the exact original file with matching SHA-256 succeeds and restores getBufferForRun
    const validReattach = await pdfStore.reattachVerifiedPdf(run, originalFile);
    assert.equal(validReattach.ok, true);
    assert.ok(pdfStore.getBufferForRun(run) instanceof ArrayBuffer);

    // 6. Scoped workspace reset: resetting 'suite' preserves 'primary', and resetting 'primary' preserves 'suite'
    const suiteFile = new File([happySample.build(FIXED_NOW)], happySample.fileName, { type: 'application/pdf' });
    await runPipeline(suiteFile, {
      stepDelayMs: 0,
      source: 'sample',
      sampleId: happySample.id,
      workspace: 'suite',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    assert.equal(store.getWorkspace('primary').runs.length, 1);
    assert.equal(store.getWorkspace('suite').runs.length, 1);

    // Refuses to reset while a run is busy
    store.beginRun('RUN-BUSY-CHECK');
    assert.equal(store.resetWorkspace('suite').ok, false);
    store.endRun('RUN-BUSY-CHECK');

    // Resetting suite leaves primary intact
    assert.equal(store.resetWorkspace('suite').ok, true);
    assert.equal(store.getWorkspace('suite').runs.length, 0);
    assert.equal(store.getWorkspace('primary').runs.length, 1);
    assert.equal(store.getWorkspace('primary').pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 4536);
  } finally {
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: prevSession,
    });
    store.reset({ force: true });
  }
});

test('Finding 1 & 5: Canonical invoice-number duplicate detection catches INV-NW88213 even when amount/date/PO differ, recomputes stored keys, and preserves genuine INV identifiers', async () => {
  store.reset({ force: true });

  // 1. Uploaded invoice numbered INV-NW88213 with changed amount ($1,500 vs $6,420), changed PO (PO-4502 vs PO-4506), and new date must be REJECTED as DUPLICATE
  const invNwPdf = makePdfFile(
    [
      'Northwind Logistics LLC',
      'Invoice Number: INV-NW88213',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4502',
      'Freight drayage surcharge   10   $150.00   $1,500.00',
      'Subtotal: $1,500.00',
      'Total Due: $1,500.00 USD',
    ],
    'northwind_inv_nw88213.pdf',
  );
  const invNwRun = await runPipeline(invNwPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(invNwRun.extracted?.invoiceNumber.value, 'INV-NW88213'); // raw invoice number preserved
  assert.equal(invNwRun.extracted?.normalizedInvoiceNumber, 'NW88213');
  assert.equal(invNwRun.output?.decision, 'REJECTED');
  assert.ok(invNwRun.output?.reasons.some((r) => r.code === 'DUPLICATE'));
  assert.equal(
    invNwRun.output?.nextAction,
    'Do not create another payable. Check the original invoice record and payment status; provide a remittance reference only if payment has occurred.',
  );
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4502')?.billedToDate, 0);
  assert.ok((invNwRun.auditTrail?.length ?? 0) >= 1);
  assert.equal(invNwRun.auditTrail?.[0]?.decisionAfter, 'REJECTED');
  assert.ok(invNwRun.auditTrail?.[0]?.reason.includes('NW88213'));

  // 2. Existing localStorage records with stale normalizedNumber / invoiceKey are recomputed from raw identifiers on load
  const map = new Map<string, string>();
  const prevStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
      clear: () => map.clear(),
    },
  });

  try {
    const stalePayload = {
      version: 2,
      workspaces: {
        primary: {
          runs: [],
          pos: store.get().pos,
          ledger: [
            {
              invoiceKey: 'V-1002:INVNW99001', // stale pre-fix key
              invoiceNumber: 'INV-NW99001',
              normalizedNumber: 'INVNW99001', // stale pre-fix normalizedNumber
              vendorId: 'V-1002',
              vendorName: 'Northwind Logistics LLC',
              poNumber: 'PO-4502',
              amount: 2000,
              currency: 'USD',
              invoiceDate: '2026-10-01',
              processedAt: '2026-10-01T12:00:00Z',
              decision: 'APPROVED',
              runId: 'RUN-LEGACY-NW',
              revision: 1,
            },
          ],
        },
        suite: {
          runs: [],
          pos: store.get().pos,
          ledger: [],
        },
      },
    };
    map.set('zamp-ap-agent-v1', JSON.stringify(stalePayload));
    const reloaded = store.reloadFromStorage();
    assert.equal(reloaded.ledger[0].normalizedNumber, 'NW99001');
    assert.equal(reloaded.ledger[0].invoiceKey, 'V-1002:NW99001');

    // Uploading NW-99001 now collides with the recomputed ledger record
    const followUpPdf = makePdfFile(
      [
        'Northwind Logistics LLC',
        'Invoice Number: NW-99001',
        `Invoice Date: ${FIXED_DATE_STR}`,
        'PO Number: PO-4502',
        'Freight linehaul   10   $300.00   $3,000.00',
        'Subtotal: $3,000.00',
        'Total Due: $3,000.00 USD',
      ],
      'nw_99001.pdf',
    );
    const followUpRun = await runPipeline(followUpPdf, {
      stepDelayMs: 0,
      source: 'upload',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    assert.equal(followUpRun.output?.decision, 'REJECTED');
    assert.ok(followUpRun.output?.reasons.some((r) => r.code === 'DUPLICATE'));
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: prevStorage,
    });
    store.reset({ force: true });
  }

  // 3. Genuine invoice identifiers beginning with INV (e.g., INVENTORY-01 vs NORY-01) do NOT falsely collide
  const invWordPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INVENTORY-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   10   $100.00   $1,000.00',
      'Subtotal: $1,000.00',
      'Total Due: $1,000.00 USD',
    ],
    'acme_inventory_01.pdf',
  );
  const invWordRun = await runPipeline(invWordPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(invWordRun.extracted?.normalizedInvoiceNumber, 'INVENTORY01');
  assert.equal(invWordRun.output?.decision, 'APPROVED');

  const noryPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: NORY-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Toner cartridges   10   $100.00   $1,000.00',
      'Subtotal: $1,000.00',
      'Total Due: $1,000.00 USD',
    ],
    'acme_nory_01.pdf',
  );
  const noryRun = await runPipeline(noryPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 1000,
    onUpdate: () => {},
  });
  assert.equal(noryRun.extracted?.normalizedInvoiceNumber, 'NORY01');
  assert.notEqual(noryRun.output?.decision, 'REJECTED');

  store.reset({ force: true });
});

test('Finding 2: Prevents substring-based supplier auto-approval while approving exact and curated full-alias matches', async () => {
  store.reset({ force: true });

  // 1. Extended legal name / reseller ("Acme Office Supplies Inc. Reseller Partners LLC") must NOT auto-map to V-1001 or auto-approve
  const resellerLines = [
    'Acme Office Supplies Inc. Reseller Partners LLC',
    '1200 Market Street, Suite 400, San Francisco, CA 94103',
    'Invoice Number: INV-RESELL-01',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4 (case of 10 reams)   40   $45.00   $1,800.00',
    'Toner cartridge HP 58A             12   $100.00  $1,200.00',
    'Ergonomic task chair                4   $300.00  $1,200.00',
    'Subtotal: $4,200.00',
    'Sales Tax (8%): $336.00',
    'Total Due: $4,536.00 USD',
  ];
  const resellerMatch = matchVendor(resellerLines.join('\n'));
  assert.equal(resellerMatch.id, null);
  assert.equal(resellerMatch.matchType, 'candidate');
  assert.equal(resellerMatch.name, 'Acme Office Supplies Inc. Reseller Partners LLC');
  assert.equal(resellerMatch.extractedIssuer, 'Acme Office Supplies Inc. Reseller Partners LLC');
  assert.equal(resellerMatch.candidateVendorId, 'V-1001');
  assert.equal(resellerMatch.candidateVendorName, 'Acme Office Supplies Inc.');

  const resellerRun = await runPipeline(makePdfFile(resellerLines, 'acme_reseller_partners.pdf'), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(resellerRun.extracted?.vendorId, null);
  assert.equal(resellerRun.extracted?.vendorMatchType, 'candidate');
  assert.equal(resellerRun.extracted?.vendorName.value, 'Acme Office Supplies Inc. Reseller Partners LLC');
  assert.equal(resellerRun.extracted?.extractedIssuerName, 'Acme Office Supplies Inc. Reseller Partners LLC');
  assert.equal(resellerRun.extracted?.vendorCandidateId, 'V-1001');
  assert.equal(resellerRun.extracted?.vendorCandidateName, 'Acme Office Supplies Inc.');
  assert.equal(resellerRun.output?.decision, 'REVIEW');
  assert.ok(resellerRun.output?.reasons.some((r) => r.code === 'UNVERIFIED_VENDOR_IDENTITY'));
  assert.equal(resellerRun.output?.approvableIfPoConfirmed, false);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // Editing an unrelated field (e.g., invoiceDate) without verifying/correcting the supplier name must NOT auto-resolve the supplier identity mismatch
  const unrelatedEdit = store.applyCorrections(
    resellerRun.id,
    { invoiceDate: '2026-11-03' },
    { reason: 'Updated date without resolving supplier identity', now: FIXED_NOW + 1000 },
  );
  assert.equal(unrelatedEdit.ok, true);
  assert.equal(unrelatedEdit.run?.output?.decision, 'REVIEW');
  assert.ok(unrelatedEdit.run?.output?.reasons.some((r) => r.code === 'UNVERIFIED_VENDOR_IDENTITY'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // Prefix/subsidiary variations also route to candidate review rather than auto-approval
  const prefixMatch = matchVendor('Global Division of Acme Office Supplies Inc.\nInvoice Number: INV-100');
  assert.equal(prefixMatch.id, null);
  assert.equal(prefixMatch.matchType, 'candidate');
  assert.equal(prefixMatch.candidateVendorId, 'V-1001');

  // 2. Curated full alias ("Acme Office Supplies") matches V-1001 with matchType === 'alias' and preserves extractedIssuerName
  const aliasLines = [
    'Acme Office Supplies',
    'Invoice Number: INV-ALIAS-01',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4   20   $45.00   $900.00',
    'Subtotal: $900.00',
    'Total Due: $900.00 USD',
  ];
  const aliasRun = await runPipeline(makePdfFile(aliasLines, 'acme_alias.pdf'), {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 2000,
    onUpdate: () => {},
  });
  assert.equal(aliasRun.extracted?.vendorId, 'V-1001');
  assert.equal(aliasRun.extracted?.vendorMatchType, 'alias');
  assert.equal(aliasRun.extracted?.extractedIssuerName, 'Acme Office Supplies');
  assert.equal(aliasRun.extracted?.vendorName.value, 'Acme Office Supplies Inc.');
  assert.equal(aliasRun.output?.decision, 'APPROVED');

  store.reset({ force: true });
});

test('Finding 3: Detects unreadable material pages in mixed text/scanned PDFs while allowing normal multi-page text PDFs and small logos', async () => {
  store.reset({ force: true });
  const png1x1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  // 1. Mixed 2-page PDF: Page 1 is machine-readable ($100.00), Page 2 is an image-only continuation page
  const mixedDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  mixedDoc.setFont('helvetica', 'normal');
  mixedDoc.setFontSize(11);
  const page1Lines = [
    'Acme Office Supplies Inc.',
    '1200 Market Street, Suite 400, San Francisco, CA 94103',
    'Invoice Number: INV-MIXED-PAGE-01',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4 (case)   2   $50.00   $100.00',
    'Subtotal: $100.00',
    'Sales Tax (0%): $0.00',
    'Total Due: $100.00 USD',
  ];
  page1Lines.forEach((line, idx) => mixedDoc.text(line, 50, 60 + idx * 18));
  mixedDoc.addPage('letter', 'portrait');
  // Page 2 has a large raster image (500x650 pt) and zero text operators
  mixedDoc.addImage(png1x1, 'PNG', 40, 40, 500, 650);

  const mixedFile = new File([mixedDoc.output('blob')], 'mixed_2page_continuation.pdf', { type: 'application/pdf' });
  const mixedRun = await runPipeline(mixedFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });

  assert.equal(mixedRun.extracted?.pageCount, 2);
  assert.deepEqual(mixedRun.extracted?.unreadablePages, [2]);
  assert.equal(mixedRun.output?.decision, 'REVIEW');
  assert.ok(mixedRun.output?.reasons.some((r) => r.code === 'UNREADABLE_PAGES'));
  assert.equal(mixedRun.output?.approvableIfPoConfirmed, false);
  // Must NOT auto-approve the Page 1 $100.00 total
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // Attempting to apply corrections WITHOUT setting unreadablePagesVerified keeps the run in REVIEW (UNREADABLE_PAGES)
  const unverifiedAttempt = store.applyCorrections(
    mixedRun.id,
    {
      subtotal: 600,
      total: 600,
      lineItems: [
        { description: 'Copy paper A4 (case)', qty: 2, unitPrice: 50, amount: 100 },
        { description: 'Page 2 continuation freight & shelving', qty: 1, unitPrice: 500, amount: 500 },
      ],
    },
    { reason: 'Added page 2 charges without checking multi-page verification box', now: FIXED_NOW + 1000 },
  );
  assert.equal(unverifiedAttempt.run?.output?.decision, 'REVIEW');
  assert.ok(unverifiedAttempt.run?.output?.reasons.some((r) => r.code === 'UNREADABLE_PAGES'));

  // Verifying all pages (unreadablePagesVerified: true) along with reconciled totals approves the invoice for $600.00
  const verifiedAttempt = store.applyCorrections(
    mixedRun.id,
    {
      unreadablePagesVerified: true,
      subtotal: 600,
      total: 600,
      lineItems: [
        { description: 'Copy paper A4 (case)', qty: 2, unitPrice: 50, amount: 100 },
        { description: 'Page 2 continuation freight & shelving', qty: 1, unitPrice: 500, amount: 500 },
      ],
    },
    { reason: 'Inspected Page 2 image continuation and keyed $500 additional charges (revised total $600).', now: FIXED_NOW + 2000 },
  );
  assert.equal(verifiedAttempt.ok, true);
  assert.equal(verifiedAttempt.run?.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 600);

  // 2. Normal 1-page readable PDF with a small embedded header logo (e.g., 80x30 pt) is NOT flagged as unreadable
  store.reset({ force: true });
  const logoDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  logoDoc.addImage(png1x1, 'PNG', 50, 30, 80, 30); // small logo (<3% of page area)
  logoDoc.setFont('helvetica', 'normal');
  logoDoc.setFontSize(11);
  page1Lines.forEach((line, idx) => logoDoc.text(line, 50, 80 + idx * 18));
  const logoFile = new File([logoDoc.output('blob')], 'acme_with_small_logo.pdf', { type: 'application/pdf' });
  const logoRun = await runPipeline(logoFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.deepEqual(logoRun.extracted?.unreadablePages, []);
  assert.equal(logoRun.output?.decision, 'APPROVED');

  // 3. Fully readable 2-page text PDF approves cleanly
  store.reset({ force: true });
  const twoPageTextDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  twoPageTextDoc.setFont('helvetica', 'normal');
  twoPageTextDoc.setFontSize(11);
  [
    'Acme Office Supplies Inc.',
    '1200 Market Street, Suite 400, San Francisco, CA 94103',
    'Invoice Number: INV-2PAGE-TEXT-01',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4 (case of 10 reams)   20   $45.00   $900.00',
  ].forEach((line, idx) => twoPageTextDoc.text(line, 50, 60 + idx * 18));
  twoPageTextDoc.addPage('letter', 'portrait');
  [
    'Continuation — Invoice INV-2PAGE-TEXT-01 (Page 2 of 2)',
    'Toner cartridge HP 58A             12   $100.00  $1,200.00',
    'Subtotal: $2,100.00',
    'Sales Tax (0%): $0.00',
    'Total Due: $2,100.00 USD',
  ].forEach((line, idx) => twoPageTextDoc.text(line, 50, 60 + idx * 18));
  const twoPageTextFile = new File([twoPageTextDoc.output('blob')], 'acme_2page_readable.pdf', { type: 'application/pdf' });
  const twoPageTextRun = await runPipeline(twoPageTextFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(twoPageTextRun.extracted?.pageCount, 2);
  assert.deepEqual(twoPageTextRun.extracted?.unreadablePages, []);
  assert.equal(twoPageTextRun.output?.decision, 'APPROVED');

  store.reset({ force: true });
});

test('Finding 4: Validates monetary grouping and decimal separators before normalization, routing malformed values to REVIEW', async () => {
  store.reset({ force: true });

  // 1. Unit tests for parseMoneyStrict on malformed vs valid monetary tokens
  for (const bad of ['$1,00.00', '$12,34.56', '$1.234,56', '$100,00']) {
    const res = parseMoneyStrict(bad);
    assert.equal(res.malformedFormat, true, `Expected ${bad} to be flagged as malformedFormat`);
    assert.equal(res.valid, false, `Expected ${bad} to be invalid`);
    assert.equal(res.value, null, `Expected ${bad} not to coerce to a number`);
  }

  for (const [good, expected] of [
    ['$100.00', 100],
    ['$1,000.00', 1000],
    ['$12,345.67', 12345.67],
    ['100', 100],
    ['100.50', 100.5],
  ] as const) {
    const res = parseMoneyStrict(good);
    assert.equal(res.malformedFormat, false, `Expected ${good} not to be flagged as malformedFormat`);
    assert.equal(res.valid, true, `Expected ${good} to be valid`);
    assert.equal(res.value, expected);
  }

  // 2. End-to-end PDF containing malformed "$1,00.00" is routed to REVIEW (MALFORMED_MONEY_FORMAT), never silently approved as $100.00
  const malformedPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-MALFORMED-100',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   1   $1,00.00   $1,00.00',
      'Subtotal: $1,00.00',
      'Total Due: $1,00.00 USD',
    ],
    'acme_malformed_100.pdf',
  );
  const malformedRun = await runPipeline(malformedPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.ok((malformedRun.extracted?.malformedAmounts?.length ?? 0) > 0);
  assert.equal(malformedRun.output?.decision, 'REVIEW');
  assert.ok(malformedRun.output?.reasons.some((r) => r.code === 'MALFORMED_MONEY_FORMAT'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // European comma-decimal "$1.234,56" also routes to REVIEW (MALFORMED_MONEY_FORMAT)
  const euFormatPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-EU-FMT-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   1   $1.234,56   $1.234,56',
      'Subtotal: $1.234,56',
      'Total Due: $1.234,56 USD',
    ],
    'acme_eu_format.pdf',
  );
  const euRun = await runPipeline(euFormatPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 1000,
    onUpdate: () => {},
  });
  assert.equal(euRun.output?.decision, 'REVIEW');
  assert.ok(euRun.output?.reasons.some((r) => r.code === 'MALFORMED_MONEY_FORMAT'));

  store.reset({ force: true });
});

test('Hardening Area 1: Non-payable document types (CREDIT NOTE, PRO FORMA, STATEMENT, QUOTATION) route to REVIEW with zero PO commitment and cannot be bypassed via field correction, while harmless line descriptions approve', async () => {
  store.reset({ force: true });

  // 1. Otherwise valid PDF headed CREDIT NOTE -> REVIEW (NON_PAYABLE_DOCUMENT), $0 PO consumption
  const creditNotePdf = makePdfFile(
    [
      'CREDIT NOTE',
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Credit Note No: CN-2026-0142',
      `Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Returned ergonomic task chair   4   $300.00   $1,200.00',
      'Subtotal: $1,200.00',
      'Sales Tax (0%): $0.00',
      'Total Credit: $1,200.00 USD',
    ],
    'acme_credit_note.pdf',
  );
  const cnRun = await runPipeline(creditNotePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(cnRun.extracted?.documentType, 'CREDIT_NOTE');
  assert.equal(cnRun.output?.decision, 'REVIEW');
  assert.ok(cnRun.output?.reasons.some((r) => r.code === 'NON_PAYABLE_DOCUMENT'));
  assert.equal(cnRun.poCommitted, null);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // Ordinary field correction MUST NOT erase the non-payable document type restriction while original source is a CREDIT NOTE
  const cnCorrectionAttempt = store.applyCorrections(
    cnRun.id,
    {
      invoiceNumber: 'INV-2026-CONVERTED',
      poNumber: 'PO-4501',
      total: 1200,
    },
    { reason: 'Attempting to convert credit note into payable invoice via field edit', now: FIXED_NOW + 1000 },
  );
  assert.equal(cnCorrectionAttempt.ok, true);
  assert.equal(cnCorrectionAttempt.run?.extracted?.documentType, 'CREDIT_NOTE');
  assert.equal(cnCorrectionAttempt.run?.output?.decision, 'REVIEW');
  assert.ok(cnCorrectionAttempt.run?.output?.reasons.some((r) => r.code === 'NON_PAYABLE_DOCUMENT'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 2. Otherwise valid PDF headed PRO FORMA INVOICE -> REVIEW (NON_PAYABLE_DOCUMENT), $0 PO consumption
  store.reset({ force: true });
  const proFormaPdf = makePdfFile(
    [
      'PRO FORMA INVOICE',
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice Number: PF-2026-0142',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4 (case of 10 reams)   40   $45.00   $1,800.00',
      'Subtotal: $1,800.00',
      'Total Due: $1,800.00 USD',
    ],
    'acme_pro_forma.pdf',
  );
  const pfRun = await runPipeline(proFormaPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(pfRun.extracted?.documentType, 'PRO_FORMA');
  assert.equal(pfRun.output?.decision, 'REVIEW');
  assert.ok(pfRun.output?.reasons.some((r) => r.code === 'NON_PAYABLE_DOCUMENT'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 3. STATEMENT OF ACCOUNT and QUOTATION also route to REVIEW (NON_PAYABLE_DOCUMENT)
  for (const [heading, expectedType] of [
    ['STATEMENT OF ACCOUNT', 'STATEMENT'],
    ['SALES QUOTATION / ESTIMATE', 'QUOTATION'],
  ] as const) {
    store.reset({ force: true });
    const docPdf = makePdfFile(
      [
        heading,
        'Acme Office Supplies Inc.',
        'Document No: DOC-2026-99',
        `Date: ${FIXED_DATE_STR}`,
        'PO Number: PO-4501',
        'Office supplies schedule   10   $100.00   $1,000.00',
        'Subtotal: $1,000.00',
        'Total Due: $1,000.00 USD',
      ],
      `acme_${expectedType.toLowerCase()}.pdf`,
    );
    const docRun = await runPipeline(docPdf, {
      stepDelayMs: 0,
      source: 'upload',
      now: FIXED_NOW,
      onUpdate: () => {},
    });
    assert.equal(docRun.extracted?.documentType, expectedType);
    assert.equal(docRun.output?.decision, 'REVIEW');
    assert.ok(docRun.output?.reasons.some((r) => r.code === 'NON_PAYABLE_DOCUMENT'));
    assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);
  }

  // 4. Harmless line description mentioning a prior credit note ("Adjustment per prior credit note CN-10") on a payable TAX INVOICE -> APPROVED
  store.reset({ force: true });
  const harmlessLinePdf = makePdfFile(
    [
      'TAX INVOICE',
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice Number: INV-2026-HARMLESS',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4 (Adjustment per prior credit note CN-10)   20   $45.00   $900.00',
      'Subtotal: $900.00',
      'Sales Tax (0%): $0.00',
      'Total Due: $900.00 USD',
    ],
    'acme_harmless_cn_desc.pdf',
  );
  const harmlessRun = await runPipeline(harmlessLinePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(harmlessRun.extracted?.documentType, 'PAYABLE_INVOICE');
  assert.equal(harmlessRun.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 900);

  store.reset({ force: true });
});

test('Hardening Area 2: Detects authoritative field conflicts (Invoice No, PO Number, Total Due, Invoice Date), ignores repeated identical values, blocks unrelated edits, and approves after explicit attested resolution', async () => {
  store.reset({ force: true });

  // 1. Conflicting Invoice No labels (INV-1001 vs INV-1002) -> REVIEW (CONFLICTING_INVOICE_NUMBER), $0 PO commitment
  const conflictingInvPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice Number: INV-1001',
      'Invoice No: INV-1002',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4 (case of 10 reams)   20   $45.00   $900.00',
      'Subtotal: $900.00',
      'Total Due: $900.00 USD',
    ],
    'acme_conflict_inv.pdf',
  );
  const confInvRun = await runPipeline(conflictingInvPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(confInvRun.output?.decision, 'REVIEW');
  assert.ok(confInvRun.output?.reasons.some((r) => r.code === 'CONFLICTING_INVOICE_NUMBER'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  const invConflict = confInvRun.extracted?.fieldConflicts?.find((c) => c.field === 'invoiceNumber');
  assert.ok(invConflict);
  assert.equal(invConflict.candidates.length, 2);

  // Editing an unrelated field (e.g., invoiceDate) WITHOUT resolving invoiceNumber keeps the run in REVIEW
  const unrelatedEditOnInvConflict = store.applyCorrections(
    confInvRun.id,
    { invoiceDate: '2026-11-03' },
    { reason: 'Edited date only without resolving invoice number conflict', now: FIXED_NOW + 1000 },
  );
  assert.equal(unrelatedEditOnInvConflict.run?.output?.decision, 'REVIEW');
  assert.ok(unrelatedEditOnInvConflict.run?.output?.reasons.some((r) => r.code === 'CONFLICTING_INVOICE_NUMBER'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // Explicitly resolving invoiceNumber with conflictResolutions transitions to APPROVED and records reviewer identity
  const resolvedInvConflict = store.applyCorrections(
    confInvRun.id,
    {
      invoiceNumber: 'INV-1002',
      conflictResolutions: { invoiceNumber: 'INV-1002' },
      reviewerIdentity: 'Senior AP Controller',
    },
    { reason: 'Verified with supplier that INV-1002 is the authoritative invoice number.', now: FIXED_NOW + 2000 },
  );
  assert.equal(resolvedInvConflict.ok, true);
  assert.equal(resolvedInvConflict.run?.output?.decision, 'APPROVED');
  assert.equal(resolvedInvConflict.run?.extracted?.invoiceNumber.value, 'INV-1002');
  assert.equal(resolvedInvConflict.run?.originalExtracted?.invoiceNumber.value, 'INV-1001');
  assert.equal(
    resolvedInvConflict.run?.auditTrail?.filter((a) => a.action === 'CORRECTION').at(-1)?.actor,
    'Senior AP Controller',
  );
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 900);

  // 2. Conflicting PO Number labels (PO-4501 vs PO-4502) -> REVIEW (CONFLICTING_PO_NUMBER), amount stage skipped, $0 PO commitment
  store.reset({ force: true });
  const conflictingPoPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice Number: INV-MULTI-PO-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Purchase Order: PO-4502',
      'Copy paper A4 (case of 10 reams)   20   $45.00   $900.00',
      'Subtotal: $900.00',
      'Total Due: $900.00 USD',
    ],
    'acme_conflict_po.pdf',
  );
  const confPoRun = await runPipeline(conflictingPoPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(confPoRun.output?.decision, 'REVIEW');
  assert.ok(confPoRun.output?.reasons.some((r) => r.code === 'CONFLICTING_PO_NUMBER'));
  assert.deepEqual(confPoRun.extracted?.referencedPoNumbers, ['PO-4501', 'PO-4502']);
  assert.equal(confPoRun.stages.find((s) => s.id === 'amount')?.status, 'skipped');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 3. Repeated identical Invoice No and PO Number across page 1 and page 2 -> NOT a conflict -> APPROVED
  store.reset({ force: true });
  const repeatedIdenticalDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  repeatedIdenticalDoc.setFont('helvetica', 'normal');
  repeatedIdenticalDoc.setFontSize(11);
  [
    'Acme Office Supplies Inc.',
    '1200 Market Street, Suite 400, San Francisco, CA 94103',
    'Invoice Number: INV-1001',
    `Invoice Date: ${FIXED_DATE_STR}`,
    'PO Number: PO-4501',
    'Copy paper A4 (case of 10 reams)   20   $45.00   $900.00',
  ].forEach((line, idx) => repeatedIdenticalDoc.text(line, 50, 60 + idx * 18));
  repeatedIdenticalDoc.addPage('letter', 'portrait');
  [
    'Invoice No: INV 1001 (Page 2 of 2)',
    'PO Number: PO-4501',
    'Subtotal: $900.00',
    'Sales Tax (0%): $0.00',
    'Total Due: $900.00 USD',
  ].forEach((line, idx) => repeatedIdenticalDoc.text(line, 50, 60 + idx * 18));
  const repeatedRun = await runPipeline(
    new File([repeatedIdenticalDoc.output('blob')], 'acme_repeated_identical.pdf', { type: 'application/pdf' }),
    { stepDelayMs: 0, source: 'upload', now: FIXED_NOW, onUpdate: () => {} },
  );
  assert.equal(repeatedRun.extracted?.fieldConflicts?.length ?? 0, 0);
  assert.equal(repeatedRun.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 900);

  // 4. Conflicting Total Due and Conflicting Invoice Date -> REVIEW (CONFLICTING_TOTAL / CONFLICTING_DATE)
  store.reset({ force: true });
  const conflictingTotalAndDatePdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice Number: INV-CONF-TD-01',
      'Invoice Date: 2026-11-01',
      'Issue Date: 2026-11-04',
      'PO Number: PO-4501',
      'Copy paper A4   20   $45.00   $900.00',
      'Subtotal: $900.00',
      'Total Due: $900.00 USD',
      'Amount Due: $1,200.00 USD',
    ],
    'acme_conflict_total_date.pdf',
  );
  const confTdRun = await runPipeline(conflictingTotalAndDatePdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(confTdRun.output?.decision, 'REVIEW');
  assert.ok(confTdRun.output?.reasons.some((r) => r.code === 'CONFLICTING_TOTAL'));
  assert.ok(confTdRun.output?.reasons.some((r) => r.code === 'CONFLICTING_DATE'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  store.reset({ force: true });
});

test('Hardening Area 3: Canonical SCANNED_SAMPLE_FIXTURE matches rendered CC-2291 scan and records honest demo_autofill provenance', async () => {
  store.reset({ force: true });

  // Verify canonical SCANNED_SAMPLE_FIXTURE values match the rendered scan pixels (95 * $28 = $2,660 + 1 * $190 = $190 = $2,850, Nov 4, 2026 for 2026-11-10 anchor and Oct 31, 2026 for FIXED_NOW)
  assert.equal(SCANNED_SAMPLE_FIXTURE.vendorId, 'V-1005');
  assert.equal(SCANNED_SAMPLE_FIXTURE.vendorName, 'Coastal Catering Co.');
  assert.equal(SCANNED_SAMPLE_FIXTURE.invoiceNumber, 'CC-2291');
  assert.equal(SCANNED_SAMPLE_FIXTURE.poNumber, 'PO-4505');
  assert.equal(SCANNED_SAMPLE_FIXTURE.getIsoDate(Date.parse('2026-11-10T12:00:00Z')), '2026-11-04');
  assert.equal(SCANNED_SAMPLE_FIXTURE.getIsoDate(FIXED_NOW), '2026-10-31');
  assert.deepEqual(SCANNED_SAMPLE_FIXTURE.lineItems, [
    { description: 'All-hands offsite lunch', qty: 95, unitPrice: 28.0, amount: 2660.0 },
    { description: 'Coffee & pastry service', qty: 1, unitPrice: 190.0, amount: 190.0 },
  ]);
  assert.equal(SCANNED_SAMPLE_FIXTURE.subtotal, 2850.0);
  assert.equal(SCANNED_SAMPLE_FIXTURE.tax, 0.0);
  assert.equal(SCANNED_SAMPLE_FIXTURE.total, 2850.0);

  // Run the scanned sample and apply corrections with demoAutofillUsed: true -> auditTrail records provenance: 'demo_autofill'
  const scannedSample = SAMPLES.find((s) => s.id === 'scanned')!;
  const scanFile = new File([scannedSample.build(FIXED_NOW)], scannedSample.fileName, { type: 'application/pdf' });
  const scanRun = await runPipeline(scanFile, {
    stepDelayMs: 0,
    source: 'sample',
    sampleId: 'scanned',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(scanRun.output?.decision, 'REVIEW');

  const corrRes = store.applyCorrections(
    scanRun.id,
    {
      vendorId: SCANNED_SAMPLE_FIXTURE.vendorId,
      vendorName: SCANNED_SAMPLE_FIXTURE.vendorName,
      invoiceNumber: SCANNED_SAMPLE_FIXTURE.invoiceNumber,
      invoiceDate: SCANNED_SAMPLE_FIXTURE.getIsoDate(FIXED_NOW),
      poNumber: SCANNED_SAMPLE_FIXTURE.poNumber,
      currency: SCANNED_SAMPLE_FIXTURE.currency,
      subtotal: SCANNED_SAMPLE_FIXTURE.subtotal,
      tax: SCANNED_SAMPLE_FIXTURE.tax,
      total: SCANNED_SAMPLE_FIXTURE.total,
      lineItems: [...SCANNED_SAMPLE_FIXTURE.lineItems],
      demoAutofillUsed: true,
      reviewerIdentity: 'AP Operator (Verified Scan)',
    },
    {
      reason: 'Verified CC-2291 scan pixels (95x$28 lunch + 1x$190 coffee) against PO-4505.',
      now: FIXED_NOW + 1000,
    },
  );
  assert.equal(corrRes.ok, true);
  assert.equal(corrRes.run?.output?.decision, 'APPROVED');
  const corrAudit = corrRes.run?.auditTrail?.find((a) => a.action === 'CORRECTION');
  assert.equal(corrAudit?.provenance, 'demo_autofill');
  assert.equal(corrAudit?.actor, 'AP Operator (Verified Scan)');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4505')?.billedToDate, 2850);

  store.reset({ force: true });
});

test('Hardening Area 4: Contextual currency evidence ignores identifier prefixes (AUD-1001, EUR-4501, CAD-99, INR-500), blocks MIXED currencies, and holds bare ambiguous $ (AMBIGUOUS_DOLLAR)', async () => {
  store.reset({ force: true });

  // 1. Invoice No: AUD-1001, Ref: CAD-99, Customer Code: INR-500 with explicit USD amounts -> resolves to USD and APPROVES
  const audIdUsdPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      '1200 Market Street, Suite 400, San Francisco, CA 94103',
      'Invoice No: AUD-1001',
      'Contract Ref: EUR-4501 / CAD-99 / INR-500',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4 (case of 10 reams)   20   $45.00   $900.00',
      'Subtotal: $900.00 USD',
      'Sales Tax (0%): $0.00 USD',
      'Total Due: $900.00 USD',
    ],
    'acme_aud_1001_usd.pdf',
  );
  const audIdRun = await runPipeline(audIdUsdPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(audIdRun.extracted?.invoiceNumber.value, 'AUD-1001');
  assert.equal(audIdRun.extracted?.currency, 'USD');
  assert.equal(audIdRun.extracted?.currencyPage, 1);
  assert.equal(audIdRun.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 900);

  // 2. Genuine USD + AUD contradiction on monetary lines -> MIXED -> HOLD (CURRENCY_MISMATCH)
  store.reset({ force: true });
  const mixedUsdAudPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-MIX-AUD-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   20   $45.00   $900.00',
      'Subtotal: $900.00 USD',
      'Total Due: $900.00 AUD',
    ],
    'acme_mixed_usd_aud.pdf',
  );
  const mixedRun = await runPipeline(mixedUsdAudPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(mixedRun.extracted?.currency, 'MIXED');
  assert.equal(mixedRun.output?.decision, 'HOLD');
  assert.ok(mixedRun.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 3. Bare "$" with foreign dollar jurisdiction context (Sydney NSW Australia / ABN) -> AMBIGUOUS_DOLLAR -> HOLD (CURRENCY_MISMATCH)
  store.reset({ force: true });
  const bareDollarForeignPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Level 12, 100 George Street, Sydney NSW 2000, Australia (ABN 12 345 678 901)',
      'Invoice Number: INV-SYD-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Copy paper A4   20   $45.00   $900.00',
      'Subtotal: $900.00',
      'Total Due: $900.00',
    ],
    'acme_sydney_bare_dollar.pdf',
  );
  const bareForeignRun = await runPipeline(bareDollarForeignPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(bareForeignRun.extracted?.currency, 'AMBIGUOUS_DOLLAR');
  assert.equal(bareForeignRun.output?.decision, 'HOLD');
  assert.ok(bareForeignRun.output?.reasons.some((r) => r.code === 'CURRENCY_MISMATCH'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 4. Bare "$" with unknown vendor and no US jurisdiction context -> AMBIGUOUS_DOLLAR
  const bareUnknownParsed = parseInvoice(
    [
      'Pacific Rim Supplies Ltd.',
      'Invoice Number: PR-2026-01',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'Copy paper A4   20   $45.00   $900.00',
      'Total Due: $900.00',
    ].join('\n'),
  );
  assert.equal(bareUnknownParsed.currency, 'AMBIGUOUS_DOLLAR');

  store.reset({ force: true });
});

test('Hardening Area 5: Bounded PDF parsing enforces page limit (>25 pages), char limit, encrypted PDF rejection, and cancellation with zero PO changes', async () => {
  store.reset({ force: true });

  // 1. Encrypted PDF (with /Encrypt dictionary in PDF trailer/header) -> REJECTED (ENCRYPTED_PDF), $0 PO change
  const encryptedPdfBytes =
    '%PDF-1.6\n1 0 obj\n<< /Filter /Standard /V 2 /R 3 /Length 128 >>\nendobj\ntrailer\n<< /Root 2 0 R /Encrypt 1 0 R >>\n%%EOF';
  const encryptedFile = new File([encryptedPdfBytes], 'encrypted_invoice.pdf', { type: 'application/pdf' });
  const encRun = await runPipeline(encryptedFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(encRun.output?.decision, 'REJECTED');
  assert.ok(encRun.output?.reasons.some((r) => r.code === 'ENCRYPTED_PDF'));
  assert.equal(store.canCorrectRun(encRun.id).allowed, false);

  // 2. Page limit (>25 pages) -> HOLD (PDF_PAGE_LIMIT_EXCEEDED), $0 PO change
  const multiPageDoc = new jsPDF({ unit: 'pt', format: 'letter' });
  multiPageDoc.text('Acme Office Supplies Inc. — Page 1', 50, 60);
  for (let p = 2; p <= RULES.maxPdfPages + 1; p++) {
    multiPageDoc.addPage('letter', 'portrait');
    multiPageDoc.text(`Page ${p}`, 50, 60);
  }
  const tooManyPagesFile = new File([multiPageDoc.output('blob')], '26_page_invoice.pdf', { type: 'application/pdf' });
  const pageLimitRun = await runPipeline(tooManyPagesFile, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(pageLimitRun.output?.decision, 'HOLD');
  assert.ok(pageLimitRun.output?.reasons.some((r) => r.code === 'PDF_PAGE_LIMIT_EXCEEDED'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  // 3. Extracted text character limit -> throws PdfExtractionError('PDF_TEXT_LIMIT_EXCEEDED')
  const sampleDoc = makePdfFile(['Acme Office Supplies Inc.', 'Invoice Number: INV-CHAR-LIMIT', 'Total Due: $100.00 USD']);
  const sampleDocBuf = await sampleDoc.arrayBuffer();
  await assert.rejects(
    () => extractPdfText(sampleDocBuf, { maxChars: 10 }),
    (err: { code?: string }) => err.code === 'PDF_TEXT_LIMIT_EXCEEDED',
  );

  // 4. Aborted run via AbortController -> HOLD (RUN_CANCELLED), $0 PO change
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  const cancelledRun = await runPipeline(sampleDoc, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    signal: abortCtrl.signal,
    onUpdate: () => {},
  });
  assert.equal(cancelledRun.output?.decision, 'HOLD');
  assert.ok(cancelledRun.output?.reasons.some((r) => r.code === 'RUN_CANCELLED'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);

  store.reset({ force: true });
});

test('Hardening Area 6: Possible duplicate audited resolution (CONFIRM_DISTINCT_INVOICE), sequential & cross-tab $3,000 + $2,500 vs $4,536 PO-4501 invariant, and cross-tab storage deletion', async () => {
  store.reset({ force: true });

  // 1. Possible duplicate (same vendor V-1001, same amount $1,000, different invoice number within 45 days) -> REVIEW (POSSIBLE_DUPLICATE)
  const firstDistinctPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-DIST-101',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Monthly copy paper delivery   20   $50.00   $1,000.00',
      'Subtotal: $1,000.00',
      'Total Due: $1,000.00 USD',
    ],
    'acme_dist_101.pdf',
  );
  const firstDistRun = await runPipeline(firstDistinctPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW,
    onUpdate: () => {},
  });
  assert.equal(firstDistRun.output?.decision, 'APPROVED');
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 1000);

  // Second invoice from Acme for the same $1,000.00 amount with a distinct invoice number INV-DIST-102 -> REVIEW (POSSIBLE_DUPLICATE)
  const secondDistinctPdf = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-DIST-102',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Second copy paper delivery   20   $50.00   $1,000.00',
      'Subtotal: $1,000.00',
      'Total Due: $1,000.00 USD',
    ],
    'acme_dist_102.pdf',
  );
  const secondDistRun = await runPipeline(secondDistinctPdf, {
    stepDelayMs: 0,
    source: 'upload',
    now: FIXED_NOW + 1000,
    onUpdate: () => {},
  });
  assert.equal(secondDistRun.output?.decision, 'REVIEW');
  assert.ok(secondDistRun.output?.reasons.some((r) => r.code === 'POSSIBLE_DUPLICATE'));
  assert.equal(secondDistRun.output?.approvableIfDuplicateConfirmed, true);
  assert.equal(store.canApproveRun(secondDistRun.id).allowed, true);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 1000);

  // Confirming distinct invoice via CONFIRM_DISTINCT_INVOICE requires a non-empty reviewer note
  const emptyNoteConfirm = store.reviewRun(secondDistRun.id, {
    action: 'CONFIRM_DISTINCT_INVOICE',
    reason: '   ',
    now: FIXED_NOW + 2000,
  });
  assert.equal(emptyNoteConfirm.ok, false);

  const validDupConfirm = store.reviewRun(secondDistRun.id, {
    action: 'CONFIRM_DISTINCT_INVOICE',
    reason: 'Verified with receiving dock that INV-DIST-102 is a separate November delivery.',
    reviewer: 'AP Lead',
    now: FIXED_NOW + 3000,
  });
  assert.equal(validDupConfirm.ok, true);
  assert.equal(validDupConfirm.run?.output?.decision, 'APPROVED');
  assert.ok(validDupConfirm.run?.output?.reasons.some((r) => r.code === 'POSSIBLE_DUPLICATE_RESOLVED'));
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 2000);

  // 2. Repeatable sequential & concurrent $3,000 + $2,500 against $4,536 (PO-4501):
  // Exactly one approves ($3,000), the second holds (CUMULATIVE_OVERBILL), zero runs are lost, and final billedToDate is $3,000
  store.reset({ force: true });
  const pdf3000 = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-SEQ-3000',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Task chairs batch A   10   $300.00   $3,000.00',
      'Subtotal: $3,000.00',
      'Total Due: $3,000.00 USD',
    ],
    'acme_3000.pdf',
  );
  const pdf2500 = makePdfFile(
    [
      'Acme Office Supplies Inc.',
      'Invoice Number: INV-SEQ-2500',
      `Invoice Date: ${FIXED_DATE_STR}`,
      'PO Number: PO-4501',
      'Task chairs batch B   10   $250.00   $2,500.00',
      'Subtotal: $2,500.00',
      'Total Due: $2,500.00 USD',
    ],
    'acme_2500.pdf',
  );

  const [seqA, seqB] = await Promise.all([
    runPipeline(pdf3000, { stepDelayMs: 2, source: 'upload', now: FIXED_NOW, onUpdate: () => {} }),
    runPipeline(pdf2500, { stepDelayMs: 2, source: 'upload', now: FIXED_NOW + 10, onUpdate: () => {} }),
  ]);
  const outcomes = [seqA.output?.decision, seqB.output?.decision].sort();
  assert.deepEqual(outcomes, ['APPROVED', 'HOLD']);
  assert.equal(store.get().runs.length, 2); // zero lost runs
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 3000);

  // 3. Cross-tab storage deletion (e.newValue === null) resets state cleanly with a storage warning
  const handledDelete = store.handleStorageEvent({ key: 'zamp-ap-agent-v1', newValue: null });
  assert.equal(handledDelete, true);
  assert.equal(store.get().runs.length, 0);
  assert.equal(store.get().pos.find((p) => p.poNumber === 'PO-4501')?.billedToDate, 0);
  assert.ok(store.get().storageWarning?.includes('cleared in another tab'));

  store.reset({ force: true });
});





