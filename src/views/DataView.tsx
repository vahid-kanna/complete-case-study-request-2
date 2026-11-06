import { RotateCcw } from 'lucide-react';
import { Card, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { VENDORS, fmtMoney } from '../lib/referenceData';
import { store, useStore } from '../lib/store';

export function DataView() {
  const pos = useStore((s) => s.pos);
  const ledger = useStore((s) => s.ledger);
  const vname = (id: string) => VENDORS.find((v) => v.id === id)?.name ?? id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-blue-50/60 px-5 py-4">
        <p className="max-w-2xl text-sm text-slate-600">
          This is the procurement data the engine checks against. Approved invoices increase a PO's <b>billed-to-date</b>. Every processed invoice is written to the <b>ledger</b>, which is what duplicate detection reads.
        </p>
        <button
          onClick={() => {
            if (confirm('Reset POs, ledger and run history back to the seeded demo state?')) store.reset();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset demo data
        </button>
      </div>

      <Card className="p-5">
        <SectionLabel>Purchase order register</SectionLabel>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">PO</th>
                <th className="py-2 pr-3 font-medium">Vendor</th>
                <th className="py-2 pr-3 font-medium">Description</th>
                <th className="py-2 pr-3 font-medium">Owner</th>
                <th className="py-2 pr-3 text-right font-medium">PO value</th>
                <th className="py-2 pr-3 font-medium">Billed to date</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {pos.map((p) => {
                const pct = Math.min(100, (p.billedToDate / p.amount) * 100);
                return (
                  <tr key={p.poNumber} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono text-xs font-semibold">{p.poNumber}</td>
                    <td className="py-2.5 pr-3">{vname(p.vendorId)}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{p.description}</td>
                    <td className="py-2.5 pr-3 text-xs text-slate-500">{p.owner}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{fmtMoney(p.amount)}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                          <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-slate-400' : 'bg-blue-500')} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs tabular-nums text-slate-600">{fmtMoney(p.billedToDate)}</span>
                      </div>
                    </td>
                    <td className="py-2.5">
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', p.status === 'open' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500')}>{p.status}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card className="p-5">
          <SectionLabel>Invoice ledger · {ledger.length}</SectionLabel>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Invoice #</th>
                  <th className="py-2 pr-3 font-medium">Normalised</th>
                  <th className="py-2 pr-3 font-medium">Vendor</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2 pr-3 font-medium">PO</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((l, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono text-xs">{l.invoiceNumber}</td>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-400">{l.normalizedNumber}</td>
                    <td className="py-2 pr-3">{vname(l.vendorId)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtMoney(l.amount)}</td>
                    <td className="py-2 pr-3 text-xs">{l.poNumber ?? '—'}</td>
                    <td className="py-2 pr-3 text-xs text-slate-500">{l.runId === 'historical' ? 'Pre-existing' : l.runId}</td>
                    <td className="py-2">
                      <DecisionBadge d={l.decision} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="p-5">
          <SectionLabel>Vendor master</SectionLabel>
          <div className="mt-3 space-y-2">
            {VENDORS.map((v) => (
              <div key={v.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2">
                <div>
                  <div className="text-sm font-medium">{v.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {v.id} · {v.paymentTerms}
                  </div>
                </div>
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', v.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700')}>{v.status}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
