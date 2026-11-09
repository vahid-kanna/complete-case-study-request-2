import { Layers, RotateCcw, Upload } from 'lucide-react';
import { Suspense, lazy, useRef, useState } from 'react';
import { cn } from './components/ui';
import { store, useStore } from './lib/store';
import type { WorkspaceId } from './lib/types';
import { LiveRun } from './views/LiveRun';

const Dashboard = lazy(() => import('./views/Dashboard').then((m) => ({ default: m.Dashboard })));
const DataView = lazy(() => import('./views/DataView').then((m) => ({ default: m.DataView })));
const Approach = lazy(() => import('./views/Approach').then((m) => ({ default: m.Approach })));

export type Tab = 'run' | 'dashboard' | 'data' | 'approach';

export default function App() {
  const [tab, setTab] = useState<Tab>('run');
  const [focusedRunId, setFocusedRunId] = useState<string | null>(null);
  const [triggerUploadCounter, setTriggerUploadCounter] = useState(0);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const cancelResetBtnRef = useRef<HTMLButtonElement>(null);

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

  const tabs: { id: Tab; label: string; shortLabel: string }[] = [
    { id: 'run', label: 'Workbench', shortLabel: 'Workbench' },
    {
      id: 'dashboard',
      label: doneCount > 0 ? `Invoice History (${doneCount})` : 'Invoice History',
      shortLabel: doneCount > 0 ? `History (${doneCount})` : 'History',
    },
    { id: 'data', label: 'PO & Vendor Data', shortLabel: 'PO & Vendors' },
    { id: 'approach', label: 'Case Study', shortLabel: 'Case Study' },
  ];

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
    setTab('run');
    setFocusedRunId(null);
    setTriggerUploadCounter((c) => c + 1);
  };

  const handleOpenRunInWorkbench = (runId: string) => {
    setFocusedRunId(runId);
    setTab('run');
  };

  return (
    <div className="min-h-screen overflow-x-hidden flex flex-col bg-[#f8fafc] text-slate-900 antialiased">
      {/* Keyboard Skip Link */}
      <a
        href="#workbench"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-slate-900 focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Top Bar Contract: Zone 1 (Wordmark) — Zone 2 (4 Single-Line Nav Links) — Zone 3 (1 Predictable Primary Action) */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 sm:gap-8 px-3 sm:px-6 h-11 md:h-14">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#workbench"
            onClick={(e) => {
              e.preventDefault();
              setTab('run');
            }}
            className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Zamp AP Workbench
          </a>

          {/* Zone 2: Primary Desktop Navigation */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative h-14 px-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0',
                    active
                      ? 'text-blue-700 font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue-700'
                      : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Predictable Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            {tab !== 'run' && (
              <button
                type="button"
                onClick={handlePrimaryHeaderAction}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Upload Invoice</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Navigation Strip (4-column grid, zero horizontal scroll, fits 320px+) */}
        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-4 border-t border-slate-200 bg-slate-50/70 md:hidden"
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-9 items-center justify-center px-1 text-xs font-medium transition-colors whitespace-nowrap truncate',
                  active
                    ? 'bg-white text-blue-700 font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue-700'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                {t.shortLabel}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Contextual Workspace & Exception Status Bar (shown on operational views) */}
      {tab !== 'approach' && (
        <div className="border-b border-slate-200/80 bg-slate-100/70">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 sm:px-6 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="Active workspace selector"
                className="inline-flex items-center rounded-md border border-slate-200/90 bg-white p-0.5 text-xs font-medium"
              >
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2 text-slate-500">
                  <Layers className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>Workspace:</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleWorkspaceChange('primary')}
                  aria-pressed={activeWorkspace === 'primary'}
                  className={cn(
                    'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                    activeWorkspace === 'primary'
                      ? 'bg-slate-900 text-white font-semibold'
                      : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  Primary Workbench ({primaryRuns.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleWorkspaceChange('suite')}
                  aria-pressed={activeWorkspace === 'suite'}
                  className={cn(
                    'rounded-xs px-2.5 py-1 transition-colors whitespace-nowrap shrink-0',
                    activeWorkspace === 'suite'
                      ? 'bg-slate-900 text-white font-semibold'
                      : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  Suite Sandbox ({suiteRuns.length})
                </button>
              </div>
              <span className="hidden lg:inline text-slate-600">
                {activeWorkspace === 'primary'
                  ? 'Browser-local demo ledger for uploaded and single-run invoices.'
                  : 'Isolated demonstration sandbox — batch runs never alter Primary Workbench POs.'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {exceptionCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setTab('dashboard')}
                  className="inline-flex items-center gap-1.5 rounded-xs border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  <span>Needs operator review: {exceptionCount}</span>
                  <span aria-hidden="true">→</span>
                </button>
              ) : doneCount > 0 ? (
                <span className="text-slate-600">All {doneCount} processed invoice(s) resolved</span>
              ) : null}

              {runs.length > 0 && !confirmResetOpen && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleRequestResetWorkspace}
                  title={`Reset ${workspaceLabel} runs, demo ledger, and PO balances`}
                  className="inline-flex items-center gap-1 rounded-xs border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3 w-3 text-slate-500" aria-hidden="true" />
                  <span>Reset Workspace</span>
                </button>
              )}

              {confirmResetOpen && (
                <div
                  role="alertdialog"
                  aria-label={`Confirm reset of ${workspaceLabel}`}
                  className="flex flex-wrap items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs text-rose-950"
                >
                  <span className="font-medium">
                    Reset <strong>{workspaceLabel}</strong>? This clears its run history, demo ledger, and PO balances and cannot be undone.
                  </span>
                  <button
                    ref={cancelResetBtnRef}
                    type="button"
                    onClick={() => setConfirmResetOpen(false)}
                    className="rounded-xs border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleConfirmResetActiveWorkspace}
                    className="rounded-xs bg-rose-700 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    Confirm Reset {workspaceLabel}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {storageWarning && (
        <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 sm:px-6 py-2.5 text-xs text-amber-900">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4">
            <span>{storageWarning}</span>
            <button
              type="button"
              onClick={() => store.clearStorageWarning()}
              className="rounded-xs border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main id="workbench" tabIndex={-1} className="mx-auto w-full max-w-[1440px] flex-1 px-3 sm:px-6 py-5 sm:py-6 focus:outline-none">
        {tab === 'run' && (
          <LiveRun
            focusedRunId={focusedRunId}
            onSelectRunId={setFocusedRunId}
            triggerUploadCounter={triggerUploadCounter}
            onNavigate={setTab}
          />
        )}
        <Suspense
          fallback={
            <div
              role="status"
              aria-label="Loading view"
              className="h-[460px] rounded-md border border-slate-200/80 bg-white p-6"
            >
              <div className="h-5 w-48 rounded-xs bg-slate-100" />
              <div className="mt-4 h-64 w-full rounded-xs bg-slate-50" />
            </div>
          }
        >
          {tab === 'dashboard' && (
            <Dashboard
              onGoRun={() => setTab('run')}
              onOpenRunInWorkbench={handleOpenRunInWorkbench}
            />
          )}
          {tab === 'data' && <DataView />}
          {tab === 'approach' && <Approach />}
        </Suspense>
      </main>

      <footer className="mt-auto border-t border-slate-200/80 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-3 sm:px-6 py-4 text-xs text-slate-500">
          <div>Zamp AP Workbench · Invoice Processing: From PDF to Decision (Problem Statement 1)</div>
          <div>
            Active Workspace: <strong className="font-medium text-slate-700">{workspaceLabel}</strong> · Client-side demo prototype · Browser-local storage only (not a live ERP or payment system)
          </div>
        </div>
      </footer>
    </div>
  );
}
