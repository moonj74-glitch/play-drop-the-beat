// Offline support for Drop the Beat. Network first: whenever the server answers, its
// files are used (and a copy kept); only when the network fails, or stalls for 3 seconds
// with a cached copy on hand (review V9), are cached copies served.
// Only the game's own same-origin files are handled. Nothing is sent anywhere.
const CACHE = 'drop-the-beat-files-v91-b6646922e627';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'index.html', 'studio.html'])
    // the built game's files, so either page opens offline after one visit (absent in the source tree)
    .then(() => keep(c, ['app.js', 'studio.js', 'css/app.css', 'css/studio.css', 'assets/icon.svg', 'manifest.webmanifest'])))
    .then(() => self.skipWaiting()));
});

// Best effort: a missing file is skipped, never fails the whole step.
const keep = (cache, urls) => Promise.all(urls.map((u) => cache.add(u).catch(() => {})));

// The page sends the files it loaded before this worker took control (see js/ui/offline.js).
self.addEventListener('message', (e) => {
  const urls = e.data && Array.isArray(e.data.keep) ? e.data.keep : [];
  const own = urls.filter((u) => { try { return new URL(u).origin === self.location.origin; } catch { return false; } });
  e.waitUntil(caches.open(CACHE).then((c) => keep(c, own)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('drop-the-beat-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

// review V9 (Vibe): still network first, but if the network has not answered within
// NET_WAIT_MS and a cached copy exists, the cached copy is served so a stalled connection
// does not leave a blank screen. The network answer is still stored when it arrives, so the
// next visit gets the fresh file. With nothing cached, the page keeps waiting for the network.
const NET_WAIT_MS = 3000;
const LATE = Symbol('late');

async function cachedCopy(cache, req) {
  const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
  if (hit) return hit;
  if (req.mode === 'navigate') {
    const page = new URL(req.url).pathname.endsWith('studio.html') ? 'studio.html' : 'index.html';
    const shell = await cache.match(page);
    if (shell) return shell;
  }
  return null;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const opened = caches.open(CACHE);
  const net = fetch(req);
  // keep a copy of every good answer (in the background, so the page is not held up)
  e.waitUntil(net.then((res) => {
    if (!res.ok) return undefined;
    const copy = res.clone();
    return opened.then((cache) => cache.put(req, copy));
  }).catch(() => {}));
  e.respondWith((async () => {
    const cache = await opened;
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, NET_WAIT_MS, LATE); });
    try {
      const first = await Promise.race([net, late]);
      if (first !== LATE) return first;
      const hit = await cachedCopy(cache, req);
      if (hit) return hit;
      return await net;
    } catch (err) {
      const hit = await cachedCopy(cache, req);
      if (hit) return hit;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  })());
});
