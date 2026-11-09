import { CheckCircle2, Download, FileWarning, Loader2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getPdfjs } from '../lib/extract';
import { pdfStore, usePdfBuffer } from '../lib/pdfStore';
import type { Run } from '../lib/types';

export function PdfPreviewPanel({ run, heightClass = 'h-[520px]' }: { run: Run; heightClass?: string }) {
  const pdfBuffer = usePdfBuffer(run);
  const fileRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState<number>(0);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [reattachError, setReattachError] = useState<string | null>(null);
  const [reattachSuccess, setReattachSuccess] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const host = containerRef.current;
    if (!pdfBuffer || !host) {
      setPageCount(0);
      setRenderError(null);
      return;
    }

    async function renderPages() {
      setRendering(true);
      setRenderError(null);
      try {
        const pdfjs = await getPdfjs();
        const copy = pdfBuffer!.slice(0);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(copy), verbosity: 0 }).promise;
        if (cancelled || !containerRef.current) return;
        setPageCount(doc.numPages);
        containerRef.current.innerHTML = '';

        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p);
          if (cancelled || !containerRef.current) return;
          const viewport = page.getViewport({ scale: 1.35 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.className = 'mx-auto w-full max-w-[680px] rounded-xs border border-slate-200/90 bg-white shadow-2xs';
          canvas.setAttribute('aria-label', `${run.fileName} — Page ${p} of ${doc.numPages}`);
          containerRef.current.appendChild(canvas);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport, canvas } as unknown as Parameters<typeof page.render>[0]).promise;
          }
        }
        await doc.destroy();
      } catch (e) {
        if (!cancelled) {
          setRenderError((e as Error).message || 'Could not render PDF pages.');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    }

    void renderPages();
    return () => {
      cancelled = true;
    };
  }, [pdfBuffer, run.fileName]);

  const handleDownloadPdf = () => {
    if (!pdfBuffer) return;
    const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = run.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  if (pdfBuffer) {
    return (
      <div className="space-y-2">
        {reattachSuccess && (
          <div className="flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>SHA-256 fingerprint verified ({run.fileHash.slice(0, 12)}…). Original PDF preview restored.</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 rounded-t-md border border-b-0 border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs text-slate-600">
          <div className="flex items-center gap-2 truncate">
            <span className="font-medium text-slate-800 truncate">{run.fileName}</span>
            {pageCount > 0 && (
              <span className="font-mono text-[11px] text-slate-500">
                · {pageCount} page{pageCount === 1 ? '' : 's'}
              </span>
            )}
            {rendering && <Loader2 className="h-3 w-3 animate-spin text-blue-600" />}
          </div>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3 w-3" /> Download PDF
          </button>
        </div>
        <div
          ref={containerRef}
          className={`${heightClass} overflow-y-auto rounded-b-md border border-slate-200 bg-slate-100/60 p-3 space-y-3`}
        />
        {renderError && (
          <div className="text-xs text-amber-700">{renderError}</div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`${heightClass} flex flex-col items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50/80 p-6 text-center`}
    >
      <FileWarning className="h-7 w-7 text-slate-400" />
      <h4 className="mt-2.5 text-sm font-semibold text-slate-900">Source PDF Binary Unavailable</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
        {run.fileHash
          ? 'The extracted audit record is persisted in browser storage, but the original PDF binary is no longer in memory after a session reload. Reattach the matching PDF file below to verify its SHA-256 hash and view the document.'
          : 'This file failed ingestion before a valid PDF binary could be fingerprinted.'}
      </p>

      {run.fileHash && (
        <div className="mt-3 rounded-xs border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-600">
          Expected SHA-256: {run.fileHash.slice(0, 20)}…{run.fileHash.slice(-8)}
        </div>
      )}

      {run.fileHash && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => {
              setReattachError(null);
              fileRef.current?.click();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" /> Reattach &amp; Verify PDF
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf"
            aria-label={`Reattach PDF for ${run.fileName}`}
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const res = await pdfStore.reattachVerifiedPdf(run, f);
              if (!res.ok) {
                setReattachError(res.error ?? 'Failed to verify PDF.');
                setReattachSuccess(false);
              } else {
                setReattachError(null);
                setReattachSuccess(true);
              }
            }}
          />
        </div>
      )}

      {reattachError && (
        <div role="alert" className="mt-3 max-w-md text-xs font-medium text-rose-700">
          {reattachError}
        </div>
      )}
    </div>
  );
}
