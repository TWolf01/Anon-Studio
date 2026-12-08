import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  GitMerge,
  Layers,
  ListFilter,
  SlidersHorizontal,
  Split,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { resolveFindingReplacement } from '../core/anonymizer';
import { CATEGORY_META_MAP, PII_CATEGORIES } from '../core/categories';
import type {
  AnonymizationConfig,
  AnonymizationMode,
  Entity,
  Finding,
  PiiCategory,
} from '../core/types';

interface FindingsSidebarProps {
  findings: Finding[];
  entities: Entity[];
  config: AnonymizationConfig;
  selectedFindingId: string | null;
  onSelectFinding: (id: string) => void;
  onToggleFindingStatus: (id: string) => void;
  onSetAllStatus: (status: 'accepted' | 'dismissed') => void;
  onSetFindingMode: (id: string, mode?: AnonymizationMode) => void;
  onSetFindingCustomReplacement: (id: string, text?: string) => void;
  onDeleteManualFinding: (id: string) => void;
  onUpdateEntityPseudonym: (entityId: string, pseudonym: string) => void;
  onSetEntityMode: (entityId: string, mode?: AnonymizationMode) => void;
  onMergeEntities: (sourceId: string, targetId: string) => void;
  onSplitFinding: (findingId: string) => void;
  onToggleCategory: (category: PiiCategory) => void;
  onSetCategoryMode: (category: PiiCategory, mode?: AnonymizationMode) => void;
}

type SidebarTab = 'findings' | 'entities' | 'categories';

export function FindingsSidebar({
  findings,
  entities,
  config,
  selectedFindingId,
  onSelectFinding,
  onToggleFindingStatus,
  onSetAllStatus,
  onSetFindingMode,
  onSetFindingCustomReplacement,
  onDeleteManualFinding,
  onUpdateEntityPseudonym,
  onSetEntityMode,
  onMergeEntities,
  onSplitFinding,
  onToggleCategory,
  onSetCategoryMode,
}: FindingsSidebarProps) {
  const [tab, setTab] = useState<SidebarTab>('findings');
  const [statusFilter, setStatusFilter] = useState<'all' | 'accepted' | 'dismissed'>('all');
  const [categoryFilter, setCategoryFilter] = useState<PiiCategory | 'ALL'>('ALL');

  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  // Visible findings respect enabled categories (manual findings always visible)
  const enabledFindings = useMemo(
    () =>
      findings.filter(
        (f) => f.source === 'manual' || config.categorySettings[f.category]?.enabled !== false
      ),
    [config.categorySettings, findings]
  );

  const filteredFindings = useMemo(
    () =>
      enabledFindings.filter((f) => {
        if (statusFilter !== 'all' && f.status !== statusFilter) return false;
        if (categoryFilter !== 'ALL' && f.category !== categoryFilter) return false;
        return true;
      }),
    [categoryFilter, enabledFindings, statusFilter]
  );

  const activeCount = enabledFindings.filter((f) => f.status === 'accepted').length;

  const findingsByEntity = useMemo(() => {
    const map = new Map<string, Finding[]>();
    for (const f of enabledFindings) {
      const list = map.get(f.entityId) ?? [];
      list.push(f);
      map.set(f.entityId, list);
    }
    return map;
  }, [enabledFindings]);

  const visibleEntities = useMemo(
    () => entities.filter((e) => (findingsByEntity.get(e.id)?.length ?? 0) > 0),
    [entities, findingsByEntity]
  );

  const countByCategory = useMemo(() => {
    const counts: Partial<Record<PiiCategory, number>> = {};
    for (const f of findings) {
      counts[f.category] = (counts[f.category] ?? 0) + 1;
    }
    return counts;
  }, [findings]);

  return (
    <aside className="flex min-h-[420px] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:min-h-0 lg:w-[400px] xl:w-[430px] dark:border-slate-800 dark:bg-slate-950">
      {/* Sidebar Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/70 p-1 dark:border-slate-800 dark:bg-slate-900/60">
        {(
          [
            {
              id: 'findings',
              label: 'Findings',
              count: activeCount,
              icon: ListFilter,
            },
            {
              id: 'entities',
              label: 'Entities',
              count: visibleEntities.length,
              icon: Layers,
            },
            {
              id: 'categories',
              label: 'Rules',
              icon: SlidersHorizontal,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
              {'count' in item && (
                <span className="rounded-full bg-slate-200/80 px-1.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* FINDINGS TAB */}
      {tab === 'findings' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Filters + Bulk actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800/80">
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'accepted' | 'dismissed')}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="all">All ({enabledFindings.length})</option>
                <option value="accepted">Active ({activeCount})</option>
                <option value="dismissed">
                  Dismissed ({enabledFindings.length - activeCount})
                </option>
              </select>

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as PiiCategory | 'ALL')}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="ALL">All categories</option>
                {PII_CATEGORIES.map((c) => {
                  const n = enabledFindings.filter((f) => f.category === c.id).length;
                  if (n === 0) return null;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.shortLabel} ({n})
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onSetAllStatus('accepted')}
                title="Accept all findings"
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                All
              </button>
              <button
                type="button"
                onClick={() => onSetAllStatus('dismissed')}
                title="Dismiss all findings"
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <XCircle className="h-3.5 w-3.5" />
                None
              </button>
            </div>
          </div>

          {/* Findings List */}
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {filteredFindings.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No findings match the current filter. Select text in Source Highlights to manually tag missed PII.
              </div>
            ) : (
              filteredFindings.map((f) => {
                const meta = CATEGORY_META_MAP[f.category];
                const entity = entityMap.get(f.entityId);
                const { replacement, effectiveMode } = resolveFindingReplacement(f, entity, config);
                const isSelected = selectedFindingId === f.id;
                const isDismissed = f.status === 'dismissed';

                return (
                  <div
                    key={f.id}
                    onClick={() => onSelectFinding(f.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      isSelected
                        ? 'border-slate-900 bg-slate-50 shadow-xs dark:border-slate-200 dark:bg-slate-900'
                        : isDismissed
                          ? 'border-slate-200/70 bg-slate-50/40 opacity-65 hover:opacity-90 dark:border-slate-800/70 dark:bg-slate-900/30'
                          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                          {meta.shortLabel}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          {f.source === 'ml'
                            ? `AI ${Math.round(f.confidence * 100)}%`
                            : f.source === 'manual'
                              ? 'Manual'
                              : 'Rule'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        {f.source === 'manual' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteManualFinding(f.id);
                            }}
                            title="Delete manual span"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFindingStatus(f.id);
                          }}
                          title={isDismissed ? 'Restore finding' : 'Dismiss false positive'}
                          className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                            isDismissed
                              ? 'bg-slate-200 text-slate-700 hover:bg-emerald-100 hover:text-emerald-800 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-emerald-50 text-emerald-700 hover:bg-rose-50 hover:text-rose-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-rose-950/60 dark:hover:text-rose-300'
                          }`}
                        >
                          {isDismissed ? (
                            <>
                              <Check className="h-3 w-3" />
                              Restore
                            </>
                          ) : (
                            <>
                              <X className="h-3 w-3" />
                              Dismiss
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Original -> Replacement preview */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                      <span
                        className={`rounded bg-slate-100 px-1.5 py-0.5 text-slate-800 dark:bg-slate-900 dark:text-slate-200 ${
                          isDismissed ? 'line-through' : ''
                        }`}
                      >
                        {f.text}
                      </span>
                      {!isDismissed && (
                        <>
                          <ArrowRight className="h-3 w-3 text-slate-400" />
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                            {replacement === '' ? '(removed)' : replacement}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Expanded per-finding controls when selected */}
                    {isSelected && !isDismissed && (
                      <div
                        className="mt-2.5 space-y-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Action override:
                          </span>
                          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-950">
                            {(
                              [
                                { id: undefined, label: 'Auto' },
                                { id: 'label', label: 'Label' },
                                { id: 'remove', label: 'Remove' },
                                { id: 'pseudonymize', label: 'Pseudo' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => onSetFindingMode(f.id, opt.id)}
                                className={`rounded px-1.5 py-0.5 font-medium transition ${
                                  f.modeOverride === opt.id
                                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                            Custom text:
                          </span>
                          <input
                            type="text"
                            placeholder={`Default (${effectiveMode})`}
                            value={f.customReplacement ?? ''}
                            onChange={(e) =>
                              onSetFindingCustomReplacement(f.id, e.target.value)
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ENTITIES TAB */}
      {tab === 'entities' && (
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Repeated mentions are linked to one entity for consistent pseudonyms. Rename an alias, merge two mentions of the same person, or split a false match.
          </p>

          {visibleEntities.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No entities detected yet.
            </div>
          ) : (
            visibleEntities.map((ent) => {
              const meta = CATEGORY_META_MAP[ent.category];
              const occs = findingsByEntity.get(ent.id) ?? [];
              const mergeTargets = visibleEntities.filter(
                (other) => other.id !== ent.id && other.category === ent.category
              );

              return (
                <div
                  key={ent.id}
                  className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.shortLabel} #{ent.labelIndex}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {occs.length}×
                      </span>
                    </div>

                    <select
                      aria-label={`Mode override for ${ent.canonicalText}`}
                      value={ent.modeOverride ?? ''}
                      onChange={(e) =>
                        onSetEntityMode(
                          ent.id,
                          (e.target.value || undefined) as AnonymizationMode | undefined
                        )
                      }
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      <option value="">Default mode</option>
                      <option value="label">Label</option>
                      <option value="remove">Remove</option>
                      <option value="pseudonymize">Pseudonymize</option>
                    </select>
                  </div>

                  <div className="mt-2 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {ent.canonicalText}
                  </div>

                  {/* Editable pseudonym (for non-date categories) */}
                  {ent.category !== 'DATE' && (
                    <div className="mt-2 flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Alias:
                      </span>
                      <input
                        type="text"
                        value={ent.pseudonym}
                        placeholder={`[${meta.tag}]`}
                        onChange={(e) => onUpdateEntityPseudonym(ent.id, e.target.value)}
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-emerald-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-300"
                      />
                    </div>
                  )}

                  {/* Merge into another same-category entity */}
                  {mergeTargets.length > 0 && (
                    <div className="mt-2 flex items-center gap-1.5">
                      <GitMerge className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) {
                            onMergeEntities(ent.id, e.target.value);
                            e.target.value = '';
                          }
                        }}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <option value="">Merge into another {meta.shortLabel}…</option>
                        {mergeTargets.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.canonicalText} → {t.pseudonym || `[${meta.tag}]`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Occurrences list with split button */}
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {occs.map((occ) => (
                      <div
                        key={occ.id}
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] dark:bg-slate-900"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectFinding(occ.id)}
                          className={`font-mono hover:underline ${
                            occ.status === 'dismissed'
                              ? 'text-slate-400 line-through'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {occ.text}
                        </button>
                        {occs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onSplitFinding(occ.id)}
                            title="Split this mention into its own separate entity"
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <Split className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* CATEGORIES / RULES TAB */}
      {tab === 'categories' && (
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Enable/disable categories or assign per-category anonymization modes (e.g. pseudonymize names &amp; dates while labeling IBANs).
          </p>

          {PII_CATEGORIES.map((cat) => {
            const setting = config.categorySettings[cat.id];
            const count = countByCategory[cat.id] ?? 0;

            return (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950"
              >
                <label className="flex min-w-0 cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={setting.enabled}
                    onChange={() => onToggleCategory(cat.id)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${cat.dotClass}`} />
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {cat.label}
                      </span>
                      {count > 0 && (
                        <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {count}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {cat.description}
                    </p>
                  </div>
                </label>

                <select
                  aria-label={`Mode for ${cat.label}`}
                  disabled={!setting.enabled}
                  value={setting.modeOverride ?? ''}
                  onChange={(e) =>
                    onSetCategoryMode(
                      cat.id,
                      (e.target.value || undefined) as AnonymizationMode | undefined
                    )
                  }
                  className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="">Global ({config.globalMode})</option>
                  <option value="label">Label [{cat.tag}]</option>
                  <option value="remove">Remove</option>
                  <option value="pseudonymize">
                    {cat.supportsRealisticPseudonym ? 'Pseudonymize' : `Pseudo → [${cat.tag}]`}
                  </option>
                </select>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
