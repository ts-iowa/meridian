// Offline support. Network first, so new deploys show up right away, but with a short timeout so a
// slow connection (plane or hotel Wi-Fi) falls back to the cached copy instead of hanging. Only
// genuine responses from this site are cached, so a Wi-Fi sign-in page can't replace the app.
const VERSION = 'meridian-v28';
const SHELL = [
  'index.html', 'shift/index.html', 'css/styles.css', 'js/common.js', 'js/ui.js', 'js/engine.js', 'js/tz.js', 'js/sun.js',
  'js/cities.js', 'js/ics.js', 'js/csv.js', 'js/shift-ui.js', 'js/shift-engine.js', 'js/shift-ics.js', 'manifest.webmanifest', 'icons/favicon.svg', 'icons/icon-192.png',
  'fonts/fraunces-latin.woff2', 'fonts/fraunces-latin-ext.woff2', 'fonts/inter-latin.woff2', 'fonts/inter-latin-ext.woff2',
];
const TIMEOUT_MS = 3000;

// What a real response for each kind of request must be (a sign-in page answers everything with HTML)
const EXPECT = { document: 'text/html', script: 'javascript', style: 'text/css', manifest: 'json' };

// Each planner page is cached under its own file, whatever the query string (share links carry the plan)
function pageKey(url) {
  const u = new URL(url);
  let path = u.pathname;
  if (path.endsWith('/')) path += 'index.html';
  else if (!path.split('/').pop().includes('.')) path += '/index.html';
  return new URL(path, u.origin).href;
}

function cacheable(req, res) {
  if (!res || !res.ok || res.type !== 'basic' || res.redirected) return false;
  const want = EXPECT[req.mode === 'navigate' ? 'document' : req.destination];
  return !want || (res.headers.get('content-type') || '').includes(want);
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;
  const key = req.mode === 'navigate' ? pageKey(req.url) : req;

  // revalidate with the server (cheap 304s); a slow answer still refreshes the cache for next time
  let saved = null;
  const network = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (cacheable(req, res)) {
      const copy = res.clone();
      saved = caches.open(VERSION).then((c) => c.put(key, copy));
    }
    return res;
  });
  e.waitUntil(network.then(() => saved, () => null).catch(() => null));

  e.respondWith((async () => {
    const timeout = new Promise((resolve) => { setTimeout(resolve, TIMEOUT_MS, null); });
    const res = await Promise.race([network, timeout]).catch(() => null);
    if (res && cacheable(req, res)) return res;
    const cached = await caches.match(key, { ignoreSearch: true, cacheName: VERSION });
    if (cached) return cached;
    if (res) return res; // e.g. a real 404
    return network.catch(() => Response.error()); // nothing cached yet: keep waiting
  })());
});
