import type { FaceDetection, ImageFinding, ImageRect } from '../image/types';
import { computeRectIoU, expandRectClamped } from '../image/yunetPostprocess';
import type { VideoConfig, VideoFaceTrack, VideoVisualFinding } from './types';

export interface SampledFacesFrame {
  timeSec: number;
  faces: FaceDetection[];
}

export interface FrameLumaThumb {
  timeSec: number;
  width: number;
  height: number;
  luma: Uint8Array;
}

/**
 * Compute change score (0..1) between two small luminance thumbnails using BOTH
 * whole-frame diff AND a 4x4 regional tile max-diff so localized overlays
 * (like a lower-third name bar, caption, or popup covering ~10% of the frame)
 * immediately trigger OCR without waiting for the periodic fallback.
 */
export function computeThumbDiff(
  a: Uint8Array,
  b: Uint8Array,
  width = 64,
  height = 36
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let globalSum = 0;
  for (let i = 0; i < len; i++) {
    globalSum += Math.abs(a[i] - b[i]);
  }
  const globalDiff = globalSum / (len * 255);

  if (len < width * height) {
    return globalDiff;
  }

  // 4x4 grid tile max diff
  const cols = 4;
  const rows = 4;
  const tileW = Math.max(1, Math.floor(width / cols));
  const tileH = Math.max(1, Math.floor(height / rows));
  let maxTileDiff = 0;

  for (let ty = 0; ty < rows; ty++) {
    const y0 = ty * tileH;
    const y1 = ty === rows - 1 ? height : (ty + 1) * tileH;
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * tileW;
      const x1 = tx === cols - 1 ? width : (tx + 1) * tileW;
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x++) {
          sum += Math.abs(a[rowOff + x] - b[rowOff + x]);
          count++;
        }
      }
      if (count > 0) {
        const td = sum / (count * 255);
        if (td > maxTileDiff) maxTileDiff = td;
      }
    }
  }

  return Math.max(globalDiff, maxTileDiff * 0.7);
}

/**
 * Select smart scene-adaptive + periodic timestamps for OCR so static banners/slides
 * don't waste CPU while scene cuts and newly appearing lower-thirds are caught quickly.
 */
export function selectOcrSampleTimes(
  thumbs: FrameLumaThumb[],
  durationSec: number,
  opts?: {
    minIntervalSec?: number;
    maxIntervalSec?: number;
    sceneDiffThreshold?: number;
    maxFrames?: number;
  }
): number[] {
  if (thumbs.length === 0) return durationSec > 0 ? [Math.min(0.3, durationSec * 0.1)] : [];

  const minInterval = opts?.minIntervalSec ?? 0.45;
  const maxInterval = opts?.maxIntervalSec ?? 1.5;
  const diffThreshold = opts?.sceneDiffThreshold ?? 0.05;
  const maxFrames = opts?.maxFrames ?? 28;

  const picked: number[] = [];
  let lastThumb: FrameLumaThumb | null = null;

  for (let i = 0; i < thumbs.length; i++) {
    const cur = thumbs[i];
    if (!lastThumb) {
      picked.push(cur.timeSec);
      lastThumb = cur;
      continue;
    }

    const dt = cur.timeSec - lastThumb.timeSec;
    if (dt < minInterval) continue;

    const diff = computeThumbDiff(lastThumb.luma, cur.luma, cur.width, cur.height);
    if (diff >= diffThreshold || dt >= maxInterval) {
      picked.push(cur.timeSec);
      lastThumb = cur;
      if (picked.length >= maxFrames) break;
    }
  }

  return picked;
}

/**
 * Compute mean absolute luminance difference strictly inside a normalized rect region
 * between two 64x36 thumbnails. Used to pinpoint the exact 0.2s frame when an OCR text
 * overlay first appeared on screen (zero extra OCR passes!).
 */
function computeRegionThumbDiff(
  a: FrameLumaThumb,
  b: FrameLumaThumb,
  rect: ImageRect,
  frameWidth: number,
  frameHeight: number
): number {
  const tw = a.width;
  const th = a.height;
  if (tw <= 0 || th <= 0 || a.luma.length < tw * th || b.luma.length < tw * th) return 1;

  const x0 = Math.max(0, Math.floor((rect.x / Math.max(1, frameWidth)) * tw));
  const y0 = Math.max(0, Math.floor((rect.y / Math.max(1, frameHeight)) * th));
  const x1 = Math.min(tw, Math.max(x0 + 1, Math.ceil(((rect.x + rect.width) / Math.max(1, frameWidth)) * tw)));
  const y1 = Math.min(th, Math.max(y0 + 1, Math.ceil(((rect.y + rect.height) / Math.max(1, frameHeight)) * th)));

  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    const off = y * tw;
    for (let x = x0; x < x1; x++) {
      sum += Math.abs(a.luma[off + x] - b.luma[off + x]);
      count++;
    }
  }
  return count > 0 ? sum / (count * 255) : 1;
}

/**
 * Detect hard scene cuts where the entire frame transitions between consecutive thumbnails.
 */
export function detectHardSceneCuts(
  thumbs: FrameLumaThumb[],
  cutThreshold = 0.14
): number[] {
  const cuts: number[] = [];
  for (let i = 1; i < thumbs.length; i++) {
    const a = thumbs[i - 1].luma;
    const b = thumbs[i].luma;
    const len = Math.min(a.length, b.length);
    if (len === 0) continue;
    let sum = 0;
    for (let p = 0; p < len; p++) {
      sum += Math.abs(a[p] - b[p]);
    }
    const globalDiff = sum / (len * 255);
    if (globalDiff >= cutThreshold) {
      // Midpoint between the last frame of Shot A and the first frame of Shot B
      cuts.push((thumbs[i - 1].timeSec + thumbs[i].timeSec) / 2);
    }
  }
  return cuts;
}

function getShotBoundsForTime(
  timeSec: number,
  sceneCuts: number[],
  durationSec: number
): { shotStart: number; shotEnd: number } {
  let shotStart = 0;
  let shotEnd = durationSec;
  for (const cut of sceneCuts) {
    if (cut <= timeSec) {
      shotStart = cut;
    } else {
      shotEnd = cut;
      break;
    }
  }
  return { shotStart, shotEnd };
}

/**
 * Bidirectional shot-bounded OCR time-range refinement:
 * - Detects hard scene cuts so boxes from Scene A never linger into Scene B.
 * - Walks BACKWARD from `startSec` (clamped at shot start) while the box region matches
 *   the detected frame, covering text visible earlier in the shot / during fade-ins.
 * - Walks FORWARD from `endSec` (clamped at shot end) while the box region stays visually
 *   consistent, preventing OCR boxes from blinking off during temporary focus/motion flickers.
 */
export function refineOcrFindingOnsets(
  findings: VideoVisualFinding[],
  thumbs: FrameLumaThumb[],
  frameWidth: number,
  frameHeight: number,
  sampleIntervalSec: number,
  durationSec?: number
): VideoVisualFinding[] {
  if (findings.length === 0 || thumbs.length < 2) return findings;
  const totalDur = durationSec ?? thumbs[thumbs.length - 1].timeSec;
  const sceneCuts = detectHardSceneCuts(thumbs);
  const safetyPadSec = Math.max(0.22, sampleIntervalSec * 1.1);

  const findNearestThumbIdx = (t: number) => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < thumbs.length; i++) {
      const d = Math.abs(thumbs[i].timeSec - t);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  return findings.map((f) => {
    const anchorTime = f.startSec + Math.min(0.4, Math.max(0, (f.endSec - f.startSec) * 0.25));
    const { shotStart, shotEnd } = getShotBoundsForTime(anchorTime, sceneCuts, totalDur);

    const startRefIdx = findNearestThumbIdx(Math.max(shotStart, f.startSec));
    const endRefIdx = findNearestThumbIdx(Math.min(shotEnd, f.endSec));

    // 1. Walk backward within the same shot
    const startRefThumb = thumbs[startRefIdx];
    let earliestSec = Math.max(shotStart, f.startSec);
    for (let i = startRefIdx - 1; i >= 0; i--) {
      if (thumbs[i].timeSec < shotStart) break;
      const regionDiff = computeRegionThumbDiff(
        startRefThumb,
        thumbs[i],
        f.rect,
        frameWidth,
        frameHeight
      );
      if (regionDiff <= 0.1) {
        earliestSec = thumbs[i].timeSec;
      } else {
        break;
      }
    }

    // 2. Walk forward within the same shot
    const endRefThumb = thumbs[endRefIdx];
    let latestSec = Math.min(shotEnd, f.endSec);
    for (let i = endRefIdx + 1; i < thumbs.length; i++) {
      if (thumbs[i].timeSec > shotEnd) break;
      const regionDiff = computeRegionThumbDiff(
        endRefThumb,
        thumbs[i],
        f.rect,
        frameWidth,
        frameHeight
      );
      if (regionDiff <= 0.1) {
        latestSec = thumbs[i].timeSec;
      } else {
        break;
      }
    }

    const rawStart = Math.max(shotStart, earliestSec - safetyPadSec);
    const refinedStart = rawStart - shotStart <= 0.3 ? shotStart : rawStart;
    const rawEnd = Math.min(shotEnd, latestSec + safetyPadSec);
    const refinedEnd = shotEnd - rawEnd <= 0.3 ? shotEnd : rawEnd;

    return {
      ...f,
      startSec: Math.min(refinedStart, refinedEnd),
      endSec: Math.max(refinedStart + 0.1, refinedEnd),
    };
  });
}

function rectCenterDistNorm(a: ImageRect, b: ImageRect): number {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const diag = Math.max(24, Math.hypot(a.width, a.height));
  return Math.hypot(ax - bx, ay - by) / diag;
}

/**
 * Link sampled face detections across frames into smooth interpolated face tracks.
 * Handles moving heads and bridges brief 1–2 frame misses without flicker.
 */
export function buildFaceTracks(
  samples: SampledFacesFrame[],
  frameWidth: number,
  frameHeight: number,
  durationSec: number,
  sampleIntervalSec: number
): VideoFaceTrack[] {
  const sorted = [...samples].sort((a, b) => a.timeSec - b.timeSec);
  const maxBridgeGapSec = Math.max(0.65, sampleIntervalSec * 3.1);
  const padMarginSec = Math.max(0.18, sampleIntervalSec * 0.75);

  interface MutableTrack {
    keyframes: Array<{ timeSec: number; rect: ImageRect; confidence: number }>;
    lastTime: number;
  }

  const tracks: MutableTrack[] = [];

  for (const frame of sorted) {
    const usedTrackIndices = new Set<number>();

    for (const det of frame.faces) {
      const paddedRect = expandRectClamped(det.bbox, 0.08, 0.08, frameWidth, frameHeight);
      let bestTrackIdx = -1;
      let bestScore = -1;

      for (let t = 0; t < tracks.length; t++) {
        if (usedTrackIndices.has(t)) continue;
        const tr = tracks[t];
        const gap = frame.timeSec - tr.lastTime;
        if (gap < 0 || gap > maxBridgeGapSec) continue;

        const prevRect = tr.keyframes[tr.keyframes.length - 1].rect;
        const iou = computeRectIoU(prevRect, paddedRect);
        const distNorm = rectCenterDistNorm(prevRect, paddedRect);

        // Allow linking if overlapping OR center moved < 1.35 box diagonals across gap
        if (iou > 0.12 || distNorm < 1.35) {
          const score = iou * 2 + Math.max(0, 1.4 - distNorm);
          if (score > bestScore) {
            bestScore = score;
            bestTrackIdx = t;
          }
        }
      }

      if (bestTrackIdx >= 0) {
        tracks[bestTrackIdx].keyframes.push({
          timeSec: frame.timeSec,
          rect: paddedRect,
          confidence: det.confidence,
        });
        tracks[bestTrackIdx].lastTime = frame.timeSec;
        usedTrackIndices.add(bestTrackIdx);
      } else {
        tracks.push({
          keyframes: [
            {
              timeSec: frame.timeSec,
              rect: paddedRect,
              confidence: det.confidence,
            },
          ],
          lastTime: frame.timeSec,
        });
        usedTrackIndices.add(tracks.length - 1);
      }
    }
  }

  return tracks.map((tr, idx) => {
    const firstT = tr.keyframes[0].timeSec;
    const lastT = tr.keyframes[tr.keyframes.length - 1].timeSec;
    const avgConfidence =
      tr.keyframes.reduce((s, k) => s + k.confidence, 0) / Math.max(1, tr.keyframes.length);
    return {
      id: `vface_${idx + 1}`,
      label: `Face #${idx + 1}`,
      keyframes: tr.keyframes,
      startSec: Math.max(0, firstT - padMarginSec),
      endSec: Math.min(durationSec, lastT + padMarginSec),
      avgConfidence,
      status: 'active',
    };
  });
}

/**
 * Smoothly interpolate a face track's bounding box at any timestamp `timeSec`.
 */
export function interpolateFaceTrackAtTime(
  track: VideoFaceTrack,
  timeSec: number
): ImageRect | null {
  if (track.status !== 'active' || track.keyframes.length === 0) return null;
  if (timeSec < track.startSec || timeSec > track.endSec) return null;

  const kfs = track.keyframes;
  if (kfs.length === 1 || timeSec <= kfs[0].timeSec) {
    return kfs[0].rect;
  }
  const last = kfs[kfs.length - 1];
  if (timeSec >= last.timeSec) {
    return last.rect;
  }

  // Binary search for bracketing keyframes
  let lo = 0;
  let hi = kfs.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (kfs[mid].timeSec <= timeSec) lo = mid;
    else hi = mid;
  }

  const a = kfs[lo];
  const b = kfs[hi];
  const span = Math.max(1e-4, b.timeSec - a.timeSec);
  const t = Math.max(0, Math.min(1, (timeSec - a.timeSec) / span));

  return {
    x: a.rect.x + (b.rect.x - a.rect.x) * t,
    y: a.rect.y + (b.rect.y - a.rect.y) * t,
    width: a.rect.width + (b.rect.width - a.rect.width) * t,
    height: a.rect.height + (b.rect.height - a.rect.height) * t,
  };
}

function computeRectContainment(a: ImageRect, b: ImageRect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 ? inter / minArea : 0;
}

/**
 * Merge matching OCR findings across consecutive scene keyframes into continuous
 * time-ranged tracks so static lower-thirds/slides produce 1 clean entry instead of duplicates.
 */
export function mergeOcrKeyframeFindings(
  keyframeResults: Array<{
    timeSec: number;
    endSec: number;
    findings: ImageFinding[];
  }>,
  sceneCuts: number[] = []
): VideoVisualFinding[] {
  const merged: VideoVisualFinding[] = [];
  let counter = 0;

  const crossesSceneCut = (t1: number, t2: number) =>
    sceneCuts.some((cut) => cut > Math.min(t1, t2) && cut < Math.max(t1, t2));

  for (const kf of keyframeResults) {
    for (const f of kf.findings) {
      if (f.kind !== 'ocr-pii' && f.kind !== 'ocr-text') continue;
      const normText = (f.extractedText ?? f.label).trim().toLowerCase();

      // Try extending an existing finding overlapping spatially within the same shot
      let matched: VideoVisualFinding | null = null;
      for (const existing of merged) {
        if (existing.kind !== f.kind) continue;
        if (kf.timeSec > existing.endSec + 1.8) continue;
        if (crossesSceneCut(existing.endSec, kf.timeSec)) continue;
        const iou = computeRectIoU(existing.rect, f.rect);
        const containment = computeRectContainment(existing.rect, f.rect);
        const existingNorm = (existing.text ?? existing.label).trim().toLowerCase();
        const sameText = normText.length > 0 && normText === existingNorm;

        if (
          iou >= 0.3 ||
          containment >= 0.65 ||
          (sameText && rectCenterDistNorm(existing.rect, f.rect) < 0.7)
        ) {
          matched = existing;
          break;
        }
      }

      if (matched) {
        matched.startSec = Math.min(matched.startSec, kf.timeSec);
        matched.endSec = Math.max(matched.endSec, kf.endSec);
        // Take union bounding box so partial OCR fragments never shrink coverage
        const x1 = Math.min(matched.rect.x, f.rect.x);
        const y1 = Math.min(matched.rect.y, f.rect.y);
        const x2 = Math.max(matched.rect.x + matched.rect.width, f.rect.x + f.rect.width);
        const y2 = Math.max(matched.rect.y + matched.rect.height, f.rect.y + f.rect.height);
        matched.rect = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
        // Prefer the fuller / cleaner OCR string for display in the sidebar
        const curLen = (matched.text ?? '').length;
        const nextLen = (f.extractedText ?? '').length;
        if (nextLen > curLen && (f.confidence >= matched.confidence - 0.1 || curLen < 6)) {
          matched.text = f.extractedText;
          if (f.category) matched.category = f.category;
          matched.label = f.label;
        }
        matched.confidence = Math.max(matched.confidence, f.confidence);
      } else {
        counter += 1;
        merged.push({
          id: `vocr_${counter}_${Math.round(kf.timeSec * 10)}`,
          kind: f.kind,
          label: f.label,
          text: f.extractedText,
          category: f.category,
          confidence: f.confidence,
          rect: { ...f.rect },
          startSec: kf.timeSec,
          endSec: kf.endSec,
          status: 'active',
        });
      }
    }
  }

  return merged;
}

/**
 * Resolve all active ImageFinding boxes for a given video timestamp `timeSec`.
 * Shared identically by BOTH live 60 fps canvas preview AND offline MP4/WebM export.
 */
export function resolveActiveVideoBoxesAtTime(
  timeSec: number,
  faceTracks: VideoFaceTrack[],
  ocrFindings: VideoVisualFinding[],
  manualBoxes: VideoVisualFinding[],
  config: Pick<VideoConfig, 'detectFaces' | 'detectTextPii' | 'redactAllText'>
): ImageFinding[] {
  const out: ImageFinding[] = [];

  if (config.detectFaces) {
    for (const tr of faceTracks) {
      const rect = interpolateFaceTrackAtTime(tr, timeSec);
      if (!rect) continue;
      out.push({
        id: tr.id,
        kind: 'face',
        label: tr.label,
        confidence: tr.avgConfidence,
        rect,
        source: 'yunet',
        status: 'active',
        styleOverride: tr.styleOverride,
      });
    }
  }

  if (config.detectTextPii || config.redactAllText) {
    for (const f of ocrFindings) {
      if (f.status !== 'active') continue;
      if (timeSec < f.startSec || timeSec > f.endSec) continue;
      out.push({
        id: f.id,
        kind: f.kind,
        label: f.label,
        extractedText: f.text,
        category: f.category,
        confidence: f.confidence,
        rect: f.rect,
        source: f.kind === 'ocr-text' ? 'ocr-all' : 'ocr-rule',
        status: 'active',
        styleOverride: f.styleOverride,
      });
    }
  }

  for (const m of manualBoxes) {
    if (m.status !== 'active') continue;
    if (timeSec < m.startSec || timeSec > m.endSec) continue;
    out.push({
      id: m.id,
      kind: 'manual',
      label: m.label,
      extractedText: m.text,
      confidence: 1,
      rect: m.rect,
      source: 'manual',
      status: 'active',
      styleOverride: m.styleOverride,
    });
  }

  return out;
}
