// Job packs: the manual pages (with their images) and invoice scans one job
// needs, listed so a phone or tablet can download exactly those for offline
// use. A pack is defined on any device (usually the desktop) and stored as a
// small manifest in state/packs/<id>.json; the files themselves stay in
// manual/ and service records/ and are only ever read.
import fs from 'node:fs';
import path from 'node:path';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ASSET = /(?:src|href)\s*=\s*["']\.\.\/((?:images|icons)\/[^"'#?]+|style\.css|script\.js)["']/gi;

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

function fileSize(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

/** Every file a manual page needs: the page, its stylesheet, script, icons and images. */
function pageFiles(cfg, page) {
  const out = [];
  const file = path.join(cfg.manualDir, 'pages', `${page}.html`);
  const size = fileSize(file);
  if (size === null) return out;
  out.push({ url: `${cfg.manualPrefix}pages/${page}.html`, bytes: size });
  const html = fs.readFileSync(file, 'utf8');
  for (const m of html.matchAll(ASSET)) {
    const rel = m[1];
    const abs = path.resolve(cfg.manualDir, rel);
    if (path.relative(cfg.manualDir, abs).startsWith('..')) continue;
    const bytes = fileSize(abs);
    if (bytes !== null) out.push({ url: cfg.manualPrefix + encodePath(rel), bytes });
  }
  return out;
}

/** The icons the manual's stylesheet uses; tiny, so every pack carries them all. */
function commonFiles(cfg) {
  const out = [];
  for (const rel of ['style.css', 'script.js']) {
    const bytes = fileSize(path.join(cfg.manualDir, rel));
    if (bytes !== null) out.push({ url: cfg.manualPrefix + rel, bytes });
  }
  try {
    for (const f of fs.readdirSync(path.join(cfg.manualDir, 'icons'))) {
      const bytes = fileSize(path.join(cfg.manualDir, 'icons', f));
      if (bytes !== null) out.push({ url: `${cfg.manualPrefix}icons/${encodeURIComponent(f)}`, bytes });
    }
  } catch {
    /* no icons folder */
  }
  return out;
}

/** Resolve a pack request into its manifest. Pages or scans that do not exist are reported, not fatal. */
export function resolvePack(cfg, body) {
  const pages = [...new Set((body.pages ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const scans = [...new Set((body.scans ?? []).filter((s) => typeof s === 'string'))];
  const files = new Map();
  const add = (f) => files.has(f.url) || files.set(f.url, f);
  commonFiles(cfg).forEach(add);
  const missing = [];
  for (const p of pages) {
    const list = pageFiles(cfg, p);
    if (!list.length) missing.push(`manual page ${p}`);
    list.forEach(add);
  }
  for (const s of scans) {
    const abs = path.resolve(cfg.scansDir, s);
    const bytes = path.relative(cfg.scansDir, abs).startsWith('..') ? null : fileSize(abs);
    if (bytes === null) missing.push(`scan ${s}`);
    else add({ url: cfg.scansPrefix + encodeURIComponent(s), bytes });
  }
  const list = [...files.values()];
  return {
    schema: 1,
    id: body.id,
    title: String(body.title ?? body.id).slice(0, 120),
    summary: String(body.summary ?? '').slice(0, 400),
    nodes: (body.nodes ?? []).filter((n) => typeof n === 'string').slice(0, 500),
    pages,
    scans,
    files: list,
    bytes: list.reduce((a, f) => a + f.bytes, 0),
    missing,
    builtAt: new Date().toISOString(),
  };
}

function readManifest(dir, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}

/**
 *   GET    /api/packs              -> { packs: [manifest without the file list] }
 *   GET    /api/packs/<id>         -> the full manifest
 *   POST   /api/packs[?dryRun=1]   {id, title, summary, nodes, pages, scans} -> the manifest (saved unless dryRun)
 *   DELETE /api/packs/<id>         -> removes the manifest (the files on devices stay until removed there)
 */
export async function packsRoute(req, res, url, query, cfg, { send, readBody, writeAtomic }) {
  const dir = path.join(cfg.stateDir, 'packs');
  const id = url.slice('/api/packs'.length).replace(/^\//, '');
  if (!id && req.method === 'GET') {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      /* none yet */
    }
    const packs = names
      .map((f) => readManifest(dir, f.slice(0, -5)))
      .filter(Boolean)
      .map(({ files, ...rest }) => ({ ...rest, fileCount: files.length }))
      .sort((a, b) => a.title.localeCompare(b.title));
    return send(res, 200, { packs });
  }
  if (!id && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    if (typeof body.id !== 'string' || !ID.test(body.id)) return send(res, 400, { error: 'bad pack id' });
    const manifest = resolvePack(cfg, body);
    if (!query.has('dryRun')) writeAtomic(path.join(dir, `${body.id}.json`), JSON.stringify(manifest, null, 1) + '\n');
    return send(res, 200, manifest);
  }
  if (!ID.test(id)) return send(res, 400, { error: 'bad pack id' });
  if (req.method === 'GET') {
    const m = readManifest(dir, id);
    return m ? send(res, 200, m) : send(res, 404, { error: 'no such pack' });
  }
  if (req.method === 'DELETE') {
    try {
      fs.unlinkSync(path.join(dir, `${id}.json`));
    } catch {
      /* already gone */
    }
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'method not allowed' });
}
