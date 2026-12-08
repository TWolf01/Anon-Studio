import { createWorker, OEM, type Worker as TesseractWorker } from 'tesseract.js';
import type {
  VisionWorkerRequest,
  VisionWorkerResponse,
} from '../../workers/vision.worker';
import {
  TESSERACT_CONFIG,
  YUNET_INPUT_SIZE,
  type FaceDetection,
  type OcrWord,
} from './types';
import { computeYuNetLetterbox } from './yunetPostprocess';

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

export interface FaceDetectionResult {
  faces: FaceDetection[];
  durationMs: number;
}

export interface OcrExtractionResult {
  words: OcrWord[];
  durationMs: number;
}

export class VisionWorkerClient {
  private faceWorker: Worker | null = null;
  private facePending = new Map<string, PendingCall>();
  private reqCounter = 0;

  private ocrWorker: TesseractWorker | null = null;
  private ocrWorkerPromise: Promise<TesseractWorker> | null = null;
  private activeOcrProgressCb: ((progress: number, status: string) => void) | null = null;

  private ensureFaceWorker(): Worker {
    if (!this.faceWorker) {
      this.faceWorker = new Worker(
        new URL('../../workers/vision.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.faceWorker.addEventListener(
        'message',
        (event: MessageEvent<VisionWorkerResponse>) => {
          const msg = event.data;
          const call = this.facePending.get(msg.requestId);
          if (!call) return;
          this.facePending.delete(msg.requestId);

          if (msg.type === 'ERROR') {
            call.reject(new Error(msg.message));
            return;
          }
          if (msg.type === 'FACES_RESULT') {
            call.resolve({
              faces: msg.faces,
              durationMs: msg.durationMs,
            } satisfies FaceDetectionResult);
            return;
          }
          if (msg.type === 'FACE_MODEL_READY') {
            call.resolve(msg.loadTimeMs);
          }
        }
      );
      this.faceWorker.addEventListener('error', (err) => {
        const message = err.message || 'Vision Web Worker encountered an unexpected error.';
        for (const [, call] of this.facePending) {
          call.reject(new Error(message));
        }
        this.facePending.clear();
        this.faceWorker?.terminate();
        this.faceWorker = null;
      });
    }
    return this.faceWorker;
  }

  private nextId(): string {
    return `vis_${++this.reqCounter}`;
  }

  async detectFaces(
    source: CanvasImageSource,
    origWidth: number,
    origHeight: number,
    scoreThreshold = 0.68
  ): Promise<FaceDetectionResult> {
    const letterbox = computeYuNetLetterbox(origWidth, origHeight, YUNET_INPUT_SIZE);
    const canvas = document.createElement('canvas');
    canvas.width = letterbox.targetSize;
    canvas.height = letterbox.targetSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas for face detection.');
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, letterbox.targetSize, letterbox.targetSize);
    ctx.drawImage(
      source,
      0,
      0,
      origWidth,
      origHeight,
      0,
      0,
      letterbox.scaledWidth,
      letterbox.scaledHeight
    );
    const imageData = ctx.getImageData(0, 0, letterbox.targetSize, letterbox.targetSize);
    const rgbaBuffer = imageData.data.buffer;

    const worker = this.ensureFaceWorker();
    const requestId = this.nextId();

    return new Promise<FaceDetectionResult>((resolve, reject) => {
      this.facePending.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      const req: VisionWorkerRequest = {
        type: 'DETECT_FACES',
        requestId,
        rgbaBuffer,
        origWidth,
        origHeight,
        letterbox,
        scoreThreshold,
      };
      worker.postMessage(req, [rgbaBuffer]);
    });
  }

  private async ensureOcrWorker(): Promise<TesseractWorker> {
    if (this.ocrWorker) return this.ocrWorker;
    if (this.ocrWorkerPromise) return this.ocrWorkerPromise;

    this.ocrWorkerPromise = (async () => {
      const worker = await createWorker(TESSERACT_CONFIG.langs, OEM.LSTM_ONLY, {
        workerPath: TESSERACT_CONFIG.workerPath,
        corePath: TESSERACT_CONFIG.corePath,
        langPath: TESSERACT_CONFIG.langPath,
        workerBlobURL: false,
        gzip: true,
        logger: (msg) => {
          if (this.activeOcrProgressCb) {
            this.activeOcrProgressCb(
              typeof msg.progress === 'number' ? msg.progress : 0,
              msg.status || 'Running local OCR…'
            );
          }
        },
      });
      this.ocrWorker = worker;
      return worker;
    })();

    try {
      return await this.ocrWorkerPromise;
    } catch (err) {
      this.ocrWorkerPromise = null;
      throw err;
    }
  }

  async runOcr(
    source: CanvasImageSource,
    width: number,
    height: number,
    onProgress?: (progress: number, status: string) => void
  ): Promise<OcrExtractionResult> {
    const t0 = performance.now();
    this.activeOcrProgressCb = onProgress ?? null;

    try {
      const worker = await this.ensureOcrWorker();

      // Render orientation-baked source onto a canvas for consistent pixel coords.
      // Use crisp integer 2x upscaling for standard/720p frames (<= 1400px) so thin
      // fonts, lower-third IDs, and muted dark-mode text don't smear.
      const scale = Math.max(width, height) <= 1400 ? 2 : 1;
      const ocrCanvas = document.createElement('canvas');
      ocrCanvas.width = Math.round(width * scale);
      ocrCanvas.height = Math.round(height * scale);
      const ctx = ocrCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Could not initialize 2D canvas for OCR.');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, ocrCanvas.width, ocrCanvas.height);

      // Detect predominantly dark-mode images (e.g. dark news cards, dark chat apps)
      // vs mixed dark scenes containing bright white cards/lower-thirds (e.g. dark video
      // backdrops with a white caption card or white paper on a dark desk).
      const imgData = ctx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);
      const pixels = imgData.data;
      let lumaSum = 0;
      let brightCount = 0;
      let sampleCount = 0;
      const stride = Math.max(4, Math.floor(pixels.length / 4 / 8000) * 4);
      for (let i = 0; i < pixels.length; i += stride) {
        const luma = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        lumaSum += luma;
        if (luma >= 215) brightCount += 1;
        sampleCount += 1;
      }
      const avgLuma = sampleCount > 0 ? lumaSum / sampleCount : 255;
      const brightRatio = sampleCount > 0 ? brightCount / sampleCount : 0;

      const extractWordsFromCanvas = async (targetCanvas: HTMLCanvasElement): Promise<OcrWord[]> => {
        const result = await worker.recognize(targetCanvas, {}, { blocks: true, text: true });
        const extracted: OcrWord[] = [];
        let lineCounter = 0;
        for (const block of result.data.blocks ?? []) {
          for (const para of block.paragraphs ?? []) {
            for (const line of para.lines ?? []) {
              lineCounter += 1;
              for (const word of line.words ?? []) {
                const text = (word.text ?? '').trim();
                if (!text) continue;
                if (word.confidence < 30 && text.length <= 2) continue;

                const x = word.bbox.x0 / scale;
                const y = word.bbox.y0 / scale;
                const w = (word.bbox.x1 - word.bbox.x0) / scale;
                const h = (word.bbox.y1 - word.bbox.y0) / scale;
                if (w < 2 || h < 4) continue;

                extracted.push({
                  text,
                  bbox: { x, y, width: w, height: h },
                  confidence: word.confidence,
                  lineIndex: lineCounter,
                });
              }
            }
          }
        }
        return extracted;
      };

      const makeInvertedCanvas = (): HTMLCanvasElement => {
        const invCanvas = document.createElement('canvas');
        invCanvas.width = ocrCanvas.width;
        invCanvas.height = ocrCanvas.height;
        const invCtx = invCanvas.getContext('2d', { willReadFrequently: true });
        if (!invCtx) return ocrCanvas;
        const copy = new ImageData(new Uint8ClampedArray(pixels), ocrCanvas.width, ocrCanvas.height);
        const d = copy.data;
        for (let i = 0; i < d.length; i += 4) {
          const luma = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const norm = Math.max(0, Math.min(1, (luma - 22) / 185));
          const inv = Math.round(Math.pow(1 - norm, 1.6) * 255);
          d[i] = inv;
          d[i + 1] = inv;
          d[i + 2] = inv;
          d[i + 3] = 255;
        }
        invCtx.putImageData(copy, 0, 0);
        return invCanvas;
      };

      let words: OcrWord[];
      if (avgLuma < 110 && brightRatio < 0.04) {
        // Pure dark-mode UI: gamma-stretched inversion makes both bright & muted gray text crisp
        words = await extractWordsFromCanvas(makeInvertedCanvas());
      } else if (avgLuma < 110 && brightRatio >= 0.04) {
        // Mixed dark backdrop + bright white cards/overlays (e.g. video lower-thirds):
        // run normal pass for dark-on-white cards AND inverted pass for light-on-dark captions
        const normalWords = await extractWordsFromCanvas(ocrCanvas);
        const invWords = await extractWordsFromCanvas(makeInvertedCanvas());
        const merged = [...normalWords];
        let maxLine = merged.reduce((m, w) => Math.max(m, w.lineIndex), 0);
        for (const iw of invWords) {
          if (iw.confidence < 55) continue;
          const overlaps = merged.some((nw) => {
            const ix1 = Math.max(nw.bbox.x, iw.bbox.x);
            const iy1 = Math.max(nw.bbox.y, iw.bbox.y);
            const ix2 = Math.min(nw.bbox.x + nw.bbox.width, iw.bbox.x + iw.bbox.width);
            const iy2 = Math.min(nw.bbox.y + nw.bbox.height, iw.bbox.y + iw.bbox.height);
            if (ix2 <= ix1 || iy2 <= iy1) return false;
            const inter = (ix2 - ix1) * (iy2 - iy1);
            const minArea = Math.min(
              nw.bbox.width * nw.bbox.height,
              iw.bbox.width * iw.bbox.height
            );
            return minArea > 0 && inter / minArea > 0.35;
          });
          if (!overlaps) {
            merged.push({ ...iw, lineIndex: iw.lineIndex + maxLine });
          }
        }
        words = merged;
      } else {
        words = await extractWordsFromCanvas(ocrCanvas);
      }

      return {
        words,
        durationMs: Math.round(performance.now() - t0),
      };
    } finally {
      this.activeOcrProgressCb = null;
    }
  }

  async dispose() {
    this.faceWorker?.terminate();
    this.faceWorker = null;
    this.facePending.clear();
    if (this.ocrWorker) {
      try {
        await this.ocrWorker.terminate();
      } catch {
        // Ignore teardown errors
      }
      this.ocrWorker = null;
      this.ocrWorkerPromise = null;
    }
  }
}
