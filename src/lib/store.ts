import { useSyncExternalStore } from 'react';
import { applyCorrectionsToInvoice, deriveInvoiceKey, evaluateInvoice, type EvalStageId } from './engine';
import { normalizeInvoiceNo } from './extract';
import { pdfStore } from './pdfStore';
import { RULE_VERSION, SEED_LEDGER, SEED_POS, VENDORS, centsAdd, centsSub, fmtMoney } from './referenceData';
import type {
  AuditEvent,
  Decision,
  ExtractedInvoice,
  InvoiceCorrections,
  LedgerEntry,
  PurchaseOrder,
  Run,
  WorkspaceId,
} from './types';

export interface WorkspaceState {
  runs: Run[];
  pos: PurchaseOrder[];
  ledger: LedgerEntry[];
}

export interface State {
  runs: Run[];
  pos: PurchaseOrder[];
  ledger: LedgerEntry[];
  activeWorkspace: WorkspaceId;
  workspaces: Record<WorkspaceId, WorkspaceState>;
  storageWarning: string | null;
  activeRunIds: string[];
}

interface PersistedEnvelopeV2 {
  version: 2;
  activeWorkspace: WorkspaceId;
  workspaces: Record<WorkspaceId, WorkspaceState>;
}

const KEY = 'zamp-ap-agent-v1';
const BACKUP_KEY = 'zamp-ap-agent-v1-corrupt-backup';
const SCHEMA_VERSION = 2;
export const DEFAULT_DEMO_REVIEWER = 'Demo Reviewer (Unauthenticated Local Session)';

function normalizeLedgerEntry(l: LedgerEntry): LedgerEntry {
  const canonicalNo = normalizeInvoiceNo(l.invoiceNumber || l.normalizedNumber);
  return {
    ...l,
    normalizedNumber: canonicalNo,
    invoiceKey: deriveInvoiceKey(l.vendorId, l.invoiceNumber || canonicalNo, l.fileHash ?? ''),
    revision: l.revision ?? 1,
  };
}

function freshWorkspace(): WorkspaceState {
  return {
    runs: [],
    pos: structuredClone(SEED_POS),
    ledger: structuredClone(SEED_LEDGER).map(normalizeLedgerEntry),
  };
}

function freshState(storageWarning: string | null = null): State {
  const primary = freshWorkspace();
  const suite = freshWorkspace();
  return {
    runs: primary.runs,
    pos: primary.pos,
    ledger: primary.ledger,
    activeWorkspace: 'primary',
    workspaces: { primary, suite },
    storageWarning,
    activeRunIds: [],
  };
}

function isValidPoArray(arr: unknown): arr is PurchaseOrder[] {
  return (
    Array.isArray(arr) &&
    arr.every(
      (p) =>
        p &&
        typeof p === 'object' &&
        typeof (p as PurchaseOrder).poNumber === 'string' &&
        typeof (p as PurchaseOrder).vendorId === 'string' &&
        typeof (p as PurchaseOrder).amount === 'number' &&
        Number.isFinite((p as PurchaseOrder).amount) &&
        typeof (p as PurchaseOrder).billedToDate === 'number' &&
        Number.isFinite((p as PurchaseOrder).billedToDate),
    )
  );
}

function isValidLedgerArray(arr: unknown): arr is LedgerEntry[] {
  return (
    Array.isArray(arr) &&
    arr.every(
      (l) =>
        l &&
        typeof l === 'object' &&
        typeof (l as LedgerEntry).vendorId === 'string' &&
        typeof (l as LedgerEntry).invoiceNumber === 'string' &&
        typeof (l as LedgerEntry).amount === 'number' &&
        Number.isFinite((l as LedgerEntry).amount),
    )
  );
}

function normalizeAndRecoverRuns(
  rawRuns: unknown,
  wsId: WorkspaceId,
  preserveRunningIds?: Set<string>,
): { runs: Run[]; recoveredCount: number } {
  if (!Array.isArray(rawRuns)) throw new Error('Invalid runs array');
  let recoveredCount = 0;
  const now = Date.now();

  const runs: Run[] = rawRuns.map((item) => {
    if (!item || typeof item !== 'object' || typeof (item as Run).id !== 'string') {
      throw new Error('Malformed run record');
    }
    const r = structuredClone(item as Run);
    r.workspace = wsId;
    r.revision = typeof r.revision === 'number' && r.revision >= 1 ? r.revision : 1;
    const rawInv = r.extracted?.invoiceNumber?.value ?? null;
    r.invoiceKey =
      rawInv || r.fileHash
        ? deriveInvoiceKey(r.extracted?.vendorId ?? null, rawInv, r.fileHash || '')
        : r.invoiceKey || deriveInvoiceKey(null, null, '');
    r.auditTrail = Array.isArray(r.auditTrail) ? r.auditTrail : [];
    if (r.extracted && !r.originalExtracted) {
      r.originalExtracted = structuredClone(r.extracted);
    }
    if (r.output && !r.originalOutput) {
      r.originalOutput = structuredClone(r.output);
    }

    // Recover any interrupted 'running' run left over from a previous session (unless actively running in this tab)
    if (r.status === 'running' && !preserveRunningIds?.has(r.id)) {
      recoveredCount++;
      r.status = 'done';
      r.finishedAt = r.finishedAt ?? now;
      if (Array.isArray(r.stages)) {
        for (const s of r.stages) {
          if (s.status === 'running') {
            s.status = 'fail';
            s.summary = 'Interrupted before completion';
            s.logs.push({ level: 'error', text: 'Run was interrupted before completion (page reload or session termination).' });
          } else if (s.status === 'pending') {
            s.status = 'skipped';
            s.summary = 'Skipped (run interrupted)';
          }
        }
      }
      r.output = {
        decision: 'HOLD',
        headline: 'On hold: interrupted run',
        reasons: [
          {
            code: 'INTERRUPTED_RUN',
            severity: 'block',
            text: 'Processing was interrupted before all verification stages completed. Re-submit the document to execute a complete control check.',
          },
        ],
        nextAction: 'Re-run the invoice in the Invoice Workbench to complete verification.',
        owner: 'AP Team',
        matchedPO: null,
        poMatchMethod: 'none',
        confidence: 0,
        reconciliation: null,
        approvableIfPoConfirmed: false,
        approvalBlockedReason: 'Interrupted runs cannot be approved. Re-run the invoice to complete all 9 stages.',
      };
      r.auditTrail.push({
        id: `AUD-${now.toString(36).toUpperCase()}-REC`,
        timestamp: now,
        actor: 'State Recovery Guard',
        action: 'EVALUATION',
        decisionBefore: null,
        decisionAfter: 'HOLD',
        reason: 'Automatically recovered interrupted run from previous session.',
      });
    }

    return r;
  });

  return { runs, recoveredCount };
}

let lastPersistedRaw: string | null = null;

function load(opts?: { preserveRunningIds?: Set<string> }): State {
  try {
    if (typeof localStorage === 'undefined') return freshState();
    const raw = localStorage.getItem(KEY);
    lastPersistedRaw = raw;
    if (!raw) return freshState();

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Root state is not an object');
    }

    const obj = parsed as Record<string, unknown>;

    // Version 2 schema
    if (obj.version === SCHEMA_VERSION && obj.workspaces && typeof obj.workspaces === 'object') {
      const wsMap = obj.workspaces as Record<string, Partial<WorkspaceState>>;
      const pRaw = wsMap.primary;
      const sRaw = wsMap.suite ?? freshWorkspace();
      if (!pRaw || !isValidPoArray(pRaw.pos) || !isValidLedgerArray(pRaw.ledger)) {
        throw new Error('Invalid primary workspace collections in v2 state');
      }
      const pRuns = normalizeAndRecoverRuns(pRaw.runs ?? [], 'primary', opts?.preserveRunningIds);
      const sRuns =
        sRaw && isValidPoArray(sRaw.pos) && isValidLedgerArray(sRaw.ledger)
          ? normalizeAndRecoverRuns(sRaw.runs ?? [], 'suite', opts?.preserveRunningIds)
          : { runs: [], recoveredCount: 0 };

      const primary: WorkspaceState = {
        runs: pRuns.runs,
        pos: pRaw.pos,
        ledger: pRaw.ledger.map(normalizeLedgerEntry),
      };
      const suite: WorkspaceState =
        sRaw && isValidPoArray(sRaw.pos) && isValidLedgerArray(sRaw.ledger)
          ? {
              runs: sRuns.runs,
              pos: sRaw.pos,
              ledger: sRaw.ledger.map(normalizeLedgerEntry),
            }
          : freshWorkspace();

      const activeWorkspace: WorkspaceId = obj.activeWorkspace === 'suite' ? 'suite' : 'primary';
      const active = activeWorkspace === 'suite' ? suite : primary;
      const totalRecovered = pRuns.recoveredCount + sRuns.recoveredCount;
      const warning =
        totalRecovered > 0
          ? `Recovered ${totalRecovered} interrupted run(s) from a previous session and placed them on HOLD.`
          : null;

      return {
        runs: active.runs,
        pos: active.pos,
        ledger: active.ledger,
        activeWorkspace,
        workspaces: { primary, suite },
        storageWarning: warning,
        activeRunIds: [],
      };
    }

    // Legacy v1 schema migration: { runs, pos, ledger }
    if (isValidPoArray(obj.pos) && isValidLedgerArray(obj.ledger) && Array.isArray(obj.runs)) {
      const pRuns = normalizeAndRecoverRuns(obj.runs, 'primary', opts?.preserveRunningIds);
      const primary: WorkspaceState = {
        runs: pRuns.runs,
        pos: obj.pos,
        ledger: (obj.ledger as LedgerEntry[]).map(normalizeLedgerEntry),
      };
      const suite = freshWorkspace();
      const warning =
        pRuns.recoveredCount > 0
          ? `Migrated local state to v2 and recovered ${pRuns.recoveredCount} interrupted run(s).`
          : null;
      return {
        runs: primary.runs,
        pos: primary.pos,
        ledger: primary.ledger,
        activeWorkspace: 'primary',
        workspaces: { primary, suite },
        storageWarning: warning,
        activeRunIds: [],
      };
    }

    throw new Error('Unrecognized or corrupt state schema');
  } catch (err) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(KEY);
        if (raw) localStorage.setItem(BACKUP_KEY, raw);
      }
    } catch {
      /* ignore backup write errors */
    }
    return freshState(
      `Stored local state could not be validated (${(err as Error).message || 'corrupt data'}). A backup was saved to "${BACKUP_KEY}" and clean reference data was restored.`,
    );
  }
}

let state: State = load();
const listeners = new Set<() => void>();

// In-tab sequential promise queue + optional Web Locks API to serialize async pipeline commits across tabs and runs
let commitQueue: Promise<unknown> = Promise.resolve();

function withCommitLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const runFn = async (): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request('zamp-ap-commit-lock-v2', async () => fn());
    }
    return fn();
  };
  const next = commitQueue.then(runFn, runFn);
  commitQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function syncTopLevelMirrors(s: State): State {
  const active = s.workspaces[s.activeWorkspace];
  return {
    ...s,
    runs: active.runs,
    pos: active.pos,
    ledger: active.ledger,
  };
}

/**
 * Best-effort browser localStorage refresh:
 * Before mutating state, checks whether localStorage changed since our last read/write
 * and reloads persisted POs, ledger, and completed runs while keeping in-flight runs in this tab.
 * Note: This is browser-local single-user demo storage, not a transactional multi-user database.
 */
function reconcileFromStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const currentRaw = localStorage.getItem(KEY);
    if (currentRaw === lastPersistedRaw) return false;
    if (!currentRaw) {
      lastPersistedRaw = null;
      return false;
    }

    const activeRunIdsSnap = [...state.activeRunIds];
    const preserveSet = new Set(activeRunIdsSnap);
    const inFlightByWs: Record<WorkspaceId, Run[]> = {
      primary: state.workspaces.primary.runs.filter((r) => preserveSet.has(r.id) && r.status === 'running'),
      suite: state.workspaces.suite.runs.filter((r) => preserveSet.has(r.id) && r.status === 'running'),
    };

    const loaded = load({ preserveRunningIds: preserveSet });
    for (const wsId of ['primary', 'suite'] as WorkspaceId[]) {
      for (const inflight of inFlightByWs[wsId]) {
        const existingIdx = loaded.workspaces[wsId].runs.findIndex((r) => r.id === inflight.id);
        if (existingIdx >= 0) {
          loaded.workspaces[wsId].runs[existingIdx] = inflight;
        } else {
          loaded.workspaces[wsId].runs.unshift(inflight);
        }
      }
    }

    state = syncTopLevelMirrors({
      ...loaded,
      activeWorkspace: state.activeWorkspace,
      activeRunIds: activeRunIdsSnap,
      storageWarning: loaded.storageWarning ?? state.storageWarning,
    });
    lastPersistedRaw = currentRaw;
    return true;
  } catch {
    return false;
  }
}

function persist() {
  try {
    if (typeof localStorage === 'undefined') return;
    const envelope: PersistedEnvelopeV2 = {
      version: SCHEMA_VERSION,
      activeWorkspace: state.activeWorkspace,
      workspaces: {
        primary: {
          ...state.workspaces.primary,
          runs: state.workspaces.primary.runs.slice(0, 60),
        },
        suite: {
          ...state.workspaces.suite,
          runs: state.workspaces.suite.runs.slice(0, 60),
        },
      },
    };
    const serialized = JSON.stringify(envelope);
    localStorage.setItem(KEY, serialized);
    lastPersistedRaw = serialized;
  } catch (err) {
    const quotaMsg = `Browser storage quota or write error (${(err as Error).message || 'QuotaExceededError'}). State continues in memory for this session.`;
    if (state.storageWarning !== quotaMsg) {
      state = { ...state, storageWarning: quotaMsg };
    }
  }
}

function emit() {
  state = syncTopLevelMirrors(state);
  persist();
  listeners.forEach((l) => l());
}

function handleCrossTabStorageEvent(e: { key: string | null; newValue: string | null }): boolean {
  if (e.key !== null && e.key !== KEY) return false;
  if (!e.newValue) {
    // Another tab deleted KEY or called localStorage.clear()
    lastPersistedRaw = null;
    const activeRunIdsSnap = [...state.activeRunIds];
    const preserveSet = new Set(activeRunIdsSnap);
    const inFlightByWs: Record<WorkspaceId, Run[]> = {
      primary: state.workspaces.primary.runs.filter((r) => preserveSet.has(r.id) && r.status === 'running'),
      suite: state.workspaces.suite.runs.filter((r) => preserveSet.has(r.id) && r.status === 'running'),
    };
    const reset = freshState('Browser storage was cleared in another tab or window. Reset to clean baseline.');
    for (const wsId of ['primary', 'suite'] as WorkspaceId[]) {
      if (inFlightByWs[wsId].length > 0) {
        reset.workspaces[wsId].runs = [...inFlightByWs[wsId], ...reset.workspaces[wsId].runs];
      }
    }
    state = syncTopLevelMirrors({
      ...reset,
      activeWorkspace: state.activeWorkspace,
      activeRunIds: activeRunIdsSnap,
    });
    listeners.forEach((l) => l());
    return true;
  }
  if (reconcileFromStorage()) {
    listeners.forEach((l) => l());
    return true;
  }
  return false;
}

// Cross-tab synchronization listener
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    handleCrossTabStorageEvent({ key: e.key, newValue: e.newValue });
  });
}

const INTAKE_FAILURE_CODES = new Set([
  'EMPTY_FILE',
  'FILE_TOO_LARGE',
  'NOT_PDF',
  'CORRUPT_PDF',
  'ENCRYPTED_PDF',
  'PDF_PAGE_LIMIT_EXCEEDED',
  'PDF_TEXT_LIMIT_EXCEEDED',
  'PDF_PARSE_TIMEOUT',
  'RUN_CANCELLED',
]);
const NON_CORRECTABLE_TERMINAL_CODES = new Set(['VENDOR_BLOCKED', 'DUPLICATE', 'DUPLICATE_FILE', 'MANUAL_REJECTION']);

function makeBlankExtracted(): ExtractedInvoice {
  return {
    documentType: 'PAYABLE_INVOICE',
    documentTypeConfidence: 0.9,
    documentTypeEvidence: null,
    documentTypePage: null,
    vendorName: { value: null, confidence: 0 },
    vendorId: null,
    vendorAmbiguous: false,
    vendorCandidates: [],
    invoiceNumber: { value: null, confidence: 0 },
    invoiceDate: { value: null, confidence: 0 },
    dueDate: null,
    dateAmbiguous: false,
    invalidDateRaw: null,
    poNumber: { value: null, confidence: 0 },
    referencedPoNumbers: [],
    subtotal: { value: null, confidence: 0 },
    tax: { value: null, confidence: 0 },
    total: { value: null, confidence: 0 },
    taxInclusive: false,
    currency: 'UNKNOWN',
    lineItems: [],
    rawText: '',
    invalidAmounts: [],
    fieldConflicts: [],
    possibleDuplicateConfirmed: false,
  };
}

export interface ReviewActionInput {
  action: 'CONFIRM_PO_AND_APPROVE' | 'CONFIRM_DISTINCT_INVOICE' | 'REJECT';
  reason: string;
  reviewer?: string;
  now?: number;
  workspace?: WorkspaceId;
}

export interface CorrectionActionMeta {
  reason: string;
  reviewer?: string;
  confirmInferredPo?: boolean;
  now?: number;
  workspace?: WorkspaceId;
}

export interface StoreActionResult {
  ok: boolean;
  error?: string;
  run?: Run;
}

export const store = {
  get: () => state,

  reloadFromStorage(): State {
    lastPersistedRaw = null;
    state = load();
    listeners.forEach((l) => l());
    return state;
  },

  handleStorageEvent(e: { key: string | null; newValue: string | null }): boolean {
    return handleCrossTabStorageEvent(e);
  },

  getActiveWorkspace: (): WorkspaceId => state.activeWorkspace,

  getWorkspace: (ws: WorkspaceId = state.activeWorkspace): WorkspaceState => state.workspaces[ws],

  setActiveWorkspace(ws: WorkspaceId) {
    reconcileFromStorage();
    if (state.activeWorkspace === ws) return;
    state = syncTopLevelMirrors({ ...state, activeWorkspace: ws });
    emit();
  },

  clearStorageWarning() {
    state = { ...state, storageWarning: null };
    listeners.forEach((l) => l());
  },

  isBusy: (): boolean => state.activeRunIds.length > 0,

  beginRun(runId: string) {
    if (!state.activeRunIds.includes(runId)) {
      state = { ...state, activeRunIds: [...state.activeRunIds, runId] };
      listeners.forEach((l) => l());
    }
  },

  endRun(runId: string) {
    if (state.activeRunIds.includes(runId)) {
      state = { ...state, activeRunIds: state.activeRunIds.filter((id) => id !== runId) };
      listeners.forEach((l) => l());
    }
  },

  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  upsertRun(run: Run, wsId: WorkspaceId = run.workspace ?? state.activeWorkspace) {
    reconcileFromStorage();
    const ws = state.workspaces[wsId];
    const normalizedRun: Run = { ...run, workspace: wsId };
    const idx = ws.runs.findIndex((r) => r.id === normalizedRun.id);
    const runs = [...ws.runs];
    if (idx >= 0) runs[idx] = normalizedRun;
    else runs.unshift(normalizedRun);

    state = {
      ...state,
      workspaces: {
        ...state.workspaces,
        [wsId]: { ...ws, runs },
      },
    };
    emit();
  },

  addLedger(entry: LedgerEntry, wsId: WorkspaceId = state.activeWorkspace) {
    reconcileFromStorage();
    const ws = state.workspaces[wsId];
    const normalizedEntry: LedgerEntry = {
      ...entry,
      invoiceKey: entry.invoiceKey ?? `${entry.vendorId}:${entry.normalizedNumber}`,
      revision: entry.revision ?? 1,
    };
    state = {
      ...state,
      workspaces: {
        ...state.workspaces,
        [wsId]: { ...ws, ledger: [normalizedEntry, ...ws.ledger] },
      },
    };
    emit();
  },

  billPO(poNumber: string, amount: number, wsId: WorkspaceId = state.activeWorkspace) {
    reconcileFromStorage();
    const ws = state.workspaces[wsId];
    state = {
      ...state,
      workspaces: {
        ...state.workspaces,
        [wsId]: {
          ...ws,
          pos: ws.pos.map((p) => (p.poNumber === poNumber ? { ...p, billedToDate: centsAdd(p.billedToDate, amount) } : p)),
        },
      },
    };
    emit();
  },

  /**
   * Serialized, atomic pipeline commitment step.
   * Reconciles with localStorage first, then re-evaluates the extracted invoice against the latest workspace state
   * inside a lock so concurrent runs or multiple browser tabs cannot double-post a duplicate or over-consume PO capacity.
   */
  commitPipelineRun(params: {
    run: Run;
    workspace?: WorkspaceId;
    baseConfidence: number;
    now?: number;
    decideDurationMs?: number;
  }): Promise<Run> {
    return withCommitLock(() => {
      reconcileFromStorage();
      const wsId: WorkspaceId = params.workspace ?? params.run.workspace ?? state.activeWorkspace;
      const ws = state.workspaces[wsId];
      const nowTs = params.now ?? Date.now();

      // Idempotency guard: if this runId was already finalized, return existing run without billing again
      const existingDone = ws.runs.find((r) => r.id === params.run.id && r.status === 'done' && r.output);
      if (existingDone) {
        return structuredClone(existingDone);
      }

      const finalRun = structuredClone(params.run);
      finalRun.workspace = wsId;
      const x = finalRun.extracted!;

      const evalRes = evaluateInvoice({
        extracted: x,
        pos: ws.pos,
        ledger: ws.ledger,
        runs: ws.runs,
        runId: finalRun.id,
        fileHash: finalRun.fileHash,
        invoiceKey: finalRun.invoiceKey,
        baseConfidence: params.baseConfidence,
        now: nowTs,
      });

      // Synchronize stages 4–9 with the authoritative commit-time evaluation
      const evalStageIds: EvalStageId[] = ['validate', 'vendor', 'duplicate', 'po', 'amount', 'decide'];
      for (const stId of evalStageIds) {
        const targetStage = finalRun.stages.find((s) => s.id === stId);
        const authoritative = evalRes.stages[stId];
        if (targetStage && authoritative) {
          targetStage.status = authoritative.status;
          targetStage.summary = authoritative.summary;
          targetStage.logs = [...authoritative.logs];
          if (stId === 'decide') {
            targetStage.durationMs = params.decideDurationMs ?? 1;
          } else if (authoritative.status === 'skipped') {
            targetStage.durationMs = undefined;
          } else if (targetStage.durationMs == null) {
            targetStage.durationMs = 1;
          }
        }
      }

      const d = evalRes.output.decision;
      const matchedPO = evalRes.matchedPO;
      const cur = x.currency ?? 'USD';
      const decideStage = finalRun.stages.find((s) => s.id === 'decide')!;

      let nextLedger = [...ws.ledger];
      let nextPos = [...ws.pos];

      const trimmedInvNo = typeof x.invoiceNumber.value === 'string' ? x.invoiceNumber.value.trim() : '';
      const normInvNo = trimmedInvNo ? normalizeInvoiceNo(trimmedInvNo) : '';

      if (trimmedInvNo && normInvNo && x.vendorId && (d === 'APPROVED' || d === 'REVIEW' || d === 'HOLD')) {
        const ledgerEntry: LedgerEntry = {
          vendorId: x.vendorId,
          invoiceNumber: trimmedInvNo,
          normalizedNumber: normInvNo,
          amount: x.total.value ?? 0,
          date: x.invoiceDate.value,
          poNumber: matchedPO?.poNumber ?? null,
          fileHash: finalRun.fileHash,
          runId: finalRun.id,
          invoiceKey: finalRun.invoiceKey,
          revision: finalRun.revision,
          decision: d,
          processedAt: nowTs,
        };
        nextLedger = [ledgerEntry, ...nextLedger.filter((l) => l.runId !== finalRun.id)];
        decideStage.logs.push({ level: 'info', text: `Recorded in local invoice ledger as ${d}` });
      }

      if (d === 'APPROVED' && !finalRun.poCommitted && matchedPO && x.total.value && x.total.value > 0 && x.currency === 'USD') {
        nextPos = nextPos.map((p) =>
          p.poNumber === matchedPO.poNumber ? { ...p, billedToDate: centsAdd(p.billedToDate, x.total.value!) } : p,
        );
        finalRun.poCommitted = { poNumber: matchedPO.poNumber, amount: x.total.value };
        decideStage.logs.push({
          level: 'ok',
          text: `${matchedPO.poNumber} billed-to-date +${fmtMoney(x.total.value, cur)}`,
        });
      }

      finalRun.output = evalRes.output;
      finalRun.originalOutput = structuredClone(evalRes.output);
      finalRun.status = 'done';
      finalRun.finishedAt = nowTs;
      const detailedAuditReason = evalRes.output.reasons.length
        ? `${evalRes.output.headline} — ${evalRes.output.reasons.map((r) => r.text).join(' ')}`
        : evalRes.output.headline;
      finalRun.auditTrail = [
        ...(finalRun.auditTrail ?? []),
        {
          id: `AUD-${nowTs.toString(36).toUpperCase()}-1`,
          timestamp: nowTs,
          actor: `System Pipeline (${RULE_VERSION})`,
          action: 'EVALUATION',
          decisionBefore: null,
          decisionAfter: d,
          reason: detailedAuditReason,
        },
      ];

      const idx = ws.runs.findIndex((r) => r.id === finalRun.id);
      const nextRuns = [...ws.runs];
      if (idx >= 0) nextRuns[idx] = finalRun;
      else nextRuns.unshift(finalRun);

      state = {
        ...state,
        workspaces: {
          ...state.workspaces,
          [wsId]: {
            runs: nextRuns,
            pos: nextPos,
            ledger: nextLedger,
          },
        },
      };
      emit();
      return structuredClone(finalRun);
    });
  },

  /**
   * Checks whether a REVIEW/HOLD run can be approved right now against current PO & ledger state.
   */
  canApproveRun(runId: string, wsId?: WorkspaceId): { allowed: boolean; reason: string | null; matchedPO: string | null } {
    reconcileFromStorage();
    const resolvedWsId: WorkspaceId =
      wsId ??
      (state.workspaces.primary.runs.some((r) => r.id === runId)
        ? 'primary'
        : state.workspaces.suite.runs.some((r) => r.id === runId)
          ? 'suite'
          : state.activeWorkspace);
    const ws = state.workspaces[resolvedWsId];
    const target = ws.runs.find((r) => r.id === runId);

    if (!target || !target.output) {
      return { allowed: false, reason: 'Run not found.', matchedPO: null };
    }
    if (target.poCommitted || target.output.decision === 'APPROVED') {
      return { allowed: false, reason: 'Run has already been approved and committed.', matchedPO: target.output.matchedPO };
    }
    if (target.output.decision !== 'REVIEW' && target.output.decision !== 'HOLD') {
      return { allowed: false, reason: `Run is already in terminal state (${target.output.decision}).`, matchedPO: target.output.matchedPO };
    }

    const canConfirmPo = Boolean(
      target.extracted &&
      target.output.approvableIfPoConfirmed &&
      target.output.poMatchMethod === 'inferred' &&
      target.output.matchedPO,
    );
    const canConfirmDuplicate = Boolean(
      target.extracted &&
      target.output.approvableIfDuplicateConfirmed &&
      target.output.matchedPO,
    );

    if (!canConfirmPo && !canConfirmDuplicate) {
      return {
        allowed: false,
        reason:
          target.output.approvalBlockedReason ??
          'Direct approval is blocked by policy. Only clean inferred-PO or possible-duplicate exceptions can be approved without data correction.',
        matchedPO: target.output.matchedPO,
      };
    }

    const liveEval = evaluateInvoice({
      extracted: target.extracted!,
      pos: ws.pos,
      ledger: ws.ledger,
      runs: ws.runs,
      runId: target.id,
      fileHash: target.fileHash,
      invoiceKey: target.invoiceKey,
      confirmedPoNumber: canConfirmPo ? target.output.matchedPO : null,
      possibleDuplicateConfirmed: canConfirmDuplicate || Boolean(target.extracted!.possibleDuplicateConfirmed),
      baseConfidence: target.output.confidence,
    });

    if (liveEval.output.decision !== 'APPROVED') {
      const blockReason =
        liveEval.output.reasons.find((r) => r.severity === 'block' || r.severity === 'warn')?.text ??
        liveEval.output.headline;
      return {
        allowed: false,
        reason: `Cannot approve against current state: ${blockReason}`,
        matchedPO: target.output.matchedPO,
      };
    }

    return { allowed: true, reason: null, matchedPO: target.output.matchedPO };
  },

  /**
   * Checks whether a run is eligible for interactive field correction / manual data keying.
   * Intake failures (NOT_PDF, EMPTY_FILE, FILE_TOO_LARGE, CORRUPT_PDF, ENCRYPTED_PDF, etc.),
   * approved runs, and rejected runs are blocked.
   */
  canCorrectRun(runId: string, wsId?: WorkspaceId): { allowed: boolean; reason: string | null } {
    reconcileFromStorage();
    const resolvedWsId: WorkspaceId =
      wsId ??
      (state.workspaces.primary.runs.some((r) => r.id === runId)
        ? 'primary'
        : state.workspaces.suite.runs.some((r) => r.id === runId)
          ? 'suite'
          : state.activeWorkspace);
    const ws = state.workspaces[resolvedWsId];
    const target = ws.runs.find((r) => r.id === runId);

    if (!target || !target.output) {
      return { allowed: false, reason: 'Run not found.' };
    }
    if (target.poCommitted || target.output.decision === 'APPROVED') {
      return { allowed: false, reason: 'Approved invoices are already committed to the ledger and cannot be edited.' };
    }
    const allCodes = new Set([
      ...(target.output.reasons?.map((r) => r.code) ?? []),
      ...(target.originalOutput?.reasons?.map((r) => r.code) ?? []),
    ]);
    for (const code of INTAKE_FAILURE_CODES) {
      if (allCodes.has(code)) {
        return {
          allowed: false,
          reason: `Intake failure (${code}) cannot be resolved through field corrections. Upload a valid PDF invoice.`,
        };
      }
    }
    if (!target.fileHash || target.stages.find((s) => s.id === 'ingest')?.status === 'fail') {
      return {
        allowed: false,
        reason: 'Document failed PDF intake validation and cannot be approved via field edits.',
      };
    }
    if (target.output.decision === 'REJECTED' || allCodes.has('MANUAL_REJECTION')) {
      return {
        allowed: false,
        reason: 'Rejected invoices are closed and cannot be reopened through field editing.',
      };
    }
    for (const code of NON_CORRECTABLE_TERMINAL_CODES) {
      if (allCodes.has(code)) {
        return {
          allowed: false,
          reason: `Terminal control failure (${code}) cannot be overridden via field edits.`,
        };
      }
    }
    return { allowed: true, reason: null };
  },

  /**
   * Policy-enforced synchronous review action (backed by current-state re-evaluation).
   * Never allows generic override of missing fields, scans without keyed data, invalid currencies,
   * invalid/blocked/ambiguous suppliers, exact duplicates, closed/missing POs, math errors, or overbilling.
   */
  reviewRun(runId: string, input: ReviewActionInput): StoreActionResult {
    reconcileFromStorage();
    const resolvedWsId: WorkspaceId =
      input.workspace ??
      (state.workspaces.primary.runs.some((r) => r.id === runId)
        ? 'primary'
        : state.workspaces.suite.runs.some((r) => r.id === runId)
          ? 'suite'
          : state.activeWorkspace);
    const ws = state.workspaces[resolvedWsId];
    const target = ws.runs.find((r) => r.id === runId);

    if (!target || !target.output) {
      return { ok: false, error: 'Run not found.' };
    }
    if (target.poCommitted || target.output.decision === 'APPROVED') {
      return { ok: false, error: 'Run has already been approved and committed to the purchase order.' };
    }
    if (target.output.decision !== 'REVIEW' && target.output.decision !== 'HOLD') {
      return { ok: false, error: `Run is already ${target.output.decision} and cannot be reviewed again.` };
    }

    const trimmedReason = (input.reason ?? '').trim();
    if (!trimmedReason) {
      return { ok: false, error: 'A reviewer justification note is required to record this audit decision.' };
    }

    const reviewer = (input.reviewer ?? '').trim() || DEFAULT_DEMO_REVIEWER;
    const nowTs = input.now ?? Date.now();
    const updatedRun = structuredClone(target);
    const prevDecision = updatedRun.output!.decision;

    if (!updatedRun.originalOutput) {
      updatedRun.originalOutput = structuredClone(updatedRun.output);
    }
    if (updatedRun.extracted && !updatedRun.originalExtracted) {
      updatedRun.originalExtracted = structuredClone(updatedRun.extracted);
    }

    if (input.action === 'REJECT') {
      if (updatedRun.poCommitted) {
        return { ok: false, error: 'Cannot reject a run that has already committed funds to a PO.' };
      }
      const out = updatedRun.output!;
      out.decision = 'REJECTED';
      out.headline = 'Rejected during exception review';
      out.owner = 'AP Team';
      out.nextAction = 'Do not pay. Notify the vendor of the rejection reason recorded in the audit trail.';
      out.approvableIfPoConfirmed = false;
      out.approvableIfDuplicateConfirmed = false;
      out.approvalBlockedReason = 'Invoice was rejected during review.';
      out.reasons.push({
        code: 'MANUAL_REJECTION',
        severity: 'block',
        text: `${trimmedReason} (Reviewed by ${reviewer})`,
      });

      const decideStage = updatedRun.stages.find((s) => s.id === 'decide');
      if (decideStage) {
        decideStage.status = 'fail';
        decideStage.summary = 'REJECTED (review)';
        decideStage.logs.push({
          level: 'error',
          text: `Rejected by ${reviewer}: ${trimmedReason}`,
        });
      }

      const auditEntry: AuditEvent = {
        id: `AUD-${nowTs.toString(36).toUpperCase()}-${(updatedRun.auditTrail?.length ?? 0) + 1}`,
        timestamp: nowTs,
        actor: reviewer,
        action: 'RESOLUTION',
        decisionBefore: prevDecision,
        decisionAfter: 'REJECTED',
        reason: trimmedReason,
      };
      updatedRun.auditTrail = [...(updatedRun.auditTrail ?? []), auditEntry];

      const nextRuns = ws.runs.map((r) => (r.id === runId ? updatedRun : r));
      const nextLedger = ws.ledger.map((l) => (l.runId === runId ? { ...l, decision: 'REJECTED' as Decision } : l));

      state = {
        ...state,
        workspaces: {
          ...state.workspaces,
          [resolvedWsId]: { ...ws, runs: nextRuns, ledger: nextLedger },
        },
      };
      emit();
      return { ok: true, run: structuredClone(updatedRun) };
    }

    // Action === 'CONFIRM_PO_AND_APPROVE' or 'CONFIRM_DISTINCT_INVOICE'
    const out = updatedRun.output!;
    const isConfirmDuplicateAction = input.action === 'CONFIRM_DISTINCT_INVOICE';

    if (isConfirmDuplicateAction) {
      const hasPossibleDup = out.reasons.some((r) => r.code === 'POSSIBLE_DUPLICATE');
      const hasExactDup = out.reasons.some((r) => r.code === 'DUPLICATE' || r.code === 'DUPLICATE_FILE');
      if (!updatedRun.extracted || (!out.approvableIfDuplicateConfirmed && !hasPossibleDup) || hasExactDup) {
        return {
          ok: false,
          error:
            out.approvalBlockedReason ??
            'Policy violation: Only possible-duplicate warnings with no other blocking control findings can be resolved via distinct-invoice confirmation.',
        };
      }
      updatedRun.extracted.possibleDuplicateConfirmed = true;
      updatedRun.corrections = {
        ...(updatedRun.corrections ?? {}),
        possibleDuplicateConfirmed: true,
        note: trimmedReason,
      };
    } else {
      if (!updatedRun.extracted || !out.approvableIfPoConfirmed || out.poMatchMethod !== 'inferred' || !out.matchedPO) {
        return {
          ok: false,
          error:
            out.approvalBlockedReason ??
            'Policy violation: This run has blocking control findings and cannot be approved via generic override.',
        };
      }
    }

    if (updatedRun.poCommitted) {
      return { ok: false, error: 'This invoice has already committed its amount to the purchase order.' };
    }

    const confirmedPoNo =
      !isConfirmDuplicateAction
        ? out.matchedPO!
        : out.poMatchMethod === 'inferred' && out.approvableIfPoConfirmed
          ? out.matchedPO
          : null;

    // Re-evaluate against current PO & ledger state before committing any financial state
    const reEval = evaluateInvoice({
      extracted: updatedRun.extracted,
      pos: ws.pos,
      ledger: ws.ledger,
      runs: ws.runs,
      runId: updatedRun.id,
      fileHash: updatedRun.fileHash,
      invoiceKey: updatedRun.invoiceKey,
      confirmedPoNumber: confirmedPoNo,
      possibleDuplicateConfirmed: isConfirmDuplicateAction || Boolean(updatedRun.extracted.possibleDuplicateConfirmed),
      baseConfidence: out.confidence,
      now: nowTs,
    });

    // Synchronize stages with re-evaluation against current state
    const evalStageIds: EvalStageId[] = ['validate', 'vendor', 'duplicate', 'po', 'amount', 'decide'];
    for (const stId of evalStageIds) {
      const targetStage = updatedRun.stages.find((s) => s.id === stId);
      const authoritative = reEval.stages[stId];
      if (targetStage && authoritative) {
        targetStage.status = authoritative.status;
        targetStage.summary = authoritative.summary;
        targetStage.logs = [...authoritative.logs];
      }
    }

    if (reEval.output.decision !== 'APPROVED') {
      // Current state (e.g. consumed PO balance or concurrent duplicate) blocks approval!
      updatedRun.output = reEval.output;
      const blockReason =
        reEval.output.reasons.find((r) => r.severity === 'block' || r.severity === 'warn')?.text ?? reEval.output.headline;

      const decideStage = updatedRun.stages.find((s) => s.id === 'decide');
      if (decideStage) {
        decideStage.logs.push({
          level: 'error',
          text: `Review confirmation attempt by ${reviewer} blocked by current state: ${blockReason}`,
        });
      }

      updatedRun.auditTrail = [
        ...(updatedRun.auditTrail ?? []),
        {
          id: `AUD-${nowTs.toString(36).toUpperCase()}-${(updatedRun.auditTrail?.length ?? 0) + 1}`,
          timestamp: nowTs,
          actor: reviewer,
          action: 'EVALUATION',
          decisionBefore: prevDecision,
          decisionAfter: reEval.output.decision,
          reason: `Approval blocked on revalidation against current PO/ledger state: ${blockReason}`,
          confirmedPO: confirmedPoNo,
        },
      ];

      const nextRuns = ws.runs.map((r) => (r.id === runId ? updatedRun : r));
      const nextLedger = ws.ledger.map((l) => (l.runId === runId ? { ...l, decision: reEval.output.decision } : l));

      state = {
        ...state,
        workspaces: {
          ...state.workspaces,
          [resolvedWsId]: { ...ws, runs: nextRuns, ledger: nextLedger },
        },
      };
      emit();
      return {
        ok: false,
        error: `Approval blocked by current state: ${blockReason}`,
        run: structuredClone(updatedRun),
      };
    }

    // Current state passed all controls! Commit approval and PO balance in local demo state
    const x = updatedRun.extracted;
    const amount = x.total.value!;
    const cur = x.currency ?? 'USD';
    const vendor = VENDORS.find((v) => v.id === x.vendorId);
    const committedPoNumber = reEval.matchedPO?.poNumber ?? out.matchedPO!;

    if (isConfirmDuplicateAction) {
      reEval.output.headline = `Approved in local demo ledger: ${fmtMoney(amount, cur)} against ${committedPoNumber} (distinct invoice confirmed, not paid)`;
      reEval.output.owner = 'AP Payments';
      reEval.output.nextAction = `Recorded in local demo ledger against ${committedPoNumber} after distinct-invoice attestation (not a bank payment or ERP posting); ready for payment review of ${fmtMoney(amount, cur)} on ${vendor?.paymentTerms ?? 'standard'} terms.`;
      reEval.output.reasons.push({
        code: 'MANUAL_APPROVAL',
        severity: 'info',
        text: `Confirmed distinct invoice (${x.invoiceNumber.value}): ${trimmedReason} (Reviewed by ${reviewer})`,
      });
    } else {
      reEval.output.headline = `Approved in local demo ledger: ${fmtMoney(amount, cur)} against confirmed ${committedPoNumber} (not paid)`;
      reEval.output.owner = 'AP Payments';
      reEval.output.nextAction = `Recorded in local demo ledger against confirmed ${committedPoNumber} (not a bank payment or ERP posting); ready for payment review of ${fmtMoney(amount, cur)} on ${vendor?.paymentTerms ?? 'standard'} terms.`;
      reEval.output.reasons.push({
        code: 'MANUAL_APPROVAL',
        severity: 'info',
        text: `Confirmed ${committedPoNumber}: ${trimmedReason} (Reviewed by ${reviewer})`,
      });
    }

    updatedRun.output = reEval.output;
    updatedRun.poCommitted = { poNumber: committedPoNumber, amount };

    const decideStage = updatedRun.stages.find((s) => s.id === 'decide');
    if (decideStage) {
      decideStage.status = 'pass';
      decideStage.summary = isConfirmDuplicateAction ? 'APPROVED (distinct invoice)' : 'APPROVED (confirmed PO)';
      decideStage.logs.push({
        level: 'ok',
        text: isConfirmDuplicateAction
          ? `Confirmed distinct invoice and approved against ${committedPoNumber} in local ledger by ${reviewer}: ${trimmedReason}`
          : `Confirmed ${committedPoNumber} and approved in local ledger by ${reviewer}: ${trimmedReason}`,
      });
    }

    updatedRun.auditTrail = [
      ...(updatedRun.auditTrail ?? []),
      {
        id: `AUD-${nowTs.toString(36).toUpperCase()}-${(updatedRun.auditTrail?.length ?? 0) + 1}`,
        timestamp: nowTs,
        actor: reviewer,
        action: 'RESOLUTION',
        decisionBefore: prevDecision,
        decisionAfter: 'APPROVED',
        reason: trimmedReason,
        confirmedPO: committedPoNumber,
        provenance: 'manual_entry',
      },
    ];

    const nextRuns = ws.runs.map((r) => (r.id === runId ? updatedRun : r));
    const existingLedgerIdx = ws.ledger.findIndex((l) => l.runId === runId);
    let nextLedger = [...ws.ledger];
    const trimmedInvNo = typeof x.invoiceNumber.value === 'string' ? x.invoiceNumber.value.trim() : '';
    const normInvNo = trimmedInvNo ? normalizeInvoiceNo(trimmedInvNo) : '';

    if (existingLedgerIdx >= 0) {
      nextLedger[existingLedgerIdx] = {
        ...nextLedger[existingLedgerIdx],
        decision: 'APPROVED',
        poNumber: committedPoNumber,
        amount,
      };
    } else if (x.vendorId && trimmedInvNo && normInvNo) {
      nextLedger.unshift({
        vendorId: x.vendorId,
        invoiceNumber: trimmedInvNo,
        normalizedNumber: normInvNo,
        amount,
        date: x.invoiceDate.value,
        poNumber: committedPoNumber,
        fileHash: updatedRun.fileHash,
        runId: updatedRun.id,
        invoiceKey: updatedRun.invoiceKey,
        revision: updatedRun.revision,
        decision: 'APPROVED',
        processedAt: nowTs,
      });
    }

    const nextPos = ws.pos.map((p) =>
      p.poNumber === committedPoNumber ? { ...p, billedToDate: centsAdd(p.billedToDate, amount) } : p,
    );

    state = {
      ...state,
      workspaces: {
        ...state.workspaces,
        [resolvedWsId]: { runs: nextRuns, ledger: nextLedger, pos: nextPos },
      },
    };
    emit();
    return { ok: true, run: structuredClone(updatedRun) };
  },

  /**
   * Applies structured field corrections (or manual keying for scanned PDFs) to an uncommitted REVIEW/HOLD run,
   * increments its revision counter without treating its own linked prior revisions as duplicates,
   * re-runs all deterministic controls, and commits if and only if all checks pass.
   */
  applyCorrections(runId: string, corrections: InvoiceCorrections, meta: CorrectionActionMeta): StoreActionResult {
    reconcileFromStorage();
    const resolvedWsId: WorkspaceId =
      meta.workspace ??
      (state.workspaces.primary.runs.some((r) => r.id === runId)
        ? 'primary'
        : state.workspaces.suite.runs.some((r) => r.id === runId)
          ? 'suite'
          : state.activeWorkspace);
    const ws = state.workspaces[resolvedWsId];
    const target = ws.runs.find((r) => r.id === runId);

    if (!target || !target.output) {
      return { ok: false, error: 'Run not found.' };
    }
    if (target.poCommitted || target.output.decision === 'APPROVED') {
      return { ok: false, error: 'Cannot modify a run that has already been approved and committed.' };
    }

    const allCodes = new Set([
      ...(target.output.reasons?.map((r) => r.code) ?? []),
      ...(target.originalOutput?.reasons?.map((r) => r.code) ?? []),
    ]);
    for (const code of INTAKE_FAILURE_CODES) {
      if (allCodes.has(code)) {
        return {
          ok: false,
          error: `Intake failure (${code}) cannot be resolved through field corrections. Upload a valid PDF invoice.`,
        };
      }
    }
    if (!target.fileHash || target.stages.find((s) => s.id === 'ingest')?.status === 'fail') {
      return {
        ok: false,
        error: 'Document failed PDF intake validation and cannot be approved via field edits.',
      };
    }
    if (target.output.decision === 'REJECTED' || allCodes.has('MANUAL_REJECTION')) {
      return {
        ok: false,
        error: 'Rejected invoices are closed and cannot be reopened through field editing.',
      };
    }

    const trimmedReason = (meta.reason ?? '').trim();
    if (!trimmedReason) {
      return { ok: false, error: 'A reviewer reason is required when applying corrections.' };
    }

    const reviewer =
      corrections.reviewerIdentity?.trim() || (meta.reviewer ?? '').trim() || DEFAULT_DEMO_REVIEWER;
    const provenance: AuditEvent['provenance'] = corrections.demoSimulationUsed
      ? 'demo_simulation'
      : corrections.demoAutofillUsed
        ? 'demo_autofill'
        : 'manual_entry';
    const nowTs = meta.now ?? Date.now();
    const updatedRun = structuredClone(target);
    const prevDecision = updatedRun.output!.decision;

    if (!updatedRun.originalOutput) {
      updatedRun.originalOutput = structuredClone(updatedRun.output);
    }
    const baseExtract = updatedRun.extracted ?? makeBlankExtracted();
    if (!updatedRun.originalExtracted) {
      updatedRun.originalExtracted = structuredClone(baseExtract);
    }

    const mergedCorrections: InvoiceCorrections = {
      ...(updatedRun.corrections ?? {}),
      ...corrections,
    };
    const correctedExtract = applyCorrectionsToInvoice(baseExtract, corrections);
    updatedRun.extracted = correctedExtract;
    updatedRun.corrections = mergedCorrections;
    updatedRun.revision = (updatedRun.revision ?? 1) + 1;
    updatedRun.invoiceKey = deriveInvoiceKey(
      correctedExtract.vendorId,
      correctedExtract.invoiceNumber.value,
      updatedRun.fileHash,
    );

    // Exclude ONLY genuinely linked prior revisions of this run (never exclude unrelated pending runs sharing an invoiceKey)
    const linkedRevisionIds = new Set<string>([updatedRun.id]);
    let curRun: Run | undefined = updatedRun;
    while (curRun?.supersedesRunId) {
      if (linkedRevisionIds.has(curRun.supersedesRunId)) break;
      linkedRevisionIds.add(curRun.supersedesRunId);
      curRun = ws.runs.find((r) => r.id === curRun!.supersedesRunId);
    }
    for (const r of ws.runs) {
      if (r.supersededByRunId && linkedRevisionIds.has(r.supersededByRunId)) {
        linkedRevisionIds.add(r.id);
      }
    }
    const validExcludedRunIds = [...linkedRevisionIds].filter((id) => {
      if (id === updatedRun.id) return true;
      const r = ws.runs.find((cand) => cand.id === id);
      return Boolean(r && !r.poCommitted && r.output?.decision !== 'APPROVED');
    });

    const evalRes = evaluateInvoice({
      extracted: correctedExtract,
      pos: ws.pos,
      ledger: ws.ledger,
      runs: ws.runs,
      runId: updatedRun.id,
      fileHash: updatedRun.fileHash,
      invoiceKey: updatedRun.invoiceKey,
      excludeRunIds: validExcludedRunIds,
      confirmedPoNumber: meta.confirmInferredPo ? (correctedExtract.poNumber.value ?? updatedRun.output?.matchedPO ?? null) : null,
      possibleDuplicateConfirmed: Boolean(correctedExtract.possibleDuplicateConfirmed),
      now: nowTs,
    });

    // If this was a scanned document where manual keying supplied fields, update the extract stage summary
    const extractStage = updatedRun.stages.find((s) => s.id === 'extract');
    if (extractStage && extractStage.status === 'skipped') {
      extractStage.status = 'pass';
      extractStage.summary =
        provenance === 'demo_autofill'
          ? 'Keyed (demo autofill + reviewer attestation)'
          : provenance === 'demo_simulation'
            ? 'Keyed (demo simulation + reviewer attestation)'
            : 'Keyed by operator';
      extractStage.logs = [
        {
          level: 'info',
          text: `Operator (${reviewer}) supplied invoice fields (${provenance}) for revision #${updatedRun.revision}`,
        },
      ];
    }

    const evalStageIds: EvalStageId[] = ['validate', 'vendor', 'duplicate', 'po', 'amount', 'decide'];
    for (const stId of evalStageIds) {
      const targetStage = updatedRun.stages.find((s) => s.id === stId);
      const authoritative = evalRes.stages[stId];
      if (targetStage && authoritative) {
        targetStage.status = authoritative.status;
        targetStage.summary = authoritative.summary;
        targetStage.logs = [...authoritative.logs];
        targetStage.durationMs = targetStage.durationMs ?? 1;
      }
    }

    const d = evalRes.output.decision;
    const matchedPO = evalRes.matchedPO;
    updatedRun.output = evalRes.output;
    updatedRun.finishedAt = nowTs;

    updatedRun.auditTrail = [
      ...(updatedRun.auditTrail ?? []),
      {
        id: `AUD-${nowTs.toString(36).toUpperCase()}-${(updatedRun.auditTrail?.length ?? 0) + 1}`,
        timestamp: nowTs,
        actor: reviewer,
        action: 'CORRECTION',
        decisionBefore: prevDecision,
        decisionAfter: d,
        reason: trimmedReason,
        revision: updatedRun.revision,
        corrections: structuredClone(corrections),
        provenance,
      },
      {
        id: `AUD-${nowTs.toString(36).toUpperCase()}-${(updatedRun.auditTrail?.length ?? 0) + 2}`,
        timestamp: nowTs,
        actor: `System Pipeline (${RULE_VERSION})`,
        action: 'EVALUATION',
        decisionBefore: prevDecision,
        decisionAfter: d,
        reason: `Re-evaluated revision #${updatedRun.revision}: ${evalRes.output.headline}`,
        revision: updatedRun.revision,
        reconciliation: evalRes.output.reconciliation ?? null,
        provenance: 'system',
      },
    ];

    let nextLedger = ws.ledger.filter((l) => !validExcludedRunIds.includes(l.runId));
    let nextPos = [...ws.pos];

    const trimmedInvNo = typeof correctedExtract.invoiceNumber.value === 'string' ? correctedExtract.invoiceNumber.value.trim() : '';
    const normInvNo = trimmedInvNo ? normalizeInvoiceNo(trimmedInvNo) : '';

    if (trimmedInvNo && normInvNo && correctedExtract.vendorId && (d === 'APPROVED' || d === 'REVIEW' || d === 'HOLD')) {
      nextLedger.unshift({
        vendorId: correctedExtract.vendorId,
        invoiceNumber: trimmedInvNo,
        normalizedNumber: normInvNo,
        amount: correctedExtract.total.value ?? 0,
        date: correctedExtract.invoiceDate.value,
        poNumber: matchedPO?.poNumber ?? null,
        fileHash: updatedRun.fileHash,
        runId: updatedRun.id,
        invoiceKey: updatedRun.invoiceKey,
        revision: updatedRun.revision,
        decision: d,
        processedAt: nowTs,
      });
    }

    if (
      d === 'APPROVED' &&
      !updatedRun.poCommitted &&
      matchedPO &&
      correctedExtract.total.value != null &&
      correctedExtract.total.value > 0 &&
      correctedExtract.currency === 'USD'
    ) {
      nextPos = nextPos.map((p) =>
        p.poNumber === matchedPO.poNumber
          ? { ...p, billedToDate: centsAdd(p.billedToDate, correctedExtract.total.value!) }
          : p,
      );
      updatedRun.poCommitted = { poNumber: matchedPO.poNumber, amount: correctedExtract.total.value };
    }

    const nextRuns = ws.runs.map((r) => (r.id === runId ? updatedRun : r));

    state = {
      ...state,
      workspaces: {
        ...state.workspaces,
        [resolvedWsId]: {
          runs: nextRuns,
          pos: nextPos,
          ledger: nextLedger,
        },
      },
    };
    emit();
    return { ok: true, run: structuredClone(updatedRun) };
  },

  /**
   * Backwards-compatible wrapper that strictly enforces policy via reviewRun.
   * Never permits unsafe force-approval of ineligible REVIEW/HOLD runs.
   */
  resolveRun(runId: string, resolution: Extract<Decision, 'APPROVED' | 'REJECTED'>, note?: string): StoreActionResult {
    const ws = state.workspaces[state.activeWorkspace];
    const target = ws.runs.find((r) => r.id === runId);
    const isDupConfirm =
      resolution === 'APPROVED' &&
      Boolean(target?.output?.approvableIfDuplicateConfirmed && !target?.output?.approvableIfPoConfirmed);
    return this.reviewRun(runId, {
      action: resolution === 'APPROVED' ? (isDupConfirm ? 'CONFIRM_DISTINCT_INVOICE' : 'CONFIRM_PO_AND_APPROVE') : 'REJECT',
      reason:
        note?.trim() ||
        (resolution === 'APPROVED'
          ? isDupConfirm
            ? 'Confirmed distinct invoice after reviewing prior invoice history.'
            : 'Confirmed inferred PO against current balance.'
          : 'Rejected during exception review.'),
    });
  },

  resetWorkspace(wsId: WorkspaceId): StoreActionResult {
    if (state.activeRunIds.length > 0) {
      return { ok: false, error: 'Cannot reset workspace while an invoice pipeline run is in progress.' };
    }
    for (const r of state.workspaces[wsId].runs) {
      pdfStore.evictRunBuffer(r.id, r.fileHash);
    }
    const fresh = freshWorkspace();
    state = syncTopLevelMirrors({
      ...state,
      workspaces: {
        ...state.workspaces,
        [wsId]: fresh,
      },
    });
    emit();
    return { ok: true };
  },

  reset(opts?: { force?: boolean }): StoreActionResult {
    if (state.activeRunIds.length > 0 && !opts?.force) {
      const msg = 'Cannot reset state while invoice processing is active.';
      state = { ...state, storageWarning: msg };
      listeners.forEach((l) => l());
      return { ok: false, error: msg };
    }
    pdfStore.clearAll();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(BACKUP_KEY);
      }
    } catch {
      /* ignore */
    }
    state = freshState();
    emit();
    return { ok: true };
  },
};

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(state));
}

export { centsSub };
