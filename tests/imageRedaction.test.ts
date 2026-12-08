import { describe, expect, it } from 'vitest';
import {
  computeBlurRadius,
  computePixelBlockSize,
  extensionForImageMime,
  normalizeImageMimeType,
} from '../src/core/image/canvasRenderer';
import {
  buildAllOcrTextFindings,
  buildBoxesForOcrWordIndices,
  buildOcrPiiFindings,
  buildOcrTextIndex,
  findCoveringActiveFinding,
  findOcrPhraseMatches,
  normalizeOcrTermForPropagation,
} from '../src/core/image/ocrPiiAligner';
import { mapTokenPredictionsToDetections } from '../src/core/ml/labelMapper';
import type { OcrWord } from '../src/core/image/types';
import {
  computeRectIoU,
  computeYuNetLetterbox,
  decodeYuNetOutputs,
  nonMaxSuppression,
  rgbaToYuNetInput,
  type YuNetOutputBuffers,
} from '../src/core/image/yunetPostprocess';
import type { RawDetection } from '../src/core/types';

describe('YuNet face detection preprocessing & postprocessing', () => {
  it('computes aspect-ratio-preserving 640x640 letterbox dimensions', () => {
    const lb = computeYuNetLetterbox(1080, 660, 640);
    expect(lb.scaledWidth).toBe(640);
    expect(lb.scaledHeight).toBe(391);
    expect(lb.scale).toBeCloseTo(640 / 1080, 5);
  });

  it('converts RGBA pixels to BGR NCHW Float32Array in [0, 255]', () => {
    const rgba = new Uint8ClampedArray([
      10, 20, 30, 255, // pixel 0: R=10, G=20, B=30
      40, 50, 60, 255, // pixel 1: R=40, G=50, B=60
      70, 80, 90, 255, // pixel 2
      100, 110, 120, 255, // pixel 3
    ]);
    const nchw = rgbaToYuNetInput(rgba, 2);
    // B plane
    expect(Array.from(nchw.slice(0, 4))).toEqual([30, 60, 90, 120]);
    // G plane
    expect(Array.from(nchw.slice(4, 8))).toEqual([20, 50, 80, 110]);
    // R plane
    expect(Array.from(nchw.slice(8, 12))).toEqual([10, 40, 70, 100]);
  });

  it('applies NMS to collapse overlapping face detections', () => {
    const kept = nonMaxSuppression(
      [
        { bbox: { x: 100, y: 100, width: 80, height: 100 }, confidence: 0.92 },
        { bbox: { x: 105, y: 104, width: 78, height: 98 }, confidence: 0.85 },
        { bbox: { x: 400, y: 120, width: 70, height: 90 }, confidence: 0.88 },
      ],
      0.3
    );
    expect(kept).toHaveLength(2);
    expect(kept[0].confidence).toBe(0.92);
    expect(kept[1].confidence).toBe(0.88);
    expect(computeRectIoU(kept[0].bbox, kept[1].bbox)).toBe(0);
  });

  it('decodes synthetic YuNet stride-16 face output back into original pixel space', () => {
    const target = 640;
    const makeZeros = (n: number) => new Float32Array(n);
    const buffers: YuNetOutputBuffers = {
      cls_8: makeZeros(80 * 80),
      cls_16: makeZeros(40 * 40),
      cls_32: makeZeros(20 * 20),
      obj_8: makeZeros(80 * 80),
      obj_16: makeZeros(40 * 40),
      obj_32: makeZeros(20 * 20),
      bbox_8: makeZeros(80 * 80 * 4),
      bbox_16: makeZeros(40 * 40 * 4),
      bbox_32: makeZeros(20 * 20 * 4),
    };

    // Place a single strong detection at stride 16, row=10, col=10 -> cx=160, cy=160
    const idx = 10 * 40 + 10;
    buffers.cls_16[idx] = 0.9;
    buffers.obj_16[idx] = 0.9;
    buffers.bbox_16[idx * 4 + 0] = 0; // cx = 10 * 16 = 160
    buffers.bbox_16[idx * 4 + 1] = 0; // cy = 10 * 16 = 160
    buffers.bbox_16[idx * 4 + 2] = Math.log(4); // bw = 64
    buffers.bbox_16[idx * 4 + 3] = Math.log(5); // bh = 80

    const lb = computeYuNetLetterbox(1280, 720, target); // scale = 0.5
    const faces = decodeYuNetOutputs(buffers, 1280, 720, lb, { padRatio: 0 });
    expect(faces).toHaveLength(1);
    // In 1280x720 space: cx=320, cy=320, w=128, h=160 -> x=256, y=240 (Float32 ±1px)
    expect(Math.abs(faces[0].bbox.x - 256)).toBeLessThanOrEqual(1);
    expect(Math.abs(faces[0].bbox.y - 240)).toBeLessThanOrEqual(1);
    expect(Math.abs(faces[0].bbox.width - 128)).toBeLessThanOrEqual(2);
    expect(Math.abs(faces[0].bbox.height - 160)).toBeLessThanOrEqual(2);
  });
});

describe('OCR text alignment and hybrid PII box generation', () => {
  const sampleWords: OcrWord[] = [
    { text: 'Name:', bbox: { x: 100, y: 100, width: 60, height: 22 }, confidence: 95, lineIndex: 1 },
    { text: 'Mrs.', bbox: { x: 168, y: 100, width: 42, height: 22 }, confidence: 96, lineIndex: 1 },
    { text: 'Clara', bbox: { x: 218, y: 100, width: 58, height: 22 }, confidence: 97, lineIndex: 1 },
    { text: 'Lindner', bbox: { x: 284, y: 100, width: 78, height: 22 }, confidence: 97, lineIndex: 1 },

    { text: 'Email:', bbox: { x: 100, y: 140, width: 62, height: 22 }, confidence: 96, lineIndex: 2 },
    { text: 'clara@northbridge.de', bbox: { x: 170, y: 140, width: 220, height: 22 }, confidence: 94, lineIndex: 2 },

    { text: 'Birth', bbox: { x: 100, y: 180, width: 48, height: 22 }, confidence: 95, lineIndex: 3 },
    { text: 'Date:', bbox: { x: 155, y: 180, width: 52, height: 22 }, confidence: 95, lineIndex: 3 },
    { text: '14.05.1991', bbox: { x: 215, y: 180, width: 112, height: 22 }, confidence: 98, lineIndex: 3 },

    { text: 'Authorized', bbox: { x: 100, y: 240, width: 100, height: 20 }, confidence: 94, lineIndex: 4 },
    { text: 'access', bbox: { x: 208, y: 240, width: 62, height: 20 }, confidence: 94, lineIndex: 4 },
    { text: 'only.', bbox: { x: 278, y: 240, width: 48, height: 20 }, confidence: 94, lineIndex: 4 },
  ];

  it('redacts only PII words and leaves non-PII labels and headers untouched', () => {
    const index = buildOcrTextIndex(sampleWords);
    expect(index.text).toContain('Name: Mrs. Clara Lindner');

    const findings = buildOcrPiiFindings(index, [], 1000, 600);
    const texts = findings.map((f) => f.extractedText);

    expect(texts).toContain('Clara Lindner');
    expect(texts).toContain('clara@northbridge.de');
    expect(texts).toContain('14.05.1991');

    // Non-PII labels and plain notice line must NOT be redacted
    expect(texts.some((t) => t?.includes('Authorized'))).toBe(false);
    expect(texts.some((t) => t?.includes('Birth Date'))).toBe(false);

    // Email box covers the email token, not the "Email:" label to its left
    const emailBox = findings.find((f) => f.category === 'EMAIL');
    expect(emailBox).toBeDefined();
    expect(emailBox!.rect.x).toBeGreaterThanOrEqual(162);
  });

  it('merges ML NER detections with OCR word boxes', () => {
    const words: OcrWord[] = [
      { text: 'Contact', bbox: { x: 20, y: 40, width: 70, height: 20 }, confidence: 95, lineIndex: 1 },
      { text: 'Rohan', bbox: { x: 98, y: 40, width: 52, height: 20 }, confidence: 95, lineIndex: 1 },
      { text: 'Kulkarni', bbox: { x: 158, y: 40, width: 66, height: 20 }, confidence: 95, lineIndex: 1 },
    ];
    const index = buildOcrTextIndex(words);
    const start = index.text.indexOf('Rohan Kulkarni');
    const mlDet: RawDetection = {
      category: 'PERSON',
      start,
      end: start + 'Rohan Kulkarni'.length,
      text: 'Rohan Kulkarni',
      confidence: 0.96,
      source: 'ml',
      detector: 'ml:xlm-roberta',
    };

    const findings = buildOcrPiiFindings(index, [mlDet], 800, 400);
    expect(findings).toHaveLength(1);
    expect(findings[0].source).toBe('ocr-ml');
    expect(findings[0].extractedText).toBe('Rohan Kulkarni');
    // Box spans Rohan + Kulkarni (x=98..224, padded by 4px -> 94..228)
    expect(findings[0].rect.x).toBe(94);
    expect(findings[0].rect.x + findings[0].rect.width).toBe(228);
  });

  it('respects SentencePiece word boundaries so ▁s (EMAIL) never matches trailing s in Lukas', () => {
    const text = 'Hannah Vogel\nLukas Becker\nContact: s.mayer@apex.de';
    const dets = mapTokenPredictionsToDetections(
      text,
      0,
      [
        { entity: 'B-GIVENNAME', score: 0.97, index: 1, word: '▁Hannah' },
        { entity: 'B-SURNAME', score: 0.75, index: 2, word: '▁Vogel' },
        { entity: 'B-EMAIL', score: 0.99, index: 8, word: '▁s' },
        { entity: 'I-EMAIL', score: 0.98, index: 9, word: '.' },
      ],
      'ml:test'
    );
    expect(dets.some((d) => d.text.includes('Lukas'))).toBe(false);
    expect(dets.some((d) => d.category === 'EMAIL')).toBe(false);
  });

  it('does not bleed German PLZ+City across newlines into Bestätigung', () => {
    const words: OcrWord[] = [
      { text: '80336', bbox: { x: 72, y: 140, width: 58, height: 20 }, confidence: 96, lineIndex: 1 },
      { text: 'München', bbox: { x: 136, y: 140, width: 88, height: 20 }, confidence: 96, lineIndex: 1 },
      { text: 'Bestätigung', bbox: { x: 72, y: 215, width: 120, height: 22 }, confidence: 97, lineIndex: 2 },
      { text: 'Ihrer', bbox: { x: 200, y: 215, width: 50, height: 22 }, confidence: 97, lineIndex: 2 },
    ];
    const index = buildOcrTextIndex(words);
    const findings = buildOcrPiiFindings(index, [], 900, 740);
    expect(findings.map((f) => f.extractedText)).toEqual(['80336 München']);
  });

  it('builds one tight box per OCR line and splits across wide horizontal column gaps', () => {
    const index = buildOcrTextIndex(sampleWords);
    const allLines = buildAllOcrTextFindings(index, 1000, 600);
    expect(allLines).toHaveLength(4);
    expect(allLines[3].extractedText).toBe('Authorized access only.');

    // Two text columns on the same line with a wide 300px gap should split cleanly
    const twoColWords: OcrWord[] = [
      { text: 'NORTHBRIDGE', bbox: { x: 70, y: 70, width: 180, height: 24 }, confidence: 95, lineIndex: 1 },
      { text: 'SYSTEMS', bbox: { x: 260, y: 70, width: 120, height: 24 }, confidence: 95, lineIndex: 1 },
      { text: 'GMBH', bbox: { x: 390, y: 70, width: 80, height: 24 }, confidence: 95, lineIndex: 1 },
      { text: 'STAFF', bbox: { x: 760, y: 70, width: 70, height: 24 }, confidence: 95, lineIndex: 1 },
      { text: 'CREDENTIAL', bbox: { x: 840, y: 70, width: 130, height: 24 }, confidence: 95, lineIndex: 1 },
    ];
    const colIndex = buildOcrTextIndex(twoColWords);
    const colAll = buildAllOcrTextFindings(colIndex, 1080, 660);
    expect(colAll).toHaveLength(2);
    expect(colAll[0].extractedText).toBe('NORTHBRIDGE SYSTEMS GMBH');
    expect(colAll[1].extractedText).toBe('STAFF CREDENTIAL');

    // ALL-CAPS company name is also detected as ORGANIZATION in PII mode
    const colPii = buildOcrPiiFindings(colIndex, [], 1080, 660);
    expect(colPii.some((f) => f.category === 'ORGANIZATION' && f.extractedText === 'NORTHBRIDGE SYSTEMS GMBH')).toBe(true);
  });

  it('does not bleed Case ID rule matches across newlines into the next line', () => {
    const multilineWords: OcrWord[] = [
      { text: 'Case', bbox: { x: 420, y: 460, width: 55, height: 22 }, confidence: 96, lineIndex: 1 },
      { text: 'ID:', bbox: { x: 482, y: 460, width: 32, height: 22 }, confidence: 96, lineIndex: 1 },
      { text: 'NB-2025-8841', bbox: { x: 520, y: 460, width: 160, height: 22 }, confidence: 97, lineIndex: 1 },
      { text: 'Authorized', bbox: { x: 420, y: 540, width: 110, height: 20 }, confidence: 95, lineIndex: 2 },
      { text: 'access', bbox: { x: 538, y: 540, width: 65, height: 20 }, confidence: 95, lineIndex: 2 },
    ];
    const index = buildOcrTextIndex(multilineWords);
    const findings = buildOcrPiiFindings(index, [], 1080, 660);
    expect(findings.map((f) => f.extractedText)).toEqual(['NB-2025-8841']);
  });
  it('detects German/English author bylines across newlines and ignores adjacent portrait OCR noise', () => {
    const newsWords: OcrWord[] = [
      { text: 'eine', bbox: { x: 32, y: 404, width: 34, height: 18 }, confidence: 96, lineIndex: 1 },
      { text: 'KI', bbox: { x: 72, y: 404, width: 18, height: 18 }, confidence: 95, lineIndex: 1 },
      { text: 'gefüttert.', bbox: { x: 96, y: 404, width: 72, height: 18 }, confidence: 96, lineIndex: 1 },
      { text: 'Von', bbox: { x: 175, y: 404, width: 32, height: 18 }, confidence: 95, lineIndex: 1 },
      // Isolated portrait smudge far to the right on the same OCR line
      { text: 'Pi', bbox: { x: 640, y: 404, width: 16, height: 18 }, confidence: 72, lineIndex: 1 },
      { text: 'Daniel', bbox: { x: 32, y: 428, width: 52, height: 18 }, confidence: 95, lineIndex: 2 },
      { text: 'Haas', bbox: { x: 90, y: 428, width: 42, height: 18 }, confidence: 93, lineIndex: 2 },
      { text: '18', bbox: { x: 32, y: 458, width: 18, height: 14 }, confidence: 96, lineIndex: 3 },
      { text: 'Min', bbox: { x: 54, y: 458, width: 26, height: 14 }, confidence: 96, lineIndex: 3 },
    ];

    const index = buildOcrTextIndex(newsWords);
    expect(index.text).toContain('Von\nDaniel Haas');
    expect(index.text).not.toContain('Pi');

    const findings = buildOcrPiiFindings(index, [], 1008, 485);
    expect(findings.some((f) => f.category === 'PERSON' && f.extractedText === 'Daniel Haas')).toBe(true);
    expect(findings.some((f) => f.extractedText?.includes('18 Min'))).toBe(false);
  });

  it('detects formal letter sign-off names and email header names', () => {
    const words: OcrWord[] = [
      { text: 'From:', bbox: { x: 20, y: 20, width: 42, height: 16 }, confidence: 95, lineIndex: 1 },
      { text: 'Elena', bbox: { x: 68, y: 20, width: 42, height: 16 }, confidence: 95, lineIndex: 1 },
      { text: 'Rostova', bbox: { x: 114, y: 20, width: 58, height: 16 }, confidence: 95, lineIndex: 1 },
      { text: 'Mit', bbox: { x: 20, y: 200, width: 28, height: 18 }, confidence: 96, lineIndex: 2 },
      { text: 'freundlichen', bbox: { x: 52, y: 200, width: 92, height: 18 }, confidence: 96, lineIndex: 2 },
      { text: 'Grüßen,', bbox: { x: 148, y: 200, width: 62, height: 18 }, confidence: 96, lineIndex: 2 },
      { text: 'Sabine', bbox: { x: 20, y: 230, width: 52, height: 18 }, confidence: 97, lineIndex: 3 },
      { text: 'Hoffmann', bbox: { x: 76, y: 230, width: 76, height: 18 }, confidence: 97, lineIndex: 3 },
    ];

    const index = buildOcrTextIndex(words);
    const findings = buildOcrPiiFindings(index, [], 600, 400);
    const names = findings.filter((f) => f.category === 'PERSON').map((f) => f.extractedText);
    expect(names).toContain('Elena Rostova');
    expect(names).toContain('Sabine Hoffmann');
  });

  it('finds all case-insensitive OCR phrase & @handle occurrences and tracks already-covered boxes', () => {
    const words: OcrWord[] = [
      { text: 'Greg', bbox: { x: 100, y: 40, width: 45, height: 18 }, confidence: 95, lineIndex: 1 },
      { text: 'Brockman', bbox: { x: 152, y: 40, width: 90, height: 18 }, confidence: 95, lineIndex: 1 },
      { text: '@gdb', bbox: { x: 100, y: 68, width: 46, height: 16 }, confidence: 94, lineIndex: 2 },
      { text: 'Posted', bbox: { x: 100, y: 120, width: 58, height: 16 }, confidence: 95, lineIndex: 3 },
      { text: 'by', bbox: { x: 164, y: 120, width: 22, height: 16 }, confidence: 95, lineIndex: 3 },
      { text: '@gdb,', bbox: { x: 192, y: 120, width: 50, height: 16 }, confidence: 93, lineIndex: 3 },
      { text: 'Greg', bbox: { x: 100, y: 160, width: 45, height: 18 }, confidence: 95, lineIndex: 4 },
      { text: 'Brockman', bbox: { x: 152, y: 160, width: 90, height: 18 }, confidence: 95, lineIndex: 4 },
    ];
    const index = buildOcrTextIndex(words);

    // Normalize preserves leading '@' and strips trailing comma
    expect(normalizeOcrTermForPropagation('@gdb,')).toBe('@gdb');

    // Phrase match finds both occurrences of "Greg Brockman"
    const phraseMatches = findOcrPhraseMatches(index, 'greg brockman', 800, 600, []);
    expect(phraseMatches).toHaveLength(2);
    expect(phraseMatches.every((m) => !m.alreadyCovered)).toBe(true);

    // Handle match finds both "@gdb" and "@gdb,"
    const handleMatches = findOcrPhraseMatches(index, '@gdb', 800, 600, []);
    expect(handleMatches).toHaveLength(2);

    // Redacting the first "@gdb" marks only the first match as alreadyCovered
    const firstBox = buildBoxesForOcrWordIndices(index, [2], 800, 600);
    expect(firstBox).toHaveLength(1);
    const existingFinding = {
      id: 'm1',
      kind: 'manual' as const,
      label: 'Manual Text',
      extractedText: '@gdb',
      rect: firstBox[0].rect,
      confidence: 1,
      source: 'manual' as const,
      status: 'active' as const,
    };
    expect(findCoveringActiveFinding(index.words[2], [existingFinding])?.id).toBe('m1');
    const afterRedactingOne = findOcrPhraseMatches(index, '@gdb', 800, 600, [existingFinding]);
    expect(afterRedactingOne.filter((m) => m.alreadyCovered)).toHaveLength(1);
    expect(afterRedactingOne.filter((m) => !m.alreadyCovered)).toHaveLength(1);
  });
});

describe('Canvas style scaling & MIME format helpers', () => {
  it('scales pixelation block size and blur radius reasonably for small and large regions', () => {
    expect(computePixelBlockSize({ x: 0, y: 0, width: 200, height: 24 }, 65)).toBeGreaterThanOrEqual(6);
    expect(computePixelBlockSize({ x: 0, y: 0, width: 300, height: 300 }, 80)).toBeGreaterThan(20);
    expect(computeBlurRadius({ x: 0, y: 0, width: 200, height: 24 }, 65)).toBeGreaterThanOrEqual(6);
  });

  it('normalizes image MIME types and extensions cleanly', () => {
    expect(normalizeImageMimeType('image/jpeg', 'photo.jpg')).toBe('image/jpeg');
    expect(normalizeImageMimeType('', 'scan.webp')).toBe('image/webp');
    expect(normalizeImageMimeType('image/png', 'shot.png')).toBe('image/png');
    expect(extensionForImageMime('image/jpeg')).toBe('jpg');
    expect(extensionForImageMime('image/webp')).toBe('webp');
    expect(extensionForImageMime('image/png')).toBe('png');
  });
});
