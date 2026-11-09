import { Ban, CheckCircle2, PauseCircle, UserCheck } from 'lucide-react';
import { Card, DecisionBadge, SectionLabel } from '../components/ui';
import { STAGE_DEFS } from '../lib/engine';
import { RULES, fmtMoney } from '../lib/referenceData';
import type { Decision } from '../lib/types';

const EDGE: { t: string; why: string; how: string; out: Decision }[] = [
  {
    t: 'No PO number: infer it, but never auto-pay a guess',
    why: 'Suppliers frequently write "per our agreement" instead of quoting a PO number. Rejecting these creates unnecessary rework, while auto-paying an unverified guess risks charging the wrong cost center.',
    how: `The engine scores open POs for that supplier using deterministic heuristics: ${Math.round(RULES.poAmountWeight * 100)}% on how well the invoice amount fits the remaining PO balance and ${Math.round(RULES.poKeywordWeight * 100)}% on keyword overlap with the PO scope. It proposes a match only when the top candidate scores at least ${RULES.poInferenceMinScore} and leads the runner-up by at least ${RULES.poInferenceMinMargin}. The invoice is routed to the PO owner for explicit confirmation.`,
    out: 'REVIEW',
  },
  {
    t: 'Split PO: cumulative overbilling',
    why: 'Individual split invoices can look within budget on their own, while their cumulative total exceeds the authorized purchase order.',
    how: 'Every approved invoice increments the matched PO billed-to-date balance in the active workspace. Tolerance is evaluated against the remaining balance rather than face value. The hold message states the exact overage and offers two paths: a PO change order or correcting the invoice to the remaining capacity.',
    out: 'HOLD',
  },
  {
    t: 'Duplicate with different formatting',
    why: '"Second notice" reminders often alter punctuation ("NW-88213", "NW 88213", "INV-NW88213") to slip past exact string checks.',
    how: `Three duplicate checks execute on every run: (1) normalized invoice number (uppercase, punctuation stripped, leading "INV" removed) + supplier across the ledger and active runs; (2) SHA-256 fingerprint of the PDF binary; (3) supplier + dollar amount collision within ${RULES.duplicateWindowDays} days (routed to review).`,
    out: 'REJECTED',
  },
  {
    t: 'Scanned invoice with no text layer (Manual Data Keying)',
    why: 'Image-only PDFs contain no machine-readable text layer. Rather than guessing numbers or fabricating OCR output in the browser, financial controls require explicit operator keying.',
    how: `If the PDF yields fewer than ${RULES.minTextChars} characters of text and contains an embedded raster image, Stage 02 halts before financial evaluation and routes the document to Manual Data Keying (REVIEW). Once an operator keys the fields alongside the live PDF preview, Stages 04–09 execute deterministically.`,
    out: 'REVIEW',
  },
];

const OUTCOMES = [
  { icon: CheckCircle2, c: 'text-emerald-600', t: 'Approved', d: 'Every control passed. Recorded in the workspace ledger and committed against the matched PO balance.' },
  { icon: UserCheck, c: 'text-amber-600', t: 'Needs Review', d: 'Requires a specific operator action (confirming an inferred PO, keying a scanned PDF, or correcting an extraction/math anomaly).' },
  { icon: PauseCircle, c: 'text-orange-600', t: 'On Hold', d: 'Blocked by a procurement rule (over PO capacity, missing/closed PO, unsupported currency, or unapproved supplier).' },
  { icon: Ban, c: 'text-rose-600', t: 'Rejected', d: 'Must not be paid: confirmed duplicate, blocked supplier, corrupt/non-PDF file, or manual rejection.' },
];

export function Approach() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Architecture Overview & Outcome Taxonomy */}
      <Card className="overflow-hidden">
        <div className="p-6">
          <SectionLabel>Problem Statement 1 · Accounts Payable Automation</SectionLabel>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Case Study: Invoice Processing — From PDF to Decision
          </h1>
          <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-slate-600">
            An Accounts Payable team receives supplier invoices as PDFs, locates the matching purchase order, verifies arithmetic and tolerance thresholds, and determines whether to approve, review, hold, or reject. This workbench approves clean invoices touchlessly, blocks non-compliant or duplicate spend immediately, and routes exceptions to the responsible owner with structured field-correction and revalidation controls.
          </p>
        </div>

        <div className="grid border-t border-slate-200/80 bg-slate-50/50 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80">
          {OUTCOMES.map((o) => (
            <div key={o.t} className="p-5">
              <div className="flex items-center gap-2">
                <o.icon className={`h-4 w-4 shrink-0 ${o.c}`} aria-hidden="true" />
                <span className="text-sm font-semibold text-slate-900">{o.t}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{o.d}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Process Map & Business Rules */}
      <div className="grid gap-6 md:grid-cols-[1fr_1fr] items-start">
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-6 py-4">
            <SectionLabel>Execution Architecture</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">9-Stage Control Sequence</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {STAGE_DEFS.map((s, i) => (
              <div key={s.id} className="flex items-start gap-3.5 px-6 py-3">
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-400 mt-0.5">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <div>
                  <div className="text-sm font-semibold text-slate-900">{s.name}</div>
                  <div className="text-xs text-slate-500">{s.description}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-slate-200/80 bg-slate-50/60 px-6 py-3.5 text-xs leading-relaxed text-slate-600">
            <strong className="font-semibold text-slate-900">Fail-fast &amp; severity escalation:</strong> Stages that make downstream financial checks meaningless (non-PDF file, scanned image with no text layer, unknown/blocked supplier, duplicate invoice, or missing/closed PO) halt the pipeline immediately. Non-fatal warnings accumulate, and the highest-severity finding governs the final decision and owner routing.
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-6">
            <SectionLabel>Financial Governance</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Procurement &amp; Tolerance Rules</h2>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600">
              <li>
                <strong className="font-semibold text-slate-900">Dual-Cap Price Tolerance:</strong> {RULES.priceTolerancePct * 100}% of remaining PO balance or {fmtMoney(RULES.priceToleranceAbs)}, <em>whichever is lower</em>. A percentage cap alone would permit a $20,000 overbill on a $1M PO.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Cumulative Balance Control:</strong> Tolerance is evaluated against <code className="font-mono text-xs text-slate-800">po.amount - po.billedToDate</code> so split shipments cannot bypass PO limits.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Internal Arithmetic &amp; Row Integrity:</strong> Verifies <code className="font-mono text-xs text-slate-800">qty × unitPrice = amount</code> on every line item, sum of lines equals subtotal, <code className="font-mono text-xs text-slate-800">subtotal + tax = total</code>, and retains any invalid/unparsed financial rows until genuinely corrected.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Issuer-Isolated Supplier Matching:</strong> Separates supplier/issuer segments from recipient (<code className="font-mono text-xs text-slate-800">Bill To</code> / <code className="font-mono text-xs text-slate-800">Ship To</code>) segments—even on the same line—before matching against the Supplier Master.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Rule Match Scores vs. ML Calibration:</strong> Field match scores reflect deterministic label/pattern provenance (explicit label match vs. fallback pattern) rather than ML probability estimates.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Multi-Tab Browser State Protection:</strong> State is persisted in browser <code className="font-mono text-xs text-slate-800">localStorage</code> and reconciled before every write so concurrent browser tabs cannot double-bill a PO or silently overwrite ledger revisions.
              </li>
            </ul>
          </Card>

          <Card className="p-6">
            <SectionLabel>Operational Scope</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Honest Capability Disclosures &amp; Boundaries</h2>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
              <li>• Invoices arrive as PDF files; the workbench accepts direct drag-and-drop PDF uploads or dynamically generated supplier PDFs.</li>
              <li>• Scanned image-only PDFs are routed to <strong>Manual Data Keying</strong> (no OCR engine is bundled in the client runtime); keyed fields re-run through Stages 04–09 while preserving original extraction and decision snapshots.</li>
              <li>• 2-way matching (Invoice ↔ Purchase Order) in USD; non-USD or mixed-currency invoices are held (`CURRENCY_MISMATCH`) and excluded from USD spend totals.</li>
              <li>• Isolated workspaces (<strong>Primary Workbench</strong> vs. <strong>Suite Sandbox</strong>) ensure running the 7-scenario demonstration batch never overwrites uploaded runs or PO balances in the primary workspace.</li>
            </ul>
          </Card>
        </div>
      </div>

      {/* Edge Cases Matrix */}
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200/80 px-6 py-4">
          <SectionLabel>Deliberate Edge-Case Engineering</SectionLabel>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">Prepared Operational Edge Cases</h2>
        </div>
        <div className="grid divide-y md:grid-cols-2 md:divide-y-0 md:divide-x divide-slate-200/80">
          {EDGE.map((e, i) => (
            <div key={i} className="p-6 border-b border-slate-200/80 last:border-b-0 md:nth-[n+3]:border-t">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-semibold text-slate-900">
                  0{i + 1}. {e.t}
                </div>
                <DecisionBadge d={e.out} />
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
                <strong className="font-semibold text-slate-900">Operational Risk: </strong>
                {e.why}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                <strong className="font-semibold text-slate-900">Control Mechanism: </strong>
                {e.how}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* Hybrid Perception vs. Deterministic Controls */}
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200/80 px-6 py-4">
          <SectionLabel>Architectural Design Principle</SectionLabel>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">
            Decoupling Document Perception (Stages 02–03) from Deterministic Financial Controls (Stages 04–09)
          </h2>
        </div>
        <div className="grid divide-y md:grid-cols-2 md:divide-y-0 md:divide-x divide-slate-200/80">
          <div className="p-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
              Layer 1 · Document Perception Boundary (Stages 01–03)
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Extracts structured fields (`vendorName`, `invoiceNumber`, `poNumber`, `lineItems`, `subtotal`, `tax`, `total`, `currency`) from unstructured PDFs. In this self-contained runtime, `pdf.js` extracts exact glyph coordinates and operator lists with zero external API keys. When a raster scan has no text layer (`&lt; {RULES.minTextChars} chars`), Stage 02 halts and opens side-by-side <strong>Manual Data Keying</strong> (with a 1-click scan-assist prefill for demonstration speed).
            </p>
          </div>
          <div className="p-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
              Layer 2 · Deterministic Control Engine (Stages 04–09)
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Never delegates financial math, vendor master verification, duplicate normalization, or cumulative PO capacity checks to a probabilistic prompt. Regardless of whether fields arrive from PDF glyph extraction, VLM OCR, or human keying, Stages 04–09 enforce exact integer-cent arithmetic (`qty × unitPrice = amount`, `subtotal + tax = total`) and dual-cap tolerance (`min(2% of remaining PO, $500.00)`).
            </p>
          </div>
        </div>
      </Card>

      {/* Stack & Production Roadmap */}
      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <SectionLabel>Technical Architecture</SectionLabel>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">Implementation Stack &amp; Acknowledgments</h2>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
            <li>• <strong className="font-semibold text-slate-900">React 19 + TypeScript + Tailwind CSS:</strong> Client-side deterministic execution with zero artificial delay in instant mode and lazy-loaded secondary views.</li>
            <li>• <strong className="font-semibold text-slate-900">Mozilla pdf.js (Apache-2.0) &amp; jsPDF (MIT):</strong> Extracts glyph coordinates and renders high-DPI HTML5 canvas previews directly from PDF binaries.</li>
            <li>• <strong className="font-semibold text-slate-900">Deterministic Rules &amp; Revalidation Engine:</strong> Every initial run, manual keying, and field correction is reproducible, unit-tested, and maintains an immutable revision history.</li>
            <li>• <strong className="font-semibold text-slate-900">Session PDF Retention &amp; SHA-256 Reattachment:</strong> Retains uploaded PDFs across navigation and verifies SHA-256 fingerprints when reattaching source documents after a hard reload.</li>
          </ul>
        </Card>
        <Card className="p-6">
          <SectionLabel>Enterprise Roadmap</SectionLabel>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">Production Extensions</h2>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
            <li>• <strong className="font-semibold text-slate-900">AP Inbox Ingestion:</strong> Automated webhook ingestion from dedicated AP email inboxes (<code className="font-mono text-xs">ap@company.com</code>).</li>
            <li>• <strong className="font-semibold text-slate-900">Multimodal VLM OCR Pre-Keying:</strong> Plug-in server-side Vision-LLM / OCR adapter at Stage 02 that pre-populates bounding-box candidates for scanned invoices while preserving Stage 04–09 deterministic gates.</li>
            <li>• <strong className="font-semibold text-slate-900">3-Way Goods Receipt Matching:</strong> Line-item quantity verification against warehouse receiving logs (GRNs).</li>
            <li>• <strong className="font-semibold text-slate-900">ERP Synchronization:</strong> Two-way sync with NetSuite, SAP, or Coupa for voucher posting and payment scheduling.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
