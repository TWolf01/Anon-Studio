import { useCallback, useEffect, useRef, useState } from 'react';
import {
  exportSanitizedImageBlob,
  normalizeImageMimeType,
} from '../core/image/canvasRenderer';
import {
  buildAllOcrTextFindings,
  buildBoxesForOcrWordIndices,
  buildOcrPiiFindings,
  buildOcrTextIndex,
  findOcrPhraseMatches,
  normalizeOcrTermForPropagation,
  type ReconstructedOcrText,
} from '../core/image/ocrPiiAligner';
import type {
  FaceDetection,
  ImageDocumentMeta,
  ImageFinding,
  ImageRect,
  ImageRedactionConfig,
  ImageRedactionStyle,
  ImageSampleInfo,
  ImageScanState,
  ImageViewMode,
  OcrWord,
} from '../core/image/types';
import { VisionWorkerClient } from '../core/image/visionWorkerClient';
import type { RawDetection } from '../core/types';

interface ImageEditableSnapshot {
  findings: ImageFinding[];
  config: ImageRedactionConfig;
}

interface UseImageAnonymizerOptions {
  nerModelReady: boolean;
  scanExternalText: (
    text: string
  ) => Promise<{ detections: RawDetection[]; usedMl: boolean }>;
}

const MAX_UNDO_HISTORY = 50;

function filterWordsInsideFaces(words: OcrWord[], faces: FaceDetection[]): OcrWord[] {
  if (faces.length === 0) return words;
  return words.filter((w) => {
    // Keep high-confidence text even if overlaid near a face (e.g. name banner)
    if (w.confidence >= 65) return true;
    const cx = w.bbox.x + w.bbox.width / 2;
    const cy = w.bbox.y + w.bbox.height / 2;
    const insideFace = faces.some(
      (f) =>
        cx >= f.bbox.x &&
        cx <= f.bbox.x + f.bbox.width &&
        cy >= f.bbox.y &&
        cy <= f.bbox.y + f.bbox.height
    );
    return !insideFace;
  });
}

function buildFaceFindings(faces: FaceDetection[]): ImageFinding[] {
  return faces.map((f, idx) => ({
    id: `img_face_${idx + 1}`,
    kind: 'face',
    label: faces.length > 1 ? `Face ${idx + 1}` : 'Face',
    rect: f.bbox,
    confidence: f.confidence,
    source: 'yunet',
    status: 'active',
  }));
}

export function useImageAnonymizerStore({
  nerModelReady,
  scanExternalText,
}: UseImageAnonymizerOptions) {
  const [sourceBitmap, setSourceBitmap] = useState<ImageBitmap | null>(null);
  const [meta, setMeta] = useState<ImageDocumentMeta | null>(null);
  const [viewMode, setViewMode] = useState<ImageViewMode>('redacted');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<ImageRedactionConfig>({
    globalStyle: 'blur',
    strength: 65,
    detectFaces: true,
    detectTextPii: true,
    redactAllText: false,
  });

  const [findings, setFindings] = useState<ImageFinding[]>([]);
  const [ocrIndex, setOcrIndex] = useState<ReconstructedOcrText>({ text: '', words: [] });
  const [ocrSearchQuery, setOcrSearchQuery] = useState<string>('');
  const [propagatePrompt, setPropagatePrompt] = useState<{
    term: string;
    remainingCount: number;
  } | null>(null);
  const [past, setPast] = useState<ImageEditableSnapshot[]>([]);
  const [future, setFuture] = useState<ImageEditableSnapshot[]>([]);

  const [scanState, setScanState] = useState<ImageScanState>({
    isScanning: false,
    stage: 'idle',
    stageMessage: '',
    progress: 0,
    usedNerMl: false,
    ocrWordCount: 0,
  });

  // Cached raw vision outputs for the currently loaded image so toggling
  // "Redact All Text" or upgrading with Local AI NER doesn't require re-running OCR!
  const cachedFacesRef = useRef<FaceDetection[]>([]);
  const cachedOcrWordsRef = useRef<OcrWord[]>([]);
  const cachedMlDetectionsRef = useRef<RawDetection[]>([]);
  const cachedUsedNerRef = useRef<boolean>(false);

  const visionClientRef = useRef<VisionWorkerClient | null>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);
  const metaRef = useRef<ImageDocumentMeta | null>(null);
  const configRef = useRef<ImageRedactionConfig>(config);
  const findingsRef = useRef<ImageFinding[]>(findings);
  const ocrIndexRef = useRef<ReconstructedOcrText>(ocrIndex);
  const scanSeqRef = useRef<number>(0);

  configRef.current = config;
  findingsRef.current = findings;
  ocrIndexRef.current = ocrIndex;
  metaRef.current = meta;

  const getVisionClient = useCallback(() => {
    if (!visionClientRef.current) {
      visionClientRef.current = new VisionWorkerClient();
    }
    return visionClientRef.current;
  }, []);

  useEffect(() => {
    return () => {
      void visionClientRef.current?.dispose();
      visionClientRef.current = null;
      bitmapRef.current?.close();
      bitmapRef.current = null;
    };
  }, []);

  const commitHistory = useCallback(
    (nextFindings: ImageFinding[], nextConfig: ImageRedactionConfig) => {
      setPast((prev) => [
        ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
        { findings: findingsRef.current, config: configRef.current },
      ]);
      setFuture([]);
      setFindings(nextFindings);
      setConfig(nextConfig);
    },
    []
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [
        { findings: findingsRef.current, config: configRef.current },
        ...f.slice(0, MAX_UNDO_HISTORY - 1),
      ]);
      setFindings(previous.findings);
      setConfig(previous.config);
      return prev.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setPast((p) => [
        ...p.slice(-(MAX_UNDO_HISTORY - 1)),
        { findings: findingsRef.current, config: configRef.current },
      ]);
      setFindings(next.findings);
      setConfig(next.config);
      return prev.slice(1);
    });
  }, []);

  const rebuildAutoFindings = useCallback(
    (
      nextConfig: ImageRedactionConfig,
      manualToKeep: ImageFinding[],
      imgWidth: number,
      imgHeight: number
    ): ImageFinding[] => {
      const next: ImageFinding[] = [];
      if (nextConfig.detectFaces) {
        next.push(...buildFaceFindings(cachedFacesRef.current));
      }
      if (nextConfig.detectTextPii || nextConfig.redactAllText) {
        const filteredWords = filterWordsInsideFaces(
          cachedOcrWordsRef.current,
          cachedFacesRef.current
        );
        const ocrIndex = buildOcrTextIndex(filteredWords);
        if (nextConfig.redactAllText) {
          next.push(...buildAllOcrTextFindings(ocrIndex, imgWidth, imgHeight));
        } else {
          next.push(
            ...buildOcrPiiFindings(
              ocrIndex,
              cachedMlDetectionsRef.current,
              imgWidth,
              imgHeight
            )
          );
        }
      }
      next.push(...manualToKeep);
      return next;
    },
    []
  );

  const runScanOnBitmap = useCallback(
    async (
      bitmap: ImageBitmap,
      imgMeta: ImageDocumentMeta,
      activeConfig: ImageRedactionConfig,
      preserveManual: boolean
    ) => {
      const seq = ++scanSeqRef.current;
      const t0 = performance.now();
      const manualExisting = preserveManual
        ? findingsRef.current.filter((f) => f.kind === 'manual')
        : [];

      setScanState({
        isScanning: true,
        stage: activeConfig.detectFaces ? 'faces' : 'ocr',
        stageMessage: activeConfig.detectFaces
          ? 'Detecting faces with local YuNet…'
          : 'Running local EN/DE OCR…',
        progress: 10,
        usedNerMl: false,
        ocrWordCount: 0,
      });

      const client = getVisionClient();

      try {
        let faces: FaceDetection[] = [];
        if (activeConfig.detectFaces) {
          const faceRes = await client.detectFaces(bitmap, imgMeta.width, imgMeta.height);
          if (scanSeqRef.current !== seq) return;
          faces = faceRes.faces;
          cachedFacesRef.current = faces;
          // Show face detections immediately while OCR runs
          setFindings([...buildFaceFindings(faces), ...manualExisting]);
        } else {
          cachedFacesRef.current = [];
        }

        let words: OcrWord[] = [];
        let mlDetections: RawDetection[] = [];
        let usedNerMl = false;

        if (activeConfig.detectTextPii || activeConfig.redactAllText) {
          setScanState((prev) => ({
            ...prev,
            stage: 'ocr',
            stageMessage: 'Running local EN/DE OCR…',
            progress: 35,
          }));

          const ocrRes = await client.runOcr(
            bitmap,
            imgMeta.width,
            imgMeta.height,
            (p, status) => {
              if (scanSeqRef.current !== seq) return;
              const pct = Math.min(82, Math.round(35 + p * 47));
              setScanState((prev) => ({
                ...prev,
                stage: 'ocr',
                stageMessage:
                  status === 'recognizing text'
                    ? 'Recognizing EN/DE text locally…'
                    : `Local OCR: ${status}…`,
                progress: pct,
              }));
            }
          );

          if (scanSeqRef.current !== seq) return;
          words = ocrRes.words;
          cachedOcrWordsRef.current = words;

          const filteredWords = filterWordsInsideFaces(words, faces);
          const nextOcrIndex = buildOcrTextIndex(filteredWords);
          setOcrIndex(nextOcrIndex);

          if (!activeConfig.redactAllText && nextOcrIndex.text.trim().length > 0) {
            setScanState((prev) => ({
              ...prev,
              stage: 'pii',
              stageMessage: nerModelReady
                ? 'Classifying OCR text with Local AI + rules…'
                : 'Classifying OCR text with EN/DE rules…',
              progress: 88,
              ocrWordCount: filteredWords.length,
            }));

            const mlRes = await scanExternalText(nextOcrIndex.text);
            if (scanSeqRef.current !== seq) return;
            mlDetections = mlRes.detections;
            usedNerMl = mlRes.usedMl;
          }
        } else {
          cachedOcrWordsRef.current = [];
          setOcrIndex({ text: '', words: [] });
        }

        cachedMlDetectionsRef.current = mlDetections;
        cachedUsedNerRef.current = usedNerMl;

        const rebuilt = rebuildAutoFindings(
          activeConfig,
          manualExisting,
          imgMeta.width,
          imgMeta.height
        );

        setFindings(rebuilt);
        setSelectedFindingId(null);
        setScanState({
          isScanning: false,
          stage: 'done',
          stageMessage: 'Scan complete',
          progress: 100,
          lastScanMs: Math.round(performance.now() - t0),
          usedNerMl,
          ocrWordCount: words.length,
        });
      } catch (err) {
        if (scanSeqRef.current !== seq) return;
        setScanState({
          isScanning: false,
          stage: 'error',
          stageMessage: 'Scan failed',
          progress: 0,
          usedNerMl: false,
          ocrWordCount: 0,
          error: err instanceof Error ? err.message : 'Image scan failed.',
        });
      }
    },
    [getVisionClient, nerModelReady, rebuildAutoFindings, scanExternalText]
  );

  // If the user loads the Local AI NER model AFTER already scanning an image,
  // automatically upgrade OCR text classification using the cached OCR words!
  useEffect(() => {
    if (!nerModelReady) return;
    const currentMeta = metaRef.current;
    if (!currentMeta) return;
    if (cachedUsedNerRef.current) return;
    if (cachedOcrWordsRef.current.length === 0) return;
    if (configRef.current.redactAllText || !configRef.current.detectTextPii) return;

    const seq = scanSeqRef.current;
    const filteredWords = filterWordsInsideFaces(
      cachedOcrWordsRef.current,
      cachedFacesRef.current
    );
    const ocrIndex = buildOcrTextIndex(filteredWords);
    if (!ocrIndex.text.trim()) return;

    let cancelled = false;
    void (async () => {
      const mlRes = await scanExternalText(ocrIndex.text);
      if (cancelled || scanSeqRef.current !== seq || !mlRes.usedMl) return;
      cachedMlDetectionsRef.current = mlRes.detections;
      cachedUsedNerRef.current = true;
      const manualExisting = findingsRef.current.filter((f) => f.kind === 'manual');
      const rebuilt = rebuildAutoFindings(
        configRef.current,
        manualExisting,
        currentMeta.width,
        currentMeta.height
      );
      setFindings(rebuilt);
      setScanState((prev) => ({ ...prev, usedNerMl: true }));
    })();

    return () => {
      cancelled = true;
    };
  }, [nerModelReady, rebuildAutoFindings, scanExternalText]);

  const loadBlobAsImage = useCallback(
    async (blob: Blob, filename: string, rawMimeType?: string) => {
      setNotice(null);
      const mimeType = normalizeImageMimeType(rawMimeType || blob.type, filename);
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch {
        bitmap = await createImageBitmap(blob);
      }

      bitmapRef.current?.close();
      bitmapRef.current = bitmap;

      const nextMeta: ImageDocumentMeta = {
        filename,
        mimeType,
        width: bitmap.width,
        height: bitmap.height,
        fileSizeBytes: blob.size,
      };

      cachedFacesRef.current = [];
      cachedOcrWordsRef.current = [];
      cachedMlDetectionsRef.current = [];
      cachedUsedNerRef.current = false;

      setSourceBitmap(bitmap);
      setMeta(nextMeta);
      setFindings([]);
      setOcrIndex({ text: '', words: [] });
      setOcrSearchQuery('');
      setPropagatePrompt(null);
      setPast([]);
      setFuture([]);
      setSelectedFindingId(null);

      await runScanOnBitmap(bitmap, nextMeta, configRef.current, false);
    },
    [runScanOnBitmap]
  );

  const loadImageFile = useCallback(
    async (file: File) => {
      const supported = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (
        !supported.includes(file.type.toLowerCase()) &&
        !['png', 'jpg', 'jpeg', 'webp'].includes(ext)
      ) {
        setNotice('Unsupported image format. Please open a PNG, JPEG, or WebP image.');
        return;
      }
      await loadBlobAsImage(file, file.name, file.type);
    },
    [loadBlobAsImage]
  );

  const loadSampleImage = useCallback(
    async (sample: ImageSampleInfo) => {
      try {
        const resp = await fetch(sample.url);
        if (!resp.ok) {
          throw new Error(`Could not load sample image (${resp.status}).`);
        }
        const blob = await resp.blob();
        await loadBlobAsImage(blob, sample.filename, sample.mimeType);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'Failed to load sample image.');
      }
    },
    [loadBlobAsImage]
  );

  const clearImage = useCallback(() => {
    scanSeqRef.current += 1;
    bitmapRef.current?.close();
    bitmapRef.current = null;
    cachedFacesRef.current = [];
    cachedOcrWordsRef.current = [];
    cachedMlDetectionsRef.current = [];
    cachedUsedNerRef.current = false;
    setSourceBitmap(null);
    setMeta(null);
    setFindings([]);
    setOcrIndex({ text: '', words: [] });
    setOcrSearchQuery('');
    setPropagatePrompt(null);
    setPast([]);
    setFuture([]);
    setSelectedFindingId(null);
    setNotice(null);
    setScanState({
      isScanning: false,
      stage: 'idle',
      stageMessage: '',
      progress: 0,
      usedNerMl: false,
      ocrWordCount: 0,
    });
  }, []);

  const rescanImage = useCallback(async () => {
    if (!bitmapRef.current || !metaRef.current) return;
    await runScanOnBitmap(bitmapRef.current, metaRef.current, configRef.current, true);
  }, [runScanOnBitmap]);

  const setGlobalStyle = useCallback(
    (globalStyle: ImageRedactionStyle) => {
      commitHistory(findingsRef.current, { ...configRef.current, globalStyle });
    },
    [commitHistory]
  );

  const setStrength = useCallback((strength: number) => {
    setConfig((prev) => ({
      ...prev,
      strength: Math.min(100, Math.max(1, Math.round(strength))),
    }));
  }, []);

  const setDetectFaces = useCallback(
    (detectFaces: boolean) => {
      const nextConfig = { ...configRef.current, detectFaces };
      const currentMeta = metaRef.current;
      if (!currentMeta) {
        setConfig(nextConfig);
        return;
      }
      if (detectFaces && cachedFacesRef.current.length === 0 && bitmapRef.current) {
        setConfig(nextConfig);
        void runScanOnBitmap(bitmapRef.current, currentMeta, nextConfig, true);
        return;
      }
      const manual = findingsRef.current.filter((f) => f.kind === 'manual');
      const rebuilt = rebuildAutoFindings(
        nextConfig,
        manual,
        currentMeta.width,
        currentMeta.height
      );
      commitHistory(rebuilt, nextConfig);
    },
    [commitHistory, rebuildAutoFindings, runScanOnBitmap]
  );

  const setDetectTextPii = useCallback(
    (detectTextPii: boolean) => {
      const nextConfig = {
        ...configRef.current,
        detectTextPii,
        redactAllText: detectTextPii ? configRef.current.redactAllText : false,
      };
      const currentMeta = metaRef.current;
      if (!currentMeta) {
        setConfig(nextConfig);
        return;
      }
      if (detectTextPii && cachedOcrWordsRef.current.length === 0 && bitmapRef.current) {
        setConfig(nextConfig);
        void runScanOnBitmap(bitmapRef.current, currentMeta, nextConfig, true);
        return;
      }
      const manual = findingsRef.current.filter((f) => f.kind === 'manual');
      const rebuilt = rebuildAutoFindings(
        nextConfig,
        manual,
        currentMeta.width,
        currentMeta.height
      );
      commitHistory(rebuilt, nextConfig);
    },
    [commitHistory, rebuildAutoFindings, runScanOnBitmap]
  );

  const setRedactAllText = useCallback(
    (redactAllText: boolean) => {
      const nextConfig = {
        ...configRef.current,
        redactAllText,
        detectTextPii: redactAllText ? true : configRef.current.detectTextPii,
      };
      const currentMeta = metaRef.current;
      if (!currentMeta) {
        setConfig(nextConfig);
        return;
      }
      if (cachedOcrWordsRef.current.length === 0 && bitmapRef.current) {
        setConfig(nextConfig);
        void runScanOnBitmap(bitmapRef.current, currentMeta, nextConfig, true);
        return;
      }
      const manual = findingsRef.current.filter((f) => f.kind === 'manual');
      const rebuilt = rebuildAutoFindings(
        nextConfig,
        manual,
        currentMeta.width,
        currentMeta.height
      );
      commitHistory(rebuilt, nextConfig);
    },
    [commitHistory, rebuildAutoFindings, runScanOnBitmap]
  );

  const addManualRect = useCallback(
    (rect: ImageRect) => {
      if (rect.width < 6 || rect.height < 6) return;
      const id = `img_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const manualCount =
        findingsRef.current.filter((f) => f.kind === 'manual').length + 1;
      const finding: ImageFinding = {
        id,
        kind: 'manual',
        label: `Manual Box ${manualCount}`,
        rect,
        confidence: 1,
        source: 'manual',
        status: 'active',
      };
      commitHistory([...findingsRef.current, finding], configRef.current);
      setSelectedFindingId(id);
      setPropagatePrompt(null);
    },
    [commitHistory]
  );

  const redactOcrWordRange = useCallback(
    (startWordIndex: number, endWordIndex: number) => {
      const currentMeta = metaRef.current;
      const currentOcr = ocrIndexRef.current;
      if (!currentMeta || currentOcr.words.length === 0) return;

      const lo = Math.max(0, Math.min(startWordIndex, endWordIndex));
      const hi = Math.min(currentOcr.words.length - 1, Math.max(startWordIndex, endWordIndex));
      const indices: number[] = [];
      for (let i = lo; i <= hi; i++) indices.push(i);

      const boxes = buildBoxesForOcrWordIndices(
        currentOcr,
        indices,
        currentMeta.width,
        currentMeta.height
      );
      if (boxes.length === 0) return;

      const now = Date.now();
      const newFindings: ImageFinding[] = boxes.map((box, idx) => ({
        id: `img_manual_ocr_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        kind: 'manual',
        label: 'Manual Text',
        extractedText: box.text,
        rect: box.rect,
        confidence: 1,
        source: 'manual',
        status: 'active',
      }));

      const nextFindings = [...findingsRef.current, ...newFindings];
      commitHistory(nextFindings, configRef.current);
      setSelectedFindingId(newFindings[0].id);

      // Check if the same word/phrase appears unredacted elsewhere in the image
      const rawPhrase = boxes.map((b) => b.text).join(' ');
      const normalizedTerm = normalizeOcrTermForPropagation(rawPhrase);
      if (normalizedTerm.length >= 2) {
        const matches = findOcrPhraseMatches(
          currentOcr,
          normalizedTerm,
          currentMeta.width,
          currentMeta.height,
          nextFindings
        );
        const remaining = matches.filter((m) => !m.alreadyCovered).length;
        if (remaining > 0) {
          setPropagatePrompt({ term: normalizedTerm, remainingCount: remaining });
        } else {
          setPropagatePrompt(null);
        }
      } else {
        setPropagatePrompt(null);
      }
    },
    [commitHistory]
  );

  const redactOcrPhrase = useCallback(
    (rawQuery: string): number => {
      const currentMeta = metaRef.current;
      const currentOcr = ocrIndexRef.current;
      if (!currentMeta || currentOcr.words.length === 0) return 0;

      const matches = findOcrPhraseMatches(
        currentOcr,
        rawQuery,
        currentMeta.width,
        currentMeta.height,
        findingsRef.current
      );
      const unredacted = matches.filter((m) => !m.alreadyCovered);
      if (unredacted.length === 0) {
        setPropagatePrompt(null);
        return 0;
      }

      const now = Date.now();
      const newFindings: ImageFinding[] = unredacted.map((m, idx) => ({
        id: `img_manual_ocr_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        kind: 'manual',
        label: 'Manual Text',
        extractedText: m.text,
        rect: m.rect,
        confidence: 1,
        source: 'manual',
        status: 'active',
      }));

      commitHistory([...findingsRef.current, ...newFindings], configRef.current);
      setSelectedFindingId(newFindings[0].id);
      setPropagatePrompt(null);
      return newFindings.length;
    },
    [commitHistory]
  );

  const toggleFindingStatus = useCallback(
    (id: string) => {
      const next = findingsRef.current.map((f) =>
        f.id === id
          ? { ...f, status: f.status === 'active' ? ('dismissed' as const) : ('active' as const) }
          : f
      );
      commitHistory(next, configRef.current);
    },
    [commitHistory]
  );

  const setAllFindingsStatus = useCallback(
    (status: 'active' | 'dismissed') => {
      const next = findingsRef.current.map((f) => ({ ...f, status }));
      commitHistory(next, configRef.current);
    },
    [commitHistory]
  );

  const setFindingStyleOverride = useCallback(
    (id: string, styleOverride?: ImageRedactionStyle) => {
      const next = findingsRef.current.map((f) =>
        f.id === id ? { ...f, styleOverride } : f
      );
      commitHistory(next, configRef.current);
    },
    [commitHistory]
  );

  const deleteManualFinding = useCallback(
    (id: string) => {
      const next = findingsRef.current.filter((f) => f.id !== id);
      commitHistory(next, configRef.current);
      if (selectedFindingId === id) {
        setSelectedFindingId(null);
      }
    },
    [commitHistory, selectedFindingId]
  );

  const exportImage = useCallback(async () => {
    if (!bitmapRef.current || !metaRef.current) return;
    try {
      const { blob, filename } = await exportSanitizedImageBlob(
        bitmapRef.current,
        metaRef.current.width,
        metaRef.current.height,
        findingsRef.current,
        configRef.current,
        metaRef.current.mimeType
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to export image.');
    }
  }, []);

  return {
    sourceBitmap,
    meta,
    viewMode,
    setViewMode,
    config,
    findings,
    ocrIndex,
    ocrSearchQuery,
    setOcrSearchQuery,
    propagatePrompt,
    dismissPropagatePrompt: () => setPropagatePrompt(null),
    selectedFindingId,
    setSelectedFindingId,
    scanState,
    notice,
    clearNotice: () => setNotice(null),
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    loadImageFile,
    loadSampleImage,
    clearImage,
    rescanImage,
    setGlobalStyle,
    setStrength,
    setDetectFaces,
    setDetectTextPii,
    setRedactAllText,
    addManualRect,
    redactOcrWordRange,
    redactOcrPhrase,
    toggleFindingStatus,
    setAllFindingsStatus,
    setFindingStyleOverride,
    deleteManualFinding,
    exportImage,
  };
}
