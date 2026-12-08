import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWorkersClient,
  type VoiceAvailability,
} from '../core/audio/audioWorkersClient';
import {
  renderOriginalMaskedAudio,
  stitchSynthesizedAudio,
  type MaskInterval,
} from '../core/audio/dspVoiceDisguise';
import {
  alignFindingsToWords,
  buildSpokenAnonymization,
  buildTranscriptFromWhisperChunks,
  detectTranscriptLanguage,
  reconcileEditedTranscriptWords,
} from '../core/audio/transcriptAligner';
import {
  DEFAULT_AUDIO_CONFIG,
  VOICE_PRESETS,
  getVoicePresetById,
  type AudioAnonymizationMode,
  type AudioConfig,
  type AudioEditableSnapshot,
  type AudioLanguage,
  type AudioMeta,
  type AudioPiiFinding,
  type AudioPipelineState,
  type ManualAudioRegion,
  type OriginalMaskStyle,
  type SampleAudioDef,
  type SpokenPiiAction,
  type TranscriptWord,
} from '../core/audio/types';
import {
  encodePcmToWavBlob,
  mixToMono,
  resamplePcm,
} from '../core/audio/wavEncoder';
import { buildEntitiesForFindings, normalizeLookupKey } from '../core/entities';
import { mergeDetections } from '../core/mergeFindings';
import { generatePseudonym } from '../core/pseudonyms';
import { runRuleDetectors } from '../core/rules';
import type {
  Entity,
  PiiCategory,
  PseudonymMappingKey,
  RawDetection,
} from '../core/types';

const MAX_UNDO = 40;

export interface UseAudioAnonymizerOptions {
  nerModelReady: boolean;
  scanExternalText: (
    text: string
  ) => Promise<{ detections: RawDetection[]; usedMl: boolean }>;
  sharedMappingKey: PseudonymMappingKey;
  seed: number;
  dateShiftDays: number;
  onSyncEntitiesToMappingKey: (entities: Entity[]) => void;
}

async function decodeAudioFileToMono(
  arrayBuffer: ArrayBuffer
): Promise<{ samples: Float32Array; sampleRate: number; channels: number; durationSec: number }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      channels.push(new Float32Array(decoded.getChannelData(c)));
    }
    const mono = mixToMono(channels);
    return {
      samples: mono,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      durationSec: decoded.duration,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function defaultVoiceForLanguage(lang: 'en' | 'de'): string {
  return lang === 'de' ? 'de_DE-eva_k-x_low' : 'en_US-lessac-medium';
}

export function useAudioAnonymizerStore(opts: UseAudioAnonymizerOptions) {
  const {
    nerModelReady,
    scanExternalText,
    sharedMappingKey,
    seed,
    dateShiftDays,
    onSyncEntitiesToMappingKey,
  } = opts;

  const [meta, setMeta] = useState<AudioMeta | null>(null);
  const [originalPcm, setOriginalPcm] = useState<Float32Array | null>(null);
  const [originalSampleRate, setOriginalSampleRate] = useState<number>(16000);
  const [originalAudioUrl, setOriginalAudioUrl] = useState<string | null>(null);

  const [anonymizedPcm, setAnonymizedPcm] = useState<Float32Array | null>(null);
  const [anonymizedSampleRate, setAnonymizedSampleRate] = useState<number>(22050);
  const [anonymizedAudioUrl, setAnonymizedAudioUrl] = useState<string | null>(null);
  const [outputStale, setOutputStale] = useState<boolean>(false);

  const [transcriptText, setTranscriptText] = useState<string>('');
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [findings, setFindings] = useState<AudioPiiFinding[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [manualRegions, setManualRegions] = useState<ManualAudioRegion[]>([]);
  const [config, setConfig] = useState<AudioConfig>(DEFAULT_AUDIO_CONFIG);

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [playbackTrack, setPlaybackTrack] = useState<'anonymized' | 'original'>('anonymized');
  const [notice, setNotice] = useState<string | null>(null);

  const [past, setPast] = useState<AudioEditableSnapshot[]>([]);
  const [future, setFuture] = useState<AudioEditableSnapshot[]>([]);

  const [pipelineState, setPipelineState] = useState<AudioPipelineState>({
    stage: 'idle',
    usedMlPii: false,
  });

  const [whisperAvailable, setWhisperAvailable] = useState<boolean>(false);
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

  const clientRef = useRef<AudioWorkersClient | null>(null);
  const opSeqRef = useRef<number>(0);
  const originalUrlRef = useRef<string | null>(null);
  const anonymizedUrlRef = useRef<string | null>(null);
  const assetIdRef = useRef<string>('audio_init');
  const lastScannedMlRef = useRef<boolean>(false);

  const getClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new AudioWorkersClient();
    }
    return clientRef.current;
  }, []);

  const replaceOriginalUrl = useCallback((blob: Blob | null) => {
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    if (blob) {
      const url = URL.createObjectURL(blob);
      originalUrlRef.current = url;
      setOriginalAudioUrl(url);
    } else {
      setOriginalAudioUrl(null);
    }
  }, []);

  const replaceAnonymizedUrl = useCallback((blob: Blob | null) => {
    if (anonymizedUrlRef.current) {
      URL.revokeObjectURL(anonymizedUrlRef.current);
      anonymizedUrlRef.current = null;
    }
    if (blob) {
      const url = URL.createObjectURL(blob);
      anonymizedUrlRef.current = url;
      setAnonymizedAudioUrl(url);
    } else {
      setAnonymizedAudioUrl(null);
    }
  }, []);

  const refreshModelStatuses = useCallback(async () => {
    try {
      const client = getClient();
      const [wStatus, vList] = await Promise.all([
        client.checkWhisperStatus(),
        client.checkVoices(),
      ]);
      setWhisperAvailable(wStatus.hasLocalBundled || wStatus.hasCached || wStatus.loaded);
      const map: Record<string, VoiceAvailability> = {};
      for (const v of vList) {
        map[v.voiceId] = v;
      }
      setVoiceAvailability(map);
    } catch {
      // Ignore worker check errors on unmount
    }
  }, [getClient]);

  useEffect(() => {
    void refreshModelStatuses();
    return () => {
      if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
      if (anonymizedUrlRef.current) URL.revokeObjectURL(anonymizedUrlRef.current);
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, [refreshModelStatuses]);

  // Derived spoken anonymization plan + preview transcript
  const spokenPlan = useMemo(
    () =>
      buildSpokenAnonymization({
        transcriptText,
        findings,
        entities,
        defaultAction: config.spokenPiiAction,
        dateShiftDays,
      }),
    [config.spokenPiiAction, dateShiftDays, entities, findings, transcriptText]
  );

  // Instant DSP re-render helper for Original Audio Masking mode
  const renderOriginalMaskNow = useCallback(
    (
      srcPcm: Float32Array,
      srcRate: number,
      currentFindings: AudioPiiFinding[],
      currentManualRegions: ManualAudioRegion[],
      currentConfig: AudioConfig
    ) => {
      const intervals: MaskInterval[] = [];
      for (const f of currentFindings) {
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

      const wavBlob = encodePcmToWavBlob(masked, srcRate, 1);
      setAnonymizedPcm(masked);
      setAnonymizedSampleRate(srcRate);
      replaceAnonymizedUrl(wavBlob);
      setOutputStale(false);
    },
    [replaceAnonymizedUrl]
  );

  // Synthesize Artificial Voice via local Piper TTS worker
  const synthesizeArtificialVoice = useCallback(
    async (
      currentTranscript: string,
      currentFindings: AudioPiiFinding[],
      currentEntities: Entity[],
      currentConfig: AudioConfig,
      seq?: number
    ) => {
      const mySeq = seq ?? ++opSeqRef.current;
      const plan = buildSpokenAnonymization({
        transcriptText: currentTranscript,
        findings: currentFindings,
        entities: currentEntities,
        defaultAction: currentConfig.spokenPiiAction,
        dateShiftDays,
      });

      const textSegments = plan.segments
        .filter((s): s is { kind: 'text'; text: string } => s.kind === 'text')
        .map((s) => s.text);

      const preset = getVoicePresetById(currentConfig.voiceId);
      const avail = voiceAvailability[preset.id];
      const needsDownload = avail && !avail.availableLocally && !avail.cachedInBrowser;

      setPipelineState((prev) => ({
        ...prev,
        stage: needsDownload ? 'loading_voice' : 'synthesizing',
        message: needsDownload
          ? `Downloading ${preset.shortLabel} (~${preset.sizeMb} MB)…`
          : `Synthesizing artificial voice (${preset.shortLabel})…`,
        progressPct: 0,
        error: undefined,
      }));

      try {
        const res = await getClient().synthesize(
          preset.id,
          textSegments,
          currentConfig.speakingSpeed,
          (p) => {
            if (opSeqRef.current !== mySeq) return;
            setPipelineState((prev) => ({
              ...prev,
              stage: p.total && p.loaded !== undefined ? 'loading_voice' : 'synthesizing',
              progressPct: p.progressPct,
              downloadedBytes: p.loaded,
              totalBytes: p.total,
              resumedFromBytes: p.resumedFromBytes,
            }));
          }
        );

        if (opSeqRef.current !== mySeq) return;

        let textIdx = 0;
        const stitchedChunks: Array<
          | { kind: 'pcm'; samples: Float32Array }
          | { kind: 'beep'; durationSec?: number }
          | { kind: 'pause'; durationSec: number }
        > = [];

        for (const seg of plan.segments) {
          if (seg.kind === 'text') {
            const pcm = res.pcmChunks[textIdx++] ?? new Float32Array(0);
            stitchedChunks.push({ kind: 'pcm', samples: pcm });
          } else if (seg.kind === 'beep') {
            stitchedChunks.push({ kind: 'beep', durationSec: 0.34 });
          } else {
            stitchedChunks.push({ kind: 'pause', durationSec: seg.durationMs / 1000 });
          }
        }

        const finalPcm = stitchSynthesizedAudio({
          chunks: stitchedChunks,
          sampleRate: res.sampleRate,
          pitchSemitones: currentConfig.pitchSemitones,
        });

        const wavBlob = encodePcmToWavBlob(finalPcm, res.sampleRate, 1);
        setAnonymizedPcm(finalPcm);
        setAnonymizedSampleRate(res.sampleRate);
        replaceAnonymizedUrl(wavBlob);
        setOutputStale(false);
        setPlaybackTrack('anonymized');

        setPipelineState((prev) => ({
          ...prev,
          stage: 'ready',
          message: undefined,
          progressPct: 100,
          ttsDurationMs: res.durationMs,
          error: undefined,
        }));
        void refreshModelStatuses();
      } catch (err) {
        if (opSeqRef.current !== mySeq) return;
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [
      dateShiftDays,
      getClient,
      refreshModelStatuses,
      replaceAnonymizedUrl,
      voiceAvailability,
    ]
  );

  // Run PII scan on transcript (rules + local NER AI) and align to word timestamps
  const runPiiScanOnTranscript = useCallback(
    async (
      text: string,
      timedWords: TranscriptWord[],
      durationSec: number,
      existingManual: AudioPiiFinding[] = []
    ): Promise<{
      findings: AudioPiiFinding[];
      entities: Entity[];
      usedMl: boolean;
    }> => {
      const ruleDets = runRuleDetectors(text);
      let mlDets: RawDetection[] = [];
      let usedMl = false;

      if (text.trim().length > 0) {
        const mlRes = await scanExternalText(text);
        mlDets = mlRes.detections;
        usedMl = mlRes.usedMl;
      }

      const merged = mergeDetections(
        text,
        assetIdRef.current,
        [...ruleDets, ...mlDets],
        existingManual
      );
      const clustered = buildEntitiesForFindings(merged, text, seed, sharedMappingKey);
      const aligned = alignFindingsToWords(clustered.findings, timedWords, durationSec);

      // Carry over per-finding overrides from preserved manual findings
      const manualMap = new Map(existingManual.map((m) => [m.id, m]));
      const finalFindings: AudioPiiFinding[] = aligned.map((f) => {
        const prev = manualMap.get(f.id);
        return prev
          ? {
              ...f,
              actionOverride: prev.actionOverride,
              maskStyleOverride: prev.maskStyleOverride,
            }
          : f;
      });

      onSyncEntitiesToMappingKey(clustered.entities);
      lastScannedMlRef.current = usedMl;
      return { findings: finalFindings, entities: clustered.entities, usedMl };
    },
    [onSyncEntitiesToMappingKey, scanExternalText, seed, sharedMappingKey]
  );

  // Commit editable snapshot for Undo / Redo
  const commitHistory = useCallback(
    (
      next: Partial<AudioEditableSnapshot>,
      autoRenderMask = true
    ) => {
      const snapshot: AudioEditableSnapshot = {
        transcriptText,
        words,
        findings,
        entities,
        manualRegions,
        config,
      };
      setPast((p) => [...p.slice(-(MAX_UNDO - 1)), snapshot]);
      setFuture([]);

      const nextTranscript = next.transcriptText ?? transcriptText;
      const nextWords = next.words ?? words;
      const nextFindings = next.findings ?? findings;
      const nextEntities = next.entities ?? entities;
      const nextManual = next.manualRegions ?? manualRegions;
      const nextConfig = next.config ?? config;

      if (next.transcriptText !== undefined) setTranscriptText(nextTranscript);
      if (next.words !== undefined) setWords(nextWords);
      if (next.findings !== undefined) setFindings(nextFindings);
      if (next.entities !== undefined) setEntities(nextEntities);
      if (next.manualRegions !== undefined) setManualRegions(nextManual);
      if (next.config !== undefined) setConfig(nextConfig);

      if (originalPcm && nextConfig.mode === 'original_mask' && autoRenderMask) {
        renderOriginalMaskNow(
          originalPcm,
          originalSampleRate,
          nextFindings,
          nextManual,
          nextConfig
        );
      } else if (nextConfig.mode === 'artificial_voice' && meta) {
        setOutputStale(true);
      }
    },
    [
      config,
      entities,
      findings,
      manualRegions,
      meta,
      originalPcm,
      originalSampleRate,
      renderOriginalMaskNow,
      transcriptText,
      words,
    ]
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const snap = prev[prev.length - 1];
      setFuture((f) => [
        { transcriptText, words, findings, entities, manualRegions, config },
        ...f.slice(0, MAX_UNDO - 1),
      ]);
      setTranscriptText(snap.transcriptText);
      setWords(snap.words);
      setFindings(snap.findings);
      setEntities(snap.entities);
      setManualRegions(snap.manualRegions);
      setConfig(snap.config);
      if (originalPcm && snap.config.mode === 'original_mask') {
        renderOriginalMaskNow(
          originalPcm,
          originalSampleRate,
          snap.findings,
          snap.manualRegions,
          snap.config
        );
      } else if (meta) {
        setOutputStale(true);
      }
      return prev.slice(0, -1);
    });
  }, [
    config,
    entities,
    findings,
    manualRegions,
    meta,
    originalPcm,
    originalSampleRate,
    renderOriginalMaskNow,
    transcriptText,
    words,
  ]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const snap = prev[0];
      setPast((p) => [
        ...p.slice(-(MAX_UNDO - 1)),
        { transcriptText, words, findings, entities, manualRegions, config },
      ]);
      setTranscriptText(snap.transcriptText);
      setWords(snap.words);
      setFindings(snap.findings);
      setEntities(snap.entities);
      setManualRegions(snap.manualRegions);
      setConfig(snap.config);
      if (originalPcm && snap.config.mode === 'original_mask') {
        renderOriginalMaskNow(
          originalPcm,
          originalSampleRate,
          snap.findings,
          snap.manualRegions,
          snap.config
        );
      } else if (meta) {
        setOutputStale(true);
      }
      return prev.slice(1);
    });
  }, [
    config,
    entities,
    findings,
    manualRegions,
    meta,
    originalPcm,
    originalSampleRate,
    renderOriginalMaskNow,
    transcriptText,
    words,
  ]);

  // Full ingestion pipeline: Decode -> Whisper Transcribe -> PII Scan -> Generate Output
  const processAudioBuffer = useCallback(
    async (arrayBuffer: ArrayBuffer, filename: string, sizeBytes: number, langHint?: 'en' | 'de') => {
      const mySeq = ++opSeqRef.current;
      assetIdRef.current = `audio_${Date.now().toString(36)}`;
      setNotice(null);
      setSelectedFindingId(null);
      setPast([]);
      setFuture([]);
      setManualRegions([]);
      replaceAnonymizedUrl(null);
      setAnonymizedPcm(null);

      setPipelineState({
        stage: 'decoding',
        message: 'Decoding audio waveform locally…',
        usedMlPii: false,
      });

      try {
        const decoded = await decodeAudioFileToMono(arrayBuffer);
        if (opSeqRef.current !== mySeq) return;

        const origWavBlob = encodePcmToWavBlob(decoded.samples, decoded.sampleRate, 1);
        setOriginalPcm(decoded.samples);
        setOriginalSampleRate(decoded.sampleRate);
        replaceOriginalUrl(origWavBlob);

        const initialMeta: AudioMeta = {
          filename,
          durationSec: decoded.durationSec,
          sampleRate: decoded.sampleRate,
          channels: decoded.channels,
          sizeBytes,
          detectedLanguage: langHint ?? 'en',
        };
        setMeta(initialMeta);

        setPipelineState({
          stage: 'loading_whisper',
          message: whisperAvailable
            ? 'Loading local Whisper Base model…'
            : 'Downloading Whisper Base (~77 MB, resumable)…',
          progressPct: 0,
          usedMlPii: false,
        });

        const pcm16k = resamplePcm(decoded.samples, decoded.sampleRate, 16000);
        const targetLang: AudioLanguage = langHint ?? config.language;

        const tr = await getClient().transcribe(pcm16k, targetLang, (p) => {
          if (opSeqRef.current !== mySeq) return;
          setPipelineState((prev) => ({
            ...prev,
            stage: p.progressPct !== undefined && p.progressPct < 100 ? 'loading_whisper' : 'transcribing',
            message:
              p.progressPct !== undefined && p.progressPct < 100
                ? 'Loading Whisper Base model…'
                : 'Transcribing speech with word timestamps…',
            progressPct: p.progressPct,
            downloadedBytes: p.loaded,
            totalBytes: p.total,
            resumedFromBytes: p.resumedFromBytes,
          }));
        });

        if (opSeqRef.current !== mySeq) return;

        const built = buildTranscriptFromWhisperChunks(
          tr.chunks,
          tr.text,
          decoded.durationSec
        );
        const detectedLang =
          targetLang !== 'auto'
            ? targetLang
            : detectTranscriptLanguage(built.transcriptText);

        setMeta((prev) => (prev ? { ...prev, detectedLanguage: detectedLang } : prev));
        setTranscriptText(built.transcriptText);
        setWords(built.words);

        // Auto-match bundled starter voice to detected language if current voice is different language
        let nextConfig = config;
        const currentPreset = getVoicePresetById(config.voiceId);
        if (currentPreset.language !== detectedLang) {
          nextConfig = {
            ...config,
            voiceId: defaultVoiceForLanguage(detectedLang),
          };
          setConfig(nextConfig);
        }

        setPipelineState({
          stage: 'scanning_pii',
          message: 'Scanning spoken transcript for PII…',
          whisperDurationMs: tr.durationMs,
          usedMlPii: nerModelReady,
        });

        const pii = await runPiiScanOnTranscript(
          built.transcriptText,
          built.words,
          decoded.durationSec,
          []
        );
        if (opSeqRef.current !== mySeq) return;

        setFindings(pii.findings);
        setEntities(pii.entities);

        if (nextConfig.mode === 'original_mask') {
          setPipelineState({
            stage: 'rendering_mask',
            message: 'Rendering voice disguise and masked intervals…',
            whisperDurationMs: tr.durationMs,
            usedMlPii: pii.usedMl,
          });
          renderOriginalMaskNow(
            decoded.samples,
            decoded.sampleRate,
            pii.findings,
            [],
            nextConfig
          );
          setPlaybackTrack('anonymized');
          setPipelineState({
            stage: 'ready',
            whisperDurationMs: tr.durationMs,
            usedMlPii: pii.usedMl,
          });
        } else {
          setPipelineState({
            stage: 'synthesizing',
            message: 'Synthesizing artificial voice…',
            whisperDurationMs: tr.durationMs,
            usedMlPii: pii.usedMl,
          });
          await synthesizeArtificialVoice(
            built.transcriptText,
            pii.findings,
            pii.entities,
            nextConfig,
            mySeq
          );
        }
        void refreshModelStatuses();
      } catch (err) {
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
      getClient,
      nerModelReady,
      refreshModelStatuses,
      renderOriginalMaskNow,
      replaceAnonymizedUrl,
      replaceOriginalUrl,
      runPiiScanOnTranscript,
      synthesizeArtificialVoice,
      whisperAvailable,
    ]
  );

  // Auto-upgrade PII detections when Local NER AI finishes loading in the background
  useEffect(() => {
    if (
      !nerModelReady ||
      lastScannedMlRef.current ||
      !meta ||
      !transcriptText.trim() ||
      pipelineState.stage !== 'ready'
    ) {
      return;
    }
    let cancelled = false;
    const manualOnly = findings.filter((f) => f.source === 'manual');
    void runPiiScanOnTranscript(transcriptText, words, meta.durationSec, manualOnly).then(
      (pii) => {
        if (cancelled) return;
        setFindings(pii.findings);
        setEntities(pii.entities);
        setPipelineState((prev) => ({ ...prev, usedMlPii: pii.usedMl }));
        if (originalPcm && config.mode === 'original_mask') {
          renderOriginalMaskNow(
            originalPcm,
            originalSampleRate,
            pii.findings,
            manualRegions,
            config
          );
        } else if (config.mode === 'artificial_voice') {
          setOutputStale(true);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [
    config,
    findings,
    manualRegions,
    meta,
    nerModelReady,
    originalPcm,
    originalSampleRate,
    pipelineState.stage,
    renderOriginalMaskNow,
    runPiiScanOnTranscript,
    transcriptText,
    words,
  ]);

  const loadAudioFile = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      await processAudioBuffer(buf, file.name, file.size);
    },
    [processAudioBuffer]
  );

  const loadSampleAudio = useCallback(
    async (sample: SampleAudioDef) => {
      setPipelineState({
        stage: 'decoding',
        message: `Loading ${sample.label}…`,
        usedMlPii: false,
      });
      try {
        const res = await fetch(sample.url);
        if (!res.ok) throw new Error(`Failed to fetch sample (${res.status})`);
        const buf = await res.arrayBuffer();
        await processAudioBuffer(buf, sample.filename, buf.byteLength, sample.language);
      } catch (err) {
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [processAudioBuffer]
  );

  const clearAudio = useCallback(() => {
    opSeqRef.current += 1;
    setMeta(null);
    setOriginalPcm(null);
    setAnonymizedPcm(null);
    replaceOriginalUrl(null);
    replaceAnonymizedUrl(null);
    setTranscriptText('');
    setWords([]);
    setFindings([]);
    setEntities([]);
    setManualRegions([]);
    setPast([]);
    setFuture([]);
    setSelectedFindingId(null);
    setOutputStale(false);
    setNotice(null);
    setPipelineState({ stage: 'idle', usedMlPii: false });
  }, [replaceAnonymizedUrl, replaceOriginalUrl]);

  const regenerateOutput = useCallback(async () => {
    if (!meta || !originalPcm) return;
    if (config.mode === 'original_mask') {
      renderOriginalMaskNow(originalPcm, originalSampleRate, findings, manualRegions, config);
      setPlaybackTrack('anonymized');
      setPipelineState((prev) => ({ ...prev, stage: 'ready', error: undefined }));
    } else {
      await synthesizeArtificialVoice(transcriptText, findings, entities, config);
    }
  }, [
    config,
    entities,
    findings,
    manualRegions,
    meta,
    originalPcm,
    originalSampleRate,
    renderOriginalMaskNow,
    synthesizeArtificialVoice,
    transcriptText,
  ]);

  const retranscribeAudio = useCallback(async () => {
    if (!meta || !originalPcm) return;
    const wavBlob = encodePcmToWavBlob(originalPcm, originalSampleRate, 1);
    const buf = await wavBlob.arrayBuffer();
    await processAudioBuffer(buf, meta.filename, meta.sizeBytes);
  }, [meta, originalPcm, originalSampleRate, processAudioBuffer]);

  // Inline ASR typo edit -> reconcile word timestamps + rescan PII
  const applyEditedTranscript = useCallback(
    async (editedText: string) => {
      if (!meta) return;
      const reconciled = reconcileEditedTranscriptWords(
        editedText,
        words,
        meta.durationSec
      );
      setPipelineState((prev) => ({
        ...prev,
        stage: 'scanning_pii',
        message: 'Re-scanning updated transcript for PII…',
      }));
      const pii = await runPiiScanOnTranscript(
        reconciled.transcriptText,
        reconciled.words,
        meta.durationSec,
        []
      );
      commitHistory({
        transcriptText: reconciled.transcriptText,
        words: reconciled.words,
        findings: pii.findings,
        entities: pii.entities,
      });
      setPipelineState((prev) => ({
        ...prev,
        stage: 'ready',
        usedMlPii: pii.usedMl,
        message: undefined,
      }));
      setNotice(
        config.mode === 'artificial_voice'
          ? 'Transcript updated & PII rescanned. Click Regenerate Voice to update the artificial voice.'
          : 'Transcript updated, PII rescanned, and masked audio refreshed.'
      );
    },
    [commitHistory, config.mode, meta, runPiiScanOnTranscript, words]
  );

  // Manual word / phrase redaction in transcript
  const addManualTranscriptSpan = useCallback(
    (startChar: number, endChar: number, category: PiiCategory = 'PERSON') => {
      if (!meta || !transcriptText) return;
      let s = Math.max(0, Math.min(transcriptText.length, startChar));
      let e = Math.max(s, Math.min(transcriptText.length, endChar));
      while (s < e && /\s/.test(transcriptText[s])) s++;
      while (e > s && /\s/.test(transcriptText[e - 1])) e--;
      if (e <= s) return;

      const text = transcriptText.slice(s, e);
      const norm = normalizeLookupKey(text);
      const nonOverlapping = findings.filter(
        (f) => f.location.end <= s || f.location.start >= e
      );

      let entity = entities.find(
        (ent) => ent.category === category && ent.aliases.includes(norm)
      );
      let nextEntities = entities;
      if (!entity) {
        const used = new Set(entities.map((ent) => ent.pseudonym.toLowerCase()).filter(Boolean));
        const sameCatCount = entities.filter((ent) => ent.category === category).length;
        const fromKey = sharedMappingKey.entries.find(
          (entry) => entry.category === category && entry.normalizedKey === norm
        )?.pseudonym;
        const pseudo =
          fromKey ??
          (category !== 'DATE'
            ? generatePseudonym(category, text, seed, used, transcriptText.toLowerCase())
            : '');
        entity = {
          id: `ent_aud_${Date.now().toString(36)}`,
          category,
          canonicalText: text,
          aliases: [norm],
          pseudonym: pseudo,
          labelIndex: sameCatCount + 1,
        };
        nextEntities = [...entities, entity];
      }

      const [aligned] = alignFindingsToWords(
        [
          {
            id: `fnd_aud_${Date.now().toString(36)}_${s}_${e}`,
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

      const nextFindings = [...nonOverlapping, aligned].sort(
        (a, b) => a.location.start - b.location.start
      );
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ findings: nextFindings, entities: nextEntities });
      setSelectedFindingId(aligned.id);
    },
    [
      commitHistory,
      entities,
      findings,
      meta,
      onSyncEntitiesToMappingKey,
      seed,
      sharedMappingKey.entries,
      transcriptText,
      words,
    ]
  );

  // Manual drag-to-select region on waveform (Original Audio Masking mode)
  const addManualWaveformRegion = useCallback(
    (startSec: number, endSec: number) => {
      if (!meta) return;
      const s = Math.max(0, Math.min(meta.durationSec, Math.min(startSec, endSec)));
      const e = Math.max(0, Math.min(meta.durationSec, Math.max(startSec, endSec)));
      if (e - s < 0.08) return;
      const region: ManualAudioRegion = {
        id: `reg_${Date.now().toString(36)}_${Math.round(s * 100)}`,
        startSec: s,
        endSec: e,
        label: `Manual ${s.toFixed(1)}s–${e.toFixed(1)}s`,
        status: 'accepted',
      };
      commitHistory({ manualRegions: [...manualRegions, region] });
      setSelectedFindingId(region.id);
    },
    [commitHistory, manualRegions, meta]
  );

  // Config mutators
  const setMode = useCallback(
    (mode: AudioAnonymizationMode) => {
      setNotice(null);
      const nextConfig: AudioConfig = { ...config, mode };
      commitHistory({ config: nextConfig }, true);
      if (mode === 'artificial_voice' && meta) {
        setOutputStale(true);
      }
    },
    [commitHistory, config, meta]
  );

  const setLanguage = useCallback(
    (language: AudioLanguage) => {
      let nextVoiceId = config.voiceId;
      if (language === 'de' && getVoicePresetById(nextVoiceId).language !== 'de') {
        nextVoiceId = defaultVoiceForLanguage('de');
      } else if (language === 'en' && getVoicePresetById(nextVoiceId).language !== 'en') {
        nextVoiceId = defaultVoiceForLanguage('en');
      }
      commitHistory({ config: { ...config, language, voiceId: nextVoiceId } });
    },
    [commitHistory, config]
  );

  const setSpokenPiiAction = useCallback(
    (spokenPiiAction: SpokenPiiAction) => {
      commitHistory({ config: { ...config, spokenPiiAction } });
    },
    [commitHistory, config]
  );

  const setVoiceId = useCallback(
    (voiceId: string) => {
      commitHistory({ config: { ...config, voiceId } });
    },
    [commitHistory, config]
  );

  const setSpeakingSpeed = useCallback(
    (speakingSpeed: number) => {
      const clamped = Math.max(0.75, Math.min(1.35, Math.round(speakingSpeed * 20) / 20));
      commitHistory({ config: { ...config, speakingSpeed: clamped } });
    },
    [commitHistory, config]
  );

  const setPitchSemitones = useCallback(
    (pitchSemitones: number) => {
      const clamped = Math.max(-4, Math.min(4, Math.round(pitchSemitones * 2) / 2));
      commitHistory({ config: { ...config, pitchSemitones: clamped } });
    },
    [commitHistory, config]
  );

  const setOriginalMaskStyle = useCallback(
    (originalMaskStyle: OriginalMaskStyle) => {
      commitHistory({ config: { ...config, originalMaskStyle } });
    },
    [commitHistory, config]
  );

  const setMaskPaddingMs = useCallback(
    (maskPaddingMs: number) => {
      const clamped = Math.max(0, Math.min(150, Math.round(maskPaddingMs)));
      commitHistory({ config: { ...config, maskPaddingMs: clamped } });
    },
    [commitHistory, config]
  );

  const setVoiceDisguiseEnabled = useCallback(
    (voiceDisguiseEnabled: boolean) => {
      commitHistory({ config: { ...config, voiceDisguiseEnabled } });
    },
    [commitHistory, config]
  );

  const setVoiceDisguisePitch = useCallback(
    (voiceDisguisePitchSemitones: number) => {
      const clamped = Math.max(-6, Math.min(6, Math.round(voiceDisguisePitchSemitones * 2) / 2));
      commitHistory({ config: { ...config, voiceDisguisePitchSemitones: clamped } });
    },
    [commitHistory, config]
  );

  const setVoiceDisguiseFormant = useCallback(
    (voiceDisguiseFormantShift: number) => {
      const clamped = Math.max(0.72, Math.min(1.32, Math.round(voiceDisguiseFormantShift * 100) / 100));
      commitHistory({ config: { ...config, voiceDisguiseFormantShift: clamped } });
    },
    [commitHistory, config]
  );

  // Finding & region mutators
  const toggleFindingStatus = useCallback(
    (id: string) => {
      const nextFindings = findings.map((f) =>
        f.id === id
          ? { ...f, status: f.status === 'accepted' ? ('dismissed' as const) : ('accepted' as const) }
          : f
      );
      commitHistory({ findings: nextFindings });
    },
    [commitHistory, findings]
  );

  const setAllFindingsStatus = useCallback(
    (status: 'accepted' | 'dismissed') => {
      commitHistory({
        findings: findings.map((f) => ({ ...f, status })),
        manualRegions: manualRegions.map((r) => ({ ...r, status })),
      });
    },
    [commitHistory, findings, manualRegions]
  );

  const setFindingActionOverride = useCallback(
    (id: string, actionOverride?: SpokenPiiAction) => {
      commitHistory({
        findings: findings.map((f) => (f.id === id ? { ...f, actionOverride } : f)),
      });
    },
    [commitHistory, findings]
  );

  const setFindingMaskStyleOverride = useCallback(
    (id: string, maskStyleOverride?: OriginalMaskStyle) => {
      commitHistory({
        findings: findings.map((f) => (f.id === id ? { ...f, maskStyleOverride } : f)),
      });
    },
    [commitHistory, findings]
  );

  const updateEntityPseudonym = useCallback(
    (entityId: string, pseudonym: string) => {
      const nextEntities = entities.map((e) =>
        e.id === entityId ? { ...e, pseudonym } : e
      );
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ entities: nextEntities });
    },
    [commitHistory, entities, onSyncEntitiesToMappingKey]
  );

  const deleteManualFinding = useCallback(
    (id: string) => {
      commitHistory({ findings: findings.filter((f) => f.id !== id) });
      if (selectedFindingId === id) setSelectedFindingId(null);
    },
    [commitHistory, findings, selectedFindingId]
  );

  const setManualFindingCategory = useCallback(
    (id: string, category: PiiCategory) => {
      const target = findings.find((f) => f.id === id);
      if (!target || target.category === category) return;
      const used = new Set(entities.map((e) => e.pseudonym.toLowerCase()).filter(Boolean));
      const newPseudo =
        category !== 'DATE'
          ? generatePseudonym(category, target.text, seed, used, transcriptText.toLowerCase())
          : '';
      const nextEntities = entities.map((e) =>
        e.id === target.entityId ? { ...e, category, pseudonym: newPseudo } : e
      );
      const nextFindings = findings.map((f) => (f.id === id ? { ...f, category } : f));
      onSyncEntitiesToMappingKey(nextEntities);
      commitHistory({ findings: nextFindings, entities: nextEntities });
    },
    [commitHistory, entities, findings, onSyncEntitiesToMappingKey, seed, transcriptText]
  );

  const toggleManualRegionStatus = useCallback(
    (id: string) => {
      commitHistory({
        manualRegions: manualRegions.map((r) =>
          r.id === id
            ? { ...r, status: r.status === 'accepted' ? ('dismissed' as const) : ('accepted' as const) }
            : r
        ),
      });
    },
    [commitHistory, manualRegions]
  );

  const setManualRegionMaskStyle = useCallback(
    (id: string, maskStyle?: OriginalMaskStyle) => {
      commitHistory({
        manualRegions: manualRegions.map((r) => (r.id === id ? { ...r, maskStyle } : r)),
      });
    },
    [commitHistory, manualRegions]
  );

  const deleteManualRegion = useCallback(
    (id: string) => {
      commitHistory({ manualRegions: manualRegions.filter((r) => r.id !== id) });
      if (selectedFindingId === id) setSelectedFindingId(null);
    },
    [commitHistory, manualRegions, selectedFindingId]
  );

  const downloadVoicePreset = useCallback(
    async (voiceId: string) => {
      const preset = getVoicePresetById(voiceId);
      setPipelineState((prev) => ({
        ...prev,
        stage: 'loading_voice',
        message: `Downloading ${preset.shortLabel} (~${preset.sizeMb} MB, resumable)…`,
        progressPct: 0,
        error: undefined,
      }));
      try {
        await getClient().loadVoice(voiceId, (p) => {
          setPipelineState((prev) => ({
            ...prev,
            progressPct: p.progressPct,
            downloadedBytes: p.loaded,
            totalBytes: p.total,
            resumedFromBytes: p.resumedFromBytes,
          }));
        });
        await refreshModelStatuses();
        setPipelineState((prev) => ({
          ...prev,
          stage: meta ? 'ready' : 'idle',
          message: undefined,
          progressPct: 100,
        }));
        setNotice(`${preset.shortLabel} downloaded and cached locally.`);
      } catch (err) {
        setPipelineState((prev) => ({
          ...prev,
          stage: 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [getClient, meta, refreshModelStatuses]
  );

  const pauseDownload = useCallback(() => {
    getClient().pauseDownloads();
  }, [getClient]);

  // Exports
  const exportWav = useCallback(() => {
    if (!anonymizedPcm || !meta) return;
    const blob = encodePcmToWavBlob(anonymizedPcm, anonymizedSampleRate, 1);
    const base = meta.filename.replace(/\.[^.]+$/, '') || 'audio';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anonymized-${base}.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [anonymizedPcm, anonymizedSampleRate, meta]);

  const exportTranscriptTxt = useCallback(() => {
    if (!meta || !spokenPlan.anonymizedTranscript) return;
    const blob = new Blob([spokenPlan.anonymizedTranscript + '\n'], {
      type: 'text/plain;charset=utf-8',
    });
    const base = meta.filename.replace(/\.[^.]+$/, '') || 'audio';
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
    originalPcm,
    originalSampleRate,
    originalAudioUrl,
    anonymizedPcm,
    anonymizedSampleRate,
    anonymizedAudioUrl,
    outputStale,
    transcriptText,
    anonymizedTranscript: spokenPlan.anonymizedTranscript,
    words,
    findings,
    entities,
    manualRegions,
    config,
    selectedFindingId,
    setSelectedFindingId,
    playbackTrack,
    setPlaybackTrack,
    notice,
    clearNotice: () => setNotice(null),
    pipelineState,
    whisperAvailable,
    voiceAvailability,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    loadAudioFile,
    loadSampleAudio,
    clearAudio,
    regenerateOutput,
    retranscribeAudio,
    applyEditedTranscript,
    addManualTranscriptSpan,
    addManualWaveformRegion,
    setMode,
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
    toggleFindingStatus,
    setAllFindingsStatus,
    setFindingActionOverride,
    setFindingMaskStyleOverride,
    updateEntityPseudonym,
    setManualFindingCategory,
    deleteManualFinding,
    toggleManualRegionStatus,
    setManualRegionMaskStyle,
    deleteManualRegion,
    downloadVoicePreset,
    pauseDownload,
    exportWav,
    exportTranscriptTxt,
  };
}
