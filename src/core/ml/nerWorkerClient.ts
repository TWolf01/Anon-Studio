import type {
  BackendPreference,
  CacheStatus,
  ComputeBackend,
  ModelLoadProgress,
} from './modelConfig';
import type { RawDetection } from '../types';
import type { WorkerRequest, WorkerResponse } from '../../workers/ner.worker';

export interface ModelReadyInfo {
  repoId: string;
  backend: ComputeBackend;
  dtype: string;
  loadTimeMs: number;
  webgpuAvailable: boolean;
  source: 'local' | 'cache' | 'remote';
  fallbackReason?: string;
}

export interface ScanResultInfo {
  detections: RawDetection[];
  durationMs: number;
  backend: ComputeBackend;
  chunksProcessed: number;
}

export class WorkerCallError extends Error {
  cache?: CacheStatus;
  constructor(message: string, cache?: CacheStatus) {
    super(message);
    this.cache = cache;
  }
}

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onLoadProgress?: (progress: ModelLoadProgress) => void;
  onScanProgress?: (completed: number, total: number) => void;
};

export class NerWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingCall>();
  private reqCounter = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../../workers/ner.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        this.handleMessage(event.data);
      });
      this.worker.addEventListener('error', (err) => {
        const message = err.message || 'ML Web Worker encountered an unexpected error.';
        for (const [, call] of this.pending) {
          call.reject(new Error(message));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      });
    }
    return this.worker;
  }

  private nextId(): string {
    return `req_${++this.reqCounter}`;
  }

  private handleMessage(msg: WorkerResponse) {
    const call = this.pending.get(msg.requestId);
    if (!call) return;

    if (msg.type === 'LOAD_PROGRESS') {
      call.onLoadProgress?.(msg.progress);
      return;
    }
    if (msg.type === 'SCAN_PROGRESS') {
      call.onScanProgress?.(msg.completedChunks, msg.totalChunks);
      return;
    }

    this.pending.delete(msg.requestId);

    if (msg.type === 'ERROR') {
      call.reject(new WorkerCallError(msg.message, msg.cache));
      return;
    }

    if (msg.type === 'MODEL_READY') {
      call.resolve({
        repoId: msg.repoId,
        backend: msg.backend,
        dtype: msg.dtype,
        loadTimeMs: msg.loadTimeMs,
        webgpuAvailable: msg.webgpuAvailable,
        source: msg.source,
        fallbackReason: msg.fallbackReason,
      } satisfies ModelReadyInfo);
      return;
    }

    if (msg.type === 'SCAN_RESULT') {
      call.resolve({
        detections: msg.detections,
        durationMs: msg.durationMs,
        backend: msg.backend,
        chunksProcessed: msg.chunksProcessed,
      } satisfies ScanResultInfo);
      return;
    }

    if (msg.type === 'CACHE_STATUS') {
      call.resolve(msg.cache);
    }
  }

  private send<T>(
    request: WorkerRequest,
    callbacks?: {
      onLoadProgress?: (progress: ModelLoadProgress) => void;
      onScanProgress?: (completed: number, total: number) => void;
    }
  ): Promise<T> {
    const worker = this.ensureWorker();
    const requestId = 'requestId' in request ? request.requestId : this.nextId();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onLoadProgress: callbacks?.onLoadProgress,
        onScanProgress: callbacks?.onScanProgress,
      });
      worker.postMessage(request);
    });
  }

  loadModel(
    repoId: string,
    preference: BackendPreference,
    customHost: string | undefined,
    onProgress?: (progress: ModelLoadProgress) => void
  ): Promise<ModelReadyInfo> {
    const requestId = this.nextId();
    return this.send<ModelReadyInfo>(
      { type: 'LOAD_MODEL', requestId, repoId, preference, customHost },
      { onLoadProgress: onProgress }
    );
  }

  pauseDownload() {
    this.worker?.postMessage({ type: 'PAUSE_DOWNLOAD' } satisfies WorkerRequest);
  }

  scanText(
    text: string,
    onProgress?: (completed: number, total: number) => void
  ): Promise<ScanResultInfo> {
    const requestId = this.nextId();
    return this.send<ScanResultInfo>(
      { type: 'SCAN', requestId, text },
      { onScanProgress: onProgress }
    );
  }

  cancelScan() {
    this.worker?.postMessage({ type: 'CANCEL' } satisfies WorkerRequest);
  }

  checkCache(repoId?: string): Promise<CacheStatus> {
    const requestId = this.nextId();
    return this.send<CacheStatus>({ type: 'CHECK_CACHE', requestId, repoId });
  }

  clearCache(repoId?: string): Promise<CacheStatus> {
    const requestId = this.nextId();
    return this.send<CacheStatus>({ type: 'CLEAR_CACHE', requestId, repoId });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
