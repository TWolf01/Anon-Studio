/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web';
import { publicAssetUrl } from '../core/assetUrl';
import {
  VOICE_PRESETS,
  getVoicePresetById,
  type VoicePreset,
} from '../core/audio/types';
import {
  downloadFileResumable,
  getBestPartialStore,
} from '../core/ml/resumableDownload';

export type TtsWorkerRequest =
  | { type: 'CHECK_VOICES'; requestId: string }
  | { type: 'LOAD_VOICE'; requestId: string; voiceId: string }
  | {
      type: 'SYNTHESIZE';
      requestId: string;
      voiceId: string;
      texts: string[];
      speakingSpeed: number;
    }
  | { type: 'PAUSE_DOWNLOAD' };

export interface VoiceAvailability {
  voiceId: string;
  availableLocally: boolean;
  cachedInBrowser: boolean;
  loaded: boolean;
}

export type TtsWorkerResponse =
  | {
      type: 'VOICES_STATUS';
      requestId: string;
      voices: VoiceAvailability[];
    }
  | {
      type: 'VOICE_PROGRESS';
      requestId: string;
      voiceId: string;
      loaded: number;
      total: number;
      progressPct?: number;
      resumedFromBytes?: number;
    }
  | {
      type: 'VOICE_READY';
      requestId: string;
      voiceId: string;
      sampleRate: number;
      loadTimeMs: number;
    }
  | {
      type: 'SYNTHESIZE_PROGRESS';
      requestId: string;
      completed: number;
      total: number;
    }
  | {
      type: 'SYNTHESIZE_RESULT';
      requestId: string;
      voiceId: string;
      sampleRate: number;
      pcmChunks: Float32Array[];
      durationMs: number;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
    };

interface PiperVoiceConfig {
  audio?: { sample_rate?: number };
  espeak?: { voice?: string };
  inference?: {
    noise_scale?: number;
    length_scale?: number;
    noise_w?: number;
  };
  num_speakers?: number;
  phoneme_id_map?: Record<string, number[]>;
}

interface PiperPhonemizeModule {
  callMain: (args: string[]) => void;
}

type PiperPhonemizeFactory = (opts: {
  print?: (line: string) => void;
  printErr?: (line: string) => void;
  locateFile?: (path: string) => string;
}) => Promise<PiperPhonemizeModule>;

const TTS_CACHE_NAME = 'anon-studio-tts-voices-v1';

// Reuse same-origin /ort/ WASM runtime (zero CDN downloads)
ort.env.wasm.wasmPaths = publicAssetUrl('ort/');
ort.env.wasm.numThreads = 1;

let activeVoiceId: string | null = null;
let activeSession: ort.InferenceSession | null = null;
let activeConfig: PiperVoiceConfig | null = null;
let phonemizeFactoryPromise: Promise<PiperPhonemizeFactory> | null = null;
let downloadAbort: AbortController | null = null;

function post(msg: TtsWorkerResponse, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, transfer);
  } else {
    self.postMessage(msg);
  }
}

async function hasLocalVoice(preset: VoicePreset): Promise<boolean> {
  try {
    const res = await fetch(preset.localOnnxUrl, { method: 'HEAD' });
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    const cl = Number(res.headers.get('content-length') || 0);
    return cl > 1_000_000;
  } catch {
    return false;
  }
}

async function hasCachedVoice(preset: VoicePreset): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(TTS_CACHE_NAME);
    const hit = await cache.match(preset.remoteOnnxUrl);
    return Boolean(hit);
  } catch {
    return false;
  }
}

async function getPhonemizeFactory(): Promise<PiperPhonemizeFactory> {
  if (!phonemizeFactoryPromise) {
    phonemizeFactoryPromise = (async () => {
      const res = await fetch(publicAssetUrl('tts/piper_phonemize.js'));
      if (!res.ok) {
        throw new Error(`Failed to load local piper_phonemize.js (HTTP ${res.status})`);
      }
      const code = await res.text();
      const factory = new Function(code + '\nreturn createPiperPhonemize;')() as PiperPhonemizeFactory;
      if (typeof factory !== 'function') {
        throw new Error('Local piper_phonemize runtime did not export createPiperPhonemize.');
      }
      return factory;
    })();
  }
  return phonemizeFactoryPromise;
}

/**
 * Phonemize an array of text snippets into Piper phoneme ID sequences using local eSpeak-NG WASM.
 */
async function phonemizeBatch(
  texts: string[],
  espeakVoice: string,
  phonemeIdMap?: Record<string, number[]>
): Promise<number[][]> {
  const factory = await getPhonemizeFactory();
  const stdoutLines: string[] = [];

  const mod = await factory({
    print: (line: string) => {
      if (line && line.trim().startsWith('{')) {
        stdoutLines.push(line.trim());
      }
    },
    printErr: () => {
      // Suppress noisy espeak stderr info messages
    },
    locateFile: (file: string) => publicAssetUrl(`tts/${file}`),
  });

  const payload = JSON.stringify(texts.map((text) => ({ text })));
  mod.callMain([
    '-l',
    espeakVoice,
    '--input',
    payload,
    '--espeak_data',
    '/espeak-ng-data',
  ]);

  const results: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    const rawLine = stdoutLines[i];
    if (!rawLine) {
      results.push([]);
      continue;
    }
    try {
      const parsed = JSON.parse(rawLine) as {
        phoneme_ids?: number[];
        phonemes?: string[];
      };

      // Prefer mapping IPA phonemes through this exact voice's phoneme_id_map when available
      if (phonemeIdMap && Array.isArray(parsed.phonemes) && parsed.phonemes.length > 0) {
        const bos = phonemeIdMap['^'] ?? [1];
        const eos = phonemeIdMap['$'] ?? [2];
        const pad = phonemeIdMap['_'] ?? [0];
        const ids: number[] = [...bos];
        for (const ph of parsed.phonemes) {
          const mapped = phonemeIdMap[ph];
          if (mapped && mapped.length > 0) {
            ids.push(...mapped, ...pad);
          }
        }
        ids.push(...eos);
        results.push(ids);
      } else if (Array.isArray(parsed.phoneme_ids)) {
        results.push(parsed.phoneme_ids);
      } else {
        results.push([]);
      }
    } catch {
      results.push([]);
    }
  }
  return results;
}

async function fetchVoiceAssets(
  preset: VoicePreset,
  requestId: string
): Promise<{ onnxBuffer: ArrayBuffer; config: PiperVoiceConfig }> {
  const isLocal = await hasLocalVoice(preset);
  if (isLocal) {
    const [cfgRes, onnxRes] = await Promise.all([
      fetch(preset.localConfigUrl),
      fetch(preset.localOnnxUrl),
    ]);
    if (!cfgRes.ok || !onnxRes.ok) {
      throw new Error(`Failed to load bundled voice ${preset.id}.`);
    }
    const config = (await cfgRes.json()) as PiperVoiceConfig;
    const onnxBuffer = await onnxRes.arrayBuffer();
    return { onnxBuffer, config };
  }

  // Check browser Cache Storage first, otherwise resumable download via OPFS + Range
  const cache = typeof caches !== 'undefined' ? await caches.open(TTS_CACHE_NAME) : null;
  let cfgResp = cache ? await cache.match(preset.remoteConfigUrl) : undefined;
  let onnxResp = cache ? await cache.match(preset.remoteOnnxUrl) : undefined;

  if (!cfgResp) {
    const fetched = await fetch(preset.remoteConfigUrl);
    if (!fetched.ok) {
      throw new Error(`Failed to download voice config for ${preset.label} (HTTP ${fetched.status}).`);
    }
    if (cache) await cache.put(preset.remoteConfigUrl, fetched.clone());
    cfgResp = fetched;
  }

  if (!onnxResp) {
    downloadAbort = new AbortController();
    const store = getBestPartialStore();
    const storageKey = `tts/${preset.id}.onnx`;
    const blob = await downloadFileResumable({
      url: preset.remoteOnnxUrl,
      storageKey,
      mimeType: 'application/octet-stream',
      store,
      signal: downloadAbort.signal,
      onProgress: (p) => {
        post({
          type: 'VOICE_PROGRESS',
          requestId,
          voiceId: preset.id,
          loaded: p.loaded,
          total: p.total,
          progressPct: p.total > 0 ? Math.min(100, (p.loaded / p.total) * 100) : undefined,
          resumedFromBytes: p.resumedFromBytes,
        });
      },
    });
    downloadAbort = null;
    const resp = new Response(blob, {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(blob.size),
      },
    });
    if (cache) await cache.put(preset.remoteOnnxUrl, resp.clone());
    await store.remove(storageKey);
    onnxResp = resp;
  }

  const config = (await cfgResp.json()) as PiperVoiceConfig;
  const onnxBuffer = await onnxResp.arrayBuffer();
  return { onnxBuffer, config };
}

async function ensureVoiceLoaded(
  voiceId: string,
  requestId: string
): Promise<{ session: ort.InferenceSession; config: PiperVoiceConfig; sampleRate: number }> {
  const preset = getVoicePresetById(voiceId);
  if (activeVoiceId === preset.id && activeSession && activeConfig) {
    return {
      session: activeSession,
      config: activeConfig,
      sampleRate: activeConfig.audio?.sample_rate ?? preset.sampleRate,
    };
  }

  const { onnxBuffer, config } = await fetchVoiceAssets(preset, requestId);

  // Release previous ONNX session to keep RAM tidy
  if (activeSession) {
    try {
      await activeSession.release();
    } catch {
      // ignore
    }
    activeSession = null;
  }

  const session = await ort.InferenceSession.create(new Uint8Array(onnxBuffer), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });

  activeVoiceId = preset.id;
  activeSession = session;
  activeConfig = config;

  return {
    session,
    config,
    sampleRate: config.audio?.sample_rate ?? preset.sampleRate,
  };
}

/**
 * Split a long text chunk into natural sentences so VITS stays fast and avoids attention drift.
 */
function splitIntoSentences(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const raw = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const out: string[] = [];
  for (const part of raw) {
    if (part.length <= 220) {
      out.push(part);
    } else {
      // Split overly long run-on sentences at commas/semicolons
      const sub = part.split(/(?<=[,;:])\s+/).filter(Boolean);
      out.push(...sub);
    }
  }
  return out;
}

async function runPiperInference(
  session: ort.InferenceSession,
  config: PiperVoiceConfig,
  phonemeIds: number[],
  speakingSpeed: number
): Promise<Float32Array> {
  if (phonemeIds.length === 0) return new Float32Array(0);

  const noiseScale = config.inference?.noise_scale ?? 0.667;
  const baseLengthScale = config.inference?.length_scale ?? 1.0;
  const noiseW = config.inference?.noise_w ?? 0.8;
  const clampedSpeed = Math.max(0.65, Math.min(1.5, speakingSpeed));
  const lengthScale = baseLengthScale / clampedSpeed;

  const inputData = BigInt64Array.from(phonemeIds.map((id) => BigInt(id)));
  const inputTensor = new ort.Tensor('int64', inputData, [1, phonemeIds.length]);
  const lengthsTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(phonemeIds.length)]), [
    1,
  ]);
  const scalesTensor = new ort.Tensor(
    'float32',
    Float32Array.from([noiseScale, lengthScale, noiseW]),
    [3]
  );

  const feeds: Record<string, ort.Tensor> = {
    input: inputTensor,
    input_lengths: lengthsTensor,
    scales: scalesTensor,
  };

  if ((config.num_speakers ?? 1) > 1 && session.inputNames.includes('sid')) {
    feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(0)]), [1]);
  }

  const results = await session.run(feeds);
  const outName = session.outputNames[0] ?? 'output';
  const outTensor = results[outName];
  if (!outTensor || !(outTensor.data instanceof Float32Array)) {
    return new Float32Array(0);
  }
  return new Float32Array(outTensor.data);
}

self.addEventListener('message', async (event: MessageEvent<TtsWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'PAUSE_DOWNLOAD') {
    downloadAbort?.abort();
    return;
  }

  if (msg.type === 'CHECK_VOICES') {
    const voices: VoiceAvailability[] = await Promise.all(
      VOICE_PRESETS.map(async (preset) => {
        const [availableLocally, cachedInBrowser] = await Promise.all([
          hasLocalVoice(preset),
          hasCachedVoice(preset),
        ]);
        return {
          voiceId: preset.id,
          availableLocally,
          cachedInBrowser,
          loaded: activeVoiceId === preset.id && Boolean(activeSession),
        };
      })
    );
    post({ type: 'VOICES_STATUS', requestId: msg.requestId, voices });
    return;
  }

  if (msg.type === 'LOAD_VOICE') {
    const start = performance.now();
    try {
      const { sampleRate } = await ensureVoiceLoaded(msg.voiceId, msg.requestId);
      post({
        type: 'VOICE_READY',
        requestId: msg.requestId,
        voiceId: msg.voiceId,
        sampleRate,
        loadTimeMs: Math.round(performance.now() - start),
      });
    } catch (err) {
      downloadAbort = null;
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'SYNTHESIZE') {
    const start = performance.now();
    try {
      const { session, config, sampleRate } = await ensureVoiceLoaded(msg.voiceId, msg.requestId);
      const preset = getVoicePresetById(msg.voiceId);
      const espeakVoice = config.espeak?.voice ?? (preset.language === 'de' ? 'de' : 'en-us');

      // Expand each input text segment into sentence slices while tracking which input segment each belongs to
      const flatSentences: string[] = [];
      const segmentRanges: Array<{ startIdx: number; count: number }> = [];

      for (const text of msg.texts) {
        const sentences = splitIntoSentences(text);
        segmentRanges.push({ startIdx: flatSentences.length, count: sentences.length });
        flatSentences.push(...sentences);
      }

      const allPhonemeIds =
        flatSentences.length > 0
          ? await phonemizeBatch(flatSentences, espeakVoice, config.phoneme_id_map)
          : [];

      const sentencePcms: Float32Array[] = [];
      for (let i = 0; i < allPhonemeIds.length; i++) {
        const pcm = await runPiperInference(
          session,
          config,
          allPhonemeIds[i],
          msg.speakingSpeed
        );
        sentencePcms.push(pcm);
        post({
          type: 'SYNTHESIZE_PROGRESS',
          requestId: msg.requestId,
          completed: i + 1,
          total: allPhonemeIds.length,
        });
      }

      // Re-group sentence PCMs back to one Float32Array per input text segment
      const pauseBetweenSentences = new Float32Array(Math.round(sampleRate * 0.14));
      const pcmChunks: Float32Array[] = segmentRanges.map(({ startIdx, count }) => {
        if (count === 0) return new Float32Array(0);
        if (count === 1) return sentencePcms[startIdx] ?? new Float32Array(0);
        const slice = sentencePcms.slice(startIdx, startIdx + count);
        let totalLen = 0;
        for (let k = 0; k < slice.length; k++) {
          totalLen += slice[k].length + (k < slice.length - 1 ? pauseBetweenSentences.length : 0);
        }
        const merged = new Float32Array(totalLen);
        let pos = 0;
        for (let k = 0; k < slice.length; k++) {
          merged.set(slice[k], pos);
          pos += slice[k].length;
          if (k < slice.length - 1) {
            merged.set(pauseBetweenSentences, pos);
            pos += pauseBetweenSentences.length;
          }
        }
        return merged;
      });

      const transfers = pcmChunks.map((c) => c.buffer);
      post(
        {
          type: 'SYNTHESIZE_RESULT',
          requestId: msg.requestId,
          voiceId: preset.id,
          sampleRate,
          pcmChunks,
          durationMs: Math.round(performance.now() - start),
        },
        transfers
      );
    } catch (err) {
      downloadAbort = null;
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
