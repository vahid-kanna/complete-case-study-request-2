import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Circle,
  CircleDashed,
  Loader2,
  PauseCircle,
  SkipForward,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Decision, StageStatus } from '../lib/types';
import { cn } from '../utils/cn';

export { cn };

export const DECISION_META: Record<
  Decision,
  {
    label: string;
    shortDesc: string;
    textCls: string;
    bannerCls: string;
    headerBgCls: string;
    barCls: string;
    icon: typeof CheckCircle2;
  }
> = {
  APPROVED: {
    label: 'Approved',
    shortDesc: 'Verified against PO and recorded in ledger',
    textCls: 'text-emerald-800',
    bannerCls: 'border-emerald-300/90 bg-white',
    headerBgCls: 'bg-emerald-50/70 border-b border-emerald-200/80',
    barCls: 'bg-emerald-600',
    icon: CheckCircle2,
  },
  REVIEW: {
    label: 'Needs Review',
    shortDesc: 'Awaiting operator confirmation or field keying',
    textCls: 'text-amber-800',
    bannerCls: 'border-amber-300/90 bg-white',
    headerBgCls: 'bg-amber-50/70 border-b border-amber-200/80',
    barCls: 'bg-amber-500',
    icon: UserCheck,
  },
  HOLD: {
    label: 'On Hold',
    shortDesc: 'Blocked by procurement or tolerance control',
    textCls: 'text-orange-800',
    bannerCls: 'border-orange-300/90 bg-white',
    headerBgCls: 'bg-orange-50/70 border-b border-orange-200/80',
    barCls: 'bg-orange-500',
    icon: PauseCircle,
  },
  REJECTED: {
    label: 'Rejected',
    shortDesc: 'Do not pay — duplicate, blocked vendor, or invalid',
    textCls: 'text-rose-800',
    bannerCls: 'border-rose-300/90 bg-white',
    headerBgCls: 'bg-rose-50/70 border-b border-rose-200/80',
    barCls: 'bg-rose-600',
    icon: Ban,
  },
};

export function DecisionBadge({ d, size = 'sm' }: { d: Decision; size?: 'sm' | 'lg' }) {
  const m = DECISION_META[d];
  const Icon = m.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-semibold whitespace-nowrap shrink-0',
        m.textCls,
        size === 'lg' ? 'text-sm' : 'text-xs',
      )}
    >
      <Icon className={cn('shrink-0', size === 'lg' ? 'h-4 w-4' : 'h-3.5 w-3.5')} aria-hidden="true" />
      <span>{m.label}</span>
    </span>
  );
}

export function StageIcon({ s, className = 'h-4 w-4' }: { s: StageStatus; className?: string }) {
  switch (s) {
    case 'running':
      return <Loader2 className={cn(className, 'animate-spin text-blue-700')} aria-hidden="true" />;
    case 'pass':
      return <CheckCircle2 className={cn(className, 'text-emerald-600')} aria-hidden="true" />;
    case 'warn':
      return <AlertTriangle className={cn(className, 'text-amber-600')} aria-hidden="true" />;
    case 'fail':
      return <XCircle className={cn(className, 'text-rose-600')} aria-hidden="true" />;
    case 'skipped':
      return <SkipForward className={cn(className, 'text-slate-400')} aria-hidden="true" />;
    case 'pending':
      return <CircleDashed className={cn(className, 'text-slate-300')} aria-hidden="true" />;
    default:
      return <Circle className={className} aria-hidden="true" />;
  }
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-md border border-slate-200/90 bg-white shadow-2xs', className)}>{children}</div>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-xs font-medium text-slate-500">{children}</div>;
}

export function ConfidenceBar({ v }: { v: number }) {
  const pct = Math.round(v * 100);
  const col = v >= 0.85 ? 'bg-emerald-600' : v >= 0.6 ? 'bg-amber-500' : 'bg-rose-600';
  return (
    <div
      className="inline-flex items-center gap-2"
      role="meter"
      aria-label="Rule match score"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="h-1.5 w-14 overflow-hidden rounded-xs bg-slate-100">
        <div className={cn('h-full transition-opacity duration-150', col)} style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-xs tabular-nums text-slate-700">{pct}%</span>
    </div>
  );
}
