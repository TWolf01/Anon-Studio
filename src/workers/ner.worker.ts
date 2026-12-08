/// <reference lib="webworker" />
import { env, pipeline, type TokenClassificationPipeline } from '@huggingface/transformers';
import { publicAssetUrl } from '../core/assetUrl';
import { chunkText, deduplicateChunkDetections } from '../core/ml/chunker';
import { mapTokenPredictionsToDetections, type RawTokenPrediction } from '../core/ml/labelMapper';
import {
  DEFAULT_MODEL_PACK,
  type BackendPreference,
  type CacheStatus,
  type ComputeBackend,
  type ModelLoadProgress,
} from '../core/ml/modelConfig';
import {
  getBestPartialStore,
  prefetchModelToCacheResumable,
} from '../core/ml/resumableDownload';
import type { RawDetection } from '../core/types';

export type WorkerRequest =
  | {
      type: 'LOAD_MODEL';
      requestId: string;
      repoId: string;
      preference: BackendPreference;
      customHost?: string;
    }
  | {
      type: 'PAUSE_DOWNLOAD';
    }
  | {
      type: 'SCAN';
      requestId: string;
      text: string;
      minConfidence?: number;
    }
  | {
      type: 'CANCEL';
    }
  | {
      type: 'CHECK_CACHE';
      requestId: string;
      repoId?: string;
    }
  | {
      type: 'CLEAR_CACHE';
      requestId: string;
      repoId?: string;
    };

export type WorkerResponse =
  | {
      type: 'LOAD_PROGRESS';
      requestId: string;
      progress: ModelLoadProgress;
    }
  | {
      type: 'MODEL_READY';
      requestId: string;
      repoId: string;
      backend: ComputeBackend;
      dtype: string;
      loadTimeMs: number;
      webgpuAvailable: boolean;
      source: 'local' | 'cache' | 'remote';
      fallbackReason?: string;
    }
  | {
      type: 'SCAN_PROGRESS';
      requestId: string;
      completedChunks: number;
      totalChunks: number;
    }
  | {
      type: 'SCAN_RESULT';
      requestId: string;
      detections: RawDetection[];
      durationMs: number;
      backend: ComputeBackend;
      chunksProcessed: number;
    }
  | {
      type: 'CACHE_STATUS';
      requestId: string;
      cache: CacheStatus;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
      cache?: CacheStatus;
    };

let activePipeline: TokenClassificationPipeline | null = null;
let activeRepoId = '';
let activeBackend: ComputeBackend = 'wasm';
let cancelRequested = false;
let activeDownloadAbort: AbortController | null = null;

// Always serve ONNX Runtime WASM binaries from our own origin (/ort/) to avoid
// downloading ~21 MB from cdn.jsdelivr.net.
const ortEnv = (
  env as unknown as {
    backends?: { onnx?: { wasm?: { wasmPaths?: string } } };
  }
).backends?.onnx?.wasm;
if (ortEnv) {
  ortEnv.wasmPaths = publicAssetUrl('ort/');
}

interface WebGpuProbe {
  available: boolean;
  hasF16: boolean;
  reason?: string;
}

async function probeWebGpu(): Promise<WebGpuProbe> {
  const nav = navigator as Navigator & {
    gpu?: {
      requestAdapter: () => Promise<{
        features?: Set<string>;
      } | null>;
    };
  };
  if (!nav.gpu) {
    return { available: false, hasF16: false, reason: 'WebGPU API not available in this browser.' };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return { available: false, hasF16: false, reason: 'No compatible WebGPU adapter found.' };
    }
    const hasF16 = Boolean(adapter.features && adapter.features.has('shader-f16'));
    return { available: true, hasF16 };
  } catch (err) {
    return {
      available: false,
      hasF16: false,
      reason: err instanceof Error ? err.message : 'WebGPU probe failed.',
    };
  }
}

async function checkLocalBundledModel(
  repoId: string,
  onnxRelPath = 'onnx/model_quantized.onnx'
): Promise<boolean> {
  try {
    const res = await fetch(publicAssetUrl(`models/${repoId}/${onnxRelPath}`), { method: 'HEAD' });
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    const cl = Number(res.headers.get('content-length') || 0);
    return cl > 1_000_000;
  } catch {
    return false;
  }
}

async function inspectCache(repoId = DEFAULT_MODEL_PACK.repoId): Promise<CacheStatus> {
  const partialStore = getBestPartialStore();
  const [partial, hasLocalBundledModel] = await Promise.all([
    partialStore.inspectAll(),
    checkLocalBundledModel(repoId),
  ]);

  if (typeof caches === 'undefined') {
    return {
      supported: false,
      cachedBytes: 0,
      fileCount: 0,
      hasModelWeights: false,
      hasLocalBundledModel,
      partial,
    };
  }

  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    let cachedBytes = 0;
    let hasModelWeights = false;
    for (const req of keys) {
      if (req.url.endsWith('.onnx')) {
        hasModelWeights = true;
      }
      const res = await cache.match(req);
      if (res) {
        const cl = res.headers.get('content-length');
        if (cl && !Number.isNaN(Number(cl))) {
          cachedBytes += Number(cl);
        } else {
          const blob = await res.clone().blob();
          cachedBytes += blob.size;
        }
      }
    }
    return {
      supported: true,
      cachedBytes,
      fileCount: keys.length,
      hasModelWeights,
      hasLocalBundledModel,
      partial,
    };
  } catch {
    return {
      supported: false,
      cachedBytes: 0,
      fileCount: 0,
      hasModelWeights: false,
      hasLocalBundledModel,
      partial,
    };
  }
}

async function clearModelCache(repoId = DEFAULT_MODEL_PACK.repoId): Promise<CacheStatus> {
  if (typeof caches !== 'undefined') {
    await caches.delete('transformers-cache');
  }
  await getBestPartialStore().clearAll();
  activePipeline = null;
  activeRepoId = '';
  return inspectCache(repoId);
}

function post(msg: WorkerResponse) {
  self.postMessage(msg);
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'CANCEL') {
    cancelRequested = true;
    return;
  }

  if (msg.type === 'PAUSE_DOWNLOAD') {
    activeDownloadAbort?.abort();
    return;
  }

  if (msg.type === 'CHECK_CACHE') {
    const cache = await inspectCache(msg.repoId);
    post({ type: 'CACHE_STATUS', requestId: msg.requestId, cache });
    return;
  }

  if (msg.type === 'CLEAR_CACHE') {
    const cache = await clearModelCache(msg.repoId);
    post({ type: 'CACHE_STATUS', requestId: msg.requestId, cache });
    return;
  }

  if (msg.type === 'LOAD_MODEL') {
    const startTime = performance.now();
    activeDownloadAbort = new AbortController();

    try {
      const gpu = await probeWebGpu();
      const useExplicitWebGpu = msg.preference === 'webgpu';

      if (useExplicitWebGpu && !gpu.available) {
        throw new Error(gpu.reason || 'WebGPU is not available on this device/browser.');
      }

      // Data-saver rule: NEVER download a 433 MB/1.1 GB model and then fall back to another 279 MB model.
      // Auto and WASM use compact q8 (~279 MB). WebGPU only runs when explicitly selected (q4f16 ~433 MB).
      const targetBackend: ComputeBackend = useExplicitWebGpu ? 'webgpu' : 'wasm';
      const targetDtype = useExplicitWebGpu ? (gpu.hasF16 ? 'q4f16' : 'fp32') : 'q8';
      const onnxRelPath =
        targetDtype === 'q4f16'
          ? 'onnx/model_q4f16.onnx'
          : targetDtype === 'fp32'
            ? 'onnx/model.onnx'
            : 'onnx/model_quantized.onnx';

      const useLocalBundled =
        !msg.customHost?.trim() && (await checkLocalBundledModel(msg.repoId, onnxRelPath));

      let loadedSource: 'local' | 'cache' | 'remote' = 'remote';

      const progressCallback = (info: Record<string, unknown>) => {
        post({
          type: 'LOAD_PROGRESS',
          requestId: msg.requestId,
          progress: {
            status: (info.status as ModelLoadProgress['status']) || 'progress',
            file: typeof info.file === 'string' ? info.file : undefined,
            progress: typeof info.progress === 'number' ? info.progress : undefined,
            loaded: typeof info.loaded === 'number' ? info.loaded : undefined,
            total: typeof info.total === 'number' ? info.total : undefined,
            source: loadedSource,
          },
        });
      };

      if (useLocalBundled) {
        loadedSource = 'local';
        env.allowLocalModels = true;
        env.localModelPath = publicAssetUrl('models/');
        env.allowRemoteModels = false;
        env.useBrowserCache = false;
      } else {
        const remoteHost = msg.customHost?.trim()
          ? msg.customHost.trim().replace(/\/+$/, '') + '/'
          : 'https://huggingface.co/';

        env.allowLocalModels = false;
        env.allowRemoteModels = true;
        env.useBrowserCache = true;
        env.remoteHost = remoteHost;

        const requiredFiles =
          targetDtype === 'q4f16'
            ? DEFAULT_MODEL_PACK.q4f16Files
            : DEFAULT_MODEL_PACK.q8Files;

        // Check if already cached before prefetching
        const beforeCache = await inspectCache(msg.repoId);
        loadedSource = beforeCache.hasModelWeights ? 'cache' : 'remote';

        // Resumable OPFS + HTTP Range prefetch into transformers-cache!
        await prefetchModelToCacheResumable({
          remoteHost,
          repoId: msg.repoId,
          files: requiredFiles,
          signal: activeDownloadAbort.signal,
          onFileProgress: (p) => {
            const pct = p.total > 0 ? Math.min(100, (p.loaded / p.total) * 100) : undefined;
            post({
              type: 'LOAD_PROGRESS',
              requestId: msg.requestId,
              progress: {
                status: 'progress',
                file: p.file,
                progress: pct,
                loaded: p.loaded,
                total: p.total,
                resumedFromBytes: p.resumedFromBytes,
                source: loadedSource,
                retryingAttempt: p.retryingAttempt,
              },
            });
          },
        });
      }

      activePipeline = await (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<TokenClassificationPipeline>)('token-classification', msg.repoId, {
        device: targetBackend,
        dtype: targetDtype,
        local_files_only: useLocalBundled,
        progress_callback: progressCallback,
      });

      activeRepoId = msg.repoId;
      activeBackend = targetBackend;
      activeDownloadAbort = null;

      post({
        type: 'MODEL_READY',
        requestId: msg.requestId,
        repoId: msg.repoId,
        backend: targetBackend,
        dtype: targetDtype,
        loadTimeMs: Math.round(performance.now() - startTime),
        webgpuAvailable: gpu.available,
        source: loadedSource,
      });
    } catch (err) {
      activeDownloadAbort = null;
      const cache = await inspectCache(msg.repoId);
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
        cache,
      });
    }
    return;
  }

  if (msg.type === 'SCAN') {
    cancelRequested = false;
    const startTime = performance.now();
    if (!activePipeline) {
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        message: 'Local AI model is not loaded yet.',
      });
      return;
    }

    try {
      const chunks = chunkText(msg.text);
      const allDetections: RawDetection[] = [];
      const detectorName = `ml:${activeRepoId.split('/').pop() || activeRepoId}`;

      for (let i = 0; i < chunks.length; i++) {
        if (cancelRequested) {
          post({
            type: 'ERROR',
            requestId: msg.requestId,
            message: 'Scan cancelled.',
          });
          return;
        }

        const chunk = chunks[i];
        const rawOut = await activePipeline(chunk.text, {
          ignore_labels: ['O'],
        });

        const predictions = (Array.isArray(rawOut) ? rawOut : []) as unknown as RawTokenPrediction[];
        const mapped = mapTokenPredictionsToDetections(
          chunk.text,
          chunk.start,
          predictions,
          detectorName,
          msg.minConfidence ?? 0.52
        );
        allDetections.push(...mapped);

        post({
          type: 'SCAN_PROGRESS',
          requestId: msg.requestId,
          completedChunks: i + 1,
          totalChunks: chunks.length,
        });
      }

      const deduped = deduplicateChunkDetections(allDetections);

      post({
        type: 'SCAN_RESULT',
        requestId: msg.requestId,
        detections: deduped,
        durationMs: Math.round(performance.now() - startTime),
        backend: activeBackend,
        chunksProcessed: chunks.length,
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
