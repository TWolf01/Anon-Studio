import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Cpu,
  Eye,
  ImagePlus,
  Layers,
  Loader2,
  MousePointerClick,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { renderRedactedImage } from '../core/image/canvasRenderer';
import {
  findCoveringActiveFinding,
  findOcrPhraseMatches,
  type ReconstructedOcrText,
} from '../core/image/ocrPiiAligner';
import {
  SAMPLE_IMAGES,
  type ImageDocumentMeta,
  type ImageFinding,
  type ImageRect,
  type ImageRedactionConfig,
  type ImageSampleInfo,
  type ImageScanState,
  type ImageViewMode,
} from '../core/image/types';
import type { ModelState } from '../state/useAnonymizerStore';

interface ImageWorkspaceProps {
  sourceBitmap: ImageBitmap | null;
  meta: ImageDocumentMeta | null;
  viewMode: ImageViewMode;
  onChangeViewMode: (mode: ImageViewMode) => void;
  findings: ImageFinding[];
  ocrIndex: ReconstructedOcrText;
  ocrSearchQuery: string;
  propagatePrompt: { term: string; remainingCount: number } | null;
  onDismissPropagatePrompt: () => void;
  config: ImageRedactionConfig;
  selectedFindingId: string | null;
  onSelectFinding: (id: string | null) => void;
  onAddManualRect: (rect: ImageRect) => void;
  onRedactOcrWord: (wordIndex: number) => void;
  onRedactOcrPhrase: (query: string) => void;
  onDropFile: (file: File) => void;
  onLoadSample: (sample: ImageSampleInfo) => void;
  scanState: ImageScanState;
  modelState: ModelState;
  notice: string | null;
  onClearNotice: () => void;
  onOpenModelModal: () => void;
}

function colorForFinding(finding: ImageFinding): {
  stroke: string;
  fill: string;
  tagBg: string;
} {
  if (finding.status === 'dismissed') {
    return {
      stroke: '#94a3b8',
      fill: 'rgba(148, 163, 184, 0.08)',
      tagBg: '#64748b',
    };
  }
  if (finding.kind === 'face') {
    return {
      stroke: '#6366f1',
      fill: 'rgba(99, 102, 241, 0.14)',
      tagBg: '#4f46e5',
    };
  }
  if (finding.kind === 'manual') {
    return {
      stroke: '#ec4899',
      fill: 'rgba(236, 72, 153, 0.14)',
      tagBg: '#db2777',
    };
  }
  if (finding.kind === 'ocr-text') {
    return {
      stroke: '#f59e0b',
      fill: 'rgba(245, 158, 11, 0.14)',
      tagBg: '#d97706',
    };
  }
  return {
    stroke: '#10b981',
    fill: 'rgba(16, 185, 129, 0.14)',
    tagBg: '#059669',
  };
}

export function ImageWorkspace({
  sourceBitmap,
  meta,
  viewMode,
  onChangeViewMode,
  findings,
  ocrIndex,
  ocrSearchQuery,
  propagatePrompt,
  onDismissPropagatePrompt,
  config,
  selectedFindingId,
  onSelectFinding,
  onAddManualRect,
  onRedactOcrWord,
  onRedactOcrPhrase,
  onDropFile,
  onLoadSample,
  scanState,
  modelState,
  notice,
  onClearNotice,
  onOpenModelModal,
}: ImageWorkspaceProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isDragOver, setIsDragOver] = useState(false);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);
  const [hoveredOcrWordIdx, setHoveredOcrWordIdx] = useState<number | null>(null);

  const safeOcrIndex: ReconstructedOcrText =
    ocrIndex && Array.isArray(ocrIndex.words) ? ocrIndex : { text: '', words: [] };
  const safeSearchQuery = typeof ocrSearchQuery === 'string' ? ocrSearchQuery : '';

  // Live preview highlights on the canvas when searching OCR text in the sidebar
  const searchPreviewMatches = useMemo(() => {
    if (!meta || safeSearchQuery.trim().length < 2) return [];
    return findOcrPhraseMatches(
      safeOcrIndex,
      safeSearchQuery,
      meta.width,
      meta.height,
      findings
    );
  }, [findings, meta, safeOcrIndex, safeSearchQuery]);

  // Render canvas whenever source, findings, config, or viewMode changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceBitmap || !meta) return;

    canvas.width = meta.width;
    canvas.height = meta.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (viewMode === 'redacted') {
      renderRedactedImage(ctx, sourceBitmap, meta.width, meta.height, findings, config);
    } else {
      ctx.clearRect(0, 0, meta.width, meta.height);
      ctx.drawImage(sourceBitmap, 0, 0, meta.width, meta.height);
    }
  }, [config, findings, meta, sourceBitmap, viewMode]);

  // Support Ctrl+V image pasting
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            onDropFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [onDropFile]);

  const clientToImageCoords = (clientX: number, clientY: number) => {
    const svg = overlayRef.current;
    if (!svg || !meta) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(
      0,
      Math.min(meta.width, ((clientX - rect.left) / rect.width) * meta.width)
    );
    const y = Math.max(
      0,
      Math.min(meta.height, ((clientY - rect.top) / rect.height) * meta.height)
    );
    return { x, y };
  };

  const findUnredactedOcrWordAt = (pt: { x: number; y: number }): number | null => {
    const pad = 4;
    for (let i = 0; i < safeOcrIndex.words.length; i++) {
      const w = safeOcrIndex.words[i];
      if (
        pt.x >= w.bbox.x - pad &&
        pt.x <= w.bbox.x + w.bbox.width + pad &&
        pt.y >= w.bbox.y - pad &&
        pt.y <= w.bbox.y + w.bbox.height + pad
      ) {
        if (!findCoveringActiveFinding(w, findings)) {
          return i;
        }
      }
    }
    return null;
  };

  const findExistingFindingAt = (pt: { x: number; y: number }): ImageFinding | undefined => {
    return [...findings]
      .sort((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height)
      .find(
        (f) =>
          pt.x >= f.rect.x &&
          pt.x <= f.rect.x + f.rect.width &&
          pt.y >= f.rect.y &&
          pt.y <= f.rect.y + f.rect.height
      );
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !meta) return;
    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawStart(pt);
    setDrawCurrent(pt);
    setHoveredOcrWordIdx(null);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    if (drawStart) {
      setDrawCurrent(pt);
      return;
    }
    // Snap hover indicator to unredacted OCR words when not hovering an active finding
    const hitFinding = findExistingFindingAt(pt);
    if (hitFinding && hitFinding.status === 'active') {
      if (hoveredOcrWordIdx !== null) setHoveredOcrWordIdx(null);
      return;
    }
    const wordIdx = findUnredactedOcrWordAt(pt);
    if (wordIdx !== hoveredOcrWordIdx) {
      setHoveredOcrWordIdx(wordIdx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawStart || !drawCurrent) {
      setDrawStart(null);
      setDrawCurrent(null);
      return;
    }

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }

    const x = Math.min(drawStart.x, drawCurrent.x);
    const y = Math.min(drawStart.y, drawCurrent.y);
    const width = Math.abs(drawCurrent.x - drawStart.x);
    const height = Math.abs(drawCurrent.y - drawStart.y);

    setDrawStart(null);
    setDrawCurrent(null);

    if (width >= 8 && height >= 8) {
      onAddManualRect({
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      });
      return;
    }

    // Short click:
    // 1. If clicking an existing active finding, select it.
    const hitFinding = findExistingFindingAt(drawStart);
    if (hitFinding && hitFinding.status === 'active') {
      onSelectFinding(hitFinding.id);
      return;
    }

    // 2. If clicking an unredacted OCR word directly on the canvas, redact it cleanly!
    const hitWordIdx = findUnredactedOcrWordAt(drawStart);
    if (hitWordIdx !== null) {
      onRedactOcrWord(hitWordIdx);
      return;
    }

    // 3. Otherwise select a dismissed finding if clicked, or clear selection.
    onSelectFinding(hitFinding ? hitFinding.id : null);
  };

  const draftRect: ImageRect | null =
    drawStart && drawCurrent
      ? {
          x: Math.min(drawStart.x, drawCurrent.x),
          y: Math.min(drawStart.y, drawCurrent.y),
          width: Math.abs(drawCurrent.x - drawStart.x),
          height: Math.abs(drawCurrent.y - drawStart.y),
        }
      : null;

  const activeCount = findings.filter((f) => f.status === 'active').length;
  const hoveredWord =
    hoveredOcrWordIdx !== null ? safeOcrIndex.words[hoveredOcrWordIdx] ?? null : null;

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onDropFile(file);
      }}
      className={`flex min-h-[460px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-white shadow-xs transition lg:min-h-0 dark:bg-slate-950 ${
        isDragOver
          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
          : 'border-slate-200/80 dark:border-slate-800'
      }`}
    >
      {/* Top workspace tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-3.5 py-2 dark:border-slate-800">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeViewMode('redacted')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              viewMode === 'redacted'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-900'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Redacted</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeViewMode('boxes')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              viewMode === 'boxes'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-900'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Original + Boxes</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {meta && (
            <>
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {meta.filename}
              </span>
              <span>
                {meta.width}×{meta.height}
              </span>
              <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 sm:inline-flex dark:bg-emerald-950/60 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                EXIF stripped on export
              </span>
            </>
          )}
          {scanState.lastScanMs !== undefined && !scanState.isScanning && meta && (
            <span>
              {activeCount} active · {(scanState.lastScanMs / 1000).toFixed(1)}s
            </span>
          )}
        </div>
      </div>

      {/* Notices & AI hint banner */}
      {notice && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClearNotice}
            className="rounded p-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/60"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {scanState.error && (
        <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{scanState.error}</span>
        </div>
      )}

      {meta &&
        config.detectTextPii &&
        !config.redactAllText &&
        modelState.status !== 'ready' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/70 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
            <div className="flex items-center gap-2">
              <Cpu className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span>
                <strong>Local OCR + Rules active.</strong> Load Local AI to also catch
                unstructured names & locations inside image text.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenModelModal}
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-indigo-700"
            >
              Load Local AI
            </button>
          </div>
        )}

      {/* Main canvas area */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto bg-slate-100/70 p-4 dark:bg-slate-900/60">
        {!sourceBitmap || !meta ? (
          <div className="flex max-w-md flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 bg-white/90 p-8 text-center shadow-xs dark:border-slate-700 dark:bg-slate-950/80">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onDropFile(file);
                e.target.value = '';
              }}
            />
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950">
              <ImagePlus className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Drop an image to anonymize locally
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              PNG, JPEG, or WebP — or paste directly with{' '}
              <kbd className="rounded border border-slate-300 px-1 py-0.5 font-mono text-[10px] dark:border-slate-700">
                Ctrl+V
              </kbd>
              . Detects faces (YuNet) and English/German PII text (OCR + Text AI) 100% in your
              browser with EXIF/GPS stripped on export.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Choose Image
              </button>
              <button
                type="button"
                onClick={() => onLoadSample(SAMPLE_IMAGES[0])}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                Try Sample ID Badge
              </button>
            </div>
          </div>
        ) : (
          <div className="flex max-h-full max-w-full flex-col items-center gap-2">
            <div className="relative inline-block max-h-[68vh] max-w-full overflow-hidden rounded-xl border border-slate-300/80 bg-white shadow-md dark:border-slate-700">
              <canvas
                ref={canvasRef}
                className="block h-auto max-h-[68vh] w-auto max-w-full select-none"
                style={{ aspectRatio: `${meta.width} / ${meta.height}` }}
              />

              {/* Interactive SVG box overlay + click-to-redact OCR words + drag-to-draw manual box */}
              <svg
                ref={overlayRef}
                viewBox={`0 0 ${meta.width} ${meta.height}`}
                preserveAspectRatio="none"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={() => setHoveredOcrWordIdx(null)}
                className={`absolute inset-0 h-full w-full touch-none select-none ${
                  hoveredWord ? 'cursor-pointer' : 'cursor-crosshair'
                }`}
              >
                {/* Live OCR search preview highlights */}
                {searchPreviewMatches.map((m, idx) => (
                  <rect
                    key={`search_${idx}`}
                    x={m.rect.x}
                    y={m.rect.y}
                    width={m.rect.width}
                    height={m.rect.height}
                    fill={m.alreadyCovered ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.25)'}
                    stroke={m.alreadyCovered ? '#10b981' : '#f59e0b'}
                    strokeWidth={Math.max(2, Math.round(meta.width / 420))}
                    strokeDasharray="6 3"
                  />
                ))}

                {/* Findings overlay */}
                {findings.map((f) => {
                  const isSelected = f.id === selectedFindingId;
                  const colors = colorForFinding(f);
                  const showBox = viewMode === 'boxes' || isSelected;
                  const strokeWidth = Math.max(2, Math.round(meta.width / 420));
                  const fontSize = Math.max(12, Math.round(meta.width / 75));

                  return (
                    <g key={f.id}>
                      {showBox ? (
                        <>
                          <rect
                            x={f.rect.x}
                            y={f.rect.y}
                            width={f.rect.width}
                            height={f.rect.height}
                            fill={viewMode === 'boxes' ? colors.fill : 'transparent'}
                            stroke={isSelected ? '#2563eb' : colors.stroke}
                            strokeWidth={isSelected ? strokeWidth * 1.6 : strokeWidth}
                            strokeDasharray={
                              f.status === 'dismissed'
                                ? `${strokeWidth * 3} ${strokeWidth * 2}`
                                : undefined
                            }
                          />
                          {(viewMode === 'boxes' || isSelected) && (
                            <g>
                              <rect
                                x={f.rect.x}
                                y={Math.max(0, f.rect.y - fontSize - 6)}
                                width={Math.min(
                                  meta.width - f.rect.x,
                                  Math.max(54, f.label.length * (fontSize * 0.62) + 12)
                                )}
                                height={fontSize + 6}
                                rx={3}
                                fill={isSelected ? '#2563eb' : colors.tagBg}
                              />
                              <text
                                x={f.rect.x + 6}
                                y={Math.max(fontSize, f.rect.y - 4)}
                                fill="#ffffff"
                                fontSize={fontSize}
                                fontWeight={600}
                                fontFamily="system-ui, -apple-system, sans-serif"
                              >
                                {f.label}
                              </text>
                            </g>
                          )}
                        </>
                      ) : (
                        <rect
                          x={f.rect.x}
                          y={f.rect.y}
                          width={f.rect.width}
                          height={f.rect.height}
                          fill="transparent"
                          stroke="transparent"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Hover-snap highlight over unredacted OCR word */}
                {hoveredWord && !drawStart && (() => {
                  const strokeWidth = Math.max(2, Math.round(meta.width / 480));
                  const fontSize = Math.max(11, Math.round(meta.width / 85));
                  const tagText = `+ Redact "${hoveredWord.text.slice(0, 22)}"`;
                  const bx = Math.max(0, hoveredWord.bbox.x - 3);
                  const by = Math.max(0, hoveredWord.bbox.y - 3);
                  const bw = Math.min(meta.width - bx, hoveredWord.bbox.width + 6);
                  const bh = Math.min(meta.height - by, hoveredWord.bbox.height + 6);
                  return (
                    <g pointerEvents="none">
                      <rect
                        x={bx}
                        y={by}
                        width={bw}
                        height={bh}
                        rx={3}
                        fill="rgba(6, 182, 212, 0.22)"
                        stroke="#06b6d4"
                        strokeWidth={strokeWidth}
                        strokeDasharray="4 3"
                      />
                      <rect
                        x={bx}
                        y={Math.max(0, by - fontSize - 6)}
                        width={Math.min(
                          meta.width - bx,
                          Math.max(84, tagText.length * (fontSize * 0.58) + 12)
                        )}
                        height={fontSize + 6}
                        rx={3}
                        fill="#0891b2"
                      />
                      <text
                        x={bx + 6}
                        y={Math.max(fontSize, by - 4)}
                        fill="#ffffff"
                        fontSize={fontSize}
                        fontWeight={600}
                        fontFamily="system-ui, -apple-system, sans-serif"
                      >
                        {tagText}
                      </text>
                    </g>
                  );
                })()}

                {/* Live manual box drag preview */}
                {draftRect && draftRect.width >= 4 && draftRect.height >= 4 && (
                  <rect
                    x={draftRect.x}
                    y={draftRect.y}
                    width={draftRect.width}
                    height={draftRect.height}
                    fill="rgba(236, 72, 153, 0.18)"
                    stroke="#ec4899"
                    strokeWidth={Math.max(2, Math.round(meta.width / 400))}
                    strokeDasharray="6 4"
                  />
                )}
              </svg>

              {/* Scanning progress overlay pill */}
              {scanState.isScanning && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900/90 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  <span>{scanState.stageMessage}</span>
                  <span className="font-mono text-[11px] text-slate-300">
                    {scanState.progress}%
                  </span>
                </div>
              )}
            </div>

            {/* Quick 1-click "Also redact N more occurrences" bar */}
            {propagatePrompt ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs text-cyan-950 shadow-xs dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-100">
                <Wand2 className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                <span>
                  Found <strong>{propagatePrompt.remainingCount}</strong> more{' '}
                  {propagatePrompt.remainingCount === 1 ? 'occurrence' : 'occurrences'} of{' '}
                  <code className="rounded bg-cyan-100 px-1 py-0.5 font-mono text-[11px] dark:bg-cyan-900">
                    {propagatePrompt.term}
                  </code>
                </span>
                <button
                  type="button"
                  onClick={() => onRedactOcrPhrase(propagatePrompt.term)}
                  className="rounded-md bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-cyan-700"
                >
                  Redact all {propagatePrompt.remainingCount} more
                </button>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={onDismissPropagatePrompt}
                  className="rounded p-0.5 text-cyan-700 hover:bg-cyan-100 dark:text-cyan-300 dark:hover:bg-cyan-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <MousePointerClick className="h-3.5 w-3.5" />
                <span>
                  Click any unredacted word to redact it · Drag to draw a manual box · Or use the{' '}
                  <strong>OCR Text</strong> tab to search &amp; redact all occurrences
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
