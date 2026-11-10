import { useEffect, useRef, useState } from 'react';
import {
  Check,
  X,
  Download,
  Lock,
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

  const handleConfirmInQueue = (runId: string) => {
    setErrors((prev) => ({ ...prev, [runId]: '' }));
    const target = done.find((r) => r.id === runId);
    const isDupConfirm = Boolean(
      target?.output?.approvableIfDuplicateConfirmed && !target?.output?.approvableIfPoConfirmed,
    );
    const res = store.reviewRun(runId, {
      action: isDupConfirm ? 'CONFIRM_DISTINCT_INVOICE' : 'CONFIRM_PO_AND_APPROVE',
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
      'DocumentType',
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
      r.extracted?.documentType ?? 'PAYABLE_INVOICE',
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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE1DB] pb-5">
        <div>
          <SectionLabel>Decision Ledger · {workspaceLabel}</SectionLabel>
          <h1 className="mt-1 type-page-title text-[#202725]">
            Invoice history &amp; exception queue
          </h1>
          <p className="mt-1.5 text-[14px] leading-5 text-[#59625D]">
            Audit log of processed invoices, purchase order match provenance, and exception resolution controls in <strong className="font-medium text-[#202725]">{workspaceLabel}</strong>.
          </p>
        </div>
        {done.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[5px] bg-[#FFFFFF] border border-[#C5CBC3] hover:bg-[#F5F5F1] text-[13.5px] font-medium text-[#202725] transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#59625D]" aria-hidden="true" />
            <span>Export CSV ({filtered.length})</span>
          </button>
        )}
      </div>

      {/* Compact Horizontal Summary Strip (Hairline-Divided, Sans Tabular Numerals) */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#DDE1DB]">
        <div className="p-2.5 sm:p-4">
          <div className="text-[12px] sm:text-[12.5px] text-[#59625D]">Invoices processed</div>
          <div className="mt-0.5 sm:mt-1 text-[19px] sm:text-[22px] font-semibold tabular-nums text-[#202725] leading-tight">
            {done.length}
          </div>
          <div className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] text-[#5F6863] tabular-nums">
            {approved} approved · {rejected} rejected
          </div>
        </div>

        <div className="p-2.5 sm:p-4">
          <div className="text-[12px] sm:text-[12.5px] text-[#59625D]">Needs attention</div>
          <div
            className={cn(
              'mt-0.5 sm:mt-1 text-[19px] sm:text-[22px] font-semibold tabular-nums leading-tight',
              attentionCount > 0 ? 'text-[#8A5300]' : 'text-[#202725]',
            )}
          >
            {attentionCount}
          </div>
          <div className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] text-[#5F6863] tabular-nums">
            {review} review · {hold} on hold
          </div>
        </div>

        <div className="p-2.5 sm:p-4">
          <div className="text-[12px] sm:text-[12.5px] text-[#59625D]">Touchless auto-approve</div>
          <div className="mt-0.5 sm:mt-1 text-[19px] sm:text-[22px] font-semibold tabular-nums text-[#1B5E3A] leading-tight">
            {autoRate}%
          </div>
          <div className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] text-[#5F6863] tabular-nums">
            {touchlessApprovedCount} 1st-pass
            {humanResolvedApprovedCount > 0 ? ` (+${humanResolvedApprovedCount} human-resolved)` : ''}
          </div>
        </div>

        <div className="p-2.5 sm:p-4">
          <div className="text-[12px] sm:text-[12.5px] text-[#59625D]">Approved in demo ledger (USD)</div>
          <div className="mt-0.5 sm:mt-1 text-[19px] sm:text-[22px] font-semibold tabular-nums text-[#202725] leading-tight">
            {fmtMoney(totalApprovedVal)}
          </div>
          <div className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] text-[#5F6863]">
            Committed to demo POs
          </div>
        </div>

        <div className="p-2.5 sm:p-4 col-span-2 sm:col-span-1">
          <div className="text-[12px] sm:text-[12.5px] text-[#59625D]">Held / rejected exposure (USD)</div>
          <div className="mt-0.5 sm:mt-1 text-[19px] sm:text-[22px] font-semibold tabular-nums text-[#992626] leading-tight">
            {fmtMoney(blockedVal)}
          </div>
          <div className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] text-[#5F6863]">
            Blocked from approval
            {nonUsdRunCount > 0 ? ` · ${nonUsdRunCount} non-USD` : ''}
          </div>
        </div>
      </div>

      {/* Quiet Underline Filter Strip + Search Input */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-[#DDE1DB]">
        <div
          role="group"
          aria-label="Filter invoices by decision status"
          className="flex items-center gap-4 sm:gap-5 overflow-x-auto -mb-px"
        >
          {(
            [
              { id: 'ALL', label: 'All', count: done.length },
              { id: 'ATTENTION', label: 'Needs attention', count: attentionCount },
              { id: 'REVIEW', label: 'Needs review', count: review },
              { id: 'HOLD', label: 'On hold', count: hold },
              { id: 'APPROVED', label: 'Approved', count: approved },
              { id: 'REJECTED', label: 'Rejected', count: rejected },
            ] as { id: FilterValue; label: string; count: number }[]
          ).map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'py-2 text-[13.5px] border-b-2 whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5',
                  active
                    ? 'border-[#214E50] text-[#202725] font-semibold'
                    : 'border-transparent text-[#59625D] hover:text-[#202725] font-normal',
                )}
              >
                <span>{f.label}</span>
                <span
                  className={cn(
                    'text-[12px] tabular-nums',
                    active ? 'text-[#214E50] font-semibold' : 'text-[#5F6863]',
                  )}
                >
                  ({f.count})
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-64 pb-2">
          <Search
            className="w-4 h-4 text-[#5F6863] absolute left-3 top-1/2 -translate-y-1/2 -mt-1 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search invoices by supplier, invoice number, PO, or finding"
            placeholder="Search supplier, invoice #, PO…"
            className="w-full h-9 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] pl-9 pr-3 text-[13.5px] text-[#202725] placeholder:text-[#5F6863]"
          />
        </div>
      </div>

      {/* Invoice History Container: Full-Width Table on Desktop (lg+), Responsive Record List on Tablet/Mobile (<lg) */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <div className="text-[15px] font-semibold text-[#202725]">
              {done.length === 0
                ? `No invoices processed yet in ${workspaceLabel}`
                : 'No invoices match the selected filter or search query'}
            </div>
            <p className="text-[13.5px] text-[#59625D] mt-1">
              {done.length === 0
                ? 'Open the Workbench or Scenario Library to upload a PDF or run a prepared scenario.'
                : 'Try switching the status filter to "All" or clearing the search box.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Full-Width Table (lg and up: >= 1024px) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-[13.5px] border-collapse">
                <thead>
                  <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB] text-[12.5px]">
                    <th className="text-left font-medium py-3 px-3.5">Supplier &amp; invoice #</th>
                    <th className="text-right font-medium py-3 px-3 w-28">Amount</th>
                    <th className="text-left font-medium py-3 px-3 w-36">Purchase order</th>
                    <th className="text-left font-medium py-3 px-3 w-32">Decision</th>
                    <th className="text-left font-medium py-3 px-3">Owner &amp; primary finding</th>
                    <th className="text-left font-medium py-3 px-3 w-32 whitespace-nowrap">Processed</th>
                    <th className="text-right font-medium py-3 px-3.5 w-40">Actions</th>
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
                          'hover:bg-[#F9F9F6]/80 transition-colors align-top',
                          drawerRunId === r.id && 'bg-[#ECF2F2]/50',
                        )}
                      >
                        <td className="py-3 px-3.5">
                          <div className="font-semibold text-[#202725] text-[14px]">
                            {x?.vendorName.value || 'Unidentified Supplier'}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[12.5px] text-[#59625D]">
                            <span className="font-mono">{x?.invoiceNumber.value || 'No invoice #'}</span>
                            <span>·</span>
                            <span className="truncate max-w-[165px]" title={r.fileName}>
                              {r.fileName}
                            </span>
                            {(r.revision ?? 1) > 1 && (
                              <span className="rounded-[3px] bg-[#ECF2F2] text-[#214E50] border border-[#B5CCCC] px-1.5 py-0.2 text-[11.5px] font-medium tabular-nums">
                                Rev #{r.revision}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right tabular-nums font-semibold text-[14px] text-[#202725] whitespace-nowrap">
                          {x?.total.value != null ? fmtMoney(x.total.value, x.currency) : '—'}
                          {x?.currency && x.currency !== 'USD' && (
                            <div className="text-[12px] font-normal text-[#8A5300]">{x.currency}</div>
                          )}
                        </td>

                        <td className="py-3 px-3">
                          <div className="font-mono font-medium text-[13px] text-[#202725]">
                            {out.matchedPO ?? x?.poNumber.value ?? '—'}
                          </div>
                          <div className="text-[12.5px] text-[#59625D] mt-0.5">
                            {out.poMatchMethod === 'explicit'
                              ? 'Explicit on PDF'
                              : out.poMatchMethod === 'confirmed'
                                ? 'Confirmed by reviewer'
                                : out.poMatchMethod === 'inferred'
                                  ? 'Inferred candidate'
                                  : 'No PO match'}
                          </div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <DecisionBadge decision={out.decision} size="sm" />
                        </td>

                        <td className="py-3 px-3 max-w-xs xl:max-w-md">
                          <div className="font-medium text-[#202725]">{out.owner}</div>
                          <div className="text-[13px] text-[#59625D] mt-0.5 leading-snug">{out.headline}</div>
                        </td>

                        <td className="py-3 px-3 text-[12.5px] text-[#5F6863] tabular-nums whitespace-nowrap">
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

                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isException && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDrawerRunId((prev) => (prev === r.id ? null : r.id))
                                }
                                className={cn(
                                  'inline-flex items-center gap-1.5 h-8 rounded-[5px] border px-2.5 text-[13px] font-semibold transition-colors cursor-pointer',
                                  drawerRunId === r.id
                                    ? 'bg-[#214E50] text-white border-[#214E50]'
                                    : 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A] hover:bg-[#F5E8CE]',
                                )}
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{drawerRunId === r.id ? 'Close' : 'Resolve'}</span>
                              </button>
                            )}

                            {onOpenRunInWorkbench && (
                              <button
                                type="button"
                                onClick={() => onOpenRunInWorkbench(r.id)}
                                className="inline-flex items-center justify-center h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] text-[#202725] px-2.5 text-[13px] font-medium transition-colors cursor-pointer"
                              >
                                Review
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

            {/* Tablet & Mobile Compact Record List (< 1024px) — Keeps Supplier, Amount, Status, and Actions Simultaneously Visible */}
            <div className="lg:hidden divide-y divide-[#DDE1DB]">
              {filtered.map((r) => {
                const x = r.extracted;
                const out = r.output!;
                const isException = out.decision === 'REVIEW' || out.decision === 'HOLD';
                const poVal = out.matchedPO ?? x?.poNumber.value ?? 'No PO';

                return (
                  <div
                    key={r.id}
                    className={cn(
                      'p-4 space-y-2.5 transition-colors',
                      drawerRunId === r.id && 'bg-[#ECF2F2]/50',
                    )}
                  >
                    {/* Top Row: Supplier Identity + Right-Aligned Amount */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-[14px] text-[#202725] leading-snug">
                          {x?.vendorName.value || 'Unidentified Supplier'}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[12.5px] text-[#59625D]">
                          <span className="font-mono">{x?.invoiceNumber.value || 'No invoice #'}</span>
                          <span>·</span>
                          <span className="font-mono">{poVal}</span>
                          {out.poMatchMethod === 'inferred' && (
                            <span className="text-[#8A5300]">(inferred)</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="tabular-nums font-semibold text-[15px] text-[#202725]">
                          {x?.total.value != null ? fmtMoney(x.total.value, x.currency) : '—'}
                        </div>
                        {x?.invoiceDate.value && (
                          <div className="text-[12px] text-[#5F6863] tabular-nums">
                            {x.invoiceDate.value}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Finding Summary */}
                    <div className="text-[13px] text-[#59625D] leading-snug">
                      <span className="font-medium text-[#202725]">{out.owner}:</span> {out.headline}
                    </div>

                    {/* Bottom Row: Decision Badge + Direct Action Buttons */}
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <DecisionBadge decision={out.decision} size="sm" />

                      <div className="flex items-center gap-2">
                        {isException && (
                          <button
                            type="button"
                            onClick={() =>
                              setDrawerRunId((prev) => (prev === r.id ? null : r.id))
                            }
                            className={cn(
                              'inline-flex items-center gap-1.5 h-8 rounded-[5px] border px-3 text-[13px] font-semibold transition-colors cursor-pointer',
                              drawerRunId === r.id
                                ? 'bg-[#214E50] text-white border-[#214E50]'
                                : 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A] hover:bg-[#F5E8CE]',
                            )}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{drawerRunId === r.id ? 'Close' : 'Resolve'}</span>
                          </button>
                        )}

                        {onOpenRunInWorkbench && (
                          <button
                            type="button"
                            onClick={() => onOpenRunInWorkbench(r.id)}
                            className="inline-flex items-center justify-center h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] text-[#202725] px-3 text-[13px] font-medium transition-colors cursor-pointer"
                          >
                            Review
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Accessible Exception Resolution Drawer / Modal (when operator clicks "Resolve" on an exception row) */}
      {drawerRun && drawerRun.output && (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="exception-drawer-title"
          className="rounded-[6px] border border-[#214E50] bg-[#FFFFFF] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DDE1DB] pb-3.5">
            <div>
              <SectionLabel>Exception Resolution · {drawerRun.output.owner}</SectionLabel>
              <h2
                id="exception-drawer-title"
                className="mt-1 text-[18px] font-semibold text-[#202725] flex items-center gap-2 flex-wrap"
              >
                <span>{drawerRun.extracted?.vendorName.value || drawerRun.fileName}</span>
                <span className="font-mono text-[14px] font-normal text-[#59625D]">
                  {drawerRun.extracted?.invoiceNumber.value ? `#${drawerRun.extracted.invoiceNumber.value}` : ''}
                </span>
                {drawerRun.extracted?.total.value != null && (
                  <span className="text-[16px] font-semibold tabular-nums text-[#202725]">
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
                  className="inline-flex items-center gap-1.5 h-8 text-[13px] font-semibold px-3 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white cursor-pointer"
                >
                  <span>Open full review &amp; PDF</span>
                </button>
              )}
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setDrawerRunId(null)}
                className="h-8 text-[13px] font-medium px-3 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] text-[#202725] cursor-pointer"
              >
                Close (Esc)
              </button>
            </div>
          </div>

          <div className="space-y-2 text-[14px] text-[#202725]">
            <div className="font-semibold">{drawerRun.output.headline}</div>
            <ul className="list-disc pl-5 space-y-1 text-[#202725]">
              {drawerRun.output.reasons.map((reason, idx) => (
                <li key={idx}>
                  <span>{reason.text}</span>{' '}
                  <span className="font-mono text-[12px] text-[#5F6863]">[{reason.code}]</span>
                </li>
              ))}
            </ul>
            <div className="text-[13.5px] text-[#59625D] pt-1">
              <strong className="font-semibold text-[#202725]">Next required action:</strong> {drawerRun.output.nextAction}
            </div>
          </div>

          {errors[drawerRun.id] && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] p-3 text-[13px] text-[#992626]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errors[drawerRun.id]}</span>
            </div>
          )}

          {(() => {
            const policy = store.canApproveRun(drawerRun.id, activeWorkspace);
            const isDupConfirm = Boolean(
              drawerRun.output.approvableIfDuplicateConfirmed && !drawerRun.output.approvableIfPoConfirmed,
            );
            if (policy.allowed) {
              return (
                <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/60 p-4 space-y-3">
                  <div className="text-[13.5px] font-medium text-[#1B5E3A]">
                    {isDupConfirm ? (
                      <>
                        All supplier, arithmetic, and remaining-balance controls passed for{' '}
                        <strong className="font-mono">{drawerRun.output.matchedPO}</strong>. Enter a reviewer note to confirm this is a distinct invoice and approve:
                      </>
                    ) : (
                      <>
                        Inferred <strong className="font-mono">{drawerRun.output.matchedPO}</strong> passed all arithmetic, duplicate, supplier, and remaining-balance controls. Enter a reviewer note to confirm the PO and approve:
                      </>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <label htmlFor={`queue-note-${drawerRun.id}`} className="sr-only">
                      Reviewer note for {drawerRun.extracted?.invoiceNumber.value || drawerRun.fileName}
                    </label>
                    <input
                      id={`queue-note-${drawerRun.id}`}
                      type="text"
                      value={notes[drawerRun.id] || ''}
                      onChange={(e) => setNotes({ ...notes, [drawerRun.id]: e.target.value })}
                      placeholder={
                        isDupConfirm
                          ? 'Required note: e.g., Verified distinct billing period vs prior invoice…'
                          : `Required note: e.g., Confirmed PO ${drawerRun.output.matchedPO} with budget owner…`
                      }
                      className="flex-1 h-9 text-[13.5px] rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-3 text-[#202725]"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleConfirmInQueue(drawerRun.id)}
                        className="inline-flex items-center gap-1.5 h-9 text-[13.5px] font-semibold px-3.5 rounded-[5px] bg-[#1B5E3A] hover:bg-[#14472C] text-white cursor-pointer"
                      >
                        <Check className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {isDupConfirm
                            ? 'Confirm Distinct Invoice & Approve'
                            : `Confirm ${drawerRun.output.matchedPO} & Approve`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectInQueue(drawerRun.id)}
                        className="inline-flex items-center gap-1.5 h-9 text-[13.5px] font-medium px-3 rounded-[5px] border border-[#E8B8B8] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-[13.5px] text-[#59625D]">
                  <Lock className="w-4 h-4 text-[#8A5300] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-[#202725]">Direct approval locked:</strong> {policy.reason}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenRunInWorkbench && (
                    <button
                      type="button"
                      onClick={() => onOpenRunInWorkbench(drawerRun.id)}
                      className="inline-flex items-center gap-1.5 h-9 text-[13.5px] font-semibold px-3.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white cursor-pointer"
                    >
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
                    className="inline-flex items-center gap-1.5 h-9 text-[13.5px] font-medium px-3 rounded-[5px] border border-[#E8B8B8] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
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
