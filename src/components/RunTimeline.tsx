import { ChevronDown, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Run } from '../lib/types';
import { StageIcon, cn } from './ui';

const LOG_CLS = {
  info: 'text-slate-600',
  ok: 'text-emerald-700',
  warn: 'text-amber-700',
  error: 'text-rose-700',
};
const LOG_MARK = { info: '·', ok: '✓', warn: '!', error: '✕' };

export const STAGE_STATUS_META = {
  pass: { label: 'Passed', cls: 'text-emerald-700', chipCls: 'border-emerald-200 bg-emerald-50/60 text-emerald-900' },
  warn: { label: 'Review Flag', cls: 'text-amber-700', chipCls: 'border-amber-200 bg-amber-50/70 text-amber-900' },
  fail: { label: 'Failed', cls: 'text-rose-700', chipCls: 'border-rose-200 bg-rose-50/70 text-rose-900' },
  skipped: { label: 'Skipped', cls: 'text-slate-500', chipCls: 'border-slate-200/70 bg-slate-50 text-slate-500' },
  running: {
    label: 'Running',
    cls: 'text-blue-700',
    chipCls: 'border-blue-600 bg-blue-50 text-blue-950 font-semibold ring-2 ring-blue-500/25 shadow-2xs',
  },
  pending: { label: 'Pending', cls: 'text-slate-400', chipCls: 'border-slate-200/70 bg-white text-slate-400' },
} as const;

export function StageProgressStrip({
  run,
  selectedStageId,
  onSelectStage,
  isReplay = false,
}: {
  run: Run;
  selectedStageId?: string | null;
  onSelectStage?: (stageId: string | null) => void;
  isReplay?: boolean;
}) {
  const ranCount = run.stages.filter((s) => ['pass', 'warn', 'fail'].includes(s.status)).length;
  const skippedCount = run.stages.filter((s) => s.status === 'skipped').length;
  const doneCount = ranCount + skippedCount;
  const runningIdx = run.stages.findIndex((s) => s.status === 'running');
  const effectiveDone = runningIdx >= 0 ? Math.max(doneCount, runningIdx + 0.5) : doneCount;
  const pct = Math.min(100, Math.round((effectiveDone / run.stages.length) * 100));
  const runningStage = runningIdx >= 0 ? run.stages[runningIdx] : undefined;

  const inspectedStageIdx = selectedStageId ? run.stages.findIndex((s) => s.id === selectedStageId) : -1;
  const inspectedStage = inspectedStageIdx >= 0 ? run.stages[inspectedStageIdx] : undefined;

  return (
    <div className="border-t border-slate-200/80 bg-slate-50/60 px-4 sm:px-5 py-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">
            {skippedCount > 0
              ? `Verification stages (${ranCount} check stage${ranCount === 1 ? '' : 's'} ran · ${skippedCount} skipped)`
              : `Verification stages (${ranCount} of ${run.stages.length} check stages ran)`}
          </span>
          <span className="hidden sm:inline text-slate-500">· Click any stage to inspect its check log</span>
          {isReplay && (
            <span className="inline-flex items-center gap-1.5 rounded-xs border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold text-amber-900">
              Visual Replay Only (does not re-run checks or change state)
            </span>
          )}
          {runningStage && !isReplay && (
            <span className="inline-flex items-center gap-1.5 rounded-xs border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-blue-800">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
              Active: {runningIdx + 1}. {runningStage.name} — {runningStage.description}
            </span>
          )}
        </div>
        <div
          role="progressbar"
          aria-label="Invoice processing stage completion"
          aria-valuemin={0}
          aria-valuemax={run.stages.length}
          aria-valuenow={doneCount}
          className="flex items-center gap-2"
        >
          <div className="h-1.5 w-24 overflow-hidden rounded-xs bg-slate-200/80">
            <div
              className="h-full bg-blue-700 transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-600">
            {skippedCount > 0 ? `${ranCount} ran / ${skippedCount} skipped` : `${ranCount}/${run.stages.length}`}
          </span>
        </div>
      </div>

      <ol
        aria-label="9-stage pipeline status strip"
        className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5"
      >
        {run.stages.map((s, idx) => {
          const meta = STAGE_STATUS_META[s.status];
          const isSelected = selectedStageId === s.id;
          return (
            <li key={s.id} className="min-w-0">
              <button
                type="button"
                aria-expanded={isSelected}
                onClick={() => onSelectStage?.(isSelected ? null : s.id)}
                title={`${String(idx + 1).padStart(2, '0')}. ${s.name}: ${meta.label}${s.summary ? ` (${s.summary})` : ''}`}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-xs border px-2 py-1.5 text-left text-xs transition-all hover:border-slate-300',
                  meta.chipCls,
                  isSelected && 'ring-2 ring-blue-600 border-blue-600',
                )}
              >
                <StageIcon s={s.status} className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-medium">
                  <span className="font-mono text-xs opacity-75 mr-1">{idx + 1}.</span>
                  {s.name}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Inline Stage Log Inspector */}
      {inspectedStage && (
        <div className="mt-2.5 rounded-md border border-slate-200 bg-white p-3 text-xs shadow-2xs">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <StageIcon s={inspectedStage.status} className="h-4 w-4 shrink-0" />
              <span className="font-mono font-semibold text-slate-500">
                Stage {String(inspectedStageIdx + 1).padStart(2, '0')}
              </span>
              <span className="font-semibold text-slate-900">{inspectedStage.name}</span>
              <span className="text-slate-500">— {inspectedStage.description}</span>
              {inspectedStage.summary && (
                <span className="font-mono text-slate-700">· {inspectedStage.summary}</span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onSelectStage?.(null)}
                aria-label="Close stage log preview"
                className="rounded-xs p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="mt-2 space-y-1 font-mono text-xs">
            {inspectedStage.logs.length > 0 ? (
              inspectedStage.logs.map((l, j) => (
                <div key={j} className={cn('flex items-start gap-2', LOG_CLS[l.level])}>
                  <span className="w-3 shrink-0 select-none font-semibold" aria-hidden="true">
                    {LOG_MARK[l.level]}
                  </span>
                  <span className="break-words">{l.text}</span>
                </div>
              ))
            ) : (
              <div className="text-slate-500">
                {inspectedStage.status === 'skipped'
                  ? `Stage skipped (did not run): ${inspectedStage.summary || 'halted by upstream control failure'}`
                  : 'No log entries recorded for this stage.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function RunTimeline({
  run,
  live = false,
  focusedStageId,
}: {
  run: Run;
  live?: boolean;
  focusedStageId?: string | null;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const runningId = run.stages.find((s) => s.status === 'running')?.id;

  useEffect(() => {
    if (live && runningId && typeof document !== 'undefined') {
      const el = document.getElementById(`stage-row-${runningId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [live, runningId]);

  useEffect(() => {
    if (focusedStageId) {
      setOpen((o) => ({ ...o, [focusedStageId]: true }));
    }
  }, [focusedStageId]);

  const anyWithLogs = run.stages.some((s) => s.logs.length > 0);
  const allExpanded = run.stages
    .filter((s) => s.logs.length > 0)
    .every((s) => open[s.id] ?? (s.status === 'fail' || s.status === 'warn'));

  const toggleAll = () => {
    const nextState: Record<string, boolean> = {};
    run.stages.forEach((s) => {
      if (s.logs.length > 0) nextState[s.id] = !allExpanded;
    });
    setOpen(nextState);
  };

  return (
    <div>
      {anyWithLogs && (
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs font-medium text-blue-700 hover:text-blue-900 transition-colors"
          >
            {allExpanded ? 'Collapse stage logs' : 'Expand all stage logs'}
          </button>
        </div>
      )}
      <ol className="divide-y divide-slate-100 border-t border-slate-100">
        {run.stages.map((s, i) => {
          const isRunning = s.status === 'running';
          const isOpen = isRunning || (open[s.id] ?? (s.status === 'fail' || s.status === 'warn'));
          const expandable = isRunning || s.logs.length > 0 || s.status === 'skipped';
          const statusMeta = STAGE_STATUS_META[s.status];
          return (
            <li key={s.id} id={`stage-row-${s.id}`} className={live ? 'py-0.5' : 'py-1'}>
              <button
                type="button"
                onClick={() => expandable && setOpen((o) => ({ ...o, [s.id]: !isOpen }))}
                disabled={!expandable}
                aria-expanded={expandable ? isOpen : undefined}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-2 text-left transition-colors',
                  live ? 'py-1.5' : 'py-2',
                  isRunning && 'bg-blue-50/80 ring-1 ring-blue-300',
                  expandable ? 'hover:bg-slate-50 cursor-pointer' : 'cursor-default',
                )}
              >
                <span className="font-mono text-xs font-medium tabular-nums text-slate-400 w-5 shrink-0">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <StageIcon s={s.status} className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={cn(
                        'text-sm font-medium whitespace-nowrap',
                        s.status === 'pending' || s.status === 'skipped'
                          ? 'text-slate-500'
                          : isRunning
                            ? 'text-blue-950 font-semibold'
                            : 'text-slate-900',
                      )}
                    >
                      {s.name}
                    </span>
                    {s.summary && (
                      <span className="truncate text-xs text-slate-600">
                        · {s.summary}
                      </span>
                    )}
                    {live && s.status === 'pending' && (
                      <span className="hidden xl:inline truncate text-xs text-slate-400">
                        — {s.description}
                      </span>
                    )}
                  </div>
                  {(isRunning || (!live && s.status === 'pending')) && (
                    <div className={cn('text-xs', isRunning ? 'text-blue-800 font-medium' : 'text-slate-500')}>
                      {s.description}
                    </div>
                  )}
                </div>
                <span className={cn('hidden sm:inline font-mono text-xs font-medium shrink-0', statusMeta.cls)}>
                  {statusMeta.label}
                </span>
                {(s.logs.length > 0 || isRunning) && (
                  <ChevronDown
                    className={cn('h-4 w-4 text-slate-400 transition-transform duration-150 shrink-0', isOpen && 'rotate-180')}
                    aria-hidden="true"
                  />
                )}
              </button>
              {isOpen && (s.logs.length > 0 || isRunning || s.status === 'skipped') && (
                <div
                  className={cn(
                    'mb-2 ml-4 sm:ml-8 mr-2 mt-1 space-y-1 rounded-md border px-3 py-2.5 font-mono text-xs leading-relaxed',
                    isRunning ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200/80 bg-slate-50/90',
                  )}
                >
                  {s.logs.length > 0 ? (
                    s.logs.map((l, j) => (
                      <div key={j} className={cn('flex items-start gap-2', LOG_CLS[l.level])}>
                        <span className="w-3 shrink-0 select-none font-semibold" aria-hidden="true">{LOG_MARK[l.level]}</span>
                        <span className="break-words">{l.text}</span>
                      </div>
                    ))
                  ) : s.status === 'skipped' ? (
                    <div className="text-slate-500">
                      Stage skipped (did not run): {s.summary || 'halted by upstream control failure'}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-blue-700">
                      <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse shrink-0" aria-hidden="true" />
                      <span>Executing verification checks for {s.name.toLowerCase()}…</span>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
