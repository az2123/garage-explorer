// Small local server for the built app (npm run build && npm run serve).
// Serves app/dist, the manual at /manual/ and the scans at /scans/, all
// read-only, plus /api/state and /api/packs for the app's own notes, service log
// and job packs (state/). Binds to localhost only (an optional mkcert listener
// for the home network is below); the app must never be public.
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs';
import { REPO_ROOT, loadCar, loadConfig, mountsFor, mountHandler, sendFile } from './static.mjs';
import { stateHandler } from './state.mjs';

const cfg = loadConfig();
const car = loadCar(cfg);
const dist = path.join(REPO_ROOT, 'app', 'dist');
const port = Number(process.env.PORT ?? 8997);
const host = process.env.HOST ?? '127.0.0.1';
const mounts = mountHandler(mountsFor(cfg));
const api = stateHandler(cfg);

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('app/dist is missing. Run "npm run build" in app/ first.');
  process.exit(1);
}

const handle = (req, res) => {
  api(req, res, () => mounts(req, res, () => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method not allowed');
      return;
    }
    const url = (req.url ?? '/').split('?')[0];
    const rel = url === '/' ? 'index.html' : url.slice(1);
    const hashed = rel.startsWith('assets/');
    if (sendFile(req, res, dist, rel, { cache: hashed ? 'public, max-age=31536000, immutable' : 'no-cache' })) return;
    // Single-page app: unknown paths without a file extension get the shell.
    if (!path.extname(rel) && sendFile(req, res, dist, 'index.html')) return;
    res.statusCode = 404;
    res.end('Not found');
  }));
};

const server = http.createServer(handle);

server.listen(port, host, () => {
  console.log(`${car.app.name}: http://${host}:${port}/`);
  const there = (dir, what) => (fs.existsSync(dir) ? `${dir} (read-only)` : `none (${what})`);
  console.log(`  manual  ${cfg.manualPrefix} -> ${there(path.join(cfg.manualDir, 'pages'), 'no manual added; see docs/SETUP.md')}`);
  console.log(`  scans   ${cfg.scansPrefix} -> ${there(cfg.scansDir, 'no invoice scans')}`);
  console.log(`  state   /api/state -> ${cfg.stateDir} (notes, service log)`);
});

// Fallback for phones without Tailscale: HTTPS on the home network with a
// certificate made by mkcert (see docs/PHONE.md). Off unless config.json has
// "LAN_HTTPS": {"cert": "...pem", "key": "...-key.pem", "port": 8998}.
// This one listens on the network, so only the home Wi-Fi should reach it.
if (cfg.lanHttps?.cert && cfg.lanHttps?.key) {
  const abs = (p) => (path.isAbsolute(p) ? p : path.join(REPO_ROOT, p));
  const lanPort = Number(cfg.lanHttps.port ?? 8998);
  const lanHost = cfg.lanHttps.host ?? '0.0.0.0';
  https
    .createServer({ cert: fs.readFileSync(abs(cfg.lanHttps.cert)), key: fs.readFileSync(abs(cfg.lanHttps.key)) }, handle)
    .listen(lanPort, lanHost, () => console.log(`  LAN HTTPS (mkcert) on ${lanHost}:${lanPort}`));
}
