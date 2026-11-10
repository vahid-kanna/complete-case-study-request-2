import { Ban, CheckCircle2, PauseCircle, UserCheck } from 'lucide-react';
import { Card, DecisionBadge, SectionLabel } from '../components/ui';
import { STAGE_DEFS } from '../lib/engine';
import { RULES } from '../lib/referenceData';
import type { Decision } from '../lib/types';

const EDGE: { t: string; why: string; how: string; out: Decision }[] = [
  {
    t: 'No PO number: infer a candidate, but never auto-approve a guess',
    why: 'Suppliers frequently write "per our agreement" instead of quoting a PO number. Rejecting these outright creates unnecessary rework, while auto-approving an unverified guess risks charging the wrong cost center.',
    how: `The engine scores open POs for that supplier using deterministic heuristics: ${Math.round(RULES.poAmountWeight * 100)}% on how well the invoice amount fits the remaining PO balance and ${Math.round(RULES.poKeywordWeight * 100)}% on keyword overlap with the PO scope. It proposes a match only when the top candidate scores at least ${RULES.poInferenceMinScore} and leads the runner-up by at least ${RULES.poInferenceMinMargin}. The invoice is routed to the PO owner for explicit confirmation.`,
    out: 'REVIEW',
  },
  {
    t: 'Split PO: cumulative overbilling beyond remaining capacity',
    why: 'Individual split invoices can look within budget on their own, while their cumulative total exceeds the authorized purchase order.',
    how: 'Every approved invoice increments the matched PO billed-to-date balance in the active workspace. Tolerance is evaluated against the remaining balance rather than face value. When an invoice exceeds the remaining balance plus tolerance, it is placed on HOLD. It cannot be resolved by merely editing the billed total unless a revised invoice/credit memo is received or the PO is amended.',
    out: 'HOLD',
  },
  {
    t: 'Duplicate with different formatting',
    why: '"Second notice" reminders often alter punctuation or add presentation prefixes ("NW-88213", "NW 88213", "INV-NW88213") to slip past exact string checks.',
    how: `Three duplicate checks execute on every run: (1) canonical invoice number (uppercase, punctuation stripped, recognized presentation prefixes like "INV-" or "INVOICE #" removed without stripping legitimate INV* words) + supplier across the workspace ledger and active runs regardless of changed amount, date, or PO; (2) SHA-256 fingerprint of the PDF binary; (3) supplier + dollar amount collision within ${RULES.duplicateWindowDays} days (routed to review).`,
    out: 'REJECTED',
  },
  {
    t: 'Scanned or mixed text/image PDFs (Per-Page Readability & Manual Keying)',
    why: 'Image-only PDFs contain no machine-readable text layer, and mixed PDFs may have a readable Page 1 followed by an image-only continuation page with additional charges.',
    how: `Stage 02 tracks text and large-image evidence on every page. If the document has fewer than ${RULES.minTextChars} readable characters overall, it stops before financial evaluation and routes to Manual Data Keying (REVIEW). If any individual page in a multi-page PDF is image-only or unreadable, the document routes to REVIEW (UNREADABLE_PAGES) so Page 1 is never approved in isolation.`,
    out: 'REVIEW',
  },
];

const OUTCOMES = [
  { icon: CheckCircle2, c: 'text-emerald-600', t: 'Approved', d: 'Every required check passed with verifiable arithmetic. Recorded in the browser-local workspace demo ledger and deducted from the demo PO balance (not a real bank payment or ERP posting).' },
  { icon: UserCheck, c: 'text-amber-600', t: 'Needs Review', d: 'Requires a specific operator action (confirming an inferred PO, keying a scanned PDF, or supplying/correcting missing line-item arithmetic).' },
  { icon: PauseCircle, c: 'text-orange-600', t: 'On Hold', d: 'Blocked by a procurement rule (over PO capacity, missing/closed PO, unknown/non-USD currency, or unapproved supplier).' },
  { icon: Ban, c: 'text-rose-600', t: 'Rejected', d: 'Must not be approved: confirmed duplicate, blocked supplier, corrupt/non-PDF file, or manual rejection.' },
];

export function Approach() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Architecture Overview & Outcome Taxonomy */}
      <Card className="overflow-hidden">
        <div className="p-6">
          <SectionLabel>Problem Statement 1 · Accounts Payable Case Study</SectionLabel>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Case Study: Invoice Processing — From PDF to Decision
          </h1>
          <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-slate-600">
            An Accounts Payable team receives supplier invoices as PDFs, locates the matching purchase order, verifies arithmetic and tolerance thresholds, and determines whether to approve, review, hold, or reject. This client-side case-study prototype approves verifiable clean invoices touchlessly, blocks non-compliant or duplicate spend immediately, and routes exceptions to the responsible owner with transparent field-correction and revalidation controls.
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
            <strong className="font-semibold text-slate-900">Fail-fast &amp; severity escalation:</strong> Stages that make downstream financial checks meaningless (non-PDF file, scanned image with insufficient readable text, unknown/blocked supplier, duplicate invoice, or missing/closed PO) stop the pipeline immediately and mark unexecuted downstream stages as <strong>Skipped</strong>. Non-fatal warnings accumulate, and the highest-severity finding governs the final decision and owner routing.
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-6">
            <SectionLabel>Financial Governance</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Verification &amp; Tolerance Rules</h2>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600">
              <li>
                <strong className="font-semibold text-slate-900">Evidence Required for Arithmetic Approval:</strong> To reach <code className="font-mono text-xs text-slate-800">APPROVED</code>, an invoice must include at least one extracted or manually keyed line item (whether 4-column <code className="font-mono text-xs text-slate-800">qty × unitPrice = amount</code> or 2-column bundled/flat-fee <code className="font-mono text-xs text-slate-800">description + amount</code>) whose sum reconciles with the subtotal/tax/total. Total-only or summary-only invoices with no line items route to <code className="font-mono text-xs text-slate-800">REVIEW</code> (<code className="font-mono text-xs text-slate-800">UNVERIFIED_ARITHMETIC</code>) and never claim that arithmetic was verified.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Maximum Overbilling Allowance:</strong> <code className="font-mono text-xs text-slate-800">min({RULES.priceTolerancePct * 100}% of remaining PO balance, USD {RULES.priceToleranceAbs})</code>. Partial billing (under-billing against remaining PO capacity) is permitted.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Cumulative Balance Control:</strong> Tolerance is evaluated against <code className="font-mono text-xs text-slate-800">po.amount - po.billedToDate</code> so split shipments cannot bypass PO limits.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Full-Identity Supplier Matching:</strong> Separates supplier/issuer segments from recipient (<code className="font-mono text-xs text-slate-800">Bill To</code> / <code className="font-mono text-xs text-slate-800">Ship To</code>) segments and requires normalized full-name equality or a curated full-alias match for touchless approval. Substring or extended legal-name matches (such as resellers or subsidiaries) are surfaced as unverified candidates requiring human review (<code className="font-mono text-xs text-slate-800">UNVERIFIED_VENDOR_IDENTITY</code>).
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Strict Monetary Format Validation:</strong> Validates thousands-grouping commas and decimal separators before normalization so malformed amounts (such as <code className="font-mono text-xs text-slate-800">$1,00.00</code> or <code className="font-mono text-xs text-slate-800">1.234,56</code>) route to <code className="font-mono text-xs text-slate-800">REVIEW</code> (<code className="font-mono text-xs text-slate-800">MALFORMED_MONEY_FORMAT</code>) instead of silently stripping punctuation.
              </li>
              <li>
                <strong className="font-semibold text-slate-900">Heuristic Rule-Match Indicators:</strong> Field percentages indicate deterministic label/pattern provenance (explicit label match vs. fallback pattern vs. manual entry) rather than statistical ML confidence.
              </li>
            </ul>
          </Card>

          <Card className="p-6">
            <SectionLabel>Operational Scope &amp; Limitations</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Honest Capability Disclosures</h2>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
              <li>• <strong>Client-side prototype:</strong> Runs entirely in the browser using demo vendor and PO data. Does not execute bank payments or post to an external ERP.</li>
              <li>• <strong>Header-level PO matching:</strong> Reconciles supplier identity, PO status, remaining PO balance, and internal invoice math. Does not perform PO line-level quantity or unit-price matching because demo POs are header-level commitments.</li>
              <li>• <strong>Scanned PDFs &amp; manual entry:</strong> No OCR engine is bundled. Scanned PDFs route to <strong>Manual Data Keying</strong>. For the prepared <code className="font-mono">scanned</code> sample only, a clearly disclosed demo button can fill sample values for walkthrough speed.</li>
              <li>• <strong>Source PDF retention:</strong> Uploaded and sample PDFs are kept in memory and persisted to browser storage when size permits (~4.5 MB cap) with SHA-256 verification. If evicted, the UI marks the original PDF unavailable until the matching file is reattached.</li>
              <li>• <strong>Single-user browser storage:</strong> State is stored in browser <code className="font-mono">localStorage</code> (not a multi-user transactional database).</li>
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
    </div>
  );
}
