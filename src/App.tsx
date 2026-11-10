import {
  FileText,
  History,
  Database,
  BookOpen,
  Layers,
  RotateCcw,
  Upload,
  FlaskConical,
  ShieldAlert,
  X,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { cn } from './components/ui';
import { store, useStore } from './lib/store';
import type { WorkspaceId } from './lib/types';
import { LiveRun } from './views/LiveRun';

const Dashboard = lazy(() => import('./views/Dashboard').then((m) => ({ default: m.Dashboard })));
const DataView = lazy(() => import('./views/DataView').then((m) => ({ default: m.DataView })));
const Approach = lazy(() => import('./views/Approach').then((m) => ({ default: m.Approach })));

export type NavDestination = 'run' | 'dashboard' | 'data' | 'scenarios' | 'approach';

export default function App() {
  const [nav, setNav] = useState<NavDestination>('run');
  const [focusedRunId, setFocusedRunId] = useState<string | null>(null);
  const [triggerUploadCounter, setTriggerUploadCounter] = useState(0);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [scopeModalOpen, setScopeModalOpen] = useState(false);
  const cancelResetBtnRef = useRef<HTMLButtonElement>(null);
  const closeScopeBtnRef = useRef<HTMLButtonElement>(null);

  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const primaryRuns = useStore((s) => s.workspaces.primary.runs);
  const suiteRuns = useStore((s) => s.workspaces.suite.runs);
  const runs = useStore((s) => s.runs);
  const isBusy = useStore((s) => s.activeRunIds.length > 0);
  const storageWarning = useStore((s) => s.storageWarning);

  const doneCount = runs.filter((r) => r.status === 'done').length;
  const exceptionCount = runs.filter(
    (r) => r.status === 'done' && r.output && (r.output.decision === 'REVIEW' || r.output.decision === 'HOLD'),
  ).length;

  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  useEffect(() => {
    if (!confirmResetOpen && !scopeModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setConfirmResetOpen(false);
        setScopeModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmResetOpen, scopeModalOpen]);

  const handleWorkspaceChange = (ws: WorkspaceId) => {
    setConfirmResetOpen(false);
    store.setActiveWorkspace(ws);
    const wsRuns = ws === 'primary' ? primaryRuns : suiteRuns;
    setFocusedRunId(wsRuns[0]?.id ?? null);
  };

  const handleRequestResetWorkspace = () => {
    if (isBusy) return;
    setConfirmResetOpen(true);
    setTimeout(() => cancelResetBtnRef.current?.focus(), 0);
  };

  const handleConfirmResetActiveWorkspace = () => {
    if (isBusy) return;
    const res = store.resetWorkspace(activeWorkspace);
    setConfirmResetOpen(false);
    if (res.ok) {
      setFocusedRunId(null);
    }
  };

  const handlePrimaryHeaderAction = () => {
    setNav('run');
    setFocusedRunId(null);
    setTriggerUploadCounter((c) => c + 1);
  };

  const handleOpenRunInWorkbench = (runId: string) => {
    setFocusedRunId(runId);
    setNav('run');
  };

  const workNavItems: {
    id: NavDestination;
    label: string;
    shortLabel: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: string;
    badgeTone?: 'neutral' | 'warn';
  }[] = [
    {
      id: 'run',
      label: 'Workbench',
      shortLabel: 'Workbench',
      Icon: FileText,
    },
    {
      id: 'dashboard',
      label: 'Invoice history',
      shortLabel: 'History',
      Icon: History,
      badge: exceptionCount > 0 ? `${exceptionCount} attn` : doneCount > 0 ? String(doneCount) : undefined,
      badgeTone: exceptionCount > 0 ? 'warn' : 'neutral',
    },
    {
      id: 'data',
      label: 'Reference data',
      shortLabel: 'Reference',
      Icon: Database,
    },
  ];

  const demoNavItems: {
    id: NavDestination;
    label: string;
    shortLabel: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }[] = [
    {
      id: 'scenarios',
      label: 'Scenario library',
      shortLabel: 'Scenarios',
      Icon: FlaskConical,
      badge: '7',
    },
    {
      id: 'approach',
      label: 'Case study',
      shortLabel: 'Case Study',
      Icon: BookOpen,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#F5F5F1] text-[#202725] antialiased">
      {/* Keyboard Skip Link */}
      <a
        href="#workbench"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[5px] focus:bg-[#214E50] focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* ── DESKTOP LEFT NAVIGATION RAIL (212px wide, #EEEFEA quiet surface) ── */}
      <aside
        aria-label="Application navigation rail"
        className="hidden md:flex md:w-[216px] md:shrink-0 md:flex-col md:justify-between border-r border-[#DDE1DB] bg-[#EEEFEA] select-none"
      >
        <div className="p-3.5 space-y-5">
          {/* Brand Wordmark */}
          <div className="px-1.5 pt-0.5 flex items-center justify-between">
            <a
              href="#workbench"
              onClick={(e) => {
                e.preventDefault();
                setNav('run');
              }}
              className="group block focus:outline-none"
            >
              <div className="font-display text-base font-bold tracking-tight text-[#202725] group-hover:text-[#214E50]">
                Zamp
              </div>
              <div className="text-xs font-medium text-[#59625D]">Accounts payable</div>
            </a>
          </div>

          {/* WORKSPACE SWITCHER & QUIET UTILITY */}
          <div className="rounded-[6px] border border-[#DDE1DB] bg-[#F9F9F6] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold uppercase tracking-[0.04em] text-[#59625D] flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#214E50]" aria-hidden="true" />
                <span>Workspace</span>
              </span>
            </div>

            <div
              role="group"
              aria-label="Active workspace selector"
              className="grid grid-cols-1 gap-1"
            >
              <button
                type="button"
                disabled={isBusy}
                aria-pressed={activeWorkspace === 'primary'}
                onClick={() => handleWorkspaceChange('primary')}
                className={cn(
                  'w-full flex items-center justify-between rounded-[4px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  activeWorkspace === 'primary'
                    ? 'bg-[#214E50] text-white font-semibold'
                    : 'bg-[#FFFFFF] text-[#202725] border border-[#DDE1DB] hover:bg-[#F5F5F1]',
                  isBusy && 'opacity-50',
                )}
              >
                <span>Primary Workbench</span>
                <span className="font-mono text-[11px] opacity-90">{primaryRuns.length}</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                aria-pressed={activeWorkspace === 'suite'}
                onClick={() => handleWorkspaceChange('suite')}
                className={cn(
                  'w-full flex items-center justify-between rounded-[4px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  activeWorkspace === 'suite'
                    ? 'bg-[#214E50] text-white font-semibold'
                    : 'bg-[#FFFFFF] text-[#202725] border border-[#DDE1DB] hover:bg-[#F5F5F1]',
                  isBusy && 'opacity-50',
                )}
              >
                <span>Suite Sandbox</span>
                <span className="font-mono text-[11px] opacity-90">{suiteRuns.length}</span>
              </button>
            </div>

            <div className="pt-1 border-t border-[#DDE1DB] flex items-center justify-between text-xs">
              <span className="text-[#5F6863] truncate">Isolated PO ledger</span>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRequestResetWorkspace}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#59625D] hover:text-[#992626] disabled:opacity-40 cursor-pointer"
                title={`Reset ${workspaceLabel} runs and PO balances to seed defaults`}
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset…</span>
              </button>
            </div>
          </div>

          {/* WORK SECTION */}
          <div className="space-y-1">
            <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#5F6863]">
              Work
            </div>
            <nav aria-label="Primary work navigation" className="space-y-0.5">
              {workNavItems.map((item) => {
                const active = nav === item.id;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setNav(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
                        : 'text-[#59625D] hover:bg-[#E4E6DF] hover:text-[#202725]',
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon
                        className={cn('w-4 h-4 shrink-0', active ? 'text-[#214E50]' : 'text-[#59625D]')}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={cn(
                          'font-mono text-[11px] px-1.5 py-0.2 rounded-[4px] border shrink-0',
                          item.badgeTone === 'warn'
                            ? 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A] font-semibold'
                            : 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* DEMONSTRATION SECTION */}
          <div className="space-y-1">
            <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#5F6863]">
              Demonstration
            </div>
            <nav aria-label="Demonstration navigation" className="space-y-0.5">
              {demoNavItems.map((item) => {
                const active = nav === item.id;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setNav(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
                        : 'text-[#59625D] hover:bg-[#E4E6DF] hover:text-[#202725]',
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon
                        className={cn('w-4 h-4 shrink-0', active ? 'text-[#214E50]' : 'text-[#59625D]')}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span className="font-mono text-[11px] px-1.5 py-0.2 rounded-[4px] border bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Bottom Prototype Disclosure & Scope Trigger */}
        <div className="p-3.5 border-t border-[#DDE1DB] space-y-2 text-xs">
          <div className="text-[#59625D] leading-snug">
            <div className="font-semibold text-[#202725]">Browser-local prototype</div>
            <div className="text-[11px] text-[#5F6863] mt-0.5">
              Sample supplier &amp; PO ledger in <code className="font-mono">localStorage</code>.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setScopeModalOpen(true);
              setTimeout(() => closeScopeBtnRef.current?.focus(), 0);
            }}
            className="w-full text-left text-xs font-semibold text-[#214E50] hover:underline cursor-pointer"
          >
            Scope &amp; limitations →
          </button>
        </div>
      </aside>

      {/* ── MOBILE / TABLET HEADER (< 768px, compact <= 15% viewport height) ── */}
      <header className="md:hidden sticky top-0 z-40 border-b border-[#DDE1DB] bg-[#EEEFEA]">
        <div className="flex items-center justify-between gap-2 px-3 h-11">
          <a
            href="#workbench"
            onClick={(e) => {
              e.preventDefault();
              setNav('run');
            }}
            className="font-display text-sm font-bold text-[#202725] truncate"
          >
            Zamp · Accounts Payable
          </a>

          <div className="flex items-center gap-1.5 shrink-0">
            <select
              aria-label="Select active workspace"
              value={activeWorkspace}
              disabled={isBusy}
              onChange={(e) => handleWorkspaceChange(e.target.value as WorkspaceId)}
              className="rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] px-2 py-1 text-xs font-semibold text-[#202725]"
            >
              <option value="primary">Primary ({primaryRuns.length})</option>
              <option value="suite">Sandbox ({suiteRuns.length})</option>
            </select>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleRequestResetWorkspace}
              aria-label={`Reset ${workspaceLabel}`}
              className="rounded-[4px] border border-[#C5CBC3] bg-[#FFFFFF] p-1.5 text-[#59625D] hover:text-[#992626]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className="inline-flex items-center gap-1 rounded-[4px] bg-[#214E50] px-2.5 py-1 text-xs font-semibold text-white"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>Upload</span>
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-5 border-t border-[#DDE1DB] bg-[#F9F9F6] text-xs"
        >
          {[...workNavItems, ...demoNavItems].map((item) => {
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNav(item.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'py-2 px-1 text-center font-medium truncate transition-colors',
                  active
                    ? 'text-[#214E50] font-semibold border-b-2 border-[#214E50] bg-[#FFFFFF]'
                    : 'text-[#59625D]',
                )}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </nav>
      </header>

      {/* ── MAIN WORKSPACE CONTENT AREA ── */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Desktop Context Header Bar */}
        <div className="hidden md:flex items-center justify-between gap-4 px-6 h-12 border-b border-[#DDE1DB] bg-[#FFFFFF]">
          <div className="flex items-center gap-2 text-xs text-[#59625D]">
            <span className="font-semibold text-[#202725]">{workspaceLabel}</span>
            <span>·</span>
            <span>
              {activeWorkspace === 'primary'
                ? 'Browser-local ledger for uploaded and single-run invoices'
                : 'Isolated sandbox for batch 7-scenario runs'}
            </span>
            {exceptionCount > 0 && nav !== 'dashboard' && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => setNav('dashboard')}
                  className="font-semibold text-[#8A5300] hover:underline cursor-pointer"
                >
                  {exceptionCount} invoice{exceptionCount === 1 ? '' : 's'} awaiting review
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {nav !== 'run' && (
              <button
                type="button"
                onClick={handlePrimaryHeaderAction}
                className="inline-flex items-center gap-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload Invoice</span>
              </button>
            )}
          </div>
        </div>

        {/* Accessible Inline Reset Confirmation Banner */}
        {confirmResetOpen && (
          <div
            role="dialog"
            aria-modal="false"
            aria-labelledby="reset-workspace-dialog-title"
            className="border-b border-[#E6C88A] bg-[#FBF5E9] px-4 sm:px-6 py-3"
          >
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-[#202725]">
              <div>
                <span id="reset-workspace-dialog-title" className="font-semibold text-[#8A5300]">
                  Reset {workspaceLabel} to initial seed state?
                </span>{' '}
                <span className="text-[#59625D]">
                  Clears {runs.length} processed invoice run{runs.length === 1 ? '' : 's'} and restores initial PO balances in{' '}
                  <strong>{workspaceLabel}</strong> only. Your{' '}
                  <strong>{activeWorkspace === 'primary' ? 'Suite Sandbox' : 'Primary Workbench'}</strong> workspace will not be affected.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  ref={cancelResetBtnRef}
                  type="button"
                  onClick={() => setConfirmResetOpen(false)}
                  className="rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#202725] hover:bg-[#F5F5F1] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmResetActiveWorkspace}
                  className="rounded-[5px] bg-[#992626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7A1E1E] cursor-pointer"
                >
                  Confirm Reset {workspaceLabel}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Scope & Limitations Modal Banner */}
        {scopeModalOpen && (
          <div
            role="dialog"
            aria-modal="false"
            aria-labelledby="scope-modal-title"
            className="border-b border-[#DDE1DB] bg-[#FFFFFF] px-4 sm:px-6 py-4"
          >
            <div className="max-w-[1440px] mx-auto space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div id="scope-modal-title" className="font-semibold text-sm text-[#202725] flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-[#214E50]" aria-hidden="true" />
                  <span>Prototype Scope &amp; Honest Operational Disclosures</span>
                </div>
                <button
                  ref={closeScopeBtnRef}
                  type="button"
                  onClick={() => setScopeModalOpen(false)}
                  aria-label="Close scope disclosure"
                  className="inline-flex items-center gap-1 rounded-[4px] border border-[#DDE1DB] bg-[#F9F9F6] px-2.5 py-1 text-xs font-medium text-[#202725] hover:bg-[#EEEFEA]"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close (Esc)</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[#59625D]">
                <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3">
                  <strong className="text-[#202725] block mb-0.5">1. Demo Master Data Only</strong>
                  Evaluates invoices against 6 demo suppliers (5 approved, 1 blocked) and 7 USD purchase orders. Arbitrary external invoices without a matching demo supplier/PO will flag in Stages 05–07.
                </div>
                <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3">
                  <strong className="text-[#202725] block mb-0.5">2. No Bundled OCR Engine</strong>
                  Digital PDFs are parsed via <code className="font-mono">pdf.js</code>. Scanned image-only PDFs (&lt; 25 chars) halt before Stage 03 and route to Manual Data Keying so no figures are guessed.
                </div>
                <div className="rounded-[5px] border border-[#DDE1DB] bg-[#F9F9F6] p-3">
                  <strong className="text-[#202725] block mb-0.5">3. Browser-Local Persistence</strong>
                  Decisions, audit trails, and PO deductions persist in this browser’s <code className="font-mono">localStorage</code> only. No live ERP posting or bank ACH transfer is performed.
                </div>
              </div>
            </div>
          </div>
        )}

        {storageWarning && (
          <div role="status" className="bg-[#FBF5E9] border-b border-[#E6C88A] px-4 sm:px-6 py-2">
            <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3 text-xs text-[#8A5300]">
              <span>{storageWarning}</span>
              <button
                type="button"
                onClick={() => store.clearStorageWarning()}
                className="font-semibold underline hover:text-[#202725] shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main
          id="workbench"
          tabIndex={-1}
          className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-5 focus:outline-none"
        >
          {(nav === 'run' || nav === 'scenarios') && (
            <LiveRun
              focusedRunId={focusedRunId}
              onSelectRun={(id) => setFocusedRunId(id)}
              onOpenDataTab={() => setNav('data')}
              triggerUploadCounter={triggerUploadCounter}
              mode={nav === 'scenarios' ? 'scenarios' : 'workbench'}
              onChangeMode={(m) => setNav(m === 'scenarios' ? 'scenarios' : 'run')}
            />
          )}

          {nav !== 'run' && nav !== 'scenarios' && (
            <Suspense
              fallback={
                <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-8 text-center text-xs font-mono text-[#59625D]">
                  Loading view…
                </div>
              }
            >
              {nav === 'dashboard' && (
                <Dashboard onOpenRunInWorkbench={handleOpenRunInWorkbench} />
              )}
              {nav === 'data' && <DataView />}
              {nav === 'approach' && (
                <Approach
                  onOpenWorkbench={() => setNav('run')}
                  onOpenScenarios={() => setNav('scenarios')}
                />
              )}
            </Suspense>
          )}
        </main>
      </div>
    </div>
  );
}
