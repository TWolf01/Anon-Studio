import { useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  Dices,
  Download,
  FileCheck2,
  FolderOpen,
  Hash,
  Loader2,
  Redo2,
  ScanSearch,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { StructuredFormat } from '../core/formats';
import { DEMO_SAMPLES } from '../core/samples';
import type { AnonymizationConfig, AnonymizationMode } from '../core/types';
import type { ModelState, ScanState } from '../state/useAnonymizerStore';

interface ToolbarProps {
  filename: string;
  activeFormat: StructuredFormat;
  config: AnonymizationConfig;
  scanState: ScanState;
  modelState: ModelState;
  canUndo: boolean;
  canRedo: boolean;
  hasText: boolean;
  outputText: string;
  onUndo: () => void;
  onRedo: () => void;
  onLoadFile: (text: string, filename: string) => void;
  onClearText: () => void;
  onScan: () => void;
  onCancelScan: () => void;
  onSetGlobalMode: (mode: AnonymizationMode) => void;
  onSetDateShiftDays: (days: number) => void;
  onRerollDateShift: () => void;
  onToggleNumberedLabels: () => void;
  onOpenReceipt: () => void;
}

const MODES: Array<{ id: AnonymizationMode; label: string; hint: string }> = [
  { id: 'label', label: 'Label', hint: 'Replace with [NAME], [DATE], [GENDER]' },
  { id: 'remove', label: 'Remove', hint: 'Cut identifiers out completely' },
  { id: 'pseudonymize', label: 'Pseudonymize', hint: 'Consistent fake names & shifted dates' },
];

export function Toolbar({
  filename,
  activeFormat,
  config,
  scanState,
  modelState,
  canUndo,
  canRedo,
  hasText,
  outputText,
  onUndo,
  onRedo,
  onLoadFile,
  onClearText,
  onScan,
  onCancelScan,
  onSetGlobalMode,
  onSetDateShiftDays,
  onRerollDateShift,
  onToggleNumberedLabels,
  onOpenReceipt,
}: ToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onLoadFile(text, file.name);
    e.target.value = '';
  };

  const handleCopy = async () => {
    if (!outputText) return;
    await navigator.clipboard.writeText(outputText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const lower = filename.toLowerCase();
    let ext = '.txt';
    let mime = 'text/plain;charset=utf-8';
    if (activeFormat === 'json' || lower.endsWith('.json')) {
      ext = '.json';
      mime = 'application/json;charset=utf-8';
    } else if (activeFormat === 'xml' || lower.endsWith('.xml')) {
      ext = '.xml';
      mime = 'application/xml;charset=utf-8';
    } else if (activeFormat === 'yaml' || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      ext = lower.endsWith('.yml') ? '.yml' : '.yaml';
      mime = 'application/yaml;charset=utf-8';
    } else if (activeFormat === 'csv' || lower.endsWith('.csv') || lower.endsWith('.tsv')) {
      ext = lower.endsWith('.tsv') ? '.tsv' : '.csv';
      mime = ext === '.tsv' ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8';
    } else if (lower.endsWith('.md')) {
      ext = '.md';
      mime = 'text/markdown;charset=utf-8';
    }
    // Use neutral output filename to avoid leaking sensitive original filenames
    const outName = `anonymized-document${ext}`;
    const blob = new Blob([outputText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        {/* Left: File / Sample / Scan */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.json,.xml,.yaml,.yml,.csv,.tsv,text/plain,text/markdown,application/json,application/xml,text/xml,application/yaml,text/yaml,text/csv"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Open .txt, .md, .json, .xml, .yaml, or .csv file"
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Open File
          </button>

          {/* Samples Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSamplesOpen((o) => !o)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              Samples
            </button>
            {samplesOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setSamplesOpen(false)}
                />
                <div className="absolute left-0 z-40 mt-1.5 max-h-96 w-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {DEMO_SAMPLES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => {
                        onLoadFile(sample.content, sample.filename);
                        setSamplesOpen(false);
                      }}
                      className="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {sample.label}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {sample.language}
                        </span>
                      </div>
                      <span className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        {sample.description}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClearText}
            disabled={!hasText}
            title="Clear text"
            className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

          {scanState.isScanning ? (
            <button
              type="button"
              onClick={onCancelScan}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                Scanning ({scanState.completedChunks}/{scanState.totalChunks})
              </span>
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onScan}
              disabled={!hasText}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition disabled:opacity-40 ${
                scanState.isStale
                  ? 'bg-indigo-600 hover:bg-indigo-700 ring-2 ring-indigo-400/50'
                  : 'bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500'
              }`}
            >
              <ScanSearch className="h-3.5 w-3.5" />
              {scanState.isStale
                ? 'Scan Changes'
                : modelState.status === 'ready'
                  ? 'Scan (AI + Rules)'
                  : 'Scan (Rules)'}
            </button>
          )}
        </div>

        {/* Center: Global Anonymization Mode + Date Shift */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Global anonymization mode"
            className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs dark:border-slate-700 dark:bg-slate-950"
          >
            {MODES.map((m) => {
              const active = config.globalMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  title={m.hint}
                  onClick={() => onSetGlobalMode(m.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* Date Shift control */}
          <div
            className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
            title="Consistent day offset applied to dates in Pseudonymize mode"
          >
            <CalendarClock className="h-3.5 w-3.5 text-amber-500" />
            <span className="hidden text-[11px] text-slate-500 xl:inline dark:text-slate-400">
              Date shift:
            </span>
            <input
              type="number"
              aria-label="Date shift in days"
              value={config.dateShiftDays}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) onSetDateShiftDays(v);
              }}
              className="w-14 bg-transparent text-right font-mono text-xs font-medium text-slate-900 focus:outline-none dark:text-slate-100"
            />
            <span className="text-[11px] text-slate-400">d</span>
            <button
              type="button"
              onClick={onRerollDateShift}
              title="Randomize date shift (±30–365 days)"
              className="ml-0.5 rounded p-0.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Dices className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Numbered labels toggle */}
          {config.globalMode === 'label' && (
            <button
              type="button"
              onClick={onToggleNumberedLabels}
              title="Toggle numbered entity labels like [NAME_1] vs [NAME]"
              className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                config.numberedLabels
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              <Hash className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Numbered</span>
            </button>
          )}
        </div>

        {/* Right: Undo/Redo & Export */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-slate-700" />

          <button
            type="button"
            onClick={onOpenReceipt}
            disabled={!hasText}
            title="View content-free Redaction Summary receipt"
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileCheck2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Receipt</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            disabled={!hasText}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={!hasText}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>
        </div>
      </div>
    </div>
  );
}
