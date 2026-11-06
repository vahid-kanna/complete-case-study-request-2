import { ArrowDown, Ban, CheckCircle2, PauseCircle, UserCheck } from 'lucide-react';
import { Card, SectionLabel } from '../components/ui';
import { STAGE_DEFS } from '../lib/engine';
import { RULES, fmtMoney } from '../lib/referenceData';

const EDGE = [
  {
    t: 'No PO number: infer it, but never auto-pay a guess',
    why: 'Vendors often write "per our agreement" instead of quoting a PO. Rejecting these creates busywork. Auto-matching them is how money ends up on the wrong cost centre.',
    how: 'The engine scores every open PO for that vendor: 60% on how well the amount fits the remaining balance, 40% on keyword overlap with the PO description. It only proposes a match if the top score is at least 0.6 and at least 0.2 ahead of the next. The invoice then goes to the PO owner, with the match pre-filled, for a one-click confirm.',
    out: 'REVIEW',
  },
  {
    t: 'Split PO: cumulative overbilling',
    why: 'Each invoice can look fine on its own. Invoice 1 is $30k against a $50k PO, and invoice 2 is $25k, which is also under $50k. The overspend only shows up when you track billed-to-date.',
    how: 'Every approval increases the PO\'s billed-to-date. Tolerance is checked against the remaining balance, not the PO face value. The hold message gives the exact overage and two ways to resolve it: a change order, or a credit note.',
    out: 'HOLD',
  },
  {
    t: 'Duplicate with different formatting',
    why: '"Second notice" resends are a common source of double payment. "NW-88213", "NW 88213" and "INV-NW88213" are the same invoice, but a plain string match misses them.',
    how: 'Three layers: (1) invoice number normalised (uppercase, strip punctuation, drop an "INV" prefix) plus vendor; (2) SHA-256 of the file; (3) a softer vendor + amount fingerprint within 45 days, which flags a possible duplicate for review instead of rejecting.',
    out: 'REJECTED',
  },
  {
    t: 'Scanned invoice with no text layer',
    why: 'An image-only PDF is the case where an extraction model is most likely to make up a number. In finance a confident wrong amount is worse than no amount.',
    how: 'If the PDF has fewer than ' + RULES.minTextChars + ' characters of real text (and it contains an image), the engine stops before any financial check and routes the invoice to the data-entry / OCR queue. Every check runs again once it has been keyed in.',
    out: 'REVIEW',
  },
];

const OUTCOMES = [
  { icon: CheckCircle2, c: 'text-emerald-600', t: 'Approved', d: 'Every control passed. Posted to the PO and scheduled for payment.' },
  { icon: UserCheck, c: 'text-amber-500', t: 'Needs review', d: 'Probably fine, but a person has to confirm one specific thing.' },
  { icon: PauseCircle, c: 'text-orange-500', t: 'On hold', d: 'Blocked by a business rule. Someone has to act, e.g. a change order or a missing PO.' },
  { icon: Ban, c: 'text-rose-600', t: 'Rejected', d: 'Must not be paid: duplicate, blocked vendor, or not an invoice.' },
];

export function Approach() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Card className="p-7">
        <SectionLabel>PS-1 · Finance / AP</SectionLabel>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Invoice processing: from PDF to decision</h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-slate-600">
          Today an AP clerk opens each PDF, finds the PO in a spreadsheet, checks the numbers and decides. This tool does that work in seconds. The goal is not to approve everything. It approves the clean invoices, stops the risky ones, and sends everything in between to the right person with a plain-English reason and a single next action.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          {OUTCOMES.map((o) => (
            <div key={o.t} className="rounded-xl border border-slate-200 p-3">
              <o.icon className={`h-5 w-5 ${o.c}`} />
              <div className="mt-1.5 text-sm font-semibold">{o.t}</div>
              <div className="text-xs leading-relaxed text-slate-500">{o.d}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-6 md:grid-cols-[1fr_1fr]">
        <Card className="p-6">
          <SectionLabel>Process map</SectionLabel>
          <div className="mt-4 space-y-1">
            {STAGE_DEFS.map((s, i) => (
              <div key={s.id}>
                <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">{i + 1}</span>
                  <div>
                    <div className="text-sm font-semibold">{s.name}</div>
                    <div className="text-xs text-slate-500">{s.description}</div>
                  </div>
                </div>
                {i < STAGE_DEFS.length - 1 && <ArrowDown className="mx-auto my-0.5 h-3.5 w-3.5 text-slate-300" />}
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-slate-500">
            <b>Fail-fast:</b> stages that make further checks meaningless (not a PDF, no readable text, blocked or unknown vendor, duplicate, no usable PO) stop the pipeline and skip the rest. Other warnings pile up, and the most severe one sets the outcome.
          </p>
        </Card>

        <div className="space-y-6">
          <Card className="p-6">
            <SectionLabel>Business rules</SectionLabel>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li>• <b>Price tolerance:</b> {RULES.priceTolerancePct * 100}% of PO value or {fmtMoney(RULES.priceToleranceAbs)}, <i>whichever is lower</i>. A percentage cap alone would allow a $20k variance on a $1M PO.</li>
              <li>• <b>Tolerance is checked against the remaining balance,</b> so split billing can't get past it.</li>
              <li>• <b>Arithmetic checks:</b> qty × unit = line amount, line items add up to subtotal, subtotal + tax = total.</li>
              <li>• <b>Date sanity:</b> more than 7 days in the future, or older than {RULES.maxInvoiceAgeDays} days, goes to review.</li>
              <li>• <b>PO controls:</b> PO must exist, belong to this vendor, and be open.</li>
              <li>• <b>Vendor controls:</b> unknown vendor → hold (onboarding needed). Blocked vendor → reject.</li>
              <li>• <b>Side effects only on a decision:</b> the ledger is written for approved, review and hold outcomes. A PO is only billed when the invoice is approved.</li>
            </ul>
          </Card>
          <Card className="p-6">
            <SectionLabel>Assumptions I made</SectionLabel>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li>• Invoices arrive as PDF email attachments. Here they are uploaded by drag-and-drop.</li>
              <li>• The vendor master and PO register are clean exports from procurement (shown in the PO &amp; Ledger tab).</li>
              <li>• Single currency (USD) and 2-way match (invoice ↔ PO). Goods receipts are out of scope.</li>
              <li>• Tax can be on a separate line or included in the total. Both are handled.</li>
              <li>• When unsure, route to a human. A false "approve" costs far more than a false "review".</li>
            </ul>
          </Card>
        </div>
      </div>

      <Card className="p-6">
        <SectionLabel>Edge cases I chose, and why</SectionLabel>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {EDGE.map((e, i) => (
            <div key={i} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  {i + 1}. {e.t}
                </div>
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{e.out}</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                <b className="text-slate-800">Why it matters: </b>
                {e.why}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                <b className="text-slate-800">How it's handled: </b>
                {e.how}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <SectionLabel>Stack &amp; why</SectionLabel>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li>• <b>React + TypeScript</b>: the whole process runs in the browser, so the demo has no backend that can break live.</li>
            <li>• <b>pdf.js</b>: reads the real text layer of any uploaded PDF, rebuilding lines from glyph positions.</li>
            <li>• <b>Deterministic rules engine</b>: every decision can be traced and repeated, which an auditor needs.</li>
            <li>• <b>jsPDF</b>: generates the test invoices (each vendor has its own layout, plus one rasterised "scan").</li>
            <li>• <b>AI usage</b>: used to build the app, generate test data and draft rules. In production, an LLM would be the fallback for extraction on low-confidence fields only. It would never make the payment decision.</li>
          </ul>
        </Card>
        <Card className="p-6">
          <SectionLabel>What I'd build next</SectionLabel>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li>• An email inbox connector (Gmail/Outlook webhook) instead of upload.</li>
            <li>• OCR plus a vision LLM for scans, with per-field confidence, still sent to review when confidence is low.</li>
            <li>• 3-way match against goods receipts, and line-level PO matching.</li>
            <li>• One-click approve/override in the exception queue, with the reason captured for audit.</li>
            <li>• Auto-drafted vendor emails for missing-field and credit-note requests.</li>
            <li>• Sync to the ERP (NetSuite / SAP) for posting and payment runs.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
