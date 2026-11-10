import { StageIcon, cn } from './ui';
import type { Run, StageResult } from '../lib/types';

export function RunTimeline({
  run,
  live = false,
  focusedStageId = null,
  onSelectStage,
}: {
  run: Run;
  live?: boolean;
  focusedStageId?: string | null;
  onSelectStage?: (stageId: string) => void;
}) {
  return (
    <div className="divide-y divide-[#DDE1DB] border border-[#DDE1DB] rounded-[6px] bg-[#FFFFFF]">
      {run.stages.map((s, idx) => (
        <StageRow
          key={s.id}
          stage={s}
          index={idx + 1}
          live={live}
          focused={focusedStageId === s.id}
          onSelect={onSelectStage ? () => onSelectStage(s.id) : undefined}
        />
      ))}
    </div>
  );
}

function StageRow({
  stage,
  index,
  live,
  focused,
  onSelect,
}: {
  stage: StageResult;
  index: number;
  live: boolean;
  focused: boolean;
  onSelect?: () => void;
}) {
  const isRunning = stage.status === 'running';
  const isPending = stage.status === 'pending';
  const isSkipped = stage.status === 'skipped';
  const isPass = stage.status === 'pass';

  const statusTone =
    stage.status === 'fail'
      ? 'bg-[#FDF0F0]/60'
      : stage.status === 'warn'
        ? 'bg-[#FBF5E9]/60'
        : isRunning
          ? 'bg-[#ECF2F2]/70'
          : focused
            ? 'bg-[#F9F9F6]'
            : 'bg-[#FFFFFF]';

  const statusPill =
    stage.status === 'pass'
      ? { label: 'Pass', cls: 'text-[#1B5E3A] bg-[#EDF5F0] border-[#B8D8C5]' }
      : stage.status === 'warn'
        ? { label: 'Review', cls: 'text-[#8A5300] bg-[#FBF5E9] border-[#E6C88A]' }
        : stage.status === 'fail'
          ? { label: 'Fail', cls: 'text-[#992626] bg-[#FDF0F0] border-[#E8B8B8]' }
          : stage.status === 'running'
            ? { label: 'Running', cls: 'text-[#214E50] bg-[#ECF2F2] border-[#B5CCCC]' }
            : stage.status === 'skipped'
              ? { label: 'Skipped', cls: 'text-[#59625D] bg-[#F5F5F1] border-[#DDE1DB]' }
              : { label: 'Queued', cls: 'text-[#5F6863] bg-[#F9F9F6] border-[#DDE1DB]' };

  return (
    <div
      id={`timeline-stage-${stage.id}`}
      onClick={onSelect}
      className={cn(
        'px-3.5 py-2.5 transition-colors',
        statusTone,
        isPending && 'opacity-65',
        onSelect && 'cursor-pointer hover:bg-[#F9F9F6]',
        focused && 'ring-1 ring-inset ring-[#214E50]',
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5">
          <StageIcon status={stage.status} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-xs font-medium text-[#5F6863]">
                {String(index).padStart(2, '0')}
              </span>
              <span
                className={cn(
                  'text-sm font-semibold text-[#202725]',
                  isSkipped && 'text-[#59625D] font-normal',
                )}
              >
                {stage.name}
              </span>
              <span
                className={cn(
                  'text-xs font-medium px-1.5 py-0.5 rounded-[4px] border',
                  statusPill.cls,
                )}
              >
                {statusPill.label}
              </span>
            </div>
            {stage.summary && (
              <span
                className={cn(
                  'text-xs font-mono truncate max-w-full sm:max-w-[62%]',
                  stage.status === 'fail'
                    ? 'text-[#992626] font-semibold'
                    : stage.status === 'warn'
                      ? 'text-[#8A5300] font-semibold'
                      : isSkipped
                        ? 'text-[#5F6863] italic'
                        : 'text-[#59625D]',
                )}
              >
                {stage.summary}
              </span>
            )}
          </div>

          {stage.logs.length > 0 && (!isPass || focused || live || stage.status !== 'pass') && (
            <ul className="mt-1.5 space-y-1 text-xs text-[#59625D] font-mono">
              {stage.logs.map((logItem, i) => (
                <li
                  key={i}
                  className={cn(
                    'leading-relaxed flex gap-2 break-words',
                    logItem.level === 'error'
                      ? 'text-[#992626] font-medium'
                      : logItem.level === 'warn'
                        ? 'text-[#8A5300]'
                        : logItem.level === 'ok'
                          ? 'text-[#1B5E3A]'
                          : 'text-[#59625D]',
                  )}
                >
                  <span className="text-[#5F6863] select-none shrink-0">·</span>
                  <span className="min-w-0 break-words">{logItem.text}</span>
                </li>
              ))}
            </ul>
          )}

          {isRunning && live && (
            <div className="mt-2 h-1 w-full bg-[#DDE1DB] rounded-full overflow-hidden">
              <div className="h-full bg-[#214E50] rounded-full w-2/5 animate-progress" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
