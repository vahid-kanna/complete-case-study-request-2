import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
        setActionSuccess(
          action === 'CONFIRM_PO_AND_APPROVE'
            ? `Confirmed ${o.matchedPO} and approved invoice.`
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
      headline: o.headline,
      originalDecision: run.originalOutput?.decision ?? o.decision,
      originalHeadline: run.originalOutput?.headline ?? o.headline,
      owner: o.owner,
      nextAction: o.nextAction,
      matchedPO: o.matchedPO,
      poMatchMethod: o.poMatchMethod,
      confidence: o.confidence,
      reconciliation: o.reconciliation ?? null,
      reasons: o.reasons,
      extracted: run.extracted && {
        vendor: run.extracted.vendorName.value,
        vendorId: run.extracted.vendorId,
        invoiceNumber: run.extracted.invoiceNumber.value,
        invoiceDate: run.extracted.invoiceDate.value,
        poNumber: run.extracted.poNumber.value,
        currency: run.extracted.currency,
        subtotal: run.extracted.subtotal.value,
        tax: run.extracted.tax.value,
        total: run.extracted.total.value,
        lineItems: run.extracted.lineItems,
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

  const hasEvolution =
    (run.revision ?? 1) > 1 ||
    (run.originalOutput && run.originalOutput.decision !== o.decision) ||
    (run.auditTrail?.length ?? 0) > 1;

  const quickReviewNotes = approvalCheck.allowed
    ? [
        `Confirmed ${o.matchedPO} scope and remaining budget with ${o.owner}`,
        `Verified invoice against open ${o.matchedPO} register and approved`,
      ]
    : [
        'Rejected per AP procurement control policy — notify vendor',
        'Returned to vendor for corrected PO / billing breakdown',
      ];

  return (
    <section
      aria-label="Decision summary and audit determination"
      className={cn('animate-[fadeIn_.18s_ease-out] overflow-hidden rounded-md border shadow-2xs', m.bannerCls)}
    >
      {/* Top determination header */}
      <div className={cn('flex flex-wrap items-start justify-between gap-4 px-4 sm:px-5 py-4', m.headerBgCls)}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <DecisionBadge d={o.decision} size="lg" />
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" title="Deterministic rule match score">
              Match score {Math.round(o.confidence * 100)}%
            </span>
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
                  {o.matchedPO} ({o.poMatchMethod})
                </span>
              </>
            )}
          </div>
          <h3 className="mt-1.5 text-base sm:text-lg font-semibold tracking-tight text-slate-900">{o.headline}</h3>
          {run.originalOutput && (run.originalOutput.decision !== o.decision || (run.revision ?? 1) > 1) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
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
              <span>{isScannedNoText ? 'Manual Data Keying' : 'Key / Correct Fields'}</span>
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

      {/* Prominent Responsible Owner & Required Next Action Strip */}
      <div className="grid border-b border-slate-200/80 bg-white sm:grid-cols-[1fr_240px] divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80">
        <div className="px-4 sm:px-5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Permitted next action</span>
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

      {/* Policy-enforced human review bar */}
      {isPendingHuman && (
        <div className="border-b border-slate-200/80 bg-slate-50/90 px-4 sm:px-5 py-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">Review invoice &amp; record determination</span>
            <span className="font-mono text-xs text-slate-500">Reviewer: {DEFAULT_DEMO_REVIEWER}</span>
          </div>

          {!approvalCheck.allowed && (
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
                  {isScannedNoText ? 'Open Manual Data Keying →' : 'Correct fields & revalidate →'}
                </button>
              )}
            </div>
          )}

          {/* 1-Click Quick-Fill Audit Note Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-slate-500">Quick-fill audit note:</span>
            {quickReviewNotes.map((note, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setReviewReason(note);
                  if (actionError) setActionError(null);
                }}
                className="rounded-xs border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-900 text-left"
              >
                + &ldquo;{note}&rdquo;
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <label htmlFor={`review-reason-${run.id}`} className="sr-only">
              Reviewer audit reason
            </label>
            <input
              id={`review-reason-${run.id}`}
              type="text"
              aria-label="Reviewer audit reason"
              value={reviewReason}
              onChange={(e) => {
                setReviewReason(e.target.value);
                if (actionError) setActionError(null);
              }}
              placeholder={
                approvalCheck.allowed
                  ? `Enter audit note to confirm ${o.matchedPO} or reject invoice…`
                  : 'Enter audit note to reject this invoice…'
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
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleReviewAction('REJECT')}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reject Invoice</span>
              </button>
            </div>
          </div>

          {actionError && (
            <div role="alert" className="text-xs font-medium text-rose-700">
              {actionError}
            </div>
          )}
        </div>
      )}

      {/* Interactive Field Correction / Manual Data Keying Form (kept mounted with hidden class so entered drafts are preserved when collapsed) */}
      {isPendingHuman && correctionCheck.allowed && (
        <div
          hidden={!showCorrectionForm}
          className={cn(
            'border-b border-slate-200/80 bg-slate-50/60 px-4 sm:px-5 py-4',
            !showCorrectionForm && 'hidden',
          )}
        >
          <div className="grid gap-5 xl:grid-cols-12 items-start">
            <div className="min-w-0 xl:col-span-7">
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
              <div className="min-w-0 xl:col-span-5">
                <div className="mb-2 text-xs font-semibold text-slate-700">
                  Reference Document ({run.fileName})
                </div>
                <PdfPreviewPanel run={run} heightClass="h-[480px]" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reason for decision & control findings */}
      <div className="bg-white px-4 sm:px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-700">Reason for decision ({o.reasons.length})</div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums text-slate-500">
            <span className="text-emerald-700">{passCount} Passed</span>
            {warnCount > 0 && <span className="text-amber-700">{warnCount} Review Flag{warnCount > 1 ? 's' : ''}</span>}
            {failCount > 0 && <span className="text-rose-700">{failCount} Failed</span>}
            {skipCount > 0 && <span className="text-slate-400">{skipCount} Skipped</span>}
          </div>
        </div>
        <ul className="mt-2 divide-y divide-slate-100">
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
                <span className="font-mono text-xs font-semibold text-slate-600 mr-2">{r.code}</span>
                {' '}
                <span>{r.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Readable Activity & Revision History */}
      {(run.auditTrail?.length ?? 0) > 0 && (
        <div className="border-t border-slate-200/80 bg-slate-50/40 px-4 sm:px-5 py-3.5">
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
    </section>
  );
}
