import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderAnonymization } from '../core/anonymizer';
import { createDefaultCategorySettings } from '../core/categories';
import {
  buildEntitiesForFindings,
  mergeEntities,
  normalizeLookupKey,
  splitFindingToNewEntity,
} from '../core/entities';
import {
  clampSpanToStructuredValue,
  detectStructuredFieldHints,
  packStructuredValuesForScanning,
  parseStructuredDocument,
  validateStructuredOutput,
  type ParsedStructuredDocument,
  type StructuredFormat,
} from '../core/formats';
import { buildMappingKey } from '../core/mappingCrypto';
import { mergeDetections } from '../core/mergeFindings';
import {
  DEFAULT_MODEL_PACK,
  type BackendPreference,
  type CacheStatus,
  type ComputeBackend,
  type ModelLoadProgress,
} from '../core/ml/modelConfig';
import { NerWorkerClient, WorkerCallError } from '../core/ml/nerWorkerClient';
import { generatePseudonym, generateRandomDateShift, generateSeed } from '../core/pseudonyms';
import { runRuleDetectors } from '../core/rules';
import { DEMO_SAMPLES } from '../core/samples';
import type {
  AnonymizationConfig,
  AnonymizationMode,
  Entity,
  Finding,
  PiiCategory,
  PseudonymMappingKey,
  RawDetection,
} from '../core/types';

export type WorkspaceViewMode = 'edit' | 'review' | 'preview' | 'split';

interface EditableSnapshot {
  findings: Finding[];
  entities: Entity[];
  config: AnonymizationConfig;
}

export interface ModelState {
  status: 'unloaded' | 'loading' | 'ready' | 'error';
  backend?: ComputeBackend;
  dtype?: string;
  loadTimeMs?: number;
  webgpuAvailable?: boolean;
  source?: 'local' | 'cache' | 'remote';
  fallbackReason?: string;
  progress?: ModelLoadProgress;
  error?: string;
  preference: BackendPreference;
  customHost: string;
  cache: CacheStatus;
}

export interface ScanState {
  isScanning: boolean;
  completedChunks: number;
  totalChunks: number;
  lastScanMs?: number;
  usedMl: boolean;
  isStale: boolean;
  error?: string;
}

const MAX_UNDO_HISTORY = 50;

function runRulesForDocument(text: string, docInfo: ParsedStructuredDocument): RawDetection[] {
  if (docInfo.format === 'plain') {
    return runRuleDetectors(text);
  }
  const { packedText, projectDetection } = packStructuredValuesForScanning(docInfo.valueSpans);
  const packedRules = runRuleDetectors(packedText)
    .map((d) => projectDetection(d, text))
    .filter((d): d is RawDetection => d !== null);
  const fieldHints = detectStructuredFieldHints(text, docInfo);
  return [...packedRules, ...fieldHints];
}

function defaultEditedFilenameForFormat(format: StructuredFormat): string {
  switch (format) {
    case 'json':
      return 'edited-data.json';
    case 'xml':
      return 'edited-data.xml';
    case 'yaml':
      return 'edited-data.yaml';
    case 'csv':
      return 'edited-data.csv';
    default:
      return 'edited-note.txt';
  }
}

export function useAnonymizerStore() {
  const initialSeed = useMemo(() => generateSeed(), []);
  const initialDateShift = useMemo(() => generateRandomDateShift(initialSeed), [initialSeed]);

  const [sourceText, setSourceText] = useState<string>(DEMO_SAMPLES[0].content);
  const [filename, setFilename] = useState<string>(DEMO_SAMPLES[0].filename);
  const [assetId, setAssetId] = useState<string>('doc_initial');
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('review');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const structuredDoc = useMemo(
    () => parseStructuredDocument(sourceText, filename),
    [filename, sourceText]
  );
  const activeFormat = structuredDoc.format;

  const [seed, setSeed] = useState<number>(initialSeed);
  const [activeMappingKey, setActiveMappingKey] = useState<PseudonymMappingKey | null>(null);
  const [reuseSessionKey, setReuseSessionKey] = useState<boolean>(true);

  const [config, setConfig] = useState<AnonymizationConfig>(() => ({
    globalMode: 'pseudonymize',
    dateShiftDays: initialDateShift,
    numberedLabels: false,
    categorySettings: createDefaultCategorySettings(),
  }));

  const [findings, setFindings] = useState<Finding[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);

  // Undo / Redo stacks
  const [past, setPast] = useState<EditableSnapshot[]>([]);
  const [future, setFuture] = useState<EditableSnapshot[]>([]);

  const [scanState, setScanState] = useState<ScanState>({
    isScanning: false,
    completedChunks: 0,
    totalChunks: 0,
    usedMl: false,
    isStale: false,
  });

  const [modelState, setModelState] = useState<ModelState>({
    status: 'unloaded',
    preference: 'auto',
    customHost: '',
    cache: {
      supported: true,
      cachedBytes: 0,
      fileCount: 0,
      hasModelWeights: false,
      hasLocalBundledModel: false,
      partial: { bytesDownloaded: 0, totalBytes: 0, fileCount: 0 },
    },
  });

  const workerRef = useRef<NerWorkerClient | null>(null);
  const modelReadyRef = useRef(false);
  const docSeqRef = useRef(0);
  const getWorker = useCallback(() => {
    if (!workerRef.current) {
      workerRef.current = new NerWorkerClient();
    }
    return workerRef.current;
  }, []);

  // Inspect cache on mount; if local/cached AI weights are already present
  // (0 external network bytes), auto-load the Local AI model in the background
  // so both Text and Image modes detect untitled names and locations automatically.
  useEffect(() => {
    let cancelled = false;
    const client = getWorker();
    client
      .checkCache()
      .then((cache) => {
        if (cancelled) return;
        setModelState((prev) => ({ ...prev, cache }));
        if (cache.hasLocalBundledModel || cache.hasModelWeights) {
          setModelState((prev) => ({
            ...prev,
            status: 'loading',
            error: undefined,
            progress: { status: 'initiate', progress: 0 },
          }));
          void client
            .loadModel(DEFAULT_MODEL_PACK.repoId, 'auto', '', (progress) => {
              if (!cancelled) {
                setModelState((prev) => ({ ...prev, progress }));
              }
            })
            .then(async (ready) => {
              if (cancelled) return;
              const updatedCache = await client.checkCache().catch(() => cache);
              if (cancelled) return;
              modelReadyRef.current = true;
              setModelState((prev) => ({
                ...prev,
                status: 'ready',
                backend: ready.backend,
                dtype: ready.dtype,
                loadTimeMs: ready.loadTimeMs,
                webgpuAvailable: ready.webgpuAvailable,
                source: ready.source,
                fallbackReason: ready.fallbackReason,
                progress: { status: 'ready', progress: 100 },
                cache: updatedCache,
              }));
            })
            .catch(() => {
              if (cancelled) return;
              // Silent fallback to rules-only if background auto-load fails
              setModelState((prev) => ({ ...prev, status: 'unloaded', progress: undefined }));
            });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, [getWorker]);

  // Run initial rule scan on the default sample so the workspace is immediately interactive
  const didInitRef = useRef(false);
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    const raw = runRuleDetectors(sourceText);
    const merged = mergeDetections(sourceText, assetId, raw, []);
    const clustered = buildEntitiesForFindings(merged, sourceText, initialSeed, null);
    setFindings(clustered.findings);
    setEntities(clustered.entities);
  }, [assetId, initialSeed, sourceText]);

  const commitHistory = useCallback(
    (nextFindings: Finding[], nextEntities: Entity[], nextConfig: AnonymizationConfig) => {
      setPast((prev) => [
        ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
        { findings, entities, config },
      ]);
      setFuture([]);
      setFindings(nextFindings);
      setEntities(nextEntities);
      setConfig(nextConfig);
    },
    [config, entities, findings]
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [{ findings, entities, config }, ...f.slice(0, MAX_UNDO_HISTORY - 1)]);
      setFindings(previous.findings);
      setEntities(previous.entities);
      setConfig(previous.config);
      return prev.slice(0, -1);
    });
  }, [config, entities, findings]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), { findings, entities, config }]);
      setFindings(next.findings);
      setEntities(next.entities);
      setConfig(next.config);
      return prev.slice(1);
    });
  }, [config, entities, findings]);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [redo, undo]);

  // Derived effective mapping key (combines any loaded key + current document entities)
  const currentMappingKey = useMemo(
    () => buildMappingKey(entities, config.dateShiftDays, seed, activeMappingKey),
    [activeMappingKey, config.dateShiftDays, entities, seed]
  );

  // Derived render output, segments & content-free receipt
  const rendered = useMemo(
    () =>
      renderAnonymization(sourceText, findings, entities, config, {
        structuredDoc,
      }),
    [config, entities, findings, sourceText, structuredDoc]
  );

  const isOutputStructurallyValid = useMemo(() => {
    if (structuredDoc.format === 'plain') return true;
    return validateStructuredOutput(rendered.outputText, structuredDoc);
  }, [rendered.outputText, structuredDoc]);

  // Scan document with rules + local ML model (if loaded)
  const scanDocument = useCallback(
    async (overrideText?: string, overrideAssetId?: string, preserveManual = true) => {
      const textToScan = overrideText ?? sourceText;
      const targetAssetId = overrideAssetId ?? assetId;
      const started = performance.now();

      const mlReady = modelReadyRef.current || modelState.status === 'ready';
      setScanState({
        isScanning: true,
        completedChunks: 0,
        totalChunks: 1,
        usedMl: mlReady,
        isStale: false,
        error: undefined,
      });

      try {
        const docStruct = parseStructuredDocument(textToScan, filename);
        const ruleDetections = runRulesForDocument(textToScan, docStruct);
        let mlDetections: RawDetection[] = [];
        let usedMl = false;

        if (mlReady) {
          if (docStruct.format !== 'plain') {
            const { packedText, projectDetection } = packStructuredValuesForScanning(
              docStruct.valueSpans
            );
            if (packedText.trim().length > 0) {
              const res = await getWorker().scanText(packedText, (completed, total) => {
                setScanState((prev) => ({
                  ...prev,
                  completedChunks: completed,
                  totalChunks: total,
                }));
              });
              mlDetections = res.detections
                .map((d) => projectDetection(d, textToScan))
                .filter((d): d is RawDetection => d !== null);
            }
          } else {
            const res = await getWorker().scanText(textToScan, (completed, total) => {
              setScanState((prev) => ({
                ...prev,
                completedChunks: completed,
                totalChunks: total,
              }));
            });
            mlDetections = res.detections;
          }
          usedMl = true;
        }

        const existingManual = preserveManual
          ? findings.filter((f) => f.source === 'manual')
          : [];

        const merged = mergeDetections(
          textToScan,
          targetAssetId,
          [...ruleDetections, ...mlDetections],
          existingManual
        );

        // Reuse active mapping key if present
        const keyToApply = activeMappingKey;
        const clustered = buildEntitiesForFindings(merged, textToScan, seed, keyToApply);

        setFindings(clustered.findings);
        setEntities(clustered.entities);
        setPast([]);
        setFuture([]);
        setSelectedFindingId(null);

        setScanState({
          isScanning: false,
          completedChunks: 1,
          totalChunks: 1,
          lastScanMs: Math.round(performance.now() - started),
          usedMl,
          isStale: false,
        });

        if (viewMode === 'edit' && textToScan.trim().length > 0) {
          setViewMode('review');
        }
      } catch (err) {
        setScanState((prev) => ({
          ...prev,
          isScanning: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [
      activeMappingKey,
      assetId,
      findings,
      getWorker,
      modelState.status,
      seed,
      sourceText,
      viewMode,
    ]
  );

  const cancelScan = useCallback(() => {
    getWorker().cancelScan();
    setScanState((prev) => ({ ...prev, isScanning: false }));
  }, [getWorker]);

  // Load new text document (file upload or sample), optionally carrying over session pseudonym key
  const loadDocument = useCallback(
    async (newText: string, newFilename: string) => {
      const mySeq = ++docSeqRef.current;
      const nextAssetId = `doc_${Date.now().toString(36)}`;

      // Carry over current entities into session mapping key if reuseSessionKey is enabled
      let carriedKey = activeMappingKey;
      let nextSeed = seed;
      let nextShift = config.dateShiftDays;

      if (reuseSessionKey && entities.length > 0) {
        carriedKey = buildMappingKey(entities, config.dateShiftDays, seed, activeMappingKey);
        setActiveMappingKey(carriedKey);
      } else if (!reuseSessionKey) {
        carriedKey = null;
        setActiveMappingKey(null);
        nextSeed = generateSeed();
        nextShift = generateRandomDateShift(nextSeed);
        setSeed(nextSeed);
        setConfig((prev) => ({ ...prev, dateShiftDays: nextShift }));
      }

      const started = performance.now();

      // Immediately apply rule detections on the new text BEFORE awaiting async ML scan,
      // preventing any flash of stale highlight offsets from the previous document.
      const docStruct = parseStructuredDocument(newText, newFilename);
      const ruleDetections = runRulesForDocument(newText, docStruct);
      const initialMerged = mergeDetections(newText, nextAssetId, ruleDetections, []);
      const initialClustered = buildEntitiesForFindings(
        initialMerged,
        newText,
        nextSeed,
        carriedKey
      );

      setSourceText(newText);
      setFilename(newFilename);
      setAssetId(nextAssetId);
      setSelectedFindingId(null);
      setNotice(null);
      setFindings(initialClustered.findings);
      setEntities(initialClustered.entities);
      setPast([]);
      setFuture([]);
      setViewMode((prev) => {
        if (newText.trim().length === 0) return 'edit';
        return prev === 'edit' ? 'review' : prev;
      });

      const mlReady = modelReadyRef.current || modelState.status === 'ready';
      if (!mlReady || !newText.trim()) {
        setScanState({
          isScanning: false,
          completedChunks: 1,
          totalChunks: 1,
          lastScanMs: Math.round(performance.now() - started),
          usedMl: false,
          isStale: false,
        });
        return;
      }

      setScanState({
        isScanning: true,
        completedChunks: 0,
        totalChunks: 1,
        usedMl: true,
        isStale: false,
      });

      try {
        let mlDetections: RawDetection[] = [];
        if (docStruct.format !== 'plain') {
          const { packedText, projectDetection } = packStructuredValuesForScanning(
            docStruct.valueSpans
          );
          if (packedText.trim().length > 0) {
            const res = await getWorker().scanText(packedText, (completed, total) => {
              if (docSeqRef.current !== mySeq) return;
              setScanState((prev) => ({ ...prev, completedChunks: completed, totalChunks: total }));
            });
            mlDetections = res.detections
              .map((d) => projectDetection(d, newText))
              .filter((d): d is RawDetection => d !== null);
          }
        } else {
          const res = await getWorker().scanText(newText, (completed, total) => {
            if (docSeqRef.current !== mySeq) return;
            setScanState((prev) => ({ ...prev, completedChunks: completed, totalChunks: total }));
          });
          mlDetections = res.detections;
        }
        if (docSeqRef.current !== mySeq) return;

        const merged = mergeDetections(
          newText,
          nextAssetId,
          [...ruleDetections, ...mlDetections],
          []
        );
        const clustered = buildEntitiesForFindings(merged, newText, nextSeed, carriedKey);

        setFindings(clustered.findings);
        setEntities(clustered.entities);
        setScanState({
          isScanning: false,
          completedChunks: 1,
          totalChunks: 1,
          lastScanMs: Math.round(performance.now() - started),
          usedMl: true,
          isStale: false,
        });
      } catch (err) {
        if (docSeqRef.current !== mySeq) return;
        setScanState((prev) => ({
          ...prev,
          isScanning: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [
      activeMappingKey,
      config.dateShiftDays,
      entities,
      getWorker,
      modelState.status,
      reuseSessionKey,
      seed,
    ]
  );

  // Direct text editing in Edit view marks findings stale until rescanned
  const updateSourceText = useCallback((nextText: string) => {
    docSeqRef.current += 1;
    setSourceText(nextText);
    const detectedFormat = parseStructuredDocument(nextText).format;
    setFilename((prev) => {
      if (!nextText.trim()) return 'untitled.txt';
      const isSampleOrDefault =
        DEMO_SAMPLES.some((s) => s.filename === prev) ||
        prev === 'untitled.txt' ||
        /^edited-(?:note|data)\.(?:txt|json|xml|yaml|csv)$/.test(prev);
      if (isSampleOrDefault) {
        return defaultEditedFilenameForFormat(detectedFormat);
      }
      return prev;
    });
    setNotice(null);
    setFindings([]);
    setEntities([]);
    setSelectedFindingId(null);
    setScanState((prev) => ({ ...prev, isScanning: false, isStale: nextText.trim().length > 0 }));
  }, []);

  // Apply an imported PseudonymMappingKey immediately to the current document
  const applyMappingKey = useCallback(
    (importedKey: PseudonymMappingKey) => {
      setActiveMappingKey(importedKey);
      setSeed(importedKey.seed);
      const nextConfig: AnonymizationConfig = {
        ...config,
        dateShiftDays: importedKey.dateShiftDays,
      };
      const clustered = buildEntitiesForFindings(
        findings,
        sourceText,
        importedKey.seed,
        importedKey
      );
      commitHistory(clustered.findings, clustered.entities, nextConfig);
    },
    [commitHistory, config, findings, sourceText]
  );

  const clearMappingKey = useCallback(() => {
    const freshSeed = generateSeed();
    const freshShift = generateRandomDateShift(freshSeed);
    setActiveMappingKey(null);
    setSeed(freshSeed);
    const nextConfig: AnonymizationConfig = {
      ...config,
      dateShiftDays: freshShift,
    };
    const clustered = buildEntitiesForFindings(findings, sourceText, freshSeed, null);
    commitHistory(clustered.findings, clustered.entities, nextConfig);
  }, [commitHistory, config, findings, sourceText]);

  // Model loading & cache management
  const loadMlModel = useCallback(
    async (preference = modelState.preference, customHost = modelState.customHost) => {
      setModelState((prev) => ({
        ...prev,
        status: 'loading',
        preference,
        customHost,
        error: undefined,
        progress: { status: 'initiate', progress: 0 },
      }));

      try {
        const ready = await getWorker().loadModel(
          DEFAULT_MODEL_PACK.repoId,
          preference,
          customHost,
          (progress) => {
            setModelState((prev) => ({ ...prev, progress }));
          }
        );
        const cache = await getWorker().checkCache();
        modelReadyRef.current = true;
        setModelState((prev) => ({
          ...prev,
          status: 'ready',
          backend: ready.backend,
          dtype: ready.dtype,
          loadTimeMs: ready.loadTimeMs,
          webgpuAvailable: ready.webgpuAvailable,
          source: ready.source,
          fallbackReason: ready.fallbackReason,
          progress: { status: 'ready', progress: 100 },
          cache,
        }));
        return true;
      } catch (err) {
        const updatedCache =
          err instanceof WorkerCallError && err.cache
            ? err.cache
            : await getWorker().checkCache().catch(() => undefined);
        setModelState((prev) => ({
          ...prev,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
          cache: updatedCache ?? prev.cache,
        }));
        return false;
      }
    },
    [getWorker, modelState.customHost, modelState.preference]
  );

  const pauseModelDownload = useCallback(() => {
    getWorker().pauseDownload();
  }, [getWorker]);

  const clearModelCache = useCallback(async () => {
    const cache = await getWorker().clearCache();
    modelReadyRef.current = false;
    setModelState((prev) => ({
      ...prev,
      status: 'unloaded',
      backend: undefined,
      dtype: undefined,
      progress: undefined,
      error: undefined,
      cache,
    }));
  }, [getWorker]);

  // Config mutators
  const setGlobalMode = useCallback(
    (mode: AnonymizationMode) => {
      commitHistory(findings, entities, { ...config, globalMode: mode });
    },
    [commitHistory, config, entities, findings]
  );

  const setDateShiftDays = useCallback(
    (days: number) => {
      const clamped = Math.max(-3650, Math.min(3650, Math.trunc(days)));
      commitHistory(findings, entities, { ...config, dateShiftDays: clamped });
    },
    [commitHistory, config, entities, findings]
  );

  const rerollDateShift = useCallback(() => {
    const nextDays = generateRandomDateShift(generateSeed());
    commitHistory(findings, entities, { ...config, dateShiftDays: nextDays });
  }, [commitHistory, config, entities, findings]);

  const setNumberedLabels = useCallback(
    (numberedLabels: boolean) => {
      commitHistory(findings, entities, { ...config, numberedLabels });
    },
    [commitHistory, config, entities, findings]
  );

  const toggleCategoryEnabled = useCallback(
    (category: PiiCategory) => {
      const current = config.categorySettings[category];
      const nextConfig: AnonymizationConfig = {
        ...config,
        categorySettings: {
          ...config.categorySettings,
          [category]: { ...current, enabled: !current.enabled },
        },
      };
      commitHistory(findings, entities, nextConfig);
    },
    [commitHistory, config, entities, findings]
  );

  const setCategoryModeOverride = useCallback(
    (category: PiiCategory, mode?: AnonymizationMode) => {
      const current = config.categorySettings[category];
      const nextConfig: AnonymizationConfig = {
        ...config,
        categorySettings: {
          ...config.categorySettings,
          [category]: { ...current, modeOverride: mode },
        },
      };
      commitHistory(findings, entities, nextConfig);
    },
    [commitHistory, config, entities, findings]
  );

  // Finding mutators
  const toggleFindingStatus = useCallback(
    (findingId: string) => {
      const nextFindings = findings.map((f) =>
        f.id === findingId
          ? { ...f, status: f.status === 'accepted' ? ('dismissed' as const) : ('accepted' as const) }
          : f
      );
      commitHistory(nextFindings, entities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const setAllFindingsStatus = useCallback(
    (status: 'accepted' | 'dismissed') => {
      const nextFindings = findings.map((f) => ({ ...f, status }));
      commitHistory(nextFindings, entities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const setFindingModeOverride = useCallback(
    (findingId: string, mode?: AnonymizationMode) => {
      const nextFindings = findings.map((f) =>
        f.id === findingId ? { ...f, modeOverride: mode } : f
      );
      commitHistory(nextFindings, entities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const setFindingCustomReplacement = useCallback(
    (findingId: string, replacement?: string) => {
      const nextFindings = findings.map((f) =>
        f.id === findingId
          ? {
              ...f,
              customReplacement: replacement === undefined || replacement === '' ? undefined : replacement,
            }
          : f
      );
      commitHistory(nextFindings, entities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const deleteManualFinding = useCallback(
    (findingId: string) => {
      const nextFindings = findings.filter((f) => f.id !== findingId);
      const usedEntityIds = new Set(nextFindings.map((f) => f.entityId));
      const nextEntities = entities.filter((e) => usedEntityIds.has(e.id));
      commitHistory(nextFindings, nextEntities, config);
      if (selectedFindingId === findingId) setSelectedFindingId(null);
    },
    [commitHistory, config, entities, findings, selectedFindingId]
  );

  const addManualFinding = useCallback(
    (start: number, end: number, category: PiiCategory) => {
      let s = Math.max(0, Math.min(sourceText.length, start));
      let e = Math.max(s, Math.min(sourceText.length, end));
      while (s < e && /\s/.test(sourceText[s])) s++;
      while (e > s && /\s/.test(sourceText[e - 1])) e--;
      if (e <= s) return;

      if (structuredDoc.format !== 'plain') {
        const clamped = clampSpanToStructuredValue(s, e, structuredDoc.valueSpans);
        if (!clamped) {
          setNotice(
            structuredDoc.protectedNotice ||
              'Schema keys and syntax are protected — select text inside a value.'
          );
          return;
        }
        s = clamped.start;
        e = clamped.end;
      }
      setNotice(null);

      const text = sourceText.slice(s, e);
      const norm = normalizeLookupKey(text);

      // Remove any existing overlapping findings so manual span takes deterministic precedence
      const nonOverlapping = findings.filter(
        (f) => f.location.end <= s || f.location.start >= e
      );

      // Link to existing entity of same category + alias if one exists, else create a new entity
      let entity = entities.find(
        (ent) => ent.category === category && ent.aliases.includes(norm)
      );
      let nextEntities = entities;

      if (!entity) {
        const used = new Set(entities.map((ent) => ent.pseudonym.toLowerCase()).filter(Boolean));
        const sameCatCount = entities.filter((ent) => ent.category === category).length;
        const fromKey = activeMappingKey?.entries.find(
          (entry) => entry.category === category && entry.normalizedKey === norm
        )?.pseudonym;
        const pseudo =
          fromKey ??
          (category !== 'DATE'
            ? generatePseudonym(category, text, seed, used, sourceText.toLowerCase())
            : '');

        entity = {
          id: `ent_man_${Date.now().toString(36)}`,
          category,
          canonicalText: text,
          aliases: [norm],
          pseudonym: pseudo,
          labelIndex: sameCatCount + 1,
        };
        nextEntities = [...entities, entity];
      }

      const newFinding: Finding = {
        id: `fnd_man_${Date.now().toString(36)}_${s}_${e}`,
        assetId,
        category,
        text,
        location: { kind: 'text', start: s, end: e },
        source: 'manual',
        detector: 'manual',
        confidence: 1,
        status: 'accepted',
        entityId: entity.id,
      };

      const nextFindings = [...nonOverlapping, newFinding].sort(
        (a, b) => a.location.start - b.location.start
      );

      // Ensure category is enabled if user explicitly tagged it
      const nextConfig: AnonymizationConfig = {
        ...config,
        categorySettings: {
          ...config.categorySettings,
          [category]: { ...config.categorySettings[category], enabled: true },
        },
      };

      commitHistory(nextFindings, nextEntities, nextConfig);
      setSelectedFindingId(newFinding.id);
    },
    [
      activeMappingKey,
      assetId,
      commitHistory,
      config,
      entities,
      findings,
      seed,
      sourceText,
      structuredDoc,
    ]
  );

  // Entity mutators
  const updateEntityPseudonym = useCallback(
    (entityId: string, pseudonym: string) => {
      const nextEntities = entities.map((e) =>
        e.id === entityId ? { ...e, pseudonym } : e
      );
      commitHistory(findings, nextEntities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const setEntityModeOverride = useCallback(
    (entityId: string, mode?: AnonymizationMode) => {
      const nextEntities = entities.map((e) =>
        e.id === entityId ? { ...e, modeOverride: mode } : e
      );
      commitHistory(findings, nextEntities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const mergeTwoEntities = useCallback(
    (sourceEntityId: string, targetEntityId: string) => {
      const res = mergeEntities(findings, entities, sourceEntityId, targetEntityId);
      commitHistory(res.findings, res.entities, config);
    },
    [commitHistory, config, entities, findings]
  );

  const splitFinding = useCallback(
    (findingId: string) => {
      const res = splitFindingToNewEntity(findings, entities, findingId, seed, sourceText);
      commitHistory(res.findings, res.entities, config);
    },
    [commitHistory, config, entities, findings, seed, sourceText]
  );

  const scanExternalText = useCallback(
    async (text: string): Promise<{ detections: RawDetection[]; usedMl: boolean }> => {
      if (!text.trim() || !modelReadyRef.current) {
        return { detections: [], usedMl: false };
      }
      try {
        const res = await getWorker().scanText(text);
        return { detections: res.detections, usedMl: true };
      } catch {
        return { detections: [], usedMl: false };
      }
    },
    [getWorker]
  );

  const syncExternalEntitiesToMappingKey = useCallback(
    (externalEntities: Entity[]) => {
      if (!reuseSessionKey || externalEntities.length === 0) return;
      setActiveMappingKey((prev) =>
        buildMappingKey(externalEntities, config.dateShiftDays, seed, prev)
      );
    },
    [config.dateShiftDays, reuseSessionKey, seed]
  );

  return {
    sourceText,
    filename,
    activeFormat,
    structuredBadgeLabel: structuredDoc.badgeLabel,
    isOutputStructurallyValid,
    notice,
    clearNotice: () => setNotice(null),
    viewMode,
    setViewMode,
    selectedFindingId,
    setSelectedFindingId,
    config,
    findings,
    entities,
    rendered,
    scanState,
    modelState,
    setModelPreference: (preference: BackendPreference) =>
      setModelState((p) => ({ ...p, preference })),
    setModelCustomHost: (customHost: string) => setModelState((p) => ({ ...p, customHost })),
    seed,
    activeMappingKey,
    currentMappingKey,
    reuseSessionKey,
    setReuseSessionKey,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    scanDocument,
    scanExternalText,
    syncExternalEntitiesToMappingKey,
    cancelScan,
    loadDocument,
    updateSourceText,
    loadMlModel,
    pauseModelDownload,
    clearModelCache,
    setGlobalMode,
    setDateShiftDays,
    rerollDateShift,
    setNumberedLabels,
    toggleCategoryEnabled,
    setCategoryModeOverride,
    toggleFindingStatus,
    setAllFindingsStatus,
    setFindingModeOverride,
    setFindingCustomReplacement,
    deleteManualFinding,
    addManualFinding,
    updateEntityPseudonym,
    setEntityModeOverride,
    mergeTwoEntities,
    splitFinding,
    applyMappingKey,
    clearMappingKey,
  };
}
