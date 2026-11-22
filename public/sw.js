// Kontrolrum service worker (Claude AI, 2026-11-09): the app shell (page, script, styles, icons) is kept on the phone
// so the home-screen app opens at once and shows a proper page without a connection. Network first with a short
// timeout, so a new Kontrolrum version is picked up on the next start. API calls, live streams and the apps shown
// inside Kontrolrum (/open/) are never touched.
const CACHE = 'kontrolrum-shell-v45';
const SHELL = ['/app.js', '/settings-menu.js', '/nav-collapse.js', '/favicon.svg', '/icon-192.png', '/apple-touch-icon.png', '/offline.html'];
// The new design (/ny/): its page, styles and scripts – kept in the same way. Keep this list in step with
// public/ny/ (test/server.test.js fetches every entry; one missing file would make the whole install fail).
const SHELL_NY = ['/ny/', '/ny/manifest.webmanifest',
  ...['base', 'shell', 'home', 'services', 'tools-house', 'styring', 'rum', 'bil', 'people', 'tools-ops', 'overlays', 'palette', 'weather'].map((f) => `/ny/css/${f}.css`),
  ...['cg', 'nav', 'home', 'services', 'tools-house', 'styring', 'styring-model', 'rum', 'rum-icons', 'bil', 'people', 'tools-ops', 'palette', 'overlays', 'weather', 'wxsky', 'guard'].map((f) => `/ny/js/${f}.js`)];
const TIMEOUT = 3500;

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's own HTTP cache (icons are kept a day there), so a new icon or script under the
  // same name is what lands in the new cache – not the old copy.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...SHELL, ...SHELL_NY].map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The new design's page lives at /ny/ with its own styles and scripts (public/ny/): kept like the rest of the shell.
const isShell = (url) => SHELL.includes(url.pathname) || /^\/icons\//.test(url.pathname) || /^\/ny\/(css|js)\//.test(url.pathname) || url.pathname === '/ny/manifest.webmanifest';

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || /^\/(api|open|auth)\//.test(url.pathname)) return;
  const nav = req.mode === 'navigate';
  if (!nav && !isShell(url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const shellPage = ['/', '/index.html', '/ny', '/ny/', '/ny/index.html'].includes(url.pathname);
    const key = nav && shellPage ? '/ny/' : url.pathname;
    const net = fetch(req).then((r) => {
      // Only plain OK answers are kept (a Cloudflare Access login page is a redirect and must not be cached).
      if (r.ok && r.type === 'basic' && !r.redirected) cache.put(key, r.clone());
      return r;
    });
    // Only the page itself may come from the cache after a slow answer; scripts and styles only when there is no
    // network at all, so an old app.js never runs against a newer server.
    const timer = new Promise((res) => setTimeout(() => res(null), nav ? TIMEOUT : 60_000));
    const first = await Promise.race([net.catch(() => null), timer]);
    if (first) return first;
    const cached = await cache.match(key);
    if (cached) { net.catch(() => {}); return cached; }
    try { return await net; } catch { return (await cache.match('/offline.html')) || new Response('Ingen forbindelse', { status: 503 }); }
  })());
});
