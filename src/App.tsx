import { BookOpen, Database, LayoutDashboard, Zap } from 'lucide-react';
import { useState } from 'react';
import { cn } from './components/ui';
import { useStore } from './lib/store';
import { Approach } from './views/Approach';
import { Dashboard } from './views/Dashboard';
import { DataView } from './views/DataView';
import { LiveRun } from './views/LiveRun';

type Tab = 'run' | 'dashboard' | 'data' | 'approach';

export default function App() {
  const [tab, setTab] = useState<Tab>('run');
  const runCount = useStore((s) => s.runs.length);
  const queue = useStore((s) => s.runs.filter((r) => r.output && (r.output.decision === 'REVIEW' || r.output.decision === 'HOLD')).length);

  const tabs: { id: Tab; label: string; icon: typeof Zap; badge?: number }[] = [
    { id: 'run', label: 'Live Run', icon: Zap },
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: runCount },
    { id: 'data', label: 'PO & Ledger', icon: Database },
    { id: 'approach', label: 'How it works', icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-[#f7f8fa] text-slate-900 antialiased">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-4 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                <path d="M5 6h14l-2 3H3z M7 13h14l-2 3H5z" />
              </svg>
            </div>
            <div>
              <div className="text-[15px] font-semibold leading-tight tracking-tight">AP Invoice Agent</div>
              <div className="text-[11px] text-slate-500">PS-1 · PDF → reasoned decision</div>
            </div>
          </div>
          <nav className="ml-auto flex gap-1 rounded-xl bg-slate-100 p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition',
                  tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800',
                )}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
                {!!t.badge && <span className="rounded-full bg-slate-200 px-1.5 text-[10px] font-semibold text-slate-600">{t.badge}</span>}
              </button>
            ))}
          </nav>
          {queue > 0 && (
            <button onClick={() => setTab('dashboard')} className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
              {queue} awaiting review
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-6 py-6">
        {tab === 'run' && <LiveRun />}
        {tab === 'dashboard' && <Dashboard onGoRun={() => setTab('run')} />}
        {tab === 'data' && <DataView />}
        {tab === 'approach' && <Approach />}
      </main>

      <footer className="mx-auto max-w-[1400px] px-6 pb-8 pt-2 text-xs text-slate-400">
        AI Solutions Analyst case study · PS-1 Invoice processing · Everything runs client-side. Data is stored in your browser (reset it in PO &amp; Ledger).
      </footer>
    </div>
  );
}
