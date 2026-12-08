import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function normalizeBasePath(raw?: string): string {
  if (!raw || raw === '/') return '/';
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

const resolvedBase = normalizeBasePath(process.env.VITE_BASE_PATH);

/**
 * Serve ONNX Runtime, Tesseract, and Piper TTS WASM/JS/data files from
 * public/ort/, public/ocr/, and public/tts/ directly without Vite's /public ?import
 * transform restriction in dev mode (supporting both `/` and subpath `base` URLs).
 */
function serveRawRuntimeAssets(base: string): Plugin {
  const basePrefix = base === '/' ? '' : base.replace(/\/+$/, '');
  return {
    name: 'serve-raw-runtime-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        let rawUrl = req.url?.split('?')[0];
        if (!rawUrl) return next();
        if (basePrefix && rawUrl.startsWith(basePrefix + '/')) {
          rawUrl = rawUrl.slice(basePrefix.length);
        }
        if (
          !rawUrl.startsWith('/ort/') &&
          !rawUrl.startsWith('/ocr/') &&
          !rawUrl.startsWith('/tts/')
        ) {
          return next();
        }
        const subdir = rawUrl.startsWith('/ort/')
          ? 'ort'
          : rawUrl.startsWith('/ocr/')
            ? 'ocr'
            : 'tts';
        const safeName = path.basename(rawUrl);
        const filePath = path.resolve(process.cwd(), 'public', subdir, safeName);
        if (!fs.existsSync(filePath)) {
          return next();
        }
        if (safeName.endsWith('.mjs') || safeName.endsWith('.js')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else if (safeName.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (safeName.endsWith('.data')) {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: resolvedBase,
  plugins: [serveRawRuntimeAssets(resolvedBase), react(), tailwindcss()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
});
