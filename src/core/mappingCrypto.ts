import type {
  EncryptedMappingFile,
  Entity,
  MappingKeyEntry,
  PseudonymMappingKey,
} from './types';

const PBKDF2_ITERATIONS = 250_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtleCrypto(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) {
    throw new Error('Web Crypto API is unavailable in this context (requires HTTPS or localhost).');
  }
  return c.subtle;
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Build or merge a reusable PseudonymMappingKey from current entities + any previously loaded key.
 */
export function buildMappingKey(
  entities: Entity[],
  dateShiftDays: number,
  seed: number,
  previousKey?: PseudonymMappingKey | null
): PseudonymMappingKey {
  const map = new Map<string, MappingKeyEntry>();

  if (previousKey) {
    for (const entry of previousKey.entries) {
      map.set(`${entry.category}:${entry.normalizedKey}`, entry);
    }
  }

  for (const ent of entities) {
    if (!ent.pseudonym) continue;
    for (const alias of ent.aliases) {
      const k = `${ent.category}:${alias}`;
      map.set(k, {
        category: ent.category,
        normalizedKey: alias,
        pseudonym: ent.pseudonym,
      });
    }
  }

  return {
    version: 1,
    createdAt: new Date().toISOString(),
    seed,
    dateShiftDays,
    entries: Array.from(map.values()),
  };
}

/**
 * Encrypt a PseudonymMappingKey with a user password using PBKDF2-HMAC-SHA-256 + AES-256-GCM.
 */
export async function encryptMappingKey(
  key: PseudonymMappingKey,
  password: string
): Promise<EncryptedMappingFile> {
  if (!password || password.length < 4) {
    throw new Error('Please choose a passphrase of at least 4 characters.');
  }
  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const aesKey = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(key));
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);

  return {
    format: 'anon-studio-mapping',
    version: 1,
    kdf: 'PBKDF2-HMAC-SHA-256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

/**
 * Decrypt an EncryptedMappingFile with the user's password.
 */
export async function decryptMappingKey(
  file: EncryptedMappingFile,
  password: string
): Promise<PseudonymMappingKey> {
  if (
    !file ||
    file.format !== 'anon-studio-mapping' ||
    file.version !== 1 ||
    file.cipher !== 'AES-256-GCM'
  ) {
    throw new Error('Unrecognized or unsupported mapping key file format.');
  }

  const subtle = getSubtleCrypto();
  const salt = fromBase64(file.salt);
  const iv = fromBase64(file.iv);
  const ciphertext = fromBase64(file.ciphertext);

  const aesKey = await deriveAesKey(password, salt, file.iterations || PBKDF2_ITERATIONS);

  let decrypted: ArrayBuffer;
  try {
    decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      aesKey,
      ciphertext as BufferSource
    );
  } catch {
    throw new Error('Incorrect passphrase or corrupted mapping key file.');
  }

  const json = new TextDecoder().decode(decrypted);
  const parsed = JSON.parse(json) as PseudonymMappingKey;
  if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error('Decrypted mapping key payload is invalid.');
  }
  return parsed;
}
