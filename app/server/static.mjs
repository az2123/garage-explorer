// Shared read-only static mounts for the manual, the invoice scans and the
// generated data. Used by both the Vite dev server (vite.config.ts) and the
// standalone local server (server.mjs). Nothing here ever writes to disk;
// the app's own notes and service log are handled separately in state.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * config.json at the top of the repo. EXPLORER_CONFIG names another file to
 * read instead, for trying a second car without touching config.json. Paths in
 * a config file are relative to the folder it is in, unless absolute (the
 * ingest scripts follow the same rule).
 */
export function loadConfig() {
  const file = path.resolve(process.env.EXPLORER_CONFIG || path.join(REPO_ROOT, 'config.json'));
  // Windows editors may save the file with a byte-order mark, which JSON.parse refuses
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const abs = (p) => (path.isAbsolute(p) ? p : path.join(path.dirname(file), p));
  return {
    manualDir: abs(raw.MANUAL_DIR ?? 'manual'),
    scansDir: abs(raw.SCANS_DIR ?? 'service records'),
    dataDir: abs(raw.DATA_DIR ?? 'data'),
    // the car's hand-authored data: car.json and the maps the ingest scripts read
    carDir: raw.CAR_DIR ? abs(raw.CAR_DIR) : null,
    stateDir: abs(raw.STATE_DIR ?? 'state'),
    exportsDir: abs(raw.EXPORTS_DIR ?? 'exports'),
    trustedOrigins: Array.isArray(raw.TRUSTED_ORIGINS) ? raw.TRUSTED_ORIGINS : [],
    lanHttps: raw.LAN_HTTPS ?? null,
    manualPrefix: raw.MANUAL_URL_PREFIX ?? '/manual/',
    scansPrefix: raw.SCANS_URL_PREFIX ?? '/scans/',
  };
}

/**
 * The car's identity (car.json in CAR_DIR): the app's name, the few words that
 * differ from car to car and its views, plus the two optional files next to
 * it, shapes.json (shapes only this car has) and body.json (its drawn body),
 * returned as car.shapes and car.body. Read by the server for its start-up
 * line and by vite.config.ts, which builds it into the app, index.html and
 * the manifest. The "manual" block is for the ingest scripts only.
 */
export function loadCar(cfg) {
  if (!cfg.carDir) throw new Error('config.json: set "CAR_DIR" to the car folder, e.g. "cars/997"');
  const file = path.join(cfg.carDir, 'car.json');
  const car = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const key of ['id', 'make', 'platform', 'engine']) {
    if (typeof car[key] !== 'string' || !car[key]) throw new Error(`${file}: "${key}" must be a non-empty string`);
  }
  for (const key of ['name', 'shortName', 'description']) {
    if (typeof car.app?.[key] !== 'string' || !car.app[key]) throw new Error(`${file}: "app.${key}" must be a non-empty string`);
  }
  if (car.driverSide !== undefined && car.driverSide !== 'left' && car.driverSide !== 'right') {
    throw new Error(`${file}: "driverSide" must be "left" or "right" (or left out)`);
  }
  delete car.manual;
  for (const part of ['shapes', 'body']) {
    const extra = path.join(cfg.carDir, `${part}.json`);
    if (fs.existsSync(extra)) car[part] = JSON.parse(fs.readFileSync(extra, 'utf8'));
  }
  if (car.body) {
    for (const key of ['halfWidth', 'bottom', 'shoulder', 'centre']) {
      if (!Array.isArray(car.body.curves?.[key]) || car.body.curves[key].length < 2) {
        throw new Error(`${path.join(cfg.carDir, 'body.json')}: "curves.${key}" needs at least two key points`);
      }
    }
    if (!car.body.openings?.hood || !car.body.openings?.rearLid || !car.body.panels) {
      throw new Error(`${path.join(cfg.carDir, 'body.json')}: "openings.hood", "openings.rearLid" and "panels" are required`);
    }
  }
  return car;
}

/**
 * Generated files the app can do without: this car's record (my_car.json) and
 * the diagnose data. Running without them is a normal state, so a missing one
 * is answered with JSON null rather than a 404 (which the browser would log as
 * a failed request on every load).
 */
export const OPTIONAL_DATA = ['my_car.json', 'diagnose.json'];

export function mountsFor(cfg) {
  return [
    { prefix: cfg.manualPrefix, dir: cfg.manualDir },
    { prefix: cfg.scansPrefix, dir: cfg.scansDir },
    { prefix: '/data/', dir: cfg.dataDir, optional: OPTIONAL_DATA },
  ];
}

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.webmanifest': 'application/manifest+json',
};

/** Send one file from `dir`. Returns false when the path is not a file inside `dir`. */
export function sendFile(req, res, dir, relPath, { cache = 'no-cache' } = {}) {
  let rel;
  try {
    rel = decodeURIComponent(relPath);
  } catch {
    return false;
  }
  if (rel.includes('\0')) return false;
  const file = path.resolve(dir, '.' + path.sep + rel);
  const inside = path.relative(dir, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return false;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return true;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(file).pipe(res);
  return true;
}

/**
 * Connect-style handler for the read-only mounts. Calls next() when the URL
 * is not under a mount. Only GET and HEAD are accepted.
 */
export function mountHandler(mounts) {
  return (req, res, next) => {
    const url = (req.url ?? '/').split('?')[0];
    const m = mounts.find((x) => url.startsWith(x.prefix));
    if (!m) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end('Read-only');
      return;
    }
    let rel = url.slice(m.prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    if (!sendFile(req, res, m.dir, rel)) {
      if (m.optional?.includes(rel)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME['.json']);
        res.setHeader('Cache-Control', 'no-cache');
        res.end(req.method === 'HEAD' ? undefined : 'null');
        return;
      }
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
    }
  };
}
