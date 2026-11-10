import { useEffect, useRef, useState } from 'react';
import {
  Check,
  X,
  Download,
  Lock,
  ExternalLink,
  AlertCircle,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { store, useStore } from '../lib/store';
import { DecisionBadge, SectionLabel, cn } from '../components/ui';
import { fmtMoney } from '../lib/referenceData';
import type { Decision, Run } from '../lib/types';

type FilterValue = 'ALL' | 'ATTENTION' | Decision;

export function isTouchlessApproval(r: Run): boolean {
  const hasHumanAudit = (r.auditTrail ?? []).some(
    (a) => a.action === 'CORRECTION' || a.action === 'RESOLUTION',
  );
  return (
    r.status === 'done' &&
    r.output?.decision === 'APPROVED' &&
    (r.revision ?? 1) === 1 &&
    !r.corrections &&
    !hasHumanAudit &&
    r.output.poMatchMethod === 'explicit'
  );
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmed = raw.trimStart();
  const isNegativeNumber = /^-\d+(?:\.\d+)?$/.test(trimmed);
  const needsFormulaEscape = !isNegativeNumber && /^[=+\-@\t\r]/.test(trimmed);
  const escaped = needsFormulaEscape ? `'${raw}` : raw;
  if (/[",\r\n]/.test(escaped)) {
    return `"${escaped.replace(/"/g, '""')}"`;
  }
  return escaped;
}

export function Dashboard({
  onOpenRunInWorkbench,
}: {
  onOpenRunInWorkbench?: (runId: string) => void;
}) {
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const runs = useStore((s) => s.runs);
  const done = runs.filter((r) => r.status === 'done' && r.output);

  const [filter, setFilter] = useState<FilterValue>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [drawerRunId, setDrawerRunId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  const countBy = (d: Decision) => done.filter((r) => r.output!.decision === d).length;
  const approved = countBy('APPROVED');
  const review = countBy('REVIEW');
  const hold = countBy('HOLD');
  const rejected = countBy('REJECTED');
  const attentionCount = review + hold;

  const touchlessApprovedCount = done.filter(isTouchlessApproval).length;
  const humanResolvedApprovedCount = Math.max(0, approved - touchlessApprovedCount);

  const usdApprovedRuns = done.filter(
    (r) => r.output!.decision === 'APPROVED' && r.extracted?.currency === 'USD',
  );
  const usdBlockedRuns = done.filter(
    (r) =>
      (r.output!.decision === 'HOLD' || r.output!.decision === 'REJECTED') &&
      r.extracted?.currency === 'USD',
  );
  const nonUsdRunCount = done.filter(
    (r) => r.extracted && r.extracted.currency !== 'USD',
  ).length;

  const totalApprovedVal = usdApprovedRuns.reduce(
    (s, r) => s + (r.extracted?.total.value ?? 0),
    0,
  );
  const blockedVal = usdBlockedRuns.reduce(
    (s, r) => s + (r.extracted?.total.value ?? 0),
    0,
  );

  const autoRate = done.length ? Math.round((touchlessApprovedCount / done.length) * 100) : 0;

  const filtered = done.filter((r) => {
    const dec = r.output!.decision;
    if (filter === 'ATTENTION' && dec !== 'REVIEW' && dec !== 'HOLD') return false;
    if (filter !== 'ALL' && filter !== 'ATTENTION' && dec !== filter) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const vendor = (r.extracted?.vendorName.value ?? r.fileName).toLowerCase();
      const inv = (r.extracted?.invoiceNumber.value ?? '').toLowerCase();
      const po = (r.output?.matchedPO ?? r.extracted?.poNumber.value ?? '').toLowerCase();
      const headline = (r.output?.headline ?? '').toLowerCase();
      const owner = (r.output?.owner ?? '').toLowerCase();
      if (
        !vendor.includes(q) &&
        !inv.includes(q) &&
        !po.includes(q) &&
        !headline.includes(q) &&
        !owner.includes(q)
      ) {
        return false;
      }
    }
    return true;
  });

  const drawerRun = done.find((r) => r.id === drawerRunId) ?? null;

  useEffect(() => {
    if (!drawerRun) return;
    drawerCloseRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerRunId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerRun?.id]);

  const handleConfirmPoInQueue = (runId: string) => {
    setErrors((prev) => ({ ...prev, [runId]: '' }));
    const res = store.reviewRun(runId, {
      action: 'CONFIRM_PO_AND_APPROVE',
      reason: notes[runId] || '',
      workspace: activeWorkspace,
    });
    if (!res.ok) {
      setErrors((prev) => ({ ...prev, [runId]: res.error || 'Action blocked by policy.' }));
    }
  };

  const handleRejectInQueue = (runId: string) => {
    setErrors((prev) => ({ ...prev, [runId]: '' }));
    const res = store.reviewRun(runId, {
      action: 'REJECT',
      reason: notes[runId] || 'Rejected from Invoice History exception drawer',
      workspace: activeWorkspace,
    });
    if (!res.ok) {
      setErrors((prev) => ({ ...prev, [runId]: res.error || 'Could not reject invoice.' }));
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Workspace',
      'RunID',
      'Revision',
      'ProcessedAtISO',
      'FileName',
      'FileSHA256',
      'Supplier',
      'InvoiceNumber',
      'InvoiceDate',
      'Currency',
      'TotalAmount',
      'MatchedPO',
      'POMatchMethod',
      'Decision',
      'TouchlessFirstPass',
      'AssignedOwner',
      'Headline',
      'NextAction',
    ];
    const rows = filtered.map((r) => [
      activeWorkspace,
      r.id,
      r.revision ?? 1,
      new Date(r.finishedAt ?? r.startedAt).toISOString(),
      r.fileName,
      r.fileHash ?? '',
      r.extracted?.vendorName.value ?? '',
      r.extracted?.invoiceNumber.value ?? '',
      r.extracted?.invoiceDate.value ?? '',
      r.extracted?.currency ?? 'UNKNOWN',
      r.extracted?.total.value != null ? r.extracted.total.value.toFixed(2) : '',
      r.output?.matchedPO ?? r.extracted?.poNumber.value ?? '',
      r.output?.poMatchMethod ?? 'none',
      r.output?.decision ?? '',
      isTouchlessApproval(r) ? 'true' : 'false',
      r.output?.owner ?? '',
      r.output?.headline ?? '',
      r.output?.nextAction ?? '',
    ]);
    const csv = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zamp_invoice_history_${activeWorkspace}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE1DB] pb-4">
        <div>
          <SectionLabel>Decision Ledger · {workspaceLabel}</SectionLabel>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#202725]">
            Invoice History &amp; Exception Queue
          </h1>
          <p className="mt-1 text-sm text-[#59625D]">
            Full audit log of processed invoices, PO match provenance, and exception resolution controls in <strong>{workspaceLabel}</strong>.
          </p>
        </div>
        {done.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-[5px] bg-[#FFFFFF] border border-[#C5CBC3] hover:bg-[#F5F5F1] text-[#202725] transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
            <span>Export CSV ({filtered.length})</span>
          </button>
        )}
      </div>

      {/* Compact Horizontal Summary Strip (Hairline-Divided) */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#DDE1DB]">
        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Invoices Processed</div>
          <div className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-[#202725]">
            {done.length}
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            {approved} approved · {rejected} rejected
          </div>
        </div>

        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Needs Attention</div>
          <div
            className={cn(
              'mt-1 font-display text-xl font-bold font-mono tabular-nums',
              attentionCount > 0 ? 'text-[#8A5300]' : 'text-[#202725]',
            )}
          >
            {attentionCount}
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            {review} review · {hold} on hold
          </div>
        </div>

        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Touchless Auto-Approve</div>
          <div className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-[#1B5E3A]">
            {autoRate}%
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            {touchlessApprovedCount} 1st-pass
            {humanResolvedApprovedCount > 0 ? ` (+${humanResolvedApprovedCount} human-resolved)` : ''}
          </div>
        </div>

        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Approved in Demo Ledger (USD)</div>
          <div className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-[#202725]">
            {fmtMoney(totalApprovedVal)}
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Committed to demo POs (not bank paid)
          </div>
        </div>

        <div className="p-3.5 col-span-2 sm:col-span-1">
          <div className="text-xs font-medium text-[#59625D]">Held / Rejected Exposure (USD)</div>
          <div className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-[#992626]">
            {fmtMoney(blockedVal)}
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Blocked from approval (not confirmed savings)
            {nonUsdRunCount > 0 ? ` · ${nonUsdRunCount} non-USD` : ''}
          </div>
        </div>
      </div>

      {/* Predictable Table Toolbar: Filter Tabs + Search Input */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter invoices by decision status"
          className="flex items-center gap-1.5 flex-wrap"
        >
          {(
            [
              { id: 'ALL', label: `All (${done.length})` },
              { id: 'ATTENTION', label: `Needs Attention (${attentionCount})` },
              { id: 'REVIEW', label: `Needs Review (${review})` },
              { id: 'HOLD', label: `On Hold (${hold})` },
              { id: 'APPROVED', label: `Approved (${approved})` },
              { id: 'REJECTED', label: `Rejected (${rejected})` },
            ] as { id: FilterValue; label: string }[]
          ).map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'text-xs font-semibold px-2.5 py-1.5 rounded-[5px] border transition-colors cursor-pointer',
                  active
                    ? 'bg-[#214E50] text-white border-[#214E50]'
                    : 'bg-[#FFFFFF] text-[#59625D] border-[#DDE1DB] hover:bg-[#F9F9F6] hover:text-[#202725]',
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="w-3.5 h-3.5 text-[#5F6863] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search invoices by supplier, invoice number, PO, or finding"
            placeholder="Search supplier, invoice #, PO…"
            className="w-full rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] pl-8 pr-3 py-1.5 text-xs text-[#202725] placeholder:text-[#5F6863]"
          />
        </div>
      </div>

      {/* Full-Width Invoice History Table */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <div className="text-sm font-semibold text-[#202725]">
              {done.length === 0
                ? `No invoices processed yet in ${workspaceLabel}`
                : 'No invoices match the selected filter or search query'}
            </div>
            <p className="text-xs text-[#59625D] mt-1">
              {done.length === 0
                ? 'Open the Workbench or Scenario Library to upload a PDF or run a prepared scenario.'
                : 'Try switching the status filter to "All" or clearing the search box.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="text-left font-semibold py-2.5 px-3.5">Supplier &amp; Invoice #</th>
                  <th className="text-right font-semibold py-2.5 px-3.5 w-32">Amount</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-40">Purchase Order</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-36">Decision</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Owner &amp; Primary Finding</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-28">Processed</th>
                  <th className="text-right font-semibold py-2.5 px-3.5 w-44">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                {filtered.map((r) => {
                  const x = r.extracted;
                  const out = r.output!;
                  const isException = out.decision === 'REVIEW' || out.decision === 'HOLD';
                  return (
                    <tr
                      key={r.id}
                      className={cn(
                        'hover:bg-[#F9F9F6] transition-colors align-top',
                        drawerRunId === r.id && 'bg-[#ECF2F2]/50',
                      )}
                    >
                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-[#202725] text-sm">
                          {x?.vendorName.value || 'Unidentified Supplier'}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 flex-wrap font-mono text-xs text-[#59625D]">
                          <span>{x?.invoiceNumber.value || 'No invoice #'}</span>
                          <span>·</span>
                          <span className="truncate max-w-[180px]" title={r.fileName}>
                            {r.fileName}
                          </span>
                          {(r.revision ?? 1) > 1 && (
                            <span className="rounded-[3px] bg-[#ECF2F2] text-[#214E50] border border-[#B5CCCC] px-1 py-0.2 text-[11px] font-semibold">
                              Rev #{r.revision}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 text-right font-mono tabular-nums font-semibold text-sm text-[#202725]">
                        {x?.total.value != null ? fmtMoney(x.total.value, x.currency) : '—'}
                        {x?.currency && x.currency !== 'USD' && (
                          <div className="text-xs font-normal text-[#8A5300]">{x.currency}</div>
                        )}
                      </td>

                      <td className="py-3 px-3.5 font-mono">
                        <div className="font-semibold text-[#202725]">
                          {out.matchedPO ?? x?.poNumber.value ?? '—'}
                        </div>
                        <div className="text-xs text-[#59625D] font-sans mt-0.5">
                          {out.poMatchMethod === 'explicit'
                            ? 'Explicit on PDF'
                            : out.poMatchMethod === 'confirmed'
                              ? 'Confirmed by reviewer'
                              : out.poMatchMethod === 'inferred'
                                ? 'Inferred candidate'
                                : 'No PO match'}
                        </div>
                      </td>

                      <td className="py-3 px-3.5">
                        <DecisionBadge decision={out.decision} size="sm" />
                      </td>

                      <td className="py-3 px-3.5 max-w-md">
                        <div className="font-semibold text-[#202725]">{out.owner}</div>
                        <div className="text-[#59625D] mt-0.5 leading-snug">{out.headline}</div>
                      </td>

                      <td className="py-3 px-3.5 font-mono text-xs text-[#5F6863]">
                        <div>
                          {new Date(r.finishedAt ?? r.startedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </div>
                        {x?.invoiceDate.value && (
                          <div className="mt-0.5">Doc: {x.invoiceDate.value}</div>
                        )}
                      </td>

                      <td className="py-3 px-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          {isException && (
                            <button
                              type="button"
                              onClick={() =>
                                setDrawerRunId((prev) => (prev === r.id ? null : r.id))
                              }
                              className={cn(
                                'inline-flex items-center gap-1 rounded-[5px] border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                                drawerRunId === r.id
                                  ? 'bg-[#214E50] text-white border-[#214E50]'
                                  : 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A] hover:bg-[#F5E8CE]',
                              )}
                            >
                              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                              <span>{drawerRunId === r.id ? 'Close' : 'Resolve'}</span>
                            </button>
                          )}

                          {onOpenRunInWorkbench && (
                            <button
                              type="button"
                              onClick={() => onOpenRunInWorkbench(r.id)}
                              className="inline-flex items-center gap-1 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <span>Review</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Accessible Exception Resolution Drawer / Modal (when operator clicks "Resolve" on an exception row) */}
      {drawerRun && drawerRun.output && (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="exception-drawer-title"
          className="rounded-[6px] border border-[#214E50] bg-[#FFFFFF] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DDE1DB] pb-3">
            <div>
              <SectionLabel>Exception Resolution · {drawerRun.output.owner}</SectionLabel>
              <h2 id="exception-drawer-title" className="mt-1 font-display text-lg font-bold text-[#202725] flex items-center gap-2 flex-wrap">
                <span>{drawerRun.extracted?.vendorName.value || drawerRun.fileName}</span>
                <span className="font-mono text-sm text-[#59625D]">
                  {drawerRun.extracted?.invoiceNumber.value ? `#${drawerRun.extracted.invoiceNumber.value}` : ''}
                </span>
                {drawerRun.extracted?.total.value != null && (
                  <span className="font-mono text-base font-bold tabular-nums text-[#202725]">
                    · {fmtMoney(drawerRun.extracted.total.value, drawerRun.extracted.currency)}
                  </span>
                )}
                <DecisionBadge decision={drawerRun.output.decision} size="sm" />
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {onOpenRunInWorkbench && (
                <button
                  type="button"
                  onClick={() => onOpenRunInWorkbench(drawerRun.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Full Split Review &amp; PDF</span>
                </button>
              )}
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setDrawerRunId(null)}
                className="text-xs font-medium px-2.5 py-1.5 rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] hover:bg-[#EEEFEA] text-[#202725] cursor-pointer"
              >
                Close (Esc)
              </button>
            </div>
          </div>

          <div className="space-y-2 text-xs text-[#202725]">
            <div className="font-semibold">{drawerRun.output.headline}</div>
            <ul className="list-disc pl-5 space-y-1 text-[#59625D]">
              {drawerRun.output.reasons.map((reason, idx) => (
                <li key={idx}>
                  <span className="font-mono font-semibold text-[#202725]">{reason.code}:</span> {reason.text}
                </li>
              ))}
            </ul>
            <div className="text-[#59625D] pt-1">
              <strong className="text-[#202725]">Next required action:</strong> {drawerRun.output.nextAction}
            </div>
          </div>

          {errors[drawerRun.id] && (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] p-2.5 text-xs text-[#992626]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errors[drawerRun.id]}</span>
            </div>
          )}

          {(() => {
            const policy = store.canApproveRun(drawerRun.id, activeWorkspace);
            if (policy.allowed) {
              return (
                <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/60 p-3.5 space-y-2.5">
                  <div className="text-xs font-medium text-[#1B5E3A]">
                    Inferred <strong className="font-mono">{drawerRun.output.matchedPO}</strong> passed all arithmetic, duplicate, supplier, and remaining-balance controls. Enter a reviewer note to confirm the PO and approve:
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <label htmlFor={`queue-note-${drawerRun.id}`} className="sr-only">
                      Reviewer note for {drawerRun.extracted?.invoiceNumber.value || drawerRun.fileName}
                    </label>
                    <input
                      id={`queue-note-${drawerRun.id}`}
                      type="text"
                      value={notes[drawerRun.id] || ''}
                      onChange={(e) => setNotes({ ...notes, [drawerRun.id]: e.target.value })}
                      placeholder={`Required note: e.g., Confirmed PO ${drawerRun.output.matchedPO} with budget owner…`}
                      className="flex-1 text-xs rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 py-1.5 text-[#202725]"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleConfirmPoInQueue(drawerRun.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#1B5E3A] hover:bg-[#14472C] text-white cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Confirm {drawerRun.output.matchedPO} &amp; Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectInQueue(drawerRun.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] border border-[#E8B8B8] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-[#59625D]">
                  <Lock className="w-4 h-4 text-[#8A5300] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="text-[#202725]">Direct approval locked:</strong> {policy.reason}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenRunInWorkbench && (
                    <button
                      type="button"
                      onClick={() => onOpenRunInWorkbench(drawerRun.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {!drawerRun.extracted
                          ? 'Open in Workbench for Manual Data Keying'
                          : 'Open in Workbench to Correct & Revalidate'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRejectInQueue(drawerRun.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] border border-[#E8B8B8] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
