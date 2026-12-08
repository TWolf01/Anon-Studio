import type { AudioLanguage } from './types';
import type { WhisperWordChunk } from './transcriptAligner';
import type {
  WhisperWorkerRequest,
  WhisperWorkerResponse,
} from '../../workers/whisper.worker';
import type {
  TtsWorkerRequest,
  TtsWorkerResponse,
  VoiceAvailability,
} from '../../workers/tts.worker';

export type { VoiceAvailability };

interface PendingReq<T> {
  resolve: (val: T) => void;
  reject: (err: Error) => void;
  onProgress?: (info: {
    progressPct?: number;
    loaded?: number;
    total?: number;
    resumedFromBytes?: number;
    completed?: number;
    totalSteps?: number;
  }) => void;
}

export class AudioWorkersClient {
  private whisperWorker: Worker | null = null;
  private ttsWorker: Worker | null = null;
  private whisperPending = new Map<string, PendingReq<unknown>>();
  private ttsPending = new Map<string, PendingReq<unknown>>();
  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${Date.now().toString(36)}_${this.seq}`;
  }

  private getWhisperWorker(): Worker {
    if (!this.whisperWorker) {
      this.whisperWorker = new Worker(
        new URL('../../workers/whisper.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.whisperWorker.onmessage = (event: MessageEvent<WhisperWorkerResponse>) => {
        const msg = event.data;
        const entry = this.whisperPending.get(msg.requestId);
        if (!entry) return;

        if (msg.type === 'LOAD_PROGRESS') {
          entry.onProgress?.({
            progressPct: msg.progressPct,
            loaded: msg.loaded,
            total: msg.total,
            resumedFromBytes: msg.resumedFromBytes,
          });
          return;
        }

        this.whisperPending.delete(msg.requestId);
        if (msg.type === 'ERROR') {
          entry.reject(new Error(msg.message));
        } else {
          entry.resolve(msg);
        }
      };
      this.whisperWorker.onerror = (err) => {
        const error = new Error(err.message || 'Whisper worker crashed.');
        for (const [, p] of this.whisperPending) p.reject(error);
        this.whisperPending.clear();
      };
    }
    return this.whisperWorker;
  }

  private getTtsWorker(): Worker {
    if (!this.ttsWorker) {
      this.ttsWorker = new Worker(
        new URL('../../workers/tts.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.ttsWorker.onmessage = (event: MessageEvent<TtsWorkerResponse>) => {
        const msg = event.data;
        const entry = this.ttsPending.get(msg.requestId);
        if (!entry) return;

        if (msg.type === 'VOICE_PROGRESS') {
          entry.onProgress?.({
            progressPct: msg.progressPct,
            loaded: msg.loaded,
            total: msg.total,
            resumedFromBytes: msg.resumedFromBytes,
          });
          return;
        }
        if (msg.type === 'SYNTHESIZE_PROGRESS') {
          entry.onProgress?.({
            completed: msg.completed,
            totalSteps: msg.total,
            progressPct: msg.total > 0 ? Math.round((msg.completed / msg.total) * 100) : 0,
          });
          return;
        }

        this.ttsPending.delete(msg.requestId);
        if (msg.type === 'ERROR') {
          entry.reject(new Error(msg.message));
        } else {
          entry.resolve(msg);
        }
      };
      this.ttsWorker.onerror = (err) => {
        const error = new Error(err.message || 'TTS worker crashed.');
        for (const [, p] of this.ttsPending) p.reject(error);
        this.ttsPending.clear();
      };
    }
    return this.ttsWorker;
  }

  async checkWhisperStatus(): Promise<{
    loaded: boolean;
    hasLocalBundled: boolean;
    hasCached: boolean;
  }> {
    const requestId = this.nextId('wst');
    return new Promise((resolve, reject) => {
      this.whisperPending.set(requestId, {
        resolve: (res) => {
          const r = res as Extract<WhisperWorkerResponse, { type: 'STATUS' }>;
          resolve({
            loaded: r.loaded,
            hasLocalBundled: r.hasLocalBundled,
            hasCached: r.hasCached,
          });
        },
        reject,
      });
      const req: WhisperWorkerRequest = { type: 'CHECK_STATUS', requestId };
      this.getWhisperWorker().postMessage(req);
    });
  }

  async transcribe(
    audio16k: Float32Array,
    language: AudioLanguage,
    onProgress?: PendingReq<unknown>['onProgress']
  ): Promise<{ text: string; chunks: WhisperWordChunk[]; durationMs: number }> {
    const requestId = this.nextId('tr');
    const copy = new Float32Array(audio16k);
    return new Promise((resolve, reject) => {
      this.whisperPending.set(requestId, {
        resolve: (res) => {
          const r = res as Extract<WhisperWorkerResponse, { type: 'TRANSCRIBE_RESULT' }>;
          resolve({ text: r.text, chunks: r.chunks, durationMs: r.durationMs });
        },
        reject,
        onProgress,
      });
      const req: WhisperWorkerRequest = {
        type: 'TRANSCRIBE',
        requestId,
        audio16k: copy,
        language,
      };
      this.getWhisperWorker().postMessage(req, [copy.buffer]);
    });
  }

  async checkVoices(): Promise<VoiceAvailability[]> {
    const requestId = this.nextId('vst');
    return new Promise((resolve, reject) => {
      this.ttsPending.set(requestId, {
        resolve: (res) => {
          const r = res as Extract<TtsWorkerResponse, { type: 'VOICES_STATUS' }>;
          resolve(r.voices);
        },
        reject,
      });
      const req: TtsWorkerRequest = { type: 'CHECK_VOICES', requestId };
      this.getTtsWorker().postMessage(req);
    });
  }

  async loadVoice(
    voiceId: string,
    onProgress?: PendingReq<unknown>['onProgress']
  ): Promise<{ sampleRate: number; loadTimeMs: number }> {
    const requestId = this.nextId('vld');
    return new Promise((resolve, reject) => {
      this.ttsPending.set(requestId, {
        resolve: (res) => {
          const r = res as Extract<TtsWorkerResponse, { type: 'VOICE_READY' }>;
          resolve({ sampleRate: r.sampleRate, loadTimeMs: r.loadTimeMs });
        },
        reject,
        onProgress,
      });
      const req: TtsWorkerRequest = { type: 'LOAD_VOICE', requestId, voiceId };
      this.getTtsWorker().postMessage(req);
    });
  }

  async synthesize(
    voiceId: string,
    texts: string[],
    speakingSpeed: number,
    onProgress?: PendingReq<unknown>['onProgress']
  ): Promise<{ sampleRate: number; pcmChunks: Float32Array[]; durationMs: number }> {
    const requestId = this.nextId('syn');
    return new Promise((resolve, reject) => {
      this.ttsPending.set(requestId, {
        resolve: (res) => {
          const r = res as Extract<TtsWorkerResponse, { type: 'SYNTHESIZE_RESULT' }>;
          resolve({
            sampleRate: r.sampleRate,
            pcmChunks: r.pcmChunks,
            durationMs: r.durationMs,
          });
        },
        reject,
        onProgress,
      });
      const req: TtsWorkerRequest = {
        type: 'SYNTHESIZE',
        requestId,
        voiceId,
        texts,
        speakingSpeed,
      };
      this.getTtsWorker().postMessage(req);
    });
  }

  pauseDownloads() {
    this.whisperWorker?.postMessage({ type: 'PAUSE_DOWNLOAD' } satisfies WhisperWorkerRequest);
    this.ttsWorker?.postMessage({ type: 'PAUSE_DOWNLOAD' } satisfies TtsWorkerRequest);
  }

  dispose() {
    this.whisperWorker?.terminate();
    this.ttsWorker?.terminate();
    this.whisperWorker = null;
    this.ttsWorker = null;
    this.whisperPending.clear();
    this.ttsPending.clear();
  }
}
