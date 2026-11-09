import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FileWarning,
  Loader2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { destroyPdfLoadingTask, getPdfjs } from '../lib/extract';
import { pdfStore, usePdfBuffer } from '../lib/pdfStore';
import { SAMPLES } from '../lib/samples';
import type { Run } from '../lib/types';

const ZOOM_STEPS = [0.75, 1.0, 1.25, 1.5] as const;

export function PdfPreviewPanel({ run, heightClass = 'h-[520px]' }: { run: Run; heightClass?: string }) {
  const originalBuffer = usePdfBuffer(run);
  const [illustrativeBuffer, setIllustrativeBuffer] = useState<ArrayBuffer | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState<number>(0);
  const [activePage, setActivePage] = useState<number>(1);
  const [zoomIdx, setZoomIdx] = useState<number>(1); // default 1.0 (100%)
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [reattachError, setReattachError] = useState<string | null>(null);
  const [reattachSuccess, setReattachSuccess] = useState(false);

  // Reset illustrative preview whenever switching to a different run or when original buffer is restored
  useEffect(() => {
    setIllustrativeBuffer(null);
    setActivePage(1);
    setReattachError(null);
    setReattachSuccess(false);
  }, [run.id, Boolean(originalBuffer)]);

  const activeBuffer = originalBuffer ?? illustrativeBuffer;
  const isIllustrativeSample = !originalBuffer && Boolean(illustrativeBuffer);
  const zoomFactor = ZOOM_STEPS[zoomIdx] ?? 1.0;
  const matchedSample = run.sampleId ? SAMPLES.find((s) => s.id === run.sampleId) : undefined;

  useEffect(() => {
    let cancelled = false;
    const host = containerRef.current;
    if (!activeBuffer || !host) {
      setPageCount(0);
      setRenderError(null);
      return;
    }

    async function renderPages() {
      setRendering(true);
      setRenderError(null);
      let loadingTask: { promise: Promise<unknown>; destroy?: () => Promise<void> } | null = null;
      let doc: unknown = null;

      try {
        const pdfjs = await getPdfjs();
        const copy = activeBuffer!.slice(0);
        const task = pdfjs.getDocument({
          data: new Uint8Array(copy),
          verbosity: 0,
        });
        loadingTask = task;
        const loadedDoc = await task.promise;
        doc = loadedDoc;
        if (cancelled || !containerRef.current) return;
        setPageCount(loadedDoc.numPages);
        containerRef.current.innerHTML = '';

        for (let p = 1; p <= loadedDoc.numPages; p++) {
          const page = await loadedDoc.getPage(p);
          if (cancelled || !containerRef.current) return;
          const viewport = page.getViewport({ scale: 1.35 * zoomFactor });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.dataset.pageNumber = String(p);
          canvas.style.maxWidth = `${Math.round(680 * zoomFactor)}px`;
          canvas.className = 'mx-auto w-full rounded-xs border border-slate-200/90 bg-white shadow-2xs';
          canvas.setAttribute(
            'aria-label',
            `${run.fileName}${isIllustrativeSample ? ' (Newly generated sample illustration)' : ''} — Page ${p} of ${loadedDoc.numPages}`,
          );
          containerRef.current.appendChild(canvas);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport, canvas } as unknown as Parameters<typeof page.render>[0]).promise;
          }
        }
      } catch (e) {
        if (!cancelled) {
          setRenderError((e as Error).message || 'Could not render PDF pages.');
        }
      } finally {
        await destroyPdfLoadingTask(doc, loadingTask);
        if (!cancelled) setRendering(false);
      }
    }

    void renderPages();
    return () => {
      cancelled = true;
    };
  }, [activeBuffer, run.fileName, zoomFactor, isIllustrativeSample]);

  const jumpToPage = (targetPage: number) => {
    const clamped = Math.max(1, Math.min(pageCount || 1, targetPage));
    setActivePage(clamped);
    const canvas = containerRef.current?.querySelector(`canvas[data-page-number="${clamped}"]`);
    if (canvas && typeof canvas.scrollIntoView === 'function') {
      canvas.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleDownloadPdf = () => {
    if (!activeBuffer) return;
    const blob = new Blob([activeBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isIllustrativeSample ? `regenerated_sample_${run.fileName}` : run.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const handleGenerateFreshSampleIllustration = async () => {
    if (!matchedSample) return;
    try {
      const ab = await matchedSample.build(run.startedAt).arrayBuffer();
      setIllustrativeBuffer(ab);
    } catch {
      setRenderError('Could not generate illustrative sample preview.');
    }
  };

  const rawTextLines = run.extracted?.rawText
    ? run.extracted.rawText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  if (activeBuffer) {
    return (
      <div className="space-y-2">
        {reattachSuccess && (
          <div
            role="status"
            className="flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>SHA-256 fingerprint verified ({run.fileHash.slice(0, 12)}…). Original PDF preview restored.</span>
          </div>
        )}

        {isIllustrativeSample && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <span className="font-semibold">Newly generated sample — NOT the original processed file: </span>
                <span>
                  The original cached PDF bytes were unavailable, so this preview was freshly generated for illustration and is not stored under the historical SHA-256 hash ({run.fileHash.slice(0, 12)}…).
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIllustrativeBuffer(null)}
              className="rounded-xs border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              Close sample preview
            </button>
          </div>
        )}

        {/* Toolbar: Filename, Page Count, Zoom & Page Controls, Download */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-md border border-b-0 border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs text-slate-600">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-slate-800 truncate">{run.fileName}</span>
            {isIllustrativeSample ? (
              <span className="rounded-xs border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-900 shrink-0">
                Newly generated sample
              </span>
            ) : (
              <span className="rounded-xs border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-800 shrink-0">
                Original SHA-256 verified
              </span>
            )}
            {pageCount > 0 && (
              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                · {pageCount} page{pageCount === 1 ? '' : 's'}
              </span>
            )}
            {rendering && <Loader2 className="h-3 w-3 animate-spin text-blue-600 shrink-0" aria-label="Rendering PDF" />}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {pageCount > 1 && (
              <div className="inline-flex items-center rounded-xs border border-slate-200 bg-white px-1 py-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={activePage <= 1}
                  onClick={() => jumpToPage(activePage - 1)}
                  aria-label="Previous PDF page"
                  className="px-1 text-slate-600 hover:text-slate-900 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3 w-3" />
                </button>
                <span className="px-1.5 font-mono tabular-nums text-slate-700">
                  p.{activePage}/{pageCount}
                </span>
                <button
                  type="button"
                  disabled={activePage >= pageCount}
                  onClick={() => jumpToPage(activePage + 1)}
                  aria-label="Next PDF page"
                  className="px-1 text-slate-600 hover:text-slate-900 disabled:opacity-40"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}

            <div
              role="group"
              aria-label="PDF zoom controls"
              className="inline-flex items-center rounded-xs border border-slate-200 bg-white px-1 py-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={zoomIdx <= 0}
                onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
                aria-label="Zoom out PDF"
                title="Zoom out"
                className="px-1 text-slate-600 hover:text-slate-900 disabled:opacity-40"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <span className="px-1.5 font-mono tabular-nums text-slate-700">
                {Math.round(zoomFactor * 100)}%
              </span>
              <button
                type="button"
                disabled={zoomIdx >= ZOOM_STEPS.length - 1}
                onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                aria-label="Zoom in PDF"
                title="Zoom in"
                className="px-1 text-slate-600 hover:text-slate-900 disabled:opacity-40"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1 rounded-xs border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>{isIllustrativeSample ? 'Download Sample' : 'Download PDF'}</span>
            </button>
          </div>
        </div>

        <div
          ref={containerRef}
          className={`${heightClass} overflow-auto rounded-b-md border border-slate-200 bg-slate-100/60 p-3 space-y-3`}
        />

        {renderError && (
          <div role="alert" className="text-xs text-amber-700">
            {renderError}
          </div>
        )}

        {/* Accessible Text Alternative to Canvas-Only PDF Preview (WCAG 1.1.1 / Keyboard & Screen-Reader Support) */}
        <details className="rounded-md border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900 select-none flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>
              Accessible Text Alternative ({rawTextLines.length > 0 ? `${rawTextLines.length} extracted text lines` : 'No readable text layer'})
            </span>
          </summary>
          <div className="mt-2 border-t border-slate-200/80 pt-2">
            {rawTextLines.length > 0 ? (
              <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xs bg-white p-2.5 font-mono text-[11px] leading-relaxed text-slate-700 border border-slate-200/80">
                {rawTextLines.join('\n')}
              </pre>
            ) : (
              <p className="text-xs text-slate-600">
                Not enough readable text was found in this PDF. Inspect the visual document canvas above and enter the required invoice fields in the manual entry form.
              </p>
            )}
          </div>
        </details>
      </div>
    );
  }

  return (
    <div
      className={`${heightClass} flex flex-col items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50/80 p-6 text-center`}
    >
      <FileWarning className="h-7 w-7 text-slate-400" aria-hidden="true" />
      <h4 className="mt-2.5 text-sm font-semibold text-slate-900">Original PDF unavailable</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
        {run.fileHash
          ? 'The extracted audit record is stored in browser storage, but the original processed PDF bytes are no longer in the browser cache. Reattach the matching PDF file below to verify its SHA-256 fingerprint, or view a newly generated sample illustration.'
          : 'This file failed ingestion before a valid PDF binary could be fingerprinted.'}
      </p>

      {run.fileHash && (
        <div className="mt-3 rounded-xs border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-600">
          Recorded SHA-256: {run.fileHash.slice(0, 20)}…{run.fileHash.slice(-8)}
        </div>
      )}

      {run.fileHash && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              setReattachError(null);
              fileRef.current?.click();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reattach &amp; Verify Original PDF</span>
          </button>

          {matchedSample && (
            <button
              type="button"
              onClick={handleGenerateFreshSampleIllustration}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100"
            >
              <span>View newly generated sample (not original file)</span>
            </button>
          )}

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
