import { useMemo, useState } from 'react';
import {
  CheckCheck,
  Clock,
  Eye,
  EyeOff,
  Play,
  ScanFace,
  SquareDashedMousePointer,
  Trash2,
  Type,
  Video as VideoIcon,
  XCircle,
} from 'lucide-react';
import type {
  AudioPiiFinding,
  OriginalMaskStyle,
  SpokenPiiAction,
} from '../core/audio/types';
import { CATEGORY_META_MAP, PII_CATEGORIES } from '../core/categories';
import type { ImageRedactionStyle } from '../core/image/types';
import type { Entity, PiiCategory } from '../core/types';
import type {
  VideoConfig,
  VideoFaceTrack,
  VideoMeta,
  VideoVisualFinding,
} from '../core/video/types';

interface VideoFindingsSidebarProps {
  meta: VideoMeta | null;
  currentTimeSec: number;
  faceTracks: VideoFaceTrack[];
  ocrFindings: VideoVisualFinding[];
  manualBoxes: VideoVisualFinding[];
  spokenFindings: AudioPiiFinding[];
  entities: Entity[];
  config: VideoConfig;
  selectedItemId: string | null;
  onSelectItem: (id: string | null) => void;
  onSeekToSec: (sec: number) => void;
  onSetAllActive: (active: boolean) => void;
  onToggleFaceTrack: (id: string) => void;
  onSetFaceTrackStyle: (id: string, style?: ImageRedactionStyle) => void;
  onToggleOcrFinding: (id: string) => void;
  onSetOcrFindingStyle: (id: string, style?: ImageRedactionStyle) => void;
  onToggleManualBox: (id: string) => void;
  onSetManualBoxStyle: (id: string, style?: ImageRedactionStyle) => void;
  onUpdateManualBoxTimeRange: (id: string, startSec: number, endSec: number) => void;
  onDeleteManualBox: (id: string) => void;
  onToggleSpokenFinding: (id: string) => void;
  onSetSpokenFindingAction: (id: string, action?: SpokenPiiAction) => void;
  onSetSpokenFindingMaskStyle: (id: string, style?: OriginalMaskStyle) => void;
  onSetManualSpokenCategory: (id: string, category: PiiCategory) => void;
  onUpdateEntityPseudonym: (entityId: string, pseudonym: string) => void;
  onDeleteManualSpokenFinding: (id: string) => void;
}

type FilterTab = 'all' | 'faces' | 'ocr' | 'manual' | 'speech';

export function VideoFindingsSidebar({
  meta,
  currentTimeSec,
  faceTracks,
  ocrFindings,
  manualBoxes,
  spokenFindings,
  entities,
  config,
  selectedItemId,
  onSelectItem,
  onSeekToSec,
  onSetAllActive,
  onToggleFaceTrack,
  onSetFaceTrackStyle,
  onToggleOcrFinding,
  onSetOcrFindingStyle,
  onToggleManualBox,
  onSetManualBoxStyle,
  onUpdateManualBoxTimeRange,
  onDeleteManualBox,
  onToggleSpokenFinding,
  onSetSpokenFindingAction,
  onSetSpokenFindingMaskStyle,
  onSetManualSpokenCategory,
  onUpdateEntityPseudonym,
  onDeleteManualSpokenFinding,
}: VideoFindingsSidebarProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  const totalCount =
    faceTracks.length + ocrFindings.length + manualBoxes.length + spokenFindings.length;
  const activeCount =
    faceTracks.filter((t) => t.status === 'active').length +
    ocrFindings.filter((f) => f.status === 'active').length +
    manualBoxes.filter((b) => b.status === 'active').length +
    spokenFindings.filter((f) => f.status === 'accepted').length;

  return (
    <aside className="flex min-h-[280px] w-full shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs lg:h-full lg:w-[370px] dark:border-slate-800/80 dark:bg-slate-900/60">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-2.5 dark:border-slate-800/80">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Video Detections ({activeCount}/{totalCount} active)
        </div>
        {totalCount > 0 && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => onSetAllActive(true)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400"
            >
              <CheckCheck className="h-3 w-3" /> All
            </button>
            <button
              type="button"
              onClick={() => onSetAllActive(false)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400"
            >
              <XCircle className="h-3 w-3" /> None
            </button>
          </div>
        )}
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200/80 bg-slate-50/60 px-2.5 py-1.5 dark:border-slate-800/80 dark:bg-slate-950/40">
        {(
          [
            { id: 'all', label: `All (${totalCount})` },
            { id: 'faces', label: `Faces (${faceTracks.length})` },
            { id: 'ocr', label: `Text (${ocrFindings.length})` },
            { id: 'manual', label: `Manual (${manualBoxes.length})` },
            { id: 'speech', label: `Speech (${spokenFindings.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
              filter === tab.id
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Items */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {!meta ? (
          <div className="flex h-full flex-col items-center justify-center py-10 text-center text-xs text-slate-400">
            <VideoIcon className="mb-2 h-6 w-6 opacity-50" />
            <p>Load a video to inspect tracked faces, on-screen text, and spoken PII.</p>
          </div>
        ) : totalCount === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400 dark:border-slate-800">
            No detections yet. Drag on the video frame to draw a manual redaction box.
          </div>
        ) : (
          <>
            {/* Face Tracks */}
            {(filter === 'all' || filter === 'faces') &&
              faceTracks.map((tr) => {
                const isActive = tr.status === 'active';
                const isSel = selectedItemId === tr.id;
                return (
                  <div
                    key={tr.id}
                    onClick={() => onSelectItem(tr.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSel
                        ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/30 dark:bg-indigo-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="flex items-center gap-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                          <ScanFace className="h-3 w-3" />
                          {tr.label}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {tr.keyframes.length} pts · {Math.round(tr.avgConfidence * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSeekToSec(tr.startSec);
                          }}
                          className="flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400"
                        >
                          <Play className="h-2.5 w-2.5" />
                          {tr.startSec.toFixed(1)}s–{tr.endSec.toFixed(1)}s
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFaceTrack(tr.id);
                        }}
                        className={`flex h-6 w-6 items-center justify-center rounded ${
                          isActive ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      >
                        {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(
                        [
                          { id: undefined, label: `Default (${config.globalStyle})` },
                          { id: 'blur', label: 'Blur' },
                          { id: 'pixel', label: 'Pixel' },
                          { id: 'black', label: 'Black' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetFaceTrackStyle(tr.id, opt.id);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            tr.styleOverride === opt.id
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}

            {/* On-Screen OCR Findings */}
            {(filter === 'all' || filter === 'ocr') &&
              ocrFindings.map((f) => {
                const isActive = f.status === 'active';
                const isSel = selectedItemId === f.id;
                return (
                  <div
                    key={f.id}
                    onClick={() => onSelectItem(f.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSel
                        ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-500/30 dark:bg-emerald-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            <Type className="h-3 w-3" />
                            {f.category ? CATEGORY_META_MAP[f.category].shortLabel : f.label}
                          </span>
                          <span className="text-[10px] text-slate-400">OCR</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSeekToSec(f.startSec);
                            }}
                            className="flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400"
                          >
                            <Play className="h-2.5 w-2.5" />
                            {f.startSec.toFixed(1)}s–{f.endSec.toFixed(1)}s
                          </button>
                        </div>
                        <div className="mt-1 truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {f.text ?? f.label}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleOcrFinding(f.id);
                        }}
                        className={`flex h-6 w-6 items-center justify-center rounded ${
                          isActive ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      >
                        {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(
                        [
                          { id: undefined, label: `Default (${config.globalStyle})` },
                          { id: 'blur', label: 'Blur' },
                          { id: 'pixel', label: 'Pixel' },
                          { id: 'black', label: 'Black' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetOcrFindingStyle(f.id, opt.id);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            f.styleOverride === opt.id
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}

            {/* Manual Visual Boxes with Start/End time-range controls */}
            {(filter === 'all' || filter === 'manual') &&
              manualBoxes.map((b) => {
                const isActive = b.status === 'active';
                const isSel = selectedItemId === b.id;
                return (
                  <div
                    key={b.id}
                    onClick={() => onSelectItem(b.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSel
                        ? 'border-amber-500 bg-amber-50/40 ring-1 ring-amber-500/30 dark:bg-amber-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          <SquareDashedMousePointer className="h-3 w-3" />
                          {b.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleManualBox(b.id);
                          }}
                          className={`flex h-6 w-6 items-center justify-center rounded ${
                            isActive ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        >
                          {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteManualBox(b.id);
                          }}
                          title="Delete manual box"
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Start / End Time Trim Controls */}
                    <div
                      className="mt-2 flex flex-wrap items-center gap-1 text-[10px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Clock className="h-3 w-3 text-slate-400" />
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={meta.durationSec}
                        aria-label="Manual box start time"
                        value={Number(b.startSec.toFixed(1))}
                        onChange={(e) =>
                          onUpdateManualBoxTimeRange(b.id, Number(e.target.value), b.endSec)
                        }
                        className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      />
                      <span className="text-slate-400">–</span>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={meta.durationSec}
                        aria-label="Manual box end time"
                        value={Number(b.endSec.toFixed(1))}
                        onChange={(e) =>
                          onUpdateManualBoxTimeRange(b.id, b.startSec, Number(e.target.value))
                        }
                        className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateManualBoxTimeRange(b.id, currentTimeSec, Math.max(currentTimeSec + 0.5, b.endSec))
                        }
                        className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Set In
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateManualBoxTimeRange(b.id, Math.min(b.startSec, Math.max(0, currentTimeSec - 0.5)), currentTimeSec)
                        }
                        className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Set Out
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateManualBoxTimeRange(b.id, 0, meta.durationSec)}
                        className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Full
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1">
                      {(
                        [
                          { id: undefined, label: `Default (${config.globalStyle})` },
                          { id: 'blur', label: 'Blur' },
                          { id: 'pixel', label: 'Pixel' },
                          { id: 'black', label: 'Black' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetManualBoxStyle(b.id, opt.id);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            b.styleOverride === opt.id
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}

            {/* Spoken PII Findings */}
            {(filter === 'all' || filter === 'speech') &&
              spokenFindings.map((f) => {
                const cat = CATEGORY_META_MAP[f.category];
                const entity = entityMap.get(f.entityId);
                const isActive = f.status === 'accepted';
                const isSel = selectedItemId === f.id;
                const effAction = f.actionOverride ?? config.spokenPiiAction;

                return (
                  <div
                    key={f.id}
                    onClick={() => onSelectItem(f.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSel
                        ? 'border-rose-500 bg-rose-50/40 ring-1 ring-rose-500/30 dark:bg-rose-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {f.source === 'manual' ? (
                            <select
                              aria-label="Manual spoken category"
                              value={f.category}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                onSetManualSpokenCategory(f.id, e.target.value as PiiCategory)
                              }
                              className="rounded border border-rose-200 bg-rose-50 px-1 py-0.5 text-[10px] font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300"
                            >
                              {PII_CATEGORIES.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.shortLabel}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                              {cat.shortLabel}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400">Speech</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSeekToSec(f.startSec);
                            }}
                            className="flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400"
                          >
                            <Play className="h-2.5 w-2.5" />
                            {f.startSec.toFixed(1)}s–{f.endSec.toFixed(1)}s
                          </button>
                        </div>
                        <div className="mt-1 truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {f.text}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSpokenFinding(f.id);
                          }}
                          className={`flex h-6 w-6 items-center justify-center rounded ${
                            isActive ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        >
                          {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        {f.source === 'manual' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteManualSpokenFinding(f.id);
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {config.audioMode === 'artificial_voice' ? (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              { id: undefined, label: `Default (${config.spokenPiiAction})` },
                              { id: 'pseudonymize', label: 'Pseudo' },
                              { id: 'beep', label: 'Beep' },
                              { id: 'remove', label: 'Remove' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSetSpokenFindingAction(f.id, opt.id);
                              }}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                f.actionOverride === opt.id
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        {effAction === 'pseudonymize' && entity && f.category !== 'DATE' && (
                          <div
                            className="flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-[10px] text-slate-400">Speaks:</span>
                            <input
                              type="text"
                              value={entity.pseudonym}
                              onChange={(e) => onUpdateEntityPseudonym(entity.id, e.target.value)}
                              className="min-w-0 flex-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-slate-700 dark:bg-slate-950 dark:text-indigo-300"
                            />
                          </div>
                        )}
                      </div>
                    ) : config.audioMode === 'original_mask' ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(
                          [
                            { id: undefined, label: `Default (${config.originalMaskStyle})` },
                            { id: 'beep', label: 'Beep' },
                            { id: 'silence', label: 'Silence' },
                            { id: 'noise', label: 'Noise' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSetSpokenFindingMaskStyle(f.id, opt.id);
                            }}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              f.maskStyleOverride === opt.id
                                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
          </>
        )}
      </div>
    </aside>
  );
}
