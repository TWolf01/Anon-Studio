/// <reference lib="webworker" />
import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
} from '@huggingface/transformers';
import { publicAssetUrl } from '../core/assetUrl';
import {
  WHISPER_MODEL_PACK,
  type AudioLanguage,
} from '../core/audio/types';
import type { WhisperWordChunk } from '../core/audio/transcriptAligner';
import { prefetchModelToCacheResumable } from '../core/ml/resumableDownload';

export type WhisperWorkerRequest =
  | { type: 'CHECK_STATUS'; requestId: string }
  | { type: 'ENSURE_LOADED'; requestId: string }
  | {
      type: 'TRANSCRIBE';
      requestId: string;
      audio16k: Float32Array;
      language: AudioLanguage;
    }
  | { type: 'PAUSE_DOWNLOAD' };

export type WhisperWorkerResponse =
  | {
      type: 'STATUS';
      requestId: string;
      loaded: boolean;
      hasLocalBundled: boolean;
      hasCached: boolean;
    }
  | {
      type: 'LOAD_PROGRESS';
      requestId: string;
      file?: string;
      loaded?: number;
      total?: number;
      progressPct?: number;
      resumedFromBytes?: number;
      source: 'local' | 'cache' | 'remote';
    }
  | {
      type: 'LOADED';
      requestId: string;
      source: 'local' | 'cache' | 'remote';
      loadTimeMs: number;
    }
  | {
      type: 'TRANSCRIBE_RESULT';
      requestId: string;
      text: string;
      chunks: WhisperWordChunk[];
      durationMs: number;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
    };

// Serve ONNX Runtime WASM from same-origin /ort/ (zero CDN calls)
const ortEnv = (
  env as unknown as {
    backends?: { onnx?: { wasm?: { wasmPaths?: string } } };
  }
).backends?.onnx?.wasm;
if (ortEnv) {
  ortEnv.wasmPaths = publicAssetUrl('ort/');
}

let asrPipeline: AutomaticSpeechRecognitionPipeline | null = null;
let loadedSource: 'local' | 'cache' | 'remote' = 'local';
let downloadAbort: AbortController | null = null;

function post(msg: WhisperWorkerResponse) {
  self.postMessage(msg);
}

async function hasLocalBundledWhisper(): Promise<boolean> {
  try {
    const res = await fetch(
      publicAssetUrl(`models/${WHISPER_MODEL_PACK.repoId}/onnx/encoder_model_quantized.onnx`),
      { method: 'HEAD' }
    );
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    const cl = Number(res.headers.get('content-length') || 0);
    return cl > 1_000_000;
  } catch {
    return false;
  }
}

async function hasCachedWhisper(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    return keys.some(
      (k) =>
        k.url.includes('whisper-base_timestamped') &&
        k.url.includes('decoder_model_merged_quantized.onnx')
    );
  } catch {
    return false;
  }
}

async function ensurePipeline(requestId: string): Promise<'local' | 'cache' | 'remote'> {
  if (asrPipeline) return loadedSource;

  const isLocal = await hasLocalBundledWhisper();
  if (isLocal) {
    loadedSource = 'local';
    env.allowLocalModels = true;
    env.localModelPath = publicAssetUrl('models/');
    env.allowRemoteModels = false;
    env.useBrowserCache = false;
  } else {
    const isCached = await hasCachedWhisper();
    loadedSource = isCached ? 'cache' : 'remote';
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
    env.remoteHost = 'https://huggingface.co/';

    downloadAbort = new AbortController();
    await prefetchModelToCacheResumable({
      remoteHost: 'https://huggingface.co/',
      repoId: WHISPER_MODEL_PACK.repoId,
      files: [...WHISPER_MODEL_PACK.files],
      signal: downloadAbort.signal,
      onFileProgress: (p) => {
        const pct = p.total > 0 ? Math.min(100, (p.loaded / p.total) * 100) : undefined;
        post({
          type: 'LOAD_PROGRESS',
          requestId,
          file: p.file,
          loaded: p.loaded,
          total: p.total,
          progressPct: pct,
          resumedFromBytes: p.resumedFromBytes,
          source: loadedSource,
        });
      },
    });
    downloadAbort = null;
  }

  asrPipeline = await (pipeline as unknown as (
    task: string,
    model: string,
    opts: Record<string, unknown>
  ) => Promise<AutomaticSpeechRecognitionPipeline>)(
    'automatic-speech-recognition',
    WHISPER_MODEL_PACK.repoId,
    {
      device: 'wasm',
      dtype: {
        encoder_model: 'q8',
        decoder_model_merged: 'q8',
      },
      local_files_only: isLocal,
      progress_callback: (info: Record<string, unknown>) => {
        if (typeof info.progress === 'number') {
          post({
            type: 'LOAD_PROGRESS',
            requestId,
            file: typeof info.file === 'string' ? info.file : undefined,
            loaded: typeof info.loaded === 'number' ? info.loaded : undefined,
            total: typeof info.total === 'number' ? info.total : undefined,
            progressPct: info.progress,
            source: loadedSource,
          });
        }
      },
    }
  );

  return loadedSource;
}

self.addEventListener('message', async (event: MessageEvent<WhisperWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'PAUSE_DOWNLOAD') {
    downloadAbort?.abort();
    return;
  }

  if (msg.type === 'CHECK_STATUS') {
    const [hasLocalBundled, hasCached] = await Promise.all([
      hasLocalBundledWhisper(),
      hasCachedWhisper(),
    ]);
    post({
      type: 'STATUS',
      requestId: msg.requestId,
      loaded: Boolean(asrPipeline),
      hasLocalBundled,
      hasCached,
    });
    return;
  }

  if (msg.type === 'ENSURE_LOADED') {
    const start = performance.now();
    try {
      const source = await ensurePipeline(msg.requestId);
      post({
        type: 'LOADED',
        requestId: msg.requestId,
        source,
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

  if (msg.type === 'TRANSCRIBE') {
    const start = performance.now();
    try {
      await ensurePipeline(msg.requestId);
      if (!asrPipeline) {
        throw new Error('Whisper transcription model failed to initialize.');
      }

      const langOption =
        msg.language === 'de' ? 'german' : msg.language === 'en' ? 'english' : undefined;

      const baseOpts: Record<string, unknown> = {
        chunk_length_s: 30,
        stride_length_s: 5,
        // Only force language + task when explicitly chosen; in 'auto' mode,
        // generation_config.json's forced_decoder_ids [[1, null], [2, transcribe]]
        // natively auto-detects EN vs DE without forcing English translation.
        ...(langOption ? { language: langOption, task: 'transcribe' } : {}),
      };

      let rawResult: unknown;
      try {
        rawResult = await (
          asrPipeline as unknown as (
            audio: Float32Array,
            opts: Record<string, unknown>
          ) => Promise<unknown>
        )(msg.audio16k, {
          ...baseOpts,
          return_timestamps: 'word',
        });
      } catch {
        // Fallback to segment timestamps if word-level alignment fails on edge-case audio
        rawResult = await (
          asrPipeline as unknown as (
            audio: Float32Array,
            opts: Record<string, unknown>
          ) => Promise<unknown>
        )(msg.audio16k, {
          ...baseOpts,
          return_timestamps: true,
        });
      }

      const parsed = (rawResult ?? {}) as {
        text?: string;
        chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }>;
      };

      const chunks: WhisperWordChunk[] = (parsed.chunks ?? [])
        .filter((c) => typeof c.text === 'string' && c.text.trim().length > 0)
        .map((c) => ({
          text: c.text ?? '',
          timestamp: Array.isArray(c.timestamp) ? c.timestamp : [null, null],
        }));

      post({
        type: 'TRANSCRIBE_RESULT',
        requestId: msg.requestId,
        text: (parsed.text ?? '').trim(),
        chunks,
        durationMs: Math.round(performance.now() - start),
      });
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
