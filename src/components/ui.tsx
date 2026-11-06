import { AlertTriangle, Ban, CheckCircle2, Circle, CircleDashed, Loader2, PauseCircle, SkipForward, UserCheck, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Decision, StageStatus } from '../lib/types';

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export const DECISION_META: Record<Decision, { label: string; cls: string; dot: string; icon: typeof CheckCircle2; soft: string }> = {
  APPROVED: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500', icon: CheckCircle2, soft: 'from-emerald-50 to-white border-emerald-200' },
  REVIEW: { label: 'Needs review', cls: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500', icon: UserCheck, soft: 'from-amber-50 to-white border-amber-200' },
  HOLD: { label: 'On hold', cls: 'bg-orange-50 text-orange-700 ring-orange-200', dot: 'bg-orange-500', icon: PauseCircle, soft: 'from-orange-50 to-white border-orange-200' },
  REJECTED: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500', icon: Ban, soft: 'from-rose-50 to-white border-rose-200' },
};

export function DecisionBadge({ d, size = 'sm' }: { d: Decision; size?: 'sm' | 'lg' }) {
  const m = DECISION_META[d];
  const Icon = m.icon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 ring-inset', m.cls, size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs')}>
      <Icon className={size === 'lg' ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
      {m.label}
    </span>
  );
}

export function StageIcon({ s, className = 'h-5 w-5' }: { s: StageStatus; className?: string }) {
  switch (s) {
    case 'running':
      return <Loader2 className={cn(className, 'animate-spin text-blue-600')} />;
    case 'pass':
      return <CheckCircle2 className={cn(className, 'text-emerald-600')} />;
    case 'warn':
      return <AlertTriangle className={cn(className, 'text-amber-500')} />;
    case 'fail':
      return <XCircle className={cn(className, 'text-rose-600')} />;
    case 'skipped':
      return <SkipForward className={cn(className, 'text-slate-300')} />;
    case 'pending':
      return <CircleDashed className={cn(className, 'text-slate-300')} />;
    default:
      return <Circle className={className} />;
  }
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]', className)}>{children}</div>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-blue-600">{children}</div>;
}

export function ConfidenceBar({ v }: { v: number }) {
  const pct = Math.round(v * 100);
  const col = v >= 0.85 ? 'bg-emerald-500' : v >= 0.6 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
        <div className={cn('h-full rounded-full', col)} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs tabular-nums text-slate-500">{pct}%</span>
    </div>
  );
}
