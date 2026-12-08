import type { CategorySettings, PiiCategory } from './types';

export interface CategoryMeta {
  id: PiiCategory;
  label: string;
  shortLabel: string;
  tag: string;
  description: string;
  supportsRealisticPseudonym: boolean;
  defaultEnabled: boolean;
  /** Tailwind classes for highlighted spans in source text */
  highlightClass: string;
  /** Tailwind classes for compact category pills */
  badgeClass: string;
  /** Solid dot indicator */
  dotClass: string;
}

export const PII_CATEGORIES: CategoryMeta[] = [
  {
    id: 'PERSON',
    label: 'Person / Name',
    shortLabel: 'Name',
    tag: 'NAME',
    description: 'Given names, surnames, full names',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-rose-100/90 text-rose-950 border-b-2 border-rose-500 dark:bg-rose-950/75 dark:text-rose-100 dark:border-rose-400',
    badgeClass:
      'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800',
    dotClass: 'bg-rose-500',
  },
  {
    id: 'DATE',
    label: 'Date',
    shortLabel: 'Date',
    tag: 'DATE',
    description: 'Calendar dates in EN/DE formats (supports consistent day shifting)',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-amber-100/90 text-amber-950 border-b-2 border-amber-500 dark:bg-amber-950/75 dark:text-amber-100 dark:border-amber-400',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-800',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'GENDER',
    label: 'Gender / Salutation',
    shortLabel: 'Gender',
    tag: 'GENDER',
    description: 'Salutations (Mr., Ms., Herr, Frau) and explicit gender terms',
    supportsRealisticPseudonym: false,
    defaultEnabled: true,
    highlightClass:
      'bg-fuchsia-100/90 text-fuchsia-950 border-b-2 border-fuchsia-500 dark:bg-fuchsia-950/75 dark:text-fuchsia-100 dark:border-fuchsia-400',
    badgeClass:
      'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/70 dark:text-fuchsia-200 dark:border-fuchsia-800',
    dotClass: 'bg-fuchsia-500',
  },
  {
    id: 'PRONOUN',
    label: 'Gendered Pronouns',
    shortLabel: 'Pronoun',
    tag: 'PRONOUN',
    description: 'Optional EN/DE gendered pronouns (he/she, er/sie)',
    supportsRealisticPseudonym: false,
    defaultEnabled: false,
    highlightClass:
      'bg-pink-100/90 text-pink-950 border-b-2 border-pink-400 dark:bg-pink-950/70 dark:text-pink-100 dark:border-pink-400',
    badgeClass:
      'bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-950/70 dark:text-pink-200 dark:border-pink-800',
    dotClass: 'bg-pink-400',
  },
  {
    id: 'ORGANIZATION',
    label: 'Organization',
    shortLabel: 'Org',
    tag: 'ORG',
    description: 'Companies, universities, clinics, ministries, associations',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-indigo-100/90 text-indigo-950 border-b-2 border-indigo-500 dark:bg-indigo-950/75 dark:text-indigo-100 dark:border-indigo-400',
    badgeClass:
      'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800',
    dotClass: 'bg-indigo-500',
  },
  {
    id: 'LOCATION',
    label: 'Location / Address',
    shortLabel: 'Location',
    tag: 'LOCATION',
    description: 'Cities, streets, postal codes, addresses',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-emerald-100/90 text-emerald-950 border-b-2 border-emerald-500 dark:bg-emerald-950/75 dark:text-emerald-100 dark:border-emerald-400',
    badgeClass:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'EMAIL',
    label: 'Email Address',
    shortLabel: 'Email',
    tag: 'EMAIL',
    description: 'Personal and work email addresses',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-sky-100/90 text-sky-950 border-b-2 border-sky-500 dark:bg-sky-950/75 dark:text-sky-100 dark:border-sky-400',
    badgeClass:
      'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-800',
    dotClass: 'bg-sky-500',
  },
  {
    id: 'PHONE',
    label: 'Phone Number',
    shortLabel: 'Phone',
    tag: 'PHONE',
    description: 'International, German, and English telephone numbers',
    supportsRealisticPseudonym: true,
    defaultEnabled: true,
    highlightClass:
      'bg-cyan-100/90 text-cyan-950 border-b-2 border-cyan-500 dark:bg-cyan-950/75 dark:text-cyan-100 dark:border-cyan-400',
    badgeClass:
      'bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-950/70 dark:text-cyan-200 dark:border-cyan-800',
    dotClass: 'bg-cyan-500',
  },
  {
    id: 'IBAN',
    label: 'IBAN / Bank',
    shortLabel: 'IBAN',
    tag: 'IBAN',
    description: 'Checksum-validated IBANs and payment accounts',
    supportsRealisticPseudonym: false,
    defaultEnabled: true,
    highlightClass:
      'bg-orange-100/90 text-orange-950 border-b-2 border-orange-500 dark:bg-orange-950/75 dark:text-orange-100 dark:border-orange-400',
    badgeClass:
      'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/70 dark:text-orange-200 dark:border-orange-800',
    dotClass: 'bg-orange-500',
  },
  {
    id: 'ID_NUMBER',
    label: 'ID / Tax / Card',
    shortLabel: 'ID',
    tag: 'ID',
    description: 'Credit cards, SSNs, tax IDs, passport/ID numbers',
    supportsRealisticPseudonym: false,
    defaultEnabled: true,
    highlightClass:
      'bg-violet-100/90 text-violet-950 border-b-2 border-violet-500 dark:bg-violet-950/75 dark:text-violet-100 dark:border-violet-400',
    badgeClass:
      'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/70 dark:text-violet-200 dark:border-violet-800',
    dotClass: 'bg-violet-500',
  },
  {
    id: 'CUSTOM',
    label: 'Custom / Manual',
    shortLabel: 'Custom',
    tag: 'REDACTED',
    description: 'User-marked sensitive spans',
    supportsRealisticPseudonym: false,
    defaultEnabled: true,
    highlightClass:
      'bg-slate-200/90 text-slate-950 border-b-2 border-slate-500 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-400',
    badgeClass:
      'bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    dotClass: 'bg-slate-500',
  },
];

export const CATEGORY_META_MAP: Record<PiiCategory, CategoryMeta> = Object.fromEntries(
  PII_CATEGORIES.map((c) => [c.id, c])
) as Record<PiiCategory, CategoryMeta>;

export function createDefaultCategorySettings(): Record<PiiCategory, CategorySettings> {
  return Object.fromEntries(
    PII_CATEGORIES.map((c) => [c.id, { enabled: c.defaultEnabled }])
  ) as Record<PiiCategory, CategorySettings>;
}
