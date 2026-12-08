import type {
  ImageFinding,
  ImageMimeType,
  ImageRect,
  ImageRedactionConfig,
  ImageRedactionStyle,
} from './types';

function clampRect(rect: ImageRect, width: number, height: number): ImageRect | null {
  const x1 = Math.max(0, Math.floor(rect.x));
  const y1 = Math.max(0, Math.floor(rect.y));
  const x2 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y2 = Math.min(height, Math.ceil(rect.y + rect.height));
  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0 || h <= 0) return null;
  return { x: x1, y: y1, width: w, height: h };
}

/**
 * Compute pixelation block size scaled to both user strength (1..100) and the
 * box's smaller dimension so small OCR text AND large faces are both unreadable.
 */
export function computePixelBlockSize(rect: ImageRect, strength: number): number {
  const clampedStrength = Math.min(100, Math.max(1, strength));
  const minDim = Math.min(rect.width, rect.height);
  const ratio = 0.12 + (clampedStrength / 100) * 0.24; // 12%..36% of min dim
  return Math.max(6, Math.min(48, Math.round(minDim * ratio)));
}

/**
 * Compute Gaussian blur radius (px) scaled to user strength (1..100) and box size.
 */
export function computeBlurRadius(rect: ImageRect, strength: number): number {
  const clampedStrength = Math.min(100, Math.max(1, strength));
  const minDim = Math.min(rect.width, rect.height);
  const ratio = 0.09 + (clampedStrength / 100) * 0.2;
  return Math.max(6, Math.min(42, Math.round(minDim * ratio)));
}

function applyPixelateRegion(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  rect: ImageRect,
  strength: number
) {
  const blockSize = computePixelBlockSize(rect, strength);
  const sampleW = Math.max(1, Math.round(rect.width / blockSize));
  const sampleH = Math.max(1, Math.round(rect.height / blockSize));

  const tiny = document.createElement('canvas');
  tiny.width = sampleW;
  tiny.height = sampleH;
  const tinyCtx = tiny.getContext('2d');
  if (!tinyCtx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    return;
  }

  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.drawImage(
    source,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    sampleW,
    sampleH
  );

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    tiny,
    0,
    0,
    sampleW,
    sampleH,
    rect.x,
    rect.y,
    rect.width,
    rect.height
  );
  ctx.restore();
}

function applyBlurRegion(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  imageWidth: number,
  imageHeight: number,
  rect: ImageRect,
  strength: number
) {
  const radius = computeBlurRadius(rect, strength);
  // Pad source crop so blur kernels at box edges don't bleed dark transparency in
  const pad = Math.min(radius * 2, 48);
  const sx = Math.max(0, rect.x - pad);
  const sy = Math.max(0, rect.y - pad);
  const sx2 = Math.min(imageWidth, rect.x + rect.width + pad);
  const sy2 = Math.min(imageHeight, rect.y + rect.height + pad);
  const sw = sx2 - sx;
  const sh = sy2 - sy;

  // Step 1: Slightly downscale + smooth to guarantee strong irreversibility even on text
  const downFactor = Math.max(2, Math.min(6, Math.round(radius / 4)));
  const smallW = Math.max(2, Math.round(sw / downFactor));
  const smallH = Math.max(2, Math.round(sh / downFactor));

  const tempSmall = document.createElement('canvas');
  tempSmall.width = smallW;
  tempSmall.height = smallH;
  const smallCtx = tempSmall.getContext('2d');

  const tempBlur = document.createElement('canvas');
  tempBlur.width = sw;
  tempBlur.height = sh;
  const blurCtx = tempBlur.getContext('2d');

  if (!smallCtx || !blurCtx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    return;
  }

  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(source, sx, sy, sw, sh, 0, 0, smallW, smallH);

  blurCtx.imageSmoothingEnabled = true;
  blurCtx.imageSmoothingQuality = 'high';
  if ('filter' in blurCtx) {
    blurCtx.filter = `blur(${Math.max(4, Math.round(radius * 0.85))}px)`;
  }
  blurCtx.drawImage(tempSmall, 0, 0, smallW, smallH, 0, 0, sw, sh);

  // Copy ONLY the exact target rect back to the main canvas
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.drawImage(
    tempBlur,
    rect.x - sx,
    rect.y - sy,
    rect.width,
    rect.height,
    rect.x,
    rect.y,
    rect.width,
    rect.height
  );
  ctx.restore();
}

/**
 * Deterministic rendering order: faces first, then OCR text, then manual boxes.
 * Shared by BOTH live preview and final export so output matches preview pixel-for-pixel.
 */
export function renderRedactedImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  findings: ImageFinding[],
  config: ImageRedactionConfig
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  const kindRank: Record<ImageFinding['kind'], number> = {
    face: 0,
    'ocr-pii': 1,
    'ocr-text': 2,
    manual: 3,
  };

  const activeFindings = findings
    .filter((f) => f.status === 'active')
    .sort((a, b) => kindRank[a.kind] - kindRank[b.kind]);

  for (const finding of activeFindings) {
    const rect = clampRect(finding.rect, width, height);
    if (!rect) continue;

    const style: ImageRedactionStyle = finding.styleOverride ?? config.globalStyle;

    if (style === 'black') {
      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.restore();
    } else if (style === 'pixel') {
      applyPixelateRegion(ctx, source, rect, config.strength);
    } else {
      applyBlurRegion(ctx, source, width, height, rect, config.strength);
    }
  }
}

export function extensionForImageMime(mimeType: ImageMimeType): string {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

export function normalizeImageMimeType(rawType: string, filename: string): ImageMimeType {
  const lower = rawType.toLowerCase();
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'image/webp') return 'image/webp';
  if (lower === 'image/png') return 'image/png';

  const ext = filename.split('.').pop()?.toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return 'image/png';
}

/**
 * Re-encode the redacted image onto a fresh detached canvas so ALL EXIF, GPS,
 * XMP, IPTC, comments, and embedded thumbnails are stripped automatically.
 */
export async function exportSanitizedImageBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  findings: ImageFinding[],
  config: ImageRedactionConfig,
  mimeType: ImageMimeType
): Promise<{ blob: Blob; filename: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for export.');
  }

  renderRedactedImage(ctx, source, width, height, findings, config);

  const quality = mimeType === 'image/png' ? undefined : 0.92;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error(`Failed to encode sanitized ${mimeType} image.`));
      },
      mimeType,
      quality
    );
  });

  const ext = extensionForImageMime(mimeType);
  return {
    blob,
    filename: `anonymized-image.${ext}`,
  };
}
