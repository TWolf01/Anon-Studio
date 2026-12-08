import { useMemo, useState } from 'react';
import {
  CheckCheck,
  Eye,
  EyeOff,
  FileText,
  ScanFace,
  Search,
  SquareDashedMousePointer,
  Trash2,
  Type,
  X,
  XCircle,
} from 'lucide-react';
import {
  findCoveringActiveFinding,
  findOcrPhraseMatches,
  type IndexedOcrWord,
  type ReconstructedOcrText,
} from '../core/image/ocrPiiAligner';
import type {
  ImageDocumentMeta,
  ImageFinding,
  ImageRedactionConfig,
  ImageRedactionStyle,
} from '../core/image/types';

interface ImageFindingsSidebarProps {
  meta: ImageDocumentMeta | null;
  findings: ImageFinding[];
  ocrIndex: ReconstructedOcrText;
  ocrSearchQuery: string;
  onChangeOcrSearchQuery: (q: string) => void;
  config: ImageRedactionConfig;
  selectedFindingId: string | null;
  onSelectFinding: (id: string | null) => void;
  onToggleFindingStatus: (id: string) => void;
  onSetAllStatus: (status: 'active' | 'dismissed') => void;
  onSetFindingStyle: (id: string, style?: ImageRedactionStyle) => void;
  onDeleteManualFinding: (id: string) => void;
  onRedactOcrWordRange: (startWordIdx: number, endWordIdx: number) => void;
  onRedactOcrPhrase: (query: string) => number;
}

type SidebarTab = 'detections' | 'ocr-text';
type FilterTab = 'all' | 'face' | 'text' | 'manual';

const STYLE_CHOICES: { value: ImageRedactionStyle | 'default'; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'blur', label: 'Blur' },
  { value: 'pixel', label: 'Pixel' },
  { value: 'black', label: 'Black' },
];

export function ImageFindingsSidebar({
  meta,
  findings,
  ocrIndex,
  ocrSearchQuery,
  onChangeOcrSearchQuery,
  config,
  selectedFindingId,
  onSelectFinding,
  onToggleFindingStatus,
  onSetAllStatus,
  onSetFindingStyle,
  onDeleteManualFinding,
  onRedactOcrWordRange,
  onRedactOcrPhrase,
}: ImageFindingsSidebarProps) {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('detections');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [anchorWordIdx, setAnchorWordIdx] = useState<number | null>(null);

  const counts = useMemo(() => {
    let face = 0;
    let text = 0;
    let manual = 0;
    let active = 0;
    for (const f of findings) {
      if (f.kind === 'face') face++;
      else if (f.kind === 'manual') manual++;
      else text++;
      if (f.status === 'active') active++;
    }
    return { all: findings.length, face, text, manual, active };
  }, [findings]);

  const filtered = useMemo(() => {
    if (filter === 'all') return findings;
    if (filter === 'face') return findings.filter((f) => f.kind === 'face');
    if (filter === 'manual') return findings.filter((f) => f.kind === 'manual');
    return findings.filter((f) => f.kind === 'ocr-pii' || f.kind === 'ocr-text');
  }, [filter, findings]);

  const safeOcrIndex: ReconstructedOcrText =
    ocrIndex && Array.isArray(ocrIndex.words) ? ocrIndex : { text: '', words: [] };
  const safeSearchQuery = typeof ocrSearchQuery === 'string' ? ocrSearchQuery : '';

  const searchMatches = useMemo(() => {
    if (!meta || safeSearchQuery.trim().length < 2) return [];
    return findOcrPhraseMatches(
      safeOcrIndex,
      safeSearchQuery,
      meta.width,
      meta.height,
      findings
    );
  }, [findings, meta, safeOcrIndex, safeSearchQuery]);

  const unredactedMatchCount = useMemo(
    () => searchMatches.filter((m) => !m.alreadyCovered).length,
    [searchMatches]
  );

  const matchedWordIndexSet = useMemo(() => {
    const s = new Set<number>();
    for (const m of searchMatches) {
      for (const idx of m.wordIndices) s.add(idx);
    }
    return s;
  }, [searchMatches]);

  // Group OCR words by lineIndex for clean readable transcript rendering
  const ocrLines = useMemo(() => {
    const groups = new Map<number, Array<{ idx: number; word: IndexedOcrWord }>>();
    for (let i = 0; i < safeOcrIndex.words.length; i++) {
      const w = safeOcrIndex.words[i];
      const list = groups.get(w.lineIndex) ?? [];
      list.push({ idx: i, word: w });
      groups.set(w.lineIndex, list);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, items]) => items);
  }, [safeOcrIndex.words]);

  const handleBulkRedactSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!safeSearchQuery.trim() || unredactedMatchCount === 0) return;
    const added = onRedactOcrPhrase(safeSearchQuery);
    if (added > 0) {
      onChangeOcrSearchQuery('');
    }
  };

  return (
    <aside className="flex max-h-[520px] w-full flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs lg:max-h-none lg:min-h-0 lg:w-[360px] lg:shrink-0 dark:border-slate-800 dark:bg-slate-950">
      {/* Top tab switcher: Detections | OCR Text */}
      <div className="border-b border-slate-200/80 px-3 pt-2.5 pb-2 dark:border-slate-800">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setSidebarTab('detections')}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              sidebarTab === 'detections'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <span>Detections ({counts.active}/{counts.all})</span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarTab('ocr-text')}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              sidebarTab === 'ocr-text'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>OCR Text ({safeOcrIndex.words.length})</span>
          </button>
        </div>

        {sidebarTab === 'detections' ? (
          <div className="mt-2 flex items-center justify-between gap-1">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'face', label: `Faces (${counts.face})` },
                  { id: 'text', label: `Text (${counts.text})` },
                  { id: 'manual', label: `Manual (${counts.manual})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    filter === tab.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {findings.length > 0 && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => onSetAllStatus('active')}
                  title="Enable all detections"
                  className="flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                >
                  <CheckCheck className="h-3 w-3" />
                  All
                </button>
                <button
                  type="button"
                  onClick={() => onSetAllStatus('dismissed')}
                  title="Dismiss all detections"
                  className="flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <XCircle className="h-3 w-3" />
                  None
                </button>
              </div>
            )}
          </div>
        ) : (
          /* Find & Redact search bar inside OCR Text tab */
          <form onSubmit={handleBulkRedactSearch} className="mt-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={ocrSearchQuery}
                  onChange={(e) => onChangeOcrSearchQuery(e.target.value)}
                  placeholder="Find & redact word, name, or @handle…"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:bg-slate-950"
                />
                {ocrSearchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => onChangeOcrSearchQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={unredactedMatchCount === 0}
                className="shrink-0 rounded-lg bg-cyan-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {unredactedMatchCount > 0 ? `Redact (${unredactedMatchCount})` : 'Redact'}
              </button>
            </div>

            {ocrSearchQuery.trim().length >= 2 ? (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {searchMatches.length === 0 ? (
                  <span>No matches in OCR text.</span>
                ) : (
                  <span>
                    <strong>{searchMatches.length}</strong>{' '}
                    {searchMatches.length === 1 ? 'match' : 'matches'} highlighted on image (
                    <strong>{unredactedMatchCount}</strong> unredacted)
                  </span>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-slate-400 dark:text-slate-500">
                Click any word below to redact · Hold <kbd className="rounded border border-slate-300 px-1 font-mono text-[10px] dark:border-slate-700">Shift</kbd> + click to redact a phrase
              </div>
            )}
          </form>
        )}
      </div>

      {/* Tab Body */}
      {sidebarTab === 'detections' ? (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">
              {findings.length === 0
                ? 'Open an image or try the Sample Badge to detect faces and PII text, or click any OCR word to redact it.'
                : 'No detections in this filter.'}
            </div>
          ) : (
            filtered.map((f) => {
              const isSelected = f.id === selectedFindingId;
              const isDismissed = f.status === 'dismissed';
              const sourceBadge =
                f.source === 'yunet'
                  ? 'YuNet'
                  : f.source === 'ocr-ml'
                    ? 'OCR + AI'
                    : f.source === 'ocr-rule'
                      ? 'OCR + Rule'
                      : f.source === 'ocr-all'
                        ? 'OCR'
                        : 'Manual';

              const Icon =
                f.kind === 'face'
                  ? ScanFace
                  : f.kind === 'manual'
                    ? SquareDashedMousePointer
                    : Type;

              return (
                <div
                  key={f.id}
                  onClick={() => onSelectFinding(isSelected ? null : f.id)}
                  className={`cursor-pointer rounded-xl border p-2.5 transition ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500/30 dark:border-blue-500 dark:bg-blue-950/30'
                      : isDismissed
                        ? 'border-slate-200/60 bg-slate-50/60 opacity-65 hover:opacity-90 dark:border-slate-800/60 dark:bg-slate-900/40'
                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            f.kind === 'face'
                              ? 'text-indigo-500'
                              : f.kind === 'manual'
                                ? 'text-pink-500'
                                : 'text-emerald-500'
                          }`}
                        />
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {f.label}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          {sourceBadge}
                        </span>
                        {f.kind !== 'manual' && (
                          <span className="font-mono text-[10px] text-slate-400">
                            {Math.round(f.confidence * 100)}%
                          </span>
                        )}
                      </div>

                      {f.extractedText && (
                        <div
                          className="mt-1 truncate rounded bg-slate-100/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
                          title={f.extractedText}
                        >
                          {f.extractedText}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFindingStatus(f.id);
                        }}
                        title={isDismissed ? 'Re-enable redaction' : 'Dismiss redaction'}
                        aria-label={isDismissed ? 'Re-enable redaction' : 'Dismiss redaction'}
                        className={`rounded-md p-1 transition ${
                          isDismissed
                            ? 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800'
                            : 'text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60'
                        }`}
                      >
                        {isDismissed ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {f.kind === 'manual' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteManualFinding(f.id);
                          }}
                          title="Delete manual box"
                          aria-label="Delete manual box"
                          className="rounded-md p-1 text-rose-500 transition hover:bg-rose-50 dark:hover:bg-rose-950/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-box style override */}
                  <div
                    className="mt-2 flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {STYLE_CHOICES.map((opt) => {
                      const currentVal = f.styleOverride ?? 'default';
                      const active = currentVal === opt.value;
                      const displayLabel =
                        opt.value === 'default'
                          ? `Default (${config.globalStyle})`
                          : opt.label;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            onSetFindingStyle(
                              f.id,
                              opt.value === 'default' ? undefined : opt.value
                            )
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-500 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
                          }`}
                        >
                          {displayLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Interactive clickable OCR Text transcript */
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
          {ocrLines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">
              No OCR text extracted yet. Open an image with OCR PII enabled to browse and
              click-to-redact any word or phrase.
            </div>
          ) : (
            ocrLines.map((lineItems, lineIdx) => (
              <div
                key={`ocr_line_${lineIdx}`}
                className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-100 bg-slate-50/70 px-2 py-1.5 dark:border-slate-800/70 dark:bg-slate-900/50"
              >
                {lineItems.map(({ idx, word }) => {
                  const covering = findCoveringActiveFinding(word, findings);
                  const isSearchMatch = matchedWordIndexSet.has(idx);
                  const isAnchor = anchorWordIdx === idx;

                  return (
                    <button
                      key={`ocr_w_${idx}`}
                      type="button"
                      onClick={(e) => {
                        if (covering) {
                          onSelectFinding(covering.id);
                          setAnchorWordIdx(idx);
                          return;
                        }
                        if (e.shiftKey && anchorWordIdx !== null) {
                          onRedactOcrWordRange(anchorWordIdx, idx);
                          setAnchorWordIdx(null);
                        } else {
                          onRedactOcrWordRange(idx, idx);
                          setAnchorWordIdx(idx);
                        }
                      }}
                      title={
                        covering
                          ? `Redacted (${covering.label}) — click to highlight box`
                          : `Click to redact "${word.text}" (Shift+click for phrase)`
                      }
                      className={`rounded px-1.5 py-0.5 text-left text-xs transition ${
                        covering
                          ? 'bg-rose-100 font-medium text-rose-800 line-through decoration-rose-500/80 hover:bg-rose-200/80 dark:bg-rose-950/70 dark:text-rose-200'
                          : isSearchMatch
                            ? 'bg-amber-200 font-semibold text-amber-950 ring-1 ring-amber-400 hover:bg-amber-300 dark:bg-amber-900/70 dark:text-amber-100'
                            : isAnchor
                              ? 'bg-cyan-100 text-cyan-900 ring-1 ring-cyan-400 dark:bg-cyan-950/70 dark:text-cyan-200'
                              : 'bg-white text-slate-700 hover:bg-cyan-50 hover:text-cyan-900 hover:ring-1 hover:ring-cyan-400 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-cyan-950/60 dark:hover:text-cyan-100'
                      }`}
                    >
                      {word.text}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
