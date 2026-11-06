import { useSyncExternalStore } from 'react';
import { SEED_LEDGER, SEED_POS } from './referenceData';
import type { LedgerEntry, PurchaseOrder, Run } from './types';

interface State {
  runs: Run[];
  pos: PurchaseOrder[];
  ledger: LedgerEntry[];
}

const KEY = 'zamp-ap-agent-v1';

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return fresh();
}

function fresh(): State {
  return {
    runs: [],
    pos: structuredClone(SEED_POS),
    ledger: structuredClone(SEED_LEDGER),
  };
}

let state: State = load();
const listeners = new Set<() => void>();

function persist() {
  try {
    // keep raw text out of storage bloat beyond 60 runs
    const trimmed = { ...state, runs: state.runs.slice(0, 60) };
    localStorage.setItem(KEY, JSON.stringify(trimmed));
  } catch {
    /* quota — ignore */
  }
}

function emit() {
  persist();
  listeners.forEach((l) => l());
}

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  upsertRun(run: Run) {
    const idx = state.runs.findIndex((r) => r.id === run.id);
    const runs = [...state.runs];
    if (idx >= 0) runs[idx] = run;
    else runs.unshift(run);
    state = { ...state, runs };
    emit();
  },
  addLedger(entry: LedgerEntry) {
    state = { ...state, ledger: [entry, ...state.ledger] };
    emit();
  },
  billPO(poNumber: string, amount: number) {
    state = {
      ...state,
      pos: state.pos.map((p) =>
        p.poNumber === poNumber ? { ...p, billedToDate: +(p.billedToDate + amount).toFixed(2) } : p,
      ),
    };
    emit();
  },
  reset() {
    state = fresh();
    emit();
  },
};

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(state));
}
