export type MediaKind = 'text' | 'image' | 'audio' | 'video';

export type PiiCategory =
  | 'PERSON'
  | 'ORGANIZATION'
  | 'LOCATION'
  | 'DATE'
  | 'GENDER'
  | 'PRONOUN'
  | 'EMAIL'
  | 'PHONE'
  | 'IBAN'
  | 'ID_NUMBER'
  | 'CUSTOM';

export type AnonymizationMode = 'label' | 'remove' | 'pseudonymize';

export type FindingSource = 'ml' | 'rule' | 'manual';

export type FindingStatus = 'accepted' | 'dismissed';

export interface TextLocation {
  kind: 'text';
  /** Explicit UTF-16 start offset (inclusive) */
  start: number;
  /** Explicit UTF-16 end offset (exclusive) */
  end: number;
}

export interface Finding {
  id: string;
  assetId: string;
  category: PiiCategory;
  text: string;
  location: TextLocation;
  source: FindingSource;
  detector: string;
  confidence: number;
  status: FindingStatus;
  entityId: string;
  modeOverride?: AnonymizationMode;
  customReplacement?: string;
}

export interface Entity {
  id: string;
  category: PiiCategory;
  canonicalText: string;
  /** Normalized lookup keys matched to this entity (for cross-document key reuse) */
  aliases: string[];
  pseudonym: string;
  labelIndex: number;
  modeOverride?: AnonymizationMode;
}

export interface MappingKeyEntry {
  category: PiiCategory;
  normalizedKey: string;
  pseudonym: string;
}

export interface PseudonymMappingKey {
  version: 1;
  createdAt: string;
  seed: number;
  dateShiftDays: number;
  entries: MappingKeyEntry[];
}

export interface EncryptedMappingFile {
  format: 'anon-studio-mapping';
  version: 1;
  kdf: 'PBKDF2-HMAC-SHA-256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64
}

export interface CategorySettings {
  enabled: boolean;
  modeOverride?: AnonymizationMode;
}

export interface AnonymizationConfig {
  globalMode: AnonymizationMode;
  dateShiftDays: number;
  numberedLabels: boolean;
  categorySettings: Record<PiiCategory, CategorySettings>;
}

export interface RenderSegment {
  kind: 'plain' | 'redacted' | 'dismissed';
  originalText: string;
  outputText: string;
  start: number;
  end: number;
  finding?: Finding;
  effectiveMode?: AnonymizationMode;
}

export interface RedactionReceipt {
  schemaVersion: 1;
  generatedAt: string;
  assetType: MediaKind;
  globalMode: AnonymizationMode;
  dateShiftApplied: boolean;
  detectorsUsed: string[];
  totalDetected: number;
  totalApplied: number;
  totalDismissed: number;
  byCategory: Record<
    PiiCategory,
    {
      detected: number;
      applied: number;
      dismissed: number;
      modesUsed: AnonymizationMode[];
    }
  >;
}

export interface RawDetection {
  category: PiiCategory;
  text: string;
  start: number;
  end: number;
  source: FindingSource;
  detector: string;
  confidence: number;
}
