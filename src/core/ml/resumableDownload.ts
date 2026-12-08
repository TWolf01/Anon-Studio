import type { PartialDownloadInfo } from './modelConfig';

export interface PartialFileStore {
  getSize(key: string): Promise<number>;
  getMeta(key: string): Promise<{ totalBytes?: number; etag?: string } | null>;
  setMeta(key: string, meta: { totalBytes?: number; etag?: string }): Promise<void>;
  writeAt(key: string, offset: number, chunk: Uint8Array): Promise<void>;
  truncate(key: string, size: number): Promise<void>;
  readBlob(key: string, mimeType: string): Promise<Blob>;
  remove(key: string): Promise<void>;
  inspectAll(): Promise<PartialDownloadInfo>;
  clearAll(): Promise<void>;
}

const OPFS_DIR = 'anon-studio-partial-downloads';

function safeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_');
}

interface SyncAccessHandleLike {
  truncate: (size: number) => void;
  write: (buf: Uint8Array, opts?: { at?: number }) => number;
  flush: () => void;
  close: () => void;
}

interface FlexibleFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
  createWritable?: (opts?: { keepExistingData?: boolean }) => Promise<{
    seek: (pos: number) => Promise<void>;
    truncate: (size: number) => Promise<void>;
    write: (data: BlobPart) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

/**
 * OPFS-backed partial file store (persists across hotspot drops and page reloads!).
 */
export function createOpfsPartialStore(): PartialFileStore {
  const getDir = async () => {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR, { create: true });
  };

  const partName = (key: string) => `${safeKey(key)}.part`;
  const metaName = (key: string) => `${safeKey(key)}.meta.json`;

  return {
    async getSize(key: string): Promise<number> {
      try {
        const dir = await getDir();
        const fh = await dir.getFileHandle(partName(key));
        const file = await fh.getFile();
        return file.size;
      } catch {
        return 0;
      }
    },

    async getMeta(key: string) {
      try {
        const dir = await getDir();
        const fh = await dir.getFileHandle(metaName(key));
        const file = await fh.getFile();
        return JSON.parse(await file.text()) as { totalBytes?: number; etag?: string };
      } catch {
        return null;
      }
    },

    async setMeta(key: string, meta) {
      const dir = await getDir();
      const fh = (await dir.getFileHandle(metaName(key), {
        create: true,
      })) as unknown as FlexibleFileHandle;
      const data = new TextEncoder().encode(JSON.stringify(meta));
      if (typeof fh.createSyncAccessHandle === 'function') {
        const handle = await fh.createSyncAccessHandle();
        try {
          handle.truncate(0);
          handle.write(data, { at: 0 });
          handle.flush();
        } finally {
          handle.close();
        }
      } else if (typeof fh.createWritable === 'function') {
        const w = await fh.createWritable();
        await w.write(data);
        await w.close();
      }
    },

    async writeAt(key: string, offset: number, chunk: Uint8Array) {
      const dir = await getDir();
      const fh = (await dir.getFileHandle(partName(key), {
        create: true,
      })) as unknown as FlexibleFileHandle;
      if (typeof fh.createSyncAccessHandle === 'function') {
        const handle = await fh.createSyncAccessHandle();
        try {
          handle.write(chunk, { at: offset });
          handle.flush();
        } finally {
          handle.close();
        }
      } else if (typeof fh.createWritable === 'function') {
        const w = await fh.createWritable({ keepExistingData: true });
        await w.seek(offset);
        await w.write(chunk as BlobPart);
        await w.close();
      }
    },

    async truncate(key: string, size: number) {
      try {
        const dir = await getDir();
        const fh = (await dir.getFileHandle(partName(key), {
          create: true,
        })) as unknown as FlexibleFileHandle;
        if (typeof fh.createSyncAccessHandle === 'function') {
          const handle = await fh.createSyncAccessHandle();
          try {
            handle.truncate(size);
            handle.flush();
          } finally {
            handle.close();
          }
        } else if (typeof fh.createWritable === 'function') {
          const w = await fh.createWritable({ keepExistingData: size > 0 });
          await w.truncate(size);
          await w.close();
        }
      } catch {
        // ignore if file doesn't exist
      }
    },

    async readBlob(key: string, mimeType: string): Promise<Blob> {
      const dir = await getDir();
      const fh = await dir.getFileHandle(partName(key));
      const file = await fh.getFile();
      const buf = await file.arrayBuffer();
      return new Blob([buf], { type: mimeType });
    },

    async remove(key: string) {
      try {
        const dir = await getDir();
        await dir.removeEntry(partName(key)).catch(() => {});
        await dir.removeEntry(metaName(key)).catch(() => {});
      } catch {
        // ignore
      }
    },

    async inspectAll(): Promise<PartialDownloadInfo> {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(OPFS_DIR);
        let bytesDownloaded = 0;
        let totalBytes = 0;
        let fileCount = 0;

        const iterable = dir as FileSystemDirectoryHandle & {
          values: () => AsyncIterable<FileSystemHandle>;
        };
        for await (const entry of iterable.values()) {
          if (entry.kind === 'file' && entry.name.endsWith('.part')) {
            const file = await (entry as FileSystemFileHandle).getFile();
            if (file.size > 0) {
              bytesDownloaded += file.size;
              fileCount += 1;
              const base = entry.name.slice(0, -'.part'.length);
              try {
                const mf = await dir.getFileHandle(`${base}.meta.json`);
                const parsed = JSON.parse(await (await mf.getFile()).text()) as {
                  totalBytes?: number;
                };
                totalBytes += parsed.totalBytes ?? file.size;
              } catch {
                totalBytes += file.size;
              }
            }
          }
        }
        return { bytesDownloaded, totalBytes, fileCount };
      } catch {
        return { bytesDownloaded: 0, totalBytes: 0, fileCount: 0 };
      }
    },

    async clearAll() {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(OPFS_DIR, { recursive: true });
      } catch {
        // ignore
      }
    },
  };
}

/**
 * In-memory fallback store (used if OPFS is unavailable or in unit tests).
 */
export function createMemoryPartialStore(): PartialFileStore {
  const files = new Map<string, Uint8Array>();
  const metas = new Map<string, { totalBytes?: number; etag?: string }>();

  return {
    async getSize(key) {
      return files.get(key)?.byteLength ?? 0;
    },
    async getMeta(key) {
      return metas.get(key) ?? null;
    },
    async setMeta(key, meta) {
      metas.set(key, meta);
    },
    async writeAt(key, offset, chunk) {
      const existing = files.get(key) ?? new Uint8Array(0);
      const nextLen = Math.max(existing.byteLength, offset + chunk.byteLength);
      const merged = new Uint8Array(nextLen);
      merged.set(existing, 0);
      merged.set(chunk, offset);
      files.set(key, merged);
    },
    async truncate(key, size) {
      const existing = files.get(key);
      if (!existing || size === 0) {
        files.set(key, new Uint8Array(0));
      } else {
        files.set(key, existing.slice(0, size));
      }
    },
    async readBlob(key, mimeType) {
      const data = files.get(key) ?? new Uint8Array(0);
      return new Blob([data as BlobPart], { type: mimeType });
    },
    async remove(key) {
      files.delete(key);
      metas.delete(key);
    },
    async inspectAll() {
      let bytesDownloaded = 0;
      let totalBytes = 0;
      let fileCount = 0;
      for (const [key, buf] of files) {
        if (buf.byteLength > 0) {
          bytesDownloaded += buf.byteLength;
          totalBytes += metas.get(key)?.totalBytes ?? buf.byteLength;
          fileCount += 1;
        }
      }
      return { bytesDownloaded, totalBytes, fileCount };
    },
    async clearAll() {
      files.clear();
      metas.clear();
    },
  };
}

export function getBestPartialStore(): PartialFileStore {
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.getDirectory === 'function'
  ) {
    return createOpfsPartialStore();
  }
  return createMemoryPartialStore();
}

export function parseContentRange(header: string | null): {
  start?: number;
  end?: number;
  total?: number;
} {
  if (!header) return {};
  // e.g. "bytes 100-999/1000" or "bytes */1000"
  const full = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (full) {
    return {
      start: Number(full[1]),
      end: Number(full[2]),
      total: full[3] === '*' ? undefined : Number(full[3]),
    };
  }
  const star = /^bytes\s+\*\/(\d+)$/i.exec(header.trim());
  if (star) {
    return { total: Number(star[1]) };
  }
  return {};
}

export interface ResumableDownloadOptions {
  url: string;
  storageKey: string;
  mimeType?: string;
  store: PartialFileStore;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onProgress?: (info: {
    loaded: number;
    total: number;
    resumedFromBytes: number;
    retryingAttempt?: number;
  }) => void;
}

/**
 * Download a file with HTTP Range resume support.
 * Persists received bytes incrementally to `store` (OPFS) so interrupted downloads
 * resume cleanly from the last written byte after hotspot/network drops.
 */
export async function downloadFileResumable(opts: ResumableDownloadOptions): Promise<Blob> {
  const fetchFn = opts.fetchFn ?? fetch;
  const mimeType = opts.mimeType ?? 'application/octet-stream';
  const maxRetries = opts.maxRetries ?? 3;
  const retryBaseDelayMs = opts.retryBaseDelayMs ?? 1200;

  let attempt = 0;

  while (true) {
    if (opts.signal?.aborted) {
      throw new DOMException('Download paused/cancelled by user.', 'AbortError');
    }

    let offset = await opts.store.getSize(opts.storageKey);
    const meta = await opts.store.getMeta(opts.storageKey);
    const resumedFromBytes = offset;

    // Already completely downloaded in partial store?
    if (meta?.totalBytes && offset > 0 && offset === meta.totalBytes) {
      opts.onProgress?.({
        loaded: offset,
        total: meta.totalBytes,
        resumedFromBytes: offset,
      });
      return opts.store.readBlob(opts.storageKey, mimeType);
    }

    try {
      const headers: Record<string, string> = {};
      if (offset > 0) {
        headers['Range'] = `bytes=${offset}-`;
      }

      const response = await fetchFn(opts.url, {
        headers,
        signal: opts.signal,
      });

      if (response.status === 416) {
        const rangeInfo = parseContentRange(response.headers.get('content-range'));
        if (rangeInfo.total && offset >= rangeInfo.total) {
          return opts.store.readBlob(opts.storageKey, mimeType);
        }
        // Offset is invalid (e.g. file changed remotely); reset and restart cleanly
        await opts.store.truncate(opts.storageKey, 0);
        offset = 0;
        continue;
      }

      if (!response.ok && response.status !== 206) {
        throw new Error(`HTTP ${response.status} while downloading ${opts.storageKey}`);
      }

      let totalBytes = meta?.totalBytes ?? 0;

      if (response.status === 206) {
        const rangeInfo = parseContentRange(response.headers.get('content-range'));
        if (rangeInfo.start !== undefined && rangeInfo.start !== offset) {
          // Unexpected start offset; adjust
          offset = rangeInfo.start;
        }
        if (rangeInfo.total !== undefined) {
          totalBytes = rangeInfo.total;
        } else {
          const cl = Number(response.headers.get('content-length') || 0);
          if (cl > 0) totalBytes = offset + cl;
        }
      } else {
        // Server returned 200 OK (full body)
        if (offset > 0) {
          await opts.store.truncate(opts.storageKey, 0);
          offset = 0;
        }
        const cl = Number(response.headers.get('content-length') || 0);
        if (cl > 0) totalBytes = cl;
      }

      const etag = response.headers.get('etag') ?? undefined;
      if (totalBytes > 0) {
        await opts.store.setMeta(opts.storageKey, { totalBytes, etag });
      }

      opts.onProgress?.({
        loaded: offset,
        total: totalBytes || offset,
        resumedFromBytes,
      });

      const reader = response.body?.getReader();
      if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer());
        await opts.store.writeAt(opts.storageKey, offset, buf);
        offset += buf.byteLength;
        opts.onProgress?.({
          loaded: offset,
          total: totalBytes || offset,
          resumedFromBytes,
        });
        return opts.store.readBlob(opts.storageKey, mimeType);
      }

      // Batch small network chunks into ~1 MB writes for fast OPFS flushing
      const FLUSH_THRESHOLD = 1024 * 1024;
      const pendingChunks: Uint8Array[] = [];
      let pendingBytes = 0;
      let lastReportTime = 0;

      const flushPending = async () => {
        if (pendingBytes === 0) return;
        const combined = new Uint8Array(pendingBytes);
        let pos = 0;
        for (const c of pendingChunks) {
          combined.set(c, pos);
          pos += c.byteLength;
        }
        await opts.store.writeAt(opts.storageKey, offset, combined);
        offset += pendingBytes;
        pendingChunks.length = 0;
        pendingBytes = 0;
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            pendingChunks.push(value);
            pendingBytes += value.byteLength;

            if (pendingBytes >= FLUSH_THRESHOLD) {
              await flushPending();
            }

            const now = Date.now();
            if (now - lastReportTime > 120) {
              lastReportTime = now;
              opts.onProgress?.({
                loaded: offset + pendingBytes,
                total: totalBytes || offset + pendingBytes,
                resumedFromBytes,
              });
            }
          }
        }
        await flushPending();
      } catch (streamErr) {
        // Save whatever bytes we already received before throwing/retrying!
        await flushPending().catch(() => {});
        throw streamErr;
      }

      opts.onProgress?.({
        loaded: offset,
        total: totalBytes || offset,
        resumedFromBytes,
      });

      if (totalBytes > 0 && offset < totalBytes) {
        throw new Error(
          `Connection ended early at ${(offset / (1024 * 1024)).toFixed(1)} MB / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB.`
        );
      }

      return opts.store.readBlob(opts.storageKey, mimeType);
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new Error('Download paused. Progress is saved — click Resume to continue.');
      }

      attempt += 1;
      const savedNow = await opts.store.getSize(opts.storageKey);
      const totalNow = (await opts.store.getMeta(opts.storageKey))?.totalBytes ?? 0;

      if (attempt <= maxRetries) {
        opts.onProgress?.({
          loaded: savedNow,
          total: totalNow || savedNow,
          resumedFromBytes: savedNow,
          retryingAttempt: attempt,
        });
        await new Promise((r) => setTimeout(r, retryBaseDelayMs * attempt));
        continue;
      }

      const savedMb = (savedNow / (1024 * 1024)).toFixed(1);
      const totalMb = totalNow > 0 ? ` / ${(totalNow / (1024 * 1024)).toFixed(1)} MB` : '';
      const baseMsg = err instanceof Error ? err.message : String(err);
      if (savedNow > 0) {
        throw new Error(
          `${baseMsg} — Saved ${savedMb} MB${totalMb} locally. Click "Resume Download" when your connection is back.`
        );
      }
      throw new Error(`${baseMsg}. Check your connection and retry.`);
    }
  }
}

/**
 * Ensure all required files for a remote Hugging Face (or custom host) model exist in
 * `transformers-cache`, downloading any missing files resumably via HTTP Range + OPFS.
 */
export async function prefetchModelToCacheResumable(opts: {
  remoteHost: string;
  repoId: string;
  files: string[];
  signal?: AbortSignal;
  onFileProgress?: (info: {
    file: string;
    loaded: number;
    total: number;
    resumedFromBytes: number;
    retryingAttempt?: number;
  }) => void;
}): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open('transformers-cache');
  const store = getBestPartialStore();
  const host = opts.remoteHost.replace(/\/+$/, '');

  for (const relFile of opts.files) {
    const url = `${host}/${opts.repoId}/resolve/main/${relFile}`;

    // Skip if already committed in transformers-cache
    const existing = await cache.match(url);
    if (existing) {
      const cl = Number(existing.headers.get('content-length') || 0);
      opts.onFileProgress?.({
        file: relFile,
        loaded: cl,
        total: cl,
        resumedFromBytes: cl,
      });
      continue;
    }

    const mimeType = relFile.endsWith('.json')
      ? 'application/json'
      : 'application/octet-stream';
    const storageKey = `${opts.repoId}/${relFile}`;

    const blob = await downloadFileResumable({
      url,
      storageKey,
      mimeType,
      store,
      signal: opts.signal,
      onProgress: (p) => {
        opts.onFileProgress?.({
          file: relFile,
          loaded: p.loaded,
          total: p.total,
          resumedFromBytes: p.resumedFromBytes,
          retryingAttempt: p.retryingAttempt,
        });
      },
    });

    // Commit completed file directly into transformers-cache
    const response = new Response(blob, {
      status: 200,
      headers: {
        'content-type': mimeType,
        'content-length': String(blob.size),
      },
    });
    await cache.put(url, response);
    await store.remove(storageKey);
  }
}
