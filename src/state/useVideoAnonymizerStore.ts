import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWorkersClient,
  type VoiceAvailability,
} from '../core/audio/audioWorkersClient';
import {
  renderOriginalMaskedAudio,
  type MaskInterval,
} from '../core/audio/dspVoiceDisguise';
import {
  alignFindingsToWords,
  buildTranscriptFromWhisperChunks,
  detectTranscriptLanguage,
  reconcileEditedTranscriptWords,
} from '../core/audio/transcriptAligner';
import {
  VOICE_PRESETS,
  getVoicePresetById,
  type AudioLanguage,
  type AudioPiiFinding,
  type ManualAudioRegion,
  type OriginalMaskStyle,
  type SpokenPiiAction,
  type TranscriptWord,
} from '../core/audio/types';
import {
  encodePcmToWavBlob,
  mixToMono,
  resamplePcm,
} from '../core/audio/wavEncoder';
import { buildEntitiesForFindings, normalizeLookupKey } from '../core/entities';
import {
  buildAllOcrTextFindings,
  buildOcrPiiFindings,
  buildOcrTextIndex,
} from '../core/image/ocrPiiAligner';
import type { ImageRect, ImageRedactionStyle } from '../core/image/types';
import { VisionWorkerClient } from '../core/image/visionWorkerClient';
import { mergeDetections } from '../core/mergeFindings';
import { generatePseudonym } from '../core/pseudonyms';
import { runRuleDetectors } from '../core/rules';
import type {
  Entity,
  PiiCategory,
  PseudonymMappingKey,
  RawDetection,
} from '../core/types';
import {
  DEFAULT_VIDEO_CONFIG,
  type SampleVideoDef,
  type VideoAudioMode,
  type VideoConfig,
  type VideoEditableSnapshot,
  type VideoFaceTrack,
  type VideoMeta,
  type VideoOcrFrameSnapshot,
  type VideoPipelineState,
  type VideoViewMode,
  type VideoVisualFinding,
} from '../core/video/types';
import {
  buildPhraseSyncedSpokenPlan,
  placePhraseSyncedAudio,
} from '../core/video/videoAudioSync';
import { exportSanitizedVideo } from '../core/video/videoExporter';
import {
  buildFaceTracks,
  detectHardSceneCuts,
  mergeOcrKeyframeFindings,
  refineOcrFindingOnsets,
  selectOcrSampleTimes,
  type FrameLumaThumb,
  type SampledFacesFrame,
} from '../core/video/videoTracker';

const MAX_UNDO = 40;

export interface UseVideoAnonymizerOptions {
  nerModelReady: boolean;
  scanExternalText: (
    text: string
  ) => Promise<{ detections: RawDetection[]; usedMl: boolean }>;
  sharedMappingKey: PseudonymMappingKey;
  seed: number;
  dateShiftDays: number;
  onSyncEntitiesToMappingKey: (entities: Entity[]) => void;
}

function defaultVoiceForLanguage(lang: 'en' | 'de'): string {
  return lang === 'de' ? 'de_DE-eva_k-x_low' : 'en_US-lessac-medium';
}

async function seekDetachedVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const target = Math.max(0, Math.min(video.duration || timeSec, timeSec));
  if (Math.abs(video.currentTime - target) < 0.005 && video.readyState >= 2) return;
  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Failed to seek video frame.'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.currentTime = target;
  });
}

async function loadVideoMetadata(url: string): Promise<{
  video: HTMLVideoElement;
  width: number;
  height: number;
  durationSec: number;
}> {
  const video = document.createElement('video');
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not decode this video format in the browser.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.load();
  });

  return {
    video,
    width: video.videoWidth || 640,
    height: video.videoHeight || 360,
    durationSec: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1,
  };
}

async function tryDecodeVideoAudio(
  arrayBuffer: ArrayBuffer
): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    if (decoded.length === 0 || decoded.numberOfChannels === 0) return null;
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      channels.push(new Float32Array(decoded.getChannelData(c)));
    }
    return {
      samples: mixToMono(channels),
      sampleRate: decoded.sampleRate,
    };
  } catch {
    // Video has no decodable audio track (silent clip)
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function useVideoAnonymizerStore(opts: UseVideoAnonymizerOptions) {
  const {
    nerModelReady,
    scanExternalText,
    sharedMappingKey,
    seed,
    dateShiftDays,
    onSyncEntitiesToMappingKey,
  } = opts;

  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [sourceVideoUrl, setSourceVideoUrl] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<VideoViewMode>('redacted');
  const [audioPreviewTrack, setAudioPreviewTrack] = useState<'anonymized' | 'original'>(
    'anonymized'
  );

  // Visual findings & cached OCR snapshots
  const [faceTracks, setFaceTracks] = useState<VideoFaceTrack[]>([]);
  const [ocrSnapshots, setOcrSnapshots] = useState<VideoOcrFrameSnapshot[]>([]);
  const [ocrFindings, setOcrFindings] = useState<VideoVisualFinding[]>([]);
  const [manualBoxes, setManualBoxes] = useState<VideoVisualFinding[]>([]);

  // Audio state
  const [originalAudioPcm, setOriginalAudioPcm] = useState<Float32Array | null>(null);
  const [originalAudioRate, setOriginalAudioRate] = useState<number>(16000);
  const [originalAudioUrl, setOriginalAudioUrl] = useState<string | null>(null);

  const [anonymizedAudioPcm, setAnonymizedAudioPcm] = useState<Float32Array | null>(null);
  const [anonymizedAudioRate, setAnonymizedAudioRate] = useState<number>(22050);
  const [anonymizedAudioUrl, setAnonymizedAudioUrl] = useState<string | null>(null);
  const [audioOutputStale, setAudioOutputStale] = useState<boolean>(false);

  const [transcriptText, setTranscriptText] = useState<string>('');
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [spokenFindings, setSpokenFindings] = useState<AudioPiiFinding[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [manualAudioRegions, setManualAudioRegions] = useState<ManualAudioRegion[]>([]);

  const [config, setConfig] = useState<VideoConfig>(DEFAULT_VIDEO_CONFIG);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [past, setPast] = useState<VideoEditableSnapshot[]>([]);
  const [future, setFuture] = useState<VideoEditableSnapshot[]>([]);

  const [pipelineState, setPipelineState] = useState<VideoPipelineState>({
    stage: 'idle',
    usedMlPii: false,
  });

  const [voiceAvailability, setVoiceAvailability] = useState<Record<string, VoiceAvailability>>(
    () => {
      const init: Record<string, VoiceAvailability> = {};
      for (const v of VOICE_PRESETS) {
        init[v.id] = {
          voiceId: v.id,
          availableLocally: v.bundled,
          cachedInBrowser: false,
          loaded: false,
        };
      }
      return init;
    }
  );

  const visionRef = useRef<VisionWorkerClient | null>(null);
  const audioRef = useRef<AudioWorkersClient | null>(null);
  const opSeqRef = useRef(0);
  const assetIdRef = useRef('vid_init');
  const exportAbortRef = useRef<AbortController | null>(null);

  const videoUrlRef = useRef<string | null>(null);
  const origAudioUrlRef = useRef<string | null>(null);
  const anonAudioUrlRef = useRef<string | null>(null);
  const lastRawBufRef = useRef<{ buffer: ArrayBuffer; filename: string; sizeBytes: number; langHint?: 'en' | 'de' } | null>(null);
  const lastThumbsRef = useRef<{ thumbs: FrameLumaThumb[]; sampleIntervalSec: number }>({
    thumbs: [],
    sampleIntervalSec: 0.2,
  });

  const getVision = useCallback(() => {
    if (!visionRef.current) visionRef.current = new VisionWorkerClient();
    return visionRef.current;
  }, []);

  const getAudio = useCallback(() => {
    if (!audioRef.current) audioRef.current = new AudioWorkersClient();
    return audioRef.current;
  }, []);

  const replaceUrl = (
    ref: React.MutableRefObject<string | null>,
    setter: (v: string | null) => void,
    blob: Blob | null
  ) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
    if (blob) {
      const u = URL.createObjectURL(blob);
      ref.current = u;
      setter(u);
    } else {
      setter(null);
    }
  };

  const refreshVoices = useCallback(async () => {
    try {
      const list = await getAudio().checkVoices();
      const map: Record<string, VoiceAvailability> = {};
      for (const v of list) map[v.voiceId] = v;
      setVoiceAvailability(map);
    } catch {
      // ignore
    }
  }, [getAudio]);

  useEffect(() => {
    void refreshVoices();
    return () => {
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      if (origAudioUrlRef.current) URL.revokeObjectURL(origAudioUrlRef.current);
      if (anonAudioUrlRef.current) URL.revokeObjectURL(anonAudioUrlRef.current);
      void visionRef.current?.dispose();
      visionRef.current = null;
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, [refreshVoices]);

  // Derived spoken phrase plan & anonymized transcript text
  const spokenPlan = useMemo(
    () =>
      buildPhraseSyncedSpokenPlan({
        transcriptText,
        words,
        findings: spokenFindings,
        entities,
        defaultAction: config.spokenPiiAction,
        dateShiftDays,
        durationSec: meta?.durationSec ?? 1,
      }),
    [config.spokenPiiAction, dateShiftDays, entities, meta?.durationSec, spokenFindings, transcriptText, words]
  );

  // Rebuild OCR findings from cached OCR snapshots (used on scan & instant Redact All Text toggle!)
  const rebuildOcrFindingsFromSnapshots = useCallback(
    async (
      snapshots: VideoOcrFrameSnapshot[],
      redactAllText: boolean,
      frameWidth: number,
      frameHeight: number
    ): Promise<{ findings: VideoVisualFinding[]; usedMl: boolean }> => {
      let usedMl = false;
      const perFrame: Array<{
        timeSec: number;
        endSec: number;
        findings: ReturnType<typeof buildAllOcrTextFindings>;
      }> = [];

      for (const snap of snapshots) {
        if (redactAllText) {
          perFrame.push({
            timeSec: snap.timeSec,
            endSec: snap.endSec,
            findings: buildAllOcrTextFindings(snap.ocrIndex, frameWidth, frameHeight),
          });
        } else {
          const text = snap.ocrIndex.text;
          if (!text.trim()) {
            perFrame.push({ timeSec: snap.timeSec, endSec: snap.endSec, findings: [] });
            continue;
          }
          let mlDets: RawDetection[] = [];
          if (nerModelReady) {
            const mlRes = await scanExternalText(text);
            mlDets = mlRes.detections;
            if (mlRes.usedMl) usedMl = true;
          }
          const imgFindings = buildOcrPiiFindings(
            snap.ocrIndex,
            mlDets,
            frameWidth,
            frameHeight
          );
          perFrame.push({
            timeSec: snap.timeSec,
            endSec: snap.endSec,
            findings: imgFindings,
          });
        }
      }

      const sceneCuts = detectHardSceneCuts(lastThumbsRef.current.thumbs);
      const merged = mergeOcrKeyframeFindings(perFrame, sceneCuts);
      const refined = refineOcrFindingOnsets(
        merged,
        lastThumbsRef.current.thumbs,
        frameWidth,
        frameHeight,
        lastThumbsRef.current.sampleIntervalSec,
        snapshots[snapshots.length - 1]?.endSec
      );
      return { findings: refined, usedMl };
    },
    [nerModelReady, scanExternalText]
  );

  // Instant Original Mask DSP re-render
  const renderOriginalAudioMaskNow = useCallback(
    (
      srcPcm: Float32Array,
      srcRate: number,
      currentSpoken: AudioPiiFinding[],
      currentManualRegions: ManualAudioRegion[],
      currentConfig: VideoConfig
    ) => {
      const intervals: MaskInterval[] = [];
      for (const f of currentSpoken) {
        if (f.status !== 'accepted') continue;
        intervals.push({
          startSec: f.startSec,
          endSec: f.endSec,
          style: f.maskStyleOverride ?? currentConfig.originalMaskStyle,
        });
      }
      for (const r of currentManualRegions) {
        if (r.status !== 'accepted') continue;
        intervals.push({
          startSec: r.startSec,
          endSec: r.endSec,
          style: r.maskStyle ?? currentConfig.originalMaskStyle,
        });
      }

      const masked = renderOriginalMaskedAudio({
        sourceSamples: srcPcm,
        sampleRate: srcRate,
        intervals,
        paddingMs: currentConfig.maskPaddingMs,
        voiceDisguiseEnabled: currentConfig.voiceDisguiseEnabled,
        voiceDisguisePitchSemitones: currentConfig.voiceDisguisePitchSemitones,
        voiceDisguiseFormantShift: currentConfig.voiceDisguiseFormantShift,
      });

      setAnonymizedAudioPcm(masked);
      setAnonymizedAudioRate(srcRate);
      replaceUrl(anonAudioUrlRef, setAnonymizedAudioUrl, encodePcmToWavBlob(masked, srcRate, 1));
      setAudioOutputStale(false);
    },
    []
  );

  // Synthesize phrase-synced Artificial Voice aligned to Whisper timestamps
  const synthesizeVideoArtificialVoice = useCallback(
    async (
      currentTranscript: string,
      currentWords: TranscriptWord[],
      currentSpoken: AudioPiiFinding[],
      currentEntities: Entity[],
      currentConfig: VideoConfig,
      durationSec: number,
      seq?: number
    ) => {
      const mySeq = seq ?? ++opSeqRef.current;
      const plan = buildPhraseSyncedSpokenPlan({
        transcriptText: currentTranscript,
        words: currentWords,
        findings: currentSpoken,
        entities: currentEntities,
        defaultAction: currentConfig.spokenPiiAction,
        dateShiftDays,
        durationSec,
      });

      const preset = getVoicePresetById(currentConfig.voiceId);
      setPipelineState((prev) => ({
        ...prev,
        stage: 'synthesizing_audio',
        message: `Synthesizing phrase-synced artificial voice (${preset.shortLabel})…`,
        progressPct: 0,
        error: undefined,
      }));

      try {
        // Flatten all text segments across phrases for a single fast batch TTS worker call
        const flatTexts: string[] = [];
        for (const ph of plan.phrases) {
          for (const seg of ph.segments) {
            if (seg.kind === 'text') flatTexts.push(seg.text);
          }
        }

        const ttsRes = await getAudio().synthesize(
          preset.id,
          flatTexts,
          currentConfig.speakingSpeed,
          (p) => {
            if (opSeqRef.current !== mySeq) return;
            setPipelineState((prev) => ({ ...prev, progressPct: p.progressPct }));
          }
        );

        if (opSeqRef.current !== mySeq) return;

        let textCursor = 0;
        const timedPhrases = plan.phrases.map((ph) => ({
          startSec: ph.startSec,
          endSec: ph.endSec,
          chunks: ph.segments.map((seg) => {
            if (seg.kind === 'text') {
              return {
                kind: 'pcm' as const,
                samples: ttsRes.pcmChunks[textCursor++] ?? new Float32Array(0),
              };
            }
            if (seg.kind === 'beep') {
              return { kind: 'beep' as const, durationSec: 0.34 };
            }
            return { kind: 'pause' as const, durationSec: seg.durationMs / 1000 };
          }),
        }));

        const syncedPcm = placePhraseSyncedAudio({
          phrases: timedPhrases,
          sampleRate: ttsRes.sampleRate,
          totalDurationSec: durationSec,
          pitchSemitones: currentConfig.pitchSemitones,
        });

        setAnonymizedAudioPcm(syncedPcm);
        setAnonymizedAudioRate(ttsRes.sampleRate);
        replaceUrl(
          anonAudioUrlRef,
          setAnonymizedAudioUrl,
          encodePcmToWavBlob(syncedPcm, ttsRes.sampleRate, 1)
        );
        setAudioOutputStale(false);
        setAudioPreviewTrack('anonymized');

        setPipelineState((prev) => ({
          ...prev,
          stage: 'ready',
          message: undefined,
          progressPct: 100,
          error: undefined,
        }));
        void refreshVoices();
      } catch (err) {
        if (opSeqRef.current !== mySeq) return;
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [dateShiftDays, getAudio, refreshVoices]
  );

  const runSpokenPiiScan = useCallback(
    async (
      text: string,
      timedWords: TranscriptWord[],
      durationSec: number,
      existingManual: AudioPiiFinding[] = []
    ): Promise<{ findings: AudioPiiFinding[]; entities: Entity[]; usedMl: boolean }> => {
      const ruleDets = runRuleDetectors(text);
      let mlDets: RawDetection[] = [];
      let usedMl = false;
      if (text.trim()) {
        const res = await scanExternalText(text);
        mlDets = res.detections;
        usedMl = res.usedMl;
      }
      const merged = mergeDetections(
        text,
        assetIdRef.current,
        [...ruleDets, ...mlDets],
        existingManual
      );
      const clustered = buildEntitiesForFindings(merged, text, seed, sharedMappingKey);
      const aligned = alignFindingsToWords(clustered.findings, timedWords, durationSec);
      const manualMap = new Map(existingManual.map((m) => [m.id, m]));
      const finalFindings = aligned.map((f) => {
        const prev = manualMap.get(f.id);
        return prev
          ? { ...f, actionOverride: prev.actionOverride, maskStyleOverride: prev.maskStyleOverride }
          : f;
      });
      onSyncEntitiesToMappingKey(clustered.entities);
      return { findings: finalFindings, entities: clustered.entities, usedMl };
    },
    [onSyncEntitiesToMappingKey, scanExternalText, seed, sharedMappingKey]
  );

  const commitHistory = useCallback(
    (next: Partial<VideoEditableSnapshot>, markAudioStaleIfArtificial = false) => {
      const snap: VideoEditableSnapshot = {
        faceTracks,
        ocrFindings,
        manualBoxes,
        transcriptText,
        words,
        spokenFindings,
        entities,
        manualAudioRegions,
        config,
      };
      setPast((p) => [...p.slice(-(MAX_UNDO - 1)), snap]);
      setFuture([]);

      const nextSpoken = next.spokenFindings ?? spokenFindings;
      const nextManualAudio = next.manualAudioRegions ?? manualAudioRegions;
      const nextConfig = next.config ?? config;

      if (next.faceTracks !== undefined) setFaceTracks(next.faceTracks);
      if (next.ocrFindings !== undefined) setOcrFindings(next.ocrFindings);
      if (next.manualBoxes !== undefined) setManualBoxes(next.manualBoxes);
      if (next.transcriptText !== undefined) setTranscriptText(next.transcriptText);
      if (next.words !== undefined) setWords(next.words);
      if (next.spokenFindings !== undefined) setSpokenFindings(nextSpoken);
      if (next.entities !== undefined) setEntities(next.entities);
      if (next.manualAudioRegions !== undefined) setManualAudioRegions(nextManualAudio);
      if (next.config !== undefined) setConfig(nextConfig);

      if (originalAudioPcm && nextConfig.audioMode === 'original_mask' && markAudioStaleIfArtificial) {
        renderOriginalAudioMaskNow(
          originalAudioPcm,
          originalAudioRate,
          nextSpoken,
          nextManualAudio,
          nextConfig
        );
      } else if (nextConfig.audioMode === 'mute') {
        setAnonymizedAudioPcm(null);
        replaceUrl(anonAudioUrlRef, setAnonymizedAudioUrl, null);
        setAudioOutputStale(false);
      } else if (markAudioStaleIfArtificial && meta?.hasAudio && nextConfig.audioMode === 'artificial_voice') {
        setAudioOutputStale(true);
      }
    },
    [
      config,
      entities,
      faceTracks,
      manualAudioRegions,
      manualBoxes,
      meta?.hasAudio,
      ocrFindings,
      originalAudioPcm,
      originalAudioRate,
      renderOriginalAudioMaskNow,
      spokenFindings,
      transcriptText,
      words,
    ]
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const snap = prev[prev.length - 1];
      setFuture((f) => [
        {
          faceTracks,
          ocrFindings,
          manualBoxes,
          transcriptText,
          words,
          spokenFindings,
          entities,
          manualAudioRegions,
          config,
        },
        ...f.slice(0, MAX_UNDO - 1),
      ]);
      setFaceTracks(snap.faceTracks);
      setOcrFindings(snap.ocrFindings);
      setManualBoxes(snap.manualBoxes);
      setTranscriptText(snap.transcriptText);
      setWords(snap.words);
      setSpokenFindings(snap.spokenFindings);
      setEntities(snap.entities);
      setManualAudioRegions(snap.manualAudioRegions);
      setConfig(snap.config);
      if (originalAudioPcm && snap.config.audioMode === 'original_mask') {
        renderOriginalAudioMaskNow(
          originalAudioPcm,
          originalAudioRate,
          snap.spokenFindings,
          snap.manualAudioRegions,
          snap.config
        );
      } else if (meta?.hasAudio && snap.config.audioMode === 'artificial_voice') {
        setAudioOutputStale(true);
      }
      return prev.slice(0, -1);
    });
  }, [
    config,
    entities,
    faceTracks,
    manualAudioRegions,
    manualBoxes,
    meta?.hasAudio,
    ocrFindings,
    originalAudioPcm,
    originalAudioRate,
    renderOriginalAudioMaskNow,
    spokenFindings,
    transcriptText,
    words,
  ]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const snap = prev[0];
      setPast((p) => [
        ...p.slice(-(MAX_UNDO - 1)),
        {
          faceTracks,
          ocrFindings,
          manualBoxes,
          transcriptText,
          words,
          spokenFindings,
          entities,
          manualAudioRegions,
          config,
        },
      ]);
      setFaceTracks(snap.faceTracks);
      setOcrFindings(snap.ocrFindings);
      setManualBoxes(snap.manualBoxes);
      setTranscriptText(snap.transcriptText);
      setWords(snap.words);
      setSpokenFindings(snap.spokenFindings);
      setEntities(snap.entities);
      setManualAudioRegions(snap.manualAudioRegions);
      setConfig(snap.config);
      if (originalAudioPcm && snap.config.audioMode === 'original_mask') {
        renderOriginalAudioMaskNow(
          originalAudioPcm,
          originalAudioRate,
          snap.spokenFindings,
          snap.manualAudioRegions,
          snap.config
        );
      } else if (meta?.hasAudio && snap.config.audioMode === 'artificial_voice') {
        setAudioOutputStale(true);
      }
      return prev.slice(1);
    });
  }, [
    config,
    entities,
    faceTracks,
    manualAudioRegions,
    manualBoxes,
    meta?.hasAudio,
    ocrFindings,
    originalAudioPcm,
    originalAudioRate,
    renderOriginalAudioMaskNow,
    spokenFindings,
    transcriptText,
    words,
  ]);

  // Full ingestion pipeline: Load -> Sample Faces + Scene Thumbs -> OCR Keyframes -> Audio STT + PII + Voice
  const processVideoBuffer = useCallback(
    async (
      arrayBuffer: ArrayBuffer,
      filename: string,
      sizeBytes: number,
      mimeType: string,
      langHint?: 'en' | 'de'
    ) => {
      const mySeq = ++opSeqRef.current;
      assetIdRef.current = `vid_${Date.now().toString(36)}`;
      lastRawBufRef.current = { buffer: arrayBuffer, filename, sizeBytes, langHint };

      setNotice(null);
      setSelectedItemId(null);
      setPast([]);
      setFuture([]);
      setFaceTracks([]);
      setOcrSnapshots([]);
      setOcrFindings([]);
      setManualBoxes([]);
      setTranscriptText('');
      setWords([]);
      setSpokenFindings([]);
      setEntities([]);
      setManualAudioRegions([]);
      setAudioOutputStale(false);
      replaceUrl(origAudioUrlRef, setOriginalAudioUrl, null);
      replaceUrl(anonAudioUrlRef, setAnonymizedAudioUrl, null);
      setOriginalAudioPcm(null);
      setAnonymizedAudioPcm(null);

      setPipelineState({
        stage: 'loading',
        message: 'Loading video & extracting audio track locally…',
        usedMlPii: false,
      });

      const blob = new Blob([arrayBuffer], { type: mimeType || 'video/mp4' });
      replaceUrl(videoUrlRef, setSourceVideoUrl, blob);
      const vidUrl = videoUrlRef.current!;

      let detachedVideo: HTMLVideoElement | null = null;

      try {
        const [{ video, width, height, durationSec }, decodedAudio] = await Promise.all([
          loadVideoMetadata(vidUrl),
          tryDecodeVideoAudio(arrayBuffer),
        ]);
        detachedVideo = video;
        if (opSeqRef.current !== mySeq) return;

        const hasAudio = Boolean(decodedAudio && decodedAudio.samples.length > 0);
        if (decodedAudio) {
          setOriginalAudioPcm(decodedAudio.samples);
          setOriginalAudioRate(decodedAudio.sampleRate);
          replaceUrl(
            origAudioUrlRef,
            setOriginalAudioUrl,
            encodePcmToWavBlob(decodedAudio.samples, decodedAudio.sampleRate, 1)
          );
        }

        const nextMeta: VideoMeta = {
          filename,
          durationSec,
          width,
          height,
          sizeBytes,
          hasAudio,
          detectedLanguage: langHint ?? 'en',
        };
        setMeta(nextMeta);

        // 1. Sample faces (~5 fps, adaptive on long clips) & collect 64x36 scene-diff thumbs in one pass
        const sampleIntervalSec = Math.max(0.2, durationSec / 120);
        const sampleTimes: number[] = [];
        for (let t = 0.05; t < durationSec; t += sampleIntervalSec) {
          sampleTimes.push(Math.min(durationSec - 0.02, t));
        }
        if (sampleTimes.length === 0) sampleTimes.push(0);

        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 64;
        thumbCanvas.height = 36;
        const thumbCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });

        const faceSamples: SampledFacesFrame[] = [];
        const thumbs: FrameLumaThumb[] = [];
        const tFacesStart = performance.now();

        setPipelineState({
          stage: 'scanning_faces',
          message: `Scanning faces across ${sampleTimes.length} keyframes…`,
          progressPct: 0,
          usedMlPii: false,
        });

        for (let i = 0; i < sampleTimes.length; i++) {
          if (opSeqRef.current !== mySeq) return;
          const t = sampleTimes[i];
          await seekDetachedVideo(video, t);

          if (thumbCtx) {
            thumbCtx.drawImage(video, 0, 0, 64, 36);
            const data = thumbCtx.getImageData(0, 0, 64, 36).data;
            const luma = new Uint8Array(64 * 36);
            for (let p = 0; p < luma.length; p++) {
              const o = p * 4;
              luma[p] = Math.round(0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
            }
            thumbs.push({ timeSec: t, width: 64, height: 36, luma });
          }

          if (config.detectFaces) {
            const res = await getVision().detectFaces(video, width, height, 0.65);
            faceSamples.push({ timeSec: t, faces: res.faces });
          }

          setPipelineState((prev) => ({
            ...prev,
            progressPct: Math.round(((i + 1) / sampleTimes.length) * 100),
          }));
        }

        if (opSeqRef.current !== mySeq) return;
        lastThumbsRef.current = { thumbs, sampleIntervalSec };
        const facesDurationMs = Math.round(performance.now() - tFacesStart);
        const tracks = buildFaceTracks(faceSamples, width, height, durationSec, sampleIntervalSec);
        setFaceTracks(tracks);

        // 2. Scene-change + periodic OCR keyframes
        const tOcrStart = performance.now();
        let usedMlOverall = false;
        const collectedSnapshots: VideoOcrFrameSnapshot[] = [];

        if (config.detectTextPii || config.redactAllText) {
          const ocrTimes = selectOcrSampleTimes(thumbs, durationSec);
          setPipelineState({
            stage: 'scanning_ocr',
            message: `Scanning on-screen text across ${ocrTimes.length} scene keyframes…`,
            progressPct: 0,
            facesDurationMs,
            usedMlPii: false,
          });

          for (let i = 0; i < ocrTimes.length; i++) {
            if (opSeqRef.current !== mySeq) return;
            const t = ocrTimes[i];
            const endSec = i + 1 < ocrTimes.length ? ocrTimes[i + 1] : durationSec;
            await seekDetachedVideo(video, t);
            const ocrRes = await getVision().runOcr(video, width, height);
            const ocrIndex = buildOcrTextIndex(ocrRes.words);
            collectedSnapshots.push({
              timeSec: i === 0 ? 0 : t,
              endSec,
              words: ocrRes.words,
              ocrIndex,
            });
            setPipelineState((prev) => ({
              ...prev,
              progressPct: Math.round(((i + 1) / ocrTimes.length) * 100),
            }));
          }

          if (opSeqRef.current !== mySeq) return;
          setOcrSnapshots(collectedSnapshots);
          const builtOcr = await rebuildOcrFindingsFromSnapshots(
            collectedSnapshots,
            config.redactAllText,
            width,
            height
          );
          if (opSeqRef.current !== mySeq) return;
          setOcrFindings(builtOcr.findings);
          usedMlOverall = builtOcr.usedMl;
        }
        const ocrDurationMs = Math.round(performance.now() - tOcrStart);

        // Release detached video element before audio pipeline
        video.pause();
        video.src = '';
        video.load();
        detachedVideo = null;

        // 3. Audio Track Pipeline (Whisper STT -> Hybrid PII -> Phrase-synced Artificial Voice or Original Mask)
        const tAudioStart = performance.now();
        if (decodedAudio && config.audioMode !== 'mute') {
          setPipelineState({
            stage: 'transcribing',
            message: 'Transcribing spoken audio with Whisper Base…',
            progressPct: 0,
            facesDurationMs,
            ocrDurationMs,
            usedMlPii: usedMlOverall,
          });

          const pcm16k = resamplePcm(decodedAudio.samples, decodedAudio.sampleRate, 16000);
          const targetLang: AudioLanguage = langHint ?? config.language;
          const tr = await getAudio().transcribe(pcm16k, targetLang, (p) => {
            if (opSeqRef.current !== mySeq) return;
            setPipelineState((prev) => ({ ...prev, progressPct: p.progressPct }));
          });
          if (opSeqRef.current !== mySeq) return;

          const builtTr = buildTranscriptFromWhisperChunks(tr.chunks, tr.text, durationSec);
          const detectedLang =
            targetLang !== 'auto'
              ? targetLang
              : detectTranscriptLanguage(builtTr.transcriptText);

          setMeta((prev) => (prev ? { ...prev, detectedLanguage: detectedLang } : prev));
          setTranscriptText(builtTr.transcriptText);
          setWords(builtTr.words);

          let nextConfig = config;
          if (getVoicePresetById(config.voiceId).language !== detectedLang) {
            nextConfig = { ...config, voiceId: defaultVoiceForLanguage(detectedLang) };
            setConfig(nextConfig);
          }

          setPipelineState({
            stage: 'scanning_pii',
            message: 'Detecting spoken PII…',
            facesDurationMs,
            ocrDurationMs,
            usedMlPii: usedMlOverall || nerModelReady,
          });

          const pii = await runSpokenPiiScan(
            builtTr.transcriptText,
            builtTr.words,
            durationSec,
            []
          );
          if (opSeqRef.current !== mySeq) return;
          setSpokenFindings(pii.findings);
          setEntities(pii.entities);
          usedMlOverall = usedMlOverall || pii.usedMl;

          if (nextConfig.audioMode === 'original_mask') {
            setPipelineState({
              stage: 'rendering_mask',
              message: 'Rendering voice disguise & masked audio intervals…',
              facesDurationMs,
              ocrDurationMs,
              usedMlPii: usedMlOverall,
            });
            renderOriginalAudioMaskNow(
              decodedAudio.samples,
              decodedAudio.sampleRate,
              pii.findings,
              [],
              nextConfig
            );
            setPipelineState({
              stage: 'ready',
              facesDurationMs,
              ocrDurationMs,
              audioDurationMs: Math.round(performance.now() - tAudioStart),
              usedMlPii: usedMlOverall,
            });
          } else {
            await synthesizeVideoArtificialVoice(
              builtTr.transcriptText,
              builtTr.words,
              pii.findings,
              pii.entities,
              nextConfig,
              durationSec,
              mySeq
            );
            setPipelineState((prev) => ({
              ...prev,
              facesDurationMs,
              ocrDurationMs,
              audioDurationMs: Math.round(performance.now() - tAudioStart),
              usedMlPii: usedMlOverall,
            }));
          }
        } else {
          setPipelineState({
            stage: 'ready',
            facesDurationMs,
            ocrDurationMs,
            usedMlPii: usedMlOverall,
          });
        }
      } catch (err) {
        if (detachedVideo) {
          detachedVideo.pause();
          detachedVideo.src = '';
          detachedVideo.load();
        }
        if (opSeqRef.current !== mySeq) return;
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [
      config,
      getAudio,
      getVision,
      nerModelReady,
      rebuildOcrFindingsFromSnapshots,
      renderOriginalAudioMaskNow,
      runSpokenPiiScan,
      synthesizeVideoArtificialVoice,
    ]
  );

  const loadVideoFile = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      await processVideoBuffer(buf, file.name, file.size, file.type || 'video/mp4');
    },
    [processVideoBuffer]
  );

  const loadSampleVideo = useCallback(
    async (sample: SampleVideoDef) => {
      setPipelineState({
        stage: 'loading',
        message: `Loading ${sample.label}…`,
        usedMlPii: false,
      });
      try {
        const res = await fetch(sample.url);
        if (!res.ok) throw new Error(`Failed to fetch sample video (${res.status})`);
        const buf = await res.arrayBuffer();
        await processVideoBuffer(buf, sample.filename, buf.byteLength, 'video/mp4', sample.language);
      } catch (err) {
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [processVideoBuffer]
  );

  const rescanVideo = useCallback(async () => {
    const saved = lastRawBufRef.current;
    if (!saved) return;
    await processVideoBuffer(saved.buffer, saved.filename, saved.sizeBytes, 'video/mp4', saved.langHint);
  }, [processVideoBuffer]);

  const clearVideo = useCallback(() => {
    opSeqRef.current += 1;
    exportAbortRef.current?.abort();
    lastRawBufRef.current = null;
    setMeta(null);
    replaceUrl(videoUrlRef, setSourceVideoUrl, null);
    replaceUrl(origAudioUrlRef, setOriginalAudioUrl, null);
    replaceUrl(anonAudioUrlRef, setAnonymizedAudioUrl, null);
    setFaceTracks([]);
    setOcrSnapshots([]);
    setOcrFindings([]);
    setManualBoxes([]);
    setOriginalAudioPcm(null);
    setAnonymizedAudioPcm(null);
    setTranscriptText('');
    setWords([]);
    setSpokenFindings([]);
    setEntities([]);
    setManualAudioRegions([]);
    setPast([]);
    setFuture([]);
    setSelectedItemId(null);
    setAudioOutputStale(false);
    setNotice(null);
    setPipelineState({ stage: 'idle', usedMlPii: false });
  }, []);

  // Visual redaction mutations
  const setGlobalStyle = useCallback(
    (globalStyle: ImageRedactionStyle) => commitHistory({ config: { ...config, globalStyle } }),
    [commitHistory, config]
  );
  const setStrength = useCallback(
    (strength: number) =>
      commitHistory({ config: { ...config, strength: Math.max(1, Math.min(100, strength)) } }),
    [commitHistory, config]
  );
  const setDetectFaces = useCallback(
    (detectFaces: boolean) => commitHistory({ config: { ...config, detectFaces } }),
    [commitHistory, config]
  );
  const setDetectTextPii = useCallback(
    (detectTextPii: boolean) => {
      const nextCfg: VideoConfig = {
        ...config,
        detectTextPii,
        redactAllText: detectTextPii ? false : config.redactAllText,
      };
      commitHistory({ config: nextCfg });
      if (detectTextPii && meta && ocrSnapshots.length > 0 && config.redactAllText) {
        void rebuildOcrFindingsFromSnapshots(ocrSnapshots, false, meta.width, meta.height).then(
          (res) => setOcrFindings(res.findings)
        );
      }
    },
    [commitHistory, config, meta, ocrSnapshots, rebuildOcrFindingsFromSnapshots]
  );
  const setRedactAllText = useCallback(
    (redactAllText: boolean) => {
      const nextCfg: VideoConfig = {
        ...config,
        redactAllText,
        detectTextPii: redactAllText ? true : config.detectTextPii,
      };
      commitHistory({ config: nextCfg });
      if (meta && ocrSnapshots.length > 0) {
        void rebuildOcrFindingsFromSnapshots(
          ocrSnapshots,
          redactAllText,
          meta.width,
          meta.height
        ).then((res) => setOcrFindings(res.findings));
      }
    },
    [commitHistory, config, meta, ocrSnapshots, rebuildOcrFindingsFromSnapshots]
  );
  const setCapExport720p = useCallback(
    (capExport720p: boolean) => commitHistory({ config: { ...config, capExport720p } }),
    [commitHistory, config]
  );

  // Face / OCR / Manual box toggles & time-range editing
  const toggleFaceTrack = useCallback(
    (id: string) =>
      commitHistory({
        faceTracks: faceTracks.map((t) =>
          t.id === id ? { ...t, status: t.status === 'active' ? 'dismissed' : 'active' } : t
        ),
      }),
    [commitHistory, faceTracks]
  );
  const setFaceTrackStyle = useCallback(
    (id: string, styleOverride?: ImageRedactionStyle) =>
      commitHistory({
        faceTracks: faceTracks.map((t) => (t.id === id ? { ...t, styleOverride } : t)),
      }),
    [commitHistory, faceTracks]
  );

  const toggleOcrFinding = useCallback(
    (id: string) =>
      commitHistory({
        ocrFindings: ocrFindings.map((f) =>
          f.id === id ? { ...f, status: f.status === 'active' ? 'dismissed' : 'active' } : f
        ),
      }),
    [commitHistory, ocrFindings]
  );
  const setOcrFindingStyle = useCallback(
    (id: string, styleOverride?: ImageRedactionStyle) =>
      commitHistory({
        ocrFindings: ocrFindings.map((f) => (f.id === id ? { ...f, styleOverride } : f)),
      }),
    [commitHistory, ocrFindings]
  );

  const addManualVisualBox = useCallback(
    (rect: ImageRect, startSec?: number, endSec?: number, label?: string) => {
      if (!meta) return;
      const box: VideoVisualFinding = {
        id: `vman_${Date.now().toString(36)}_${Math.round(rect.x)}`,
        kind: 'manual',
        label: label ?? `Manual Box #${manualBoxes.length + 1}`,
        confidence: 1,
        rect,
        startSec: startSec ?? 0,
        endSec: endSec ?? meta.durationSec,
        status: 'active',
      };
      commitHistory({ manualBoxes: [...manualBoxes, box] });
      setSelectedItemId(box.id);
    },
    [commitHistory, manualBoxes, meta]
  );

  const redactOcrWordAtTime = useCallback(
    (timeSec: number, wordIdx: number) => {
      const snap =
        ocrSnapshots.find((s) => timeSec >= s.timeSec && timeSec <= s.endSec) ?? ocrSnapshots[0];
      if (!snap) return;
      const word = snap.ocrIndex.words[wordIdx];
      if (!word) return;
      addManualVisualBox(
        {
          x: Math.max(0, word.bbox.x - 4),
          y: Math.max(0, word.bbox.y - 3),
          width: word.bbox.width + 8,
          height: word.bbox.height + 6,
        },
        snap.timeSec,
        snap.endSec,
        `Text "${word.text}"`
      );
    },
    [addManualVisualBox, ocrSnapshots]
  );

  const updateManualBoxTimeRange = useCallback(
    (id: string, startSec: number, endSec: number) => {
      if (!meta) return;
      const s = Math.max(0, Math.min(meta.durationSec, startSec));
      const e = Math.max(s + 0.1, Math.min(meta.durationSec, endSec));
      commitHistory({
        manualBoxes: manualBoxes.map((b) => (b.id === id ? { ...b, startSec: s, endSec: e } : b)),
      });
    },
    [commitHistory, manualBoxes, meta]
  );

  const toggleManualBox = useCallback(
    (id: string) =>
      commitHistory({
        manualBoxes: manualBoxes.map((b) =>
          b.id === id ? { ...b, status: b.status === 'active' ? 'dismissed' : 'active' } : b
        ),
      }),
    [commitHistory, manualBoxes]
  );
  const setManualBoxStyle = useCallback(
    (id: string, styleOverride?: ImageRedactionStyle) =>
      commitHistory({
        manualBoxes: manualBoxes.map((b) => (b.id === id ? { ...b, styleOverride } : b)),
      }),
    [commitHistory, manualBoxes]
  );
  const deleteManualBox = useCallback(
    (id: string) => {
      commitHistory({ manualBoxes: manualBoxes.filter((b) => b.id !== id) });
      if (selectedItemId === id) setSelectedItemId(null);
    },
    [commitHistory, manualBoxes, selectedItemId]
  );

  // Audio config & spoken PII mutations
  const setAudioMode = useCallback(
    (audioMode: VideoAudioMode) => {
      setNotice(null);
      commitHistory({ config: { ...config, audioMode } }, true);
    },
    [commitHistory, config]
  );
  const setLanguage = useCallback(
    (language: AudioLanguage) => {
      let nextVoiceId = config.voiceId;
      if (language === 'de' && getVoicePresetById(nextVoiceId).language !== 'de') {
        nextVoiceId = defaultVoiceForLanguage('de');
      } else if (language === 'en' && getVoicePresetById(nextVoiceId).language !== 'en') {
        nextVoiceId = defaultVoiceForLanguage('en');
      }
      commitHistory({ config: { ...config, language, voiceId: nextVoiceId } }, true);
    },
    [commitHistory, config]
  );
  const setSpokenPiiAction = useCallback(
    (spokenPiiAction: SpokenPiiAction) =>
      commitHistory({ config: { ...config, spokenPiiAction } }, true),
    [commitHistory, config]
  );
  const setVoiceId = useCallback(
    (voiceId: string) => commitHistory({ config: { ...config, voiceId } }, true),
    [commitHistory, config]
  );
  const setSpeakingSpeed = useCallback(
    (speakingSpeed: number) =>
      commitHistory(
        { config: { ...config, speakingSpeed: Math.max(0.75, Math.min(1.35, speakingSpeed)) } },
        true
      ),
    [commitHistory, config]
  );
  const setPitchSemitones = useCallback(
    (pitchSemitones: number) =>
      commitHistory(
        { config: { ...config, pitchSemitones: Math.max(-4, Math.min(4, pitchSemitones)) } },
        true
      ),
    [commitHistory, config]
  );
  const setOriginalMaskStyle = useCallback(
    (originalMaskStyle: OriginalMaskStyle) =>
      commitHistory({ config: { ...config, originalMaskStyle } }, true),
    [commitHistory, config]
  );
  const setMaskPaddingMs = useCallback(
    (maskPaddingMs: number) =>
      commitHistory(
        { config: { ...config, maskPaddingMs: Math.max(0, Math.min(150, maskPaddingMs)) } },
        true
      ),
    [commitHistory, config]
  );
  const setVoiceDisguiseEnabled = useCallback(
    (voiceDisguiseEnabled: boolean) =>
      commitHistory({ config: { ...config, voiceDisguiseEnabled } }, true),
    [commitHistory, config]
  );
  const setVoiceDisguisePitch = useCallback(
    (voiceDisguisePitchSemitones: number) =>
      commitHistory({ config: { ...config, voiceDisguisePitchSemitones } }, true),
    [commitHistory, config]
  );
  const setVoiceDisguiseFormant = useCallback(
    (voiceDisguiseFormantShift: number) =>
      commitHistory({ config: { ...config, voiceDisguiseFormantShift } }, true),
    [commitHistory, config]
  );

  const regenerateAudio = useCallback(async () => {
    if (!meta || !originalAudioPcm) return;
    if (config.audioMode === 'mute') {
      setAnonymizedAudioPcm(null);
      replaceUrl(anonAudioUrlRef, setAnonymizedAudioUrl, null);
      setAudioOutputStale(false);
    } else if (config.audioMode === 'original_mask') {
      renderOriginalAudioMaskNow(
        originalAudioPcm,
        originalAudioRate,
        spokenFindings,
        manualAudioRegions,
        config
      );
    } else {
      await synthesizeVideoArtificialVoice(
        transcriptText,
        words,
        spokenFindings,
        entities,
        config,
        meta.durationSec
      );
    }
  }, [
    config,
    entities,
    manualAudioRegions,
    meta,
    originalAudioPcm,
    originalAudioRate,
    renderOriginalAudioMaskNow,
    spokenFindings,
    synthesizeVideoArtificialVoice,
    transcriptText,
    words,
  ]);

  const applyEditedTranscript = useCallback(
    async (editedText: string) => {
      if (!meta) return;
      const reconciled = reconcileEditedTranscriptWords(editedText, words, meta.durationSec);
      const pii = await runSpokenPiiScan(
        reconciled.transcriptText,
        reconciled.words,
        meta.durationSec,
        []
      );
      commitHistory(
        {
          transcriptText: reconciled.transcriptText,
          words: reconciled.words,
          spokenFindings: pii.findings,
          entities: pii.entities,
        },
        true
      );
      setNotice(
        config.audioMode === 'artificial_voice'
          ? 'Spoken transcript updated. Click Regenerate Audio to update the artificial voice.'
          : 'Spoken transcript updated and masked audio refreshed.'
      );
    },
    [commitHistory, config.audioMode, meta, runSpokenPiiScan, words]
  );

  const addManualSpokenSpan = useCallback(
    (startChar: number, endChar: number, category: PiiCategory = 'PERSON') => {
      if (!meta || !transcriptText) return;
      let s = Math.max(0, Math.min(transcriptText.length, startChar));
      let e = Math.max(s, Math.min(transcriptText.length, endChar));
      while (s < e && /\s/.test(transcriptText[s])) s++;
      while (e > s && /\s/.test(transcriptText[e - 1])) e--;
      if (e <= s) return;

      const text = transcriptText.slice(s, e);
      const norm = normalizeLookupKey(text);
      const nonOverlapping = spokenFindings.filter(
        (f) => f.location.end <= s || f.location.start >= e
      );

      let entity = entities.find(
        (ent) => ent.category === category && ent.aliases.includes(norm)
      );
      let nextEntities = entities;
      if (!entity) {
        const used = new Set(entities.map((ent) => ent.pseudonym.toLowerCase()).filter(Boolean));
        const fromKey = sharedMappingKey.entries.find(
          (entry) => entry.category === category && entry.normalizedKey === norm
        )?.pseudonym;
        const pseudo =
          fromKey ??
          (category !== 'DATE'
            ? generatePseudonym(category, text, seed, used, transcriptText.toLowerCase())
            : '');
        entity = {
          id: `ent_vid_${Date.now().toString(36)}`,
          category,
          canonicalText: text,
          aliases: [norm],
          pseudonym: pseudo,
          labelIndex: entities.filter((ent) => ent.category === category).length + 1,
        };
        nextEntities = [...entities, entity];
      }

      const [aligned] = alignFindingsToWords(
        [
          {
            id: `fnd_vid_${Date.now().toString(36)}_${s}_${e}`,
            assetId: assetIdRef.current,
            category,
            text,
            location: { kind: 'text', start: s, end: e },
            source: 'manual',
            detector: 'manual',
            confidence: 1,
            status: 'accepted',
            entityId: entity.id,
          },
        ],
        words,
        meta.durationSec
      );

      const nextSpoken = [...nonOverlapping, aligned].sort(
        (a, b) => a.location.start - b.location.start
      );
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ spokenFindings: nextSpoken, entities: nextEntities }, true);
      setSelectedItemId(aligned.id);
    },
    [
      commitHistory,
      entities,
      meta,
      onSyncEntitiesToMappingKey,
      seed,
      sharedMappingKey.entries,
      spokenFindings,
      transcriptText,
      words,
    ]
  );

  const toggleSpokenFinding = useCallback(
    (id: string) =>
      commitHistory(
        {
          spokenFindings: spokenFindings.map((f) =>
            f.id === id
              ? { ...f, status: f.status === 'accepted' ? 'dismissed' : 'accepted' }
              : f
          ),
        },
        true
      ),
    [commitHistory, spokenFindings]
  );
  const setSpokenFindingAction = useCallback(
    (id: string, actionOverride?: SpokenPiiAction) =>
      commitHistory(
        {
          spokenFindings: spokenFindings.map((f) => (f.id === id ? { ...f, actionOverride } : f)),
        },
        true
      ),
    [commitHistory, spokenFindings]
  );
  const setSpokenFindingMaskStyle = useCallback(
    (id: string, maskStyleOverride?: OriginalMaskStyle) =>
      commitHistory(
        {
          spokenFindings: spokenFindings.map((f) =>
            f.id === id ? { ...f, maskStyleOverride } : f
          ),
        },
        true
      ),
    [commitHistory, spokenFindings]
  );
  const setManualSpokenCategory = useCallback(
    (id: string, category: PiiCategory) => {
      const target = spokenFindings.find((f) => f.id === id);
      if (!target || target.category === category) return;
      const used = new Set(entities.map((e) => e.pseudonym.toLowerCase()).filter(Boolean));
      const newPseudo =
        category !== 'DATE'
          ? generatePseudonym(category, target.text, seed, used, transcriptText.toLowerCase())
          : '';
      const nextEntities = entities.map((e) =>
        e.id === target.entityId ? { ...e, category, pseudonym: newPseudo } : e
      );
      const nextSpoken = spokenFindings.map((f) => (f.id === id ? { ...f, category } : f));
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ spokenFindings: nextSpoken, entities: nextEntities }, true);
    },
    [commitHistory, entities, onSyncEntitiesToMappingKey, seed, spokenFindings, transcriptText]
  );
  const updateEntityPseudonym = useCallback(
    (entityId: string, pseudonym: string) => {
      const nextEntities = entities.map((e) => (e.id === entityId ? { ...e, pseudonym } : e));
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ entities: nextEntities }, true);
    },
    [commitHistory, entities, onSyncEntitiesToMappingKey]
  );
  const deleteManualSpokenFinding = useCallback(
    (id: string) => {
      commitHistory({ spokenFindings: spokenFindings.filter((f) => f.id !== id) }, true);
      if (selectedItemId === id) setSelectedItemId(null);
    },
    [commitHistory, selectedItemId, spokenFindings]
  );

  const setAllItemsActive = useCallback(
    (active: boolean) => {
      commitHistory(
        {
          faceTracks: faceTracks.map((t) => ({ ...t, status: active ? 'active' : 'dismissed' })),
          ocrFindings: ocrFindings.map((f) => ({ ...f, status: active ? 'active' : 'dismissed' })),
          manualBoxes: manualBoxes.map((b) => ({ ...b, status: active ? 'active' : 'dismissed' })),
          spokenFindings: spokenFindings.map((f) => ({
            ...f,
            status: active ? 'accepted' : 'dismissed',
          })),
        },
        true
      );
    },
    [commitHistory, faceTracks, manualBoxes, ocrFindings, spokenFindings]
  );

  // Export clean metadata-stripped MP4 (WebCodecs) or WebM fallback
  const exportVideo = useCallback(async () => {
    if (!meta || !sourceVideoUrl) return;
    exportAbortRef.current?.abort();
    const ac = new AbortController();
    exportAbortRef.current = ac;

    setPipelineState((prev) => ({
      ...prev,
      stage: 'exporting',
      message: 'Exporting metadata-free video…',
      progressPct: 0,
      error: undefined,
    }));

    try {
      const result = await exportSanitizedVideo({
        sourceVideoUrl,
        width: meta.width,
        height: meta.height,
        durationSec: meta.durationSec,
        faceTracks,
        ocrFindings,
        manualBoxes,
        config,
        audioPcm: config.audioMode === 'mute' ? null : anonymizedAudioPcm,
        audioSampleRate: anonymizedAudioRate,
        signal: ac.signal,
        onProgress: (pct, status) => {
          setPipelineState((prev) => ({
            ...prev,
            stage: 'exporting',
            message: status,
            progressPct: pct,
          }));
        },
      });

      const base = meta.filename.replace(/\.[^.]+$/, '') || 'video';
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `anonymized-${base}.${result.extension}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);

      setPipelineState((prev) => ({
        ...prev,
        stage: 'ready',
        message: undefined,
        progressPct: 100,
      }));
      setNotice(
        `Exported metadata-free ${result.extension.toUpperCase()} (${result.width}×${result.height}, ${(result.blob.size / (1024 * 1024)).toFixed(2)} MB via ${result.encoderUsed}).`
      );
    } catch (err) {
      setPipelineState((prev) => ({
        ...prev,
        stage: 'error',
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, [
    anonymizedAudioPcm,
    anonymizedAudioRate,
    config,
    faceTracks,
    manualBoxes,
    meta,
    ocrFindings,
    sourceVideoUrl,
  ]);

  const cancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  const exportTranscriptTxt = useCallback(() => {
    if (!meta || !spokenPlan.anonymizedTranscript) return;
    const blob = new Blob([spokenPlan.anonymizedTranscript + '\n'], {
      type: 'text/plain;charset=utf-8',
    });
    const base = meta.filename.replace(/\.[^.]+$/, '') || 'video';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anonymized-${base}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [meta, spokenPlan.anonymizedTranscript]);

  return {
    meta,
    sourceVideoUrl,
    viewMode,
    setViewMode,
    audioPreviewTrack,
    setAudioPreviewTrack,
    faceTracks,
    ocrSnapshots,
    ocrFindings,
    manualBoxes,
    originalAudioUrl,
    anonymizedAudioUrl,
    audioOutputStale,
    transcriptText,
    anonymizedTranscript: spokenPlan.anonymizedTranscript,
    words,
    spokenFindings,
    entities,
    config,
    selectedItemId,
    setSelectedItemId,
    notice,
    clearNotice: () => setNotice(null),
    pipelineState,
    voiceAvailability,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    loadVideoFile,
    loadSampleVideo,
    rescanVideo,
    clearVideo,
    setGlobalStyle,
    setStrength,
    setDetectFaces,
    setDetectTextPii,
    setRedactAllText,
    setCapExport720p,
    toggleFaceTrack,
    setFaceTrackStyle,
    toggleOcrFinding,
    setOcrFindingStyle,
    addManualVisualBox,
    redactOcrWordAtTime,
    updateManualBoxTimeRange,
    toggleManualBox,
    setManualBoxStyle,
    deleteManualBox,
    setAudioMode,
    setLanguage,
    setSpokenPiiAction,
    setVoiceId,
    setSpeakingSpeed,
    setPitchSemitones,
    setOriginalMaskStyle,
    setMaskPaddingMs,
    setVoiceDisguiseEnabled,
    setVoiceDisguisePitch,
    setVoiceDisguiseFormant,
    regenerateAudio,
    applyEditedTranscript,
    addManualSpokenSpan,
    toggleSpokenFinding,
    setSpokenFindingAction,
    setSpokenFindingMaskStyle,
    setManualSpokenCategory,
    updateEntityPseudonym,
    deleteManualSpokenFinding,
    setAllItemsActive,
    exportVideo,
    cancelExport,
    exportTranscriptTxt,
  };
}
