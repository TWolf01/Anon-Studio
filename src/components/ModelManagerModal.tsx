import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_MODEL_PACK,
  type BackendPreference,
} from '../core/ml/modelConfig';
import type { ModelState } from '../state/useAnonymizerStore';

interface ModelManagerModalProps {
  open: boolean;
  onClose: () => void;
  modelState: ModelState;
  onSetPreference: (pref: BackendPreference) => void;
  onSetCustomHost: (host: string) => void;
  onLoadModel: () => Promise<boolean>;
  onPauseDownload: () => void;
  onClearCache: () => Promise<void>;
  onScanAfterLoad: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export function ModelManagerModal({
  open,
  onClose,
  modelState,
  onSetPreference,
  onSetCustomHost,
  onLoadModel,
  onPauseDownload,
  onClearCache,
  onScanAfterLoad,
}: ModelManagerModalProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [clearing, setClearing] = useState(false);

  if (!open) return null;

  const isLoading = modelState.status === 'loading';
  const isReady = modelState.status === 'ready';
  const hasPartial = modelState.cache.partial.bytesDownloaded > 0;
  const hasLocal = modelState.cache.hasLocalBundledModel && !modelState.customHost.trim();
  const hasCached = modelState.cache.hasModelWeights;

  const pct =
    typeof modelState.progress?.progress === 'number'
      ? Math.min(100, Math.max(0, modelState.progress.progress))
      : undefined;

  const handleLoadAndScan = async () => {
    const ok = await onLoadModel();
    if (ok) {
      onScanAfterLoad();
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClearCache();
    } finally {
      setClearing(false);
    }
  };

  const primaryActionLabel = (() => {
    if (isReady) return 'Reload & Re-Scan';
    if (hasPartial) return `Resume Download (${formatBytes(modelState.cache.partial.bytesDownloaded)} saved)`;
    if (hasLocal && modelState.preference !== 'webgpu') return 'Load Local Model (0 MB)';
    if (hasCached) return 'Load Cached Model';
    return 'Download & Load Model';
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Local AI Model Manager"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Local Browser AI Model
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Model card */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {DEFAULT_MODEL_PACK.name}
                </h3>
                <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {DEFAULT_MODEL_PACK.repoId}
                </p>
              </div>
              <span className="rounded-md bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {DEFAULT_MODEL_PACK.license}
              </span>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {DEFAULT_MODEL_PACK.description}
            </p>

            <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 dark:border-slate-700 dark:bg-slate-950">
                Languages: {DEFAULT_MODEL_PACK.languages.join(', ')}
              </span>
              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 dark:border-slate-700 dark:bg-slate-950">
                Compact (q8): ~{DEFAULT_MODEL_PACK.approxSizeMb} MB
              </span>
              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 dark:border-slate-700 dark:bg-slate-950">
                WebGPU (q4f16): ~{DEFAULT_MODEL_PACK.webgpuApproxSizeMb} MB
              </span>
            </div>
          </div>

          {/* Privacy & Resumable download note */}
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              {hasLocal ? (
                <>
                  <strong>Local model detected on this server</strong> — loads with zero internet
                  data. Remote downloads also support <strong>HTTP Range resume</strong> if a
                  connection drops.
                </>
              ) : (
                <>
                  Supports <strong>resumable partial downloads</strong> (saved in browser storage):
                  if your mobile connection drops, click Resume to pick up where you left off. Once
                  loaded, scanning makes <strong>zero network requests</strong>.
                </>
              )}
            </span>
          </div>

          {/* Compute backend selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Execution Backend
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'auto', label: 'Compact (Default)', sub: 'WASM q8 · ~279 MB' },
                  { id: 'wasm', label: 'WASM (CPU)', sub: 'Smallest · ~279 MB' },
                  { id: 'webgpu', label: 'WebGPU (GPU)', sub: 'q4f16 · ~433 MB' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isLoading}
                  onClick={() => onSetPreference(opt.id)}
                  className={`rounded-lg border px-2.5 py-2 text-left transition ${
                    modelState.preference === opt.id
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-950 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[10px] opacity-75">{opt.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Status & Progress */}
          {isLoading && (
            <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-900 dark:bg-indigo-950/30">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-indigo-900 dark:text-indigo-200">
                <span className="flex items-center gap-1.5 truncate">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  {modelState.progress?.retryingAttempt
                    ? `Connection hiccup — retrying (${modelState.progress.retryingAttempt}/3)…`
                    : modelState.progress?.file
                      ? `${modelState.progress.source === 'local' ? 'Loading' : 'Downloading'} ${modelState.progress.file}`
                      : 'Initializing local ONNX runtime…'}
                </span>
                {pct !== undefined && <span className="shrink-0 font-mono">{Math.round(pct)}%</span>}
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-200/70 dark:bg-indigo-900">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-200 dark:bg-indigo-400"
                  style={{ width: `${pct ?? 12}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-indigo-800/80 dark:text-indigo-300/80">
                <span>
                  {modelState.progress?.loaded && modelState.progress?.total
                    ? `${formatBytes(modelState.progress.loaded)} / ${formatBytes(modelState.progress.total)}${
                        modelState.progress.resumedFromBytes &&
                        modelState.progress.resumedFromBytes > 0 &&
                        modelState.progress.resumedFromBytes < modelState.progress.total
                          ? ` (resumed from ${formatBytes(modelState.progress.resumedFromBytes)})`
                          : ''
                      }`
                    : 'Preparing…'}
                </span>
                {modelState.progress?.source === 'remote' && (
                  <button
                    type="button"
                    onClick={onPauseDownload}
                    className="inline-flex items-center gap-1 rounded bg-white/80 px-2 py-0.5 font-semibold text-indigo-700 hover:bg-white dark:bg-slate-900 dark:text-indigo-300"
                  >
                    <Pause className="h-3 w-3" />
                    Pause
                  </button>
                )}
              </div>
            </div>
          )}

          {isReady && (
            <div className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Model loaded and ready ({modelState.backend?.toUpperCase()} · {modelState.dtype}
                {modelState.source === 'local' ? ' · Local' : ''})
              </div>
              {modelState.loadTimeMs && (
                <div className="text-[11px] opacity-80">
                  Initialized in {(modelState.loadTimeMs / 1000).toFixed(1)}s.
                </div>
              )}
              {modelState.fallbackReason && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                  Note: {modelState.fallbackReason}
                </div>
              )}
            </div>
          )}

          {modelState.status === 'error' && modelState.error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{modelState.error}</span>
            </div>
          )}

          {/* Browser Cache & Partial Download Info */}
          <div className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-800">
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
              <HardDrive className="h-4 w-4 text-slate-400" />
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  Local Storage &amp; Partial Resume
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {hasLocal && modelState.preference !== 'webgpu'
                    ? 'Bundled locally on server (ready to load offline)'
                    : hasPartial
                      ? `Partial download saved: ${formatBytes(modelState.cache.partial.bytesDownloaded)} / ${formatBytes(modelState.cache.partial.totalBytes)}`
                      : modelState.cache.fileCount > 0
                        ? `${modelState.cache.fileCount} files cached (${formatBytes(modelState.cache.cachedBytes)})`
                        : 'Not cached yet'}
                </div>
              </div>
            </div>
            {(modelState.cache.fileCount > 0 || hasPartial) && (
              <button
                type="button"
                disabled={isLoading || clearing}
                onClick={handleClear}
                className="flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>

          {/* Advanced: Custom self-hosted URL */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((s) => !s)}
              className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
            >
              {showAdvanced ? 'Hide' : 'Show'} advanced self-hosted model URL
            </button>
            {showAdvanced && (
              <div className="mt-2 space-y-1">
                <label className="text-[11px] text-slate-500 dark:text-slate-400">
                  Optional custom remote host (defaults to Hugging Face CDN):
                </label>
                <input
                  type="url"
                  placeholder="https://huggingface.co/"
                  value={modelState.customHost}
                  onChange={(e) => onSetCustomHost(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Close
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={handleLoadAndScan}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : hasPartial ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {primaryActionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
