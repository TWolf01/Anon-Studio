import { useRef } from 'react';
import {
  Download,
  Eraser,
  FolderOpen,
  Grid2x2,
  Loader2,
  Redo2,
  ScanFace,
  ScanSearch,
  Sparkles,
  Square,
  Type,
  Undo2,
  Droplets,
} from 'lucide-react';
import {
  SAMPLE_IMAGES,
  type ImageDocumentMeta,
  type ImageRedactionConfig,
  type ImageRedactionStyle,
  type ImageSampleInfo,
  type ImageScanState,
} from '../core/image/types';
import { extensionForImageMime } from '../core/image/canvasRenderer';

interface ImageToolbarProps {
  meta: ImageDocumentMeta | null;
  config: ImageRedactionConfig;
  scanState: ImageScanState;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onLoadFile: (file: File) => void;
  onLoadSample: (sample: ImageSampleInfo) => void;
  onClear: () => void;
  onRescan: () => void;
  onSetGlobalStyle: (style: ImageRedactionStyle) => void;
  onSetStrength: (strength: number) => void;
  onSetDetectFaces: (enabled: boolean) => void;
  onSetDetectTextPii: (enabled: boolean) => void;
  onSetRedactAllText: (enabled: boolean) => void;
  onExport: () => void;
}

const STYLE_OPTIONS: {
  id: ImageRedactionStyle;
  label: string;
  icon: typeof Droplets;
}[] = [
  { id: 'blur', label: 'Blur', icon: Droplets },
  { id: 'pixel', label: 'Pixel', icon: Grid2x2 },
  { id: 'black', label: 'Black', icon: Square },
];

export function ImageToolbar({
  meta,
  config,
  scanState,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onLoadFile,
  onLoadSample,
  onClear,
  onRescan,
  onSetGlobalStyle,
  onSetStrength,
  onSetDetectFaces,
  onSetDetectTextPii,
  onSetRedactAllText,
  onExport,
}: ImageToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportExt = meta ? extensionForImageMime(meta.mimeType).toUpperCase() : 'PNG';

  return (
    <div className="border-b border-slate-200/80 bg-white/80 backdrop-blur dark:border-slate-800/80 dark:bg-slate-950/80">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        {/* Left: File + Sample + Scan */}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onLoadFile(file);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Open Image</span>
          </button>

          <button
            type="button"
            onClick={() => onLoadSample(SAMPLE_IMAGES[0])}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Load built-in synthetic portrait badge (Face + EN/DE text)"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            <span>Sample Badge</span>
          </button>

          {meta && (
            <button
              type="button"
              onClick={onClear}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
              title="Close current image"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onRescan}
            disabled={!meta || scanState.isScanning}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
          >
            {scanState.isScanning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{scanState.stageMessage || 'Scanning…'}</span>
              </>
            ) : (
              <>
                <ScanSearch className="h-3.5 w-3.5" />
                <span>Scan Image</span>
              </>
            )}
          </button>
        </div>

        {/* Center: Redaction Style + Strength + Detection Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Blur / Pixel / Black segmented selector */}
          <div
            role="group"
            aria-label="Global redaction style"
            className="flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-800 dark:bg-slate-900"
          >
            {STYLE_OPTIONS.map(({ id, label, icon: Icon }) => {
              const active = config.globalStyle === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSetGlobalStyle(id)}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {config.globalStyle !== 'black' && (
            <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <span className="text-[11px] font-medium">Strength</span>
              <input
                type="range"
                min={15}
                max={100}
                value={config.strength}
                onChange={(e) => onSetStrength(Number(e.target.value))}
                className="h-1.5 w-16 accent-slate-900 dark:accent-slate-100"
                aria-label="Redaction strength"
              />
              <span className="w-6 text-right font-mono text-[11px]">{config.strength}</span>
            </label>
          )}

          {/* Detector toggles */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSetDetectFaces(!config.detectFaces)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                config.detectFaces
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
              title="Toggle automatic face detection (YuNet)"
            >
              <ScanFace className="h-3.5 w-3.5" />
              <span>Faces</span>
            </button>

            <button
              type="button"
              onClick={() => onSetDetectTextPii(!config.detectTextPii)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                config.detectTextPii
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
              title="Toggle OCR + PII text detection (EN/DE)"
            >
              <Type className="h-3.5 w-3.5" />
              <span>OCR PII</span>
            </button>

            <button
              type="button"
              onClick={() => onSetRedactAllText(!config.redactAllText)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                config.redactAllText
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
              title="Redact every OCR-detected text line instead of only PII"
            >
              <span>Redact All Text</span>
            </button>
          </div>
        </div>

        {/* Right: Undo/Redo + Export */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo"
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo"
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onExport}
            disabled={!meta}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
            title="Download sanitized image with EXIF/GPS metadata stripped"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export {exportExt}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
