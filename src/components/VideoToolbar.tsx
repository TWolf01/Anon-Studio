import { useRef } from 'react';
import {
  AudioLines,
  Download,
  Eraser,
  FileText,
  FolderOpen,
  Grid2x2,
  Loader2,
  Redo2,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  Sparkles,
  Square,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type { VoiceAvailability } from '../core/audio/audioWorkersClient';
import {
  VOICE_PRESETS,
  type AudioLanguage,
  type OriginalMaskStyle,
  type SpokenPiiAction,
} from '../core/audio/types';
import type { ImageRedactionStyle } from '../core/image/types';
import {
  SAMPLE_VIDEOS,
  type SampleVideoDef,
  type VideoAudioMode,
  type VideoConfig,
  type VideoMeta,
  type VideoPipelineState,
} from '../core/video/types';

interface VideoToolbarProps {
  meta: VideoMeta | null;
  config: VideoConfig;
  pipelineState: VideoPipelineState;
  audioOutputStale: boolean;
  hasTranscript: boolean;
  voiceAvailability: Record<string, VoiceAvailability>;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onLoadFile: (file: File) => void;
  onLoadSample: (sample: SampleVideoDef) => void;
  onClear: () => void;
  onRescan: () => void;
  onSetGlobalStyle: (style: ImageRedactionStyle) => void;
  onSetStrength: (strength: number) => void;
  onSetDetectFaces: (enabled: boolean) => void;
  onSetDetectTextPii: (enabled: boolean) => void;
  onSetRedactAllText: (enabled: boolean) => void;
  onSetCapExport720p: (enabled: boolean) => void;
  onSetAudioMode: (mode: VideoAudioMode) => void;
  onSetLanguage: (lang: AudioLanguage) => void;
  onSetSpokenPiiAction: (action: SpokenPiiAction) => void;
  onSetVoiceId: (id: string) => void;
  onSetSpeakingSpeed: (speed: number) => void;
  onSetPitchSemitones: (st: number) => void;
  onSetOriginalMaskStyle: (style: OriginalMaskStyle) => void;
  onSetVoiceDisguiseEnabled: (enabled: boolean) => void;
  onSetVoiceDisguisePitch: (st: number) => void;
  onSetVoiceDisguiseFormant: (shift: number) => void;
  onRegenerateAudio: () => void;
  onExportVideo: () => void;
  onExportTranscript: () => void;
}

export function VideoToolbar({
  meta,
  config,
  pipelineState,
  audioOutputStale,
  hasTranscript,
  voiceAvailability,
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
  onSetCapExport720p,
  onSetAudioMode,
  onSetLanguage,
  onSetSpokenPiiAction,
  onSetVoiceId,
  onSetSpeakingSpeed,
  onSetPitchSemitones,
  onSetOriginalMaskStyle,
  onSetVoiceDisguiseEnabled,
  onSetVoiceDisguisePitch,
  onSetVoiceDisguiseFormant,
  onRegenerateAudio,
  onExportVideo,
  onExportTranscript,
}: VideoToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isBusy =
    pipelineState.stage !== 'idle' &&
    pipelineState.stage !== 'ready' &&
    pipelineState.stage !== 'error';

  return (
    <div className="border-b border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-950">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2 px-4 py-2.5">
        {/* Row 1: File, Visual Redaction Controls, Detectors, Undo/Redo, Export */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,.mp4,.webm,.mov"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadFile(f);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Open Video</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => onLoadSample(SAMPLE_VIDEOS[0])}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>Sample Video</span>
            </button>

            {meta && (
              <>
                <button
                  type="button"
                  onClick={onClear}
                  title="Clear video"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
                >
                  <Eraser className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRescan}
                  title="Re-scan faces, OCR, and speech"
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Re-Scan</span>
                </button>
              </>
            )}

            <div className="mx-1 hidden h-5 w-px bg-slate-200 sm:block dark:bg-slate-800" />

            {/* Visual Mask Style */}
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100/70 p-0.5 dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { id: 'blur', label: 'Blur', icon: Sparkles },
                  { id: 'pixel', label: 'Pixel', icon: Grid2x2 },
                  { id: 'black', label: 'Black', icon: Square },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSetGlobalStyle(id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                    config.globalStyle === id
                      ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <label className="hidden items-center gap-1.5 text-[11px] font-medium text-slate-600 md:flex dark:text-slate-300">
              <span>Strength</span>
              <input
                type="range"
                min={15}
                max={100}
                value={config.strength}
                onChange={(e) => onSetStrength(Number(e.target.value))}
                className="h-1.5 w-16 accent-indigo-600"
              />
            </label>

            {/* Visual Detector Toggles */}
            <button
              type="button"
              onClick={() => onSetDetectFaces(!config.detectFaces)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                config.detectFaces
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              <ScanFace className="h-3.5 w-3.5" />
              <span>Faces</span>
            </button>

            <button
              type="button"
              onClick={() => onSetDetectTextPii(!config.detectTextPii)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                config.detectTextPii && !config.redactAllText
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              <span>OCR PII</span>
            </button>

            <button
              type="button"
              onClick={() => onSetRedactAllText(!config.redactAllText)}
              className={`rounded-lg border px-2 py-1 text-xs font-medium transition ${
                config.redactAllText
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              All Text
            </button>
          </div>

          {/* Right side: Undo/Redo, 720p cap, Export */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <label
              title="Downscale 4K/1080p clips to 720p during export for faster encoding"
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            >
              <input
                type="checkbox"
                checked={config.capExport720p}
                onChange={(e) => onSetCapExport720p(e.target.checked)}
                className="h-3.5 w-3.5 accent-indigo-600"
              />
              <span>Cap 720p</span>
            </label>

            <button
              type="button"
              onClick={onExportTranscript}
              disabled={!hasTranscript}
              title="Download anonymized transcript (.txt)"
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>.txt</span>
            </button>

            <button
              type="button"
              onClick={onExportVideo}
              disabled={!meta || isBusy}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-40"
            >
              {pipelineState.stage === 'exporting' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Export Video</span>
            </button>
          </div>
        </div>

        {/* Row 2: Audio Track Anonymization Controls */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2 text-xs dark:border-slate-900">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Audio
            </span>
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100/70 p-0.5 dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { id: 'artificial_voice', label: 'Artificial Voice', icon: Wand2 },
                  { id: 'original_mask', label: 'Original Mask', icon: AudioLines },
                  { id: 'mute', label: 'Mute', icon: VolumeX },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSetAudioMode(id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    config.audioMode === id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {config.audioMode === 'artificial_voice' && (
            <>
              <select
                aria-label="Video speech language"
                value={config.language}
                onChange={(e) => onSetLanguage(e.target.value as AudioLanguage)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="auto">Auto (EN/DE)</option>
                <option value="en">English</option>
                <option value="de">Deutsch</option>
              </select>

              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
                {(
                  [
                    { id: 'pseudonymize', label: 'Pseudo' },
                    { id: 'beep', label: 'Beep' },
                    { id: 'remove', label: 'Remove' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSetSpokenPiiAction(opt.id)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                      config.spokenPiiAction === opt.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Video artificial voice preset"
                value={config.voiceId}
                onChange={(e) => onSetVoiceId(e.target.value)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                {VOICE_PRESETS.map((v) => {
                  const av = voiceAvailability[v.id];
                  const tag = av?.availableLocally
                    ? 'Local'
                    : av?.cachedInBrowser
                      ? 'Cached'
                      : `~${Math.round(v.sizeMb)} MB`;
                  return (
                    <option key={v.id} value={v.id}>
                      {v.shortLabel} · {tag}
                    </option>
                  );
                })}
              </select>

              <label className="hidden items-center gap-1 text-[11px] text-slate-600 xl:flex dark:text-slate-300">
                <span>Speed</span>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={config.speakingSpeed}
                  onChange={(e) => onSetSpeakingSpeed(Number(e.target.value))}
                  className="h-1.5 w-14 accent-indigo-600"
                />
                <span className="w-8 font-mono">{config.speakingSpeed.toFixed(2)}×</span>
              </label>

              <label className="hidden items-center gap-1 text-[11px] text-slate-600 xl:flex dark:text-slate-300">
                <span>Pitch</span>
                <input
                  type="range"
                  min={-4}
                  max={4}
                  step={0.5}
                  value={config.pitchSemitones}
                  onChange={(e) => onSetPitchSemitones(Number(e.target.value))}
                  className="h-1.5 w-14 accent-indigo-600"
                />
                <span className="w-8 font-mono">{config.pitchSemitones}st</span>
              </label>

              {meta?.hasAudio && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRegenerateAudio}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                    audioOutputStale
                      ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <Volume2 className="h-3 w-3" />
                  <span>{audioOutputStale ? 'Regenerate Audio' : 'Refresh Voice'}</span>
                </button>
              )}
            </>
          )}

          {config.audioMode === 'original_mask' && (
            <>
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
                {(
                  [
                    { id: 'beep', label: 'Beep' },
                    { id: 'silence', label: 'Silence' },
                    { id: 'noise', label: 'Noise' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSetOriginalMaskStyle(opt.id)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                      config.originalMaskStyle === opt.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onSetVoiceDisguiseEnabled(!config.voiceDisguiseEnabled)}
                className={`flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                  config.voiceDisguiseEnabled
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <ShieldAlert className="h-3 w-3" />
                <span>Voice Disguise</span>
              </button>

              {config.voiceDisguiseEnabled && (
                <>
                  <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>Pitch</span>
                    <input
                      type="range"
                      min={-6}
                      max={6}
                      step={0.5}
                      value={config.voiceDisguisePitchSemitones}
                      onChange={(e) => onSetVoiceDisguisePitch(Number(e.target.value))}
                      className="h-1.5 w-16 accent-indigo-600"
                    />
                    <span className="w-8 font-mono">{config.voiceDisguisePitchSemitones}st</span>
                  </label>
                  <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>Formant</span>
                    <input
                      type="range"
                      min={0.72}
                      max={1.32}
                      step={0.02}
                      value={config.voiceDisguiseFormantShift}
                      onChange={(e) => onSetVoiceDisguiseFormant(Number(e.target.value))}
                      className="h-1.5 w-16 accent-indigo-600"
                    />
                    <span className="w-9 font-mono">{config.voiceDisguiseFormantShift.toFixed(2)}×</span>
                  </label>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
