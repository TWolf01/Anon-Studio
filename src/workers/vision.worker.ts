import * as ort from 'onnxruntime-web';
import { publicAssetUrl } from '../core/assetUrl';
import { YUNET_INPUT_SIZE, YUNET_MODEL_URL, type FaceDetection } from '../core/image/types';
import {
  decodeYuNetOutputs,
  rgbaToYuNetInput,
  type YuNetLetterbox,
  type YuNetOutputBuffers,
} from '../core/image/yunetPostprocess';

export type VisionWorkerRequest =
  | {
      type: 'DETECT_FACES';
      requestId: string;
      rgbaBuffer: ArrayBuffer;
      origWidth: number;
      origHeight: number;
      letterbox: YuNetLetterbox;
      scoreThreshold?: number;
    }
  | {
      type: 'WARMUP_FACE_MODEL';
      requestId: string;
    };

export type VisionWorkerResponse =
  | {
      type: 'FACE_MODEL_READY';
      requestId: string;
      loadTimeMs: number;
    }
  | {
      type: 'FACES_RESULT';
      requestId: string;
      faces: FaceDetection[];
      durationMs: number;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
    };

let faceSession: ort.InferenceSession | null = null;
let faceSessionPromise: Promise<ort.InferenceSession> | null = null;

function configureOrtEnv() {
  ort.env.wasm.wasmPaths = publicAssetUrl('ort/');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
}

async function ensureFaceSession(): Promise<ort.InferenceSession> {
  if (faceSession) return faceSession;
  if (faceSessionPromise) return faceSessionPromise;

  configureOrtEnv();
  faceSessionPromise = (async () => {
    const resp = await fetch(YUNET_MODEL_URL);
    if (!resp.ok) {
      throw new Error(
        `Local YuNet face model not found at ${YUNET_MODEL_URL} (HTTP ${resp.status}).`
      );
    }
    const modelBytes = await resp.arrayBuffer();
    const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
      executionProviders: ['wasm'],
    });
    faceSession = session;
    return session;
  })();

  try {
    return await faceSessionPromise;
  } catch (err) {
    faceSessionPromise = null;
    throw err;
  }
}

function post(msg: VisionWorkerResponse) {
  self.postMessage(msg);
}

self.addEventListener('message', async (event: MessageEvent<VisionWorkerRequest>) => {
  const req = event.data;

  if (req.type === 'WARMUP_FACE_MODEL') {
    const t0 = performance.now();
    try {
      await ensureFaceSession();
      post({
        type: 'FACE_MODEL_READY',
        requestId: req.requestId,
        loadTimeMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Failed to load face detection model.',
      });
    }
    return;
  }

  if (req.type === 'DETECT_FACES') {
    const t0 = performance.now();
    try {
      const session = await ensureFaceSession();
      const targetSize = req.letterbox.targetSize || YUNET_INPUT_SIZE;
      const rgba = new Uint8ClampedArray(req.rgbaBuffer);
      const inputData = rgbaToYuNetInput(rgba, targetSize);
      const tensor = new ort.Tensor('float32', inputData, [1, 3, targetSize, targetSize]);

      const rawOut = await session.run({ input: tensor });
      const buffers: YuNetOutputBuffers = {
        cls_8: rawOut.cls_8.data as Float32Array,
        cls_16: rawOut.cls_16.data as Float32Array,
        cls_32: rawOut.cls_32.data as Float32Array,
        obj_8: rawOut.obj_8.data as Float32Array,
        obj_16: rawOut.obj_16.data as Float32Array,
        obj_32: rawOut.obj_32.data as Float32Array,
        bbox_8: rawOut.bbox_8.data as Float32Array,
        bbox_16: rawOut.bbox_16.data as Float32Array,
        bbox_32: rawOut.bbox_32.data as Float32Array,
      };

      const faces = decodeYuNetOutputs(
        buffers,
        req.origWidth,
        req.origHeight,
        req.letterbox,
        {
          scoreThreshold: req.scoreThreshold ?? 0.58,
          nmsThreshold: 0.3,
          padRatio: 0.14,
        }
      );

      post({
        type: 'FACES_RESULT',
        requestId: req.requestId,
        faces,
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      post({
        type: 'ERROR',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : 'Face detection failed.',
      });
    }
  }
});
