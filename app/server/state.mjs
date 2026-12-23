// The app's own writable state: notes, the service log, checklist ticks and
// diagnose answers, kept in state/garage.json, plus text exports in exports/.
// These are the ONLY two places the server ever writes. The manual, the
// maintenance record and the scans are served read-only by static.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { packsRoute } from './packs.mjs';

const MAX_BODY = 1024 * 1024;
const MAPS = ['notes', 'log', 'checks', 'answers'];

export function emptyState() {
  return { schema: 1, mileage: null, notes: {}, log: {}, checks: {}, answers: {} };
}

const stamp = (e) => (e && typeof e.updatedAt === 'number' ? e.updatedAt : 0);

/** Entry-by-entry merge: for each key the most recently edited entry wins. */
export function mergeState(a, b) {
  const out = emptyState();
  for (const k of MAPS) {
    const left = a?.[k] && typeof a[k] === 'object' ? a[k] : {};
    const right = b?.[k] && typeof b[k] === 'object' ? b[k] : {};
    for (const id of new Set([...Object.keys(left), ...Object.keys(right)])) {
      out[k][id] = stamp(right[id]) > stamp(left[id]) ? right[id] : (left[id] ?? right[id]);
    }
  }
  out.mileage = stamp(b?.mileage) > stamp(a?.mileage) ? b.mileage : (a?.mileage ?? b?.mileage ?? null);
  return out;
}

function readState(file) {
  try {
    return mergeState(emptyState(), JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return emptyState();
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * A page on another site must not be able to write here through the user's
 * browser. Behind Tailscale Serve the browser's origin is the tailnet name, which
 * arrives as Host or as X-Forwarded-Host; anything else can be listed in
 * config.json under TRUSTED_ORIGINS.
 */
function sameOrigin(req, trusted) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const fwd = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
  return host === req.headers.host || (fwd !== '' && host === fwd) || trusted.includes(origin);
}

/**
 * Connect-style handler for /api/state, /api/export and /api/packs (packs.mjs).
 *   GET  /api/state           -> the state document
 *   PUT  /api/state  {state}  -> merged into state/garage.json, returns the merged document
 *   POST /api/export {name, text} -> writes exports/<name> (.md or .json), returns its path
 */
export function stateHandler(cfg) {
  const file = path.join(cfg.stateDir, 'garage.json');
  return async (req, res, next) => {
    const [url, qs] = (req.url ?? '/').split('?');
    if (!url.startsWith('/api/')) return next();
    if (!sameOrigin(req, cfg.trustedOrigins ?? [])) return send(res, 403, { error: 'cross-origin request refused' });
    try {
      if (url === '/api/packs' || url.startsWith('/api/packs/')) {
        return await packsRoute(req, res, url, new URLSearchParams(qs ?? ''), cfg, { send, readBody, writeAtomic });
      }
      if (url === '/api/ping') return send(res, 200, { ok: true, time: Date.now() });
      if (url === '/api/state' && req.method === 'GET') return send(res, 200, readState(file));
      if (url === '/api/state' && req.method === 'PUT') {
        const incoming = JSON.parse(await readBody(req));
        const merged = mergeState(readState(file), incoming);
        writeAtomic(file, JSON.stringify(merged, null, 1) + '\n');
        return send(res, 200, merged);
      }
      if (url === '/api/export' && req.method === 'POST') {
        const { name, text } = JSON.parse(await readBody(req));
        if (typeof name !== 'string' || typeof text !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(md|json)$/.test(name)) {
          return send(res, 400, { error: 'bad export name' });
        }
        const target = path.join(cfg.exportsDir, name);
        writeAtomic(target, text);
        return send(res, 200, { ok: true, path: path.relative(path.dirname(cfg.exportsDir), target) });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : 'bad request' });
    }
  };
}
