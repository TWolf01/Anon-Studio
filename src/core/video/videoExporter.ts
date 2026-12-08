import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { renderRedactedImage } from '../image/canvasRenderer';
import { resamplePcm } from '../audio/wavEncoder';
import type {
  VideoConfig,
  VideoFaceTrack,
  VideoVisualFinding,
} from './types';
import { resolveActiveVideoBoxesAtTime } from './videoTracker';

export interface VideoExportOptions {
  sourceVideoUrl: string;
  width: number;
  height: number;
  durationSec: number;
  faceTracks: VideoFaceTrack[];
  ocrFindings: VideoVisualFinding[];
  manualBoxes: VideoVisualFinding[];
  config: VideoConfig;
  audioPcm: Float32Array | null;
  audioSampleRate: number;
  onProgress?: (pct: number, status: string) => void;
  signal?: AbortSignal;
}

export interface VideoExportResult {
  blob: Blob;
  extension: 'mp4' | 'webm';
  mimeType: string;
  encoderUsed: 'webcodecs-mp4' | 'mediarecorder-webm';
  width: number;
  height: number;
}

/**
 * Compute even pixel dimensions (required by H.264/WebCodecs), optionally capping at 720p.
 */
export function computeEvenExportDimensions(
  width: number,
  height: number,
  cap720p: boolean
): { width: number; height: number } {
  let w = Math.max(2, Math.round(width));
  let h = Math.max(2, Math.round(height));

  if (cap720p) {
    const maxLong = 1280;
    const maxShort = 720;
    const longSide = Math.max(w, h);
    const shortSide = Math.min(w, h);
    const scale = Math.min(1, maxLong / longSide, maxShort / shortSide);
    w = Math.max(2, Math.round(w * scale));
    h = Math.max(2, Math.round(h * scale));
  }

  // Round to nearest even integer >= 2
  w = Math.max(2, w - (w % 2));
  h = Math.max(2, h - (h % 2));
  return { width: w, height: h };
}

async function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const target = Math.max(0, Math.min(video.duration || timeSec, timeSec));
  if (Math.abs(video.currentTime - target) < 0.002 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Failed to seek video frame during export.'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.currentTime = target;
  });
}

async function loadDetachedVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not load source video for export.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.load();
  });
  return video;
}

async function pickSupportedVideoCodec(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<{ webCodec: string; muxerCodec: 'avc' | 'vp9' } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const candidates: Array<{ webCodec: string; muxerCodec: 'avc' | 'vp9' }> = [
    { webCodec: 'avc1.42001f', muxerCodec: 'avc' },
    { webCodec: 'avc1.4d0028', muxerCodec: 'avc' },
    { webCodec: 'avc1.640028', muxerCodec: 'avc' },
    { webCodec: 'vp09.00.10.08', muxerCodec: 'vp9' },
  ];

  for (const cand of candidates) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec: cand.webCodec,
        width,
        height,
        bitrate,
        framerate: fps,
      });
      if (sup.supported) return cand;
    } catch {
      // try next codec
    }
  }
  return null;
}

async function pickSupportedAudioCodec(
  sampleRate: number
): Promise<{ webCodec: string; muxerCodec: 'aac' | 'opus'; targetRate: number } | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return null;
  }

  const candidates: Array<{
    webCodec: string;
    muxerCodec: 'aac' | 'opus';
    targetRate: number;
  }> = [
    { webCodec: 'mp4a.40.2', muxerCodec: 'aac', targetRate: sampleRate >= 44100 ? 44100 : 48000 },
    { webCodec: 'opus', muxerCodec: 'opus', targetRate: 48000 },
  ];

  for (const cand of candidates) {
    try {
      const sup = await AudioEncoder.isConfigSupported({
        codec: cand.webCodec,
        numberOfChannels: 1,
        sampleRate: cand.targetRate,
        bitrate: 128_000,
      });
      if (sup.supported) return cand;
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Primary fast offline WebCodecs + mp4-muxer export -> clean metadata-free MP4.
 */
async function exportMp4WebCodecs(opts: VideoExportOptions): Promise<VideoExportResult | null> {
  const { width, height } = computeEvenExportDimensions(
    opts.width,
    opts.height,
    opts.config.capExport720p
  );
  const fps = 24;
  const bitrate = Math.min(6_000_000, Math.max(1_200_000, Math.round(width * height * 3.5)));

  const videoCodec = await pickSupportedVideoCodec(width, height, fps, bitrate);
  if (!videoCodec) return null;

  const includeAudio = opts.config.audioMode !== 'mute' && opts.audioPcm && opts.audioPcm.length > 0;
  const audioCodec = includeAudio ? await pickSupportedAudioCodec(opts.audioSampleRate) : null;

  // If audio was requested but AudioEncoder cannot encode AAC/Opus, fall back to MediaRecorder WebM
  if (includeAudio && !audioCodec) {
    return null;
  }

  const video = await loadDetachedVideo(opts.sourceVideoUrl);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: 'in-memory',
    video: {
      codec: videoCodec.muxerCodec,
      width,
      height,
    },
    ...(audioCodec
      ? {
          audio: {
            codec: audioCodec.muxerCodec,
            numberOfChannels: 1,
            sampleRate: audioCodec.targetRate,
          },
        }
      : {}),
  });

  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: videoCodec.webCodec,
    width,
    height,
    bitrate,
    framerate: fps,
  });

  let audioEncoder: AudioEncoder | null = null;
  if (audioCodec) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => {
        encodeError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: audioCodec.webCodec,
      numberOfChannels: 1,
      sampleRate: audioCodec.targetRate,
      bitrate: 128_000,
    });
  }

  // Offscreen canvas for scaled frame rendering
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = opts.width;
  sourceCanvas.height = opts.height;
  const sourceCtx = sourceCanvas.getContext('2d');

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');

  if (!sourceCtx || !outCtx) {
    throw new Error('Could not initialize canvas contexts for MP4 export.');
  }

  const frameDurationUs = Math.round(1_000_000 / fps);
  const totalFrames = Math.max(1, Math.ceil(opts.durationSec * fps));

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        throw new Error('Video export cancelled.');
      }
      if (encodeError) throw encodeError;

      const timeSec = Math.min(opts.durationSec, i / fps);
      await seekVideoTo(video, timeSec);

      const activeBoxes = resolveActiveVideoBoxesAtTime(
        timeSec,
        opts.faceTracks,
        opts.ocrFindings,
        opts.manualBoxes,
        opts.config
      );

      renderRedactedImage(sourceCtx, video, opts.width, opts.height, activeBoxes, {
        globalStyle: opts.config.globalStyle,
        strength: opts.config.strength,
        detectFaces: opts.config.detectFaces,
        detectTextPii: opts.config.detectTextPii,
        redactAllText: opts.config.redactAllText,
      });

      outCtx.drawImage(sourceCanvas, 0, 0, opts.width, opts.height, 0, 0, width, height);

      const frame = new VideoFrame(outCanvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      // Backpressure so browser encoder queue stays bounded
      if (videoEncoder.encodeQueueSize > 8) {
        await videoEncoder.flush();
      }

      if (i % 4 === 0 || i === totalFrames - 1) {
        const pct = Math.round(((i + 1) / totalFrames) * (audioEncoder ? 85 : 96));
        opts.onProgress?.(pct, `Encoding MP4 frame ${i + 1}/${totalFrames}…`);
      }
    }

    await videoEncoder.flush();
    videoEncoder.close();

    // Encode anonymized audio track
    if (audioEncoder && audioCodec && opts.audioPcm) {
      opts.onProgress?.(88, 'Encoding anonymized audio track…');
      const resampled = resamplePcm(opts.audioPcm, opts.audioSampleRate, audioCodec.targetRate);
      const chunkFrames = 1024;
      let sampleOffset = 0;

      while (sampleOffset < resampled.length) {
        if (encodeError) throw encodeError;
        const len = Math.min(chunkFrames, resampled.length - sampleOffset);
        const slice = resampled.slice(sampleOffset, sampleOffset + len);
        const timestampUs = Math.round((sampleOffset / audioCodec.targetRate) * 1_000_000);
        const audioData = new AudioData({
          format: 'f32',
          sampleRate: audioCodec.targetRate,
          numberOfFrames: len,
          numberOfChannels: 1,
          timestamp: timestampUs,
          data: slice,
        });
        audioEncoder.encode(audioData);
        audioData.close();
        sampleOffset += len;
      }

      await audioEncoder.flush();
      audioEncoder.close();
    }

    if (encodeError) throw encodeError;

    opts.onProgress?.(98, 'Finalizing metadata-free MP4…');
    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    opts.onProgress?.(100, 'Export complete');

    return {
      blob,
      extension: 'mp4',
      mimeType: 'video/mp4',
      encoderUsed: 'webcodecs-mp4',
      width,
      height,
    };
  } finally {
    video.pause();
    video.src = '';
    video.load();
  }
}

/**
 * Automatic fallback using MediaRecorder (WebM) when WebCodecs H.264/AAC is unavailable.
 */
async function exportWebmMediaRecorder(opts: VideoExportOptions): Promise<VideoExportResult> {
  const { width, height } = computeEvenExportDimensions(
    opts.width,
    opts.height,
    opts.config.capExport720p
  );
  const video = await loadDetachedVideo(opts.sourceVideoUrl);

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = opts.width;
  sourceCanvas.height = opts.height;
  const sourceCtx = sourceCanvas.getContext('2d');

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');
  if (!sourceCtx || !outCtx) {
    throw new Error('Could not initialize canvas for WebM fallback export.');
  }

  const canvasStream = outCanvas.captureStream(24);
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;

  if (opts.config.audioMode !== 'mute' && opts.audioPcm && opts.audioPcm.length > 0) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioCtx();
    const audioBuf = audioCtx.createBuffer(1, opts.audioPcm.length, opts.audioSampleRate);
    audioBuf.copyToChannel(new Float32Array(opts.audioPcm), 0);
    const dest = audioCtx.createMediaStreamDestination();
    audioSource = audioCtx.createBufferSource();
    audioSource.buffer = audioBuf;
    audioSource.connect(dest);
    combinedTracks.push(...dest.stream.getAudioTracks());
  }

  const combinedStream = new MediaStream(combinedTracks);
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType =
    mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ??
    'video/webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: 2_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed during WebM export.'));
  });

  try {
    video.currentTime = 0;
    recorder.start(250);
    if (audioSource && audioCtx) {
      await audioCtx.resume();
      audioSource.start(0);
    }
    await video.play();

    await new Promise<void>((resolve) => {
      let raf = 0;
      const drawLoop = () => {
        if (opts.signal?.aborted || video.ended || video.currentTime >= opts.durationSec - 0.03) {
          cancelAnimationFrame(raf);
          resolve();
          return;
        }
        const t = video.currentTime;
        const boxes = resolveActiveVideoBoxesAtTime(
          t,
          opts.faceTracks,
          opts.ocrFindings,
          opts.manualBoxes,
          opts.config
        );
        renderRedactedImage(sourceCtx, video, opts.width, opts.height, boxes, {
          globalStyle: opts.config.globalStyle,
          strength: opts.config.strength,
          detectFaces: opts.config.detectFaces,
          detectTextPii: opts.config.detectTextPii,
          redactAllText: opts.config.redactAllText,
        });
        outCtx.drawImage(sourceCanvas, 0, 0, opts.width, opts.height, 0, 0, width, height);
        const pct = Math.min(98, Math.round((t / Math.max(0.1, opts.durationSec)) * 100));
        opts.onProgress?.(pct, `Recording WebM fallback (${pct}%)…`);
        raf = requestAnimationFrame(drawLoop);
      };
      raf = requestAnimationFrame(drawLoop);
    });

    video.pause();
    audioSource?.stop();
    recorder.stop();
    const blob = await stoppedPromise;
    opts.onProgress?.(100, 'Export complete');

    return {
      blob,
      extension: 'webm',
      mimeType,
      encoderUsed: 'mediarecorder-webm',
      width,
      height,
    };
  } finally {
    video.pause();
    video.src = '';
    video.load();
    await audioCtx?.close().catch(() => {});
  }
}

/**
 * Export metadata-stripped anonymized video: prefers fast offline WebCodecs MP4,
 * automatically falling back to MediaRecorder WebM if needed.
 */
export async function exportSanitizedVideo(
  opts: VideoExportOptions
): Promise<VideoExportResult> {
  try {
    const mp4 = await exportMp4WebCodecs(opts);
    if (mp4) return mp4;
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    // Gracefully fall back to MediaRecorder WebM if WebCodecs fails at runtime
  }
  return exportWebmMediaRecorder(opts);
}
