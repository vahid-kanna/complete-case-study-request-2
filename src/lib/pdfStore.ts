import { useSyncExternalStore } from 'react';
import { sha256 } from './extract';
import { SAMPLES } from './samples';
import type { Run } from './types';

const SESSION_CACHE_KEY = 'zamp-ap-pdf-session-v1';
const MAX_CACHED_FILE_BYTES = 350 * 1024; // Store up to 350 KB PDFs in sessionStorage across reloads
const MAX_CACHED_ENTRIES = 6;

const bufByHash = new Map<string, ArrayBuffer>();
const bufByRunId = new Map<string, ArrayBuffer>();
const listeners = new Set<() => void>();
let snapshotVersion = 0;

function emit() {
  snapshotVersion++;
  listeners.forEach((l) => l());
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

function base64ToArrayBuffer(b64: string): ArrayBuffer | null {
  try {
    if (typeof atob !== 'function' || !b64) return null;
    const binary = atob(b64);
    const ab = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(ab);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return ab;
  } catch {
    return null;
  }
}

function saveToSessionStorage(fileHash: string, buf: ArrayBuffer) {
  try {
    if (typeof sessionStorage === 'undefined' || !fileHash || buf.byteLength > MAX_CACHED_FILE_BYTES) return;
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    const parsed: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (parsed[fileHash]) return;
    const keys = Object.keys(parsed).filter((k) => k !== fileHash);
    while (keys.length >= MAX_CACHED_ENTRIES) {
      const oldest = keys.shift();
      if (oldest) delete parsed[oldest];
    }
    const b64 = arrayBufferToBase64(buf);
    if (b64) {
      parsed[fileHash] = b64;
      sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(parsed));
    }
  } catch {
    /* ignore sessionStorage quota errors */
  }
}

function restoreBufferFromSessionStorage(fileHash: string): ArrayBuffer | null {
  try {
    if (typeof sessionStorage === 'undefined' || !fileHash) return null;
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, string>;
    const b64 = parsed?.[fileHash];
    if (!b64) return null;
    const ab = base64ToArrayBuffer(b64);
    if (!ab) return null;
    bufByHash.set(fileHash, ab);
    return ab;
  } catch {
    return null;
  }
}

const sampleGenerating = new Set<string>();

export const pdfStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getVersion: () => snapshotVersion,

  /**
   * Registers a PDF File/Blob for a runId and/or SHA-256 hash so it stays accessible
   * across Invoice Workbench and Operations Ledger views.
   */
  async registerFile(file: File | Blob, opts: { runId?: string; fileHash?: string }): Promise<ArrayBuffer | null> {
    if (opts.runId && bufByRunId.has(opts.runId)) {
      const existing = bufByRunId.get(opts.runId)!;
      if (opts.fileHash && !bufByHash.has(opts.fileHash)) {
        bufByHash.set(opts.fileHash, existing);
        saveToSessionStorage(opts.fileHash, existing);
      }
      return existing;
    }

    let hash = opts.fileHash;
    let buf: ArrayBuffer | null = null;
    try {
      buf = await file.arrayBuffer();
      if (buf.byteLength === 0) return null;
      const head = new TextDecoder().decode(buf.slice(0, 5));
      if (head !== '%PDF-') return null;
      if (!hash) {
        hash = await sha256(buf);
      }
    } catch {
      return null;
    }

    if (opts.runId) {
      bufByRunId.set(opts.runId, buf);
    }
    if (hash) {
      bufByHash.set(hash, buf);
      saveToSessionStorage(hash, buf);
    }
    emit();
    return buf;
  },

  /**
   * Resolves the PDF ArrayBuffer for a Run if available in memory, sessionStorage, or deterministic sample builder.
   * Never fabricates a document for an uploaded run whose bytes are missing.
   */
  getBufferForRun(run: Run | null | undefined): ArrayBuffer | null {
    if (!run) return null;
    if (bufByRunId.has(run.id)) return bufByRunId.get(run.id)!;
    if (run.fileHash && bufByHash.has(run.fileHash)) {
      const b = bufByHash.get(run.fileHash)!;
      bufByRunId.set(run.id, b);
      return b;
    }
    if (run.fileHash) {
      const restored = restoreBufferFromSessionStorage(run.fileHash);
      if (restored) {
        bufByRunId.set(run.id, restored);
        return restored;
      }
    }
    if (run.sampleId && !sampleGenerating.has(run.id)) {
      const sample = SAMPLES.find((s) => s.id === run.sampleId);
      if (sample) {
        sampleGenerating.add(run.id);
        void sample
          .build()
          .arrayBuffer()
          .then((ab) => {
            sampleGenerating.delete(run.id);
            bufByRunId.set(run.id, ab);
            if (run.fileHash) bufByHash.set(run.fileHash, ab);
            emit();
          })
          .catch(() => {
            sampleGenerating.delete(run.id);
          });
      }
    }
    return null;
  },

  /**
   * Verifies a user-selected PDF against the Run's recorded SHA-256 fingerprint before reattaching.
   */
  async reattachVerifiedPdf(run: Run, file: File): Promise<{ ok: boolean; error?: string }> {
    if (!run.fileHash) {
      return { ok: false, error: 'This run does not have a valid PDF SHA-256 fingerprint to verify against.' };
    }
    const buf = await file.arrayBuffer();
    const head = new TextDecoder().decode(buf.slice(0, 5));
    if (head !== '%PDF-') {
      return { ok: false, error: 'Selected file is not a valid PDF document.' };
    }
    const actualHash = await sha256(buf);
    if (actualHash !== run.fileHash) {
      return {
        ok: false,
        error: `SHA-256 mismatch: selected file (${actualHash.slice(0, 12)}…) does not match the recorded invoice fingerprint (${run.fileHash.slice(0, 12)}…).`,
      };
    }
    await this.registerFile(file, { runId: run.id, fileHash: run.fileHash });
    return { ok: true };
  },
};

export function usePdfBuffer(run: Run | null | undefined): ArrayBuffer | null {
  useSyncExternalStore(pdfStore.subscribe, pdfStore.getVersion);
  return pdfStore.getBufferForRun(run);
}
