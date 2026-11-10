import { SectionLabel, DecisionBadge } from '../components/ui';
import { RULES, fmtMoney } from '../lib/referenceData';
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react';

export function Approach({
  onOpenWorkbench,
  onOpenScenarios,
}: {
  onOpenWorkbench?: () => void;
  onOpenScenarios?: () => void;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left Sticky Editorial Table of Contents (Desktop) */}
      <aside className="hidden lg:block lg:col-span-3 lg:sticky lg:top-6 space-y-4">
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-4 space-y-3.5">
          <SectionLabel>Case Study Contents</SectionLabel>
          <nav aria-label="Case study sections" className="space-y-1.5 text-[13.5px]">
            <a href="#cs-context" className="block py-1 text-[#59625D] hover:text-[#202725]">
              1. Problem &amp; operational context
            </a>
            <a href="#cs-pipeline" className="block py-1 text-[#59625D] hover:text-[#202725]">
              2. 9-stage deterministic pipeline
            </a>
            <a href="#cs-controls" className="block py-1 text-[#59625D] hover:text-[#202725]">
              3. Financial &amp; reconciliation rules
            </a>
            <a href="#cs-edge-cases" className="block py-1 text-[#59625D] hover:text-[#202725]">
              4. Four core edge cases
            </a>
            <a href="#cs-scope" className="block py-1 text-[#59625D] hover:text-[#202725]">
              5. Prototype scope &amp; limitations
            </a>
            <a href="#cs-walkthrough" className="block py-1 text-[#59625D] hover:text-[#202725]">
              6. Running the live demo
            </a>
          </nav>

          <div className="pt-3.5 border-t border-[#DDE1DB] space-y-2">
            {onOpenWorkbench && (
              <button
                type="button"
                onClick={onOpenWorkbench}
                className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-3 text-[13.5px] font-semibold text-white transition-colors cursor-pointer"
              >
                <span>Open Workbench</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            {onOpenScenarios && (
              <button
                type="button"
                onClick={onOpenScenarios}
                className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-3 text-[13.5px] font-medium text-[#202725] transition-colors cursor-pointer"
              >
                <span>Browse 7 scenarios</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Continuous Editorial Document Surface */}
      <article className="lg:col-span-9 rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 sm:p-8 lg:p-10 space-y-10">
        {/* Document Header */}
        <header className="space-y-4">
          <SectionLabel>Zamp AI Solutions Analyst Case Study · Problem Statement 1</SectionLabel>
          <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-[-0.015em] leading-[1.25] text-[#202725] max-w-[62ch]">
            Invoice processing: from PDF to explainable financial decision
          </h1>
          <p className="type-editorial text-[#59625D]">
            In accounts payable operations, extracting text from an invoice PDF is only the first step. The operational risk lies in what happens next: catching arithmetic discrepancies, blocking unapproved suppliers, detecting reformatted duplicate resubmissions, and preventing split-shipment invoices from exceeding remaining purchase order capacity.
          </p>

          <div className="pt-5 border-t border-[#DDE1DB] grid grid-cols-1 sm:grid-cols-3 gap-6 text-[13.5px]">
            <div>
              <div className="font-semibold text-[#202725]">Core design principle</div>
              <p className="mt-1 text-[#59625D] leading-relaxed">
                Never guess financial numbers. Halt or route to human review whenever text, identity, or PO authority is unverified.
              </p>
            </div>
            <div className="sm:border-l sm:border-[#DDE1DB] sm:pl-5">
              <div className="font-semibold text-[#202725]">Auditability</div>
              <p className="mt-1 text-[#59625D] leading-relaxed">
                Every field records its source page and snippet; every decision names the exact control rule and responsible owner.
              </p>
            </div>
            <div className="sm:border-l sm:border-[#DDE1DB] sm:pl-5">
              <div className="font-semibold text-[#202725]">Stateful PO ledger</div>
              <p className="mt-1 text-[#59625D] leading-relaxed">
                Approved invoices deduct from remaining PO capacity once; subsequent invoices evaluate against updated balances.
              </p>
            </div>
          </div>
        </header>

        {/* Section 1: Problem & Operational Context */}
        <section id="cs-context" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>01 · Problem &amp; Operational Context</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            Why four distinct decision outcomes exist
          </h2>
          <p className="type-editorial text-[#59625D]">
            Collapsing invoice verification into a binary pass/fail forces AP teams either to rubber-stamp risky edge cases or to manually review every minor freight variance. This engine maps every run to one of four explicit operational states, each with a designated owner:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 max-w-[74ch]">
            <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/55 p-4 space-y-1.5">
              <DecisionBadge decision="APPROVED" size="sm" />
              <div className="text-[13.5px] font-semibold text-[#202725] pt-0.5">
                Owner: AP Automation (Touchless)
              </div>
              <p className="text-[13.5px] text-[#59625D] leading-relaxed">
                Approved supplier, verified line-item and summary math, no duplicate match, explicit (or human-confirmed) open PO, and total within remaining PO balance or policy tolerance.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9]/55 p-4 space-y-1.5">
              <DecisionBadge decision="REVIEW" size="sm" />
              <div className="text-[13.5px] font-semibold text-[#202725] pt-0.5">
                Owner: Budget Owner / AP Ops
              </div>
              <p className="text-[13.5px] text-[#59625D] leading-relaxed">
                Recoverable ambiguity that requires human judgment or data entry: inferred PO confirmation, scanned image-only PDF requiring manual keying, or unverified supplier alias.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E4BBA8] bg-[#FBF1EC]/55 p-4 space-y-1.5">
              <DecisionBadge decision="HOLD" size="sm" />
              <div className="text-[13.5px] font-semibold text-[#202725] pt-0.5">
                Owner: Procurement / Buyer
              </div>
              <p className="text-[13.5px] text-[#59625D] leading-relaxed">
                Hard financial or commercial discrepancy: cumulative billing exceeds remaining PO capacity beyond tolerance, line math does not reconcile, or no matching PO exists.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0]/55 p-4 space-y-1.5">
              <DecisionBadge decision="REJECTED" size="sm" />
              <div className="text-[13.5px] font-semibold text-[#202725] pt-0.5">
                Owner: Vendor Compliance / AP Control
              </div>
              <p className="text-[13.5px] text-[#59625D] leading-relaxed">
                Terminal control block: duplicate invoice already recorded in the ledger, supplier on compliance hold, or non-PDF/corrupt file.
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: 9-Stage Deterministic Pipeline */}
        <section id="cs-pipeline" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>02 · System Architecture</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            The 9-stage deterministic verification pipeline
          </h2>
          <p className="type-editorial text-[#59625D]">
            Every uploaded PDF or generated scenario runs through nine sequential stages in the browser. Short-circuit gates halt downstream stages when a terminal block occurs (for example, a scanned PDF with no text layer stops at Stage 02; a blocked vendor or duplicate stops before PO balance evaluation).
          </p>

          <div className="overflow-x-auto pt-1">
            <table className="w-full text-[13.5px] border-collapse border border-[#DDE1DB]">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB] text-[12.5px]">
                  <th className="py-2.5 px-3.5 text-left font-medium w-20">Stage</th>
                  <th className="py-2.5 px-3.5 text-left font-medium w-44">Control name</th>
                  <th className="py-2.5 px-3.5 text-left font-medium">Deterministic verification &amp; short-circuit behavior</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">01</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Ingest</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Verifies <code className="font-mono text-[12.5px]">%PDF-</code> header, enforces 15 MB size limit, and computes SHA-256 file digest.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">02</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Read Document</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Extracts page-level text via <code className="font-mono text-[12.5px]">pdf.js</code> with bounded limits (≤ {RULES.maxPdfPages} pages, ≤ {(RULES.maxExtractedChars / 1000).toFixed(0)}k chars, {(RULES.maxParseDurationMs / 1000).toFixed(0)}s timeout, encrypted PDF rejection). If total text is &lt; {RULES.minTextChars} chars, halts automated extraction and routes to Manual Data Keying (<code className="font-mono text-[12.5px]">SCANNED_NO_TEXT</code>).
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">03</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Extract Fields</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Classifies document type (<code className="font-mono text-[12.5px]">PAYABLE_INVOICE</code> vs. <code className="font-mono text-[12.5px]">CREDIT_NOTE</code>, <code className="font-mono text-[12.5px]">PRO_FORMA</code>, <code className="font-mono text-[12.5px]">STATEMENT</code>, <code className="font-mono text-[12.5px]">QUOTATION</code>), collects all candidate values for authoritative fields to detect conflicts, and extracts contextual currency evidence.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">04</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Validate</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Blocks non-payable document types (<code className="font-mono text-[12.5px]">NON_PAYABLE_DOCUMENT</code>) and conflicting field candidates (<code className="font-mono text-[12.5px]">CONFLICTING_*</code>), enforces strict monetary formatting (<code className="font-mono text-[12.5px]">parseMoneyStrict</code>), USD settlement verification, and integer-cent arithmetic (<code className="font-mono text-[12.5px]">qty × unitPrice = amount</code> and <code className="font-mono text-[12.5px]">subtotal + tax = total</code> within ±$0.0{RULES.mathRoundingToleranceCents}).
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">05</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Vendor Check</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Matches against <code className="font-mono text-[12.5px]">VENDORS</code> master data. Exact legal name / curated alias passes; substring candidates require human confirmation; blocked suppliers immediately reject.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">06</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Duplicate Check</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Canonicalizes invoice numbers (<code className="font-mono text-[12.5px]">normalizeInvoiceNo</code>: <code className="font-mono text-[12.5px]">INV-NW 88213</code> → <code className="font-mono text-[12.5px]">NW88213</code>) and checks supplier + amount fingerprints against the ledger. Possible duplicates can be resolved via audited distinct-invoice attestation.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">07</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">PO Match</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Validates explicit PO numbers (blocking multi-PO ambiguity rather than silently picking the first PO) or scores open supplier POs by amount fit + scope keyword overlap when no PO is stated.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">08</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Amount &amp; Tolerance</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Evaluates <code className="font-mono text-[12.5px]">remainingBefore = amount - billedToDate</code> and applies tolerance <code className="font-mono text-[12.5px]">min(2% of remaining, $500)</code>.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3.5 font-mono text-[13px] font-semibold text-[#214E50]">09</td>
                  <td className="py-3 px-3.5 font-semibold text-[#202725]">Decision</td>
                  <td className="py-3 px-3.5 text-[#59625D] leading-relaxed">
                    Produces the explainable decision, assigns the responsible owner, and (only if <code className="font-mono text-[12.5px]">APPROVED</code>) commits the invoice amount to the PO balance and ledger under a workspace mutex.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 3: Financial & Reconciliation Rules (Unboxed, Hairline-Divided) */}
        <section id="cs-controls" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>03 · Financial Controls &amp; Reconciliation Rules</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            Deterministic thresholds &amp; policy safeguards
          </h2>

          <dl className="divide-y divide-[#DDE1DB] border-t border-b border-[#DDE1DB] max-w-[68ch]">
            <div className="py-4 space-y-1">
              <dt className="text-[15px] font-semibold text-[#202725]">
                Cumulative PO capacity &amp; tolerance
              </dt>
              <dd className="text-[15px] leading-[1.6] text-[#59625D]">
                An invoice is compared against <code className="font-mono text-[13.5px] text-[#202725]">remainingBefore = amount - billedToDate</code>, never against the original PO ceiling in isolation. Overbilling tolerance is <code className="font-mono text-[13.5px] text-[#202725]">min(2% of remainingBefore, {fmtMoney(RULES.priceToleranceAbs)})</code>, and line/summary math is checked in integer cents with a <code className="font-mono text-[13.5px] text-[#202725]">±$0.0{RULES.mathRoundingToleranceCents}</code> rounding allowance.
              </dd>
            </div>

            <div className="py-4 space-y-1">
              <dt className="text-[15px] font-semibold text-[#202725]">
                Document-type &amp; field-conflict guards
              </dt>
              <dd className="text-[15px] leading-[1.6] text-[#59625D]">
                Credit notes, pro forma invoices, statements, quotations, and purchase orders are classified from header context and blocked from positive PO commitment (<code className="font-mono text-[13.5px] text-[#202725]">NON_PAYABLE_DOCUMENT</code>). If a PDF states two distinct <code className="font-mono text-[13.5px] text-[#202725]">Invoice No</code>, <code className="font-mono text-[13.5px] text-[#202725]">PO Number</code>, <code className="font-mono text-[13.5px] text-[#202725]">Total Due</code>, or <code className="font-mono text-[13.5px] text-[#202725]">Invoice Date</code> values, the engine collects all candidates and routes to <code className="font-mono text-[13.5px] text-[#202725]">REVIEW</code> rather than silently trusting the first match.
              </dd>
            </div>

            <div className="py-4 space-y-1">
              <dt className="text-[15px] font-semibold text-[#202725]">
                Canonical duplicate fingerprinting
              </dt>
              <dd className="text-[15px] leading-[1.6] text-[#59625D]">
                <code className="font-mono text-[13.5px] text-[#202725]">normalizeInvoiceNo</code> strips whitespace, punctuation, and presentation prefixes (<code className="font-mono text-[13.5px] text-[#202725]">INV-</code>, <code className="font-mono text-[13.5px] text-[#202725]">INVOICE #</code>) while preserving genuine words like <code className="font-mono text-[13.5px] text-[#202725]">INVENTORY-01</code>. Re-evaluating an existing run via Field Correction updates that run’s revision in place without self-colliding as a duplicate.
              </dd>
            </div>

            <div className="py-4 space-y-1">
              <dt className="text-[15px] font-semibold text-[#202725]">
                Strict money &amp; contextual currency guardrails
              </dt>
              <dd className="text-[15px] leading-[1.6] text-[#59625D]">
                <code className="font-mono text-[13.5px] text-[#202725]">parseMoneyStrict</code> flags malformed grouping or decimal separators (<code className="font-mono text-[13.5px] text-[#202725]">MALFORMED_MONEY_FORMAT</code>). Currency detection inspects authoritative currency fields and amount-adjacent lines (ignoring identifier prefixes like <code className="font-mono text-[13.5px] text-[#202725]">AUD-1001</code>) while holding foreign, mixed, or bare ambiguous <code className="font-mono text-[13.5px] text-[#202725]">$</code> documents (<code className="font-mono text-[13.5px] text-[#202725]">AMBIGUOUS_DOLLAR</code>).
              </dd>
            </div>
          </dl>
        </section>

        {/* Section 4: Four Core Case-Study Edge Cases */}
        <section id="cs-edge-cases" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>04 · Four Deliberate Edge Cases</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            Risk, control, and outcome breakdown
          </h2>

          <div className="divide-y divide-[#DDE1DB] border-t border-b border-[#DDE1DB] max-w-[68ch]">
            <div className="py-5 space-y-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h3 className="font-semibold text-[15.5px] text-[#202725]">
                  Edge Case 1: Missing PO reference — Brightline IT Services (BL-30177 · $18,920.00)
                </h3>
                <DecisionBadge decision="REVIEW" size="sm" />
              </div>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Risk:</strong> Supplier has two open POs (<code className="font-mono text-[13.5px]">PO-4503</code> for $18,920 laptop refresh and <code className="font-mono text-[13.5px]">PO-4507</code> for $9,000 helpdesk retainer). Guessing the wrong PO corrupts department budgets.
              </p>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Control &amp; outcome:</strong> Stage 07 scores both POs on amount proximity and keyword overlap (<code className="font-mono text-[13.5px]">laptop</code>, <code className="font-mono text-[13.5px]">refresh</code>, <code className="font-mono text-[13.5px]">imaging</code>), selects <code className="font-mono text-[13.5px]">PO-4503</code>, and routes to <code className="font-mono text-[13.5px]">REVIEW</code> so Dana Ortiz (IT) can confirm <code className="font-mono text-[13.5px]">PO-4503</code> with an audit note.
              </p>
            </div>

            <div className="py-5 space-y-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h3 className="font-semibold text-[15.5px] text-[#202725]">
                  Edge Case 2: Split-shipment PO overbilling — Global Steel Corp. (GS-7802 · $25,000.00)
                </h3>
                <DecisionBadge decision="HOLD" size="sm" />
              </div>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Risk:</strong> <code className="font-mono text-[13.5px]">PO-4504</code> authorizes $50,000.00, and Shipment 1 (<code className="font-mono text-[13.5px]">GS-7781</code> for $30,000.00) was already approved. Shipment 2 bills $25,000.00—which looks valid against $50,000 in isolation but brings cumulative billing to $55,000.00.
              </p>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Control &amp; outcome:</strong> Stage 08 checks remaining capacity ($20,000.00) plus tolerance ($400.00) and places the invoice <code className="font-mono text-[13.5px]">ON HOLD</code> ($4,600.00 over allowable ceiling).
              </p>
            </div>

            <div className="py-5 space-y-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h3 className="font-semibold text-[15.5px] text-[#202725]">
                  Edge Case 3: Reformatted duplicate resubmission — Northwind Logistics (NW 88213 · $9,800.00)
                </h3>
                <DecisionBadge decision="REJECTED" size="sm" />
              </div>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Risk:</strong> Vendor sends a "SECOND NOTICE" reminder where <code className="font-mono text-[13.5px]">NW-88213</code> is formatted with a space (<code className="font-mono text-[13.5px]">NW 88213</code>) and a new billing date. Naive exact-string matching fails.
              </p>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Control &amp; outcome:</strong> Stage 06 normalizes both identifiers to <code className="font-mono text-[13.5px]">NW88213</code>, matches the historical ledger record processed on 2026-02-28, and immediately <code className="font-mono text-[13.5px]">REJECTS</code> the duplicate.
              </p>
            </div>

            <div className="py-5 space-y-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h3 className="font-semibold text-[15.5px] text-[#202725]">
                  Edge Case 4: Scanned paper invoice without text layer — Coastal Catering Co. (coastal_scan_0007.pdf)
                </h3>
                <DecisionBadge decision="REVIEW" size="sm" />
              </div>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Risk:</strong> A rasterized phone scan PDF contains 0 extractable characters. Fabricating or guessing amounts would violate financial controls.
              </p>
              <p className="text-[15px] leading-[1.6] text-[#59625D]">
                <strong className="font-semibold text-[#202725]">Control &amp; outcome:</strong> Stage 02 detects 0 readable characters, halts before Stage 03, and routes the invoice to <strong className="font-medium text-[#202725]">Manual Data Keying</strong> alongside the rendered PDF image so an operator can key the fields and run Stages 04–09 deterministically.
              </p>
            </div>
          </div>
        </section>

        {/* Section 5: Prototype Scope & Honest Limitations */}
        <section id="cs-scope" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>05 · Prototype Scope &amp; Honest Limitations</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            What is real vs. what is out of scope in this browser prototype
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-[14px] max-w-[74ch]">
            <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/45 p-5 space-y-2.5">
              <div className="font-semibold text-[#1B5E3A] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Implemented &amp; real in this prototype</span>
              </div>
              <ul className="list-disc pl-5 space-y-1.5 text-[#202725] leading-relaxed">
                <li>Real client-side PDF parsing and canvas rendering via <code className="font-mono text-[13px]">pdf.js</code> plus SHA-256 file fingerprinting.</li>
                <li>Real vector and rasterized PDF generation via <code className="font-mono text-[13px]">jsPDF</code> for all 7 sample scenarios.</li>
                <li>Deterministic 9-stage control engine with 28 automated unit tests covering arithmetic, dates, currencies, aliases, duplicates, and PO balances.</li>
                <li>Isolated <code className="font-mono text-[13px]">Primary Workbench</code> and <code className="font-mono text-[13px]">Suite Sandbox</code> workspaces persisted in <code className="font-mono text-[13px]">localStorage</code>.</li>
              </ul>
            </div>

            <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9]/45 p-5 space-y-2.5">
              <div className="font-semibold text-[#8A5300] flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Explicitly out of scope (production roadmap)</span>
              </div>
              <ul className="list-disc pl-5 space-y-1.5 text-[#202725] leading-relaxed">
                <li><strong>No bundled OCR service:</strong> Image-only scans route to Manual Data Keying rather than calling a cloud OCR API.</li>
                <li><strong>Header-level PO balance matching:</strong> Evaluates cumulative dollar balances rather than multi-line goods-receipt (3-way GRN) quantity matching.</li>
                <li><strong>Browser-local persistence only:</strong> Approved runs update the browser-local demo ledger; no live ERP (NetSuite/SAP) or ACH bank disbursement is triggered.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Section 6: Guide to Running the Live Demonstration */}
        <section id="cs-walkthrough" className="pt-8 border-t border-[#DDE1DB] space-y-4">
          <SectionLabel>06 · Live Demonstration Guide</SectionLabel>
          <h2 className="text-[19px] font-semibold text-[#202725]">
            Recommended 2-minute evaluation flow
          </h2>
          <ol className="list-decimal pl-5 space-y-2.5 type-editorial text-[#59625D]">
            <li>
              Open <strong className="font-semibold text-[#202725]">Scenario library</strong> and click <strong className="font-semibold text-[#202725]">Run All 7 in Suite Sandbox</strong> to watch all 7 scenarios execute in an isolated sandbox without touching your Primary Workbench.
            </li>
            <li>
              Select <strong className="font-semibold text-[#202725]">02 · Missing PO reference (BL-30177)</strong> in the Workbench, enter a reviewer confirmation note, and click <strong className="font-semibold text-[#202725]">Confirm PO-4503 &amp; Approve</strong> to see the PO balance update and audit resolution recorded in the trail.
            </li>
            <li>
              Select <strong className="font-semibold text-[#202725]">05 · Scanned paper invoice (coastal_scan_0007.pdf)</strong>, open <strong className="font-semibold text-[#202725]">Manual Data Keying</strong>, click <strong className="font-semibold text-[#202725]">Autofill Scan Values (CC-2291 · Requires Reviewer Verification)</strong>, check the source verification attestation after inspecting the rendered scan, enter an audit note, and click <strong className="font-semibold text-[#202725]">Apply &amp; Revalidate Controls</strong> to see deterministic re-evaluation approve the keyed invoice.
            </li>
            <li>
              Switch to <strong className="font-semibold text-[#202725]">Invoice history</strong> or <strong className="font-semibold text-[#202725]">Reference data</strong> to inspect the updated PO balances, canonical duplicate keys, and CSV/JSON audit exports.
            </li>
          </ol>
        </section>
      </article>
    </div>
  );
}
