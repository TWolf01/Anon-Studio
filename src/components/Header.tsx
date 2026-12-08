import {
  AudioLines,
  Cpu,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Moon,
  ShieldCheck,
  Sun,
  Video,
} from 'lucide-react';
import type { ModelState } from '../state/useAnonymizerStore';

export type MediaTab = 'text' | 'images' | 'audio' | 'video';

interface HeaderProps {
  activeTab: MediaTab;
  onChangeTab: (tab: MediaTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  modelState: ModelState;
  onOpenModelModal: () => void;
  hasActiveMappingKey: boolean;
  mappingEntryCount: number;
  onOpenMappingModal: () => void;
}

export function Header({
  activeTab,
  onChangeTab,
  theme,
  onToggleTheme,
  modelState,
  onOpenModelModal,
  hasActiveMappingKey,
  mappingEntryCount,
  onOpenMappingModal,
}: HeaderProps) {
  const modelStatusLabel = (() => {
    if (modelState.status === 'ready') {
      const backend = modelState.backend === 'webgpu' ? 'WebGPU' : 'WASM';
      return `AI Ready · ${backend}`;
    }
    if (modelState.status === 'loading') {
      const pct = modelState.progress?.progress;
      return typeof pct === 'number' ? `Loading AI ${Math.round(pct)}%` : 'Loading AI…';
    }
    if (modelState.status === 'error') {
      return 'AI Error';
    }
    if (modelState.cache.partial.bytesDownloaded > 0) {
      return 'Resume AI Download';
    }
    if (modelState.cache.hasLocalBundledModel || modelState.cache.hasModelWeights) {
      return 'AI Ready · Load';
    }
    return 'Rules Only · Load AI';
  })();

  const modelBadgeStyle =
    modelState.status === 'ready'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-900/60'
      : modelState.status === 'loading'
        ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
        : modelState.status === 'error'
          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-800';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur dark:border-slate-800/80 dark:bg-slate-950/90">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-3 px-4">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-950">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div className="leading-tight">
              <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Anon Studio
              </div>
              <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                100% Local · In-Browser
              </div>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-slate-200 md:block dark:bg-slate-800" />

          {/* Media-type navigation */}
          <nav aria-label="Media type" className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeTab('text')}
              aria-current={activeTab === 'text' ? 'page' : undefined}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                activeTab === 'text'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Text</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('images')}
              aria-current={activeTab === 'images' ? 'page' : undefined}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                activeTab === 'images'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Images</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('audio')}
              aria-current={activeTab === 'audio' ? 'page' : undefined}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                activeTab === 'audio'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <AudioLines className="h-3.5 w-3.5" />
              <span>Audio</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('video')}
              aria-current={activeTab === 'video' ? 'page' : undefined}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                activeTab === 'video'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Video className="h-3.5 w-3.5" />
              <span>Video</span>
            </button>
          </nav>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenMappingModal}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              hasActiveMappingKey
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
            title="Reuse pseudonym aliases & date shift across documents"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Mapping Key</span>
            {mappingEntryCount > 0 && (
              <span className="rounded-full bg-slate-200/80 px-1.5 py-0.2 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {mappingEntryCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenModelModal}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${modelBadgeStyle}`}
            title="Manage local in-browser NER AI model"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>{modelStatusLabel}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
