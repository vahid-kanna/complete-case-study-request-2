import { ArrowRight, Download, Info, ShieldAlert, TriangleAlert, User } from 'lucide-react';
import type { Run } from '../lib/types';
import { DECISION_META, DecisionBadge, cn } from './ui';

export function DecisionCard({ run }: { run: Run }) {
  const o = run.output;
  if (!o) return null;
  const m = DECISION_META[o.decision];

  const exportJson = () => {
    const payload = {
      runId: run.id,
      file: run.fileName,
      sha256: run.fileHash,
      processedAt: new Date(run.finishedAt ?? Date.now()).toISOString(),
      decision: o.decision,
      headline: o.headline,
      owner: o.owner,
      nextAction: o.nextAction,
      matchedPO: o.matchedPO,
      poMatchMethod: o.poMatchMethod,
      confidence: o.confidence,
      reasons: o.reasons,
      extracted: run.extracted && {
        vendor: run.extracted.vendorName.value,
        vendorId: run.extracted.vendorId,
        invoiceNumber: run.extracted.invoiceNumber.value,
        invoiceDate: run.extracted.invoiceDate.value,
        poNumber: run.extracted.poNumber.value,
        subtotal: run.extracted.subtotal.value,
        tax: run.extracted.tax.value,
        total: run.extracted.total.value,
        lineItems: run.extracted.lineItems,
      },
      stages: run.stages.map((s) => ({ stage: s.name, status: s.status, ms: s.durationMs, logs: s.logs.map((l) => `[${l.level}] ${l.text}`) })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${run.id}_decision.json`;
    a.click();
  };

  return (
    <div className={cn('animate-[fadeIn_.4s_ease] rounded-2xl border bg-gradient-to-b p-5', m.soft)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-2">
            <DecisionBadge d={o.decision} size="lg" />
          </div>
          <h3 className="text-lg font-semibold tracking-tight text-slate-900">{o.headline}</h3>
        </div>
        <button onClick={exportJson} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
          <Download className="h-3.5 w-3.5" /> Export JSON
        </button>
      </div>

      <div className="mt-4 space-y-2">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Why</div>
        {o.reasons.map((r, i) => (
          <div key={i} className="flex gap-2.5 rounded-lg bg-white/80 px-3 py-2 text-sm text-slate-700 ring-1 ring-slate-200/70">
            {r.severity === 'block' ? (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            ) : r.severity === 'warn' ? (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
            )}
            <span>{r.text}</span>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="rounded-xl bg-slate-900 px-4 py-3 text-sm text-white">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <ArrowRight className="h-3.5 w-3.5" /> Next action
          </div>
          {o.nextAction}
        </div>
        <div className="rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-slate-200">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <User className="h-3.5 w-3.5" /> Owner
          </div>
          <div className="font-medium text-slate-800">{o.owner}</div>
          <div className="mt-1 text-xs text-slate-500">
            PO: {o.matchedPO ?? '—'} {o.poMatchMethod !== 'none' && `(${o.poMatchMethod})`} · Confidence {Math.round(o.confidence * 100)}%
          </div>
        </div>
      </div>
    </div>
  );
}
