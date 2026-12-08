import { Plus, X } from 'lucide-react';
import { PII_CATEGORIES } from '../core/categories';
import type { PiiCategory } from '../core/types';

interface ManualSpanPopoverProps {
  selectedText: string;
  position: { x: number; y: number };
  onSelectCategory: (category: PiiCategory) => void;
  onClose: () => void;
}

export function ManualSpanPopover({
  selectedText,
  position,
  onSelectCategory,
  onClose,
}: ManualSpanPopoverProps) {
  const preview =
    selectedText.length > 36 ? `${selectedText.slice(0, 36)}…` : selectedText;

  return (
    <div
      style={{
        left: Math.max(12, Math.min(position.x, window.innerWidth - 300)),
        top: Math.max(12, Math.min(position.y, window.innerHeight - 240)),
      }}
      className="fixed z-50 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <Plus className="h-3.5 w-3.5 text-indigo-500" />
          Tag Missed PII
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="mb-2.5 truncate rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
        “{preview}”
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PII_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => onSelectCategory(cat.id)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition hover:brightness-95 dark:hover:brightness-110 ${cat.badgeClass}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${cat.dotClass}`} />
            {cat.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
}
