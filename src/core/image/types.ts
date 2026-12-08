import { publicAssetUrl } from '../assetUrl';
import type { PiiCategory } from '../types';

export type ImageRedactionStyle = 'blur' | 'pixel' | 'black';

export type ImageFindingKind = 'face' | 'ocr-pii' | 'ocr-text' | 'manual';

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

export type ImageViewMode = 'redacted' | 'boxes';

export interface ImageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrWord {
  text: string;
  bbox: ImageRect;
  confidence: number;
  lineIndex: number;
}

export interface FaceDetection {
  bbox: ImageRect;
  confidence: number;
}

export interface ImageFinding {
  id: string;
  kind: ImageFindingKind;
  category?: PiiCategory;
  label: string;
  /** OCR text inside the box (displayed in UI only, never included in exports or receipts). */
  extractedText?: string;
  rect: ImageRect;
  confidence: number;
  source: 'yunet' | 'ocr-rule' | 'ocr-ml' | 'ocr-all' | 'manual';
  status: 'active' | 'dismissed';
  styleOverride?: ImageRedactionStyle;
}

export interface ImageRedactionConfig {
  globalStyle: ImageRedactionStyle;
  /** 1..100 intensity controlling blur radius / pixel block size. */
  strength: number;
  detectFaces: boolean;
  detectTextPii: boolean;
  /** When true, redacts every OCR line/word instead of only PII spans. */
  redactAllText: boolean;
}

export interface ImageDocumentMeta {
  filename: string;
  mimeType: ImageMimeType;
  width: number;
  height: number;
  fileSizeBytes: number;
}

export interface ImageScanState {
  isScanning: boolean;
  stage: 'idle' | 'faces' | 'ocr' | 'pii' | 'done' | 'error';
  stageMessage: string;
  progress: number;
  lastScanMs?: number;
  usedNerMl: boolean;
  ocrWordCount: number;
  error?: string;
}

export interface ImageSampleInfo {
  id: string;
  label: string;
  description: string;
  url: string;
  filename: string;
  mimeType: ImageMimeType;
}

export const SAMPLE_IMAGES: ImageSampleInfo[] = [
  {
    id: 'sample-id-badge',
    label: 'Staff ID Badge (Face + EN/DE)',
    description: 'Synthetic studio portrait with English & German PII fields',
    url: publicAssetUrl('samples/sample-id-badge.png'),
    filename: 'sample-id-badge.png',
    mimeType: 'image/png',
  },
];

export const YUNET_MODEL_URL = publicAssetUrl('models/face/face_detection_yunet_2023mar.onnx');
export const YUNET_INPUT_SIZE = 640;

export const TESSERACT_CONFIG = {
  workerPath: publicAssetUrl('ocr/worker.min.js'),
  corePath: publicAssetUrl('ocr').replace(/\/+$/, ''),
  langPath: publicAssetUrl('models/ocr').replace(/\/+$/, ''),
  langs: 'eng+deu',
} as const;
