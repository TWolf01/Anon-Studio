import { describe, expect, it } from 'vitest';
import { chunkText, deduplicateChunkDetections } from '../src/core/ml/chunker';
import { mapTokenPredictionsToDetections } from '../src/core/ml/labelMapper';

describe('chunker & ML token alignment', () => {
  it('splits long text into overlapping chunks covering every character', () => {
    const paragraph = 'Frau Katharina Müller besprach das Projekt in Berlin. ';
    const longText = paragraph.repeat(40); // ~2160 chars
    const chunks = chunkText(longText, 700, 150);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].start).toBe(0);
    expect(chunks[chunks.length - 1].end).toBe(longText.length);

    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].start).toBeLessThan(chunks[i - 1].end);
      expect(chunks[i].text).toBe(longText.slice(chunks[i].start, chunks[i].end));
    }
  });

  it('aligns SentencePiece subwords without explicit offsets and merges GIVENNAME + SURNAME', () => {
    const text = 'Kontakt: Katharina Müller wohnt in Berlin.';
    const predictions = [
      { entity: 'B-GIVENNAME', score: 0.96, index: 3, word: '▁Katharina' },
      { entity: 'B-SURNAME', score: 0.94, index: 4, word: '▁Mü' },
      { entity: 'I-SURNAME', score: 0.92, index: 5, word: 'ller' },
      { entity: 'B-CITY', score: 0.97, index: 8, word: '▁Berlin' },
    ];

    const detections = mapTokenPredictionsToDetections(text, 100, predictions, 'ml:test');
    expect(detections).toHaveLength(2);
    expect(detections[0].category).toBe('PERSON');
    expect(detections[0].text).toBe('Katharina Müller');
    expect(detections[0].start).toBe(109);
    expect(detections[0].end).toBe(125);

    expect(detections[1].category).toBe('LOCATION');
    expect(detections[1].text).toBe('Berlin');
  });

  it('deduplicates overlapping detections from adjacent chunks', () => {
    const deduped = deduplicateChunkDetections([
      { category: 'PERSON', text: 'Müller', start: 510, end: 516, source: 'ml', detector: 'ml', confidence: 0.8 },
      { category: 'PERSON', text: 'Katharina Müller', start: 500, end: 516, source: 'ml', detector: 'ml', confidence: 0.95 },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].text).toBe('Katharina Müller');
  });

  it('extends high-confidence single GIVENNAME to include following capitalized surname (Priya Nair) and skips academic Dr. as GENDER', () => {
    const text = 'Dr. Marcus Vance met Priya Nair in Munich.';
    const predictions = [
      { entity: 'B-TITLE', score: 0.92, index: 1, word: '▁Dr.' },
      { entity: 'B-GIVENNAME', score: 0.99, index: 6, word: '▁Priya' },
      { entity: 'B-CITY', score: 0.98, index: 9, word: '▁Munich' },
    ];
    const detections = mapTokenPredictionsToDetections(text, 0, predictions, 'ml:test');
    expect(detections.find((d) => d.category === 'GENDER')).toBeUndefined();
    expect(detections.find((d) => d.category === 'PERSON')?.text).toBe('Priya Nair');
    expect(detections.find((d) => d.category === 'LOCATION')?.text).toBe('Munich');
  });
});
