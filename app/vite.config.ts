import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
// @ts-expect-error plain .mjs module shared with the standalone server
import { loadCar, loadConfig, mountsFor, mountHandler } from './server/static.mjs';
// @ts-expect-error plain .mjs module shared with the standalone server
import { stateHandler } from './server/state.mjs';

/**
 * Serve manual/, service records/ and data/ read-only, in place, during dev and
 * preview, plus /api/state for the app's own notes and service log.
 */
function localMounts(): Plugin {
  const cfg = loadConfig();
  const handler = mountHandler(mountsFor(cfg));
  const api = stateHandler(cfg);
  return {
    name: 'explorer-local-mounts',
    configureServer(server) {
      server.middlewares.use(api);
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(api);
      server.middlewares.use(handler);
    },
  };
}

/**
 * The car's identity (car.json in the car folder, CAR_DIR in config.json),
 * fixed at build time: __CAR__ for the app code (src/carIdentity.ts), the
 * title in index.html, and manifest.webmanifest, written from
 * manifest.template.webmanifest next to this file. The dev server serves the
 * same manifest.
 */
function carIdentity(): Plugin {
  const car = loadCar(loadConfig());
  // values go inside JSON strings (the manifest) and HTML text or attributes (index.html)
  const jsonText = (s: string) => JSON.stringify(s).slice(1, -1);
  const htmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fill = (text: string, esc: (s: string) => string) =>
    text
      .replaceAll('__APP_NAME__', esc(car.app.name))
      .replaceAll('__APP_SHORT_NAME__', esc(car.app.shortName))
      .replaceAll('__APP_DESCRIPTION__', esc(car.app.description));
  const manifest = () => fill(fs.readFileSync(path.resolve(__dirname, 'manifest.template.webmanifest'), 'utf8'), jsonText);
  return {
    name: 'explorer-car-identity',
    config: () => ({ define: { __CAR__: JSON.stringify(car) } }),
    transformIndexHtml: { order: 'pre', handler: (html) => fill(html, htmlText) },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? '').split('?')[0] !== '/manifest.webmanifest') return next();
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(manifest());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest() });
    },
  };
}

/**
 * Build dist/sw.js from sw/sw.js with the list of files to cache on install:
 * the built JS and CSS, index.html, the manifest (written by carIdentity) and
 * everything in public/ except the 3D models (those are cached the first time
 * they are shown).
 */
function pwa(): Plugin {
  const publicFiles = (dir: string, base = ''): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) return rel === 'models' ? [] : publicFiles(path.join(dir, e.name), rel);
      return [`/${rel}`];
    });
  return {
    name: 'explorer-pwa',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((f) => /\.(js|css|html)$/.test(f)).map((f) => `/${f}`);
      const files = ['/', '/index.html', ...new Set([...built, '/manifest.webmanifest', ...publicFiles(path.resolve(__dirname, 'public'))])].sort();
      const template = fs.readFileSync(path.resolve(__dirname, 'sw/sw.js'), 'utf8');
      const version = createHash('sha1').update(files.join('\n')).update(template).digest('hex').slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(files, null, 1)),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), carIdentity(), localMounts(), pwa()],
  server: { host: '127.0.0.1', port: 5197, strictPort: true },
  preview: { host: '127.0.0.1', port: 5198, strictPort: true },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
