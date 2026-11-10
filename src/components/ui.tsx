import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  PauseCircle,
  XCircle,
  Clock,
  Loader2,
  MinusCircle,
} from 'lucide-react';
import type { Decision, StageStatus } from '../lib/types';
import { cn } from '../utils/cn';

export { cn };

export function DecisionBadge({
  decision,
  size = 'md',
  prefix,
  variant = 'solid',
}: {
  decision: Decision;
  size?: 'sm' | 'md' | 'lg';
  prefix?: string;
  variant?: 'solid' | 'expected';
}) {
  const map: Record<
    Decision,
    { label: string; style: string; expectedStyle: string; Icon: React.ComponentType<{ className?: string }> }
  > = {
    APPROVED: {
      label: 'Approved',
      style: 'bg-[#EDF5F0] text-[#1B5E3A] border-[#B8D8C5]',
      expectedStyle: 'bg-[#F9F9F6] text-[#1B5E3A] border-[#B8D8C5] border-dashed',
      Icon: CheckCircle2,
    },
    REVIEW: {
      label: 'Needs Review',
      style: 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A]',
      expectedStyle: 'bg-[#F9F9F6] text-[#8A5300] border-[#E6C88A] border-dashed',
      Icon: AlertTriangle,
    },
    HOLD: {
      label: 'On Hold',
      style: 'bg-[#FBF1EC] text-[#8C3D19] border-[#E4BBA8]',
      expectedStyle: 'bg-[#F9F9F6] text-[#8C3D19] border-[#E4BBA8] border-dashed',
      Icon: PauseCircle,
    },
    REJECTED: {
      label: 'Rejected',
      style: 'bg-[#FDF0F0] text-[#992626] border-[#E8B8B8]',
      expectedStyle: 'bg-[#F9F9F6] text-[#992626] border-[#E8B8B8] border-dashed',
      Icon: XCircle,
    },
  };
  const cfg = map[decision];
  const Icon = cfg.Icon;
  const sz =
    size === 'lg'
      ? 'text-[14px] leading-5 px-3 py-1 gap-1.5 font-semibold'
      : size === 'sm'
        ? 'text-[12.5px] leading-[18px] px-2 py-0.5 gap-1 font-medium'
        : 'text-[13px] leading-[18px] px-2.5 py-1 gap-1.5 font-medium';
  const iconSz = size === 'lg' ? 'w-4 h-4' : 'w-3.5 h-3.5';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-[5px] border whitespace-nowrap shrink-0',
        variant === 'expected' ? cfg.expectedStyle : cfg.style,
        sz,
      )}
    >
      <Icon className={cn(iconSz, 'shrink-0')} aria-hidden="true" />
      <span>{prefix ? `${prefix}: ${cfg.label}` : cfg.label}</span>
    </span>
  );
}

export function StageIcon({ status, className }: { status: StageStatus; className?: string }) {
  const base = cn('w-4 h-4 shrink-0', className);
  switch (status) {
    case 'pass':
      return <CheckCircle2 className={cn(base, 'text-[#1B5E3A]')} aria-label="Passed" />;
    case 'warn':
      return <AlertTriangle className={cn(base, 'text-[#8A5300]')} aria-label="Needs review" />;
    case 'fail':
      return <XCircle className={cn(base, 'text-[#992626]')} aria-label="Failed" />;
    case 'running':
      return <Loader2 className={cn(base, 'text-[#214E50] animate-spin')} aria-label="Running" />;
    case 'skipped':
      return <MinusCircle className={cn(base, 'text-[#6E7772]')} aria-label="Skipped" />;
    default:
      return <Clock className={cn(base, 'text-[#6E7772]')} aria-label="Pending" />;
  }
}

export function Card({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={cn(
        'bg-[#FFFFFF] border border-[#DDE1DB] rounded-[6px]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Eyebrow label reserved for top-of-page document context or genuine group headers.
 * Ordinary section titles should use sentence-case headings (.type-section-title) instead.
 */
export function SectionLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'type-eyebrow',
        className,
      )}
    >
      {children}
    </div>
  );
}
