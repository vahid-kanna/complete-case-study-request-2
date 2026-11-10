import {
  ArrowLeft,
  Columns2,
  Download,
  FastForward,
  FileText,
  FolderOpen,
  Gauge,
  Loader2,
  Play,
  PlayCircle,
  RotateCcw,
  UploadCloud,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Tab } from '../App';
import { DecisionCard } from '../components/DecisionCard';
import { ExtractedPanel } from '../components/ExtractedPanel';
import { PdfPreviewPanel } from '../components/PdfPreviewPanel';
import { RunTimeline, StageProgressStrip } from '../components/RunTimeline';
import { Card, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { STAGE_DEFS, runPipeline } from '../lib/engine';
import { pdfStore } from '../lib/pdfStore';
import { RULES, VENDORS, centsAdd, centsSub, fmtMoney } from '../lib/referenceData';
import { SAMPLES, type Sample } from '../lib/samples';
import { store, useStore } from '../lib/store';
import type { Run, StageStatus, WorkspaceId } from '../lib/types';

const PACING_OPTIONS = [
  {
    id: 'demo',
    label: 'Live Demo (340ms)',
    shortLabel: 'Live (340ms)',
    delayMs: 340,
    title: 'Default live pacing (~3.1s total) — shows each stage and check as it executes',
  },
  {
    id: 'walkthrough',
    label: 'Walkthrough (680ms)',
    shortLabel: 'Walkthrough',
    delayMs: 680,
    title: 'Presentation pacing (~6.2s total) — ideal for live interview or Loom narration',
  },
  {
    id: 'fast',
    label: 'Instant (0ms)',
    shortLabel: '0ms',
    delayMs: 0,
    title: 'Immediate execution with zero artificial delay',
  },
] as const;

const SCENARIO_SHORT_LABELS: Record<string, string> = {
  happy: 'Happy Path',
  'implied-po': 'Implied PO',
  'split-overbill': 'Split Overbill',
  duplicate: 'Duplicate',
  scanned: 'Scanned PDF',
  tolerance: 'Tolerance',
  blocked: 'Blocked Vendor',
};

const CORE_SAMPLE_IDS = new Set(['happy', 'implied-po', 'split-overbill', 'duplicate', 'scanned']);

type PacingMode = (typeof PACING_OPTIONS)[number]['id'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function LiveRun({
  focusedRunId,
  onSelectRunId,
  triggerUploadCounter,
  onNavigate,
}: {
  focusedRunId?: string | null;
  onSelectRunId?: (id: string | null) => void;
  triggerUploadCounter?: number;
  onNavigate?: (t: Tab) => void;
}) {
  const [localRun, setLocalRun] = useState<Run | null>(null);
  const [replayRun, setReplayRun] = useState<Run | null>(null);
  const [confirmSuiteOpen, setConfirmSuiteOpen] = useState(false);
  const replayTokenRef = useRef<number>(0);

  const runs = useStore((s) => s.runs);
  const suiteRuns = useStore((s) => s.workspaces.suite.runs);
  const pos = useStore((s) => s.pos);
  const ledger = useStore((s) => s.ledger);
  const activeWorkspace = useStore((s) => s.activeWorkspace);

  // Sync when parent focuses a specific run (e.g. from Invoice History -> Open in Workbench)
  useEffect(() => {
    if (focusedRunId === null) {
      replayTokenRef.current += 1;
      setReplayRun(null);
      setLocalRun(null);
    } else if (focusedRunId) {
      const match = runs.find((r) => r.id === focusedRunId);
      if (match) {
        replayTokenRef.current += 1;
        setReplayRun(null);
        setLocalRun(match);
      }
    }
  }, [focusedRunId, runs]);

  const baseRun = localRun ? (runs.find((r) => r.id === localRun.id) ?? localRun) : null;
  const run = replayRun ?? baseRun;

  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [speed, setSpeed] = useState<PacingMode>('demo');
  const [evidenceView, setEvidenceView] = useState<'split' | 'data' | 'pdf'>('split');
  const [suite, setSuite] = useState<string | null>(null);
  const [focusedStageId, setFocusedStageId] = useState<string | null>(null);
  const [isCorrectionFormOpen, setIsCorrectionFormOpen] = useState<boolean>(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedPacing = PACING_OPTIONS.find((p) => p.id === speed) ?? PACING_OPTIONS[0];
  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  // Allow header "Upload Invoice" button to return to intake view cleanly
  useEffect(() => {
    if (triggerUploadCounter && triggerUploadCounter > 0) {
      replayTokenRef.current += 1;
      setReplayRun(null);
      setLocalRun(null);
      onSelectRunId?.(null);
    }
  }, [triggerUploadCounter]);

  async function process(file: File, source: 'upload' | 'sample', sampleId?: string, targetWorkspace?: WorkspaceId) {
    if (busy && !suite) return;
    replayTokenRef.current += 1;
    setReplayRun(null);
    // Always respect the user's active workspace unless an explicit targetWorkspace is requested
    const ws: WorkspaceId = targetWorkspace ?? activeWorkspace;
    if (ws !== activeWorkspace) {
      store.setActiveWorkspace(ws);
    }
    setBusy(true);
    setFocusedStageId(null);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    let registeredForRun = false;
    try {
      const finished = await runPipeline(file, {
        source,
        sampleId,
        workspace: ws,
        stepDelayMs: selectedPacing.delayMs,
        onUpdate: (r) => {
          if (!registeredForRun) {
            registeredForRun = true;
            void pdfStore.registerFile(file, { runId: r.id, fileHash: r.fileHash || undefined });
          }
          setLocalRun(r);
          onSelectRunId?.(r.id);
        },
      });
      await pdfStore.registerFile(file, { runId: finished.id, fileHash: finished.fileHash || undefined });
    } finally {
      setBusy(false);
    }
  }

  const runSample = (s: Sample) =>
    process(new File([s.build()], s.fileName, { type: 'application/pdf' }), 'sample', s.id, activeWorkspace);

  const openExistingRun = (existing: Run) => {
    replayTokenRef.current += 1;
    setReplayRun(null);
    setLocalRun(existing);
    onSelectRunId?.(existing.id);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const download = (s: Sample) => {
    const url = URL.createObjectURL(s.build());
    const a = document.createElement('a');
    a.href = url;
    a.download = s.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  async function executeSuiteRun() {
    if (busy || store.isBusy()) return;
    setConfirmSuiteOpen(false);
    replayTokenRef.current += 1;
    setReplayRun(null);
    setBusy(true);
    store.setActiveWorkspace('suite');
    store.resetWorkspace('suite');
    const suiteStepDelay = speed === 'fast' ? 0 : speed === 'walkthrough' ? 180 : 110;
    try {
      for (const s of SAMPLES) {
        setSuite(s.title);
        const file = new File([s.build()], s.fileName, { type: 'application/pdf' });
        let registeredForRun = false;
        const finished = await runPipeline(file, {
          source: 'sample',
          sampleId: s.id,
          workspace: 'suite',
          stepDelayMs: suiteStepDelay,
          onUpdate: (r) => {
            if (!registeredForRun) {
              registeredForRun = true;
              void pdfStore.registerFile(file, { runId: r.id, fileHash: r.fileHash || undefined });
            }
            setLocalRun(r);
            onSelectRunId?.(r.id);
          },
        });
        await pdfStore.registerFile(file, { runId: finished.id, fileHash: finished.fileHash || undefined });
      }
    } finally {
      setSuite(null);
      setBusy(false);
    }
  }

  const handleRequestRunSuite = () => {
    if (busy || store.isBusy()) return;
    if (suiteRuns.length > 0) {
      setConfirmSuiteOpen(true);
    } else {
      void executeSuiteRun();
    }
  };

  // Non-destructive visual replay of the currently selected run (preserves ledger & PO state)
  async function replayCurrentRun() {
    if (!baseRun || busy) return;
    const token = ++replayTokenRef.current;
    const stepDelay = speed === 'walkthrough' ? 680 : 340;
    setBusy(true);
    setFocusedStageId(null);

    try {
      const working: Run = {
        ...structuredClone(baseRun),
        status: 'running',
        extracted: undefined,
        output: undefined,
        stages: baseRun.stages.map((st) => ({
          ...st,
          status: 'pending' as StageStatus,
          summary: undefined,
          durationMs: undefined,
          logs: [],
        })),
      };
      setReplayRun(structuredClone(working));

      for (let i = 0; i < baseRun.stages.length; i++) {
        if (replayTokenRef.current !== token) return;
        const targetStage = baseRun.stages[i];

        if (targetStage.status === 'skipped') {
          working.stages[i].status = 'skipped';
          working.stages[i].summary = targetStage.summary;
          setReplayRun(structuredClone(working));
          continue;
        }

        working.stages[i].status = 'running';
        setReplayRun(structuredClone(working));
        await sleep(Math.round(stepDelay * 0.35));
        if (replayTokenRef.current !== token) return;

        if (targetStage.id === 'extract' && baseRun.extracted) {
          working.extracted = structuredClone(baseRun.extracted);
        }

        for (let j = 0; j < targetStage.logs.length; j++) {
          if (replayTokenRef.current !== token) return;
          working.stages[i].logs.push(targetStage.logs[j]);
          setReplayRun(structuredClone(working));
          if (j < targetStage.logs.length - 1) {
            await sleep(Math.min(75, Math.round(stepDelay * 0.18)));
          }
        }

        if (replayTokenRef.current !== token) return;
        await sleep(Math.round(stepDelay * 0.35));
        if (replayTokenRef.current !== token) return;

        working.stages[i].status = targetStage.status;
        working.stages[i].summary = targetStage.summary;
        working.stages[i].durationMs = targetStage.durationMs;
        setReplayRun(structuredClone(working));
      }
    } finally {
      if (replayTokenRef.current === token) {
        setReplayRun(null);
        setBusy(false);
      }
    }
  }

  function skipReplay() {
    replayTokenRef.current += 1;
    setReplayRun(null);
    setBusy(false);
  }

  const returnToIntake = () => {
    replayTokenRef.current += 1;
    setReplayRun(null);
    setLocalRun(null);
    onSelectRunId?.(null);
  };

  const ranCount = run ? run.stages.filter((s) => ['pass', 'warn', 'fail'].includes(s.status)).length : 0;
  const skippedCount = run ? run.stages.filter((s) => s.status === 'skipped').length : 0;
  const doneCount = ranCount + skippedCount;
  const activeStage =
    run?.stages.find((s) => s.status === 'running') ??
    (run ? [...run.stages].reverse().find((s) => s.status !== 'pending') : undefined);

  const openPos = pos.filter((p) => p.status === 'open');
  const totalOpenCommitment = openPos.reduce((acc, p) => centsAdd(acc, Math.max(0, centsSub(p.amount, p.billedToDate))), 0);
  const approvedVendorsCount = VENDORS.filter((v) => v.status === 'approved').length;

  const coreSamples = SAMPLES.filter((s) => CORE_SAMPLE_IDS.has(s.id));
  const bonusSamples = SAMPLES.filter((s) => !CORE_SAMPLE_IDS.has(s.id));

  const liveAnnouncement = run
    ? run.status === 'running'
        ? `${replayRun ? 'Visual replay of' : 'Processing'} ${run.fileName}: Stage ${doneCount + 1} of ${run.stages.length} (${activeStage?.name ?? 'Initializing'})`
        : run.output
          ? `Completed ${run.fileName}: Decision ${run.output.decision}. ${run.output.nextAction}`
          : `Completed ${run.fileName}`
    : '';

  const renderScenarioCard = (s: Sample, idx: number) => {
    const existingRun = runs.find((r) => r.sampleId === s.id);
    return (
      <div key={s.id} className="flex flex-col justify-between bg-white p-4 hover:bg-slate-50/60 transition-colors">
        <div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-mono font-semibold text-slate-500">
              {String(idx + 1).padStart(2, '0')} · {s.tag}
            </span>
            <DecisionBadge d={s.expected} />
          </div>
          <h3 className="mt-1.5 text-sm font-semibold text-slate-900">{s.title}</h3>
          <div className="mt-0.5 text-xs font-medium text-slate-700">{s.vendor}</div>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">{s.description}</p>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => download(s)}
            aria-label={`Download ${s.fileName}`}
            title={`Download ${s.fileName}`}
            className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>PDF</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            {existingRun ? (
              <>
                <button
                  type="button"
                  onClick={() => openExistingRun(existingRun)}
                  disabled={busy}
                  aria-label={`Open existing run for ${s.title}`}
                  className="inline-flex items-center gap-1 rounded-xs bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <FolderOpen className="h-3 w-3" aria-hidden="true" />
                  <span>Open Existing ({existingRun.id})</span>
                </button>
                <button
                  type="button"
                  onClick={() => runSample(s)}
                  disabled={busy}
                  title="Runs a fresh copy in this workspace (will be detected as a duplicate if already approved)"
                  className="inline-flex items-center gap-1 rounded-xs border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Run New Copy</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => runSample(s)}
                disabled={busy}
                aria-label={`Run scenario: ${s.title}`}
                className="inline-flex items-center gap-1 rounded-xs bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Try Sample</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Screen-reader live announcement */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Hidden file input shared across intake controls */}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Select vendor invoice PDF file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) process(f, 'upload', undefined, activeWorkspace);
          e.target.value = '';
        }}
      />

      {/* Suite Sandbox Reset Confirmation Banner */}
      {confirmSuiteOpen && (
        <div
          role="alertdialog"
          aria-label="Confirm Suite Sandbox reset and batch run"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <div>
            <strong>Run all 7 scenarios in Suite Sandbox?</strong> This will reset existing runs, demo ledger entries, and PO balances in <strong>Suite Sandbox</strong> ({suiteRuns.length} existing run{suiteRuns.length === 1 ? '' : 's'}) before running all 7 samples. Your <strong>Primary Workbench</strong> will not be affected.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmSuiteOpen(false)}
              className="rounded-xs border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void executeSuiteRun()}
              className="rounded-xs bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Confirm &amp; Run All 7 in Sandbox
            </button>
          </div>
        </div>
      )}

      {/* ── CASE 1: No Active Invoice Selected -> Clear, Focused Intake Screen ── */}
      {!run ? (
        <div className="space-y-6">
          <div className="grid gap-5 lg:grid-cols-12 items-stretch">
            {/* Primary Action Card: Process an Invoice */}
            <Card className="lg:col-span-7 flex flex-col justify-between p-5 sm:p-6">
              <div>
                <SectionLabel>Step 1 · Invoice Intake ({workspaceLabel})</SectionLabel>
                <h1 className="mt-0.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                  Process an invoice
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Upload a PDF to check the supplier, invoice details, duplicate history, and purchase order balance.
                </p>
              </div>

              <div
                role="button"
                tabIndex={0}
                aria-label="Upload invoice PDF: drop a PDF here or click to browse files"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f) process(f, 'upload', undefined, activeWorkspace);
                }}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileRef.current?.click();
                  }
                }}
                className={cn(
                  'mt-4 flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed px-6 py-8 text-center transition-colors',
                  drag
                    ? 'border-blue-600 bg-blue-50/60'
                    : 'border-slate-300 bg-slate-50/60 hover:border-blue-600 hover:bg-blue-50/20',
                  busy && 'pointer-events-none opacity-60',
                )}
              >
                <UploadCloud className="h-7 w-7 text-blue-700" aria-hidden="true" />
                <div className="mt-2 text-sm font-semibold text-slate-900">
                  Upload invoice PDF (drop file here or click to browse)
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Processes into <strong>{workspaceLabel}</strong> · Digital text PDFs or scanned PDFs (max 15 MB)
                </div>
              </div>

              {/* Brief, Honest Prototype Scope Disclosures */}
              <div className="mt-4 rounded-md border border-slate-200/90 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
                <div className="font-semibold text-slate-800">Prototype scope &amp; disclosures:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li><strong>Demo master data:</strong> Evaluates against {VENDORS.length} demo suppliers ({approvedVendorsCount} approved, {VENDORS.length - approvedVendorsCount} blocked) and {pos.length} USD purchase orders.</li>
                  <li><strong>Scanned PDFs:</strong> Image-only scans with no text layer are routed to Manual Data Keying (no OCR engine is bundled).</li>
                  <li><strong>Browser-local storage:</strong> Decisions and PO balances persist in this browser&apos;s <code className="font-mono">localStorage</code> only (not a live ERP or payment system).</li>
                </ul>
              </div>

              {runs.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                  <label htmlFor="select-existing-run" className="font-medium text-slate-700">
                    Open an existing run in {workspaceLabel}:
                  </label>
                  <select
                    id="select-existing-run"
                    value=""
                    onChange={(e) => {
                      const found = runs.find((r) => r.id === e.target.value) ?? null;
                      if (found) openExistingRun(found);
                    }}
                    className="rounded-xs border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-700"
                  >
                    <option value="">Select from {runs.length} processed run(s)…</option>
                    {runs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.id} · {r.fileName} ({r.output?.decision ?? r.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </Card>

            {/* Right Card: Active Reference Data Summary & Secondary Controls */}
            <Card className="lg:col-span-5 flex flex-col justify-between overflow-hidden">
              <div className="p-5 sm:p-6 space-y-4">
                <div>
                  <SectionLabel>Demo Reference Data · {workspaceLabel}</SectionLabel>
                  <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                    Active Suppliers, POs &amp; Validation Rules
                  </h2>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-xs">
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2">
                    <dt className="text-slate-600">Demo Suppliers</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {approvedVendorsCount} Approved · {VENDORS.length - approvedVendorsCount} Blocked
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2">
                    <dt className="text-slate-600">Open PO Balance (USD)</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {openPos.length} Open · {fmtMoney(totalOpenCommitment)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2">
                    <dt className="text-slate-600">Max Overbill Allowance</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      +{RULES.priceTolerancePct * 100}% or {fmtMoney(RULES.priceToleranceAbs)} (lower)
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <dt className="text-slate-600">Workspace Demo Ledger</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {ledger.length} Recorded Invoices
                    </dd>
                  </div>
                </dl>

                {/* Secondary Pacing & Pipeline Reference Disclosure */}
                <details className="rounded-md border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs">
                  <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                    Pacing speed &amp; 9-stage check details ({selectedPacing.shortLabel})
                  </summary>
                  <div className="mt-2.5 space-y-2.5">
                    <div>
                      <div className="mb-1 text-slate-600 font-medium">Visual step pacing:</div>
                      <div
                        role="group"
                        aria-label="Execution pacing selector"
                        className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5 text-xs font-medium"
                      >
                        {PACING_OPTIONS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setSpeed(p.id)}
                            aria-pressed={speed === p.id}
                            title={p.title}
                            className={cn(
                              'rounded-xs px-2 py-1 text-xs transition-colors whitespace-nowrap shrink-0',
                              speed === p.id
                                ? 'bg-slate-900 text-white font-semibold'
                                : 'text-slate-600 hover:text-slate-900',
                            )}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="text-slate-500 leading-relaxed">
                      Checks supplier master status, invoice arithmetic (requires itemized or flat-fee schedule), duplicate history, and remaining PO capacity.
                    </p>
                  </div>
                </details>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200/80 bg-slate-50/70 px-5 py-3 text-xs">
                <span className="text-slate-600">Header-level PO balance matching</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('data')}
                    className="font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                  >
                    Inspect Demo POs &amp; Suppliers →
                  </button>
                )}
              </div>
            </Card>
          </div>

          {/* Try a Prepared Sample: 1 Happy Path + 4 Core Edge Cases Prominent, 2 Bonus in Secondary Disclosure */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/50 px-5 py-4">
              <div>
                <SectionLabel>Step 2 · Try a Prepared Sample</SectionLabel>
                <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                  Core Case-Study Scenarios (1 Happy Path + 4 Deliberate Edge Cases)
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Each sample builds a real PDF file and runs it through the same parsing and validation pipeline as an uploaded file.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRequestRunSuite}
                disabled={busy}
                title="Resets Suite Sandbox and runs all 7 prepared scenarios sequentially"
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                <span>Run All 7 in Suite Sandbox</span>
              </button>
            </div>

            <div className="grid divide-y sm:grid-cols-2 lg:grid-cols-3 sm:divide-y-0 gap-px bg-slate-200/80">
              {coreSamples.map((s, idx) => renderScenarioCard(s, idx))}
            </div>

            {/* Secondary disclosure for additional scenarios & full 9-stage list */}
            <details className="border-t border-slate-200/80 bg-slate-50/50">
              <summary className="cursor-pointer px-5 py-3 text-xs font-semibold text-slate-700 hover:text-slate-900">
                Additional prepared scenarios ({bonusSamples.length} more: Tolerance Auto-Approve &amp; Blocked Supplier) &amp; 9-stage reference
              </summary>
              <div className="border-t border-slate-200/80">
                <div className="grid divide-y sm:grid-cols-2 sm:divide-y-0 gap-px bg-slate-200/80">
                  {bonusSamples.map((s, idx) => renderScenarioCard(s, coreSamples.length + idx))}
                </div>
                <div className="border-t border-slate-200/80 bg-slate-50/40 px-5 py-4">
                  <div className="text-xs font-semibold text-slate-700">9-Stage Deterministic Verification Pipeline</div>
                  <div className="mt-2.5 grid gap-x-6 gap-y-2 sm:grid-cols-3">
                    {STAGE_DEFS.map((st, i) => (
                      <div key={st.id} className="flex items-baseline gap-2 text-xs">
                        <span className="font-mono font-semibold tabular-nums text-slate-400">{String(i + 1).padStart(2, '0')}</span>
                        <div>
                          <span className="font-medium text-slate-800">{st.name}</span>
                          <span className="text-slate-500"> — {st.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </details>
          </Card>
        </div>
      ) : (
        /* ── CASE 2: Active Invoice Running or Processed -> Focused Full-Width Workbench ── */
        <div className="space-y-4">
          {/* Unified Navigation & Scenario Switcher Bar */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-2.5 bg-white">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={returnToIntake}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>Upload / All Scenarios</span>
                </button>

                <button
                  type="button"
                  onClick={handleRequestRunSuite}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <PlayCircle className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>Run All 7 (Sandbox)</span>
                </button>

                {replayRun && (
                  <button
                    type="button"
                    onClick={skipReplay}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>End Visual Replay</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {runs.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="Select-recent-run" className="text-xs font-medium text-slate-500 whitespace-nowrap">
                      Workspace runs ({runs.length}):
                    </label>
                    <select
                      id="Select-recent-run"
                      value={run.id}
                      disabled={busy}
                      onChange={(e) => {
                        const val = e.target.value;
                        replayTokenRef.current += 1;
                        setReplayRun(null);
                        if (!val) {
                          setLocalRun(null);
                          onSelectRunId?.(null);
                        } else {
                          const found = runs.find((r) => r.id === val) ?? null;
                          setLocalRun(found);
                          onSelectRunId?.(found?.id ?? null);
                        }
                      }}
                      className="max-w-[230px] rounded-xs border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-800 focus:border-blue-700 focus:bg-white disabled:opacity-50"
                    >
                      {runs.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.id} · {r.fileName} ({r.output?.decision ?? r.status})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div
                  role="group"
                  aria-label="Execution pacing selector"
                  className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs font-medium"
                >
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 text-slate-500">
                    <Gauge className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  </span>
                  {PACING_OPTIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSpeed(p.id)}
                      aria-pressed={speed === p.id}
                      title={p.title}
                      className={cn(
                        'rounded-xs px-2 py-1 text-xs transition-colors whitespace-nowrap shrink-0',
                        speed === p.id
                          ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900',
                      )}
                    >
                      {p.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Scenario Switcher Strip: Opens existing run if already processed in workspace, or runs it if new */}
            <div
              role="group"
              aria-label="Prepared invoice scenarios"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/80 px-4 sm:px-5 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-500 mr-1 whitespace-nowrap">Prepared Scenarios:</span>
                {SAMPLES.map((s, idx) => {
                  const isCurrent = run.sampleId === s.id;
                  const existingForSample = runs.find((r) => r.sampleId === s.id);
                  const shortTitle = SCENARIO_SHORT_LABELS[s.id] ?? s.tag;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (existingForSample) {
                          openExistingRun(existingForSample);
                        } else {
                          void runSample(s);
                        }
                      }}
                      title={
                        existingForSample
                          ? `Open existing run ${existingForSample.id} (${s.title})`
                          : `Run scenario: ${s.title} (${s.vendor})`
                      }
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-xs border px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-40',
                        isCurrent
                          ? 'border-blue-600 bg-blue-700 text-white font-semibold shadow-2xs'
                          : existingForSample
                            ? 'border-blue-200 bg-blue-50/60 text-blue-900 hover:bg-blue-100/70'
                            : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900',
                      )}
                    >
                      <span className={cn('font-mono text-xs', isCurrent ? 'text-blue-100' : 'text-slate-400')}>
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span>{shortTitle}</span>
                      {existingForSample && !isCurrent && (
                        <span className="font-mono text-[10px] opacity-75">(open)</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {run.sampleId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const samp = SAMPLES.find((x) => x.id === run.sampleId);
                    if (samp) void runSample(samp);
                  }}
                  title="Runs a second copy of this sample PDF in the current workspace (tests duplicate detection)"
                  className="inline-flex items-center gap-1 rounded-xs border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Run New Copy of This Sample</span>
                </button>
              )}
            </div>
          </Card>

          {/* 1. Prioritized Invoice Identity, Financial Summary & Live 9-Stage Progress Strip */}
          <Card className="overflow-hidden">
            {/* Document & Execution Status Bar */}
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 border-b px-4 sm:px-5 py-3 transition-colors',
                run.status === 'running'
                  ? 'border-blue-200 bg-blue-50/70'
                  : 'border-slate-200/80 bg-slate-50/70',
              )}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <h1 className="truncate text-sm sm:text-base font-semibold text-slate-900">{run.fileName}</h1>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="font-mono text-xs text-slate-600">{run.id}</span>
                {(run.revision ?? 1) > 1 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-xs font-semibold text-blue-800">Revision #{run.revision}</span>
                  </>
                )}
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="font-mono text-xs tabular-nums text-slate-500">{(run.fileSize / 1024).toFixed(1)} KB</span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {suite && (
                  <span className="rounded-xs border border-blue-200 bg-white px-2 py-0.5 text-xs font-semibold text-blue-800">
                    Suite Batch: {suite}
                  </span>
                )}
                {run.status === 'running' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xs border border-blue-300 bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white shadow-2xs">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>
                      {replayRun ? 'VISUAL REPLAY' : 'LIVE EXECUTION'} · Stage {Math.min(doneCount + 1, run.stages.length)}/{run.stages.length}:{' '}
                      {activeStage?.name ?? 'Initializing'}
                    </span>
                  </span>
                ) : (
                  <>
                    {run.output && <DecisionBadge d={run.output.decision} size="lg" />}
                    {baseRun && (
                      <button
                        type="button"
                        onClick={replayCurrentRun}
                        disabled={busy}
                        title="Visually step through the recorded stage logs without re-running the pipeline or changing ledger/PO state"
                        className="inline-flex items-center gap-1 rounded-xs border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3 text-blue-700" aria-hidden="true" />
                        <span>Visual Replay (No Re-Run)</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* 4 Core Operator Facts: Supplier Identity · Invoice # & Date · Total Amount · Matched PO */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 sm:divide-x divide-slate-200/80 bg-white">
              <div className="px-4 sm:px-5 py-3.5">
                <div className="text-xs font-medium text-slate-500">Issuing Supplier</div>
                <div className="mt-0.5 truncate text-sm sm:text-base font-semibold text-slate-900">
                  {run.extracted?.vendorName.value ?? (run.status === 'running' ? 'Extracting from PDF…' : 'No readable text')}
                </div>
                <div className="mt-0.5 font-mono text-xs text-slate-500">
                  {run.extracted?.vendorId ? (
                    run.extracted.vendorId
                  ) : run.extracted?.vendorMatchType === 'candidate' && run.extracted?.vendorCandidateName ? (
                    <span className="text-amber-700 font-semibold">
                      Candidate: {run.extracted.vendorCandidateName} ({run.extracted.vendorCandidateId}) — unverified
                    </span>
                  ) : run.status === 'running' ? (
                    'Awaiting Stage 03–05'
                  ) : (
                    'Unmatched supplier ID'
                  )}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3.5">
                <div className="text-xs font-medium text-slate-500">Invoice Number &amp; Issue Date</div>
                <div className="mt-0.5 truncate font-mono text-sm sm:text-base font-semibold text-slate-900">
                  {run.extracted?.invoiceNumber.value ?? (run.status === 'running' ? 'Extracting…' : '—')}
                </div>
                <div className="mt-0.5 font-mono text-xs text-slate-500">
                  {run.extracted?.invoiceDate.value ?? (run.status === 'running' ? 'Awaiting Stage 03' : 'No valid date')}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3.5">
                <div className="text-xs font-medium text-slate-500">Invoice Total ({run.extracted?.currency ?? 'UNKNOWN'})</div>
                <div className="mt-0.5 font-mono text-base sm:text-lg font-semibold tabular-nums text-slate-900">
                  {run.extracted?.total.value != null
                    ? fmtMoney(run.extracted.total.value, run.extracted.currency)
                    : run.status === 'running'
                      ? 'Calculating…'
                      : '—'}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {(run.extracted?.unreadablePages?.length ?? 0) > 0 && !run.extracted?.unreadablePagesVerified ? (
                    <span className="font-semibold text-amber-700">
                      Page {run.extracted!.unreadablePages!.join(', ')} image-only / unreadable
                    </span>
                  ) : run.extracted?.taxInclusive ? (
                    'Tax inclusive'
                  ) : run.extracted?.tax.value != null ? (
                    `Includes ${fmtMoney(run.extracted.tax.value, run.extracted.currency)} tax`
                  ) : run.status === 'running' ? (
                    'Checking line items & tax'
                  ) : (
                    'No separate tax line'
                  )}
                </div>
              </div>
              <div className="px-4 sm:px-5 py-3.5">
                <div className="text-xs font-medium text-slate-500">Matched Purchase Order</div>
                <div className="mt-0.5 font-mono text-sm sm:text-base font-semibold text-slate-900">
                  {run.output?.matchedPO ?? run.extracted?.poNumber.value ?? (run.status === 'running' ? 'Matching PO…' : '—')}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {run.output?.poMatchMethod === 'explicit'
                    ? 'Explicit PO reference on PDF'
                    : run.output?.poMatchMethod === 'inferred'
                      ? 'Inferred candidate from open supplier POs'
                      : run.status === 'running'
                        ? 'Awaiting Stage 07 PO Match'
                        : 'No valid PO match'}
                </div>
              </div>
            </div>

            {/* Always-Visible 9-Stage Progress Strip with Inline Stage Log Inspector */}
            <StageProgressStrip
              run={run}
              selectedStageId={focusedStageId}
              onSelectStage={(stageId) => setFocusedStageId(stageId)}
              isReplay={Boolean(replayRun)}
            />
          </Card>

          {/* ── ABOVE-THE-FOLD LIVE EXECUTION THEATER WHEN RUNNING ── */}
          {run.status === 'running' ? (
            <Card className="border-blue-200 p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
                <div>
                  <SectionLabel>{replayRun ? 'Visual Replay Mode' : 'Live Verification Stream'}</SectionLabel>
                  <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                    {replayRun
                      ? 'Stepping Through Recorded Stage Logs (Does Not Re-Run Pipeline or Change State)'
                      : 'Real-Time Stage Execution & Source Invoice Inspection'}
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-xs font-medium text-blue-800">
                  <span className="h-2 w-2 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
                  <span>
                    Stage {Math.min(doneCount + 1, run.stages.length)} of {run.stages.length} (
                    {activeStage?.name ?? 'Initializing'}) · Pacing: {selectedPacing.label}
                  </span>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-12 items-start">
                <div className="min-w-0 lg:col-span-7">
                  <RunTimeline run={run} live={true} focusedStageId={focusedStageId} />
                </div>
                <div className="min-w-0 lg:col-span-5">
                  <PdfPreviewPanel run={run} heightClass="h-[480px]" />
                </div>
              </div>
            </Card>
          ) : (
            <>
              {/* 2. Decision Summary, Owner, Reason for Decision & Exception Resolution Controls */}
              {run.output && (
                <DecisionCard
                  run={run}
                  onCorrectionFormToggle={(open) => setIsCorrectionFormOpen(open)}
                />
              )}

              {/* 3. Side-by-Side Source Document & Extracted / Reconciliation Evidence */}
              {(!isCorrectionFormOpen || run.extracted) && (
                <Card className="p-4 sm:p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
                    <div>
                      <SectionLabel>Verification Evidence</SectionLabel>
                      <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                        {isCorrectionFormOpen
                          ? 'Extracted Fields & PO Reconciliation Snapshot'
                          : 'Source Invoice PDF & Extracted Reconciliation Data'}
                      </h2>
                    </div>
                    {!isCorrectionFormOpen && (
                      <div
                        role="tablist"
                        aria-label="Evidence layout selector"
                        className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs font-medium"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={evidenceView === 'split'}
                          onClick={() => setEvidenceView('split')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                            evidenceView === 'split'
                              ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                              : 'text-slate-600 hover:text-slate-900',
                          )}
                        >
                          <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Side-by-Side</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={evidenceView === 'data'}
                          onClick={() => setEvidenceView('data')}
                          className={cn(
                            'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                            evidenceView === 'data'
                              ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                              : 'text-slate-600 hover:text-slate-900',
                          )}
                        >
                          Extracted Data
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={evidenceView === 'pdf'}
                          onClick={() => setEvidenceView('pdf')}
                          className={cn(
                            'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                            evidenceView === 'pdf'
                              ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                              : 'text-slate-600 hover:text-slate-900',
                          )}
                        >
                          Source PDF
                        </button>
                      </div>
                    )}
                  </div>

                  {isCorrectionFormOpen ? (
                    run.extracted ? (
                      <ExtractedPanel
                        x={run.extracted}
                        originalExtracted={run.originalExtracted}
                        matchedPONumber={run.output?.matchedPO}
                        reconciliation={run.output?.reconciliation}
                      />
                    ) : null
                  ) : (
                    <div
                      className={cn(
                        'grid gap-6 items-start',
                        evidenceView === 'split' ? 'lg:grid-cols-12' : 'grid-cols-1',
                      )}
                    >
                      {(evidenceView === 'split' || evidenceView === 'pdf') && (
                        <div className={cn('min-w-0', evidenceView === 'split' && 'lg:col-span-6')}>
                          <PdfPreviewPanel run={run} heightClass="h-[540px]" />
                        </div>
                      )}

                      {(evidenceView === 'split' || evidenceView === 'data') && (
                        <div className={cn('min-w-0', evidenceView === 'split' && 'lg:col-span-6')}>
                          {run.extracted ? (
                            <ExtractedPanel
                              x={run.extracted}
                              originalExtracted={run.originalExtracted}
                              matchedPONumber={run.output?.matchedPO}
                              reconciliation={run.output?.reconciliation}
                            />
                          ) : (
                            <div className="rounded-md border border-slate-200/90 bg-slate-50/70 p-5 text-xs text-slate-600 space-y-3">
                              <div className="text-sm font-semibold text-slate-900">
                                No Machine-Readable Text Layer Extracted
                              </div>
                              <p className="leading-relaxed">
                                Stage 02 (Read Document) found fewer than {RULES.minTextChars} readable text characters in this PDF. Because no OCR engine is bundled in this client-side prototype, automated field extraction stopped before Stage 03 so no financial figures are guessed.
                              </p>
                              <div className="rounded-xs border border-slate-200 bg-white p-3 space-y-1.5">
                                <div className="font-semibold text-slate-800">Operator resolution workflow:</div>
                                <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                                  <li>Inspect the rendered invoice image in the Source PDF preview.</li>
                                  <li>
                                    Open <strong>Manual Data Keying</strong> above and enter the supplier, invoice number, issue date, currency, PO reference, line items, and totals from the document.
                                  </li>
                                  <li>
                                    Click <strong>Apply &amp; Revalidate Controls</strong> to run Stages 04–09 deterministically.
                                  </li>
                                </ol>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              )}

              {/* 4. Stage-by-Stage Processing Details */}
              <Card className="p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <SectionLabel>Processing Details</SectionLabel>
                    <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                      Stage-by-Stage Verification Log
                    </h2>
                  </div>
                  <span className="font-mono text-xs text-slate-500">
                    {ranCount} check stage{ranCount === 1 ? '' : 's'} ran
                    {skippedCount > 0 ? ` · ${skippedCount} skipped` : ` of ${run.stages.length}`}
                  </span>
                </div>
                <RunTimeline run={run} live={false} focusedStageId={focusedStageId} />
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}
