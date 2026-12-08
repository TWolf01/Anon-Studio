import { publicAssetUrl } from '../assetUrl';
import type { Entity, Finding, PiiCategory } from '../types';

export type AudioAnonymizationMode = 'artificial_voice' | 'original_mask';
export type SpokenPiiAction = 'pseudonymize' | 'remove' | 'beep';
export type OriginalMaskStyle = 'beep' | 'silence' | 'noise';
export type AudioLanguage = 'auto' | 'en' | 'de';

export interface VoicePreset {
  id: string;
  label: string;
  shortLabel: string;
  language: 'en' | 'de';
  gender: 'neutral' | 'female' | 'male';
  sampleRate: number;
  sizeMb: number;
  bundled: boolean;
  localOnnxUrl: string;
  localConfigUrl: string;
  remoteOnnxUrl: string;
  remoteConfigUrl: string;
}

export const WHISPER_MODEL_PACK = {
  repoId: 'onnx-community/whisper-base_timestamped',
  displayName: 'Whisper Base (Multilingual EN/DE · Timestamped)',
  sizeMb: 77,
  files: [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'vocab.json',
    'added_tokens.json',
    'normalizer.json',
    'special_tokens_map.json',
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ],
} as const;

export const VOICE_PRESETS: VoicePreset[] = [
  {
    id: 'en_US-lessac-medium',
    label: 'Lessac · Clear Neutral (EN)',
    shortLabel: 'Lessac (EN)',
    language: 'en',
    gender: 'neutral',
    sampleRate: 22050,
    sizeMb: 60.3,
    bundled: true,
    localOnnxUrl: publicAssetUrl('models/tts/en_US-lessac-medium/en_US-lessac-medium.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/en_US-lessac-medium/en_US-lessac-medium.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json',
  },
  {
    id: 'en_US-ryan-medium',
    label: 'Ryan · Natural Male (EN)',
    shortLabel: 'Ryan (EN · Male)',
    language: 'en',
    gender: 'male',
    sampleRate: 22050,
    sizeMb: 60.3,
    bundled: false,
    localOnnxUrl: publicAssetUrl('models/tts/en_US-ryan-medium/en_US-ryan-medium.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/en_US-ryan-medium/en_US-ryan-medium.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json',
  },
  {
    id: 'en_US-amy-medium',
    label: 'Amy · Warm Female (EN)',
    shortLabel: 'Amy (EN · Female)',
    language: 'en',
    gender: 'female',
    sampleRate: 22050,
    sizeMb: 60.3,
    bundled: false,
    localOnnxUrl: publicAssetUrl('models/tts/en_US-amy-medium/en_US-amy-medium.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/en_US-amy-medium/en_US-amy-medium.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx.json',
  },
  {
    id: 'de_DE-eva_k-x_low',
    label: 'Eva · Compact Neutral (DE)',
    shortLabel: 'Eva (DE)',
    language: 'de',
    gender: 'female',
    sampleRate: 16000,
    sizeMb: 19.7,
    bundled: true,
    localOnnxUrl: publicAssetUrl('models/tts/de_DE-eva_k-x_low/de_DE-eva_k-x_low.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/de_DE-eva_k-x_low/de_DE-eva_k-x_low.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/eva_k/x_low/de_DE-eva_k-x_low.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/eva_k/x_low/de_DE-eva_k-x_low.onnx.json',
  },
  {
    id: 'de_DE-thorsten-medium',
    label: 'Thorsten · Natural Male (DE)',
    shortLabel: 'Thorsten (DE · Male)',
    language: 'de',
    gender: 'male',
    sampleRate: 22050,
    sizeMb: 60.3,
    bundled: false,
    localOnnxUrl: publicAssetUrl('models/tts/de_DE-thorsten-medium/de_DE-thorsten-medium.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/de_DE-thorsten-medium/de_DE-thorsten-medium.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json',
  },
  {
    id: 'de_DE-kerstin-low',
    label: 'Kerstin · Clear Female (DE)',
    shortLabel: 'Kerstin (DE · Female)',
    language: 'de',
    gender: 'female',
    sampleRate: 16000,
    sizeMb: 60.2,
    bundled: false,
    localOnnxUrl: publicAssetUrl('models/tts/de_DE-kerstin-low/de_DE-kerstin-low.onnx'),
    localConfigUrl: publicAssetUrl('models/tts/de_DE-kerstin-low/de_DE-kerstin-low.onnx.json'),
    remoteOnnxUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/kerstin/low/de_DE-kerstin-low.onnx',
    remoteConfigUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/kerstin/low/de_DE-kerstin-low.onnx.json',
  },
];

export function getVoicePresetById(id: string): VoicePreset {
  return VOICE_PRESETS.find((v) => v.id === id) ?? VOICE_PRESETS[0];
}

export interface SampleAudioDef {
  id: string;
  label: string;
  filename: string;
  url: string;
  language: 'en' | 'de';
  description: string;
}

export const SAMPLE_AUDIOS: SampleAudioDef[] = [
  {
    id: 'sample-voicemail-en',
    label: 'Sample Voicemail (EN)',
    filename: 'sample-voicemail-en.wav',
    url: publicAssetUrl('samples/sample-voicemail-en.wav'),
    language: 'en',
    description: 'Synthetic voicemail containing name, phone number, email, and city.',
  },
];

export interface TranscriptWord {
  index: number;
  text: string;
  startChar: number;
  endChar: number;
  startSec: number;
  endSec: number;
}

export interface AudioPiiFinding extends Finding {
  startSec: number;
  endSec: number;
  wordStartIdx: number;
  wordEndIdx: number;
  actionOverride?: SpokenPiiAction;
  maskStyleOverride?: OriginalMaskStyle;
}

export interface ManualAudioRegion {
  id: string;
  startSec: number;
  endSec: number;
  label: string;
  maskStyle?: OriginalMaskStyle;
  status: 'accepted' | 'dismissed';
}

export interface AudioMeta {
  filename: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  sizeBytes: number;
  detectedLanguage: 'en' | 'de';
}

export interface AudioConfig {
  mode: AudioAnonymizationMode;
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

export const DEFAULT_AUDIO_CONFIG: AudioConfig = {
  mode: 'artificial_voice',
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

export interface AudioPipelineState {
  stage:
    | 'idle'
    | 'decoding'
    | 'loading_whisper'
    | 'transcribing'
    | 'scanning_pii'
    | 'loading_voice'
    | 'synthesizing'
    | 'rendering_mask'
    | 'ready'
    | 'error';
  message?: string;
  progressPct?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  resumedFromBytes?: number;
  whisperDurationMs?: number;
  ttsDurationMs?: number;
  usedMlPii: boolean;
  error?: string;
}

export type SpokenSegment =
  | { kind: 'text'; text: string }
  | { kind: 'beep'; label: string; category?: PiiCategory }
  | { kind: 'pause'; durationMs: number };

export interface AudioEditableSnapshot {
  transcriptText: string;
  words: TranscriptWord[];
  findings: AudioPiiFinding[];
  entities: Entity[];
  manualRegions: ManualAudioRegion[];
  config: AudioConfig;
}
