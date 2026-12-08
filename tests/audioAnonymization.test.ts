import { describe, expect, it } from 'vitest';
import {
  applyVoiceDisguise,
  generateBeepSamples,
  mergeMaskIntervals,
  pitchShiftPreserveDuration,
  renderOriginalMaskedAudio,
  stitchSynthesizedAudio,
} from '../src/core/audio/dspVoiceDisguise';
import {
  alignFindingsToWords,
  buildSpokenAnonymization,
  buildTranscriptFromWhisperChunks,
  detectTranscriptLanguage,
  reconcileEditedTranscriptWords,
} from '../src/core/audio/transcriptAligner';
import {
  computeWaveformPeaks,
  encodePcmToWavBuffer,
  mixToMono,
  parseWavBuffer,
  resamplePcm,
} from '../src/core/audio/wavEncoder';
import { buildEntitiesForFindings } from '../src/core/entities';
import { mergeDetections } from '../src/core/mergeFindings';
import { runRuleDetectors } from '../src/core/rules';

describe('WAV encoder & metadata stripping', () => {
  it('writes a clean minimal RIFF/WAVE header with zero metadata chunks', () => {
    const sr = 16000;
    const pcm = generateBeepSamples(0.5, sr, 440, 0.5);
    const wavBuf = encodePcmToWavBuffer(pcm, sr, 1);
    const parsed = parseWavBuffer(wavBuf);

    expect(parsed.sampleRate).toBe(16000);
    expect(parsed.numChannels).toBe(1);
    expect(parsed.bitsPerSample).toBe(16);
    expect(parsed.chunkIds).toEqual(['fmt ', 'data']);
    expect(parsed.durationSec).toBeCloseTo(0.5, 2);
    expect(parsed.samples.length).toBe(pcm.length);
  });

  it('downmixes stereo to mono, resamples cleanly, and computes waveform peaks', () => {
    const left = new Float32Array([0.5, -0.5, 1.0, -1.0]);
    const right = new Float32Array([0.5, 0.5, 0.0, -1.0]);
    const mono = mixToMono([left, right]);
    expect(Array.from(mono)).toEqual([0.5, 0, 0.5, -1]);

    const resampled = resamplePcm(generateBeepSamples(1.0, 44100, 440, 0.5), 44100, 16000);
    expect(resampled.length).toBe(16000);

    const peaks = computeWaveformPeaks(resampled, 40);
    expect(peaks.length).toBe(40);
    expect(Math.max(...peaks)).toBeGreaterThan(0.5);
  });
});

describe('DSP voice disguise & original audio masking', () => {
  it('preserves exact duration during WSOLA pitch shift and voice disguise', () => {
    const sr = 16000;
    const src = generateBeepSamples(0.8, sr, 220, 0.5);
    const shifted = pitchShiftPreserveDuration(src, sr, -3.5);
    expect(shifted.length).toBe(src.length);

    const disguised = applyVoiceDisguise(src, sr, -3.5, 0.84);
    expect(disguised.length).toBe(src.length);
    const rms = Math.sqrt(disguised.reduce((a, b) => a + b * b, 0) / disguised.length);
    expect(rms).toBeGreaterThan(0.05);
  });

  it('silences or beeps exact masked intervals cleanly', () => {
    const sr = 16000;
    const src = generateBeepSamples(1.0, sr, 300, 0.6);

    const muted = renderOriginalMaskedAudio({
      sourceSamples: src,
      sampleRate: sr,
      intervals: [{ startSec: 0.3, endSec: 0.6, style: 'silence' }],
      paddingMs: 0,
      voiceDisguiseEnabled: false,
      voiceDisguisePitchSemitones: 0,
      voiceDisguiseFormantShift: 1,
    });

    // Midpoint of silenced interval (0.45s -> sample 7200) must be silent
    expect(Math.abs(muted[7200])).toBeLessThan(1e-4);
    // Unmasked audio at 0.1s (sample 1600) remains intact
    expect(Math.abs(muted[1600] - src[1600])).toBeLessThan(1e-4);

    const merged = mergeMaskIntervals(
      [
        { startSec: 0.2, endSec: 0.3, style: 'beep' },
        { startSec: 0.31, endSec: 0.45, style: 'beep' },
      ],
      1.0,
      0.02
    );
    expect(merged.length).toBe(1);
    expect(merged[0].startSec).toBeCloseTo(0.18, 2);
    expect(merged[0].endSec).toBeCloseTo(0.47, 2);
  });

  it('stitches synthesized TTS chunks with inline censor beeps', () => {
    const sr = 22050;
    const c1 = generateBeepSamples(0.3, sr, 200, 0.4);
    const c2 = generateBeepSamples(0.3, sr, 240, 0.4);
    const stitched = stitchSynthesizedAudio({
      chunks: [
        { kind: 'pcm', samples: c1 },
        { kind: 'beep', durationSec: 0.3 },
        { kind: 'pcm', samples: c2 },
      ],
      sampleRate: sr,
      pitchSemitones: 1.5,
    });
    expect(stitched.length).toBeGreaterThan(Math.round(sr * 0.9));
  });
});

describe('Transcript word alignment & spoken PII anonymization', () => {
  it('builds timed words from Whisper chunks and aligns PII findings to timestamps', () => {
    const chunks = [
      { text: ' Hello,', timestamp: [0.0, 0.4] as [number, number] },
      { text: ' my', timestamp: [0.4, 0.6] as [number, number] },
      { text: ' name', timestamp: [0.6, 0.9] as [number, number] },
      { text: ' is', timestamp: [0.9, 1.1] as [number, number] },
      { text: ' Dr.', timestamp: [1.1, 1.3] as [number, number] },
      { text: ' Elena', timestamp: [1.3, 1.7] as [number, number] },
      { text: ' Rostova.', timestamp: [1.7, 2.2] as [number, number] },
      { text: ' Call', timestamp: [2.3, 2.6] as [number, number] },
      { text: ' 555-019-2834.', timestamp: [2.6, 3.6] as [number, number] },
    ];

    const built = buildTranscriptFromWhisperChunks(chunks, '', 4.0);
    expect(built.transcriptText).toBe('Hello, my name is Dr. Elena Rostova. Call 555-019-2834.');
    expect(built.words.length).toBe(9);

    const raw = runRuleDetectors(built.transcriptText);
    const merged = mergeDetections(built.transcriptText, 'aud_1', raw, []);
    const clustered = buildEntitiesForFindings(merged, built.transcriptText, 12345, null);
    const aligned = alignFindingsToWords(clustered.findings, built.words, 4.0);

    const nameFinding = aligned.find((f) => f.category === 'PERSON');
    const phoneFinding = aligned.find((f) => f.category === 'PHONE');
    expect(nameFinding).toBeDefined();
    expect(phoneFinding).toBeDefined();
    expect(nameFinding!.startSec).toBeGreaterThanOrEqual(1.1);
    expect(nameFinding!.endSec).toBeLessThanOrEqual(2.2);
    expect(phoneFinding!.startSec).toBeCloseTo(2.6, 1);

    // Pseudonymize mode builds smooth spoken sentence without original PII
    const pseudoPlan = buildSpokenAnonymization({
      transcriptText: built.transcriptText,
      findings: aligned,
      entities: clustered.entities,
      defaultAction: 'pseudonymize',
      dateShiftDays: 45,
    });
    expect(pseudoPlan.anonymizedTranscript).not.toContain('Rostova');
    expect(pseudoPlan.anonymizedTranscript).not.toContain('555-019-2834');
    expect(pseudoPlan.segments.every((s) => s.kind === 'text')).toBe(true);

    // Beep mode splits into text + beep segments
    const beepPlan = buildSpokenAnonymization({
      transcriptText: built.transcriptText,
      findings: aligned,
      entities: clustered.entities,
      defaultAction: 'beep',
      dateShiftDays: 45,
    });
    expect(beepPlan.segments.some((s) => s.kind === 'beep')).toBe(true);
    expect(beepPlan.anonymizedTranscript).toContain('[BEEP:PHONE]');
  });

  it('reconciles edited ASR transcript typos while preserving word timestamps', () => {
    const built = buildTranscriptFromWhisperChunks(
      [
        { text: 'Call', timestamp: [0.0, 0.4] },
        { text: ' Eleanor', timestamp: [0.4, 1.0] },
        { text: ' tomorrow.', timestamp: [1.0, 1.6] },
      ],
      '',
      1.6
    );
    const edited = reconcileEditedTranscriptWords('Call Elena tomorrow.', built.words, 1.6);
    expect(edited.words[1].text).toBe('Elena');
    expect(edited.words[1].startSec).toBe(0.4);
    expect(edited.words[1].endSec).toBe(1.0);
  });

  it('rejoins Whisper spaced hyphenated and dotted phone tokens automatically', () => {
    const built = buildTranscriptFromWhisperChunks(
      [
        { text: 'Call', timestamp: [0.0, 0.3] },
        { text: ' 555', timestamp: [0.3, 0.7] },
        { text: ' -019', timestamp: [0.7, 1.1] },
        { text: ' -2834.', timestamp: [1.1, 1.6] },
      ],
      '',
      1.6
    );
    expect(built.transcriptText).toBe('Call 555-019-2834.');
    const raw = runRuleDetectors(built.transcriptText);
    expect(
      raw.some(
        (d) =>
          d.category === 'PHONE' &&
          built.transcriptText.slice(d.start, d.end) === '555-019-2834'
      )
    ).toBe(true);

    const builtDe = buildTranscriptFromWhisperChunks(
      [
        { text: 'unter', timestamp: [0.0, 0.3] },
        { text: ' 030', timestamp: [0.3, 0.7] },
        { text: ' .555', timestamp: [0.7, 1.1] },
        { text: ' .920', timestamp: [1.1, 1.6] },
      ],
      '',
      1.6
    );
    expect(builtDe.transcriptText).toBe('unter 030.555.920');
  });

  it('detects EN vs DE transcript language accurately', () => {
    expect(
      detectTranscriptLanguage('Guten Tag, mein Name ist Daniel Haas aus München.')
    ).toBe('de');
    expect(
      detectTranscriptLanguage('Hello, my name is Elena Rostova calling from Seattle.')
    ).toBe('en');
  });
});
