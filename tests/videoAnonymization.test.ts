import { describe, expect, it } from 'vitest';
import { generateBeepSamples } from '../src/core/audio/dspVoiceDisguise';
import {
  alignFindingsToWords,
  buildTranscriptFromWhisperChunks,
} from '../src/core/audio/transcriptAligner';
import { buildEntitiesForFindings } from '../src/core/entities';
import { mergeDetections } from '../src/core/mergeFindings';
import { runRuleDetectors } from '../src/core/rules';
import {
  buildPhraseSyncedSpokenPlan,
  placePhraseSyncedAudio,
} from '../src/core/video/videoAudioSync';
import { computeEvenExportDimensions } from '../src/core/video/videoExporter';
import {
  buildFaceTracks,
  computeThumbDiff,
  detectHardSceneCuts,
  interpolateFaceTrackAtTime,
  mergeOcrKeyframeFindings,
  refineOcrFindingOnsets,
  resolveActiveVideoBoxesAtTime,
  selectOcrSampleTimes,
} from '../src/core/video/videoTracker';

describe('Video face tracking & interpolation', () => {
  it('links moving faces into one track, bridges 1-frame drops, and smoothly interpolates', () => {
    const tracks = buildFaceTracks(
      [
        {
          timeSec: 0.2,
          faces: [{ bbox: { x: 100, y: 50, width: 120, height: 140 }, confidence: 0.9 }],
        },
        {
          timeSec: 0.4,
          faces: [{ bbox: { x: 130, y: 52, width: 120, height: 140 }, confidence: 0.88 }],
        },
        // Simulated brief 1-frame miss at 0.6s
        { timeSec: 0.6, faces: [] },
        {
          timeSec: 0.8,
          faces: [{ bbox: { x: 190, y: 56, width: 120, height: 140 }, confidence: 0.92 }],
        },
      ],
      854,
      480,
      5.0,
      0.2
    );

    expect(tracks.length).toBe(1);
    expect(tracks[0].keyframes.length).toBe(3);

    // Midpoint at 0.6s interpolates smoothly between 0.4s (x~120) and 0.8s (x~180)
    const mid = interpolateFaceTrackAtTime(tracks[0], 0.6);
    expect(mid).not.toBeNull();
    const k1 = tracks[0].keyframes[1].rect;
    const k2 = tracks[0].keyframes[2].rect;
    expect(mid!.x).toBeCloseTo((k1.x + k2.x) / 2, 1);

    // Outside padded range returns null
    expect(interpolateFaceTrackAtTime(tracks[0], 3.5)).toBeNull();
  });
});

describe('Scene-adaptive OCR sampling & keyframe merging', () => {
  it('selects initial frame, localized lower-third overlays, and periodic frames', () => {
    const W = 64;
    const H = 36;
    const base = new Uint8Array(W * H).fill(40);
    // Simulate a localized lower-third overlay only in bottom 8 rows (~22% height, 1 tile strip)
    const withLowerThird = new Uint8Array(base);
    for (let y = 28; y < H; y++) {
      for (let x = 0; x < 48; x++) {
        withLowerThird[y * W + x] = 200;
      }
    }
    expect(computeThumbDiff(base, withLowerThird, W, H)).toBeGreaterThan(0.1);

    const picked = selectOcrSampleTimes(
      [
        { timeSec: 0.1, width: W, height: H, luma: base },
        { timeSec: 0.35, width: W, height: H, luma: base }, // too close (< 0.45s)
        { timeSec: 0.7, width: W, height: H, luma: withLowerThird }, // localized lower-third!
        { timeSec: 1.5, width: W, height: H, luma: withLowerThird }, // unchanged
        { timeSec: 2.4, width: W, height: H, luma: withLowerThird }, // periodic (> 1.5s since 0.7s)
      ],
      5.0
    );

    expect(picked).toEqual([0.1, 0.7, 2.4]);

    // Verify refineOcrFindingOnsets walks backward to exact overlay appearance
    const refined = refineOcrFindingOnsets(
      [
        {
          id: 'v1',
          kind: 'ocr-pii',
          label: 'Name',
          text: 'Alex Mercer',
          category: 'PERSON',
          confidence: 0.95,
          rect: { x: 100, y: 580, width: 300, height: 60 },
          startSec: 2.3,
          endSec: 10.0,
          status: 'active',
        },
      ],
      [
        { timeSec: 0.05, width: W, height: H, luma: base },
        { timeSec: 0.25, width: W, height: H, luma: base },
        { timeSec: 0.65, width: W, height: H, luma: withLowerThird },
        { timeSec: 1.05, width: W, height: H, luma: withLowerThird },
        { timeSec: 1.45, width: W, height: H, luma: withLowerThird },
        { timeSec: 2.25, width: W, height: H, luma: withLowerThird },
      ],
      1280,
      720,
      0.2
    );
    expect(refined[0].startSec).toBeLessThanOrEqual(0.5);

    // Bidirectional shot-bounded refinement: extends backward & forward within Shot 2,
    // while clamping Shot 1 strictly before the hard scene cut at ~2.1s
    const shot2Bg = new Uint8Array(W * H).fill(190);
    const shotThumbs = [
      { timeSec: 0.2, width: W, height: H, luma: withLowerThird },
      { timeSec: 1.0, width: W, height: H, luma: withLowerThird },
      { timeSec: 2.0, width: W, height: H, luma: withLowerThird },
      // Hard scene cut between 2.0s and 2.2s -> cut ~2.1s
      { timeSec: 2.2, width: W, height: H, luma: shot2Bg },
      { timeSec: 3.0, width: W, height: H, luma: shot2Bg },
      { timeSec: 4.0, width: W, height: H, luma: shot2Bg },
      { timeSec: 5.0, width: W, height: H, luma: shot2Bg },
    ];
    const cuts = detectHardSceneCuts(shotThumbs);
    expect(cuts.length).toBe(1);
    expect(cuts[0]).toBeCloseTo(2.1, 1);

    const shotRefined = refineOcrFindingOnsets(
      [
        {
          id: 'shot1_box',
          kind: 'ocr-pii',
          label: 'Name',
          text: 'Shot One',
          category: 'PERSON',
          confidence: 0.9,
          rect: { x: 100, y: 580, width: 300, height: 60 },
          startSec: 0.2,
          endSec: 2.4, // overshoot past scene cut!
          status: 'active',
        },
        {
          id: 'shot2_laptop',
          kind: 'ocr-pii',
          label: 'Name',
          text: 'Shot Two',
          category: 'PERSON',
          confidence: 0.9,
          rect: { x: 100, y: 400, width: 300, height: 60 },
          startSec: 3.0,
          endSec: 4.0, // flickered early inside Shot 2!
          status: 'active',
        },
      ],
      shotThumbs,
      1280,
      720,
      0.2,
      5.0
    );

    // Shot 1 box clamped cleanly at cut (~2.1s), never bleeding into Shot 2
    expect(shotRefined[0].endSec).toBeLessThanOrEqual(2.15);
    // Shot 2 box extended backward to ~2.1s AND forward to 5.0s
    expect(shotRefined[1].startSec).toBeCloseTo(2.1, 1);
    expect(shotRefined[1].endSec).toBeCloseTo(5.0, 1);
  });

  it('merges identical lower-third OCR findings across consecutive keyframes into 1 track', () => {
    const merged = mergeOcrKeyframeFindings([
      {
        timeSec: 0,
        endSec: 2.0,
        findings: [
          {
            id: 'f1',
            kind: 'ocr-pii',
            label: 'Email',
            extractedText: 'elena@northbridge.com',
            category: 'EMAIL',
            confidence: 0.95,
            rect: { x: 50, y: 400, width: 220, height: 24 },
            source: 'ocr-rule',
            status: 'active',
          },
        ],
      },
      {
        timeSec: 2.0,
        endSec: 4.5,
        findings: [
          {
            id: 'f2',
            kind: 'ocr-pii',
            label: 'Email',
            extractedText: 'elena@northbridge.com',
            category: 'EMAIL',
            confidence: 0.97,
            rect: { x: 52, y: 401, width: 222, height: 24 },
            source: 'ocr-rule',
            status: 'active',
          },
        ],
      },
    ]);

    expect(merged.length).toBe(1);
    expect(merged[0].startSec).toBe(0);
    expect(merged[0].endSec).toBe(4.5);
    expect(merged[0].rect.x).toBe(50);
    expect(merged[0].rect.width).toBe(224);

    const activeAt3 = resolveActiveVideoBoxesAtTime(3.0, [], merged, [], {
      detectFaces: true,
      detectTextPii: true,
      redactAllText: false,
    });
    expect(activeAt3.length).toBe(1);
    const activeAt6 = resolveActiveVideoBoxesAtTime(6.0, [], merged, [], {
      detectFaces: true,
      detectTextPii: true,
      redactAllText: false,
    });
    expect(activeAt6.length).toBe(0);
  });
});

describe('Phrase-synced video audio & export dimensions', () => {
  it('splits spoken transcript into timed phrases and fits synthesized audio cleanly to video duration', () => {
    const built = buildTranscriptFromWhisperChunks(
      [
        { text: 'Hello,', timestamp: [0.5, 0.9] },
        { text: ' this', timestamp: [0.9, 1.1] },
        { text: ' is', timestamp: [1.1, 1.3] },
        { text: ' Dr.', timestamp: [1.3, 1.5] },
        { text: ' Elena', timestamp: [1.5, 1.9] },
        { text: ' Rostova.', timestamp: [1.9, 2.5] },
        { text: ' Call', timestamp: [3.2, 3.6] },
        { text: ' 555', timestamp: [3.6, 4.0] },
        { text: ' -019', timestamp: [4.0, 4.4] },
        { text: ' -2834.', timestamp: [4.4, 5.0] },
      ],
      '',
      6.0
    );

    const raw = runRuleDetectors(built.transcriptText);
    const merged = mergeDetections(built.transcriptText, 'vid_1', raw, []);
    const clustered = buildEntitiesForFindings(merged, built.transcriptText, 777, null);
    const aligned = alignFindingsToWords(clustered.findings, built.words, 6.0);

    const plan = buildPhraseSyncedSpokenPlan({
      transcriptText: built.transcriptText,
      words: built.words,
      findings: aligned,
      entities: clustered.entities,
      defaultAction: 'pseudonymize',
      dateShiftDays: 30,
      durationSec: 6.0,
    });

    expect(plan.phrases.length).toBe(2);
    expect(plan.phrases[0].startSec).toBeCloseTo(0.5, 1);
    expect(plan.phrases[1].startSec).toBeCloseTo(3.2, 1);
    expect(plan.anonymizedTranscript).not.toContain('Rostova');
    expect(plan.anonymizedTranscript).not.toContain('555-019-2834');

    const sr = 22050;
    const synced = placePhraseSyncedAudio({
      phrases: [
        {
          startSec: 0.5,
          endSec: 2.5,
          chunks: [{ kind: 'pcm', samples: generateBeepSamples(1.6, sr, 240, 0.4) }],
        },
        {
          startSec: 3.2,
          endSec: 5.0,
          chunks: [{ kind: 'pcm', samples: generateBeepSamples(1.5, sr, 280, 0.4) }],
        },
      ],
      sampleRate: sr,
      totalDurationSec: 6.0,
    });

    expect(synced.length).toBe(Math.round(6.0 * sr));
    // Lead-in before 0.5s should stay silent
    expect(Math.abs(synced[1000])).toBeLessThan(1e-4);
    // Audio present around 1.2s
    const midWindow = synced.subarray(Math.round(1.0 * sr), Math.round(1.5 * sr));
    const peak = midWindow.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.2);
  });

  it('computes even H.264 dimensions and caps 4K cleanly to 720p', () => {
    expect(computeEvenExportDimensions(855, 481, false)).toEqual({ width: 854, height: 480 });
    expect(computeEvenExportDimensions(3840, 2160, true)).toEqual({ width: 1280, height: 720 });
    expect(computeEvenExportDimensions(1080, 1920, true)).toEqual({ width: 720, height: 1280 });
  });
});
