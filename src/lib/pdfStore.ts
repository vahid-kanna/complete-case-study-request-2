import { useSyncExternalStore } from 'react';
import { sha256 } from './extract';
import type { Run } from './types';

const SESSION_CACHE_KEY = 'zamp-ap-pdf-session-v1';
const LOCAL_CACHE_KEY = 'zamp-ap-pdf-local-v1';
const MAX_SESSION_FILE_BYTES = 450 * 1024; // Up to 450 KB per PDF in sessionStorage
const MAX_LOCAL_FILE_BYTES = 220 * 1024; // Up to 220 KB per PDF in localStorage across browser reloads
const MAX_CACHED_ENTRIES = 10;

const bufByHash = new Map<string, ArrayBuffer>();
const bufByRunId = new Map<string, ArrayBuffer>();
const hashByRunId = new Map<string, string>();
const corruptedHashes = new Set<string>();
const verifyingHashes = new Set<string>();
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

function saveToWebStorage(
  storage: Storage | undefined,
  cacheKey: string,
  fileHash: string,
  buf: ArrayBuffer,
  maxBytes: number,
) {
  try {
    if (!storage || !fileHash || buf.byteLength > maxBytes) return;
    const raw = storage.getItem(cacheKey);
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
      storage.setItem(cacheKey, JSON.stringify(parsed));
    }
  } catch {
    /* ignore storage quota errors */
  }
}

function saveVerifiedBufferToStorage(fileHash: string, buf: ArrayBuffer) {
  if (typeof sessionStorage !== 'undefined') {
    saveToWebStorage(sessionStorage, SESSION_CACHE_KEY, fileHash, buf, MAX_SESSION_FILE_BYTES);
  }
  if (typeof localStorage !== 'undefined') {
    saveToWebStorage(localStorage, LOCAL_CACHE_KEY, fileHash, buf, MAX_LOCAL_FILE_BYTES);
  }
}

function removeFromWebStorage(storage: Storage | undefined, cacheKey: string, fileHash: string) {
  try {
    if (!storage || !fileHash) return;
    const raw = storage.getItem(cacheKey);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (parsed && fileHash in parsed) {
      delete parsed[fileHash];
      storage.setItem(cacheKey, JSON.stringify(parsed));
    }
  } catch {
    /* ignore */
  }
}

function readFromWebStorage(storage: Storage | undefined, cacheKey: string, fileHash: string): ArrayBuffer | null {
  try {
    if (!storage || !fileHash) return null;
    const raw = storage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, string>;
    const b64 = parsed?.[fileHash];
    if (!b64) return null;
    const ab = base64ToArrayBuffer(b64);
    if (!ab || ab.byteLength < 5) return null;
    const head = new TextDecoder().decode(ab.slice(0, 5));
    if (head !== '%PDF-') return null;
    return ab;
  } catch {
    return null;
  }
}

function verifyRestoredBufferIntegrity(expectedHash: string, buf: ArrayBuffer) {
  if (verifyingHashes.has(expectedHash)) return;
  verifyingHashes.add(expectedHash);
  void sha256(buf)
    .then((actualHash) => {
      verifyingHashes.delete(expectedHash);
      if (actualHash !== expectedHash) {
        corruptedHashes.add(expectedHash);
        bufByHash.delete(expectedHash);
        for (const [rId, h] of hashByRunId.entries()) {
          if (h === expectedHash) {
            bufByRunId.delete(rId);
            hashByRunId.delete(rId);
          }
        }
        if (typeof sessionStorage !== 'undefined') {
          removeFromWebStorage(sessionStorage, SESSION_CACHE_KEY, expectedHash);
        }
        if (typeof localStorage !== 'undefined') {
          removeFromWebStorage(localStorage, LOCAL_CACHE_KEY, expectedHash);
        }
        emit();
      }
    })
    .catch(() => {
      verifyingHashes.delete(expectedHash);
    });
}

function restoreBufferFromStorage(fileHash: string): ArrayBuffer | null {
  if (!fileHash || corruptedHashes.has(fileHash)) return null;
  const fromSession =
    typeof sessionStorage !== 'undefined' ? readFromWebStorage(sessionStorage, SESSION_CACHE_KEY, fileHash) : null;
  const fromLocal =
    !fromSession && typeof localStorage !== 'undefined'
      ? readFromWebStorage(localStorage, LOCAL_CACHE_KEY, fileHash)
      : null;
  const ab = fromSession ?? fromLocal;
  if (!ab) return null;
  bufByHash.set(fileHash, ab);
  verifyRestoredBufferIntegrity(fileHash, ab);
  return ab;
}

export const pdfStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getVersion: () => snapshotVersion,

  /**
   * Registers a PDF File/Blob for a runId and/or SHA-256 hash after verifying its `%PDF-` header
   * and computing its cryptographic SHA-256 digest.
   * Never associates bytes with a `fileHash` unless the actual SHA-256 digest matches `opts.fileHash`.
   */
  async registerFile(file: File | Blob, opts: { runId?: string; fileHash?: string }): Promise<ArrayBuffer | null> {
    let buf: ArrayBuffer | null = null;
    let actualHash = '';
    try {
      buf = await file.arrayBuffer();
      if (buf.byteLength === 0) return null;
      const head = new TextDecoder().decode(buf.slice(0, 5));
      if (head !== '%PDF-') return null;
      actualHash = await sha256(buf);
    } catch {
      return null;
    }

    // Strict historical hash guard: never store bytes under a mismatched SHA-256 fingerprint
    if (opts.fileHash && opts.fileHash !== actualHash) {
      return null;
    }

    corruptedHashes.delete(actualHash);
    if (opts.runId) {
      bufByRunId.set(opts.runId, buf);
      hashByRunId.set(opts.runId, actualHash);
    }
    bufByHash.set(actualHash, buf);
    saveVerifiedBufferToStorage(actualHash, buf);
    emit();
    return buf;
  },

  /**
   * Resolves the original verified PDF ArrayBuffer for a Run if available in memory or browser storage.
   * Never fabricates or silently substitutes a newly generated sample PDF when original bytes are missing.
   */
  getBufferForRun(run: Run | null | undefined): ArrayBuffer | null {
    if (!run) return null;

    if (bufByRunId.has(run.id)) {
      const recordedHashForRun = hashByRunId.get(run.id);
      if (!run.fileHash || !recordedHashForRun || recordedHashForRun === run.fileHash) {
        return bufByRunId.get(run.id)!;
      }
      // Run's fileHash does not match the cached runId buffer — evict stale runId entry
      bufByRunId.delete(run.id);
      hashByRunId.delete(run.id);
    }

    if (run.fileHash && !corruptedHashes.has(run.fileHash)) {
      if (bufByHash.has(run.fileHash)) {
        const b = bufByHash.get(run.fileHash)!;
        bufByRunId.set(run.id, b);
        hashByRunId.set(run.id, run.fileHash);
        return b;
      }
      const restored = restoreBufferFromStorage(run.fileHash);
      if (restored) {
        bufByRunId.set(run.id, restored);
        hashByRunId.set(run.id, run.fileHash);
        return restored;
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

  /** Clears only in-memory buffers (simulates a browser page reload while keeping sessionStorage/localStorage). */
  clearMemoryCache() {
    bufByHash.clear();
    bufByRunId.clear();
    hashByRunId.clear();
    emit();
  },

  /** Evicts a run's original PDF from both memory and browser storage caches. */
  evictRunBuffer(runId?: string, fileHash?: string) {
    if (runId) {
      bufByRunId.delete(runId);
      hashByRunId.delete(runId);
    }
    if (fileHash) {
      bufByHash.delete(fileHash);
      if (typeof sessionStorage !== 'undefined') {
        removeFromWebStorage(sessionStorage, SESSION_CACHE_KEY, fileHash);
      }
      if (typeof localStorage !== 'undefined') {
        removeFromWebStorage(localStorage, LOCAL_CACHE_KEY, fileHash);
      }
    }
    emit();
  },

  /** Clears all PDF buffers from memory, sessionStorage, and localStorage. */
  clearAll() {
    bufByHash.clear();
    bufByRunId.clear();
    hashByRunId.clear();
    corruptedHashes.clear();
    verifyingHashes.clear();
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(SESSION_CACHE_KEY);
      }
    } catch {
      /* ignore */
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(LOCAL_CACHE_KEY);
      }
    } catch {
      /* ignore */
    }
    emit();
  },
};

export function usePdfBuffer(run: Run | null | undefined): ArrayBuffer | null {
  useSyncExternalStore(pdfStore.subscribe, pdfStore.getVersion);
  return pdfStore.getBufferForRun(run);
}
