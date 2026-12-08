import { CATEGORY_META_MAP, PII_CATEGORIES } from './categories';
import {
  escapeStructuredReplacement,
  findEnclosingValueSpan,
  type ParsedStructuredDocument,
} from './formats';
import { escapeForJsonStringContent } from './jsonSupport';
import { adaptPersonPseudonym } from './pseudonyms';
import { shiftDateString } from './rules/dateRules';
import type {
  AnonymizationConfig,
  AnonymizationMode,
  Entity,
  Finding,
  RedactionReceipt,
  RenderSegment,
} from './types';

export function resolveEffectiveMode(
  finding: Finding,
  entity: Entity | undefined,
  config: AnonymizationConfig
): AnonymizationMode {
  return (
    finding.modeOverride ??
    entity?.modeOverride ??
    config.categorySettings[finding.category]?.modeOverride ??
    config.globalMode
  );
}

export function resolveFindingReplacement(
  finding: Finding,
  entity: Entity | undefined,
  config: AnonymizationConfig
): { replacement: string; effectiveMode: AnonymizationMode } {
  const effectiveMode = resolveEffectiveMode(finding, entity, config);

  if (finding.customReplacement !== undefined) {
    return { replacement: finding.customReplacement, effectiveMode };
  }

  if (effectiveMode === 'remove') {
    return { replacement: '', effectiveMode };
  }

  const meta = CATEGORY_META_MAP[finding.category];
  const labelText =
    config.numberedLabels && entity
      ? `[${meta.tag}_${entity.labelIndex}]`
      : `[${meta.tag}]`;

  if (effectiveMode === 'label') {
    return { replacement: labelText, effectiveMode };
  }

  // Pseudonymize mode
  if (finding.category === 'DATE') {
    const shifted = shiftDateString(finding.text, config.dateShiftDays);
    return {
      replacement: shifted === '[DATE]' ? labelText : shifted,
      effectiveMode,
    };
  }

  if (entity && entity.pseudonym) {
    if (finding.category === 'PERSON') {
      return {
        replacement: adaptPersonPseudonym(finding.text, entity.canonicalText, entity.pseudonym),
        effectiveMode,
      };
    }
    return { replacement: entity.pseudonym, effectiveMode };
  }

  // Neutral label fallback for categories where fake data would be misleading (e.g. GENDER, IBAN)
  return { replacement: labelText, effectiveMode };
}

export interface RenderResult {
  outputText: string;
  segments: RenderSegment[];
  receipt: RedactionReceipt;
}

export interface RenderOptions {
  /** Legacy flag: when true, JSON-escapes every replacement */
  jsonEscape?: boolean;
  /** Unified structured document info for format-aware escaping (JSON, XML, YAML, CSV) */
  structuredDoc?: ParsedStructuredDocument;
}

/**
 * Pure deterministic anonymization renderer.
 * Consumes immutable sourceText + findings + entities + config and produces:
 * - outputText (exact UTF-16 output, preserving original line endings)
 * - segments (for inline highlight / preview / diff rendering)
 * - content-free RedactionReceipt (zero original PII)
 */
export function renderAnonymization(
  sourceText: string,
  findings: Finding[],
  entities: Entity[],
  config: AnonymizationConfig,
  options?: RenderOptions
): RenderResult {
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  // Only consider findings whose category is currently enabled (or manual findings)
  const visibleFindings = findings
    .filter((f) => f.source === 'manual' || config.categorySettings[f.category]?.enabled !== false)
    .slice()
    .sort((a, b) => a.location.start - b.location.start || b.location.end - a.location.end);

  // Enforce strict non-overlapping order for rendering
  const nonOverlapping: Finding[] = [];
  let lastEnd = 0;
  for (const f of visibleFindings) {
    if (f.location.start < lastEnd) continue;
    if (f.location.end > sourceText.length || f.location.end <= f.location.start) continue;
    nonOverlapping.push(f);
    lastEnd = f.location.end;
  }

  const segments: RenderSegment[] = [];
  let cursor = 0;
  let outputText = '';

  const detectorsSet = new Set<string>();
  const byCategory = Object.fromEntries(
    PII_CATEGORIES.map((c) => [
      c.id,
      { detected: 0, applied: 0, dismissed: 0, modesUsed: [] as AnonymizationMode[] },
    ])
  ) as RedactionReceipt['byCategory'];

  let totalApplied = 0;
  let totalDismissed = 0;
  let dateShiftApplied = false;

  for (const f of nonOverlapping) {
    if (f.location.start > cursor) {
      const plain = sourceText.slice(cursor, f.location.start);
      segments.push({
        kind: 'plain',
        originalText: plain,
        outputText: plain,
        start: cursor,
        end: f.location.start,
      });
      outputText += plain;
    }

    const originalSlice = sourceText.slice(f.location.start, f.location.end);
    detectorsSet.add(f.detector);
    const catStat = byCategory[f.category];
    catStat.detected += 1;

    if (f.status === 'dismissed') {
      totalDismissed += 1;
      catStat.dismissed += 1;
      segments.push({
        kind: 'dismissed',
        originalText: originalSlice,
        outputText: originalSlice,
        start: f.location.start,
        end: f.location.end,
        finding: f,
      });
      outputText += originalSlice;
    } else {
      const entity = entityMap.get(f.entityId);
      const { replacement: rawReplacement, effectiveMode } = resolveFindingReplacement(
        f,
        entity,
        config
      );
      let replacement = rawReplacement;
      if (options?.structuredDoc && options.structuredDoc.format !== 'plain') {
        const enclosing = findEnclosingValueSpan(
          f.location.start,
          f.location.end,
          options.structuredDoc.valueSpans
        );
        const isFullSpan = Boolean(
          enclosing &&
            f.location.start <= enclosing.rawStart &&
            f.location.end >= enclosing.rawEnd
        );
        replacement = escapeStructuredReplacement(rawReplacement, enclosing, isFullSpan);
      } else if (options?.jsonEscape) {
        replacement = escapeForJsonStringContent(rawReplacement);
      }
      totalApplied += 1;
      catStat.applied += 1;
      if (!catStat.modesUsed.includes(effectiveMode)) {
        catStat.modesUsed.push(effectiveMode);
      }
      if (f.category === 'DATE' && effectiveMode === 'pseudonymize') {
        dateShiftApplied = true;
      }
      segments.push({
        kind: 'redacted',
        originalText: originalSlice,
        outputText: replacement,
        start: f.location.start,
        end: f.location.end,
        finding: f,
        effectiveMode,
      });
      outputText += replacement;
    }

    cursor = f.location.end;
  }

  if (cursor < sourceText.length) {
    const tail = sourceText.slice(cursor);
    segments.push({
      kind: 'plain',
      originalText: tail,
      outputText: tail,
      start: cursor,
      end: sourceText.length,
    });
    outputText += tail;
  }

  const receipt: RedactionReceipt = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    assetType: 'text',
    globalMode: config.globalMode,
    dateShiftApplied,
    detectorsUsed: Array.from(detectorsSet).sort(),
    totalDetected: totalApplied + totalDismissed,
    totalApplied,
    totalDismissed,
    byCategory,
  };

  return { outputText, segments, receipt };
}

export function formatReceiptText(receipt: RedactionReceipt): string {
  const lines: string[] = [
    'ANON STUDIO — CONTENT-FREE REDACTION RECEIPT',
    '============================================',
    `Generated:       ${receipt.generatedAt}`,
    `Asset Type:      ${receipt.assetType}`,
    `Default Mode:    ${receipt.globalMode}`,
    `Date Shifting:   ${receipt.dateShiftApplied ? 'Applied (consistent offset)' : 'Not applied'}`,
    `Detectors Used:  ${receipt.detectorsUsed.length > 0 ? receipt.detectorsUsed.join(', ') : 'None'}`,
    '',
    `Total Detected:  ${receipt.totalDetected}`,
    `Applied:         ${receipt.totalApplied}`,
    `Dismissed:       ${receipt.totalDismissed}`,
    '',
    'Breakdown by Category:',
  ];

  for (const cat of PII_CATEGORIES) {
    const s = receipt.byCategory[cat.id];
    if (s.detected === 0) continue;
    const modes = s.modesUsed.length > 0 ? ` [${s.modesUsed.join(', ')}]` : '';
    lines.push(
      `  - ${cat.label.padEnd(22)} detected: ${s.detected}, applied: ${s.applied}, dismissed: ${s.dismissed}${modes}`
    );
  }

  lines.push('');
  lines.push('Note: This receipt contains zero original text or personal identifiers.');
  return lines.join('\n');
}
