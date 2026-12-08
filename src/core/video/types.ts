import { publicAssetUrl } from '../assetUrl';
import type {
  AudioLanguage,
  AudioPiiFinding,
  ManualAudioRegion,
  OriginalMaskStyle,
  SpokenPiiAction,
  TranscriptWord,
} from '../audio/types';
import type { ReconstructedOcrText } from '../image/ocrPiiAligner';
import type {
  ImageRect,
  ImageRedactionStyle,
  OcrWord,
} from '../image/types';
import type { Entity, PiiCategory } from '../types';

export type VideoAudioMode = 'artificial_voice' | 'original_mask' | 'mute';
export type VideoViewMode = 'redacted' | 'original_boxes';

export interface VideoMeta {
  filename: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  hasAudio: boolean;
  detectedLanguage: 'en' | 'de';
}

export interface FaceKeyframe {
  timeSec: number;
  rect: ImageRect;
  confidence: number;
}

export interface VideoFaceTrack {
  id: string;
  label: string;
  keyframes: FaceKeyframe[];
  startSec: number;
  endSec: number;
  avgConfidence: number;
  status: 'active' | 'dismissed';
  styleOverride?: ImageRedactionStyle;
}

export interface VideoOcrFrameSnapshot {
  timeSec: number;
  endSec: number;
  words: OcrWord[];
  ocrIndex: ReconstructedOcrText;
}

export interface VideoVisualFinding {
  id: string;
  kind: 'ocr-pii' | 'ocr-text' | 'manual';
  label: string;
  text?: string;
  category?: PiiCategory;
  confidence: number;
  rect: ImageRect;
  startSec: number;
  endSec: number;
  status: 'active' | 'dismissed';
  styleOverride?: ImageRedactionStyle;
}

export interface VideoConfig {
  // Visual redaction
  globalStyle: ImageRedactionStyle;
  strength: number;
  detectFaces: boolean;
  detectTextPii: boolean;
  redactAllText: boolean;
  capExport720p: boolean;

  // Audio anonymization
  audioMode: VideoAudioMode;
  language: AudioLanguage;
  spokenPiiAction: SpokenPiiAction;
  voiceId: string;
  speakingSpeed: number;
  pitchSemitones: number;
  originalMaskStyle: OriginalMaskStyle;
  maskPaddingMs: number;
  voiceDisguiseEnabled: boolean;
  voiceDisguisePitchSemitones: number;
  voiceDisguiseFormantShift: number;
}

export const DEFAULT_VIDEO_CONFIG: VideoConfig = {
  globalStyle: 'blur',
  strength: 68,
  detectFaces: true,
  detectTextPii: true,
  redactAllText: false,
  capExport720p: false,

  audioMode: 'artificial_voice',
  language: 'auto',
  spokenPiiAction: 'pseudonymize',
  voiceId: 'en_US-lessac-medium',
  speakingSpeed: 1.0,
  pitchSemitones: 0,
  originalMaskStyle: 'beep',
  maskPaddingMs: 45,
  voiceDisguiseEnabled: true,
  voiceDisguisePitchSemitones: -3.5,
  voiceDisguiseFormantShift: 0.85,
};

export interface SampleVideoDef {
  id: string;
  label: string;
  filename: string;
  url: string;
  language?: 'en' | 'de';
  description: string;
}

export const SAMPLE_VIDEOS: SampleVideoDef[] = [
  {
    id: 'sample-interview-clip',
    label: 'Sample Video',
    filename: 'sample-interview-clip.mp4',
    url: publicAssetUrl('samples/sample-interview-clip.mp4'),
    description: '10s 720p sample video clip for testing face tracking, on-screen text OCR, and speech anonymization.',
  },
];

export interface VideoPipelineState {
  stage:
    | 'idle'
    | 'loading'
    | 'scanning_faces'
    | 'scanning_ocr'
    | 'transcribing'
    | 'scanning_pii'
    | 'synthesizing_audio'
    | 'rendering_mask'
    | 'exporting'
    | 'ready'
    | 'error';
  message?: string;
  progressPct?: number;
  facesDurationMs?: number;
  ocrDurationMs?: number;
  audioDurationMs?: number;
  usedMlPii: boolean;
  error?: string;
}

export interface VideoEditableSnapshot {
  faceTracks: VideoFaceTrack[];
  ocrFindings: VideoVisualFinding[];
  manualBoxes: VideoVisualFinding[];
  transcriptText: string;
  words: TranscriptWord[];
  spokenFindings: AudioPiiFinding[];
  entities: Entity[];
  manualAudioRegions: ManualAudioRegion[];
  config: VideoConfig;
}
