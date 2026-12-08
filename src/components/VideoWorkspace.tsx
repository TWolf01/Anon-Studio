import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  Cpu,
  Edit3,
  Eye,
  FileAudio,
  Layers,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Upload,
  Video as VideoIcon,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { AudioPiiFinding, TranscriptWord } from '../core/audio/types';
import { CATEGORY_META_MAP } from '../core/categories';
import { renderRedactedImage } from '../core/image/canvasRenderer';
import type { ImageRect } from '../core/image/types';
import { shiftDateString } from '../core/rules/dateRules';
import type { Entity, PiiCategory } from '../core/types';
import {
  SAMPLE_VIDEOS,
  type SampleVideoDef,
  type VideoConfig,
  type VideoFaceTrack,
  type VideoMeta,
  type VideoOcrFrameSnapshot,
  type VideoPipelineState,
  type VideoViewMode,
  type VideoVisualFinding,
} from '../core/video/types';
import { resolveActiveVideoBoxesAtTime } from '../core/video/videoTracker';
import type { ModelState } from '../state/useAnonymizerStore';

interface VideoWorkspaceProps {
  meta: VideoMeta | null;
  sourceVideoUrl: string | null;
  viewMode: VideoViewMode;
  onChangeViewMode: (m: VideoViewMode) => void;
  audioPreviewTrack: 'anonymized' | 'original';
  onChangeAudioPreviewTrack: (t: 'anonymized' | 'original') => void;
  faceTracks: VideoFaceTrack[];
  ocrSnapshots: VideoOcrFrameSnapshot[];
  ocrFindings: VideoVisualFinding[];
  manualBoxes: VideoVisualFinding[];
  originalAudioUrl: string | null;
  anonymizedAudioUrl: string | null;
  audioOutputStale: boolean;
  transcriptText: string;
  anonymizedTranscript: string;
  words: TranscriptWord[];
  spokenFindings: AudioPiiFinding[];
  entities: Entity[];
  config: VideoConfig;
  dateShiftDays: number;
  selectedItemId: string | null;
  onSelectItem: (id: string | null) => void;
  currentTimeSec: number;
  onTimeUpdateSec: (sec: number) => void;
  seekRequestSec: { sec: number; seq: number } | null;
  onDropFile: (file: File) => void;
  onLoadSample: (sample: SampleVideoDef) => void;
  onAddManualVisualBox: (rect: ImageRect, startSec?: number, endSec?: number) => void;
  onRedactOcrWordAtTime: (timeSec: number, wordIdx: number) => void;
  onApplyEditedTranscript: (text: string) => void;
  onAddManualSpokenSpan: (startChar: number, endChar: number, category?: PiiCategory) => void;
  onRegenerateAudio: () => void;
  onCancelExport: () => void;
  pipelineState: VideoPipelineState;
  modelState: ModelState;
  onOpenModelModal: () => void;
  notice: string | null;
  onClearNotice: () => void;
}

type TranscriptTab = 'interactive' | 'edit' | 'preview';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export function VideoWorkspace({
  meta,
  sourceVideoUrl,
  viewMode,
  onChangeViewMode,
  audioPreviewTrack,
  onChangeAudioPreviewTrack,
  faceTracks,
  ocrSnapshots,
  ocrFindings,
  manualBoxes,
  originalAudioUrl,
  anonymizedAudioUrl,
  audioOutputStale,
  transcriptText,
  anonymizedTranscript,
  words,
  spokenFindings,
  entities,
  config,
  dateShiftDays,
  selectedItemId,
  onSelectItem,
  currentTimeSec,
  onTimeUpdateSec,
  seekRequestSec,
  onDropFile,
  onLoadSample,
  onAddManualVisualBox,
  onRedactOcrWordAtTime,
  onApplyEditedTranscript,
  onAddManualSpokenSpan,
  onRegenerateAudio,
  onCancelExport,
  pipelineState,
  modelState,
  onOpenModelModal,
  notice,
  onClearNotice,
}: VideoWorkspaceProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [transcriptTab, setTranscriptTab] = useState<TranscriptTab>('interactive');
  const [draftTranscript, setDraftTranscript] = useState('');
  const [shiftAnchorWordIdx, setShiftAnchorWordIdx] = useState<number | null>(null);

  // Canvas manual box drag & OCR hover-snap state
  const [dragRect, setDragRect] = useState<ImageRect | null>(null);
  const [hoveredOcrWordIdx, setHoveredOcrWordIdx] = useState<number | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);

  const activeAudioUrl =
    config.audioMode === 'mute' && audioPreviewTrack === 'anonymized'
      ? null
      : audioPreviewTrack === 'anonymized'
        ? anonymizedAudioUrl
        : originalAudioUrl;

  useEffect(() => {
    setDraftTranscript(transcriptText);
  }, [transcriptText]);

  // Active OCR snapshot for the current frame (enables click-to-redact on-screen OCR words!)
  const currentOcrSnapshot = useMemo(() => {
    if (ocrSnapshots.length === 0) return null;
    return (
      ocrSnapshots.find((s) => currentTimeSec >= s.timeSec && currentTimeSec <= s.endSec) ??
      ocrSnapshots[0]
    );
  }, [currentTimeSec, ocrSnapshots]);

  // Draw the current video frame + active blur/pixel/black masks + overlays onto <canvas>
  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || !meta) return;
    if (video.readyState < 2) return;

    if (canvas.width !== meta.width || canvas.height !== meta.height) {
      canvas.width = meta.width;
      canvas.height = meta.height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const t = video.currentTime;
    const activeBoxes = resolveActiveVideoBoxesAtTime(
      t,
      faceTracks,
      ocrFindings,
      manualBoxes,
      config
    );

    if (viewMode === 'redacted') {
      renderRedactedImage(ctx, video, meta.width, meta.height, activeBoxes, {
        globalStyle: config.globalStyle,
        strength: config.strength,
        detectFaces: config.detectFaces,
        detectTextPii: config.detectTextPii,
        redactAllText: config.redactAllText,
      });
    } else {
      ctx.clearRect(0, 0, meta.width, meta.height);
      ctx.drawImage(video, 0, 0, meta.width, meta.height);
      for (const box of activeBoxes) {
        const isSel = box.id === selectedItemId;
        const color =
          box.kind === 'face'
            ? '#6366f1'
            : box.kind === 'manual'
              ? '#f59e0b'
              : '#10b981';
        ctx.save();
        ctx.strokeStyle = isSel ? '#f43f5e' : color;
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.fillStyle = `${color}26`;
        ctx.fillRect(box.rect.x, box.rect.y, box.rect.width, box.rect.height);
        ctx.strokeRect(box.rect.x, box.rect.y, box.rect.width, box.rect.height);
        ctx.restore();
      }
    }

    // Highlight selected box border subtly even in Redacted mode
    if (viewMode === 'redacted' && selectedItemId) {
      const sel = activeBoxes.find((b) => b.id === selectedItemId);
      if (sel) {
        ctx.save();
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(sel.rect.x, sel.rect.y, sel.rect.width, sel.rect.height);
        ctx.restore();
      }
    }

    // Hover-snap indicator for unredacted OCR word on current frame
    if (hoveredOcrWordIdx !== null && currentOcrSnapshot) {
      const w = currentOcrSnapshot.ocrIndex.words[hoveredOcrWordIdx];
      if (w) {
        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.lineWidth = 2;
        ctx.fillRect(w.bbox.x - 3, w.bbox.y - 2, w.bbox.width + 6, w.bbox.height + 4);
        ctx.strokeRect(w.bbox.x - 3, w.bbox.y - 2, w.bbox.width + 6, w.bbox.height + 4);
        ctx.restore();
      }
    }

    // Active drag-to-draw manual box preview
    if (dragRect && dragRect.width > 2 && dragRect.height > 2) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(dragRect.x, dragRect.y, dragRect.width, dragRect.height);
      ctx.strokeRect(dragRect.x, dragRect.y, dragRect.width, dragRect.height);
      ctx.restore();
    }
  }, [
    config,
    currentOcrSnapshot,
    dragRect,
    faceTracks,
    hoveredOcrWordIdx,
    manualBoxes,
    meta,
    ocrFindings,
    selectedItemId,
    viewMode,
  ]);

  // Redraw immediately whenever visual state changes (while paused or playing)
  useEffect(() => {
    drawCurrentFrame();
  }, [drawCurrentFrame, currentTimeSec]);

  // Smooth RAF loop while video is playing + keep separate anonymized/original audio synced
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      const video = videoRef.current;
      const audio = audioRef.current;
      if (video) {
        onTimeUpdateSec(video.currentTime);
        drawCurrentFrame();
        if (audio && activeAudioUrl && !audio.paused) {
          if (Math.abs(audio.currentTime - video.currentTime) > 0.22) {
            audio.currentTime = video.currentTime;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeAudioUrl, drawCurrentFrame, isPlaying, onTimeUpdateSec]);

  // Handle external seek requests (e.g. clicking a finding's timestamp in sidebar)
  useEffect(() => {
    if (!seekRequestSec || !videoRef.current) return;
    const target = Math.max(0, Math.min(meta?.durationSec || 0, seekRequestSec.sec));
    videoRef.current.currentTime = target;
    if (audioRef.current && activeAudioUrl) {
      audioRef.current.currentTime = target;
    }
    onTimeUpdateSec(target);
  }, [activeAudioUrl, meta?.durationSec, onTimeUpdateSec, seekRequestSec]);

  // Keep audio element synced when switching between Anonymized and Original audio tracks
  useEffect(() => {
    const audio = audioRef.current;
    const video = videoRef.current;
    if (!audio) return;
    audio.pause();
    audio.load();
    if (video && activeAudioUrl) {
      audio.currentTime = video.currentTime;
      if (!video.paused) {
        void audio.play().catch(() => {});
      }
    }
  }, [activeAudioUrl]);

  const togglePlay = () => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video) return;
    if (video.paused) {
      if (video.ended || video.currentTime >= (meta?.durationSec ?? 0) - 0.05) {
        video.currentTime = 0;
      }
      void video.play().catch(() => {});
      if (audio && activeAudioUrl) {
        audio.currentTime = video.currentTime;
        void audio.play().catch(() => {});
      }
      setIsPlaying(true);
    } else {
      video.pause();
      audio?.pause();
      setIsPlaying(false);
    }
  };

  const seekTo = (sec: number) => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !meta) return;
    const clamped = Math.max(0, Math.min(meta.durationSec, sec));
    video.currentTime = clamped;
    if (audio && activeAudioUrl) {
      audio.currentTime = clamped;
    }
    onTimeUpdateSec(clamped);
  };

  const pointerToVideoCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !meta) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * meta.width;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * meta.height;
    return {
      x: Math.max(0, Math.min(meta.width, x)),
      y: Math.max(0, Math.min(meta.height, y)),
    };
  };

  const findHoveredOcrWord = (x: number, y: number): number | null => {
    if (!currentOcrSnapshot) return null;
    const activeBoxes = resolveActiveVideoBoxesAtTime(
      currentTimeSec,
      faceTracks,
      ocrFindings,
      manualBoxes,
      config
    );
    for (let i = 0; i < currentOcrSnapshot.ocrIndex.words.length; i++) {
      const w = currentOcrSnapshot.ocrIndex.words[i];
      if (
        x >= w.bbox.x - 4 &&
        x <= w.bbox.x + w.bbox.width + 4 &&
        y >= w.bbox.y - 4 &&
        y <= w.bbox.y + w.bbox.height + 4
      ) {
        // Skip if already covered by an active redaction box
        const cx = w.bbox.x + w.bbox.width / 2;
        const cy = w.bbox.y + w.bbox.height / 2;
        const covered = activeBoxes.some(
          (b) =>
            cx >= b.rect.x &&
            cx <= b.rect.x + b.rect.width &&
            cy >= b.rect.y &&
            cy <= b.rect.y + b.rect.height
        );
        if (!covered) return i;
      }
    }
    return null;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointerToVideoCoords(e.clientX, e.clientY);
    if (!pt) return;
    dragStartRef.current = pt;
    setDragRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointerToVideoCoords(e.clientX, e.clientY);
    if (!pt) return;
    if (dragStartRef.current) {
      const s = dragStartRef.current;
      setDragRect({
        x: Math.min(s.x, pt.x),
        y: Math.min(s.y, pt.y),
        width: Math.abs(pt.x - s.x),
        height: Math.abs(pt.y - s.y),
      });
    } else {
      setHoveredOcrWordIdx(findHoveredOcrWord(pt.x, pt.y));
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (dragRect && dragRect.width >= 10 && dragRect.height >= 10) {
      onAddManualVisualBox(dragRect);
    } else if (start) {
      // Short click: either redact hovered unredacted OCR word OR select clicked box
      const wordIdx = findHoveredOcrWord(start.x, start.y);
      if (wordIdx !== null) {
        onRedactOcrWordAtTime(currentTimeSec, wordIdx);
      } else {
        const activeBoxes = resolveActiveVideoBoxesAtTime(
          currentTimeSec,
          faceTracks,
          ocrFindings,
          manualBoxes,
          config
        );
        const hit = [...activeBoxes]
          .reverse()
          .find(
            (b) =>
              start.x >= b.rect.x &&
              start.x <= b.rect.x + b.rect.width &&
              start.y >= b.rect.y &&
              start.y <= b.rect.y + b.rect.height
          );
        onSelectItem(hit ? hit.id : null);
      }
    }
    setDragRect(null);
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current || !meta) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekTo(frac * meta.durationSec);
  };

  // Interactive spoken transcript helpers
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const wordFindingMap = useMemo(() => {
    const map = new Map<number, AudioPiiFinding>();
    for (const f of spokenFindings) {
      if (f.status !== 'accepted') continue;
      for (const w of words) {
        if (w.endChar > f.location.start && w.startChar < f.location.end) {
          map.set(w.index, f);
        }
      }
    }
    return map;
  }, [spokenFindings, words]);

  const handleSpokenWordClick = (word: TranscriptWord, e: React.MouseEvent) => {
    const existing = wordFindingMap.get(word.index);
    if (existing) {
      onSelectItem(existing.id);
      seekTo(existing.startSec);
      return;
    }
    if (e.shiftKey && shiftAnchorWordIdx !== null) {
      const a = Math.min(shiftAnchorWordIdx, word.index);
      const b = Math.max(shiftAnchorWordIdx, word.index);
      const first = words[a];
      const last = words[b];
      if (first && last) onAddManualSpokenSpan(first.startChar, last.endChar, 'PERSON');
      setShiftAnchorWordIdx(null);
      return;
    }
    setShiftAnchorWordIdx(word.index);
    onAddManualSpokenSpan(word.startChar, word.endChar, 'PERSON');
  };

  const isBusy =
    pipelineState.stage !== 'idle' &&
    pipelineState.stage !== 'ready' &&
    pipelineState.stage !== 'error';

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
          const f = e.dataTransfer.files?.[0];
          if (f) onDropFile(f);
        }}
        className={`flex min-h-[420px] min-w-0 flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
          isDragOver
            ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50'
        }`}
      >
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
          <VideoIcon className="h-7 w-7" />
        </div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Drop a video to anonymize faces, on-screen text &amp; speech
        </h2>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Combines tracked face redaction, scene-adaptive EN/DE OCR PII redaction, and phrase-synced
          artificial voice or voice disguise — 100% locally in your browser with metadata-stripped
          MP4 export.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200">
            <Upload className="h-3.5 w-3.5" />
            <span>Choose Video File</span>
            <input
              type="file"
              accept="video/*,.mp4,.webm,.mov"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onDropFile(f);
                e.target.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => onLoadSample(SAMPLE_VIDEOS[0])}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            <span>Try Sample Video</span>
          </button>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[11px] text-slate-400 dark:text-slate-500">
          <span className="flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            100% Browser-Local
          </span>
          <span>•</span>
          <span>MP4, WebM, MOV</span>
          <span>•</span>
          <span>Faces + OCR + Artificial Voice</span>
        </div>

        {pipelineState.stage === 'error' && pipelineState.error && (
          <div className="mt-4 max-w-md rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
            {pipelineState.error}
          </div>
        )}
      </section>
    );
  }

  const totalDur = Math.max(0.1, meta?.durationSec ?? 1);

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
        const f = e.dataTransfer.files?.[0];
        if (f) onDropFile(f);
      }}
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white shadow-xs transition dark:bg-slate-900/60 ${
        isDragOver
          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
          : 'border-slate-200/80 dark:border-slate-800/80'
      }`}
    >
      {/* Hidden muted <video> (drives canvas frames) & synced <audio> (drives anonymized/original sound) */}
      <video
        ref={videoRef}
        src={sourceVideoUrl ?? undefined}
        muted
        playsInline
        preload="auto"
        className="hidden"
        onLoadedData={() => drawCurrentFrame()}
        onSeeked={() => drawCurrentFrame()}
        onEnded={() => {
          setIsPlaying(false);
          audioRef.current?.pause();
        }}
      />
      <audio ref={audioRef} src={activeAudioUrl ?? undefined} preload="auto" />

      {/* Top View + Audio A/B Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-3 py-1.5 dark:border-slate-800/80 dark:bg-slate-950/60">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => onChangeViewMode('redacted')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                viewMode === 'redacted'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Eye className="h-3 w-3" />
              <span>Redacted</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('original_boxes')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                viewMode === 'original_boxes'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Layers className="h-3 w-3" />
              <span>Original + Boxes</span>
            </button>
          </div>

          {meta?.hasAudio && (
            <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => onChangeAudioPreviewTrack('anonymized')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  audioPreviewTrack === 'anonymized'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {config.audioMode === 'mute' ? (
                  <VolumeX className="h-3 w-3" />
                ) : (
                  <Wand2 className="h-3 w-3" />
                )}
                <span>{config.audioMode === 'mute' ? 'Muted' : 'Anon Audio'}</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeAudioPreviewTrack('original')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  audioPreviewTrack === 'original'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                <FileAudio className="h-3 w-3" />
                <span>Orig Audio</span>
              </button>
            </div>
          )}

          {meta && (
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="max-w-[170px] truncate font-medium text-slate-700 dark:text-slate-200">
                {meta.filename}
              </span>
              <span className="font-mono text-[11px]">
                {meta.width}×{meta.height} · {meta.durationSec.toFixed(1)}s
              </span>
              <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {meta.detectedLanguage}
              </span>
            </div>
          )}
        </div>

        <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <ShieldCheck className="h-3 w-3" />
          Metadata stripped on export
        </span>
      </div>

      {/* Banners */}
      {isBusy && (
        <div className="flex items-center justify-between gap-3 border-b border-indigo-200/80 bg-indigo-50/80 px-3 py-1.5 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
          <div className="flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
            <span className="font-medium">{pipelineState.message || 'Processing video…'}</span>
            {typeof pipelineState.progressPct === 'number' && (
              <span className="font-mono text-[11px] opacity-80">
                {Math.round(pipelineState.progressPct)}%
              </span>
            )}
          </div>
          {pipelineState.stage === 'exporting' && (
            <button
              type="button"
              onClick={onCancelExport}
              className="rounded border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-700"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {pipelineState.stage === 'error' && pipelineState.error && (
        <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{pipelineState.error}</span>
        </div>
      )}

      {!isBusy && audioOutputStale && config.audioMode === 'artificial_voice' && meta?.hasAudio && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span>Spoken transcript or voice settings changed. Regenerate audio before export.</span>
          <button
            type="button"
            onClick={onRegenerateAudio}
            className="shrink-0 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
          >
            Regenerate Audio
          </button>
        </div>
      )}

      {!isBusy && modelState.status !== 'ready' && (
        <div className="flex items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50/60 px-3 py-1 text-xs text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-200">
          <div className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Load Local AI to also detect unstructured names &amp; locations in video OCR and speech.</span>
          </div>
          <button
            type="button"
            onClick={onOpenModelModal}
            className="shrink-0 rounded-md bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
          >
            Load Local AI
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>{notice}</span>
          <button type="button" onClick={onClearNotice}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Video Canvas Viewport */}
      <div className="flex min-h-[210px] flex-1 items-center justify-center overflow-hidden bg-slate-950/95 p-3">
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerLeave={() => setHoveredOcrWordIdx(null)}
          className={`max-h-[340px] max-w-full rounded-lg shadow-md ${
            hoveredOcrWordIdx !== null ? 'cursor-pointer' : 'cursor-crosshair'
          }`}
          style={{ width: 'auto', height: 'auto' }}
        />
      </div>

      {/* Playback & Multi-Track Timeline */}
      <div className="border-t border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-slate-800/80 dark:bg-slate-950/50">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!sourceVideoUrl}
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause video' : 'Play video'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <div
            ref={timelineRef}
            onClick={handleTimelineClick}
            className="relative flex-1 cursor-pointer select-none rounded-md border border-slate-200 bg-white px-0 py-1 dark:border-slate-800 dark:bg-slate-900"
          >
            {/* 4 compact swimlanes: Faces, On-Screen OCR, Manual Boxes, Spoken PII */}
            <div className="space-y-1 px-0">
              {/* Faces lane */}
              <div className="relative h-2 w-full bg-slate-100/80 dark:bg-slate-800/60">
                {faceTracks
                  .filter((t) => t.status === 'active')
                  .map((t) => (
                    <div
                      key={t.id}
                      title={`${t.label} (${t.startSec.toFixed(1)}s–${t.endSec.toFixed(1)}s)`}
                      style={{
                        left: `${(t.startSec / totalDur) * 100}%`,
                        width: `${Math.max(1.5, ((t.endSec - t.startSec) / totalDur) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 rounded-xs bg-indigo-500/80"
                    />
                  ))}
              </div>
              {/* On-Screen OCR lane */}
              <div className="relative h-2 w-full bg-slate-100/80 dark:bg-slate-800/60">
                {ocrFindings
                  .filter((f) => f.status === 'active')
                  .map((f) => (
                    <div
                      key={f.id}
                      title={`OCR: ${f.text ?? f.label} (${f.startSec.toFixed(1)}s–${f.endSec.toFixed(1)}s)`}
                      style={{
                        left: `${(f.startSec / totalDur) * 100}%`,
                        width: `${Math.max(1.5, ((f.endSec - f.startSec) / totalDur) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 rounded-xs bg-emerald-500/80"
                    />
                  ))}
                {manualBoxes
                  .filter((m) => m.status === 'active')
                  .map((m) => (
                    <div
                      key={m.id}
                      title={`${m.label} (${m.startSec.toFixed(1)}s–${m.endSec.toFixed(1)}s)`}
                      style={{
                        left: `${(m.startSec / totalDur) * 100}%`,
                        width: `${Math.max(1.5, ((m.endSec - m.startSec) / totalDur) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 rounded-xs bg-amber-500/85"
                    />
                  ))}
              </div>
              {/* Spoken PII lane */}
              <div className="relative h-2 w-full bg-slate-100/80 dark:bg-slate-800/60">
                {spokenFindings
                  .filter((f) => f.status === 'accepted')
                  .map((f) => (
                    <div
                      key={f.id}
                      title={`Spoken: ${f.text} (${f.startSec.toFixed(1)}s–${f.endSec.toFixed(1)}s)`}
                      style={{
                        left: `${(f.startSec / totalDur) * 100}%`,
                        width: `${Math.max(1.5, ((f.endSec - f.startSec) / totalDur) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 rounded-xs bg-rose-500/80"
                    />
                  ))}
              </div>
            </div>

            {/* Playhead */}
            <div
              style={{ left: `${Math.min(100, (currentTimeSec / totalDur) * 100)}%` }}
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white"
            />
          </div>

          <div className="shrink-0 font-mono text-[11px] text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {formatTime(currentTimeSec)}
            </span>{' '}
            / {formatTime(totalDur)}
          </div>
        </div>

        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-xs bg-indigo-500" /> Faces
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-xs bg-emerald-500" /> On-Screen Text
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-xs bg-amber-500" /> Manual Boxes
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-xs bg-rose-500" /> Spoken PII
            </span>
          </div>
          <span>Drag on frame to add manual box · Click any on-screen OCR word to redact</span>
        </div>
      </div>

      {/* Compact Spoken Transcript Panel */}
      {meta?.hasAudio && (
        <div className="flex h-[175px] shrink-0 flex-col border-t border-slate-200/80 dark:border-slate-800/80">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-1 dark:border-slate-800/80">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'interactive', label: 'Spoken Transcript', icon: AudioLines },
                  { id: 'edit', label: 'Edit ASR Text', icon: Edit3 },
                  { id: 'preview', label: 'Anonymized Script', icon: Eye },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTranscriptTab(id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    transcriptTab === id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {transcriptTab === 'interactive' && (
              <span className="hidden text-[10px] text-slate-400 md:inline">
                Click any spoken word to redact · Shift+click for phrase
              </span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            {transcriptTab === 'interactive' && (
              <div className="flex flex-wrap items-baseline gap-x-1 gap-y-1 text-xs leading-6 text-slate-800 dark:text-slate-200">
                {words.length === 0 ? (
                  <span className="italic text-slate-400">
                    {isBusy ? 'Transcribing video speech…' : 'No speech detected in audio track.'}
                  </span>
                ) : (
                  words.map((word) => {
                    const finding = wordFindingMap.get(word.index);
                    const isActiveWord =
                      currentTimeSec >= word.startSec && currentTimeSec <= word.endSec;

                    if (finding) {
                      const catMeta = CATEGORY_META_MAP[finding.category];
                      const ent = entityMap.get(finding.entityId);
                      const effAction = finding.actionOverride ?? config.spokenPiiAction;
                      const isFirst = word.index === finding.wordStartIdx;
                      return (
                        <button
                          key={word.index}
                          type="button"
                          onClick={(e) => handleSpokenWordClick(word, e)}
                          className={`inline-flex items-center gap-1 rounded border px-1 py-0.2 font-medium ${
                            finding.id === selectedItemId
                              ? 'border-indigo-500 bg-indigo-100 text-indigo-950 dark:bg-indigo-900/60 dark:text-indigo-100'
                              : 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
                          }`}
                        >
                          <span className="line-through decoration-rose-400">{word.text}</span>
                          {isFirst && config.audioMode === 'artificial_voice' && (
                            <span className="rounded bg-white/80 px-1 text-[10px] font-semibold text-indigo-700 dark:bg-slate-900/80 dark:text-indigo-300">
                              {effAction === 'beep'
                                ? 'BEEP'
                                : effAction === 'remove'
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
                        onClick={(e) => handleSpokenWordClick(word, e)}
                        className={`rounded px-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/40 ${
                          isActiveWord
                            ? 'bg-indigo-100 font-semibold text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100'
                            : ''
                        }`}
                      >
                        {word.text}
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {transcriptTab === 'edit' && (
              <div className="flex flex-col gap-1.5">
                <textarea
                  aria-label="Edit video ASR transcript"
                  value={draftTranscript}
                  onChange={(e) => setDraftTranscript(e.target.value)}
                  rows={3}
                  className="min-h-[82px] w-full resize-none rounded-md border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={draftTranscript.trim() === transcriptText.trim()}
                    onClick={() => {
                      onApplyEditedTranscript(draftTranscript);
                      setTranscriptTab('interactive');
                    }}
                    className="flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    <Check className="h-3 w-3" />
                    <span>Apply &amp; Rescan</span>
                  </button>
                </div>
              </div>
            )}

            {transcriptTab === 'preview' && (
              <div className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {anonymizedTranscript || (
                  <span className="italic text-slate-400">No anonymized script yet.</span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
