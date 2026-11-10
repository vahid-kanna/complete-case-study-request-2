import {
  FileText,
  History,
  Database,
  BookOpen,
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
    badgeTitle?: string;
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
      badge: exceptionCount > 0 ? String(exceptionCount) : doneCount > 0 ? String(doneCount) : undefined,
      badgeTitle:
        exceptionCount > 0
          ? `${exceptionCount} invoice${exceptionCount === 1 ? '' : 's'} awaiting review or on hold`
          : doneCount > 0
            ? `${doneCount} processed invoice${doneCount === 1 ? '' : 's'}`
            : undefined,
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
    badgeTitle?: string;
  }[] = [
    {
      id: 'scenarios',
      label: 'Scenario library',
      shortLabel: 'Scenarios',
      Icon: FlaskConical,
      badge: '7',
      badgeTitle: '7 deterministic test scenarios',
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
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[5px] focus:bg-[#214E50] focus:px-3.5 focus:py-2 focus:text-[13.5px] focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* ── DESKTOP LEFT NAVIGATION RAIL (236px wide, #EEEFEA quiet surface) ── */}
      <aside
        aria-label="Application navigation rail"
        className="hidden md:flex md:w-[236px] md:shrink-0 md:flex-col md:justify-between border-r border-[#DDE1DB] bg-[#EEEFEA] select-none"
      >
        <div className="p-4 space-y-6">
          {/* Brand Wordmark */}
          <div className="px-1.5 pt-0.5">
            <a
              href="#workbench"
              onClick={(e) => {
                e.preventDefault();
                setNav('run');
              }}
              className="group block focus:outline-none"
            >
              <div className="text-[17px] leading-6 font-semibold tracking-tight text-[#202725] group-hover:text-[#214E50]">
                Zamp
              </div>
              <div className="text-[13px] leading-[18px] text-[#59625D]">Accounts payable</div>
            </a>
          </div>

          {/* WORKSPACE SWITCHER (Simplified single-layer framing) */}
          <div className="space-y-1.5">
            <div className="px-1.5 flex items-center justify-between">
              <span className="type-eyebrow">Workspace</span>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRequestResetWorkspace}
                className="inline-flex items-center gap-1 text-[12px] text-[#59625D] hover:text-[#992626] disabled:opacity-40 cursor-pointer"
                title={`Reset ${workspaceLabel} runs and PO balances to seed defaults`}
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset…</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Active workspace selector"
              className="rounded-[6px] border border-[#C5CBC3] bg-[#F9F9F6] p-1 space-y-0.5"
            >
              <button
                type="button"
                disabled={isBusy}
                aria-pressed={activeWorkspace === 'primary'}
                onClick={() => handleWorkspaceChange('primary')}
                className={cn(
                  'w-full flex items-center justify-between rounded-[4px] px-2.5 py-1.5 text-[13.5px] leading-5 transition-colors cursor-pointer',
                  activeWorkspace === 'primary'
                    ? 'bg-[#214E50] text-white font-semibold'
                    : 'text-[#202725] hover:bg-[#EEEFEA]',
                  isBusy && 'opacity-50',
                )}
              >
                <span>Primary Workbench</span>
                <span className="tabular-nums text-[12px] opacity-90">{primaryRuns.length}</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                aria-pressed={activeWorkspace === 'suite'}
                onClick={() => handleWorkspaceChange('suite')}
                className={cn(
                  'w-full flex items-center justify-between rounded-[4px] px-2.5 py-1.5 text-[13.5px] leading-5 transition-colors cursor-pointer',
                  activeWorkspace === 'suite'
                    ? 'bg-[#214E50] text-white font-semibold'
                    : 'text-[#202725] hover:bg-[#EEEFEA]',
                  isBusy && 'opacity-50',
                )}
              >
                <span>Suite Sandbox</span>
                <span className="tabular-nums text-[12px] opacity-90">{suiteRuns.length}</span>
              </button>
            </div>
          </div>

          {/* WORK SECTION */}
          <div className="space-y-1.5">
            <div className="px-2 type-eyebrow">Work</div>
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
                      'w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-2 text-[14px] leading-5 transition-colors cursor-pointer',
                      active
                        ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
                        : 'text-[#202725]/85 font-normal hover:bg-[#E4E6DF] hover:text-[#202725]',
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={cn('w-4 h-4 shrink-0', active ? 'text-[#214E50]' : 'text-[#59625D]')}
                        aria-hidden="true"
                      />
                      <span className="whitespace-nowrap">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        title={item.badgeTitle}
                        aria-label={item.badgeTitle}
                        className={cn(
                          'tabular-nums text-[12px] leading-4 px-1.5 py-0.5 rounded-[4px] border shrink-0',
                          item.badgeTone === 'warn'
                            ? 'bg-[#FBF5E9] text-[#8A5300] border-[#E6C88A] font-semibold'
                            : 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB] font-medium',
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
          <div className="space-y-1.5">
            <div className="px-2 type-eyebrow">Demonstration</div>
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
                      'w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-2 text-[14px] leading-5 transition-colors cursor-pointer',
                      active
                        ? 'bg-[#FFFFFF] text-[#202725] font-semibold border border-[#C5CBC3]'
                        : 'text-[#202725]/85 font-normal hover:bg-[#E4E6DF] hover:text-[#202725]',
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={cn('w-4 h-4 shrink-0', active ? 'text-[#214E50]' : 'text-[#59625D]')}
                        aria-hidden="true"
                      />
                      <span className="whitespace-nowrap">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        title={item.badgeTitle}
                        className="tabular-nums text-[12px] leading-4 px-1.5 py-0.5 rounded-[4px] border bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB] font-medium"
                      >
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
        <div className="p-4 border-t border-[#DDE1DB] space-y-1.5">
          <div className="text-[13px] leading-[18px] text-[#59625D]">
            <div className="font-medium text-[#202725]">Browser-local prototype</div>
            <div className="text-[12px] text-[#5F6863] mt-0.5">
              Sample supplier &amp; PO ledger in <code className="font-mono text-[11.5px]">localStorage</code>.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setScopeModalOpen(true);
              setTimeout(() => closeScopeBtnRef.current?.focus(), 0);
            }}
            className="text-left text-[13px] font-medium text-[#214E50] hover:underline cursor-pointer"
          >
            Scope &amp; limitations →
          </button>
        </div>
      </aside>

      {/* ── MOBILE / TABLET HEADER (< 768px) ── */}
      <header className="md:hidden sticky top-0 z-40 border-b border-[#DDE1DB] bg-[#EEEFEA]">
        <div className="flex items-center justify-between gap-2 px-4 h-12">
          <a
            href="#workbench"
            onClick={(e) => {
              e.preventDefault();
              setNav('run');
            }}
            className="text-[15px] font-semibold text-[#202725] truncate"
          >
            Zamp <span className="hidden sm:inline font-normal text-[#59625D]">· Accounts payable</span>
          </a>

          <div className="flex items-center gap-1.5 shrink-0">
            <select
              aria-label="Select active workspace"
              value={activeWorkspace}
              disabled={isBusy}
              onChange={(e) => handleWorkspaceChange(e.target.value as WorkspaceId)}
              className="h-8 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-2 text-[13px] font-medium text-[#202725]"
            >
              <option value="primary">Primary ({primaryRuns.length})</option>
              <option value="suite">Sandbox ({suiteRuns.length})</option>
            </select>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleRequestResetWorkspace}
              aria-label={`Reset ${workspaceLabel}`}
              className="h-8 w-8 inline-flex items-center justify-center rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] text-[#59625D] hover:text-[#992626]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className="h-8 inline-flex items-center gap-1.5 rounded-[5px] bg-[#214E50] px-3 text-[13px] font-semibold text-white"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upload</span>
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-5 border-t border-[#DDE1DB] bg-[#F9F9F6] text-[13px]"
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
                  'py-2.5 px-1 text-center truncate transition-colors',
                  active
                    ? 'text-[#214E50] font-semibold border-b-2 border-[#214E50] bg-[#FFFFFF]'
                    : 'text-[#59625D] font-normal',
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
        <div className="hidden md:flex items-center justify-between gap-4 px-6 lg:px-8 h-12 border-b border-[#DDE1DB] bg-[#FFFFFF]">
          <div className="flex items-center gap-2 text-[13px] text-[#59625D]">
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
                  className="font-medium text-[#8A5300] hover:underline cursor-pointer"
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
                className="h-9 inline-flex items-center gap-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] px-3.5 text-[13.5px] font-semibold text-white transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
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
            className="border-b border-[#E6C88A] bg-[#FBF5E9] px-4 sm:px-6 lg:px-8 py-3.5"
          >
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4 text-[14px] text-[#202725]">
              <div>
                <span id="reset-workspace-dialog-title" className="font-semibold text-[#8A5300]">
                  Reset {workspaceLabel} to initial seed state?
                </span>{' '}
                <span className="text-[#59625D]">
                  Clears {runs.length} processed invoice run{runs.length === 1 ? '' : 's'} and restores initial PO balances in{' '}
                  <strong className="font-semibold text-[#202725]">{workspaceLabel}</strong> only. Your{' '}
                  <strong className="font-semibold text-[#202725]">
                    {activeWorkspace === 'primary' ? 'Suite Sandbox' : 'Primary Workbench'}
                  </strong>{' '}
                  workspace will not be affected.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  ref={cancelResetBtnRef}
                  type="button"
                  onClick={() => setConfirmResetOpen(false)}
                  className="h-9 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-3.5 text-[13.5px] font-medium text-[#202725] hover:bg-[#F5F5F1] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmResetActiveWorkspace}
                  className="h-9 rounded-[5px] bg-[#992626] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#7A1E1E] cursor-pointer"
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
            className="border-b border-[#DDE1DB] bg-[#FFFFFF] px-4 sm:px-6 lg:px-8 py-5"
          >
            <div className="max-w-[1440px] mx-auto space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div id="scope-modal-title" className="text-[16px] font-semibold text-[#202725] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#214E50]" aria-hidden="true" />
                  <span>Prototype scope &amp; operational disclosures</span>
                </div>
                <button
                  ref={closeScopeBtnRef}
                  type="button"
                  onClick={() => setScopeModalOpen(false)}
                  aria-label="Close scope disclosure"
                  className="h-8 inline-flex items-center gap-1.5 rounded-[5px] border border-[#C5CBC3] bg-[#FFFFFF] px-3 text-[13px] font-medium text-[#202725] hover:bg-[#F5F5F1]"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close (Esc)</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-[14px] leading-5 text-[#59625D] pt-2 border-t border-[#DDE1DB]">
                <div>
                  <strong className="font-semibold text-[#202725] block mb-1">1. Demo master data only</strong>
                  Evaluates invoices against 6 demo suppliers (5 approved, 1 blocked) and 7 USD purchase orders. Arbitrary external invoices without a matching demo supplier/PO will flag in Stages 05–07.
                </div>
                <div>
                  <strong className="font-semibold text-[#202725] block mb-1">2. No bundled OCR engine</strong>
                  Digital PDFs are parsed via <code className="font-mono text-[13px]">pdf.js</code>. Scanned image-only PDFs (&lt; 40 chars) halt before Stage 03 and route to Manual Data Keying so no figures are guessed.
                </div>
                <div>
                  <strong className="font-semibold text-[#202725] block mb-1">3. Browser-local persistence</strong>
                  Decisions, audit trails, and PO deductions persist in this browser’s <code className="font-mono text-[13px]">localStorage</code> only. No live ERP posting or bank ACH transfer is performed.
                </div>
              </div>
            </div>
          </div>
        )}

        {storageWarning && (
          <div role="status" className="bg-[#FBF5E9] border-b border-[#E6C88A] px-4 sm:px-6 lg:px-8 py-2.5">
            <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3 text-[13.5px] text-[#8A5300]">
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
          className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 focus:outline-none"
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
                <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] p-8 text-center text-[14px] text-[#59625D]">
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
