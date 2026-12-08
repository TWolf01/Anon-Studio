import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Braces,
  CheckCircle2,
  Columns2,
  Cpu,
  Eye,
  Highlighter,
  PencilLine,
  UploadCloud,
  X,
} from 'lucide-react';
import { CATEGORY_META_MAP } from '../core/categories';
import type { StructuredFormat } from '../core/formats';
import type { PiiCategory, RenderSegment } from '../core/types';
import type { ModelState, ScanState, WorkspaceViewMode } from '../state/useAnonymizerStore';
import { ManualSpanPopover } from './ManualSpanPopover';

interface TextWorkspaceProps {
  sourceText: string;
  filename: string;
  activeFormat: StructuredFormat;
  structuredBadgeLabel?: string;
  isOutputStructurallyValid: boolean;
  notice: string | null;
  onClearNotice: () => void;
  viewMode: WorkspaceViewMode;
  onChangeViewMode: (mode: WorkspaceViewMode) => void;
  segments: RenderSegment[];
  outputText: string;
  selectedFindingId: string | null;
  onSelectFinding: (id: string | null) => void;
  onChangeSourceText: (text: string) => void;
  onDropFile: (text: string, filename: string) => void;
  onAddManualSpan: (start: number, end: number, category: PiiCategory) => void;
  scanState: ScanState;
  modelState: ModelState;
  onOpenModelModal: () => void;
  onScan: () => void;
}

interface PendingSelection {
  start: number;
  end: number;
  text: string;
  position: { x: number; y: number };
}

/**
 * Compute exact UTF-16 character offset within `rootEl` by summing data-start/text offsets.
 */
function getOffsetInAnnotatedContainer(
  rootEl: HTMLElement,
  targetNode: Node,
  targetOffset: number
): number | null {
  const range = document.createRange();
  range.selectNodeContents(rootEl);
  try {
    range.setEnd(targetNode, targetOffset);
  } catch {
    return null;
  }
  return range.toString().length;
}

export function TextWorkspace({
  sourceText,
  filename,
  activeFormat,
  structuredBadgeLabel,
  isOutputStructurallyValid,
  notice,
  onClearNotice,
  viewMode,
  onChangeViewMode,
  segments,
  outputText,
  selectedFindingId,
  onSelectFinding,
  onChangeSourceText,
  onDropFile,
  onAddManualSpan,
  scanState,
  modelState,
  onOpenModelModal,
  onScan,
}: TextWorkspaceProps) {
  const sourceHighlightRef = useRef<HTMLDivElement | null>(null);
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showCutMarkers, setShowCutMarkers] = useState(false);

  // Scroll selected highlight into view when selected from sidebar
  useEffect(() => {
    if (!selectedFindingId || !sourceHighlightRef.current) return;
    const el = sourceHighlightRef.current.querySelector<HTMLElement>(
      `[data-finding-id="${CSS.escape(selectedFindingId)}"]`
    );
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedFindingId]);

  const handleSourceMouseUp = () => {
    const container = sourceHighlightRef.current;
    if (!container) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }
    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
      return;
    }

    const start = getOffsetInAnnotatedContainer(container, range.startContainer, range.startOffset);
    const end = getOffsetInAnnotatedContainer(container, range.endContainer, range.endOffset);
    if (start === null || end === null || end <= start) return;

    const selectedText = sourceText.slice(start, end).trim();
    if (!selectedText) return;

    const rect = range.getBoundingClientRect();
    setPendingSelection({
      start,
      end,
      text: selectedText,
      position: { x: rect.left, y: rect.bottom + 8 },
    });
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const text = await file.text();
    onDropFile(text, file.name);
  };

  const renderSourceHighlights = () => (
    <div className="relative flex-1 overflow-auto p-5">
      {!sourceText ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-400">
          <UploadCloud className="h-9 w-9 opacity-60" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Paste text, JSON, XML, YAML, or CSV in Edit mode — or drop a file here
          </p>
        </div>
      ) : (
        <div
          ref={sourceHighlightRef}
          onMouseUp={handleSourceMouseUp}
          className="whitespace-pre-wrap break-words font-mono text-[13.5px] leading-7 text-slate-800 select-text dark:text-slate-200"
        >
          {segments.map((seg, i) => {
            if (seg.kind === 'plain' || !seg.finding) {
              return <span key={i}>{seg.originalText}</span>;
            }
            const f = seg.finding;
            const meta = CATEGORY_META_MAP[f.category];
            const isSelected = selectedFindingId === f.id;
            const isDismissed = seg.kind === 'dismissed';

            return (
              <mark
                key={f.id}
                data-finding-id={f.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setPendingSelection(null);
                  onSelectFinding(f.id);
                }}
                title={`${meta.label} (${f.source === 'ml' ? 'AI' : f.source === 'manual' ? 'Manual' : 'Rule'})${
                  isDismissed ? ' — Dismissed' : ` → ${seg.outputText || '[removed]'}`
                }`}
                className={`cursor-pointer rounded-xs px-0.5 py-0.5 transition ${
                  isDismissed
                    ? 'bg-slate-200/70 text-slate-500 line-through decoration-slate-400 dark:bg-slate-800/80 dark:text-slate-400'
                    : meta.highlightClass
                } ${
                  isSelected
                    ? 'ring-2 ring-slate-900 ring-offset-1 dark:ring-white dark:ring-offset-slate-950'
                    : ''
                }`}
              >
                {seg.originalText}
              </mark>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderAnonymizedPreview = () => (
    <div className="flex-1 overflow-auto p-5">
      {!sourceText ? (
        <div className="flex h-full items-center justify-center text-sm text-slate-400">
          Anonymized output will appear here.
        </div>
      ) : (
        <div className="whitespace-pre-wrap break-words font-mono text-[13.5px] leading-7 text-slate-800 dark:text-slate-200">
          {segments.map((seg, i) => {
            if (seg.kind !== 'redacted' || !seg.finding) {
              return <span key={i}>{seg.outputText}</span>;
            }
            const f = seg.finding;
            const isSelected = selectedFindingId === f.id;
            const isRemoved = seg.outputText === '';

            if (isRemoved) {
              if (!showCutMarkers) {
                return null;
              }
              return (
                <span
                  key={f.id}
                  onClick={() => onSelectFinding(f.id)}
                  title="Removed from exported text"
                  className={`mx-0.5 inline-block cursor-pointer rounded border border-dashed border-rose-300 bg-rose-50/70 px-1 font-sans text-[11px] text-rose-500 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-400 ${
                    isSelected ? 'ring-2 ring-slate-900 dark:ring-white' : ''
                  }`}
                >
                  cut
                </span>
              );
            }

            return (
              <span
                key={f.id}
                onClick={() => onSelectFinding(f.id)}
                title={`${CATEGORY_META_MAP[f.category].label} (${seg.effectiveMode})`}
                className={`cursor-pointer rounded-xs bg-emerald-100/80 px-0.5 py-0.5 font-medium text-emerald-950 dark:bg-emerald-950/75 dark:text-emerald-200 ${
                  isSelected
                    ? 'ring-2 ring-slate-900 ring-offset-1 dark:ring-white dark:ring-offset-slate-950'
                    : ''
                }`}
              >
                {seg.outputText}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );

  const wordCount = sourceText.trim() ? sourceText.trim().split(/\s+/).length : 0;
  const hasRemovedSegments = segments.some(
    (seg) => seg.kind === 'redacted' && seg.outputText === ''
  );

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className={`relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-xl border bg-white shadow-2xs transition lg:min-h-0 dark:bg-slate-950 ${
        isDragOver
          ? 'border-indigo-500 ring-2 ring-indigo-500/30'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      {/* Pane Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/60">
        <div
          role="tablist"
          aria-label="Document view"
          className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
        >
          {(
            [
              { id: 'edit', label: 'Edit', icon: PencilLine },
              { id: 'review', label: 'Source Highlights', icon: Highlighter },
              { id: 'preview', label: 'Anonymized Preview', icon: Eye },
              { id: 'split', label: 'Split Diff', icon: Columns2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewMode === id}
              onClick={() => {
                setPendingSelection(null);
                onChangeViewMode(id);
              }}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                viewMode === id
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {activeFormat !== 'plain' && structuredBadgeLabel && (
            <span
              title={`${activeFormat.toUpperCase()} detected: only values are anonymized while keys, tags, or column headers stay intact.`}
              className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-semibold text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
            >
              <Braces className="h-3 w-3" />
              {structuredBadgeLabel}
              {isOutputStructurallyValid && (
                <CheckCircle2 className="ml-0.5 h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              )}
            </span>
          )}
          <span className="max-w-[160px] truncate font-medium text-slate-700 dark:text-slate-300">
            {filename}
          </span>
          <span>{wordCount.toLocaleString()} words</span>
          <span>{outputText.length.toLocaleString()} chars out</span>
        </div>
      </div>

      {/* Subtle status / onboarding banners */}
      {modelState.status !== 'ready' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/70 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
          <div className="flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span>
              <strong>Rule-based scan active.</strong> Load the local multilingual AI model (~279 MB,
              runs offline in your browser) to detect untitled person names, cities, and contextual PII.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenModelModal}
            className="shrink-0 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-indigo-700"
          >
            {modelState.status === 'loading' ? 'View Progress' : 'Load Local AI'}
          </button>
        </div>
      )}

      {scanState.isStale && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/80 px-3.5 py-1.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" />
            Text was edited. Re-scan to detect PII in your updated text.
          </span>
          <button
            type="button"
            onClick={onScan}
            className="rounded-md bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700"
          >
            Scan Now
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 border-b border-sky-200 bg-sky-50/90 px-3.5 py-1.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
          <span className="flex items-center gap-1.5">
            <Braces className="h-3.5 w-3.5 shrink-0" />
            {notice}
          </span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={onClearNotice}
            className="rounded p-0.5 text-sky-700 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {scanState.error && (
        <div className="border-b border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
          {scanState.error}
        </div>
      )}

      {/* Main Pane Content */}
      {viewMode === 'edit' && (
        <textarea
          value={sourceText}
          onChange={(e) => onChangeSourceText(e.target.value)}
          placeholder="Paste or type text, JSON, XML, YAML, or CSV here — or drag and drop a file…"
          spellCheck={false}
          className="h-full min-h-[360px] w-full flex-1 resize-none bg-transparent p-5 font-mono text-[13.5px] leading-7 text-slate-800 focus:outline-none dark:text-slate-200"
        />
      )}

      {viewMode === 'review' && (
        <>
          <div className="border-b border-slate-100 bg-slate-50/40 px-4 py-1 text-[11px] text-slate-500 dark:border-slate-900 dark:bg-slate-900/30 dark:text-slate-400">
            Tip: Click any highlight to inspect it, or <strong>select any missed text</strong> to manually tag it as PII.
          </div>
          {renderSourceHighlights()}
        </>
      )}

      {viewMode === 'preview' && (
        <>
          {hasRemovedSegments && (
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/40 px-4 py-1 text-[11px] text-slate-500 dark:border-slate-900 dark:bg-slate-900/30 dark:text-slate-400">
              <span>Showing exact exported text (removed spans omitted).</span>
              <button
                type="button"
                onClick={() => setShowCutMarkers((v) => !v)}
                className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                {showCutMarkers ? 'Hide cut markers' : 'Show cut markers'}
              </button>
            </div>
          )}
          {renderAnonymizedPreview()}
        </>
      )}

      {viewMode === 'split' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="border-b border-slate-100 bg-slate-50/60 px-4 py-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:border-slate-900 dark:bg-slate-900/40 dark:text-slate-400">
              Original (Select to tag missed PII)
            </div>
            {renderSourceHighlights()}
          </div>
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-4 py-1 text-[11px] font-semibold tracking-wide text-emerald-600 uppercase dark:border-slate-900 dark:bg-slate-900/40 dark:text-emerald-400">
              <span>Anonymized Output (Exact Export)</span>
              {hasRemovedSegments && (
                <button
                  type="button"
                  onClick={() => setShowCutMarkers((v) => !v)}
                  className="normal-case font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  {showCutMarkers ? 'Hide cuts' : 'Show cuts'}
                </button>
              )}
            </div>
            {renderAnonymizedPreview()}
          </div>
        </div>
      )}

      {pendingSelection && (
        <ManualSpanPopover
          selectedText={pendingSelection.text}
          position={pendingSelection.position}
          onSelectCategory={(category) => {
            onAddManualSpan(pendingSelection.start, pendingSelection.end, category);
            setPendingSelection(null);
            window.getSelection()?.removeAllRanges();
          }}
          onClose={() => setPendingSelection(null)}
        />
      )}
    </section>
  );
}
