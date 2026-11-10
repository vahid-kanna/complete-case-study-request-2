import { useEffect, useState } from 'react';
import {
  UserCheck,
  ArrowRight,
  Check,
  X,
  Edit3,
  History,
  Lock,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import { DecisionBadge, SectionLabel, cn } from './ui';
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
    APPROVED: 'bg-[#EDF5F0] border-[#B8D8C5]',
    REVIEW: 'bg-[#FBF5E9] border-[#E6C88A]',
    HOLD: 'bg-[#FBF1EC] border-[#E4BBA8]',
    REJECTED: 'bg-[#FDF0F0] border-[#E8B8B8]',
  };

  const handleConfirmPoAndApprove = () => {
    setActionError(null);
    const res = store.reviewRun(run.id, {
      action: 'CONFIRM_PO_AND_APPROVE',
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
      <div className={cn('px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2', topTone[out.decision])}>
        <div className="flex items-center gap-2 flex-wrap">
          <DecisionBadge decision={out.decision} size="lg" />
          {revisionNumber > 1 && (
            <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-[4px] bg-[#FFFFFF] text-[#214E50] border border-[#B5CCCC]">
              Revision #{revisionNumber}
            </span>
          )}
          {hasHumanResolution && (
            <span className="text-xs font-mono px-2 py-0.5 rounded-[4px] bg-[#FFFFFF] text-[#202725] border border-[#DDE1DB]">
              {out.poMatchMethod === 'confirmed' ? 'PO Confirmed by Reviewer' : 'Reviewer Resolution'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {auditEvents.length > 0 && (
            <button
              type="button"
              onClick={() => setShowRevisions((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#202725] hover:underline px-2 py-1 rounded-[4px] bg-[#FFFFFF] border border-[#DDE1DB] cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
              <span>Audit trail ({auditEvents.length})</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Headline & Control Findings */}
        <div>
          <h3 className="text-base sm:text-lg font-display font-bold text-[#202725] leading-snug">
            {out.headline}
          </h3>

          {out.decision === 'APPROVED' && (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-[4px] border border-[#B8D8C5] bg-[#EDF5F0]/70 px-2.5 py-1 text-xs text-[#1B5E3A]">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Recorded in browser-local demo ledger and deducted from demo PO balance — no bank payment or live ERP posting is executed.
              </span>
            </div>
          )}

          <div className="mt-3">
            <SectionLabel className="mb-1.5">Reason for Decision ({out.reasons.length})</SectionLabel>
            <ul className="space-y-1.5 text-sm text-[#202725]">
              {out.reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-2 leading-relaxed">
                  <span className="font-mono text-xs px-1.5 py-0.5 rounded-[3px] bg-[#F5F5F1] text-[#59625D] border border-[#DDE1DB] shrink-0 mt-0.5">
                    {r.code}
                  </span>
                  <span>{r.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Next Required Step & Responsible Owner */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[#DDE1DB]">
          <div className="rounded-[5px] bg-[#F9F9F6] border border-[#DDE1DB] p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.04em] text-[#59625D] mb-1">
              <ArrowRight className="w-3.5 h-3.5 text-[#214E50]" aria-hidden="true" />
              <span>What must happen next</span>
            </div>
            <div className="text-xs font-medium text-[#202725] leading-relaxed">{out.nextAction}</div>
          </div>
          <div className="rounded-[5px] bg-[#F9F9F6] border border-[#DDE1DB] p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.04em] text-[#59625D] mb-1">
              <UserCheck className="w-3.5 h-3.5 text-[#214E50]" aria-hidden="true" />
              <span>Responsible owner</span>
            </div>
            <div className="text-xs font-semibold text-[#202725]">{out.owner}</div>
          </div>
        </div>

        {/* Permitted Reviewer Actions for REVIEW / HOLD */}
        {isActionable && (
          <div className="pt-3 border-t border-[#DDE1DB] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionLabel>Permitted Reviewer Actions</SectionLabel>
              {correctionPolicy.allowed && (
                <button
                  type="button"
                  onClick={() => setShowCorrection((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] border transition-colors cursor-pointer',
                    showCorrection
                      ? 'bg-[#214E50] text-white border-[#214E50]'
                      : 'bg-[#FFFFFF] text-[#202725] border-[#C5CBC3] hover:bg-[#F5F5F1]',
                  )}
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {showCorrection
                      ? 'Close Field Editor'
                      : !run.extracted
                        ? 'Open Manual Data Keying'
                        : 'Edit & Revalidate Fields'}
                  </span>
                </button>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[5px] border border-[#E8B8B8] bg-[#FDF0F0] px-3 py-2 text-xs text-[#992626]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            )}

            {approvalPolicy.allowed ? (
              <div className="rounded-[5px] border border-[#B8D8C5] bg-[#EDF5F0]/55 p-3 space-y-2.5">
                <div className="text-xs text-[#1B5E3A] font-medium">
                  All supplier, duplicate, arithmetic, and PO balance controls passed. Confirming inferred{' '}
                  <strong className="font-mono">{out.matchedPO}</strong> will approve this invoice and commit{' '}
                  <strong className="font-mono">
                    {run.extracted?.total.value != null
                      ? fmtMoney(run.extracted.total.value, run.extracted.currency)
                      : ''}
                  </strong>{' '}
                  against the PO balance.
                </div>
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <label htmlFor={`decision-note-${run.id}`} className="sr-only">
                    Reviewer confirmation note for PO {out.matchedPO}
                  </label>
                  <input
                    id={`decision-note-${run.id}`}
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={`Required note: e.g., Confirmed PO ${out.matchedPO} with budget owner…`}
                    className="flex-1 text-xs rounded-[5px] border border-[#C5CBC3] px-2.5 py-1.5 bg-[#FFFFFF] text-[#202725] placeholder:text-[#5F6863]"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleConfirmPoAndApprove}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#1B5E3A] hover:bg-[#14472C] text-white transition-colors cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Confirm {out.matchedPO} &amp; Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReject}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] border border-[#E8B8B8] transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-[#59625D]">
                  <Lock className="w-4 h-4 text-[#8A5300] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <span className="font-semibold text-[#202725]">Direct One-Click Approval Locked by Control Policy: </span>
                    <span>{approvalPolicy.reason}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {correctionPolicy.allowed && !showCorrection && (
                    <button
                      type="button"
                      onClick={() => setShowCorrection(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{!run.extracted ? 'Manual Data Keying' : 'Correct & Revalidate'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleReject}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[5px] bg-[#FFFFFF] hover:bg-[#FDF0F0] text-[#992626] border border-[#E8B8B8] transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject Invoice</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Interactive Field Correction / Manual Keying Form */}
        {showCorrection && (
          <CorrectionForm
            run={run}
            onClose={() => setShowCorrection(false)}
            embedPdfPreview={embedPdfInCorrection}
          />
        )}

        {/* Audit & Revision Trail */}
        {showRevisions && auditEvents.length > 0 && (
          <div className="pt-3 border-t border-[#DDE1DB]">
            <SectionLabel className="mb-2">Audit &amp; Revision Trail ({auditEvents.length})</SectionLabel>
            <div className="space-y-2">
              {auditEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-2.5 text-xs flex flex-wrap items-start justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-[#202725]">{ev.action}</span>
                      {ev.revision && (
                        <span className="font-mono text-[#59625D]">Rev #{ev.revision}</span>
                      )}
                      {ev.decisionAfter && <DecisionBadge decision={ev.decisionAfter} size="sm" />}
                      <span className="text-[#59625D]">by {ev.actor}</span>
                    </div>
                    <div className="text-[#202725]">{ev.reason}</div>
                  </div>
                  <span className="font-mono text-xs text-[#5F6863]">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
