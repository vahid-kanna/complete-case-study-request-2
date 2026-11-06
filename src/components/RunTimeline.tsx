import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Run } from '../lib/types';
import { StageIcon, cn } from './ui';

const LOG_CLS = {
  info: 'text-slate-500',
  ok: 'text-emerald-700',
  warn: 'text-amber-700',
  error: 'text-rose-700',
};
const LOG_MARK = { info: '·', ok: '✓', warn: '!', error: '✕' };

export function RunTimeline({ run, live = false }: { run: Run; live?: boolean }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const runningId = run.stages.find((s) => s.status === 'running')?.id;

  // In live mode, keep the running stage expanded automatically
  useEffect(() => {
    if (live && runningId) setOpen((o) => ({ ...o, [runningId]: true }));
  }, [live, runningId]);

  return (
    <ol className="relative">
      {run.stages.map((s, i) => {
        const isOpen = open[s.id] ?? (!live && (s.status === 'fail' || s.status === 'warn'));
        const last = i === run.stages.length - 1;
        return (
          <li key={s.id} className="relative pl-10">
            {!last && (
              <span
                className={cn(
                  'absolute left-[13px] top-8 bottom-0 w-px',
                  s.status === 'pending' || s.status === 'skipped' ? 'bg-slate-200' : 'bg-slate-300',
                )}
              />
            )}
            <span className="absolute left-1 top-2.5 rounded-full bg-white">
              <StageIcon s={s.status} />
            </span>
            <button
              onClick={() => setOpen((o) => ({ ...o, [s.id]: !isOpen }))}
              disabled={!s.logs.length && s.status !== 'skipped'}
              className={cn(
                'group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition',
                s.status === 'running' && 'bg-blue-50/70',
                s.logs.length ? 'hover:bg-slate-50' : '',
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-slate-400">{String(i + 1).padStart(2, '0')}</span>
                  <span className={cn('text-sm font-semibold', s.status === 'pending' || s.status === 'skipped' ? 'text-slate-400' : 'text-slate-900')}>{s.name}</span>
                  {s.summary && <span className="truncate text-xs text-slate-500">· {s.summary}</span>}
                </div>
                {(s.status === 'pending' || s.status === 'running') && <div className="text-xs text-slate-400">{s.description}</div>}
              </div>
              {s.durationMs != null && <span className="text-[11px] tabular-nums text-slate-400">{s.durationMs} ms</span>}
              {s.logs.length > 0 && <ChevronDown className={cn('h-4 w-4 text-slate-400 transition', isOpen && 'rotate-180')} />}
            </button>
            {isOpen && s.logs.length > 0 && (
              <div className="mb-2 ml-2 mt-0.5 space-y-0.5 rounded-lg border border-slate-100 bg-slate-50/80 px-3 py-2 font-mono text-[11.5px] leading-relaxed">
                {s.logs.map((l, j) => (
                  <div key={j} className={cn('flex gap-2', LOG_CLS[l.level])}>
                    <span className="w-2 shrink-0">{LOG_MARK[l.level]}</span>
                    <span className="break-words">{l.text}</span>
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
