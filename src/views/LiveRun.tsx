import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Sparkles,
  FileUp,
  RotateCcw,
  Download,
  FileDown,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Clock,
  MinusCircle,
  X,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import { SAMPLES, type Sample } from '../lib/samples';
import { runPipeline } from '../lib/engine';
import { store, useStore } from '../lib/store';
import { pdfStore } from '../lib/pdfStore';
import { fmtMoney, SEED_POS, RULES, VENDORS } from '../lib/referenceData';
import type { PurchaseOrder, Run, StageResult, StageStatus } from '../lib/types';
import { RunTimeline } from '../components/RunTimeline';
import { ExtractedPanel } from '../components/ExtractedPanel';
import { DecisionCard } from '../components/DecisionCard';
import { PdfPreviewPanel } from '../components/PdfPreviewPanel';
import { DecisionBadge, SectionLabel, cn } from '../components/ui';

type PacingPreset = 'instant' | 'fast' | 'step';

const PACING_OPTIONS: { id: PacingPreset; label: string; delayMs: number; hint: string }[] = [
  { id: 'fast', label: 'Live (340ms)', delayMs: 340, hint: 'Default stage-by-stage verification stream' },
  { id: 'step', label: 'Walkthrough (680ms)', delayMs: 680, hint: 'Deliberate pace for live walkthroughs' },
  { id: 'instant', label: 'Instant (0ms)', delayMs: 0, hint: 'Immediate completion' },
];

const CORE_SAMPLE_IDS = new Set([
  'happy',
  'implied-po',
  'split-overbill',
  'duplicate',
  'scanned',
]);

const SCENARIO_EDITORIAL_NOTES: Record<
  string,
  { risk: string; control: string; whyOutcome: string }
> = {
  happy: {
    risk: 'Manual review bottleneck on clean, routine purchase-order invoices.',
    control: '9-stage verification: approved supplier, exact line math, no duplicate key, explicit PO-4501 match, and sufficient remaining PO balance.',
    whyOutcome: 'Touchless APPROVED is safe because every header, line-item, supplier, duplicate, and PO balance check passed deterministically.',
  },
  'implied-po': {
    risk: 'Auto-paying an invoice when the supplier omitted the PO number and multiple open POs exist.',
    control: 'Stage 07 scores open supplier POs on amount proximity and scope keyword overlap (requiring score ≥ 0.60 and margin ≥ 0.20), proposing PO-4503 without committing funds.',
    whyOutcome: 'Routes to NEEDS REVIEW so the budget owner confirms PO-4503 before deducting $18,920.00 from PO capacity.',
  },
  'split-overbill': {
    risk: 'Approving a partial shipment invoice that looks valid in isolation ($25,000 vs $50,000 PO) but exceeds cumulative remaining capacity ($30,000 already billed).',
    control: 'Stage 08 evaluates cumulative billed-to-date ($30,000 + $25,000 = $55,000) against remaining balance ($20,000) plus tolerance min(2% remaining, $500) = $400.',
    whyOutcome: 'Places invoice ON HOLD ($4,600.00 over allowable ceiling) and blocks PO commitment until a revised invoice or PO change order is received.',
  },
  duplicate: {
    risk: 'Paying a second-notice reminder invoice twice because punctuation or date formatting changed ("NW 88213" vs historical "NW-88213").',
    control: 'Stage 06 canonicalizes invoice identifiers (stripping spaces, hyphens, and presentation prefixes) and cross-checks supplier + amount fingerprints against the ledger.',
    whyOutcome: 'Automatically REJECTED before PO matching so duplicate disbursements are prevented.',
  },
  scanned: {
    risk: 'Hallucinating or guessing dollar amounts from an unverified raster scan when no OCR engine is bundled.',
    control: 'Stage 02 measures extractable characters per page (< 40 chars triggers SCANNED_NO_TEXT) and halts automated extraction prior to financial checks.',
    whyOutcome: 'Routes to NEEDS REVIEW (Manual Data Keying) so an operator keys the values from the rendered PDF and runs Stages 04–09 deterministically.',
  },
  tolerance: {
    risk: 'Stalling routine freight/handling invoices over minor variance within pre-authorized procurement tolerance.',
    control: 'Stage 08 applies policy tolerance min(2% of remaining PO balance, $500). On $12,000 remaining, max allowance is +$240.00; invoice variance is +$180.00 (+1.50%).',
    whyOutcome: 'Auto-APPROVED with explicit variance disclosure (+$180.00 within +$240.00 limit) recorded in the audit log.',
  },
  blocked: {
    risk: 'Disbursing funds to a supplier under active compliance or W-9 / OFAC suspension.',
    control: 'Stage 05 checks master vendor status prior to PO matching or balance deduction.',
    whyOutcome: 'Immediately REJECTED and routed to Vendor Compliance; Stages 06–08 are skipped.',
  },
};

export function LiveRun({
  focusedRunId,
  onSelectRun,
  onOpenDataTab,
  triggerUploadCounter = 0,
  mode = 'workbench',
  onChangeMode,
}: {
  focusedRunId: string | null;
  onSelectRun: (id: string | null) => void;
  onOpenDataTab?: () => void;
  triggerUploadCounter?: number;
  mode?: 'workbench' | 'scenarios';
  onChangeMode?: (m: 'workbench' | 'scenarios') => void;
}) {
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const runs = useStore((s) => s.runs);
  const pos = useStore((s) => s.pos);
  const ledger = useStore((s) => s.ledger);
  const activeRunIds = useStore((s) => s.activeRunIds);

  const [suiteRunning, setSuiteRunning] = useState(false);
  const [pacing, setPacing] = useState<PacingPreset>('fast');
  const [dragging, setDragging] = useState(false);
  const [replayRun, setReplayRun] = useState<Run | null>(null);
  const [focusedStageId, setFocusedStageId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'review' | 'pdf' | 'stages'>('review');
  const [isCorrectionFormOpen, setIsCorrectionFormOpen] = useState(false);
  const [showIntakeView, setShowIntakeView] = useState(false);
  const [expandedScenarioIds, setExpandedScenarioIds] = useState<Record<string, boolean>>({
    happy: true,
    'implied-po': true,
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replayTimerRef = useRef<number | null>(null);
  const lastUploadTriggerRef = useRef<number>(triggerUploadCounter);

  const isBusy = activeRunIds.length > 0 || suiteRunning || Boolean(replayRun);
  const selectedPacing = PACING_OPTIONS.find((p) => p.id === pacing) ?? PACING_OPTIONS[0];

  const baseRun = runs.find((r) => r.id === focusedRunId) ?? (showIntakeView ? null : runs[0] ?? null);
  const run = replayRun && baseRun && replayRun.id === baseRun.id ? replayRun : baseRun;

  // Trigger file upload dialog when header "Upload Invoice" button is clicked
  useEffect(() => {
    if (triggerUploadCounter > lastUploadTriggerRef.current) {
      lastUploadTriggerRef.current = triggerUploadCounter;
      setShowIntakeView(true);
      onSelectRun(null);
      if (!isBusy) {
        fileInputRef.current?.click();
      }
    }
  }, [triggerUploadCounter, isBusy, onSelectRun]);

  // Clear replay timer on unmount or when switching runs
  useEffect(() => {
    return () => {
      if (replayTimerRef.current != null) {
        window.clearInterval(replayTimerRef.current);
        replayTimerRef.current = null;
      }
    };
  }, [focusedRunId]);

  useEffect(() => {
    setFocusedStageId(null);
    setIsCorrectionFormOpen(false);
  }, [run?.id]);

  // When a new run is selected, exit the forced intake view
  useEffect(() => {
    if (focusedRunId) {
      setShowIntakeView(false);
    }
  }, [focusedRunId]);

  const stopReplay = () => {
    if (replayTimerRef.current != null) {
      window.clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setReplayRun(null);
  };

  const handleVisualReplay = () => {
    if (!baseRun || baseRun.status !== 'done' || isBusy) return;
    const stepMs = Math.max(260, selectedPacing.delayMs || 320);
    const totalStages = baseRun.stages.length;
    let currentIdx = 0;

    const makeSnapshot = (activeIndex: number): Run => ({
      ...baseRun,
      status: activeIndex < totalStages ? 'running' : 'done',
      stages: baseRun.stages.map((st, idx) => {
        if (idx < activeIndex) return st;
        if (idx === activeIndex) {
          return {
            ...st,
            status: 'running',
            summary: st.summary || 'Replaying stage check…',
          };
        }
        return {
          ...st,
          status: 'pending',
          summary: undefined,
          logs: [],
        };
      }),
    });

    setReplayRun(makeSnapshot(0));
    replayTimerRef.current = window.setInterval(() => {
      currentIdx += 1;
      if (currentIdx >= totalStages) {
        stopReplay();
      } else {
        setReplayRun(makeSnapshot(currentIdx));
      }
    }, stepMs);
  };

  const buildSampleFile = (sample: Sample): File => {
    const blob = sample.build();
    return new File([blob], sample.fileName, { type: 'application/pdf' });
  };

  const handleRunSample = async (sample: Sample, options?: { forceNewRun?: boolean }) => {
    if (isBusy) return;
    stopReplay();
    setShowIntakeView(false);
    onChangeMode?.('workbench');

    if (!options?.forceNewRun) {
      const existing = runs.find((r) => r.sampleId === sample.id && r.status === 'done');
      if (existing) {
        onSelectRun(existing.id);
        return;
      }
    }

    const file = buildSampleFile(sample);
    let registered = false;
    const runPromise = runPipeline(file, {
      source: 'sample',
      sampleId: sample.id,
      stepDelayMs: selectedPacing.delayMs,
      workspace: activeWorkspace,
      onUpdate: (r) => {
        if (!registered && r.fileHash) {
          registered = true;
          void pdfStore.registerFile(file, { runId: r.id, fileHash: r.fileHash });
        }
      },
    });
    const latest = store.get().runs[0];
    if (latest) onSelectRun(latest.id);
    const completed = await runPromise;
    void pdfStore.registerFile(file, { runId: completed.id, fileHash: completed.fileHash || undefined });
    onSelectRun(completed.id);
  };

  const handleRunAll = async () => {
    if (isBusy) return;
    stopReplay();
    setShowIntakeView(false);
    onChangeMode?.('workbench');
    setSuiteRunning(true);
    try {
      store.setActiveWorkspace('suite');
      store.resetWorkspace('suite');
      const suiteDelay = selectedPacing.id === 'instant' ? 0 : Math.min(selectedPacing.delayMs, 140);
      for (const s of SAMPLES) {
        const file = buildSampleFile(s);
        let registered = false;
        const p = runPipeline(file, {
          source: 'sample',
          sampleId: s.id,
          stepDelayMs: suiteDelay,
          workspace: 'suite',
          onUpdate: (r) => {
            if (!registered && r.fileHash) {
              registered = true;
              void pdfStore.registerFile(file, { runId: r.id, fileHash: r.fileHash });
            }
          },
        });
        const latest = store.get().runs[0];
        if (latest) onSelectRun(latest.id);
        const completed = await p;
        void pdfStore.registerFile(file, { runId: completed.id, fileHash: completed.fileHash || undefined });
        onSelectRun(completed.id);
      }
    } finally {
      setSuiteRunning(false);
    }
  };

  const handleDownloadSamplePdf = (sample: Sample, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const blob = sample.build();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sample.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || isBusy) return;
    stopReplay();
    setShowIntakeView(false);
    onChangeMode?.('workbench');
    const file = files[0];
    let registered = false;
    const p = runPipeline(file, {
      source: 'upload',
      stepDelayMs: selectedPacing.delayMs,
      workspace: activeWorkspace,
      onUpdate: (r) => {
        if (!registered && r.fileHash) {
          registered = true;
          void pdfStore.registerFile(file, { runId: r.id, fileHash: r.fileHash });
        }
      },
    });
    const latest = store.get().runs[0];
    if (latest) onSelectRun(latest.id);
    const done = await p;
    void pdfStore.registerFile(file, { runId: done.id, fileHash: done.fileHash || undefined });
    onSelectRun(done.id);
  };

  const handleExportRunJson = () => {
    if (!run) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      workspace: activeWorkspace,
      runId: run.id,
      revision: run.revision ?? 1,
      fileName: run.fileName,
      fileSize: run.fileSize,
      fileHashSha256: run.fileHash,
      extracted: run.extracted,
      originalExtracted: run.originalExtracted,
      decisionOutput: run.output,
      stages: run.stages,
      auditTrail: run.auditTrail ?? [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const invSlug = (run.extracted?.invoiceNumber.value || run.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `zamp_audit_${invSlug}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  // Reference summary counts for the intake desk
  const approvedVendorCount = VENDORS.filter((v) => v.status === 'approved').length;
  const blockedVendorCount = VENDORS.filter((v) => v.status === 'blocked').length;
  const poList: PurchaseOrder[] = pos?.length ? pos : SEED_POS;
  const openPoList = poList.filter((p) => p.status === 'open');
  const totalOpenPoRemaining = openPoList.reduce(
    (sum, p) => sum + Math.max(0, p.amount - p.billedToDate),
    0,
  );
  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  const coreSamples = SAMPLES.filter((s) => CORE_SAMPLE_IDS.has(s.id));

  // ── MODE 1: DEDICATED SCENARIO LIBRARY VIEW ──
  if (mode === 'scenarios') {
    return (
      <div className="space-y-6">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Scenario Library Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#DDE1DB] pb-5">
          <div>
            <SectionLabel>Demonstration · Prepared PDF Scenarios</SectionLabel>
            <h1 className="mt-1 type-page-title text-[#202725]">
              Scenario library
            </h1>
            <p className="mt-1.5 text-[14px] leading-5 text-[#59625D] max-w-3xl">
              Every scenario generates a real PDF document (using vector text or a rasterized canvas scan) and runs it through the identical 9-stage verification pipeline used for file uploads.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="inline-flex items-center gap-2 h-9 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-3 text-[13px]">
              <span className="text-[#59625D]">Pacing:</span>
              <select
                aria-label="Execution pacing speed"
                value={pacing}
                onChange={(e) => setPacing(e.target.value as PacingPreset)}
                disabled={isBusy}
                className="font-medium text-[#202725] bg-transparent focus:outline-none"
              >
                {PACING_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleRunAll}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 h-9 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-4 text-[13.5px] font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{suiteRunning ? 'Running All 7 in Sandbox…' : 'Run All 7 in Suite Sandbox'}</span>
            </button>
          </div>
        </div>

        {/* Quiet Sandbox Isolation Note */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#59625D] pb-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#214E50] shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-[#202725]">Workspace isolation:</strong> Individual scenarios run in <strong className="font-medium text-[#202725]">{workspaceLabel}</strong>. Clicking <strong className="font-medium text-[#202725]">Run All 7 in Suite Sandbox</strong> switches to Suite Sandbox and resets sandbox state without modifying your Primary Workbench.
            </span>
          </div>
          {run && (
            <button
              type="button"
              onClick={() => onChangeMode?.('workbench')}
              className="font-medium text-[#214E50] hover:underline shrink-0 cursor-pointer"
            >
              Return to active invoice review →
            </button>
          )}
        </div>

        {/* Scenario Catalogue Table */}
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13.5px] border-collapse">
              <thead>
                <tr className="border-b border-[#DDE1DB] bg-[#F9F9F6] text-[#59625D] text-[12.5px]">
                  <th className="py-3 px-4 text-left font-medium w-32">Case</th>
                  <th className="py-3 px-4 text-left font-medium">Scenario &amp; control demonstrated</th>
                  <th className="py-3 px-4 text-left font-medium w-52">Supplier &amp; file</th>
                  <th className="py-3 px-4 text-left font-medium w-44">Expected outcome</th>
                  <th className="py-3 px-4 text-left font-medium w-44">Active workspace</th>
                  <th className="py-3 px-4 text-right font-medium w-60">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                {SAMPLES.map((sample) => {
                  const existingRun = runs.find((r) => r.sampleId === sample.id && r.status === 'done');
                  const expanded = Boolean(expandedScenarioIds[sample.id]);
                  const notes = SCENARIO_EDITORIAL_NOTES[sample.id];
                  const isCore = CORE_SAMPLE_IDS.has(sample.id);

                  return (
                    <React.Fragment key={sample.id}>
                      <tr className="hover:bg-[#F9F9F6]/70 transition-colors align-top">
                        <td className="py-3.5 px-4 font-mono text-[12.5px]">
                          <span
                            className={cn(
                              'inline-block rounded-[4px] px-2 py-0.5 font-medium border',
                              isCore
                                ? 'bg-[#ECF2F2] text-[#214E50] border-[#B5CCCC]'
                                : 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]',
                            )}
                          >
                            {sample.tag}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[14px] text-[#202725]">{sample.title}</div>
                          <p className="mt-1 text-[13px] text-[#59625D] leading-relaxed">{sample.description}</p>
                          {notes && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedScenarioIds((prev) => ({
                                  ...prev,
                                  [sample.id]: !prev[sample.id],
                                }))
                              }
                              className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-medium text-[#214E50] hover:underline cursor-pointer"
                            >
                              {expanded ? (
                                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{expanded ? 'Hide risk & control breakdown' : 'Show risk & control breakdown'}</span>
                            </button>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-[#202725]">{sample.vendor}</div>
                          <div className="mt-0.5 font-mono text-[12px] text-[#5F6863] break-all">
                            {sample.fileName}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <DecisionBadge
                            decision={sample.expected}
                            size="sm"
                            prefix="Expected"
                            variant="expected"
                          />
                        </td>
                        <td className="py-3.5 px-4">
                          {existingRun && existingRun.output ? (
                            <div className="space-y-1">
                              <DecisionBadge decision={existingRun.output.decision} size="sm" />
                              <div className="text-[12px] text-[#5F6863] tabular-nums">
                                Rev #{existingRun.revision ?? 1} in {workspaceLabel}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[12.5px] text-[#5F6863]">Not yet run</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={(e) => handleDownloadSamplePdf(sample, e)}
                              aria-label={`Download ${sample.fileName}`}
                              className="inline-flex items-center gap-1 h-8 rounded-[5px] px-2.5 text-[12.5px] font-medium text-[#59625D] hover:text-[#202725] hover:bg-[#F5F5F1] cursor-pointer"
                            >
                              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>PDF</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRunSample(sample)}
                              aria-label={`${existingRun ? 'Open existing run for' : 'Run scenario:'} ${sample.title}`}
                              className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-3 text-[13px] font-medium text-[#202725] transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <Play className="h-3 w-3 text-[#214E50] fill-current" aria-hidden="true" />
                              <span>{existingRun ? 'Open run' : 'Run sample'}</span>
                            </button>

                            {existingRun && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRunSample(sample, { forceNewRun: true })}
                                title="Execute a second copy to test duplicate detection or subsequent billing"
                                className="inline-flex items-center gap-1 h-8 rounded-[5px] px-2.5 text-[12.5px] font-medium text-[#59625D] hover:text-[#202725] hover:bg-[#F5F5F1] disabled:opacity-50 cursor-pointer"
                              >
                                <span>Re-run copy</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {expanded && notes && (
                        <tr className="bg-[#F9F9F6]">
                          <td colSpan={6} className="px-4 py-3.5 border-t border-[#DDE1DB]">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-[13px]">
                              <div>
                                <div className="font-semibold text-[#202725] mb-1">
                                  Operational risk
                                </div>
                                <p className="text-[#59625D] leading-relaxed">{notes.risk}</p>
                              </div>
                              <div>
                                <div className="font-semibold text-[#202725] mb-1">
                                  Deterministic control tested
                                </div>
                                <p className="text-[#59625D] leading-relaxed">{notes.control}</p>
                              </div>
                              <div>
                                <div className="font-semibold text-[#202725] mb-1">
                                  Why this outcome is appropriate
                                </div>
                                <p className="text-[#59625D] leading-relaxed">{notes.whyOutcome}</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ── MODE 2: EMPTY WORKBENCH / INTAKE DESK (WHEN NO RUN IS SELECTED OR USER CLICKED NEW UPLOAD) ──
  if (!run) {
    return (
      <div className="space-y-6">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Page Title & Header Strip */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE1DB] pb-5">
          <div>
            <SectionLabel>Invoice Intake · {workspaceLabel}</SectionLabel>
            <h1 className="mt-1 type-page-title text-[#202725]">
              Review an invoice
            </h1>
            <p className="mt-1.5 text-[14px] leading-5 text-[#59625D] max-w-2xl">
              Upload an invoice PDF to verify supplier identity, line-item arithmetic, duplicate history, and purchase order balance.
            </p>
          </div>
          {runs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowIntakeView(false);
                onSelectRun(runs[0].id);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] text-[13.5px] font-medium text-[#202725] cursor-pointer"
            >
              <span>Resume active review ({runs[0].extracted?.invoiceNumber.value || runs[0].fileName}) →</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column (7 cols): Primary Invoice Intake Dropzone & Unboxed Scope Notes */}
          <div className="lg:col-span-7 space-y-6">
            <div>
              {/* Purposeful PDF Dropzone */}
              <div
                role="button"
                tabIndex={isBusy ? -1 : 0}
                aria-disabled={isBusy}
                aria-label="Upload invoice PDF: drop a PDF here or click to choose a file"
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isBusy) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFiles(e.dataTransfer.files);
                }}
                onClick={() => !isBusy && fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (isBusy) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={cn(
                  'rounded-[6px] border border-dashed p-8 sm:p-10 text-center transition-colors cursor-pointer',
                  dragging
                    ? 'border-[#214E50] bg-[#ECF2F2]/60'
                    : 'border-[#C5CBC3] bg-[#FFFFFF] hover:border-[#214E50] hover:bg-[#F9F9F6]',
                  isBusy && 'opacity-50 pointer-events-none',
                )}
              >
                {/* Architectural Ledger Document Silhouette */}
                <svg
                  className="mx-auto h-11 w-11 text-[#214E50]"
                  viewBox="0 0 48 48"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect x="8" y="5" width="32" height="38" rx="3" stroke="currentColor" strokeWidth="2" fill="#FFFFFF" />
                  <path d="M14 14H28" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <path d="M14 20H34" stroke="#59625D" strokeWidth="1.75" strokeLinecap="round" />
                  <path d="M14 26H34" stroke="#59625D" strokeWidth="1.75" strokeLinecap="round" />
                  <path d="M14 33H24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <circle cx="33" cy="33" r="3" fill="currentColor" />
                </svg>

                <div className="mt-3.5 text-[15px] font-semibold text-[#202725]">
                  Drop an invoice PDF here, or choose a file from your computer
                </div>
                <div className="mt-1 text-[13px] text-[#59625D]">
                  Processes into <strong className="font-medium text-[#202725]">{workspaceLabel}</strong> · Digital text PDFs or scanned PDFs up to 15 MB
                </div>

                <div className="mt-5">
                  <span className="inline-flex items-center gap-1.5 h-9 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-4 text-[13.5px] font-semibold text-white transition-colors">
                    <FileUp className="w-4 h-4" aria-hidden="true" />
                    <span>Choose PDF</span>
                  </span>
                </div>
              </div>

              {/* Quiet Unboxed Operational & Prototype Scope Notes */}
              <div className="mt-5 pt-4 border-t border-[#DDE1DB] grid grid-cols-1 sm:grid-cols-2 gap-6 text-[13px] text-[#59625D]">
                <div>
                  <div className="font-semibold text-[#202725]">Scanned paper PDFs</div>
                  <p className="mt-1 leading-relaxed">
                    No OCR engine is bundled. Image-only scans with no text layer halt before Stage 03 and route to <strong className="font-medium text-[#202725]">Manual Data Keying</strong> so no amounts are guessed.
                  </p>
                </div>
                <div className="sm:border-l sm:border-[#DDE1DB] sm:pl-6">
                  <div className="font-semibold text-[#202725]">Browser-local prototype</div>
                  <p className="mt-1 leading-relaxed">
                    Evaluates against sample supplier and USD PO master data in <code className="font-mono text-[12px]">localStorage</code>. No live ERP posting or bank disbursement occurs.
                  </p>
                </div>
              </div>
            </div>

            {/* Recent Workspace Runs (if any exist in this workspace) */}
            {runs.length > 0 && (
              <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6] flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-[#202725]">
                    Recent invoices in {workspaceLabel} ({runs.length})
                  </h2>
                  <span className="text-[12.5px] text-[#59625D]">Select a run to open the split review desk</span>
                </div>
                <div className="divide-y divide-[#DDE1DB]">
                  {runs.slice(0, 5).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setShowIntakeView(false);
                        onSelectRun(r.id);
                      }}
                      className="w-full px-4 py-3 text-left hover:bg-[#F9F9F6] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium text-[#202725] truncate">
                          {r.extracted?.vendorName.value || r.fileName}
                        </div>
                        <div className="mt-0.5 text-[12.5px] text-[#59625D] flex items-center gap-1.5">
                          <span className="font-mono">{r.extracted?.invoiceNumber.value || 'No invoice #'}</span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {r.extracted?.total.value != null
                              ? fmtMoney(r.extracted.total.value, r.extracted.currency)
                              : 'No total'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {r.output && <DecisionBadge decision={r.output.decision} size="sm" />}
                        <span className="text-[13px] font-medium text-[#214E50]">Open →</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Column (5 cols): Prepared Sample Invoices & Workspace Context */}
          <div className="lg:col-span-5 space-y-6">
            {/* Compact Prepared Sample List */}
            <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
              <div className="px-4 py-3.5 border-b border-[#DDE1DB] bg-[#F9F9F6] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#202725]">Try a prepared invoice</h2>
                  <div className="text-[12.5px] text-[#59625D] mt-0.5">
                    1 happy path + 4 core case-study exceptions
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRunAll}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-3 text-[13px] font-medium text-[#202725] transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#214E50]" aria-hidden="true" />
                  <span>{suiteRunning ? 'Running Suite…' : 'Run All 7 in Sandbox'}</span>
                </button>
              </div>

              <div className="divide-y divide-[#DDE1DB]">
                {coreSamples.map((sample) => {
                  const existingRun = runs.find((r) => r.sampleId === sample.id && r.status === 'done');
                  return (
                    <div
                      key={sample.id}
                      className="px-4 py-3 hover:bg-[#F9F9F6]/70 transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[12px] font-medium text-[#59625D]">
                            {sample.tag.split(' · ')[0]}
                          </span>
                          <span className="text-[13.5px] font-medium text-[#202725]">{sample.title}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 flex-wrap">
                          <span className="text-[12.5px] text-[#59625D]">{sample.vendor}</span>
                          {existingRun && existingRun.output ? (
                            <DecisionBadge decision={existingRun.output.decision} size="sm" />
                          ) : (
                            <DecisionBadge
                              decision={sample.expected}
                              size="sm"
                              prefix="Expected"
                              variant="expected"
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleDownloadSamplePdf(sample, e)}
                          aria-label={`Download ${sample.fileName}`}
                          title={`Download ${sample.fileName}`}
                          className="h-8 rounded-[5px] px-2 text-[12.5px] font-medium text-[#59625D] hover:text-[#202725] hover:bg-[#F5F5F1] cursor-pointer"
                        >
                          PDF
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRunSample(sample)}
                          aria-label={`Run scenario: ${sample.title}`}
                          className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-2.5 text-[13px] font-medium text-[#202725] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Play className="w-3 h-3 text-[#214E50] fill-current" aria-hidden="true" />
                          <span>{existingRun ? 'Open' : 'Try sample'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-4 py-2.5 border-t border-[#DDE1DB] bg-[#F9F9F6] flex items-center justify-between gap-2 text-[12.5px]">
                <span className="text-[#59625D]">Includes 2 additional controls (tolerance &amp; blocked vendor)</span>
                <button
                  type="button"
                  onClick={() => onChangeMode?.('scenarios')}
                  className="font-medium text-[#214E50] hover:underline shrink-0 cursor-pointer"
                >
                  Open all 7 scenarios →
                </button>
              </div>
            </div>

            {/* Quiet Workspace Reference Context Strip */}
            <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6] flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-[#202725]">Workspace reference context</h2>
                {onOpenDataTab && (
                  <button
                    type="button"
                    onClick={onOpenDataTab}
                    className="text-[12.5px] font-medium text-[#214E50] hover:underline cursor-pointer"
                  >
                    Inspect POs &amp; suppliers →
                  </button>
                )}
              </div>
              <dl className="divide-y divide-[#DDE1DB] text-[13px]">
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <dt className="text-[#59625D]">Demo suppliers</dt>
                  <dd className="font-medium tabular-nums text-[#202725]">
                    {approvedVendorCount} approved · {blockedVendorCount} blocked
                  </dd>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <dt className="text-[#59625D]">Open PO capacity (USD)</dt>
                  <dd className="font-medium tabular-nums text-[#202725]">
                    {openPoList.length} open · {fmtMoney(totalOpenPoRemaining)}
                  </dd>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <dt className="text-[#59625D]">Overbill tolerance rule</dt>
                  <dd className="font-medium tabular-nums text-[#202725]">
                    min(+{Math.round(RULES.priceTolerancePct * 100)}% rem, {fmtMoney(RULES.priceToleranceAbs)})
                  </dd>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <dt className="text-[#59625D]">Workspace ledger</dt>
                  <dd className="font-medium tabular-nums text-[#202725]">
                    {ledger.length} recorded invoices
                  </dd>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between bg-[#F9F9F6]">
                  <dt className="text-[#59625D]">Execution pacing</dt>
                  <dd>
                    <select
                      aria-label="Execution pacing speed"
                      value={pacing}
                      onChange={(e) => setPacing(e.target.value as PacingPreset)}
                      disabled={isBusy}
                      className="text-[12.5px] font-medium text-[#202725] bg-[#FFFFFF] border border-[#C5CBC3] rounded-[4px] px-2 py-1"
                    >
                      {PACING_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── MODE 3: SIGNATURE INVOICE REVIEW DESK (WHEN A RUN IS ACTIVE) ──
  const activeStage = run.stages.find((s: StageResult) => s.status === 'running');
  const doneCount = run.stages.filter((s: StageResult) => s.status !== 'pending' && s.status !== 'running').length;
  const ranCount = run.stages.filter((s: StageResult) => s.status === 'pass' || s.status === 'warn' || s.status === 'fail').length;
  const skippedCount = run.stages.filter((s: StageResult) => s.status === 'skipped').length;
  const currentSample = SAMPLES.find((s) => s.id === run.sampleId);

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* 1. Top Invoice Review Header Card */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
        {/* Tier 1: Quiet Navigation & Workbench Utility Strip */}
        <div className="px-4 py-2.5 bg-[#F9F9F6] border-b border-[#DDE1DB] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowIntakeView(true);
                onSelectRun(null);
              }}
              className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#EEEFEA] px-3 text-[13px] font-medium text-[#202725] transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
              <span>Intake &amp; samples</span>
            </button>

            {runs.length > 1 && (
              <div className="inline-flex items-center gap-1.5 text-[13px]">
                <label htmlFor="review-run-switcher" className="text-[#59625D] font-medium sr-only">
                  Select invoice run
                </label>
                <select
                  id="review-run-switcher"
                  aria-label="Select invoice run"
                  value={run.id}
                  onChange={(e) => {
                    stopReplay();
                    setShowIntakeView(false);
                    onSelectRun(e.target.value);
                  }}
                  className="max-w-[260px] h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-2.5 text-[13px] font-medium text-[#202725]"
                >
                  {runs.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      #{runs.length - i} · {r.extracted?.vendorName.value || r.fileName}
                      {r.extracted?.invoiceNumber.value ? ` (${r.extracted.invoiceNumber.value})` : ''} [
                      {r.output?.decision ?? 'RUNNING'}]
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Quick Sample Switcher for Rapid Demo Evaluation */}
            <div className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] px-2.5 text-[13px] max-w-full">
              <label htmlFor="demo-scenario-select" className="text-[#59625D] whitespace-nowrap shrink-0">
                Scenario:
              </label>
              <select
                id="demo-scenario-select"
                value={run.sampleId ?? 'happy'}
                disabled={isBusy}
                onChange={(e) => {
                  const s = SAMPLES.find((x) => x.id === e.target.value);
                  if (s) handleRunSample(s);
                }}
                className="max-w-[130px] sm:max-w-[190px] font-medium text-[#202725] bg-transparent focus:outline-none truncate"
              >
                {SAMPLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.tag.split(' · ')[0]} · {s.title}
                  </option>
                ))}
              </select>
              {currentSample && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleRunSample(currentSample, { forceNewRun: true })}
                  title="Run a fresh duplicate copy of this sample scenario"
                  className="ml-1 rounded-[4px] bg-[#F5F5F1] border border-[#C5CBC3] hover:bg-[#EEEFEA] px-2 py-0.5 text-[12px] font-medium text-[#202725] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Re-run copy
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {baseRun?.status === 'done' && (
              replayRun ? (
                <button
                  type="button"
                  onClick={stopReplay}
                  className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#E6C88A] bg-[#FBF5E9] px-3 text-[13px] font-semibold text-[#8A5300] cursor-pointer"
                >
                  <span>Stop replay</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleVisualReplay}
                  disabled={isBusy}
                  title="Step visually through the recorded stage logs without re-running the pipeline"
                  className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-3 text-[13px] font-medium text-[#202725] disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
                  <span>Visual replay</span>
                </button>
              )
            )}

            <button
              type="button"
              onClick={handleExportRunJson}
              className="inline-flex items-center gap-1.5 h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-3 text-[13px] font-medium text-[#202725] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
              <span>Export JSON</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-8 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-3 text-[13px] font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upload PDF</span>
            </button>
          </div>
        </div>

        {/* Tier 2: Uncrowded Invoice Identity & Amount Headline */}
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-[22px] sm:text-[24px] font-semibold text-[#202725] tracking-[-0.015em] leading-tight">
                {run.extracted?.vendorName.value ?? run.fileName}
              </h1>
              {run.extracted?.invoiceNumber.value && (
                <span className="rounded-[4px] border border-[#DDE1DB] bg-[#F5F5F1] px-2 py-0.5 font-mono text-[13px] font-medium text-[#202725]">
                  #{run.extracted.invoiceNumber.value}
                </span>
              )}
              {(run.revision ?? 1) > 1 && (
                <span className="rounded-[4px] border border-[#B5CCCC] bg-[#ECF2F2] px-2 py-0.5 text-[12.5px] font-medium text-[#214E50] tabular-nums">
                  Rev #{run.revision}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap text-[13px] text-[#59625D] mt-1">
              <span className="font-mono text-[12.5px]">{run.fileName}</span>
              {run.extracted?.invoiceDate.value && (
                <span className="tabular-nums">· Issued {run.extracted.invoiceDate.value}</span>
              )}
              {(run.output?.matchedPO || run.extracted?.poNumber.value) && (
                <span>
                  · PO: <strong className="font-mono font-medium text-[#202725]">{run.output?.matchedPO ?? run.extracted?.poNumber.value}</strong>
                  {run.output?.poMatchMethod === 'inferred' ? ' (inferred)' : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {run.extracted?.total.value != null && (
              <div className="text-left sm:text-right">
                <div className="text-[12px] text-[#59625D]">
                  Invoice total
                </div>
                <div className="text-[22px] sm:text-[24px] font-semibold tabular-nums text-[#202725] leading-tight">
                  {fmtMoney(run.extracted.total.value, run.extracted.currency)}
                </div>
              </div>
            )}

            {run.status === 'running' ? (
              <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#B5CCCC] bg-[#ECF2F2] px-3 py-1.5 text-[13px] font-semibold text-[#214E50]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>
                  Stage {Math.min(doneCount + 1, run.stages.length)}/{run.stages.length}: {activeStage?.name ?? 'Verifying'}
                </span>
              </span>
            ) : (
              run.output && <DecisionBadge decision={run.output.decision} size="md" />
            )}
          </div>
        </div>

        {/* Tier 3: Compact 9-Stage Deterministic Verification Strip */}
        <div className="px-5 pb-3.5">
          <StageProgressStrip
            run={run}
            selectedStageId={focusedStageId}
            onSelectStage={(stageId) => setFocusedStageId(stageId)}
            isReplay={Boolean(replayRun)}
          />
        </div>
      </div>

      {/* Mobile / Tablet Pane Switcher (< 1024px) */}
      <div
        role="tablist"
        aria-label="Invoice review pane selector"
        className="flex lg:hidden rounded-[6px] border border-[#DDE1DB] bg-[#EEEFEA] p-1 gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'review'}
          onClick={() => setMobilePane('review')}
          className={cn(
            'flex-1 rounded-[4px] py-2 text-[13px] font-medium transition-colors',
            mobilePane === 'review'
              ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
              : 'text-[#59625D] hover:text-[#202725]',
          )}
        >
          Review &amp; Decision
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'pdf'}
          onClick={() => setMobilePane('pdf')}
          className={cn(
            'flex-1 rounded-[4px] py-2 text-[13px] font-medium transition-colors',
            mobilePane === 'pdf'
              ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
              : 'text-[#59625D] hover:text-[#202725]',
          )}
        >
          Source PDF
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'stages'}
          onClick={() => setMobilePane('stages')}
          className={cn(
            'flex-1 rounded-[4px] py-2 text-[13px] font-medium transition-colors',
            mobilePane === 'stages'
              ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
              : 'text-[#59625D] hover:text-[#202725]',
          )}
        >
          Stage Logs ({ranCount}/{run.stages.length})
        </button>
      </div>

      {/* 3. First-Class Split Working Area (Source PDF Left | Decision, Reconciliation, Fields & Stage Logs Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANE: Source PDF Document Viewer (Sticky on Desktop) */}
        <div
          className={cn(
            'min-w-0 lg:col-span-5 xl:col-span-6 lg:sticky lg:top-4',
            mobilePane === 'pdf' ? 'block' : 'hidden lg:block',
          )}
        >
          <PdfPreviewPanel run={run} heightClass="h-[520px] lg:h-[calc(100vh-190px)] min-h-[460px]" />
        </div>

        {/* RIGHT PANE: Decision, Reconciliation, Review Actions, Extracted Fields & Stage Logs */}
        <div
          className={cn(
            'min-w-0 lg:col-span-7 xl:col-span-6 space-y-5',
            mobilePane === 'pdf' ? 'hidden lg:block' : 'block',
          )}
        >
          {mobilePane === 'stages' ? (
            <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[16px] font-semibold text-[#202725]">9-stage verification log</h2>
                <span className="text-[12.5px] text-[#59625D] tabular-nums">
                  {ranCount} ran{skippedCount > 0 ? ` · ${skippedCount} skipped` : ''}
                </span>
              </div>
              <RunTimeline
                run={run}
                live={run.status === 'running'}
                focusedStageId={focusedStageId}
                onSelectStage={(id) => setFocusedStageId(id)}
              />
            </div>
          ) : (
            <>
              {/* Live Stage Stream when pipeline is actively executing */}
              {run.status === 'running' && (
                <div className="rounded-[6px] border border-[#B5CCCC] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDE1DB] pb-2.5">
                    <div>
                      <SectionLabel>{replayRun ? 'Visual Replay Stream' : 'Live Verification Stream'}</SectionLabel>
                      <div className="text-[14px] font-semibold text-[#202725] mt-0.5">
                        {replayRun
                          ? 'Stepping through recorded stage logs (does not re-run pipeline)'
                          : `Executing Stage ${Math.min(doneCount + 1, run.stages.length)} of ${run.stages.length}: ${activeStage?.name ?? 'Initializing'}`}
                      </div>
                    </div>
                    <span className="text-[12.5px] text-[#214E50] font-medium">
                      Pacing: {selectedPacing.label}
                    </span>
                  </div>
                  <RunTimeline run={run} live={true} focusedStageId={focusedStageId} />
                </div>
              )}

              {/* Decision Card & Permitted Reviewer Actions */}
              {run.output && (
                <DecisionCard
                  run={run}
                  onCorrectionFormToggle={(open) => setIsCorrectionFormOpen(open)}
                  embedPdfInCorrection={false}
                />
              )}

              {/* Reconciliation, Extracted Fields & Line Items */}
              {run.extracted ? (
                <ExtractedPanel
                  x={run.extracted}
                  originalExtracted={run.originalExtracted}
                  matchedPONumber={run.output?.matchedPO}
                  reconciliation={run.output?.reconciliation}
                />
              ) : (
                run.status === 'done' &&
                !isCorrectionFormOpen && (
                  <div className="rounded-[6px] border border-[#E6C88A] bg-[#FBF5E9]/60 p-5 text-[13.5px] text-[#202725] space-y-3">
                    <div className="text-[15px] font-semibold text-[#8A5300]">
                      No machine-readable text layer extracted (scanned PDF)
                    </div>
                    <p className="text-[#59625D] leading-relaxed">
                      Stage 02 (Read Document) found fewer than {RULES.minTextChars} readable text characters in this PDF. Because no OCR engine is bundled in this client-side prototype, automated field extraction halted before Stage 03 so no financial figures are guessed.
                    </p>
                    <div className="pt-2 border-t border-[#E6C88A]/60 space-y-1.5">
                      <div className="font-semibold text-[#202725]">Operator resolution workflow:</div>
                      <ol className="list-decimal pl-5 space-y-1 text-[#59625D]">
                        <li>Inspect the rendered invoice image in the Source PDF viewer on the left.</li>
                        <li>
                          Click <strong className="text-[#202725]">Manual Data Keying</strong> in the Decision panel above to enter the supplier, invoice number, issue date, PO reference, line items, and totals.
                        </li>
                        <li>
                          Click <strong className="text-[#202725]">Apply &amp; Revalidate Controls</strong> to execute Stages 04–09 deterministically.
                        </li>
                      </ol>
                    </div>
                  </div>
                )
              )}

              {/* Stage-by-Stage Verification Log (Always accessible at bottom of Right Pane) */}
              {run.status === 'done' && (
                <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-4 sm:p-5">
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[16px] font-semibold text-[#202725]">
                      Verification audit log
                    </h2>
                    <span className="text-[12.5px] text-[#59625D] tabular-nums">
                      {ranCount} stage{ranCount === 1 ? '' : 's'} ran
                      {skippedCount > 0 ? ` · ${skippedCount} skipped` : ` of ${run.stages.length}`}
                    </span>
                  </div>
                  <RunTimeline
                    run={run}
                    live={false}
                    focusedStageId={focusedStageId}
                    onSelectStage={(id) => setFocusedStageId(id === focusedStageId ? null : id)}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function StageProgressStrip({
  run,
  selectedStageId,
  onSelectStage,
  isReplay,
}: {
  run: Run;
  selectedStageId: string | null;
  onSelectStage: (stageId: string | null) => void;
  isReplay: boolean;
}) {
  const selectedStage = run.stages.find((s: StageResult) => s.id === selectedStageId) ?? null;
  const selectedIdx = selectedStage ? run.stages.findIndex((s: StageResult) => s.id === selectedStage.id) + 1 : 0;

  const badgeTone = (status: StageStatus, active: boolean) => {
    if (active) {
      return 'border-[#214E50] bg-[#ECF2F2] text-[#202725] ring-1 ring-[#214E50]';
    }
    switch (status) {
      case 'pass':
        return 'border-[#DDE1DB] bg-[#F9F9F6] text-[#202725] hover:bg-[#EEEFEA]';
      case 'warn':
        return 'border-[#E6C88A] bg-[#FBF5E9] text-[#8A5300] font-medium hover:bg-[#F5E8CE]';
      case 'fail':
        return 'border-[#E8B8B8] bg-[#FDF0F0] text-[#992626] font-medium hover:bg-[#F9DCDC]';
      case 'running':
        return 'border-[#214E50] bg-[#ECF2F2] text-[#214E50] font-medium';
      case 'skipped':
        return 'border-[#DDE1DB] bg-[#F5F5F1] text-[#5F6863] opacity-75';
      default:
        return 'border-[#DDE1DB] bg-[#FFFFFF] text-[#5F6863]';
    }
  };

  const tinyIcon = (status: StageStatus) => {
    const cls = 'h-3.5 w-3.5 shrink-0';
    switch (status) {
      case 'pass':
        return <CheckCircle2 className={cn(cls, 'text-[#1B5E3A]')} aria-hidden="true" />;
      case 'warn':
        return <AlertTriangle className={cn(cls, 'text-[#8A5300]')} aria-hidden="true" />;
      case 'fail':
        return <XCircle className={cn(cls, 'text-[#992626]')} aria-hidden="true" />;
      case 'running':
        return <Loader2 className={cn(cls, 'text-[#214E50] animate-spin')} aria-hidden="true" />;
      case 'skipped':
        return <MinusCircle className={cn(cls, 'text-[#5F6863]')} aria-hidden="true" />;
      default:
        return <Clock className={cn(cls, 'text-[#5F6863]')} aria-hidden="true" />;
    }
  };

  return (
    <div className="pt-3 border-t border-[#DDE1DB]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[12.5px] font-medium text-[#59625D]">
          {isReplay
            ? 'Visual replay · 9-stage pipeline'
            : '9-stage verification pipeline — select a stage to inspect log'}
        </span>
        {selectedStage && (
          <button
            type="button"
            onClick={() => onSelectStage(null)}
            className="text-[12.5px] font-medium text-[#214E50] hover:underline cursor-pointer"
          >
            Close stage log
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label="9-stage verification pipeline"
        className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5"
      >
        {run.stages.map((st: StageResult, idx: number) => {
          const isSelected = selectedStageId === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onSelectStage(isSelected ? null : st.id)}
              aria-expanded={isSelected}
              title={`Stage ${idx + 1}: ${st.name} (${st.status.toUpperCase()})${st.summary ? ` — ${st.summary}` : ''}`}
              className={cn(
                'flex items-center gap-1.5 rounded-[4px] border px-2 py-1.5 text-left transition-colors min-w-0 cursor-pointer',
                badgeTone(st.status, isSelected),
              )}
            >
              {tinyIcon(st.status)}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] leading-tight">
                  <span className="tabular-nums text-[#5F6863] mr-1">{idx + 1}.</span>
                  {st.name}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {selectedStage && (
        <div className="mt-2.5 rounded-[5px] border border-[#C5CBC3] bg-[#F9F9F6] p-3.5 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {tinyIcon(selectedStage.status)}
              <span className="font-mono text-[12px] font-medium text-[#59625D]">
                Stage {String(selectedIdx).padStart(2, '0')}
              </span>
              <span className="font-semibold text-[#202725]">{selectedStage.name}</span>
              {selectedStage.summary && (
                <span className="text-[#59625D]">· {selectedStage.summary}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectStage(null)}
              aria-label="Close selected stage details"
              className="p-0.5 text-[#59625D] hover:text-[#202725] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {selectedStage.logs.length > 0 ? (
            <ul className="mt-2 space-y-1 font-mono text-[12px] text-[#202725] pl-4 list-disc">
              {selectedStage.logs.map((logItem, i) => (
                <li key={i} className="break-words leading-relaxed">
                  {logItem.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-[12.5px] text-[#59625D]">
              {selectedStage.status === 'skipped'
                ? 'Skipped because an earlier blocking control halted downstream verification.'
                : 'No stage log entries recorded yet.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
