import { useRef } from 'react';
import {
  AudioLines,
  Download,
  Eraser,
  FileText,
  FolderOpen,
  Loader2,
  Redo2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type { VoiceAvailability } from '../core/audio/audioWorkersClient';
import {
  SAMPLE_AUDIOS,
  VOICE_PRESETS,
  getVoicePresetById,
  type AudioAnonymizationMode,
  type AudioConfig,
  type AudioLanguage,
  type AudioMeta,
  type AudioPipelineState,
  type OriginalMaskStyle,
  type SampleAudioDef,
  type SpokenPiiAction,
} from '../core/audio/types';

interface AudioToolbarProps {
  meta: AudioMeta | null;
  config: AudioConfig;
  pipelineState: AudioPipelineState;
  outputStale: boolean;
  hasOutput: boolean;
  hasTranscript: boolean;
  voiceAvailability: Record<string, VoiceAvailability>;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onLoadFile: (file: File) => void;
  onLoadSample: (sample: SampleAudioDef) => void;
  onClear: () => void;
  onGenerate: () => void;
  onRetranscribe: () => void;
  onSetMode: (mode: AudioAnonymizationMode) => void;
  onSetLanguage: (lang: AudioLanguage) => void;
  onSetSpokenPiiAction: (action: SpokenPiiAction) => void;
  onSetVoiceId: (voiceId: string) => void;
  onDownloadVoice: (voiceId: string) => void;
  onSetSpeakingSpeed: (speed: number) => void;
  onSetPitchSemitones: (st: number) => void;
  onSetOriginalMaskStyle: (style: OriginalMaskStyle) => void;
  onSetMaskPaddingMs: (ms: number) => void;
  onSetVoiceDisguiseEnabled: (enabled: boolean) => void;
  onSetVoiceDisguisePitch: (st: number) => void;
  onSetVoiceDisguiseFormant: (shift: number) => void;
  onExportWav: () => void;
  onExportTranscript: () => void;
}

export function AudioToolbar({
  meta,
  config,
  pipelineState,
  outputStale,
  hasOutput,
  hasTranscript,
  voiceAvailability,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onLoadFile,
  onLoadSample,
  onClear,
  onGenerate,
  onRetranscribe,
  onSetMode,
  onSetLanguage,
  onSetSpokenPiiAction,
  onSetVoiceId,
  onDownloadVoice,
  onSetSpeakingSpeed,
  onSetPitchSemitones,
  onSetOriginalMaskStyle,
  onSetMaskPaddingMs,
  onSetVoiceDisguiseEnabled,
  onSetVoiceDisguisePitch,
  onSetVoiceDisguiseFormant,
  onExportWav,
  onExportTranscript,
}: AudioToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isBusy =
    pipelineState.stage !== 'idle' &&
    pipelineState.stage !== 'ready' &&
    pipelineState.stage !== 'error';

  const selectedVoice = getVoicePresetById(config.voiceId);
  const selectedVoiceAvail = voiceAvailability[selectedVoice.id];
  const voiceNeedsDownload =
    selectedVoiceAvail &&
    !selectedVoiceAvail.availableLocally &&
    !selectedVoiceAvail.cachedInBrowser;

  return (
    <div className="border-b border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-950">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2 px-4 py-2.5">
        {/* Row 1: File, Mode, Generate, Undo/Redo, Export */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm,.flac"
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
              <span>Open Audio</span>
            </button>

            <button
              type="button"
              onClick={() => onLoadSample(SAMPLE_AUDIOS[0])}
              disabled={isBusy}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>Sample Voicemail</span>
            </button>

            {meta && (
              <>
                <button
                  type="button"
                  onClick={onClear}
                  title="Clear current audio"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <Eraser className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={onRetranscribe}
                  disabled={isBusy}
                  title="Re-run Whisper transcription"
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Re-Transcribe</span>
                </button>
              </>
            )}

            <div className="mx-1 hidden h-5 w-px bg-slate-200 sm:block dark:bg-slate-800" />

            {/* Mode Switcher */}
            <div
              role="radiogroup"
              aria-label="Audio anonymization mode"
              className="flex items-center rounded-lg border border-slate-200 bg-slate-100/70 p-0.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <button
                type="button"
                role="radio"
                aria-checked={config.mode === 'artificial_voice'}
                onClick={() => onSetMode('artificial_voice')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  config.mode === 'artificial_voice'
                    ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>Artificial Voice</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={config.mode === 'original_mask'}
                onClick={() => onSetMode('original_mask')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  config.mode === 'original_mask'
                    ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <AudioLines className="h-3.5 w-3.5" />
                <span>Original Mask</span>
              </button>
            </div>

            {meta && (
              <button
                type="button"
                onClick={onGenerate}
                disabled={isBusy}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  outputStale
                    ? 'bg-indigo-600 text-white shadow-xs hover:bg-indigo-700'
                    : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200'
                }`}
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                <span>
                  {isBusy
                    ? 'Processing…'
                    : config.mode === 'artificial_voice'
                      ? outputStale
                        ? 'Regenerate Voice'
                        : 'Generate Voice'
                      : 'Re-Render Mask'}
                </span>
              </button>
            )}
          </div>

          {/* Right side: Undo/Redo & Export */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onExportTranscript}
              disabled={!hasTranscript}
              title="Download anonymized transcript (.txt)"
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Export .txt</span>
            </button>

            <button
              type="button"
              onClick={onExportWav}
              disabled={!hasOutput || isBusy}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export WAV</span>
            </button>
          </div>
        </div>

        {/* Row 2: Contextual controls for Artificial Voice vs Original Mask */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2 text-xs dark:border-slate-900">
          {/* Language */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Lang
            </span>
            <select
              aria-label="Speech language"
              value={config.language}
              onChange={(e) => onSetLanguage(e.target.value as AudioLanguage)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="auto">Auto (EN/DE)</option>
              <option value="en">English</option>
              <option value="de">Deutsch</option>
            </select>
          </div>

          {config.mode === 'artificial_voice' ? (
            <>
              {/* Spoken PII Action */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Spoken PII
                </span>
                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
                  {(
                    [
                      { id: 'pseudonymize', label: 'Pseudonymize' },
                      { id: 'beep', label: 'Censor Beep' },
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
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Voice Preset Selector */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Voice
                </span>
                <select
                  aria-label="Artificial voice preset"
                  value={config.voiceId}
                  onChange={(e) => onSetVoiceId(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                >
                  {VOICE_PRESETS.map((v) => {
                    const av = voiceAvailability[v.id];
                    const tag = av?.availableLocally
                      ? 'Local'
                      : av?.cachedInBrowser
                        ? 'Cached'
                        : `Download ~${Math.round(v.sizeMb)} MB`;
                    return (
                      <option key={v.id} value={v.id}>
                        {v.label} · {tag}
                      </option>
                    );
                  })}
                </select>
                {voiceNeedsDownload && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onDownloadVoice(selectedVoice.id)}
                    className="flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                  >
                    <Download className="h-3 w-3" />
                    <span>Download ({Math.round(selectedVoice.sizeMb)} MB)</span>
                  </button>
                )}
              </div>

              {/* Speed */}
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span>Speed</span>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={config.speakingSpeed}
                  onChange={(e) => onSetSpeakingSpeed(Number(e.target.value))}
                  className="h-1.5 w-20 accent-indigo-600"
                />
                <span className="w-8 font-mono text-[11px]">{config.speakingSpeed.toFixed(2)}×</span>
              </label>

              {/* Pitch */}
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span>Pitch</span>
                <input
                  type="range"
                  min={-4}
                  max={4}
                  step={0.5}
                  value={config.pitchSemitones}
                  onChange={(e) => onSetPitchSemitones(Number(e.target.value))}
                  className="h-1.5 w-20 accent-indigo-600"
                />
                <span className="w-10 font-mono text-[11px]">
                  {config.pitchSemitones > 0 ? `+${config.pitchSemitones}` : config.pitchSemitones} st
                </span>
              </label>
            </>
          ) : (
            <>
              {/* Original Mask Style */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  PII Mask
                </span>
                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
                  {(
                    [
                      { id: 'beep', label: 'Beep' },
                      { id: 'silence', label: 'Silence' },
                      { id: 'noise', label: 'Soft Noise' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSetOriginalMaskStyle(opt.id)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                        config.originalMaskStyle === opt.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Padding */}
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span>Pad</span>
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={5}
                  value={config.maskPaddingMs}
                  onChange={(e) => onSetMaskPaddingMs(Number(e.target.value))}
                  className="h-1.5 w-16 accent-indigo-600"
                />
                <span className="w-10 font-mono text-[11px]">{config.maskPaddingMs}ms</span>
              </label>

              {/* Voice Disguise Toggle & Sliders */}
              <button
                type="button"
                onClick={() => onSetVoiceDisguiseEnabled(!config.voiceDisguiseEnabled)}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  config.voiceDisguiseEnabled
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                {config.voiceDisguiseEnabled ? (
                  <ShieldAlert className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                <span>Voice Disguise</span>
              </button>

              {config.voiceDisguiseEnabled && (
                <>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <span>Pitch</span>
                    <input
                      type="range"
                      min={-6}
                      max={6}
                      step={0.5}
                      value={config.voiceDisguisePitchSemitones}
                      onChange={(e) => onSetVoiceDisguisePitch(Number(e.target.value))}
                      className="h-1.5 w-20 accent-indigo-600"
                    />
                    <span className="w-10 font-mono text-[11px]">
                      {config.voiceDisguisePitchSemitones > 0
                        ? `+${config.voiceDisguisePitchSemitones}`
                        : config.voiceDisguisePitchSemitones}{' '}
                      st
                    </span>
                  </label>

                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <span>Formant</span>
                    <input
                      type="range"
                      min={0.72}
                      max={1.32}
                      step={0.02}
                      value={config.voiceDisguiseFormantShift}
                      onChange={(e) => onSetVoiceDisguiseFormant(Number(e.target.value))}
                      className="h-1.5 w-20 accent-indigo-600"
                    />
                    <span className="w-10 font-mono text-[11px]">
                      {config.voiceDisguiseFormantShift.toFixed(2)}×
                    </span>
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
