import { useMemo, useState } from 'react';
import {
  AudioLines,
  CheckCheck,
  Eye,
  EyeOff,
  Play,
  Sliders,
  Trash2,
  XCircle,
} from 'lucide-react';
import { CATEGORY_META_MAP, PII_CATEGORIES } from '../core/categories';
import type {
  AudioConfig,
  AudioMeta,
  AudioPiiFinding,
  ManualAudioRegion,
  OriginalMaskStyle,
  SpokenPiiAction,
} from '../core/audio/types';
import type { Entity, PiiCategory } from '../core/types';

interface AudioFindingsSidebarProps {
  meta: AudioMeta | null;
  findings: AudioPiiFinding[];
  entities: Entity[];
  manualRegions: ManualAudioRegion[];
  config: AudioConfig;
  selectedFindingId: string | null;
  onSelectFinding: (id: string | null) => void;
  onSeekToSec: (sec: number) => void;
  onToggleFindingStatus: (id: string) => void;
  onSetAllStatus: (status: 'accepted' | 'dismissed') => void;
  onSetFindingAction: (id: string, action?: SpokenPiiAction) => void;
  onSetFindingMaskStyle: (id: string, style?: OriginalMaskStyle) => void;
  onUpdateEntityPseudonym: (entityId: string, pseudonym: string) => void;
  onSetManualFindingCategory: (id: string, category: PiiCategory) => void;
  onDeleteManualFinding: (id: string) => void;
  onToggleManualRegionStatus: (id: string) => void;
  onSetManualRegionMaskStyle: (id: string, style?: OriginalMaskStyle) => void;
  onDeleteManualRegion: (id: string) => void;
}

type FilterTab = 'all' | 'pii' | 'regions';

export function AudioFindingsSidebar({
  meta,
  findings,
  entities,
  manualRegions,
  config,
  selectedFindingId,
  onSelectFinding,
  onSeekToSec,
  onToggleFindingStatus,
  onSetAllStatus,
  onSetFindingAction,
  onSetFindingMaskStyle,
  onUpdateEntityPseudonym,
  onSetManualFindingCategory,
  onDeleteManualFinding,
  onToggleManualRegionStatus,
  onSetManualRegionMaskStyle,
  onDeleteManualRegion,
}: AudioFindingsSidebarProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  const totalCount = findings.length + manualRegions.length;
  const activeCount =
    findings.filter((f) => f.status === 'accepted').length +
    manualRegions.filter((r) => r.status === 'accepted').length;

  return (
    <aside className="flex min-h-[280px] w-full shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs lg:h-full lg:w-[370px] dark:border-slate-800/80 dark:bg-slate-900/60">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-2.5 dark:border-slate-800/80">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Spoken Detections ({activeCount}/{totalCount} active)
        </div>
        {totalCount > 0 && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => onSetAllStatus('accepted')}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
            >
              <CheckCheck className="h-3 w-3" />
              All
            </button>
            <button
              type="button"
              onClick={() => onSetAllStatus('dismissed')}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <XCircle className="h-3 w-3" />
              None
            </button>
          </div>
        )}
      </div>

      {/* Filter pills */}
      <div className="flex items-center gap-1 border-b border-slate-200/80 bg-slate-50/60 px-3 py-1.5 dark:border-slate-800/80 dark:bg-slate-950/40">
        {(
          [
            { id: 'all', label: `All (${totalCount})` },
            { id: 'pii', label: `Spoken PII (${findings.length})` },
            { id: 'regions', label: `Waveform (${manualRegions.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              filter === tab.id
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {!meta ? (
          <div className="flex h-full flex-col items-center justify-center py-10 text-center text-xs text-slate-400 dark:text-slate-500">
            <AudioLines className="mb-2 h-6 w-6 opacity-50" />
            <p>Load an audio clip to inspect detected spoken PII and masked regions.</p>
          </div>
        ) : totalCount === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400 dark:border-slate-800">
            No spoken PII detected yet. Click any word in the transcript to redact it manually.
          </div>
        ) : (
          <>
            {(filter === 'all' || filter === 'pii') &&
              findings.map((f) => {
                const cat = CATEGORY_META_MAP[f.category];
                const entity = entityMap.get(f.entityId);
                const isActive = f.status === 'accepted';
                const isSelected = selectedFindingId === f.id;
                const effectiveAction = f.actionOverride ?? config.spokenPiiAction;

                return (
                  <div
                    key={f.id}
                    onClick={() => onSelectFinding(f.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/30 dark:bg-indigo-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {f.source === 'manual' ? (
                            <select
                              aria-label="Manual redaction category"
                              value={f.category}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                onSetManualFindingCategory(f.id, e.target.value as PiiCategory)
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
                              {cat.label}
                            </span>
                          )}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {f.source === 'manual' ? 'Manual' : f.source === 'ml' ? 'AI' : 'Rule'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSeekToSec(f.startSec);
                            }}
                            title="Jump waveform to this timestamp"
                            className="flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60"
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
                            onToggleFindingStatus(f.id);
                          }}
                          title={isActive ? 'Dismiss finding' : 'Restore finding'}
                          className={`flex h-6 w-6 items-center justify-center rounded-md transition ${
                            isActive
                              ? 'text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60'
                              : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        {f.source === 'manual' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteManualFinding(f.id);
                            }}
                            title="Delete manual redaction"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Per-finding override controls */}
                    {config.mode === 'artificial_voice' ? (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1">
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
                                onSetFindingAction(f.id, opt.id);
                              }}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                                f.actionOverride === opt.id
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {effectiveAction === 'pseudonymize' && entity && f.category !== 'DATE' && (
                          <div
                            className="flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-[10px] text-slate-400">Speaks:</span>
                            <input
                              type="text"
                              value={entity.pseudonym}
                              onChange={(e) => onUpdateEntityPseudonym(entity.id, e.target.value)}
                              className="min-w-0 flex-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-indigo-300"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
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
                              onSetFindingMaskStyle(f.id, opt.id);
                            }}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                              f.maskStyleOverride === opt.id
                                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

            {(filter === 'all' || filter === 'regions') &&
              manualRegions.map((r) => {
                const isActive = r.status === 'accepted';
                const isSelected = selectedFindingId === r.id;

                return (
                  <div
                    key={r.id}
                    onClick={() => onSelectFinding(r.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSelected
                        ? 'border-amber-500 bg-amber-50/40 ring-1 ring-amber-500/30 dark:bg-amber-950/30'
                        : isActive
                          ? 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
                          : 'border-slate-200/60 bg-slate-50/60 opacity-60 dark:border-slate-800/60 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Sliders className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {r.label}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSeekToSec(r.startSec);
                          }}
                          className="rounded px-1 py-0.5 font-mono text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400"
                        >
                          Jump
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleManualRegionStatus(r.id);
                          }}
                          className={`flex h-6 w-6 items-center justify-center rounded-md ${
                            isActive ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        >
                          {isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteManualRegion(r.id);
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1">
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
                            onSetManualRegionMaskStyle(r.id, opt.id);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                            r.maskStyle === opt.id
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
          </>
        )}
      </div>
    </aside>
  );
}
