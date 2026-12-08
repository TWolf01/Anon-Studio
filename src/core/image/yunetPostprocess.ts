import { YUNET_INPUT_SIZE, type FaceDetection, type ImageRect } from './types';

export interface YuNetLetterbox {
  targetSize: number;
  scale: number;
  scaledWidth: number;
  scaledHeight: number;
}

export function computeYuNetLetterbox(
  origWidth: number,
  origHeight: number,
  targetSize = YUNET_INPUT_SIZE
): YuNetLetterbox {
  const safeW = Math.max(1, origWidth);
  const safeH = Math.max(1, origHeight);
  const scale = Math.min(targetSize / safeW, targetSize / safeH);
  return {
    targetSize,
    scale,
    scaledWidth: Math.max(1, Math.round(safeW * scale)),
    scaledHeight: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Convert an RGBA pixel buffer (size targetSize * targetSize * 4) into a
 * BGR NCHW Float32Array [1, 3, targetSize, targetSize] in [0, 255] as expected by YuNet.
 */
export function rgbaToYuNetInput(
  rgba: Uint8ClampedArray,
  targetSize = YUNET_INPUT_SIZE
): Float32Array {
  const plane = targetSize * targetSize;
  const output = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    const offset = i * 4;
    output[i] = rgba[offset + 2]; // B
    output[plane + i] = rgba[offset + 1]; // G
    output[2 * plane + i] = rgba[offset]; // R
  }
  return output;
}

export interface YuNetOutputBuffers {
  cls_8: Float32Array;
  cls_16: Float32Array;
  cls_32: Float32Array;
  obj_8: Float32Array;
  obj_16: Float32Array;
  obj_32: Float32Array;
  bbox_8: Float32Array;
  bbox_16: Float32Array;
  bbox_32: Float32Array;
}

export function computeRectIoU(a: ImageRect, b: ImageRect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const areaA = Math.max(0, a.width) * Math.max(0, a.height);
  const areaB = Math.max(0, b.width) * Math.max(0, b.height);
  const denom = areaA + areaB - interArea;
  return denom > 0 ? interArea / denom : 0;
}

export function nonMaxSuppression(
  detections: FaceDetection[],
  iouThreshold = 0.3
): FaceDetection[] {
  const sorted = [...detections].sort((a, b) => b.confidence - a.confidence);
  const kept: FaceDetection[] = [];
  for (const det of sorted) {
    const overlaps = kept.some((k) => computeRectIoU(k.bbox, det.bbox) > iouThreshold);
    if (!overlaps) {
      kept.push(det);
    }
  }
  return kept;
}

export function expandRectClamped(
  rect: ImageRect,
  padXRatio: number,
  padYRatio: number,
  imageWidth: number,
  imageHeight: number
): ImageRect {
  const padX = rect.width * padXRatio;
  const padY = rect.height * padYRatio;
  const x1 = Math.max(0, Math.floor(rect.x - padX));
  const y1 = Math.max(0, Math.floor(rect.y - padY));
  const x2 = Math.min(imageWidth, Math.ceil(rect.x + rect.width + padX));
  const y2 = Math.min(imageHeight, Math.ceil(rect.y + rect.height + padY));
  return {
    x: x1,
    y: y1,
    width: Math.max(1, x2 - x1),
    height: Math.max(1, y2 - y1),
  };
}

/**
 * Decode YuNet 3-stride anchor-free heads into original image pixel coordinates,
 * apply NMS, and slightly expand each face box so chin/hairline/ears are covered.
 */
export function decodeYuNetOutputs(
  outputs: YuNetOutputBuffers,
  origWidth: number,
  origHeight: number,
  letterbox: YuNetLetterbox,
  options?: {
    scoreThreshold?: number;
    nmsThreshold?: number;
    padRatio?: number;
  }
): FaceDetection[] {
  const scoreThreshold = options?.scoreThreshold ?? 0.58;
  const nmsThreshold = options?.nmsThreshold ?? 0.3;
  const padRatio = options?.padRatio ?? 0.14;

  const strides = [8, 16, 32] as const;
  const candidates: FaceDetection[] = [];

  for (const stride of strides) {
    const cls = outputs[`cls_${stride}`];
    const obj = outputs[`obj_${stride}`];
    const bbox = outputs[`bbox_${stride}`];
    if (!cls || !obj || !bbox) continue;

    const cols = Math.floor(letterbox.targetSize / stride);
    const rows = Math.floor(letterbox.targetSize / stride);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const clsScore = Math.min(1, Math.max(0, cls[idx] ?? 0));
        const objScore = Math.min(1, Math.max(0, obj[idx] ?? 0));
        const score = Math.sqrt(clsScore * objScore);
        if (score < scoreThreshold) continue;

        const cx = (c + bbox[idx * 4 + 0]) * stride;
        const cy = (r + bbox[idx * 4 + 1]) * stride;
        const bw = Math.exp(bbox[idx * 4 + 2]) * stride;
        const bh = Math.exp(bbox[idx * 4 + 3]) * stride;

        // Ignore detections lying entirely inside the letterbox padding area
        if (cx - bw / 2 >= letterbox.scaledWidth || cy - bh / 2 >= letterbox.scaledHeight) {
          continue;
        }

        const rawX = (cx - bw / 2) / letterbox.scale;
        const rawY = (cy - bh / 2) / letterbox.scale;
        const rawW = bw / letterbox.scale;
        const rawH = bh / letterbox.scale;

        const x1 = Math.max(0, rawX);
        const y1 = Math.max(0, rawY);
        const x2 = Math.min(origWidth, rawX + rawW);
        const y2 = Math.min(origHeight, rawY + rawH);
        const w = x2 - x1;
        const h = y2 - y1;

        if (w < 8 || h < 8) continue;

        candidates.push({
          bbox: { x: x1, y: y1, width: w, height: h },
          confidence: Number(score.toFixed(3)),
        });
      }
    }
  }

  const kept = nonMaxSuppression(candidates, nmsThreshold);
  return kept.map((det) => ({
    confidence: det.confidence,
    bbox: expandRectClamped(det.bbox, padRatio, padRatio, origWidth, origHeight),
  }));
}
