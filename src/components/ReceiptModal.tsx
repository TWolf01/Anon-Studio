import { useState } from 'react';
import { Check, Copy, Download, FileCheck2, ShieldCheck, X } from 'lucide-react';
import { formatReceiptText } from '../core/anonymizer';
import { PII_CATEGORIES } from '../core/categories';
import type { RedactionReceipt } from '../core/types';

interface ReceiptModalProps {
  open: boolean;
  onClose: () => void;
  receipt: RedactionReceipt;
}

export function ReceiptModal({ open, onClose, receipt }: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const plainText = formatReceiptText(receipt);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(plainText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(receipt, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'redaction-receipt.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeCategories = PII_CATEGORIES.filter(
    (c) => receipt.byCategory[c.id].detected > 0
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Content-Free Redaction Receipt"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Redaction Summary Receipt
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
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Content-free audit receipt:</strong> records only category counts and modes —
              zero original text, filenames, or personal identifiers.
            </span>
          </div>

          {/* Top Stats */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-center dark:border-slate-800 dark:bg-slate-900/50">
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {receipt.totalDetected}
              </div>
              <div className="text-[11px] text-slate-500">Detected</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-center dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">
                {receipt.totalApplied}
              </div>
              <div className="text-[11px] text-emerald-700/80 dark:text-emerald-400">
                Anonymized
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-center dark:border-slate-800 dark:bg-slate-900/50">
              <div className="text-lg font-bold text-slate-600 dark:text-slate-300">
                {receipt.totalDismissed}
              </div>
              <div className="text-[11px] text-slate-500">Dismissed</div>
            </div>
          </div>

          {/* Category breakdown table */}
          <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2 font-semibold">Category</th>
                  <th className="px-3 py-2 text-right font-semibold">Applied</th>
                  <th className="px-3 py-2 text-right font-semibold">Dismissed</th>
                  <th className="px-3 py-2 font-semibold">Modes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {activeCategories.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center text-slate-400">
                      No findings recorded yet.
                    </td>
                  </tr>
                ) : (
                  activeCategories.map((cat) => {
                    const s = receipt.byCategory[cat.id];
                    return (
                      <tr key={cat.id}>
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`h-2 w-2 rounded-full ${cat.dotClass}`} />
                            {cat.label}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {s.applied}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-500">
                          {s.dismissed}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                          {s.modesUsed.join(', ') || '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Detectors: {receipt.detectorsUsed.length > 0 ? receipt.detectorsUsed.join(', ') : 'None'}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied Text' : 'Copy Text'}
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950"
          >
            <Download className="h-3.5 w-3.5" />
            Download JSON
          </button>
        </div>
      </div>
    </div>
  );
}
