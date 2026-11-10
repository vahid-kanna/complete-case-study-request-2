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
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-4 space-y-3">
          <SectionLabel>Case Study Contents</SectionLabel>
          <nav aria-label="Case study sections" className="space-y-1.5 text-xs">
            <a href="#cs-context" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              1. Problem &amp; Operational Context
            </a>
            <a href="#cs-pipeline" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              2. 9-Stage Deterministic Pipeline
            </a>
            <a href="#cs-controls" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              3. Financial &amp; Reconciliation Rules
            </a>
            <a href="#cs-edge-cases" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              4. Four Core Edge Cases
            </a>
            <a href="#cs-scope" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              5. Prototype Scope &amp; Limitations
            </a>
            <a href="#cs-walkthrough" className="block py-1 font-medium text-[#202725] hover:text-[#214E50]">
              6. Running the Live Demo
            </a>
          </nav>

          <div className="pt-3 border-t border-[#DDE1DB] space-y-2">
            {onOpenWorkbench && (
              <button
                type="button"
                onClick={onOpenWorkbench}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-3 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <span>Open Workbench</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            {onOpenScenarios && (
              <button
                type="button"
                onClick={onOpenScenarios}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-[5px] border border-[#C5CBC3] bg-[#F9F9F6] hover:bg-[#EEEFEA] px-3 py-2 text-xs font-semibold text-[#202725] transition-colors cursor-pointer"
              >
                <span>Browse 7 Scenarios</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Technical Editorial Column */}
      <article className="lg:col-span-9 space-y-8 max-w-4xl">
        {/* Header */}
        <header className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6">
          <SectionLabel>Zamp AI Solutions Analyst Case Study · Problem Statement 1</SectionLabel>
          <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#202725]">
            Invoice Processing: From PDF to Explainable Financial Decision
          </h1>
          <p className="mt-2.5 text-sm sm:text-[15px] text-[#59625D] leading-relaxed">
            In accounts payable operations, extracting text from an invoice PDF is only the first step. The operational risk lies in what happens next: catching arithmetic discrepancies, blocking unapproved suppliers, detecting reformatted duplicate resubmissions, and preventing split-shipment invoices from exceeding remaining purchase order capacity.
          </p>
          <div className="mt-4 pt-4 border-t border-[#DDE1DB] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <div className="font-semibold text-[#202725]">Core Design Principle</div>
              <p className="mt-0.5 text-[#59625D]">
                Never guess financial numbers. Halt or route to human review whenever text, identity, or PO authority is unverified.
              </p>
            </div>
            <div>
              <div className="font-semibold text-[#202725]">Auditability</div>
              <p className="mt-0.5 text-[#59625D]">
                Every field records its source page and snippet; every decision names the exact control rule and responsible owner.
              </p>
            </div>
            <div>
              <div className="font-semibold text-[#202725]">Stateful PO Ledger</div>
              <p className="mt-0.5 text-[#59625D]">
                Approved invoices deduct from remaining PO capacity once; subsequent invoices evaluate against updated balances.
              </p>
            </div>
          </div>
        </header>

        {/* Section 1: Problem & Operational Context */}
        <section id="cs-context" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>01 · Problem &amp; Operational Context</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            Why Four Distinct Decision Outcomes Exist
          </h2>
          <p className="text-sm text-[#59625D] leading-relaxed">
            Collapsing invoice verification into a binary pass/fail forces AP teams either to rubber-stamp risky edge cases or to manually review every minor freight variance. This engine maps every run to one of four explicit operational states, each with a designated owner:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/55 p-3.5 space-y-1.5">
              <DecisionBadge decision="APPROVED" size="sm" />
              <div className="text-xs font-semibold text-[#202725]">Owner: AP Automation (Touchless)</div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                Approved supplier, verified line-item and summary math, no duplicate match, explicit (or human-confirmed) open PO, and total within remaining PO balance or policy tolerance.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9]/55 p-3.5 space-y-1.5">
              <DecisionBadge decision="REVIEW" size="sm" />
              <div className="text-xs font-semibold text-[#202725]">Owner: Budget Owner / AP Ops</div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                Recoverable ambiguity that requires human judgment or data entry: inferred PO confirmation, scanned image-only PDF requiring manual keying, or unverified supplier alias.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E4BBA8] bg-[#FBF1EC]/55 p-3.5 space-y-1.5">
              <DecisionBadge decision="HOLD" size="sm" />
              <div className="text-xs font-semibold text-[#202725]">Owner: Procurement / Buyer</div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                Hard financial or commercial discrepancy: cumulative billing exceeds remaining PO capacity beyond tolerance, line math does not reconcile, or no matching PO exists.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0]/55 p-3.5 space-y-1.5">
              <DecisionBadge decision="REJECTED" size="sm" />
              <div className="text-xs font-semibold text-[#202725]">Owner: Vendor Compliance / AP Control</div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                Terminal control block: duplicate invoice already recorded in the ledger, supplier on compliance hold, or non-PDF/corrupt file.
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: 9-Stage Deterministic Pipeline */}
        <section id="cs-pipeline" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>02 · System Architecture</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            The 9-Stage Deterministic Verification Pipeline
          </h2>
          <p className="text-sm text-[#59625D] leading-relaxed">
            Every uploaded PDF or generated scenario runs through nine sequential stages in the browser. Short-circuit gates halt downstream stages when a terminal block occurs (for example, a scanned PDF with no text layer stops at Stage 02; a blocked vendor or duplicate stops before PO balance evaluation).
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse border border-[#DDE1DB]">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="py-2 px-3 text-left font-semibold w-20">Stage</th>
                  <th className="py-2 px-3 text-left font-semibold w-44">Control Name</th>
                  <th className="py-2 px-3 text-left font-semibold">Deterministic Verification &amp; Short-Circuit Behavior</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">01</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Ingest</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Verifies <code className="font-mono">%PDF-</code> header, enforces 15 MB size limit, and computes SHA-256 file digest.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">02</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Read Document</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Extracts page-level text via <code className="font-mono">pdf.js</code>. If total text is &lt; {RULES.minTextChars} chars, halts automated extraction and routes to Manual Data Keying (<code className="font-mono">SCANNED_NO_TEXT</code>). Also flags individual unreadable pages.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">03</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Extract Fields</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Parses supplier header (ignoring Bill To / Ship To blocks), invoice number, dates, PO reference, currency tokens, line items, and summary totals with page provenance.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">04</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Validate</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Enforces strict monetary formatting (<code className="font-mono">parseMoneyStrict</code>), calendar validity, currency consistency (USD only for auto-approval), <code className="font-mono">qty × unitPrice = amount</code>, and <code className="font-mono">subtotal + tax = total</code>.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">05</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Vendor Check</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Matches against <code className="font-mono">VENDORS</code> master data. Exact legal name / curated alias passes; substring candidates require human confirmation; blocked suppliers immediately reject.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">06</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Duplicate Check</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Canonicalizes invoice numbers (<code className="font-mono">normalizeInvoiceNo</code>: <code className="font-mono">INV-NW 88213</code> → <code className="font-mono">NW88213</code>) and checks supplier + amount fingerprints against the ledger.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">07</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">PO Match</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Validates explicit PO numbers (including supplier ownership and open status) or scores open supplier POs by amount fit + scope keyword overlap when no PO is stated.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">08</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Amount &amp; Tolerance</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Evaluates <code className="font-mono">remainingBefore = amount - billedToDate</code> and applies tolerance <code className="font-mono">min(2% of remaining, $500)</code>.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#214E50]">09</td>
                  <td className="py-2.5 px-3 font-semibold text-[#202725]">Decision</td>
                  <td className="py-2.5 px-3 text-[#59625D]">
                    Produces the explainable decision, assigns the responsible owner, and (only if <code className="font-mono">APPROVED</code>) commits the invoice amount to the PO balance and ledger under a workspace mutex.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 3: Financial & Reconciliation Rules */}
        <section id="cs-controls" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>03 · Financial Controls &amp; Reconciliation Rules</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            Deterministic Thresholds &amp; Policy Safeguards
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-4 space-y-1.5">
              <div className="font-semibold text-[#202725]">Cumulative PO Capacity &amp; Tolerance</div>
              <p className="text-[#59625D] leading-relaxed">
                An invoice is compared against <code className="font-mono">remainingBefore = amount - billedToDate</code>, never against the original PO ceiling in isolation. Overbilling tolerance is <code className="font-mono">min(2% of remainingBefore, {fmtMoney(RULES.priceToleranceAbs)})</code>.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-4 space-y-1.5">
              <div className="font-semibold text-[#202725]">Inferred PO Confirmation Policy</div>
              <p className="text-[#59625D] leading-relaxed">
                When an invoice omits a PO number, Stage 07 may infer a candidate PO if the top candidate scores ≥ {Math.round(RULES.poInferenceMinScore * 100)}% with a ≥ {Math.round(RULES.poInferenceMinMargin * 100)}% margin over runner-up POs. Even when math and balance pass, inferred POs route to <code className="font-mono">REVIEW</code> until a reviewer confirms the PO with an audit note.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-4 space-y-1.5">
              <div className="font-semibold text-[#202725]">Canonical Duplicate Fingerprinting</div>
              <p className="text-[#59625D] leading-relaxed">
                <code className="font-mono">normalizeInvoiceNo</code> strips whitespace, punctuation, and presentation prefixes (<code className="font-mono">INV-</code>, <code className="font-mono">INVOICE #</code>) while preserving genuine words like <code className="font-mono">INVENTORY-01</code>. Re-evaluating an existing run via Field Correction updates that run’s revision in place without self-colliding as a duplicate.
              </p>
            </div>

            <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-4 space-y-1.5">
              <div className="font-semibold text-[#202725]">Strict Money &amp; Currency Guardrails</div>
              <p className="text-[#59625D] leading-relaxed">
                <code className="font-mono">parseMoneyStrict</code> flags malformed grouping or decimal separators (<code className="font-mono">MALFORMED_MONEY_FORMAT</code>) instead of silently stripping digits. Foreign, missing, or mixed currencies route to human review and are excluded from USD ledger totals.
              </p>
            </div>
          </div>
        </section>

        {/* Section 4: Four Core Case-Study Edge Cases */}
        <section id="cs-edge-cases" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>04 · Four Deliberate Edge Cases</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            Risk → Control → Outcome Breakdown
          </h2>

          <div className="divide-y divide-[#DDE1DB] border border-[#DDE1DB] rounded-[5px]">
            <div className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-sm text-[#202725]">
                  Edge Case 1: Missing PO Reference — Brightline IT Services (BL-30177 · $18,920.00)
                </span>
                <DecisionBadge decision="REVIEW" size="sm" />
              </div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                <strong>Risk:</strong> Supplier has two open POs (<code className="font-mono">PO-4503</code> for $18,920 laptop refresh and <code className="font-mono">PO-4507</code> for $9,000 helpdesk retainer). Guessing the wrong PO corrupts department budgets. <br />
                <strong>Control &amp; Outcome:</strong> Stage 07 scores both POs on amount proximity and keyword overlap (<code className="font-mono">laptop</code>, <code className="font-mono">refresh</code>, <code className="font-mono">imaging</code>), selects <code className="font-mono">PO-4503</code>, and routes to <code className="font-mono">REVIEW</code> so Dana Ortiz (IT) can confirm <code className="font-mono">PO-4503</code> in one click with an audit note.
              </p>
            </div>

            <div className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-sm text-[#202725]">
                  Edge Case 2: Split-Shipment PO Overbilling — Global Steel Corp. (GS-7802 · $25,000.00)
                </span>
                <DecisionBadge decision="HOLD" size="sm" />
              </div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                <strong>Risk:</strong> <code className="font-mono">PO-4504</code> authorizes $50,000.00, and Shipment 1 (<code className="font-mono">GS-7781</code> for $30,000.00) was already approved. Shipment 2 bills $25,000.00—which looks valid against $50,000 in isolation but brings cumulative billing to $55,000.00. <br />
                <strong>Control &amp; Outcome:</strong> Stage 08 checks remaining capacity ($20,000.00) plus tolerance ($400.00) and places the invoice <code className="font-mono">ON HOLD</code> ($4,600.00 over allowable ceiling).
              </p>
            </div>

            <div className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-sm text-[#202725]">
                  Edge Case 3: Reformatted Duplicate Resubmission — Northwind Logistics (NW 88213 · $9,800.00)
                </span>
                <DecisionBadge decision="REJECTED" size="sm" />
              </div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                <strong>Risk:</strong> Vendor sends a "SECOND NOTICE" reminder where <code className="font-mono">NW-88213</code> is formatted with a space (<code className="font-mono">NW 88213</code>) and a new billing date. Naive exact-string matching fails. <br />
                <strong>Control &amp; Outcome:</strong> Stage 06 normalizes both identifiers to <code className="font-mono">NW88213</code>, matches the historical ledger record processed on 2026-02-28, and immediately <code className="font-mono">REJECTS</code> the duplicate.
              </p>
            </div>

            <div className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-sm text-[#202725]">
                  Edge Case 4: Scanned Paper Invoice Without Text Layer — Coastal Catering Co. (coastal_scan_0007.pdf)
                </span>
                <DecisionBadge decision="REVIEW" size="sm" />
              </div>
              <p className="text-xs text-[#59625D] leading-relaxed">
                <strong>Risk:</strong> A rasterized phone scan PDF contains 0 extractable characters. Fabricating or guessing amounts would violate financial controls. <br />
                <strong>Control &amp; Outcome:</strong> Stage 02 detects 0 readable characters, halts before Stage 03, and routes the invoice to <code className="font-mono">Manual Data Keying</code> alongside the rendered PDF image so an operator can key the fields and run Stages 04–09 deterministically.
              </p>
            </div>
          </div>
        </section>

        {/* Section 5: Prototype Scope & Honest Limitations */}
        <section id="cs-scope" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>05 · Prototype Scope &amp; Honest Limitations</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            What Is Real vs. What Is Out of Scope in This Browser Prototype
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/45 p-4 space-y-2">
              <div className="font-semibold text-[#1B5E3A] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Implemented &amp; Real in This Prototype</span>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[#202725] leading-relaxed">
                <li>Real client-side PDF parsing and canvas rendering via <code className="font-mono">pdf.js</code> plus SHA-256 file fingerprinting.</li>
                <li>Real vector and rasterized PDF generation via <code className="font-mono">jsPDF</code> for all 7 sample scenarios.</li>
                <li>Deterministic 9-stage control engine with 28 automated unit tests covering arithmetic, dates, currencies, aliases, duplicates, and PO balances.</li>
                <li>Isolated <code className="font-mono">Primary Workbench</code> and <code className="font-mono">Suite Sandbox</code> workspaces persisted in <code className="font-mono">localStorage</code>.</li>
              </ul>
            </div>

            <div className="rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9]/45 p-4 space-y-2">
              <div className="font-semibold text-[#8A5300] flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Explicitly Out of Scope (Production Roadmap)</span>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[#202725] leading-relaxed">
                <li><strong>No bundled OCR service:</strong> Image-only scans route to Manual Data Keying rather than calling a cloud OCR API.</li>
                <li><strong>Header-level PO balance matching:</strong> Evaluates cumulative dollar balances rather than multi-line goods-receipt (3-way GRN) quantity matching.</li>
                <li><strong>Browser-local persistence only:</strong> Approved runs update the browser-local demo ledger; no live ERP (NetSuite/SAP) or ACH bank disbursement is triggered.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Section 6: Guide to Running the Live Demonstration */}
        <section id="cs-walkthrough" className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-6 space-y-4">
          <SectionLabel>06 · Live Demonstration Guide</SectionLabel>
          <h2 className="font-display text-xl font-bold text-[#202725]">
            Recommended 2-Minute Evaluation Flow
          </h2>
          <ol className="list-decimal pl-5 space-y-2 text-xs sm:text-sm text-[#59625D] leading-relaxed">
            <li>
              Open <strong>Scenario Library</strong> and click <strong>Run All 7 in Suite Sandbox</strong> to watch all 7 scenarios execute in an isolated sandbox without touching your Primary Workbench.
            </li>
            <li>
              Select <strong>02 · Missing PO reference (BL-30177)</strong> in the Workbench, enter a reviewer confirmation note, and click <strong>Confirm PO-4503 &amp; Approve</strong> to see the PO balance update and audit resolution recorded in the trail.
            </li>
            <li>
              Select <strong>05 · Scanned paper invoice (coastal_scan_0007.pdf)</strong>, open <strong>Manual Data Keying</strong>, click <strong>Fill Prepared Demo Values (CC-2291 · $2,850.00)</strong>, and click <strong>Apply &amp; Revalidate Controls</strong> to see deterministic re-evaluation approve the keyed invoice.
            </li>
            <li>
              Switch to <strong>Invoice History</strong> or <strong>Reference Data</strong> to inspect the updated PO balances, canonical duplicate keys, and CSV/JSON audit exports.
            </li>
          </ol>
        </section>
      </article>
    </div>
  );
}
