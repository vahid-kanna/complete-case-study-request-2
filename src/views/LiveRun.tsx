import { Download, FileText, FlaskConical, Gauge, Play, PlayCircle, Sparkles, UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { DecisionCard } from '../components/DecisionCard';
import { ExtractedPanel } from '../components/ExtractedPanel';
import { RunTimeline } from '../components/RunTimeline';
import { Card, DecisionBadge, SectionLabel, cn } from '../components/ui';
import { runPipeline } from '../lib/engine';
import { SAMPLES, type Sample } from '../lib/samples';
import type { Run } from '../lib/types';

export function LiveRun() {
  const [run, setRun] = useState<Run | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [speed, setSpeed] = useState<'demo' | 'fast'>('demo');
  const [rightTab, setRightTab] = useState<'data' | 'pdf'>('data');
  const [suite, setSuite] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function process(file: File, source: 'upload' | 'sample', sampleId?: string) {
    if (busy && !suite) return;
    setBusy(true);
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    setPdfUrl(URL.createObjectURL(file));
    setRightTab('data');
    try {
      await runPipeline(file, { source, sampleId, stepDelayMs: speed === 'demo' ? 520 : 60, onUpdate: setRun });
    } finally {
      setBusy(false);
    }
  }

  const runSample = (s: Sample) => process(new File([s.build()], s.fileName, { type: 'application/pdf' }), 'sample', s.id);

  const download = (s: Sample) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(s.build());
    a.download = s.fileName;
    a.click();
  };

  async function runSuite() {
    setBusy(true);
    for (const s of SAMPLES) {
      setSuite(s.title);
      await runPipeline(new File([s.build()], s.fileName, { type: 'application/pdf' }), {
        source: 'sample',
        sampleId: s.id,
        stepDelayMs: 60,
        onUpdate: setRun,
      });
    }
    setSuite(null);
    setBusy(false);
  }

  const elapsed = run ? ((run.finishedAt ?? Date.now()) - run.startedAt) / 1000 : 0;
  const done = run?.stages.filter((s) => !['pending', 'running'].includes(s.status)).length ?? 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
      {/* ── LEFT: inputs ───────────────────────────── */}
      <div className="space-y-5">
        <Card className="p-5">
          <SectionLabel>Input</SectionLabel>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Drop a vendor invoice</h2>
          <p className="mt-1 text-sm text-slate-500">Any PDF works. Text is extracted from the actual file, so you can also download a sample below, edit it, and upload it.</p>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) process(f, 'upload');
            }}
            onClick={() => fileRef.current?.click()}
            className={cn(
              'mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition',
              drag ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50',
              busy && 'pointer-events-none opacity-60',
            )}
          >
            <UploadCloud className="h-8 w-8 text-blue-600" />
            <div className="mt-2 text-sm font-medium text-slate-800">Drag & drop a PDF, or click to browse</div>
            <div className="text-xs text-slate-400">Processed entirely in your browser</div>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) process(f, 'upload');
                e.target.value = '';
              }}
            />
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5" /> Stage pacing
            </span>
            <div className="flex rounded-lg bg-slate-100 p-0.5 font-medium">
              {(['demo', 'fast'] as const).map((s) => (
                <button key={s} onClick={() => setSpeed(s)} className={cn('rounded-md px-2.5 py-0.5', speed === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}>
                  {s === 'demo' ? 'Demo (watchable)' : 'Real speed'}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <SectionLabel>Test scenarios</SectionLabel>
              <h2 className="mt-1 text-lg font-semibold tracking-tight">Prepared demo invoices</h2>
            </div>
            <button
              onClick={runSuite}
              disabled={busy}
              title="Run every scenario back to back"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
            >
              <PlayCircle className="h-3.5 w-3.5" /> Run all
            </button>
          </div>
          <div className="mt-4 space-y-2.5">
            {SAMPLES.map((s) => (
              <div key={s.id} className={cn('group rounded-xl border p-3 transition', run?.sampleId === s.id ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                          s.kind === 'happy' ? 'bg-emerald-100 text-emerald-700' : s.kind === 'edge' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600',
                        )}
                      >
                        {s.tag}
                      </span>
                      <span className="text-[11px] text-slate-400">{s.vendor}</span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{s.title}</div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button onClick={() => download(s)} title="Download the PDF" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                      <Download className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => runSample(s)}
                      disabled={busy}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                    >
                      <Play className="h-3 w-3 fill-current" /> Run
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{s.description}</p>
                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                  Expected: <DecisionBadge d={s.expected} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* ── RIGHT: live run ────────────────────────── */}
      <div className="space-y-5">
        {!run ? (
          <Card className="flex min-h-[520px] flex-col items-center justify-center p-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50">
              <Sparkles className="h-7 w-7 text-blue-600" />
            </div>
            <h3 className="mt-4 text-xl font-semibold tracking-tight">Ready to process</h3>
            <p className="mt-2 max-w-md text-sm text-slate-500">
              Upload an invoice or run a prepared scenario. Each of the 9 stages runs live: read, extract, validate, vendor check, duplicate check, PO match, tolerance, decision. The reasoning is logged at every step.
            </p>
            <button onClick={() => runSample(SAMPLES[0])} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">
              <Play className="h-4 w-4 fill-current" /> Run the happy path
            </button>
          </Card>
        ) : (
          <>
            <Card className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                    <FileText className="h-5 w-5 text-slate-600" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-900">{run.fileName}</div>
                    <div className="text-xs text-slate-500">
                      {run.id} · {run.source === 'sample' ? 'Prepared scenario' : 'Uploaded file'} · {(run.fileSize / 1024).toFixed(1)} KB
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {suite && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white">
                      <FlaskConical className="h-3 w-3" /> Suite: {suite}
                    </span>
                  )}
                  {run.status === 'running' ? (
                    <span className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-600" />
                      </span>
                      Running · {done}/{run.stages.length}
                    </span>
                  ) : (
                    run.output && <DecisionBadge d={run.output.decision} />
                  )}
                  <span className="text-xs tabular-nums text-slate-400">{elapsed.toFixed(1)}s</span>
                </div>
              </div>
              <div className="mt-4 h-1 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-blue-600 transition-all duration-300" style={{ width: `${(done / run.stages.length) * 100}%` }} />
              </div>
            </Card>

            <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
              <Card className="p-5">
                <SectionLabel>Live run</SectionLabel>
                <h3 className="mb-3 mt-1 font-semibold">Pipeline stages</h3>
                <RunTimeline run={run} live={run.status === 'running'} />
              </Card>

              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <SectionLabel>Inspect</SectionLabel>
                    <h3 className="mt-1 font-semibold">What the engine saw</h3>
                  </div>
                  <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                    {(['data', 'pdf'] as const).map((t) => (
                      <button key={t} onClick={() => setRightTab(t)} className={cn('rounded-md px-2.5 py-1', rightTab === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}>
                        {t === 'data' ? 'Data' : 'Original PDF'}
                      </button>
                    ))}
                  </div>
                </div>
                {rightTab === 'pdf' && pdfUrl ? (
                  <iframe src={pdfUrl} title="invoice" className="h-[560px] w-full rounded-lg border border-slate-200" />
                ) : run.extracted ? (
                  <ExtractedPanel x={run.extracted} />
                ) : (
                  <div className="flex h-48 items-center justify-center rounded-lg bg-slate-50 text-sm text-slate-400">
                    {run.status === 'running' ? 'Waiting for extraction…' : 'No fields extracted. See the pipeline log.'}
                  </div>
                )}
              </Card>
            </div>

            {run.output && <DecisionCard run={run} />}
          </>
        )}
      </div>
    </div>
  );
}
