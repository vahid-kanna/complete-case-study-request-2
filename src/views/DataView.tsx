import { Check, CheckCircle2, Lock, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Card, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { VENDORS, centsSub, fmtMoney } from '../lib/referenceData';
import { store, useStore } from '../lib/store';

export function DataView() {
  const pos = useStore((s) => s.pos);
  const ledger = useStore((s) => s.ledger);
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const isBusy = useStore((s) => s.activeRunIds.length > 0);
  const [confirmScope, setConfirmScope] = useState<'active' | 'all' | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const vname = (id: string) => VENDORS.find((v) => v.id === id)?.name ?? id;

  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  const handleConfirmReset = () => {
    if (!confirmScope || isBusy) return;
    if (confirmScope === 'active') {
      const res = store.resetWorkspace(activeWorkspace);
      setConfirmScope(null);
      if (res.ok) {
        setResetMessage(`${workspaceLabel} restored to initial demo seed state`);
        setTimeout(() => setResetMessage(null), 2500);
      }
    } else {
      const res = store.reset();
      setConfirmScope(null);
      if (res.ok) {
        setResetMessage('Both workspaces restored to initial demo seed state');
        setTimeout(() => setResetMessage(null), 2500);
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Title & Scoped Reset Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <SectionLabel>Demo Reference Data · {workspaceLabel}</SectionLabel>
          <h1 className="mt-0.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
            Purchase Orders, Demo Invoice Ledger &amp; Supplier Master
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
            Browser-local demo reference data for the <strong className="font-semibold text-slate-900">{workspaceLabel}</strong> workspace. Approved invoices increment the matched PO&apos;s <strong className="font-semibold text-slate-800">Billed to Date</strong> balance and append an entry to the workspace&apos;s <strong className="font-semibold text-slate-800">Demo Invoice Ledger</strong> (no external ERP or bank transfer occurs).
          </p>
        </div>

        {confirmScope ? (
          <div
            role="alertdialog"
            aria-label="Confirm workspace reset"
            className="flex flex-wrap items-center gap-2 rounded-md border border-rose-300 bg-rose-50 p-2.5 shrink-0 text-xs"
          >
            <span className="font-semibold text-rose-950">
              {confirmScope === 'active'
                ? `Reset ${workspaceLabel}? This clears its run history, demo ledger, and PO balances and cannot be undone.`
                : 'Reset BOTH Primary Workbench & Suite Sandbox? This clears all run history, demo ledgers, and PO balances and cannot be undone.'}
            </span>
            <button
              type="button"
              onClick={() => setConfirmScope(null)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleConfirmReset}
              className="inline-flex items-center gap-1 rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Confirm {confirmScope === 'active' ? `Reset ${workspaceLabel}` : 'Reset Both Workspaces'}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {resetMessage ? (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"
              >
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>{resetMessage}</span>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmScope('active')}
                  title={isBusy ? 'Cannot reset while an invoice run is actively processing' : `Reset ${workspaceLabel} only`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset {workspaceLabel}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmScope('all')}
                  title={isBusy ? 'Cannot reset while an invoice run is actively processing' : 'Reset both Primary Workbench and Suite Sandbox'}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  Reset Both Workspaces
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Purchase Order Register */}
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200/80 px-4 sm:px-5 py-4">
          <SectionLabel>Header-Level PO Reference · {workspaceLabel}</SectionLabel>
          <h2 className="mt-0.5 text-base font-semibold text-slate-900">Purchase Order Register ({pos.length})</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Note: Demo PO records define header-level supplier commitments, scope keywords, and cumulative billed balances (no line-item quantity tables).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 pl-4 sm:pl-5 pr-3 font-medium">PO Number</th>
                <th className="py-2.5 pr-3 font-medium">Supplier</th>
                <th className="py-2.5 pr-3 font-medium">Scope &amp; Match Keywords</th>
                <th className="py-2.5 pr-3 font-medium">Budget Owner</th>
                <th className="py-2.5 pr-3 text-right font-medium">Authorized</th>
                <th className="py-2.5 pr-3 font-medium">Billed to Date</th>
                <th className="py-2.5 pr-3 text-right font-medium">Remaining</th>
                <th className="py-2.5 pr-4 sm:pr-5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pos.map((p) => {
                const pct = Math.min(100, (p.billedToDate / p.amount) * 100);
                const remaining = Math.max(0, centsSub(p.amount, p.billedToDate));
                return (
                  <tr key={p.poNumber} className="hover:bg-slate-50/70">
                    <td className="py-3 pl-4 sm:pl-5 pr-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {p.poNumber}
                    </td>
                    <td className="py-3 pr-3 font-medium text-slate-900 whitespace-nowrap">{vname(p.vendorId)}</td>
                    <td className="py-3 pr-3">
                      <div className="text-slate-800">{p.description}</div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500">
                        keywords: {p.keywords.join(', ')}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-xs text-slate-600 whitespace-nowrap">{p.owner}</td>
                    <td className="py-3 pr-3 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                      {fmtMoney(p.amount)}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 w-20 overflow-hidden rounded-xs bg-slate-100">
                          <div
                            className={cn('h-full', pct >= 100 ? 'bg-slate-500' : 'bg-blue-700')}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs tabular-nums text-slate-700">{fmtMoney(p.billedToDate)}</span>
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {fmtMoney(remaining)}
                    </td>
                    <td className="py-3 pr-4 sm:pr-5 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-xs font-semibold',
                          p.status === 'open' ? 'text-emerald-700' : 'text-slate-500',
                        )}
                      >
                        {p.status === 'open' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        )}
                        {p.status === 'open' ? 'Open' : 'Closed'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_400px] items-start">
        {/* Invoice Ledger */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 sm:px-5 py-4">
            <SectionLabel>Duplicate Prevention Register · {workspaceLabel}</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Demo Invoice Ledger ({ledger.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-4 sm:pl-5 pr-3 font-medium">Invoice #</th>
                  <th className="py-2.5 pr-3 font-medium">Normalised Key</th>
                  <th className="py-2.5 pr-3 font-medium">Supplier</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2.5 pr-3 font-medium">PO</th>
                  <th className="py-2.5 pr-3 font-medium">Source</th>
                  <th className="py-2.5 pr-4 sm:pr-5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map((l, i) => (
                  <tr key={i} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-4 sm:pl-5 pr-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {l.invoiceNumber}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {l.normalizedNumber}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-800 whitespace-nowrap">{vname(l.vendorId)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {fmtMoney(l.amount)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-600 whitespace-nowrap">{l.poNumber ?? '—'}</td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {l.runId === 'historical' ? 'Historical seed' : l.runId}
                    </td>
                    <td className="py-2.5 pr-4 sm:pr-5 whitespace-nowrap">
                      <DecisionBadge d={l.decision} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Approved Supplier Master */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 sm:px-5 py-4">
            <SectionLabel>Compliance &amp; Onboarding</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">Demo Supplier Master ({VENDORS.length})</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {VENDORS.map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 hover:bg-slate-50/70">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900">{v.name}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-slate-500">
                    <span>{v.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans">{v.paymentTerms}</span>
                  </div>
                </div>
                <span
                  className={cn(
                    'text-xs font-semibold whitespace-nowrap shrink-0',
                    v.status === 'approved' ? 'text-emerald-700' : 'text-rose-700',
                  )}
                >
                  {v.status === 'approved' ? 'Approved' : 'Blocked'}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
