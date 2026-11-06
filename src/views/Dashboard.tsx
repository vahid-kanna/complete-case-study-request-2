import { Clock, FileStack, Inbox, Search, ShieldCheck, Wallet, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DecisionCard } from '../components/DecisionCard';
import { ExtractedPanel } from '../components/ExtractedPanel';
import { RunTimeline } from '../components/RunTimeline';
import { Card, DECISION_META, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { fmtMoney } from '../lib/referenceData';
import { useStore } from '../lib/store';
import type { Decision, Run } from '../lib/types';

const DECISIONS: Decision[] = ['APPROVED', 'REVIEW', 'HOLD', 'REJECTED'];

export function Dashboard({ onGoRun }: { onGoRun: () => void }) {
  const runs = useStore((s) => s.runs);
  const [filter, setFilter] = useState<Decision | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Run | null>(null);

  const done = runs.filter((r) => r.status === 'done' && r.output);
  const stats = useMemo(() => {
    const by = Object.fromEntries(DECISIONS.map((d) => [d, done.filter((r) => r.output!.decision === d)])) as Record<Decision, Run[]>;
    const value = (rs: Run[]) => rs.reduce((a, r) => a + (r.extracted?.total.value ?? 0), 0);
    const avgMs = done.length ? done.reduce((a, r) => a + ((r.finishedAt ?? r.startedAt) - r.startedAt), 0) / done.length : 0;
    return { by, approvedValue: value(by.APPROVED), blockedValue: value(by.REJECTED) + value(by.HOLD), avgMs, touchless: done.length ? by.APPROVED.length / done.length : 0 };
  }, [done]);

  const list = done.filter(
    (r) =>
      (filter === 'ALL' || r.output!.decision === filter) &&
      (!q || [r.fileName, r.id, r.extracted?.vendorName.value, r.extracted?.invoiceNumber.value].join(' ').toLowerCase().includes(q.toLowerCase())),
  );

  const queue = done.filter((r) => r.output!.decision === 'REVIEW' || r.output!.decision === 'HOLD');
  const byOwner = queue.reduce<Record<string, Run[]>>((acc, r) => {
    (acc[r.output!.owner] ??= []).push(r);
    return acc;
  }, {});

  if (!done.length) {
    return (
      <Card className="flex min-h-[460px] flex-col items-center justify-center p-10 text-center">
        <FileStack className="h-10 w-10 text-slate-300" />
        <h3 className="mt-3 text-lg font-semibold">No runs yet</h3>
        <p className="mt-1 max-w-sm text-sm text-slate-500">Process a few invoices and they'll show up here with status, outputs, and the full audit trail.</p>
        <button onClick={onGoRun} className="mt-5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          Go to Live Run
        </button>
      </Card>
    );
  }

  const kpis = [
    { label: 'Invoices processed', value: done.length, sub: `${runs.length - done.length} in flight`, icon: FileStack },
    { label: 'Touchless approval rate', value: `${Math.round(stats.touchless * 100)}%`, sub: `${stats.by.APPROVED.length} auto-approved`, icon: ShieldCheck },
    { label: 'Approved for payment', value: fmtMoney(stats.approvedValue), sub: 'posted to POs', icon: Wallet },
    { label: 'Spend stopped', value: fmtMoney(stats.blockedValue), sub: 'held or rejected', icon: Inbox },
    { label: 'Avg time per invoice', value: `${(stats.avgMs / 1000).toFixed(1)}s`, sub: 'vs ~8 min manual', icon: Clock },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              {k.label}
              <k.icon className="h-4 w-4 text-slate-300" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{k.value}</div>
            <div className="text-xs text-slate-400">{k.sub}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card className="p-5">
          <SectionLabel>Outcome mix</SectionLabel>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-100">
            {DECISIONS.map((d) =>
              stats.by[d].length ? <div key={d} className={DECISION_META[d].dot} style={{ width: `${(stats.by[d].length / done.length) * 100}%` }} title={d} /> : null,
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => setFilter('ALL')} className={cn('rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset', filter === 'ALL' ? 'bg-slate-900 text-white ring-slate-900' : 'ring-slate-200 text-slate-600')}>
              All · {done.length}
            </button>
            {DECISIONS.map((d) => (
              <button
                key={d}
                onClick={() => setFilter(d)}
                className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset', filter === d ? 'bg-slate-900 text-white ring-slate-900' : 'ring-slate-200 text-slate-600')}
              >
                <span className={cn('h-2 w-2 rounded-full', DECISION_META[d].dot)} />
                {DECISION_META[d].label} · {stats.by[d].length}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2 rounded-lg border border-slate-200 px-2.5">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vendor, invoice #, run…" className="w-48 py-1.5 text-xs outline-none" />
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Run</th>
                  <th className="py-2 pr-3 font-medium">Vendor</th>
                  <th className="py-2 pr-3 font-medium">Invoice #</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2 pr-3 font-medium">PO</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">Stages</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} onClick={() => setSelected(r)} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2.5 pr-3">
                      <div className="font-mono text-xs text-slate-700">{r.id}</div>
                      <div className="text-[11px] text-slate-400">{new Date(r.startedAt).toLocaleString()}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-800">{r.extracted?.vendorName.value ?? <span className="italic text-slate-400">{r.fileName}</span>}</td>
                    <td className="py-2.5 pr-3 font-mono text-xs">{r.extracted?.invoiceNumber.value ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{fmtMoney(r.extracted?.total.value)}</td>
                    <td className="py-2.5 pr-3 text-xs">
                      {r.output!.matchedPO ?? '—'}
                      {r.output!.poMatchMethod === 'inferred' && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-700">inferred</span>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <DecisionBadge d={r.output!.decision} />
                    </td>
                    <td className="py-2.5">
                      <div className="flex gap-0.5">
                        {r.stages.map((s) => (
                          <span
                            key={s.id}
                            title={`${s.name}: ${s.status}`}
                            className={cn(
                              'h-3 w-1.5 rounded-sm',
                              s.status === 'pass' ? 'bg-emerald-400' : s.status === 'warn' ? 'bg-amber-400' : s.status === 'fail' ? 'bg-rose-400' : 'bg-slate-200',
                            )}
                          />
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.length && <div className="py-8 text-center text-sm text-slate-400">No runs match.</div>}
          </div>
        </Card>

        <Card className="p-5">
          <SectionLabel>Exception queue</SectionLabel>
          <h3 className="mt-1 font-semibold">Waiting on a human · {queue.length}</h3>
          <p className="text-xs text-slate-500">Grouped by who needs to act. Nothing here gets paid automatically.</p>
          <div className="mt-4 space-y-4">
            {Object.entries(byOwner).map(([owner, rs]) => (
              <div key={owner}>
                <div className="mb-1.5 text-xs font-semibold text-slate-700">{owner}</div>
                <div className="space-y-1.5">
                  {rs.map((r) => (
                    <button key={r.id} onClick={() => setSelected(r)} className="w-full rounded-lg border border-slate-200 p-2.5 text-left hover:border-slate-300 hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-slate-800">{r.extracted?.vendorName.value ?? r.fileName}</span>
                        <DecisionBadge d={r.output!.decision} />
                      </div>
                      <div className="mt-1 line-clamp-2 text-[11px] text-slate-500">{r.output!.nextAction}</div>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!queue.length && <div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-700">Queue is empty 🎉</div>}
          </div>
        </Card>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[2px]" onClick={() => setSelected(null)}>
          <div className="h-full w-full max-w-3xl overflow-y-auto bg-slate-50 p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-start justify-between">
              <div>
                <div className="font-mono text-xs text-slate-500">{selected.id}</div>
                <h2 className="text-xl font-semibold tracking-tight">{selected.fileName}</h2>
                <div className="text-xs text-slate-500">
                  {new Date(selected.startedAt).toLocaleString()} · {(((selected.finishedAt ?? 0) - selected.startedAt) / 1000).toFixed(1)}s · SHA-256 {selected.fileHash.slice(0, 12)}…
                </div>
              </div>
              <button onClick={() => setSelected(null)} className="rounded-lg p-2 hover:bg-slate-200">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-5">
              <DecisionCard run={selected} />
              <div className="grid gap-5 md:grid-cols-2">
                <Card className="p-5">
                  <SectionLabel>Audit trail</SectionLabel>
                  <div className="mt-3">
                    <RunTimeline run={selected} />
                  </div>
                </Card>
                {selected.extracted && (
                  <Card className="p-5">
                    <SectionLabel>Extracted</SectionLabel>
                    <div className="mt-3">
                      <ExtractedPanel x={selected.extracted} />
                    </div>
                  </Card>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
