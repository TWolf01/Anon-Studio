import { describe, expect, it } from 'vitest';
import {
  createMemoryPartialStore,
  downloadFileResumable,
  parseContentRange,
} from '../src/core/ml/resumableDownload';

describe('resumableDownload', () => {
  it('parses Content-Range headers accurately', () => {
    expect(parseContentRange('bytes 100-199/500')).toEqual({
      start: 100,
      end: 199,
      total: 500,
    });
    expect(parseContentRange('bytes */500')).toEqual({ total: 500 });
  });

  it('saves partial bytes on connection drop and resumes via HTTP Range (206) without redownloading', async () => {
    const payload = new Uint8Array(100);
    for (let i = 0; i < 100; i++) payload[i] = i;

    const store = createMemoryPartialStore();
    const requestedRanges: Array<string | null> = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      const headers = new Headers(init?.headers);
      const rangeHeader = headers.get('Range');
      requestedRanges.push(rangeHeader);

      if (callCount === 1) {
        // First request: deliver first 40 bytes then drop connection!
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(payload.slice(0, 40));
            } else {
              controller.error(new TypeError('Failed to fetch (hotspot dropped)'));
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': '100' },
        });
      }

      // Second request must ask for bytes=40-
      expect(rangeHeader).toBe('bytes=40-');
      return new Response(payload.slice(40), {
        status: 206,
        headers: {
          'content-length': '60',
          'content-range': 'bytes 40-99/100',
        },
      });
    };

    // First call with maxRetries=0 simulates total hotspot loss -> persists 40 bytes
    await expect(
      downloadFileResumable({
        url: 'https://example.test/model.onnx',
        storageKey: 'model.onnx',
        store,
        fetchFn: mockFetch,
        maxRetries: 0,
      })
    ).rejects.toThrow(/Saved/);

    expect(await store.getSize('model.onnx')).toBe(40);

    // User clicks "Resume Download" -> resumes from byte 40 and gets exact full 100 bytes!
    const blob = await downloadFileResumable({
      url: 'https://example.test/model.onnx',
      storageKey: 'model.onnx',
      store,
      fetchFn: mockFetch,
      maxRetries: 0,
    });

    const out = new Uint8Array(await blob.arrayBuffer());
    expect(out).toEqual(payload);
    expect(requestedRanges).toEqual([null, 'bytes=40-']);
  });

  it('auto-retries transient network drop and resumes from saved offset', async () => {
    const payload = new Uint8Array(64).fill(7);
    const store = createMemoryPartialStore();
    let calls = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      calls += 1;
      const range = new Headers(init?.headers).get('Range');
      if (calls === 1) {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(payload.slice(0, 24));
            } else {
              controller.error(new Error('network reset'));
            }
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-length': '64' } });
      }
      expect(range).toBe('bytes=24-');
      return new Response(payload.slice(24), {
        status: 206,
        headers: { 'content-length': '40', 'content-range': 'bytes 24-63/64' },
      });
    };

    const blob = await downloadFileResumable({
      url: 'https://example.test/m.onnx',
      storageKey: 'm.onnx',
      store,
      fetchFn: mockFetch,
      maxRetries: 2,
      retryBaseDelayMs: 5,
    });

    expect(calls).toBe(2);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);
  });
});
