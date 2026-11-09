import {
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  FastForward,
  FileText,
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
  const replayTokenRef = useRef<number>(0);

  const runs = useStore((s) => s.runs);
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
  // Default to 'demo' (340ms/stage) so evaluators visually see each stage execute in real time
  const [speed, setSpeed] = useState<PacingMode>('demo');
  const [evidenceView, setEvidenceView] = useState<'split' | 'data' | 'pdf'>('split');
  const [suite, setSuite] = useState<string | null>(null);
  const [showScenarioDrawer, setShowScenarioDrawer] = useState<boolean>(false);
  const [focusedStageId, setFocusedStageId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedPacing = PACING_OPTIONS.find((p) => p.id === speed) ?? PACING_OPTIONS[0];

  // Allow header "Upload Invoice" button to return to intake view cleanly
  useEffect(() => {
    if (triggerUploadCounter && triggerUploadCounter > 0) {
      replayTokenRef.current += 1;
      setReplayRun(null);
      setLocalRun(null);
      onSelectRunId?.(null);
      setShowScenarioDrawer(false);
    }
  }, [triggerUploadCounter]);

  async function process(file: File, source: 'upload' | 'sample', sampleId?: string, targetWorkspace?: WorkspaceId) {
    if (busy && !suite) return;
    replayTokenRef.current += 1;
    setReplayRun(null);
    const ws: WorkspaceId = targetWorkspace ?? (source === 'upload' ? 'primary' : activeWorkspace);
    if (ws !== activeWorkspace) {
      store.setActiveWorkspace(ws);
    }
    setBusy(true);
    setFocusedStageId(null);
    setShowScenarioDrawer(false);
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

  const download = (s: Sample) => {
    const url = URL.createObjectURL(s.build());
    const a = document.createElement('a');
    a.href = url;
    a.download = s.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  async function runSuite() {
    if (busy || store.isBusy()) return;
    replayTokenRef.current += 1;
    setReplayRun(null);
    setBusy(true);
    setShowScenarioDrawer(false);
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

  // Non-destructive visual replay of the currently selected run (preserves ledger & PO state)
  async function replayCurrentRun() {
    if (!baseRun || busy) return;
    const token = ++replayTokenRef.current;
    const stepDelay = speed === 'walkthrough' ? 680 : 340;
    setBusy(true);
    setFocusedStageId(null);
    setShowScenarioDrawer(false);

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

  const computeMs = run ? run.stages.reduce((acc, s) => acc + (s.durationMs ?? 0), 0) : 0;
  const wallMs = run ? Math.max(0, (run.finishedAt ?? Date.now()) - run.startedAt) : 0;
  const doneCount = run?.stages.filter((s) => !['pending', 'running'].includes(s.status)).length ?? 0;
  const activeStage =
    run?.stages.find((s) => s.status === 'running') ??
    (run ? [...run.stages].reverse().find((s) => s.status !== 'pending') : undefined);

  const openPos = pos.filter((p) => p.status === 'open');
  const totalOpenCommitment = openPos.reduce((acc, p) => centsAdd(acc, Math.max(0, centsSub(p.amount, p.billedToDate))), 0);
  const approvedVendorsCount = VENDORS.filter((v) => v.status === 'approved').length;

  const liveAnnouncement = run
    ? run.status === 'running'
      ? `Processing ${run.fileName}: Stage ${doneCount + 1} of ${run.stages.length} (${activeStage?.name ?? 'Initializing'})`
      : run.output
        ? `Completed ${run.fileName}: Decision ${run.output.decision}. ${run.output.nextAction}`
        : `Completed ${run.fileName}`
    : '';

  const handleStageClick = (stageId: string) => {
    setFocusedStageId(stageId);
    const el = document.getElementById(`stage-row-${stageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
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
          if (f) process(f, 'upload', undefined, 'primary');
          e.target.value = '';
        }}
      />

      {/* ── CASE 1: No Active Invoice Selected -> Full Intake & Demonstration Grid ── */}
      {!run ? (
        <div className="space-y-6">
          {/* Primary Task Row: Upload Invoice PDF + Quick Environment Summary */}
          <div className="grid gap-5 lg:grid-cols-12 items-stretch">
            {/* Primary Action Card: Upload Vendor PDF */}
            <Card className="lg:col-span-7 flex flex-col justify-between p-5 sm:p-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <SectionLabel>Invoice Intake</SectionLabel>
                    <h1 className="mt-0.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                      Process Vendor Invoice PDF
                    </h1>
                  </div>
                  <div
                    role="group"
                    aria-label="Execution pacing selector"
                    className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium"
                  >
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 text-slate-500">
                      <Gauge className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <span>Pacing:</span>
                    </span>
                    {PACING_OPTIONS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSpeed(p.id)}
                        aria-pressed={speed === p.id}
                        title={p.title}
                        className={cn(
                          'rounded-xs px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0',
                          speed === p.id
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900',
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Drop a PDF invoice below to extract text coordinates, validate line-item math and supplier status, reconcile against open purchase orders, and produce an explainable decision with every intermediate stage visible live.
                </p>
              </div>

              <div
                role="button"
                tabIndex={0}
                aria-label="Drop PDF invoice here, or click to browse files"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f) process(f, 'upload', undefined, 'primary');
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
                  Drop vendor PDF invoice here, or click to select a file
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Supports digital text-layer PDFs and scanned image PDFs (routed to Manual Data Keying · max 15 MB)
                </div>
              </div>

              {runs.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                  <label htmlFor="select-existing-run" className="font-medium text-slate-600">
                    Re-open a processed invoice in this workspace:
                  </label>
                  <select
                    id="select-existing-run"
                    value=""
                    onChange={(e) => {
                      const found = runs.find((r) => r.id === e.target.value) ?? null;
                      if (found) {
                        setLocalRun(found);
                        onSelectRunId?.(found.id);
                      }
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

            {/* Right Card: Active Control Parameters & Register Snapshot */}
            <Card className="lg:col-span-5 flex flex-col justify-between overflow-hidden">
              <div className="p-5 sm:p-6">
                <SectionLabel>Active Procurement Controls</SectionLabel>
                <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                  Reference Registers &amp; Policy Rules
                </h2>
                <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3.5 text-xs">
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2.5">
                    <dt className="text-slate-600">Approved Suppliers</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {approvedVendorsCount} Approved · {VENDORS.length - approvedVendorsCount} Blocked
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2.5">
                    <dt className="text-slate-600">Open PO Capacity (USD)</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {openPos.length} Open · {fmtMoney(totalOpenCommitment)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between border-b border-slate-100 pb-2.5">
                    <dt className="text-slate-600">2-Way Price Tolerance</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      ±{RULES.priceTolerancePct * 100}% or {fmtMoney(RULES.priceToleranceAbs)} (lower)
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <dt className="text-slate-600">Duplicate Protection Ledger</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {ledger.length} Recorded Invoices
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200/80 bg-slate-50/70 px-5 py-3 text-xs">
                <span className="text-slate-600">9 deterministic stages · Zero silent overrides</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('data')}
                    className="font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                  >
                    View PO &amp; Vendor Master →
                  </button>
                )}
              </div>
            </Card>
          </div>

          {/* Prepared Case-Study Demonstration Scenarios (Compact 2-Column / 3-Column Grid) */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/50 px-5 py-4">
              <div>
                <SectionLabel>Prepared Case-Study Demonstrations</SectionLabel>
                <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                  Explore Real PDF Invoice Scenarios ({SAMPLES.length})
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Each scenario synthesizes a genuine PDF binary (vector or scanned raster) and executes the full 9-stage pipeline live.
                </p>
              </div>
              <button
                type="button"
                onClick={runSuite}
                disabled={busy}
                title="Runs all 7 demonstration PDFs sequentially inside the isolated Suite Sandbox"
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                <span>Run All 7 in Suite Sandbox</span>
              </button>
            </div>

            <div className="grid divide-y sm:grid-cols-2 lg:grid-cols-3 sm:divide-y-0 gap-px bg-slate-200/80">
              {SAMPLES.map((s, idx) => (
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

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <span className="truncate font-mono text-xs text-slate-500" title={s.fileName}>
                      {s.fileName}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => download(s)}
                        aria-label={`Download ${s.fileName}`}
                        title={`Download ${s.fileName}`}
                        className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => runSample(s)}
                        disabled={busy}
                        aria-label={`Run scenario: ${s.title}`}
                        className="inline-flex items-center gap-1 rounded-xs bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span>Run Scenario</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* 9-Stage Pipeline Reference Footer */}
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
          </Card>
        </div>
      ) : (
        /* ── CASE 2: Active Invoice Running or Processed -> Focused Full-Width Workbench ── */
        <div className="space-y-5">
          {/* Compact Top Action & Scenario Switcher Bar */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-2.5 bg-white">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <UploadCloud className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                  <span>Upload PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowScenarioDrawer((v) => !v)}
                  aria-expanded={showScenarioDrawer}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <span>Prepared Scenarios ({SAMPLES.length})</span>
                  {showScenarioDrawer ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={runSuite}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <PlayCircle className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>Run All 7 (Sandbox)</span>
                </button>

                {run.status !== 'running' && baseRun && (
                  <button
                    type="button"
                    onClick={replayCurrentRun}
                    disabled={busy}
                    title="Visually replay the 9-stage execution and checks for this invoice without modifying ledger state"
                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100/80 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Replay Live Run</span>
                  </button>
                )}

                {replayRun && (
                  <button
                    type="button"
                    onClick={skipReplay}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Skip Replay</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {runs.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="Select-recent-run" className="text-xs font-medium text-slate-500 whitespace-nowrap">
                      Switch invoice:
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

            {/* Collapsible Compact Scenario Picker Drawer */}
            {showScenarioDrawer && (
              <div className="border-t border-slate-200 bg-slate-50/80 p-4">
                <div className="mb-2.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Select a demonstration PDF scenario to execute:</span>
                  <button
                    type="button"
                    onClick={() => {
                      replayTokenRef.current += 1;
                      setReplayRun(null);
                      setLocalRun(null);
                      onSelectRunId?.(null);
                      setShowScenarioDrawer(false);
                    }}
                    className="font-medium text-blue-700 hover:underline"
                  >
                    Return to full intake overview
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {SAMPLES.map((s, idx) => {
                    const isCurrent = run.sampleId === s.id;
                    return (
                      <div
                        key={s.id}
                        className={cn(
                          'flex flex-col justify-between rounded-md border p-3 text-xs transition-colors',
                          isCurrent
                            ? 'border-blue-300 bg-blue-50/60'
                            : 'border-slate-200/90 bg-white hover:border-slate-300',
                        )}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono font-semibold text-slate-500">
                              {String(idx + 1).padStart(2, '0')} · {s.tag}
                            </span>
                            <DecisionBadge d={s.expected} />
                          </div>
                          <div className="mt-1 font-semibold text-slate-900 truncate" title={s.title}>
                            {s.title}
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-slate-500" title={s.description}>
                            {s.vendor}
                          </p>
                        </div>
                        <div className="mt-2.5 flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => download(s)}
                            aria-label={`Download ${s.fileName}`}
                            className="rounded-xs px-1.5 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runSample(s)}
                            aria-label={`Run scenario: ${s.title}`}
                            className="inline-flex items-center gap-1 rounded-xs bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-40"
                          >
                            <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                            <span>Run</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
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
                      LIVE EXECUTION · Stage {Math.min(doneCount + 1, run.stages.length)}/{run.stages.length}:{' '}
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
                        title="Replay the live stage-by-stage verification for this invoice"
                        className="inline-flex items-center gap-1 rounded-xs border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3 text-blue-700" aria-hidden="true" />
                        <span>Replay Live Run</span>
                      </button>
                    )}
                  </>
                )}
                <span
                  className="font-mono text-xs tabular-nums text-slate-500"
                  title={`Compute time across all stages: ${computeMs}ms · Elapsed wall time: ${wallMs}ms`}
                >
                  {computeMs}ms compute
                </span>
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
                  {run.extracted?.vendorId ?? (run.status === 'running' ? 'Awaiting Stage 03–05' : 'Unmatched supplier ID')}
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
                <div className="text-xs font-medium text-slate-500">Invoice Total ({run.extracted?.currency ?? 'USD'})</div>
                <div className="mt-0.5 font-mono text-base sm:text-lg font-semibold tabular-nums text-slate-900">
                  {run.extracted?.total.value != null
                    ? fmtMoney(run.extracted.total.value, run.extracted.currency)
                    : run.status === 'running'
                      ? 'Calculating…'
                      : '—'}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {run.extracted?.taxInclusive
                    ? 'Tax inclusive'
                    : run.extracted?.tax.value != null
                      ? `Includes ${fmtMoney(run.extracted.tax.value, run.extracted.currency)} tax`
                      : run.status === 'running'
                        ? 'Reconciling line items & tax'
                        : 'No separate tax line'}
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
                      ? 'Inferred from open supplier POs'
                      : run.status === 'running'
                        ? 'Awaiting Stage 07 PO Match'
                        : 'No valid PO match'}
                </div>
              </div>
            </div>

            {/* Always-Visible 9-Stage Progress Strip */}
            <StageProgressStrip run={run} onSelectStage={handleStageClick} />
          </Card>

          {/* ── ABOVE-THE-FOLD LIVE EXECUTION THEATER WHEN RUNNING ── */}
          {run.status === 'running' ? (
            <Card className="border-blue-200 p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
                <div>
                  <SectionLabel>Live Verification Stream</SectionLabel>
                  <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                    Real-Time Stage Execution &amp; Source Invoice Inspection
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-xs font-medium text-blue-800">
                  <span className="h-2 w-2 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
                  <span>
                    Executing Stage {Math.min(doneCount + 1, run.stages.length)} of {run.stages.length} (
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
              {run.output && <DecisionCard run={run} />}

              {/* 3. Side-by-Side Source Document & Extracted / Reconciliation Evidence */}
              <Card className="p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
                  <div>
                    <SectionLabel>Verification Evidence</SectionLabel>
                    <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                      Source Invoice PDF &amp; Extracted Reconciliation Data
                    </h2>
                  </div>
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
                </div>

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
                            Stage 02 (Read Document) detected 0 machine-readable text characters in this PDF. To prevent fabricated financial figures, automated field extraction halted before Stage 03.
                          </p>
                          <div className="rounded-xs border border-slate-200 bg-white p-3 space-y-1.5">
                            <div className="font-semibold text-slate-800">Operator resolution workflow:</div>
                            <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                              <li>Inspect the rendered invoice image in the Source PDF preview.</li>
                              <li>
                                Enter the supplier, invoice number, date, PO reference, and amounts in the{' '}
                                <strong>Manual Data Keying</strong> form above.
                              </li>
                              <li>
                                Click <strong>Apply &amp; Revalidate Controls</strong> to execute Stages 04–09 deterministically.
                              </li>
                            </ol>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </Card>

              {/* 4. Stage-by-Stage Processing Details */}
              <Card className="p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <SectionLabel>Processing Details</SectionLabel>
                    <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                      Stage-by-Stage Verification Log
                    </h2>
                  </div>
                  <div className="flex items-center gap-3">
                    {baseRun && (
                      <button
                        type="button"
                        onClick={replayCurrentRun}
                        disabled={busy}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Replay stage-by-stage</span>
                      </button>
                    )}
                    <span className="font-mono text-xs text-slate-500">
                      {doneCount}/{run.stages.length} stages completed · {computeMs}ms total compute
                    </span>
                  </div>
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
