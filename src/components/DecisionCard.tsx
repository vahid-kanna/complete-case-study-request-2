import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  History,
  Info,
  Lock,
  PenLine,
  ShieldAlert,
  TriangleAlert,
  User,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { centsSub, fmtMoney } from '../lib/referenceData';
import { DEFAULT_DEMO_REVIEWER, store, useStore } from '../lib/store';
import type { InvoiceCorrections, Run } from '../lib/types';
import { CorrectionForm } from './CorrectionForm';
import { PdfPreviewPanel } from './PdfPreviewPanel';
import { DECISION_META, DecisionBadge, cn } from './ui';

function formatCorrectionDiff(corr?: Partial<InvoiceCorrections>): string | null {
  if (!corr) return null;
  const parts: string[] = [];
  if (corr.vendorId !== undefined || corr.vendorName !== undefined) {
    parts.push(`Supplier → ${corr.vendorName || corr.vendorId || 'None'}`);
  }
  if (corr.invoiceNumber !== undefined) parts.push(`Invoice # → ${corr.invoiceNumber || 'Missing'}`);
  if (corr.invoiceDate !== undefined) parts.push(`Issue Date → ${corr.invoiceDate || 'Missing'}`);
  if (corr.poNumber !== undefined) parts.push(`PO → ${corr.poNumber || 'None'}`);
  if (corr.currency !== undefined) parts.push(`Currency → ${corr.currency}`);
  if (corr.subtotal !== undefined && corr.subtotal !== null) parts.push(`Subtotal → ${corr.subtotal}`);
  if (corr.tax !== undefined && corr.tax !== null) parts.push(`Tax → ${corr.tax}`);
  if (corr.total !== undefined && corr.total !== null) parts.push(`Total → ${corr.total}`);
  if (corr.lineItems !== undefined) parts.push(`Line items (${corr.lineItems.length} rows)`);
  if (corr.unreadablePagesVerified) parts.push('All PDF pages verified');
  return parts.length ? parts.join(' · ') : null;
}

export function DecisionCard({
  run,
  onCorrectionFormToggle,
}: {
  run: Run;
  onCorrectionFormToggle?: (isOpen: boolean) => void;
}) {
  // Subscribe to store state so live PO/ledger changes immediately update approval eligibility
  useStore((s) => s.pos);
  useStore((s) => s.ledger);

  const isScannedNoText = Boolean(
    run.originalOutput?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT') ||
      run.output?.reasons.some((r) => r.code === 'SCANNED_NO_TEXT'),
  );

  const [reviewReason, setReviewReason] = useState('');
  const [confirmReject, setConfirmReject] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [keyingLayout, setKeyingLayout] = useState<'both' | 'form' | 'pdf'>('both');

  const o = run.output;
  const isPendingHuman = o ? o.decision === 'REVIEW' || o.decision === 'HOLD' : false;
  const correctionCheck = store.canCorrectRun(run.id, run.workspace);

  const [showCorrectionForm, setShowCorrectionForm] = useState<boolean>(
    isScannedNoText && isPendingHuman && correctionCheck.allowed,
  );

  // Sync default open state when switching to a different invoice run
  useEffect(() => {
    const nextOpen = isScannedNoText && isPendingHuman && correctionCheck.allowed;
    setShowCorrectionForm(nextOpen);
    onCorrectionFormToggle?.(nextOpen);
    setConfirmReject(false);
    setActionError(null);
    setActionSuccess(null);
  }, [run.id]);

  // Notify parent when form visibility changes (e.g. so parent hides duplicate PDF preview below)
  useEffect(() => {
    const effectiveOpen = showCorrectionForm && isPendingHuman && correctionCheck.allowed;
    onCorrectionFormToggle?.(effectiveOpen);
  }, [showCorrectionForm, isPendingHuman, correctionCheck.allowed]);

  if (!o) return null;
  const m = DECISION_META[o.decision];
  const approvalCheck = isPendingHuman
    ? store.canApproveRun(run.id, run.workspace)
    : { allowed: false, reason: null, matchedPO: o.matchedPO };

  const workspaceLabel = (run.workspace ?? 'primary') === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  const handleToggleCorrection = (nextState?: boolean) => {
    const target = nextState !== undefined ? nextState : !showCorrectionForm;
    setShowCorrectionForm(target);
    onCorrectionFormToggle?.(target && isPendingHuman && correctionCheck.allowed);
  };

  const handleReviewAction = (action: 'CONFIRM_PO_AND_APPROVE' | 'REJECT') => {
    if (submitting) return;
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);
    try {
      const res = store.reviewRun(run.id, {
        action,
        reason: reviewReason,
        reviewer: DEFAULT_DEMO_REVIEWER,
        workspace: run.workspace,
      });
      if (!res.ok) {
        setActionError(res.error ?? 'Review action could not be completed.');
      } else {
        setReviewReason('');
        setConfirmReject(false);
        setActionSuccess(
          action === 'CONFIRM_PO_AND_APPROVE'
            ? `Confirmed ${o.matchedPO} and recorded invoice as APPROVED in the ${workspaceLabel} demo ledger (not a bank payment or ERP posting).`
            : 'Invoice rejected and recorded in audit trail.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const exportJson = () => {
    const payload = {
      runId: run.id,
      invoiceKey: run.invoiceKey,
      revision: run.revision ?? 1,
      workspace: run.workspace ?? 'primary',
      file: run.fileName,
      sha256: run.fileHash,
      processedAt: new Date(run.finishedAt ?? Date.now()).toISOString(),
      decision: o.decision,
      decisionScopeNote:
        o.decision === 'APPROVED'
          ? 'Approved in local demo ledger only. Does not execute a bank transfer or post to an external ERP.'
          : 'Client-side case-study determination using demo vendor and PO data.',
      headline: o.headline,
      originalDecision: run.originalOutput?.decision ?? o.decision,
      originalHeadline: run.originalOutput?.headline ?? o.headline,
      owner: o.owner,
      nextAction: o.nextAction,
      matchedPO: o.matchedPO,
      poMatchMethod: o.poMatchMethod,
      ruleMatchIndicator: o.confidence,
      reconciliation: o.reconciliation ?? null,
      reasons: o.reasons,
      extracted: run.extracted && {
        vendor: run.extracted.vendorName.value,
        vendorId: run.extracted.vendorId,
        extractedIssuerName: run.extracted.extractedIssuerName ?? null,
        vendorMatchType: run.extracted.vendorMatchType ?? null,
        vendorCandidateId: run.extracted.vendorCandidateId ?? null,
        vendorCandidateName: run.extracted.vendorCandidateName ?? null,
        invoiceNumber: run.extracted.invoiceNumber.value,
        invoiceDate: run.extracted.invoiceDate.value,
        poNumber: run.extracted.poNumber.value,
        currency: run.extracted.currency,
        subtotal: run.extracted.subtotal.value,
        tax: run.extracted.tax.value,
        total: run.extracted.total.value,
        lineItems: run.extracted.lineItems,
        malformedAmounts: run.extracted.malformedAmounts ?? [],
        pageCount: run.extracted.pageCount ?? null,
        unreadablePages: run.extracted.unreadablePages ?? [],
        unreadablePagesVerified: Boolean(run.extracted.unreadablePagesVerified),
        pageReadability: run.extracted.pageReadability ?? [],
      },
      originalExtracted: run.originalExtracted ?? null,
      corrections: run.corrections ?? null,
      auditTrail: run.auditTrail ?? [],
      stages: run.stages.map((s) => ({
        stage: s.name,
        status: s.status,
        ms: s.durationMs,
        logs: s.logs.map((l) => `[${l.level}] ${l.text}`),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${run.id}_decision.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const passCount = run.stages.filter((s) => s.status === 'pass').length;
  const warnCount = run.stages.filter((s) => s.status === 'warn').length;
  const failCount = run.stages.filter((s) => s.status === 'fail').length;
  const skipCount = run.stages.filter((s) => s.status === 'skipped').length;
  const ranCount = passCount + warnCount + failCount;

  const hasEvolution =
    (run.revision ?? 1) > 1 ||
    (run.originalOutput && run.originalOutput.decision !== o.decision) ||
    (run.auditTrail?.length ?? 0) > 1;

  const recon = o.reconciliation;
  const overageAmount = recon
    ? Math.max(0, centsSub(recon.invoiceAmount, recon.remainingBefore))
    : null;

  return (
    <section
      aria-label="Decision summary and audit determination"
      className={cn('animate-[fadeIn_.18s_ease-out] overflow-hidden rounded-md border shadow-2xs', m.bannerCls)}
    >
      {/* 1. What happened & Why? */}
      <div className={cn('flex flex-wrap items-start justify-between gap-4 px-4 sm:px-5 py-4', m.headerBgCls)}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <DecisionBadge d={o.decision} size="lg" />
            {(run.revision ?? 1) > 1 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold tabular-nums text-blue-800">Revision #{run.revision}</span>
              </>
            )}
            {o.matchedPO && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {o.matchedPO} ({o.poMatchMethod === 'inferred' ? 'inferred candidate' : 'explicit on PDF'})
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono text-xs text-slate-600">
              {ranCount} check stage{ranCount === 1 ? '' : 's'} ran{skipCount > 0 ? ` · ${skipCount} skipped` : ''}
            </span>
          </div>
          <h3 className="mt-1.5 text-base sm:text-lg font-semibold tracking-tight text-slate-900">{o.headline}</h3>
          {o.decision === 'APPROVED' && (
            <p className="mt-1 text-xs text-slate-600">
              Scope note: Recorded in the browser-local <strong>{workspaceLabel}</strong> demo ledger and deducted from the demo PO balance. No real bank payment or ERP voucher posting occurs.
            </p>
          )}
          {run.originalOutput && (run.originalOutput.decision !== o.decision || (run.revision ?? 1) > 1) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium text-slate-500">Original automated outcome:</span>
              <DecisionBadge d={run.originalOutput.decision} />
              <span className="text-slate-600">— {run.originalOutput.headline}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isPendingHuman && correctionCheck.allowed && (
            <button
              type="button"
              onClick={() => handleToggleCorrection()}
              aria-expanded={showCorrectionForm}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isScannedNoText ? 'Manual Data Keying' : 'Edit & Revalidate Fields'}</span>
              {showCorrectionForm ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {/* 2. Supporting Evidence Summary (Key-Value Financial Comparison + Findings) */}
      <div className="border-b border-slate-200/80 bg-white px-4 sm:px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800">
            Why this decision was reached &amp; supporting evidence
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums text-slate-500">
            <span className="text-emerald-700">{passCount} Passed</span>
            {warnCount > 0 && <span className="text-amber-700">{warnCount} Review Flag{warnCount > 1 ? 's' : ''}</span>}
            {failCount > 0 && <span className="text-rose-700">{failCount} Failed</span>}
            {skipCount > 0 && <span className="text-slate-500">{skipCount} Skipped</span>}
          </div>
        </div>

        {/* Structured Key-Value Financial Comparison Table when PO reconciliation exists */}
        {recon && (
          <div className="overflow-x-auto rounded-md border border-slate-200/90 bg-slate-50/70">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200/80 text-left text-slate-500">
                  <th className="py-2 pl-3 pr-2 font-medium">Matched PO</th>
                  <th className="py-2 px-2 text-right font-medium">Invoice amount</th>
                  <th className="py-2 px-2 text-right font-medium">Remaining PO balance</th>
                  <th className="py-2 px-2 text-right font-medium">Amount over</th>
                  <th className="py-2 pl-2 pr-3 text-right font-medium">Max overbilling allowance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="font-mono tabular-nums text-slate-900">
                  <td className="py-2 pl-3 pr-2 font-semibold">
                    {recon.poNumber}{' '}
                    <span className="font-sans font-normal text-slate-500">
                      ({recon.committed ? 'committed in demo ledger' : 'uncommitted'})
                    </span>
                  </td>
                  <td className="py-2 px-2 text-right font-semibold">{fmtMoney(recon.invoiceAmount)}</td>
                  <td className="py-2 px-2 text-right font-semibold">{fmtMoney(recon.remainingBefore)}</td>
                  <td
                    className={cn(
                      'py-2 px-2 text-right font-semibold',
                      overageAmount && overageAmount > 0 ? 'text-rose-700' : 'text-emerald-700',
                    )}
                  >
                    {overageAmount && overageAmount > 0 ? `+${fmtMoney(overageAmount)}` : '$0.00 (within balance)'}
                  </td>
                  <td className="py-2 pl-2 pr-3 text-right">+{fmtMoney(recon.toleranceApplied)}</td>
                </tr>
              </tbody>
            </table>
            <div className="border-t border-slate-200/70 px-3 py-1.5 text-[11px] text-slate-600">
              Maximum overbilling allowance: min(2% of remaining PO balance, USD 500). Partial billing permitted.
            </div>
          </div>
        )}

        <ul className="divide-y divide-slate-100">
          {o.reasons.map((r, i) => (
            <li key={i} className="flex items-start gap-2.5 py-2 first:pt-1 last:pb-0.5 text-sm leading-relaxed text-slate-800">
              {r.severity === 'block' ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              ) : r.severity === 'warn' ? (
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <span>{r.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* 3. What should happen next? (Next Step & Responsible Owner) */}
      <div className="grid border-b border-slate-200/80 bg-white sm:grid-cols-[1fr_240px] divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80">
        <div className="px-4 sm:px-5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>What should happen next</span>
          </div>
          <div className="mt-0.5 text-sm font-medium text-slate-900 leading-snug">{o.nextAction}</div>
        </div>
        <div className="px-4 sm:px-5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <User className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Responsible owner</span>
          </div>
          <div className="mt-0.5 text-sm font-semibold text-slate-900">{o.owner}</div>
        </div>
      </div>

      {actionSuccess && (
        <div role="status" className="border-b border-emerald-200 bg-emerald-50/80 px-4 sm:px-5 py-2.5 text-xs font-medium text-emerald-900">
          {actionSuccess}
        </div>
      )}

      {/* 4. What actions are permitted right now? (Policy-enforced human review bar) */}
      {isPendingHuman && (
        <div className="border-b border-slate-200/80 bg-slate-50/90 px-4 sm:px-5 py-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">Permitted reviewer actions</span>
            <span className="font-mono text-xs text-slate-500">Reviewer: {DEFAULT_DEMO_REVIEWER}</span>
          </div>

          {approvalCheck.allowed ? (
            <div className="rounded-md border border-emerald-200/90 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-950">
              <strong>Confirming {o.matchedPO} &amp; approving</strong> will record this invoice in the{' '}
              <strong>{workspaceLabel}</strong> demo ledger and add{' '}
              <strong>{fmtMoney(run.extracted?.total.value, run.extracted?.currency)}</strong> to {o.matchedPO}&apos;s billed-to-date balance.
            </div>
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-amber-200/90 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                <span>{approvalCheck.reason}</span>
              </div>
              {correctionCheck.allowed && !showCorrectionForm && (
                <button
                  type="button"
                  onClick={() => handleToggleCorrection(true)}
                  className="font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
                >
                  {isScannedNoText ? 'Open Manual Data Keying →' : 'Edit & revalidate fields →'}
                </button>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor={`review-reason-${run.id}`} className="block text-xs font-medium text-slate-700">
              Reviewer audit note <span className="text-rose-600">*</span> (enter your own brief reason; recorded in the revision history)
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                id={`review-reason-${run.id}`}
                type="text"
                value={reviewReason}
                onChange={(e) => {
                  setReviewReason(e.target.value);
                  if (actionError) setActionError(null);
                }}
                placeholder={
                  approvalCheck.allowed
                    ? `Enter your reason for confirming ${o.matchedPO} or rejecting this invoice…`
                    : 'Enter your reason for rejecting this invoice…'
                }
                className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700"
              />
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {approvalCheck.allowed ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleReviewAction('CONFIRM_PO_AND_APPROVE')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Confirm {o.matchedPO} &amp; Approve</span>
                  </button>
                ) : (
                  <span
                    title={approvalCheck.reason ?? 'Direct approval blocked by policy'}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Direct approval locked</span>
                  </span>
                )}

                {!confirmReject ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      if (!reviewReason.trim()) {
                        setActionError('Please enter a reviewer audit note before rejecting this invoice.');
                        return;
                      }
                      setActionError(null);
                      setConfirmReject(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject Invoice</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs">
                    <span className="font-semibold text-rose-900">Reject permanently?</span>
                    <button
                      type="button"
                      onClick={() => setConfirmReject(false)}
                      className="rounded-xs border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleReviewAction('REJECT')}
                      className="rounded-xs bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      Confirm Rejection
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {actionError && (
            <div role="alert" className="text-xs font-medium text-rose-700">
              {actionError}
            </div>
          )}
        </div>
      )}

      {/* Interactive Field Correction / Manual Data Keying Form (kept mounted with hidden class so entered drafts are preserved when collapsed or toggled) */}
      {isPendingHuman && correctionCheck.allowed && (
        <div
          hidden={!showCorrectionForm}
          className={cn(
            'border-b border-slate-200/80 bg-slate-50/60 px-4 sm:px-5 py-4 space-y-3',
            !showCorrectionForm && 'hidden',
          )}
        >
          {/* Mobile / Tablet view switcher so users can inspect PDF and Form without unmounting or losing state */}
          <div className="flex flex-wrap items-center justify-between gap-2 xl:hidden">
            <span className="text-xs font-semibold text-slate-700">
              Switch view (entered values are preserved):
            </span>
            <div role="group" aria-label="Keying workspace layout" className="inline-flex rounded-md bg-slate-200/80 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setKeyingLayout('both')}
                aria-pressed={keyingLayout === 'both'}
                className={cn(
                  'inline-flex items-center gap-1 rounded-xs px-2.5 py-1 transition-colors',
                  keyingLayout === 'both' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600',
                )}
              >
                <Columns2 className="h-3 w-3" aria-hidden="true" />
                <span>Stacked (Both)</span>
              </button>
              <button
                type="button"
                onClick={() => setKeyingLayout('form')}
                aria-pressed={keyingLayout === 'form'}
                className={cn(
                  'rounded-xs px-2.5 py-1 transition-colors',
                  keyingLayout === 'form' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600',
                )}
              >
                Form Only
              </button>
              <button
                type="button"
                onClick={() => setKeyingLayout('pdf')}
                aria-pressed={keyingLayout === 'pdf'}
                className={cn(
                  'rounded-xs px-2.5 py-1 transition-colors',
                  keyingLayout === 'pdf' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600',
                )}
              >
                PDF Only
              </button>
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-12 items-start">
            <div
              className={cn(
                'min-w-0 xl:col-span-7',
                keyingLayout === 'pdf' && 'hidden xl:block',
              )}
            >
              <CorrectionForm
                key={run.id}
                run={run}
                onApplied={(updated) => {
                  if (updated.output?.decision === 'APPROVED' || updated.output?.decision === 'REJECTED') {
                    handleToggleCorrection(false);
                  }
                }}
              />
            </div>
            {showCorrectionForm && (
              <div
                className={cn(
                  'min-w-0 xl:col-span-5',
                  keyingLayout === 'form' && 'hidden xl:block',
                )}
              >
                <div className="mb-2 text-xs font-semibold text-slate-700">
                  Reference Document ({run.fileName})
                </div>
                <PdfPreviewPanel run={run} heightClass="h-[480px]" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Readable Activity & Revision History */}
      {(run.auditTrail?.length ?? 0) > 0 && (
        <div className="border-b border-slate-200/80 bg-slate-50/40 px-4 sm:px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>Revision &amp; Audit History ({run.auditTrail!.length})</span>
            </div>
            {hasEvolution && (
              <span className="font-mono text-xs text-slate-500">
                Original extraction &amp; decision preserved
              </span>
            )}
          </div>
          <ol className="mt-2.5 space-y-2">
            {run.auditTrail!.map((ev, idx) => {
              const diffSummary = formatCorrectionDiff(ev.corrections ?? ev.changes);
              const badgeDecision = ev.decisionAfter ?? ev.decision;
              return (
                <li
                  key={ev.id || idx}
                  className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 rounded-md border border-slate-200/80 bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-slate-800">{ev.action}</span>
                      {ev.revision && (
                        <span className="font-mono text-xs text-blue-700">· Rev #{ev.revision}</span>
                      )}
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-500">{ev.actor}</span>
                    </div>
                    <div className="mt-0.5 text-slate-800">{ev.reason}</div>
                    {diffSummary && (
                      <div className="mt-1 font-mono text-xs text-slate-500">
                        Changed: {diffSummary}
                      </div>
                    )}
                    {ev.confirmedPO && (
                      <div className="mt-0.5 font-mono text-xs text-emerald-700">
                        Confirmed PO: {ev.confirmedPO}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {ev.decisionBefore && badgeDecision && ev.decisionBefore !== badgeDecision ? (
                      <div className="flex items-center gap-1">
                        <DecisionBadge d={ev.decisionBefore} />
                        <span className="text-slate-400" aria-hidden="true">→</span>
                        <DecisionBadge d={badgeDecision} />
                      </div>
                    ) : (
                      badgeDecision && <DecisionBadge d={badgeDecision} />
                    )}
                    <span className="font-mono text-xs tabular-nums text-slate-500">
                      {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Secondary Technical Disclosure (Rule codes, Run ID, SHA-256, heuristic indicator) */}
      <details className="bg-slate-50/70 px-4 sm:px-5 py-2.5 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
          Technical details (reason codes, run ID, SHA-256 hash &amp; heuristic rule-match indicator)
        </summary>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-2 font-mono text-xs text-slate-600">
          <div>
            <span className="text-slate-500">Run ID:</span> {run.id} (Rev #{run.revision ?? 1})
          </div>
          <div>
            <span className="text-slate-500">Workspace:</span> {workspaceLabel}
          </div>
          <div className="sm:col-span-2 truncate" title={run.fileHash}>
            <span className="text-slate-500">File SHA-256:</span> {run.fileHash || 'N/A'}
          </div>
          <div>
            <span className="text-slate-500">Rule-match indicator (heuristic, not statistical confidence):</span>{' '}
            {Math.round(o.confidence * 100)}%
          </div>
          <div>
            <span className="text-slate-500">Reason codes:</span> {o.reasons.map((r) => r.code).join(', ')}
          </div>
        </div>
      </details>
    </section>
  );
}
