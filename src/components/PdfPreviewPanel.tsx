import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Download,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Upload,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Run } from '../lib/types';
import { SAMPLES } from '../lib/samples';
import { pdfStore, usePdfBuffer } from '../lib/pdfStore';
import { cn } from './ui';

let workerConfigured = false;
function ensurePdfWorker() {
  if (workerConfigured) return;
  workerConfigured = true;
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  } catch {
    // Fallback handled automatically by pdf.js
  }
}

export function dispatchPdfPageJump(page: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zamp:jump-pdf-page', { detail: { page } }));
  }
}

export function PdfPreviewPanel({
  run,
  heightClass = 'h-[560px]',
}: {
  run: Run;
  heightClass?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reattachInputRef = useRef<HTMLInputElement | null>(null);

  const storedBuffer = usePdfBuffer(run);
  const [fallbackBuffer, setFallbackBuffer] = useState<ArrayBuffer | null>(null);
  const [numPages, setNumPages] = useState<number>(run.extracted?.pageCount || 1);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1.0);
  const [loading, setLoading] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [reattachMessage, setReattachMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  const pdfBuffer = storedBuffer ?? fallbackBuffer;
  const pdfSourceKind: 'original' | 'regenerated-sample' | 'missing' = storedBuffer
    ? 'original'
    : fallbackBuffer
      ? 'regenerated-sample'
      : 'missing';

  // Measure container width so PDF scales cleanly at every desktop & mobile viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) setContainerWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Listen for page jump events triggered by clicking [p.N] in ExtractedPanel
  useEffect(() => {
    const onJump = (ev: Event) => {
      const custom = ev as CustomEvent<{ page?: number }>;
      const target = custom.detail?.page;
      if (typeof target === 'number' && target >= 1) {
        setPageNumber((prev) => Math.max(1, Math.min(numPages || 1, target || prev)));
      }
    };
    window.addEventListener('zamp:jump-pdf-page', onJump);
    return () => window.removeEventListener('zamp:jump-pdf-page', onJump);
  }, [numPages]);

  // Reset per-run transient state when switching runs
  useEffect(() => {
    setFallbackBuffer(null);
    setRenderError(null);
    setReattachMessage(null);
    setPageNumber(1);
    setNumPages(run.extracted?.pageCount || 1);
  }, [run.id, run.fileHash, run.extracted?.pageCount]);

  // Render active page to canvas
  useEffect(() => {
    if (!pdfBuffer) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let renderTask: { cancel?: () => void; promise: Promise<unknown> } | null = null;
    let loadingTask: { destroy?: () => Promise<void>; promise: Promise<pdfjsLib.PDFDocumentProxy> } | null = null;

    async function renderPage() {
      setLoading(true);
      setRenderError(null);
      try {
        ensurePdfWorker();
        const copy = pdfBuffer!.slice(0);
        const data = new Uint8Array(copy);

        let pdf: pdfjsLib.PDFDocumentProxy;
        try {
          loadingTask = pdfjsLib.getDocument({ data });
          pdf = await loadingTask.promise;
        } catch {
          loadingTask = pdfjsLib.getDocument({ data, disableAutoFetch: true });
          pdf = await loadingTask.promise;
        }

        if (cancelled) return;
        setNumPages(pdf.numPages);
        const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
        const page = await pdf.getPage(safePage);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth =
          containerWidth > 48
            ? containerWidth - 28
            : containerRef.current
              ? Math.max(240, containerRef.current.clientWidth - 28)
              : 540;
        const fitScale = Math.min(1.4, availableWidth / baseViewport.width);
        const finalScale = Math.max(0.55, fitScale * zoom);
        const viewport = page.getViewport({ scale: finalScale });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        await renderTask.promise;
        if (!cancelled) {
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Unable to render PDF preview');
          setLoading(false);
        }
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // Ignore
      }
      try {
        loadingTask?.destroy?.();
      } catch {
        // Ignore
      }
    };
  }, [pdfBuffer, pageNumber, zoom, containerWidth]);

  const handleDownload = () => {
    if (!pdfBuffer || pdfSourceKind === 'missing') return;
    const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      pdfSourceKind === 'regenerated-sample'
        ? `illustrative_${run.fileName || 'sample.pdf'}`
        : run.fileName || 'invoice.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleReattachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReattachMessage(null);
    const res = await pdfStore.reattachVerifiedPdf(run, file);
    if (res.ok) {
      setFallbackBuffer(null);
      setReattachMessage({
        ok: true,
        text: 'Original PDF verified against recorded SHA-256 fingerprint and restored.',
      });
    } else {
      setReattachMessage({
        ok: false,
        text: res.error || 'Failed to verify PDF against recorded SHA-256 fingerprint.',
      });
    }
  };

  const handleLoadIllustrativeSample = async () => {
    if (!run.sampleId) return;
    const sample = SAMPLES.find((s) => s.id === run.sampleId);
    if (!sample) return;
    try {
      const blob = sample.build();
      const buf = await blob.arrayBuffer();
      setFallbackBuffer(buf);
      setReattachMessage({
        ok: true,
        text: 'Showing newly generated illustrative sample PDF (not the original historical file bytes).',
      });
    } catch {
      setReattachMessage({
        ok: false,
        text: 'Could not generate illustrative sample PDF.',
      });
    }
  };

  const rawTextAlternative =
    run.extracted?.rawText?.trim() ||
    (run.extracted?.pageCount
      ? 'Image-only PDF document with no machine-readable text layer.'
      : 'No extracted text available for this document.');

  return (
    <div className="flex flex-col rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
      {/* Compact Document Viewer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#DDE1DB] bg-[#F9F9F6]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-[#214E50] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-semibold text-[#202725] truncate max-w-[180px] sm:max-w-[230px]">
                {run.fileName}
              </span>
              {pdfSourceKind === 'original' && run.fileHash && (
                <span
                  title={`SHA-256: ${run.fileHash}`}
                  className="inline-flex items-center gap-1 rounded-[4px] bg-[#EDF5F0] px-1.5 py-0.5 text-xs font-medium text-[#1B5E3A] border border-[#B8D8C5]"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>SHA-256 verified</span>
                </span>
              )}
              {pdfSourceKind === 'regenerated-sample' && (
                <span className="inline-flex items-center gap-1 rounded-[4px] bg-[#FBF5E9] px-1.5 py-0.5 text-xs font-medium text-[#8A5300] border border-[#E6C88A]">
                  <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Illustrative copy</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {numPages > 1 && (
            <div className="inline-flex items-center rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] px-1 py-0.5 text-xs font-mono text-[#202725]">
              <button
                type="button"
                onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                disabled={pageNumber <= 1}
                aria-label="Previous PDF page"
                className="p-0.5 hover:bg-[#F5F5F1] rounded disabled:opacity-35"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 tabular-nums">
                p.{pageNumber}/{numPages}
              </span>
              <button
                type="button"
                onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                disabled={pageNumber >= numPages}
                aria-label="Next PDF page"
                className="p-0.5 hover:bg-[#F5F5F1] rounded disabled:opacity-35"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="inline-flex items-center rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] px-1 py-0.5 text-xs font-mono text-[#202725]">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.15).toFixed(2)))}
              aria-label="Zoom out PDF"
              className="p-0.5 hover:bg-[#F5F5F1] rounded"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1.0)}
              aria-label="Reset PDF zoom to 100%"
              className="px-1.5 hover:bg-[#F5F5F1] rounded tabular-nums"
              title="Reset zoom to 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.75, +(z + 0.15).toFixed(2)))}
              aria-label="Zoom in PDF"
              className="p-0.5 hover:bg-[#F5F5F1] rounded"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {pdfBuffer && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] hover:bg-[#F5F5F1] px-2.5 py-1 text-xs font-medium text-[#202725] transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
              <span>Download</span>
            </button>
          )}
        </div>
      </div>

      {reattachMessage && (
        <div
          role={reattachMessage.ok ? 'status' : 'alert'}
          className={cn(
            'px-3 py-2 text-xs border-b flex items-center justify-between gap-2',
            reattachMessage.ok
              ? 'bg-[#EDF5F0] border-[#B8D8C5] text-[#1B5E3A]'
              : 'bg-[#FDF0F0] border-[#E8B8B8] text-[#992626]',
          )}
        >
          <span>{reattachMessage.text}</span>
          <button
            type="button"
            onClick={() => setReattachMessage(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Document Canvas Frame */}
      <div
        ref={containerRef}
        className={cn(
          'relative flex items-start justify-center overflow-auto p-3 sm:p-4 bg-[#EAECE6]',
          heightClass,
        )}
      >
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#EAECE6]/85 z-10">
            <div className="text-xs font-mono text-[#202725] bg-[#FFFFFF] px-3 py-2 rounded-[5px] border border-[#DDE1DB]">
              Rendering document page {pageNumber}…
            </div>
          </div>
        )}

        {pdfBuffer && !renderError ? (
          <div className="my-auto flex flex-col items-center">
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`Rendered page ${pageNumber} of ${numPages} for invoice PDF ${run.fileName}`}
              className="bg-[#FFFFFF] border border-[#C5CBC3]"
            />
          </div>
        ) : (
          <div className="my-auto max-w-md text-center p-5 rounded-[6px] bg-[#FFFFFF] border border-[#DDE1DB] text-[#202725]">
            <AlertCircle className="w-7 h-7 text-[#8A5300] mx-auto mb-2" aria-hidden="true" />
            <div className="text-sm font-semibold text-[#202725]">
              {renderError ? 'PDF Preview Unavailable' : 'Original Source PDF Not in Browser Cache'}
            </div>
            <p className="text-xs text-[#59625D] mt-1.5 leading-relaxed">
              {renderError
                ? renderError
                : 'This historical run’s raw PDF bytes are not currently cached in browser storage. Extracted fields, stage logs, and SHA-256 fingerprint remain intact.'}
            </p>
            {run.fileHash && (
              <div className="mt-2.5 rounded-[5px] bg-[#F9F9F6] border border-[#DDE1DB] px-2.5 py-1.5 text-left font-mono text-xs text-[#59625D] break-all">
                <span className="font-semibold text-[#202725]">Recorded SHA-256:</span> {run.fileHash}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <input
                ref={reattachInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleReattachFile}
                className="hidden"
              />
              {run.fileHash && (
                <button
                  type="button"
                  onClick={() => reattachInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-[5px] bg-[#214E50] hover:bg-[#183B3D] text-white text-xs font-semibold px-3 py-1.5 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reattach &amp; Verify Original PDF</span>
                </button>
              )}
              {run.sampleId && (
                <button
                  type="button"
                  onClick={handleLoadIllustrativeSample}
                  className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] hover:bg-[#F5F5F1] text-[#202725] text-xs font-semibold px-3 py-1.5 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5 text-[#59625D]" aria-hidden="true" />
                  <span>Generate Illustrative Sample Copy</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Accessible Text Alternative & Metadata Bar */}
      <div className="border-t border-[#DDE1DB] bg-[#F9F9F6] px-3 py-2 text-xs text-[#59625D]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono">
            {(run.fileSize / 1024).toFixed(1)} KB · {numPages} page{numPages === 1 ? '' : 's'}
            {run.fileHash ? ` · SHA-256 ${run.fileHash.slice(0, 12)}…` : ''}
          </span>
          <details className="group">
            <summary className="cursor-pointer font-medium text-[#214E50] hover:underline select-none">
              Accessible text layer
            </summary>
            <pre className="mt-2 max-h-40 w-full overflow-auto rounded-[5px] border border-[#DDE1DB] bg-[#FFFFFF] p-2.5 font-mono text-xs text-[#202725] whitespace-pre-wrap break-words">
              {rawTextAlternative}
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
