/// <reference types="vite/client" />

/**
 * Resolve a file under `public/` relative to Vite's `BASE_URL`.
 * Works identically at `/` (local dev, custom domain, user Pages site)
 * and at `/<repo>/` (GitHub Pages project site) in both pages and Web Workers.
 */
export function publicAssetUrl(relativePath: string): string {
  const rawBase =
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
  const normalizedBase = rawBase.replace(/\/+$/, '');
  const cleanPath = relativePath.replace(/^\/+/, '');
  return `${normalizedBase}/${cleanPath}`;
}
