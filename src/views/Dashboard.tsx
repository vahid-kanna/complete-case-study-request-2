import { ArrowUpRight, Check, Download, FileEdit, FileStack, Lock, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DecisionCard } from '../components/DecisionCard';
import { ExtractedPanel } from '../components/ExtractedPanel';
import { PdfPreviewPanel } from '../components/PdfPreviewPanel';
import { RunTimeline } from '../components/RunTimeline';
import { Card, DECISION_META, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { centsAdd, fmtMoney, isValidMoneyValue } from '../lib/referenceData';
import { DEFAULT_DEMO_REVIEWER, store, useStore } from '../lib/store';
import type { Decision, Run } from '../lib/types';

const DECISIONS: Decision[] = ['APPROVED', 'REVIEW', 'HOLD', 'REJECTED'];

/**
 * Protects CSV exports against spreadsheet formula injection (CSV Injection / CWE-1236).
 * Any cell string whose first non-whitespace character is '=', '+', '-', '@', '\t', or '\r'
 * (and is not a plain finite number) is prefixed with a single quote ("'") before CSV quoting.
 */
export function sanitizeCsvCell(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') {
    return Number.isFinite(v) ? String(v) : '';
  }
  let s = String(v);
  const trimmedLeading = s.replace(/^[ \t\r\n]+/, '');
  if (
    trimmedLeading.length > 0 &&
    /^[=+\-@\t\r]/.test(trimmedLeading) &&
    !/^-[0-9]+(\.[0-9]+)?$/.test(trimmedLeading)
  ) {
    s = `'${s}`;
  }
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Returns true if and only if the run was automatically approved on its initial pass
 * without human PO confirmation or manual field corrections.
 */
export function isTouchlessApproval(r: Run): boolean {
  if (r.output?.decision !== 'APPROVED') return false;
  if ((r.revision ?? 1) > 1) return false;
  if (r.auditTrail?.some((a) => a.action === 'RESOLUTION' || a.action === 'CORRECTION')) return false;
  return true;
}

export function Dashboard({
  onGoRun,
  onOpenRunInWorkbench,
}: {
  onGoRun: () => void;
  onOpenRunInWorkbench?: (runId: string) => void;
}) {
  const runs = useStore((s) => s.runs);
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  useStore((s) => s.pos);
  useStore((s) => s.ledger);
  const [filter, setFilter] = useState<Decision | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerCorrectionOpen, setDrawerCorrectionOpen] = useState<boolean>(false);
  const [queueReasons, setQueueReasons] = useState<Record<string, string>>({});
  const [queueErrors, setQueueErrors] = useState<Record<string, string | null>>({});
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);

  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);

  const selected = useMemo(() => (selectedId ? (runs.find((r) => r.id === selectedId) ?? null) : null), [runs, selectedId]);

  const openRunDrawer = (runId: string, triggerEl?: HTMLElement | null) => {
    if (triggerEl) lastTriggerRef.current = triggerEl;
    setSelectedId(runId);
  };

  const closeRunDrawer = () => {
    setSelectedId(null);
    setDrawerCorrectionOpen(false);
    if (lastTriggerRef.current) {
      const el = lastTriggerRef.current;
      setTimeout(() => el.focus(), 0);
    }
  };

  // Focus management: initial focus, Escape key, and Tab / Shift+Tab focus containment inside modal drawer
  useEffect(() => {
    if (!selectedId) return;
    closeButtonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRunDrawer();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        const visibleFocusable = Array.from(focusable).filter(
          (el) => !el.closest('[hidden]') && el.offsetParent !== null,
        );
        if (visibleFocusable.length === 0) return;
        const first = visibleFocusable[0];
        const last = visibleFocusable[visibleFocusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !drawerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId]);

  const done = runs.filter((r) => r.status === 'done' && r.output);
  const stats = useMemo(() => {
    const by = Object.fromEntries(DECISIONS.map((d) => [d, done.filter((r) => r.output!.decision === d)])) as Record<Decision, Run[]>;

    const sumUsd = (rs: Run[]) =>
      rs.reduce((a, r) => {
        const tot = r.extracted?.total.value;
        const cur = r.extracted?.currency ?? 'USD';
        return cur === 'USD' && tot != null && isValidMoneyValue(tot) && tot > 0 ? centsAdd(a, tot) : a;
      }, 0);

    const countNonUsd = (rs: Run[]) =>
      rs.filter((r) => {
        const cur = r.extracted?.currency ?? 'USD';
        return cur !== 'USD';
      }).length;

    const touchlessCount = by.APPROVED.filter(isTouchlessApproval).length;
    const assistedApprovedCount = by.APPROVED.length - touchlessCount;

    return {
      by,
      approvedUsdValue: sumUsd(by.APPROVED),
      approvedNonUsdCount: countNonUsd(by.APPROVED),
      blockedUsdValue: centsAdd(sumUsd(by.REJECTED), sumUsd(by.HOLD)),
      blockedNonUsdCount: countNonUsd([...by.REJECTED, ...by.HOLD, ...by.REVIEW]),
      touchlessCount,
      assistedApprovedCount,
      touchlessRate: done.length ? touchlessCount / done.length : 0,
    };
  }, [done]);

  const list = done.filter(
    (r) =>
      (filter === 'ALL' || r.output!.decision === filter) &&
      (!q ||
        [r.fileName, r.id, r.extracted?.vendorName.value, r.extracted?.invoiceNumber.value, r.output?.matchedPO]
          .join(' ')
          .toLowerCase()
          .includes(q.toLowerCase())),
  );

  const exportCsv = () => {
    const headers = [
      'Workspace',
      'Run ID',
      'Revision',
      'Timestamp',
      'File',
      'Vendor',
      'Invoice Number',
      'Issue Date',
      'Currency',
      'Total',
      'Matched PO',
      'Match Method',
      'Decision',
      'Touchless',
      'Owner',
      'Next Action',
      'Reason Codes',
    ];
    const rows = list.map((r) => [
      r.workspace,
      r.id,
      r.revision ?? 1,
      new Date(r.startedAt).toISOString(),
      r.fileName,
      r.extracted?.vendorName.value ?? '',
      r.extracted?.invoiceNumber.value ?? '',
      r.extracted?.invoiceDate.value ?? '',
      r.extracted?.currency ?? 'UNKNOWN',
      r.extracted?.total.value != null && Number.isFinite(r.extracted.total.value) ? r.extracted.total.value.toFixed(2) : '',
      r.output?.matchedPO ?? '',
      r.output?.poMatchMethod ?? 'none',
      r.output?.decision ?? '',
      isTouchlessApproval(r) ? 'true' : 'false',
      r.output?.owner ?? '',
      r.output?.nextAction ?? '',
      (r.output?.reasons.map((x) => x.code) ?? []).join(';'),
    ]);
    const csv = [headers.map(sanitizeCsvCell).join(','), ...rows.map((row) => row.map(sanitizeCsvCell).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zamp_ap_demo_ledger_${activeWorkspace}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const queue = done.filter((r) => r.output!.decision === 'REVIEW' || r.output!.decision === 'HOLD');
  const byOwner = queue.reduce<Record<string, Run[]>>((acc, r) => {
    (acc[r.output!.owner] ??= []).push(r);
    return acc;
  }, {});

  const handleQueueAction = (r: Run, action: 'CONFIRM_PO_AND_APPROVE' | 'REJECT') => {
    const reasonText = (queueReasons[r.id] ?? '').trim();
    const res = store.reviewRun(r.id, {
      action,
      reason: reasonText,
      reviewer: DEFAULT_DEMO_REVIEWER,
      workspace: r.workspace,
    });
    if (!res.ok) {
      setQueueErrors((prev) => ({ ...prev, [r.id]: res.error ?? 'Review action failed.' }));
    } else {
      setQueueErrors((prev) => ({ ...prev, [r.id]: null }));
      setQueueReasons((prev) => ({ ...prev, [r.id]: '' }));
      if (confirmRejectId === r.id) setConfirmRejectId(null);
    }
  };

  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  if (!done.length) {
    return (
      <Card className="flex min-h-[400px] flex-col items-center justify-center p-8 sm:p-10 text-center">
        <FileStack className="h-8 w-8 text-slate-400" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-slate-900">
          No Processed Invoices in {workspaceLabel}
        </h1>
        <p className="mt-1.5 max-w-md text-sm leading-relaxed text-slate-600">
          Processed invoices, audit trails, exception routing queues, and demo ledger metrics for {workspaceLabel} will appear here once you process an invoice in the Workbench.
        </p>
        <button
          type="button"
          onClick={onGoRun}
          className="mt-5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
        >
          Go to Workbench
        </button>
      </Card>
    );
  }

  const kpis = [
    {
      label: `Processed (${workspaceLabel})`,
      value: String(done.length),
      sub: `Demo workspace runs (${runs.length - done.length} in flight)`,
    },
    {
      label: 'Touchless Auto-Approved',
      value: `${stats.touchlessCount} / ${done.length} (${Math.round(stats.touchlessRate * 100)}%)`,
      sub:
        stats.assistedApprovedCount > 0
          ? `${stats.touchlessCount} 1st-pass auto · ${stats.assistedApprovedCount} human-resolved`
          : `${stats.touchlessCount} of ${done.length} approved on 1st pass without human edits`,
    },
    {
      label: 'Demo Ledger Approved (USD)',
      value: fmtMoney(stats.approvedUsdValue, 'USD'),
      sub:
        stats.approvedNonUsdCount > 0
          ? `USD only (${stats.approvedNonUsdCount} non-USD excluded) · Not paid`
          : 'Recorded against demo USD POs (not bank paid)',
    },
    {
      label: 'Blocked / Held Total (USD)',
      value: fmtMoney(stats.blockedUsdValue, 'USD'),
      sub:
        stats.blockedNonUsdCount > 0
          ? `Held/rejected (${stats.blockedNonUsdCount} non-USD excluded) — not confirmed savings`
          : 'Held or rejected by controls (not confirmed savings)',
    },
    {
      label: 'Open Exceptions',
      value: `${queue.length} / ${done.length}`,
      sub: `${stats.by.REVIEW.length} Needs Review · ${stats.by.HOLD.length} On Hold`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Title & Export Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <SectionLabel>Demo Verification Ledger · {workspaceLabel}</SectionLabel>
          <h1 className="mt-0.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
            Invoice Processing History &amp; Exception Queue
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Showing browser-local demo state for <strong>{workspaceLabel}</strong>. Monetary totals include USD invoices only and exclude non-USD/unknown-currency runs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={!list.length}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV ({list.length})</span>
          </button>
        </div>
      </div>

      {/* Unified Hairline-Divided KPI Strip */}
      <Card className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden">
        {kpis.map((k) => (
          <div key={k.label} className="px-4 sm:px-5 py-4">
            <div className="text-xs font-medium text-slate-500">{k.label}</div>
            <div className="mt-1.5 font-mono text-lg sm:text-xl font-semibold tracking-tight tabular-nums text-slate-900">{k.value}</div>
            <div className="mt-0.5 text-xs text-slate-500">{k.sub}</div>
          </div>
        ))}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px] items-start">
        {/* Left: Run History Table */}
        <Card className="min-w-0 overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 sm:px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">Processed Invoices ({list.length})</h2>
              <div className="relative flex items-center w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <label htmlFor="search-history-input" className="sr-only">
                  Search processed invoices
                </label>
                <input
                  id="search-history-input"
                  type="search"
                  aria-label="Search processed invoices"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search supplier, invoice #, PO…"
                  className="w-full rounded-md border border-slate-200 bg-slate-50/60 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white"
                />
              </div>
            </div>

            {/* Outcome Distribution Bar */}
            <div className="mt-3 flex h-2 overflow-hidden rounded-xs bg-slate-100" aria-hidden="true">
              {DECISIONS.map((d) =>
                stats.by[d].length ? (
                  <div
                    key={d}
                    className={DECISION_META[d].barCls}
                    style={{ width: `${(stats.by[d].length / done.length) * 100}%` }}
                    title={`${DECISION_META[d].label}: ${stats.by[d].length}`}
                  />
                ) : null,
              )}
            </div>

            {/* Segmented Filter Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Filter invoices by decision" className="inline-flex flex-wrap rounded-md bg-slate-100 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setFilter('ALL')}
                  aria-pressed={filter === 'ALL'}
                  className={cn(
                    'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                    filter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  All ({done.length})
                </button>
                {DECISIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setFilter(d)}
                    aria-pressed={filter === d}
                    className={cn(
                      'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                      filter === d ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900',
                    )}
                  >
                    {DECISION_META[d].label} ({stats.by[d].length})
                  </button>
                ))}
              </div>
              {(filter !== 'ALL' || q) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('ALL');
                    setQ('');
                  }}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                >
                  Reset filters
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-4 sm:pl-5 pr-3 font-medium">Supplier &amp; File</th>
                  <th className="py-2.5 pr-3 font-medium">Invoice #</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Amount &amp; Currency</th>
                  <th className="py-2.5 pr-3 font-medium">Matched PO</th>
                  <th className="py-2.5 pr-3 font-medium">Decision</th>
                  <th className="py-2.5 pr-3 font-medium">Next Action</th>
                  <th className="py-2.5 pr-4 sm:pr-5 text-right font-medium">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((r) => {
                  const isSelected = selectedId === r.id;
                  const cur = r.extracted?.currency ?? 'UNKNOWN';
                  return (
                    <tr
                      key={r.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        openRunDrawer(r.id, e.currentTarget);
                      }}
                      className={cn(
                        'cursor-pointer transition-colors',
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/90',
                      )}
                    >
                      <td className="py-3 pl-4 sm:pl-5 pr-3">
                        <button
                          type="button"
                          onClick={(e) => openRunDrawer(r.id, e.currentTarget)}
                          className="text-left font-semibold text-slate-900 hover:text-blue-700 focus-visible:underline"
                        >
                          {r.extracted?.vendorName.value ?? 'Unidentified Supplier'}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-slate-500">
                          <span>{r.fileName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{r.id}</span>
                          {(r.revision ?? 1) > 1 && (
                            <span className="font-semibold text-blue-700">· Rev #{r.revision}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                        {r.extracted?.invoiceNumber.value ?? r.fileName}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        <div>{fmtMoney(r.extracted?.total.value, cur)}</div>
                        <div className="text-xs font-normal text-slate-500">{cur}</div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {r.output!.matchedPO ?? '—'}
                        {r.output!.poMatchMethod === 'inferred' && (
                          <span className="ml-1 font-sans text-xs text-amber-800">(inferred)</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <DecisionBadge d={r.output!.decision} />
                      </td>
                      <td className="py-3 pr-3 max-w-[240px] text-xs text-slate-700">
                        <div className="line-clamp-2">{r.output!.nextAction}</div>
                        <div className="mt-0.5 text-slate-500">Owner: {r.output!.owner}</div>
                      </td>
                      <td className="py-3 pr-4 sm:pr-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => openRunDrawer(r.id, e.currentTarget)}
                          aria-label={`Review invoice ${r.extracted?.invoiceNumber.value ?? r.fileName}`}
                          className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <span>Review invoice</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!list.length && (
              <div className="py-10 text-center text-xs text-slate-500">
                No processed invoices match your current filter criteria.
              </div>
            )}
          </div>
        </Card>

        {/* Right: Exception Queue */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 sm:px-5 py-4">
            <SectionLabel>Operator Action Required</SectionLabel>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">
              Exception Review Queue ({queue.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Invoices awaiting PO confirmation, manual data keying, or field correction in {workspaceLabel}.
            </p>
          </div>

          {queue.length > 0 ? (
            <div className="divide-y divide-slate-200/80">
              {Object.entries(byOwner).map(([owner, rs]) => (
                <div key={owner} className="p-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>Assigned to: {owner}</span>
                    <span className="font-mono text-slate-500">{rs.length}</span>
                  </div>
                  <div className="divide-y divide-slate-100 border-t border-slate-100">
                    {rs.map((r) => {
                      const policy = store.canApproveRun(r.id, r.workspace);
                      const correctionPolicy = store.canCorrectRun(r.id, r.workspace);
                      const isManualKeying = r.output!.reasons.some((x) =>
                        ['SCANNED_NO_TEXT', 'NO_TEXT_LAYER', 'OCR_MANUAL_ENTRY'].includes(x.code),
                      );
                      const err = queueErrors[r.id];
                      const isConfirmingReject = confirmRejectId === r.id;
                      return (
                        <div key={r.id} className="py-3 first:pt-2.5 last:pb-0.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={(e) => openRunDrawer(r.id, e.currentTarget)}
                              className="text-left text-xs font-semibold text-slate-900 hover:text-blue-700 truncate"
                            >
                              {r.extracted?.vendorName.value ?? r.fileName} · {fmtMoney(r.extracted?.total.value, r.extracted?.currency)}
                            </button>
                            <DecisionBadge d={r.output!.decision} />
                          </div>
                          <p className="text-xs leading-relaxed text-slate-600">{r.output!.nextAction}</p>

                          {policy.allowed && (
                            <p className="text-xs text-emerald-900 bg-emerald-50/70 border border-emerald-200/80 rounded-xs px-2 py-1">
                              Confirming {r.output!.matchedPO} records approval in the {workspaceLabel} demo ledger and updates {r.output!.matchedPO}&apos;s balance.
                            </p>
                          )}

                          <div>
                            <label htmlFor={`queue-reason-${r.id}`} className="block text-xs font-medium text-slate-700 mb-1">
                              Reviewer audit note <span className="text-rose-600">*</span> (enter your own brief reason)
                            </label>
                            <input
                              id={`queue-reason-${r.id}`}
                              type="text"
                              value={queueReasons[r.id] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQueueReasons((prev) => ({ ...prev, [r.id]: val }));
                                if (err) setQueueErrors((prev) => ({ ...prev, [r.id]: null }));
                              }}
                              placeholder={
                                policy.allowed
                                  ? `Enter reason to confirm ${r.output!.matchedPO} or reject…`
                                  : 'Enter reason to reject…'
                              }
                              className="w-full rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {policy.allowed ? (
                              <button
                                type="button"
                                onClick={() => handleQueueAction(r, 'CONFIRM_PO_AND_APPROVE')}
                                className="inline-flex items-center gap-1 rounded-xs bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>Confirm {r.output!.matchedPO} &amp; Approve</span>
                              </button>
                            ) : correctionPolicy.allowed ? (
                              <button
                                type="button"
                                onClick={(e) => openRunDrawer(r.id, e.currentTarget)}
                                className="inline-flex items-center gap-1 rounded-xs border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
                              >
                                <FileEdit className="h-3 w-3" aria-hidden="true" />
                                <span>{isManualKeying ? 'Manual Data Keying' : 'Edit & Revalidate'}</span>
                              </button>
                            ) : (
                              <span
                                title={policy.reason ?? 'Direct approval blocked by policy'}
                                className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap shrink-0"
                              >
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                <span>Approval Locked</span>
                              </span>
                            )}

                            {!isConfirmingReject ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!(queueReasons[r.id] ?? '').trim()) {
                                    setQueueErrors((prev) => ({
                                      ...prev,
                                      [r.id]: 'Please enter a reviewer audit note before rejecting.',
                                    }));
                                    return;
                                  }
                                  setQueueErrors((prev) => ({ ...prev, [r.id]: null }));
                                  setConfirmRejectId(r.id);
                                }}
                                className="inline-flex items-center gap-1 rounded-xs border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 whitespace-nowrap shrink-0"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                                <span>Reject</span>
                              </button>
                            ) : (
                              <div className="inline-flex items-center gap-1 rounded-xs border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => setConfirmRejectId(null)}
                                  className="rounded-xs border border-slate-300 bg-white px-1.5 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleQueueAction(r, 'REJECT')}
                                  className="rounded-xs bg-rose-700 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-800"
                                >
                                  Confirm Reject
                                </button>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={(e) => openRunDrawer(r.id, e.currentTarget)}
                              className="ml-auto text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                            >
                              Review invoice →
                            </button>
                          </div>

                          {err && (
                            <div role="alert" className="text-xs font-medium text-rose-700">
                              {err}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No exceptions pending human review. All processed invoices in {workspaceLabel} have reached a terminal state.
            </div>
          )}
        </Card>
      </div>

      {/* Focus-Contained Slide-Over Invoice Inspector Drawer */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Invoice review details for ${selected.fileName}`}
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
          onClick={closeRunDrawer}
        >
          <div
            ref={drawerRef}
            className="h-full w-full max-w-5xl overflow-y-auto border-l border-slate-200 bg-[#f8fafc] p-4 sm:p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500">
                  <span>{selected.id}</span>
                  {(selected.revision ?? 1) > 1 && (
                    <span className="font-semibold text-blue-800">· Revision #{selected.revision}</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{new Date(selected.startedAt).toLocaleString()}</span>
                </div>
                <h2 className="mt-1 truncate text-lg sm:text-xl font-semibold tracking-tight text-slate-900">
                  {selected.fileName}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onOpenRunInWorkbench && (
                  <button
                    type="button"
                    onClick={() => onOpenRunInWorkbench(selected.id)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <span>Open in Workbench</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closeRunDrawer}
                  aria-label="Close invoice review drawer"
                  className="rounded-md border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="space-y-5">
              <DecisionCard
                run={selected}
                onCorrectionFormToggle={(open) => setDrawerCorrectionOpen(open)}
              />

              {/* Side-by-Side Source PDF & Extracted Evidence (deduplicated when CorrectionForm already shows PDF) */}
              {(!drawerCorrectionOpen || selected.extracted) && (
                <div className={cn('grid gap-5 items-start', !drawerCorrectionOpen && selected.extracted && 'xl:grid-cols-2')}>
                  {!drawerCorrectionOpen && (
                    <Card className="p-4 sm:p-5">
                      <SectionLabel>Source Document</SectionLabel>
                      <h3 className="mt-0.5 mb-3 text-sm font-semibold text-slate-900">
                        Vendor Invoice PDF &amp; Integrity Check
                      </h3>
                      <PdfPreviewPanel run={selected} heightClass="h-[460px]" />
                    </Card>
                  )}

                  {selected.extracted && (
                    <Card className="p-4 sm:p-5">
                      <SectionLabel>Verification Evidence</SectionLabel>
                      <h3 className="mt-0.5 mb-3 text-sm font-semibold text-slate-900">
                        Extracted Fields &amp; PO Reconciliation
                      </h3>
                      <ExtractedPanel
                        x={selected.extracted}
                        originalExtracted={selected.originalExtracted}
                        matchedPONumber={selected.output?.matchedPO}
                        reconciliation={selected.output?.reconciliation}
                      />
                    </Card>
                  )}
                </div>
              )}

              <Card className="p-4 sm:p-5">
                <SectionLabel>Processing Details</SectionLabel>
                <h3 className="mt-0.5 mb-3 text-sm font-semibold text-slate-900">Stage-by-Stage Verification Log</h3>
                <RunTimeline run={selected} />
              </Card>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
