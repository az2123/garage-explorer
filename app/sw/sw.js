/* 997 Garage Explorer service worker.
 *
 * Built into dist/sw.js by the pwa() plugin in vite.config.ts, which fills in
 * the file list and version below. Only active in the built app (npm run build
 * + npm run serve, or through Tailscale Serve); the dev server does not register it.
 *
 *  - The app shell (HTML, JS, CSS, icons) is cached on install.
 *  - data/*.json (hierarchy, my car, diagnose) is fetched fresh when the PC is
 *    reachable and served from the cache when it is not.
 *  - Manual pages, diagrams and invoice scans are served from a job pack when
 *    the device has downloaded one that holds them. Nothing from the manual is
 *    cached silently: a page outside every pack needs the PC.
 *  - /api/* (notes, service log, packs) always goes to the PC; the app keeps its
 *    own copy and syncs when the PC is back.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const DATA = ['/data/hierarchy.json', '/data/my_car.json', '/data/diagnose.json'];
const SHELL = `shell-${VERSION}`;
const DATA_CACHE = 'data';
const MODELS = 'models';
const NETWORK_TIMEOUT = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.addAll(PRECACHE);
      const data = await caches.open(DATA_CACHE);
      await Promise.all(DATA.map((u) => data.add(u).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('shell-') && name !== SHELL) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

/** fetch() that gives up after a few seconds, so a PC that is off does not hang the app. */
function fetchWithTimeout(request, ms = NETWORK_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(request).then(
      (r) => {
        clearTimeout(t);
        resolve(r);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function networkFirst(request, cacheName) {
  try {
    const response = await fetchWithTimeout(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const hit = await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw new Error('offline and not cached');
  }
}

const offlinePage = (path) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font:17px system-ui;background:#12161b;color:#f2f5f8;padding:1.2rem;line-height:1.5">
<h2 style="font-size:1.2rem">Not downloaded to this device</h2>
<p>This manual page is not in any job pack on this phone or tablet, and the PC cannot be reached.</p>
<p style="color:#a3afbd;font-size:.9rem">${path.replace(/[<>&]/g, '')}</p>
<p style="color:#a3afbd">Open the page again when the PC is reachable, or add it to a job pack on the desktop and download the pack here.</p>`,
    { status: 504, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Explorer-Offline': '1' } },
  );

async function fromPackOrNetwork(request, url) {
  const head = request.method === 'HEAD';
  // Every job pack lives in its own cache ("pack-<id>"); caches.match looks in all of them.
  const hit = await caches.match(url.pathname, { ignoreSearch: true, ignoreMethod: head });
  if (hit) return head ? new Response(null, { status: 200, headers: hit.headers }) : hit;
  try {
    return await fetchWithTimeout(request);
  } catch {
    if (head) return new Response(null, { status: 504, headers: { 'X-Explorer-Offline': '1' } });
    if (url.pathname.endsWith('.html')) return offlinePage(url.pathname);
    return new Response('', { status: 504, headers: { 'X-Explorer-Offline': '1' } });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;

  if (p.startsWith('/api/')) return;
  if (p.startsWith('/manual/') || p.startsWith('/scans/')) {
    event.respondWith(fromPackOrNetwork(request, url));
    return;
  }
  if (request.method !== 'GET') return;
  if (p.startsWith('/data/')) {
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }
  if (p.startsWith('/models/')) {
    // 3D models are part of the app, cached the first time they are shown.
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then(async (r) => {
            if (r.ok) await (await caches.open(MODELS)).put(request, r.clone());
            return r;
          }),
      ),
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(request).catch(async () => (await caches.match('/index.html')) ?? (await caches.match('/'))),
    );
    return;
  }
  event.respondWith(caches.match(request, { ignoreSearch: true }).then((hit) => hit ?? fetch(request)));
});
