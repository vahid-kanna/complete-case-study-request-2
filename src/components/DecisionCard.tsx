import { useEffect, useState } from 'react';
import {
  Check,
  X,
  Edit3,
  History,
  Lock,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import { DecisionBadge, cn } from './ui';
import { CorrectionForm } from './CorrectionForm';
import type { Run } from '../lib/types';
import { store } from '../lib/store';
import { fmtMoney } from '../lib/referenceData';

export function DecisionCard({
  run,
  onCorrectionFormToggle,
  embedPdfInCorrection = false,
}: {
  run: Run;
  onCorrectionFormToggle?: (open: boolean) => void;
  embedPdfInCorrection?: boolean;
}) {
  const out = run.output;
  const [note, setNote] = useState('');
  const [showCorrection, setShowCorrection] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    onCorrectionFormToggle?.(showCorrection);
  }, [showCorrection, onCorrectionFormToggle]);

  useEffect(() => {
    setShowCorrection(false);
    setActionError(null);
    setNote('');
  }, [run.id]);

  if (!out) return null;

  const isActionable = out.decision === 'REVIEW' || out.decision === 'HOLD';
  const approvalPolicy = store.canApproveRun(run.id, run.workspace);
  const correctionPolicy = store.canCorrectRun(run.id, run.workspace);
  const revisionNumber = run.revision ?? 1;
  const auditEvents = run.auditTrail ?? [];
  const hasHumanResolution = auditEvents.some((a) => a.action === 'RESOLUTION');

  const topTone: Record<typeof out.decision, string> = {
    APPROVED: 'bg-[#EDF5F0]/75 border-[#B8D8C5]',
    REVIEW: 'bg-[#FBF5E9]/80 border-[#E6C88A]',
    HOLD: 'bg-[#FBF1EC]/80 border-[#E4BBA8]',
    REJECTED: 'bg-[#FDF0F0]/80 border-[#E8B8B8]',
  };

  const isDuplicateConfirmOnly = Boolean(
    out.approvableIfDuplicateConfirmed && !out.approvableIfPoConfirmed,
  );

  const handleConfirmAndApprove = () => {
    setActionError(null);
    const res = store.reviewRun(run.id, {
      action: isDuplicateConfirmOnly ? 'CONFIRM_DISTINCT_INVOICE' : 'CONFIRM_PO_AND_APPROVE',
      reason: note,
      workspace: run.workspace,
    });
    if (!res.ok) {
      setActionError(res.error || 'Approval blocked by policy.');
      return;
    }
    setNote('');
  };

  const handleReject = () => {
    setActionError(null);
    const res = store.reviewRun(run.id, {
      action: 'REJECT',
      reason: note || 'Rejected by reviewer during exception review',
      workspace: run.workspace,
    });
    if (!res.ok) {
      setActionError(res.error || 'Could not reject invoice.');
      return;
    }
    setNote('');
  };

  return (
    <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
      {/* Decision Status Banner Header */}
      <div className={cn('px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2', topTone[out.decision])}>
        <div className="flex items-center gap-2.5 flex-wrap">
          <DecisionBadge decision={out.decision} size="lg" />
          {revisionNumber > 1 && (
            <span className="text-[12.5px] font-medium px-2 py-0.5 rounded-[4px] bg-[#FFFFFF] text-[#214E50] border border-[#B5CCCC]">
              Revision #{revisionNumber}
            </span>
          )}
          {hasHumanResolution && (
            <span className="text-[12.5px] font-medium px-2 py-0.5 rounded-[4px] bg-[#FFFFFF] text-[#202725] border border-[#DDE1DB]">
              {out.poMatchMethod === 'confirmed' ? 'PO confirmed by reviewer' : 'Reviewer resolution'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {auditEvents.length > 0 && (
            <button
              type="button"
              onClick={() => setShowRevisions((v) => !v)}
              className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#202725] hover:bg-[#F5F5F1] px-2.5 rounded-[5px] bg-[#FFFFFF] border border-[#C5CBC3] transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
              <span>Audit trail ({auditEvents.length})</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* Headline & Control Findings */}
        <div>
          <h2 className="text-[18px] leading-6 font-semibold text-[#202725]">
            {out.headline}
          </h2>

          {out.decision === 'APPROVED' && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-[#1B5E3A]">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Recorded in browser-local demo ledger and deducted from demo PO balance — no bank payment or live ERP posting is executed.
              </span>
            </p>
          )}

          <div className="mt-3">
            <div className="text-[13px] font-medium text-[#59625D] mb-1.5">
              Decision rationale ({out.reasons.length})
            </div>
            <ul className="space-y-1.5 text-[14px] leading-5 text-[#202725]">
              {out.reasons.map((r, i) => (
                <li key={i} className="leading-relaxed">
                  <span>{r.text}</span>{' '}
                  <span className="font-mono text-[12px] text-[#5F6863]">[{r.code}]</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Coherent Action-and-Owner Section (No nested small boxes) */}
        <div className="pt-3.5 border-t border-[#DDE1DB] grid grid-cols-1 sm:grid-cols-12 gap-4">
          <div className="sm:col-span-8">
            <div className="text-[12.5px] font-medium text-[#59625D]">What must happen next</div>
            <div className="mt-1 text-[14px] leading-5 text-[#202725]">{out.nextAction}</div>
          </div>
          <div className="sm:col-span-4 sm:border-l sm:border-[#DDE1DB] sm:pl-4">
            <div className="text-[12.5px] font-medium text-[#59625D]">Responsible owner</div>
            <div className="mt-1 text-[14px] leading-5 font-medium text-[#202725]">{out.owner}</div>
          </div>
        </div>

        {/* Permitted Reviewer Actions for REVIEW / HOLD */}
        {isActionable && (
          <div className="pt-4 border-t border-[#DDE1DB] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[14px] font-semibold text-[#202725]">Reviewer actions</div>
              {approvalPolicy.allowed && correctionPolicy.allowed && (
                <button
                  type="button"
                  onClick={() => setShowCorrection((v) => !v)}
                  className={cn(
                    'h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-[5px] border transition-colors cursor-pointer',
                    showCorrection
                      ? 'bg-[#214E50] text-white border-[#214E50]'
                      : 'bg-[#FFFFFF] text-[#202725] border-[#C5CBC3] hover:bg-[#F5F5F1]',
                  )}
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{showCorrection ? 'Close field editor' : 'Edit & revalidate fields'}</span>
                </button>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] px-3.5 py-2.5 text-[13.5px] text-[#992626]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            )}

            {approvalPolicy.allowed ? (
              <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/55 p-3.5 space-y-3">
                <div className="text-[13.5px] leading-5 text-[#1B5E3A]">
                  {isDuplicateConfirmOnly ? (
                    <>
                      All supplier, arithmetic, and PO balance controls passed for{' '}
                      <strong className="font-mono font-semibold">{out.matchedPO}</strong>. Confirming that this is a distinct
                      billing event (not a duplicate) will approve this invoice and commit{' '}
                      <strong className="tabular-nums font-semibold">
                        {run.extracted?.total.value != null
                          ? fmtMoney(run.extracted.total.value, run.extracted.currency)
                          : ''}
                      </strong>{' '}
                      against the PO balance.
                    </>
                  ) : (
                    <>
                      All supplier, duplicate, arithmetic, and PO balance controls passed. Confirming inferred{' '}
                      <strong className="font-mono font-semibold">{out.matchedPO}</strong> will approve this invoice and commit{' '}
                      <strong className="tabular-nums font-semibold">
                        {run.extracted?.total.value != null
                          ? fmtMoney(run.extracted.total.value, run.extracted.currency)
                          : ''}
                      </strong>{' '}
                      against the PO balance.
                    </>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <label htmlFor={`decision-note-${run.id}`} className="sr-only">
                    Reviewer confirmation note
                  </label>
                  <input
                    id={`decision-note-${run.id}`}
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={
                      isDuplicateConfirmOnly
                        ? 'Required note: e.g., Verified distinct service period vs prior invoice…'
                        : `Required note: e.g., Confirmed PO ${out.matchedPO} with budget owner…`
                    }
                    className="h-9 flex-1 text-[13.5px] rounded-[5px] border border-[#C5CBC3] px-3 bg-[#FFFFFF] text-[#202725] placeholder:text-[#5F6863]"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleConfirmAndApprove}
                      className="h-9 inline-flex items-center gap-1.5 text-[13.5px] font-semibold px-3.5 rounded-[5px] bg-[#1B5E3A] hover:bg-[#14472C] text-white transition-colors cursor-pointer"
                    >
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {isDuplicateConfirmOnly
                          ? 'Confirm Distinct Invoice & Approve'
                          : `Confirm ${out.matchedPO} & Approve`}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReject}
                      className="h-9 inline-flex items-center gap-1.5 text-[13.5px] font-medium px-3 rounded-[5px] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] border border-[#E8B8B8] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3.5 space-y-3">
                <div className="flex items-start gap-2.5 text-[13.5px] leading-5 text-[#59625D]">
                  <Lock className="w-4 h-4 text-[#8A5300] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <strong className="font-semibold text-[#202725]">Direct one-click approval locked by control policy:</strong>{' '}
                    {approvalPolicy.reason}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {correctionPolicy.allowed && (
                    <button
                      type="button"
                      onClick={() => setShowCorrection((v) => !v)}
                      className="h-9 inline-flex items-center gap-1.5 text-[13.5px] font-semibold px-3.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {showCorrection
                          ? 'Close Field Editor'
                          : !run.extracted
                            ? 'Open Manual Data Keying'
                            : 'Correct & Revalidate'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleReject}
                    className="h-9 inline-flex items-center gap-1.5 text-[13.5px] font-medium px-3.5 rounded-[5px] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] border border-[#E8B8B8] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                    <span>Reject Invoice</span>
                  </button>
                </div>
              </div>
            )}

            {showCorrection && correctionPolicy.allowed && (
              <CorrectionForm
                run={run}
                onClose={() => setShowCorrection(false)}
                embedPdfPreview={embedPdfInCorrection}
              />
            )}
          </div>
        )}

        {/* Revision & Audit Trail Drawer */}
        {showRevisions && auditEvents.length > 0 && (
          <div className="pt-3.5 border-t border-[#DDE1DB] space-y-2">
            <div className="text-[13px] font-semibold text-[#202725]">
              Revision &amp; control audit trail
            </div>
            <ol className="space-y-2 text-[13px]">
              {auditEvents.map((ev) => (
                <li
                  key={ev.id}
                  className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[12px] font-medium text-[#214E50]">
                        Rev #{ev.revision ?? 1} · {ev.action}
                      </span>
                      <span className="font-medium text-[#202725]">{ev.actor}</span>
                      {ev.provenance && (
                        <span className="font-mono text-[11.5px] px-1.5 py-0.5 rounded bg-[#EAECE6] text-[#59625D]">
                          {ev.provenance}
                        </span>
                      )}
                      {(ev.decisionAfter ?? ev.decision) && (
                        <DecisionBadge decision={(ev.decisionAfter ?? ev.decision)!} size="sm" />
                      )}
                    </div>
                    <div className="text-[#59625D] mt-0.5">{ev.reason}</div>
                    {ev.changes && Object.keys(ev.changes).length > 0 && (
                      <div className="mt-1 font-mono text-[12px] text-[#5F6863]">
                        Changed: {Object.keys(ev.changes).join(' · ')}
                      </div>
                    )}
                  </div>
                  <div className="tabular-nums text-[12px] text-[#5F6863] shrink-0">
                    {new Date(ev.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
