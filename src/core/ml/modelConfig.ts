export interface ModelPackConfig {
  id: string;
  name: string;
  repoId: string;
  languages: string[];
  approxSizeMb: number;
  webgpuApproxSizeMb: number;
  license: string;
  description: string;
  /** Exact files needed for the compact quantized (q8) pack */
  q8Files: string[];
  /** Exact files needed for the WebGPU (q4f16) pack */
  q4f16Files: string[];
}

export const DEFAULT_MODEL_PACK: ModelPackConfig = {
  id: 'multilang-pii-ner',
  name: 'Multilingual PII NER (XLM-RoBERTa)',
  repoId: 'onnx-community/multilang-pii-ner-ONNX',
  languages: ['English', 'German', 'French', 'Italian'],
  approxSizeMb: 279,
  webgpuApproxSizeMb: 433,
  license: 'Apache-2.0',
  description:
    'In-browser neural PII detector recognizing names, dates, gender terms, addresses, emails, phones, and government/financial IDs in English and German.',
  q8Files: [
    'config.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'tokenizer.json',
    'onnx/model_quantized.onnx',
  ],
  q4f16Files: [
    'config.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'tokenizer.json',
    'onnx/model_q4f16.onnx',
  ],
};

export type ComputeBackend = 'webgpu' | 'wasm';
export type BackendPreference = 'auto' | 'wasm' | 'webgpu';

export interface ModelLoadProgress {
  status: 'initiate' | 'download' | 'progress' | 'done' | 'ready';
  file?: string;
  progress?: number; // 0..100
  loaded?: number;
  total?: number;
  resumedFromBytes?: number;
  source?: 'local' | 'cache' | 'remote';
  retryingAttempt?: number;
}

export interface PartialDownloadInfo {
  bytesDownloaded: number;
  totalBytes: number;
  fileCount: number;
}

export interface CacheStatus {
  supported: boolean;
  cachedBytes: number;
  fileCount: number;
  hasModelWeights: boolean;
  hasLocalBundledModel: boolean;
  partial: PartialDownloadInfo;
}
