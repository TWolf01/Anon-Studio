import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { decryptMappingKey, encryptMappingKey } from '../core/mappingCrypto';
import type { EncryptedMappingFile, PseudonymMappingKey } from '../core/types';

interface MappingKeyModalProps {
  open: boolean;
  onClose: () => void;
  currentMappingKey: PseudonymMappingKey;
  hasActiveKey: boolean;
  reuseSessionKey: boolean;
  onToggleReuseSessionKey: (reuse: boolean) => void;
  onApplyImportedKey: (key: PseudonymMappingKey) => void;
  onResetKey: () => void;
}

export function MappingKeyModal({
  open,
  onClose,
  currentMappingKey,
  hasActiveKey,
  reuseSessionKey,
  onToggleReuseSessionKey,
  onApplyImportedKey,
  onResetKey,
}: MappingKeyModalProps) {
  const [exportPassword, setExportPassword] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [pendingEncryptedFile, setPendingEncryptedFile] = useState<EncryptedMappingFile | null>(
    null
  );
  const [pendingFileName, setPendingFileName] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleExport = async () => {
    setStatusMsg(null);
    setBusy(true);
    try {
      const encrypted = await encryptMappingKey(currentMappingKey, exportPassword);
      const blob = new Blob([JSON.stringify(encrypted, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pseudonym-key.anonkey.json';
      a.click();
      URL.revokeObjectURL(url);
      setExportPassword('');
      setStatusMsg({
        kind: 'ok',
        text: `Encrypted mapping key saved (${currentMappingKey.entries.length} alias entries, date shift ${currentMappingKey.dateShiftDays >= 0 ? '+' : ''}${currentMappingKey.dateShiftDays}d).`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Encryption failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(await file.text()) as EncryptedMappingFile;
      if (parsed.format !== 'anon-studio-mapping') {
        throw new Error('Selected file is not an Anon Studio encrypted mapping key.');
      }
      setPendingEncryptedFile(parsed);
      setPendingFileName(file.name);
    } catch (err) {
      setPendingEncryptedFile(null);
      setPendingFileName('');
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not read key file.',
      });
    }
    e.target.value = '';
  };

  const handleDecryptAndApply = async () => {
    if (!pendingEncryptedFile) return;
    setStatusMsg(null);
    setBusy(true);
    try {
      const key = await decryptMappingKey(pendingEncryptedFile, importPassword);
      onApplyImportedKey(key);
      setImportPassword('');
      setPendingEncryptedFile(null);
      setPendingFileName('');
      setStatusMsg({
        kind: 'ok',
        text: `Applied mapping key (${key.entries.length} aliases, date shift ${key.dateShiftDays >= 0 ? '+' : ''}${key.dateShiftDays}d) to this document.`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Decryption failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pseudonym Mapping Key"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Cross-Document Pseudonym Key
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Reuse the exact same fake names and date shift across multiple documents. Keys are
            encrypted locally with <strong>AES-256-GCM + PBKDF2-HMAC-SHA-256</strong> and are never
            bundled into exported documents.
          </p>

          {/* In-session reuse toggle */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <label className="flex cursor-pointer items-start gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={reuseSessionKey}
                onChange={(e) => onToggleReuseSessionKey(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Keep alias map active when opening next document
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Currently tracking {currentMappingKey.entries.length} alias entries · date shift{' '}
                  {currentMappingKey.dateShiftDays >= 0 ? '+' : ''}
                  {currentMappingKey.dateShiftDays}d
                </div>
              </div>
            </label>

            {hasActiveKey && (
              <button
                type="button"
                onClick={() => {
                  onResetKey();
                  setStatusMsg({ kind: 'ok', text: 'Started a fresh independent alias map.' });
                }}
                title="Discard active alias map and generate new random aliases"
                className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
              >
                <RotateCcw className="h-3 w-3" />
                Fresh Map
              </button>
            )}
          </div>

          {statusMsg && (
            <div
              className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                statusMsg.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200'
              }`}
            >
              {statusMsg.kind === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* Save Encrypted Key */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Lock className="h-3.5 w-3.5 text-indigo-500" />
              Save Encrypted Key File
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="password"
                placeholder="Choose passphrase (min 4 chars)…"
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={busy || exportPassword.length < 4}
                onClick={handleExport}
                className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-indigo-600 dark:hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                Save Key
              </button>
            </div>
          </div>

          {/* Load Encrypted Key */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Upload className="h-3.5 w-3.5 text-emerald-500" />
                Load Key for Consistent Anonymization
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.anonkey.json"
                className="hidden"
                onChange={handlePickFile}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {pendingFileName ? `Selected: ${pendingFileName}` : 'Choose .anonkey.json'}
              </button>
            </div>

            {pendingEncryptedFile && (
              <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                <input
                  type="password"
                  placeholder="Enter key passphrase…"
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && importPassword) handleDecryptAndApply();
                  }}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={busy || !importPassword}
                  onClick={handleDecryptAndApply}
                  className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  Unlock &amp; Apply
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
