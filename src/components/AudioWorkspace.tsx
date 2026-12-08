import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  Cpu,
  Edit3,
  Eye,
  FileAudio,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { CATEGORY_META_MAP } from '../core/categories';
import { shiftDateString } from '../core/rules/dateRules';
import {
  SAMPLE_AUDIOS,
  type AudioConfig,
  type AudioMeta,
  type AudioPiiFinding,
  type AudioPipelineState,
  type ManualAudioRegion,
  type SampleAudioDef,
  type TranscriptWord,
} from '../core/audio/types';
import { computeWaveformPeaks } from '../core/audio/wavEncoder';
import type { Entity, PiiCategory } from '../core/types';
import type { ModelState } from '../state/useAnonymizerStore';

interface AudioWorkspaceProps {
  meta: AudioMeta | null;
  originalPcm: Float32Array | null;
  anonymizedPcm: Float32Array | null;
  originalAudioUrl: string | null;
  anonymizedAudioUrl: string | null;
  outputStale: boolean;
  transcriptText: string;
  anonymizedTranscript: string;
  words: TranscriptWord[];
  findings: AudioPiiFinding[];
  entities: Entity[];
  manualRegions: ManualAudioRegion[];
  config: AudioConfig;
  dateShiftDays: number;
  playbackTrack: 'anonymized' | 'original';
  onChangePlaybackTrack: (track: 'anonymized' | 'original') => void;
  selectedFindingId: string | null;
  onSelectFinding: (id: string | null) => void;
  seekRequestSec: { sec: number; seq: number } | null;
  onDropFile: (file: File) => void;
  onLoadSample: (sample: SampleAudioDef) => void;
  onApplyEditedTranscript: (text: string) => void;
  onAddManualTranscriptSpan: (startChar: number, endChar: number, category?: PiiCategory) => void;
  onAddManualWaveformRegion: (startSec: number, endSec: number) => void;
  onGenerate: () => void;
  onPauseDownload: () => void;
  pipelineState: AudioPipelineState;
  modelState: ModelState;
  onOpenModelModal: () => void;
  notice: string | null;
  onClearNotice: () => void;
}

type TranscriptTab = 'interactive' | 'edit' | 'preview';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function AudioWorkspace({
  meta,
  originalPcm,
  anonymizedPcm,
  originalAudioUrl,
  anonymizedAudioUrl,
  outputStale,
  transcriptText,
  anonymizedTranscript,
  words,
  findings,
  entities,
  manualRegions,
  config,
  dateShiftDays,
  playbackTrack,
  onChangePlaybackTrack,
  selectedFindingId,
  onSelectFinding,
  seekRequestSec,
  onDropFile,
  onLoadSample,
  onApplyEditedTranscript,
  onAddManualTranscriptSpan,
  onAddManualWaveformRegion,
  onGenerate,
  onPauseDownload,
  pipelineState,
  modelState,
  onOpenModelModal,
  notice,
  onClearNotice,
}: AudioWorkspaceProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [transcriptTab, setTranscriptTab] = useState<TranscriptTab>('interactive');
  const [draftTranscript, setDraftTranscript] = useState('');
  const [shiftAnchorWordIdx, setShiftAnchorWordIdx] = useState<number | null>(null);

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

  // Drag-to-select manual mask region on waveform (Original Mask mode)
  const [dragRegion, setDragRegion] = useState<{ startSec: number; endSec: number } | null>(null);
  const isDraggingRef = useRef(false);

  const activeUrl = playbackTrack === 'anonymized' ? anonymizedAudioUrl : originalAudioUrl;
  const activePcm = playbackTrack === 'anonymized' ? anonymizedPcm : originalPcm;

  const peaks = useMemo(
    () => (activePcm ? computeWaveformPeaks(activePcm, 180) : new Float32Array(0)),
    [activePcm]
  );

  // Sync edit draft when switching into Edit tab or when transcript changes
  useEffect(() => {
    setDraftTranscript(transcriptText);
  }, [transcriptText]);

  // Reset playback cleanly when active track URL changes
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    setIsPlaying(false);
    setCurrentTime(0);
    el.load();
  }, [activeUrl]);

  // Handle external seek requests (e.g. clicking a finding's timestamp in sidebar)
  useEffect(() => {
    if (!seekRequestSec || !audioRef.current) return;
    const el = audioRef.current;
    const target = Math.max(0, Math.min(el.duration || meta?.durationSec || 0, seekRequestSec.sec));
    el.currentTime = target;
    setCurrentTime(target);
  }, [meta?.durationSec, seekRequestSec]);

  // Smooth playhead animation loop while playing
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  // Draw waveform + PII/manual region overlays + playhead onto <canvas>
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(300, Math.round(rect.width));
    const height = Math.max(96, Math.round(rect.height));
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const isDark = document.documentElement.classList.contains('dark');
    const totalDur = Math.max(0.1, audioDuration || meta?.durationSec || 1);
    const showTimestampOverlays =
      playbackTrack === 'original' || config.mode === 'original_mask';

    // 1. Highlighted PII intervals & manual waveform regions
    if (showTimestampOverlays) {
      for (const f of findings) {
        if (f.status !== 'accepted') continue;
        const x1 = (f.startSec / totalDur) * width;
        const x2 = Math.max(x1 + 3, (f.endSec / totalDur) * width);
        const isSel = f.id === selectedFindingId;
        ctx.fillStyle = isSel
          ? 'rgba(79, 70, 229, 0.34)'
          : 'rgba(244, 63, 94, 0.22)';
        ctx.fillRect(x1, 0, x2 - x1, height);
        ctx.fillStyle = isSel ? 'rgba(79, 70, 229, 0.9)' : 'rgba(244, 63, 94, 0.7)';
        ctx.fillRect(x1, 0, x2 - x1, 3);
      }

      for (const r of manualRegions) {
        if (r.status !== 'accepted') continue;
        const x1 = (r.startSec / totalDur) * width;
        const x2 = Math.max(x1 + 3, (r.endSec / totalDur) * width);
        const isSel = r.id === selectedFindingId;
        ctx.fillStyle = isSel
          ? 'rgba(217, 119, 6, 0.36)'
          : 'rgba(245, 158, 11, 0.24)';
        ctx.fillRect(x1, 0, x2 - x1, height);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
        ctx.fillRect(x1, 0, x2 - x1, 3);
      }
    }

    // Active drag selection preview
    if (dragRegion) {
      const s = Math.min(dragRegion.startSec, dragRegion.endSec);
      const e = Math.max(dragRegion.startSec, dragRegion.endSec);
      const x1 = (s / totalDur) * width;
      const x2 = (e / totalDur) * width;
      ctx.fillStyle = 'rgba(99, 102, 241, 0.28)';
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), height);
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1, 1, Math.max(2, x2 - x1), height - 2);
    }

    // 2. Waveform bars
    const n = peaks.length;
    if (n > 0) {
      const barStep = width / n;
      const barW = Math.max(1.5, barStep * 0.68);
      const midY = height / 2;
      const playFrac = Math.max(0, Math.min(1, currentTime / totalDur));

      for (let i = 0; i < n; i++) {
        const amp = Math.max(0.04, peaks[i]);
        const barH = amp * (height * 0.78);
        const x = i * barStep;
        const played = i / n <= playFrac;
        if (playbackTrack === 'anonymized') {
          ctx.fillStyle = played
            ? isDark
              ? '#818cf8'
              : '#4f46e5'
            : isDark
              ? '#334155'
              : '#cbd5e1';
        } else {
          ctx.fillStyle = played
            ? isDark
              ? '#38bdf8'
              : '#0284c7'
            : isDark
              ? '#334155'
              : '#cbd5e1';
        }
        ctx.beginPath();
        ctx.roundRect(x, midY - barH / 2, barW, barH, 1.5);
        ctx.fill();
      }
    }

    // 3. Playhead line
    const playX = Math.max(0, Math.min(width, (currentTime / totalDur) * width));
    ctx.strokeStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();

    ctx.restore();
  }, [
    audioDuration,
    config.mode,
    currentTime,
    dragRegion,
    findings,
    manualRegions,
    meta?.durationSec,
    peaks,
    playbackTrack,
    selectedFindingId,
  ]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !activeUrl) return;
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  };

  const clientXToSec = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const totalDur = Math.max(0.1, audioDuration || meta?.durationSec || 1);
    return frac * totalDur;
  };

  const handleWaveformPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sec = clientXToSec(e.clientX);
    if (config.mode === 'original_mask' && meta) {
      isDraggingRef.current = true;
      setDragRegion({ startSec: sec, endSec: sec });
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (audioRef.current) {
      audioRef.current.currentTime = sec;
      setCurrentTime(sec);
    }
  };

  const handleWaveformPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingRef.current || !dragRegion) return;
    const sec = clientXToSec(e.clientX);
    setDragRegion((prev) => (prev ? { ...prev, endSec: sec } : null));
  };

  const handleWaveformPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingRef.current || !dragRegion) return;
    isDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const span = Math.abs(dragRegion.endSec - dragRegion.startSec);
    if (span >= 0.12) {
      onAddManualWaveformRegion(dragRegion.startSec, dragRegion.endSec);
    } else if (audioRef.current) {
      audioRef.current.currentTime = dragRegion.startSec;
      setCurrentTime(dragRegion.startSec);
    }
    setDragRegion(null);
  };

  // Map each word index to any covering finding
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  const wordFindingMap = useMemo(() => {
    const map = new Map<number, AudioPiiFinding>();
    for (const f of findings) {
      if (f.status !== 'accepted') continue;
      for (const w of words) {
        if (w.endChar > f.location.start && w.startChar < f.location.end) {
          map.set(w.index, f);
        }
      }
    }
    return map;
  }, [findings, words]);

  const handleWordClick = (word: TranscriptWord, e: React.MouseEvent) => {
    const existing = wordFindingMap.get(word.index);
    if (existing) {
      onSelectFinding(existing.id);
      if (audioRef.current && (playbackTrack === 'original' || config.mode === 'original_mask')) {
        audioRef.current.currentTime = existing.startSec;
        setCurrentTime(existing.startSec);
      }
      return;
    }

    if (e.shiftKey && shiftAnchorWordIdx !== null) {
      const a = Math.min(shiftAnchorWordIdx, word.index);
      const b = Math.max(shiftAnchorWordIdx, word.index);
      const first = words[a];
      const last = words[b];
      if (first && last) {
        onAddManualTranscriptSpan(first.startChar, last.endChar, 'PERSON');
      }
      setShiftAnchorWordIdx(null);
      return;
    }

    setShiftAnchorWordIdx(word.index);
    onAddManualTranscriptSpan(word.startChar, word.endChar, 'PERSON');
  };

  const isBusy =
    pipelineState.stage !== 'idle' &&
    pipelineState.stage !== 'ready' &&
    pipelineState.stage !== 'error';

  const isDownloading =
    pipelineState.stage === 'loading_whisper' || pipelineState.stage === 'loading_voice';

  // Empty state
  if (!meta && !isBusy) {
    return (
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onDropFile(file);
        }}
        className={`flex min-h-[420px] min-w-0 flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
          isDragOver
            ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50'
        }`}
      >
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
          <AudioLines className="h-7 w-7" />
        </div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Drop an audio file to anonymize voice &amp; spoken PII
        </h2>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Transcribes locally with Whisper Base, detects EN/DE PII with rules + local AI, and
          re-speaks in a synthetic artificial voice — or bleeps/disguises the original audio. Zero
          uploads. Metadata stripped on WAV export.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200">
            <Upload className="h-3.5 w-3.5" />
            <span>Choose Audio File</span>
            <input
              type="file"
              accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm,.flac"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onDropFile(file);
                e.target.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => onLoadSample(SAMPLE_AUDIOS[0])}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            <span>Try Sample Voicemail</span>
          </button>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[11px] text-slate-400 dark:text-slate-500">
          <span className="flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            100% Browser-Local
          </span>
          <span>•</span>
          <span>WAV, MP3, M4A, OGG, WebM, FLAC</span>
          <span>•</span>
          <span>EN + DE Whisper &amp; Neural Voices</span>
        </div>

        {pipelineState.stage === 'error' && pipelineState.error && (
          <div className="mt-4 max-w-md rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
            {pipelineState.error}
          </div>
        )}
      </section>
    );
  }

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onDropFile(file);
      }}
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white shadow-xs transition dark:bg-slate-900/60 ${
        isDragOver
          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
          : 'border-slate-200/80 dark:border-slate-800/80'
      }`}
    >
      {/* Hidden HTML5 audio element driving playback */}
      <audio
        ref={audioRef}
        src={activeUrl ?? undefined}
        onLoadedMetadata={(e) => setAudioDuration(e.currentTarget.duration || meta?.durationSec || 0)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          if (audioRef.current) setCurrentTime(audioRef.current.duration || 0);
        }}
      />

      {/* Top Metadata & A/B Track Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-slate-800/80 dark:bg-slate-950/60">
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              disabled={!anonymizedAudioUrl}
              onClick={() => onChangePlaybackTrack('anonymized')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                playbackTrack === 'anonymized'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Anonymized</span>
            </button>
            <button
              type="button"
              disabled={!originalAudioUrl}
              onClick={() => onChangePlaybackTrack('original')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                playbackTrack === 'original'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <FileAudio className="h-3.5 w-3.5" />
              <span>Original</span>
            </button>
          </div>

          {meta && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="max-w-[200px] truncate font-medium text-slate-700 dark:text-slate-200">
                {meta.filename}
              </span>
              <span className="font-mono text-[11px]">
                {meta.durationSec.toFixed(1)}s · {(meta.sampleRate / 1000).toFixed(1)}kHz
              </span>
              <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {meta.detectedLanguage}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ShieldCheck className="h-3 w-3" />
            Metadata stripped on export
          </span>
          {pipelineState.whisperDurationMs !== undefined && (
            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
              STT {(pipelineState.whisperDurationMs / 1000).toFixed(1)}s
              {pipelineState.ttsDurationMs !== undefined
                ? ` · TTS ${(pipelineState.ttsDurationMs / 1000).toFixed(1)}s`
                : ''}
            </span>
          )}
        </div>
      </div>

      {/* Banners: Pipeline progress, NER prompt, stale output, error, notice */}
      {isBusy && (
        <div className="flex items-center justify-between gap-3 border-b border-indigo-200/80 bg-indigo-50/80 px-3 py-2 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
          <div className="flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
            <span className="font-medium">{pipelineState.message || 'Processing audio…'}</span>
            {typeof pipelineState.progressPct === 'number' && (
              <span className="font-mono text-[11px] opacity-80">
                {Math.round(pipelineState.progressPct)}%
              </span>
            )}
          </div>
          {isDownloading && (
            <button
              type="button"
              onClick={onPauseDownload}
              className="rounded-md border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300"
            >
              Pause
            </button>
          )}
        </div>
      )}

      {pipelineState.stage === 'error' && pipelineState.error && (
        <div className="flex items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{pipelineState.error}</span>
          </div>
        </div>
      )}

      {!isBusy && outputStale && config.mode === 'artificial_voice' && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span>
            Transcript, PII, or voice settings changed. Regenerate the artificial voice to hear &amp;
            export your latest edits.
          </span>
          <button
            type="button"
            onClick={onGenerate}
            className="shrink-0 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
          >
            Regenerate Voice
          </button>
        </div>
      )}

      {!isBusy && modelState.status !== 'ready' && (
        <div className="flex items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50/60 px-3 py-1.5 text-xs text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-200">
          <div className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>
              <strong>Local Rules active.</strong> Load Local AI to also catch unstructured spoken
              names &amp; locations.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenModelModal}
            className="shrink-0 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
          >
            Load Local AI
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={onClearNotice}
            className="text-emerald-600 hover:text-emerald-900 dark:text-emerald-400"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Synchronized Waveform Player */}
      <div className="border-b border-slate-200/80 bg-slate-50/40 px-4 py-3 dark:border-slate-800/80 dark:bg-slate-950/30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!activeUrl}
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-4.5 w-4.5" /> : <Play className="ml-0.5 h-4.5 w-4.5" />}
          </button>

          <div className="min-w-0 flex-1">
            <canvas
              ref={canvasRef}
              onPointerDown={handleWaveformPointerDown}
              onPointerMove={handleWaveformPointerMove}
              onPointerUp={handleWaveformPointerUp}
              className={`h-24 w-full rounded-lg border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900 ${
                config.mode === 'original_mask' ? 'cursor-crosshair' : 'cursor-pointer'
              }`}
            />
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2 font-mono">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {formatTime(currentTime)}
            </span>
            <span>/</span>
            <span>{formatTime(audioDuration || meta?.durationSec || 0)}</span>
            <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Playing: {playbackTrack === 'anonymized' ? 'Anonymized' : 'Original'}
            </span>
          </div>

          <span className="text-[11px]">
            {config.mode === 'original_mask'
              ? 'Drag across waveform to add a manual bleep/mute region · Click to seek'
              : 'Click waveform to seek · Switch to Original to inspect timed PII spans'}
          </span>
        </div>
      </div>

      {/* Transcript Workspace */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-1.5 dark:border-slate-800/80">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'interactive', label: 'Interactive Transcript', icon: AudioLines },
                { id: 'edit', label: 'Edit ASR Text', icon: Edit3 },
                { id: 'preview', label: 'Anonymized Script', icon: Eye },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTranscriptTab(id)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  transcriptTab === id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {transcriptTab === 'interactive' && (
            <span className="hidden text-[11px] text-slate-400 md:inline dark:text-slate-500">
              Click any word to redact · Shift+click to redact a phrase
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {transcriptTab === 'interactive' && (
            <div className="leading-8 text-sm text-slate-800 dark:text-slate-200">
              {words.length === 0 ? (
                <p className="text-xs italic text-slate-400">
                  {isBusy ? 'Transcribing audio…' : 'No speech detected in this recording.'}
                </p>
              ) : (
                <div className="flex flex-wrap items-baseline gap-x-1 gap-y-1.5">
                  {words.map((word) => {
                    const finding = wordFindingMap.get(word.index);
                    const isActivePlaybackWord =
                      isPlaying &&
                      (playbackTrack === 'original' || config.mode === 'original_mask') &&
                      currentTime >= word.startSec &&
                      currentTime <= word.endSec;

                    if (finding) {
                      const catMeta = CATEGORY_META_MAP[finding.category];
                      const isSel = finding.id === selectedFindingId;
                      const isFirstWordOfFinding = word.index === finding.wordStartIdx;
                      const ent = entityMap.get(finding.entityId);
                      const effectiveAction = finding.actionOverride ?? config.spokenPiiAction;

                      return (
                        <button
                          key={word.index}
                          type="button"
                          onClick={(e) => handleWordClick(word, e)}
                          title={`${catMeta.label} (${word.startSec.toFixed(1)}s–${word.endSec.toFixed(1)}s) — click to inspect`}
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-sm font-medium transition ${
                            isSel
                              ? 'border-indigo-500 bg-indigo-100 text-indigo-950 ring-2 ring-indigo-500/30 dark:bg-indigo-900/60 dark:text-indigo-100'
                              : 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
                          } ${isActivePlaybackWord ? 'underline decoration-2 underline-offset-4' : ''}`}
                        >
                          <span className="line-through decoration-rose-400/80">{word.text}</span>
                          {isFirstWordOfFinding && config.mode === 'artificial_voice' && (
                            <span className="rounded bg-white/80 px-1 text-[10px] font-semibold text-indigo-700 dark:bg-slate-900/80 dark:text-indigo-300">
                              {effectiveAction === 'beep'
                                ? 'BEEP'
                                : effectiveAction === 'remove'
                                  ? 'OMIT'
                                  : finding.category === 'DATE'
                                    ? shiftDateString(finding.text, dateShiftDays)
                                    : ent?.pseudonym || catMeta.shortLabel}
                            </span>
                          )}
                        </button>
                      );
                    }

                    return (
                      <button
                        key={word.index}
                        type="button"
                        onClick={(e) => handleWordClick(word, e)}
                        title={`Click to redact "${word.text}" (${word.startSec.toFixed(1)}s)`}
                        className={`rounded px-1 py-0.5 transition hover:bg-amber-100 hover:text-amber-950 dark:hover:bg-amber-900/40 dark:hover:text-amber-100 ${
                          isActivePlaybackWord
                            ? 'bg-indigo-100 font-semibold text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100'
                            : ''
                        }`}
                      >
                        {word.text}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {transcriptTab === 'edit' && (
            <div className="flex flex-col gap-2.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Fix any Whisper transcription typos below before regenerating the artificial voice.
                Word timings are preserved automatically.
              </p>
              <textarea
                aria-label="Edit ASR transcript text"
                value={draftTranscript}
                onChange={(e) => setDraftTranscript(e.target.value)}
                rows={7}
                className="min-h-[170px] w-full resize-y rounded-lg border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-900 shadow-2xs focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraftTranscript(transcriptText)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={draftTranscript.trim() === transcriptText.trim()}
                  onClick={() => {
                    onApplyEditedTranscript(draftTranscript);
                    setTranscriptTab('interactive');
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Apply &amp; Rescan PII</span>
                </button>
              </div>
            </div>
          )}

          {transcriptTab === 'preview' && (
            <div className="space-y-2">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Exact anonymized script spoken by the Artificial Voice and saved via{' '}
                <strong>Export .txt</strong>:
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-sm leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                {anonymizedTranscript || (
                  <span className="italic text-slate-400">No anonymized transcript yet.</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
