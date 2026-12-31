/* Public reader only. The exporter versions the shell independently of downloaded books. */
const SHELL = 'swhy-shell-cb4461abb428c929';
const HOME = 'index.html?build=cb4461abb428c929';
const ROOT = self.registration.scope;
const FILES = [
  HOME, 'assets/reader.css?v=12', 'assets/reader.js?v=12', 'assets/library.js?v=10',
  'assets/printed-glyphs.woff?v=5', 'manifest.webmanifest',
  'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('swhy-shell-') && k !== SHELL)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Allow fresh releases through. A stalled connection shouldn't lock readers out.
async function openReader(request) {
  const fallback = () => caches.match(new URL(HOME, ROOT), { cacheName: SHELL });
  const network = fetch(request).then(async response => {
    if (response.ok) return response;
    return await fallback() || response;
  }).catch(fallback);
  let timeout;
  try {
    const first = await Promise.race([network, new Promise(resolve => {
      timeout = setTimeout(() => resolve(fallback()), 1800);
    })]);
    return first || await network || Response.error();
  } finally {
    clearTimeout(timeout);
  }
}

async function resource(request, book) {
  const hit = await caches.match(request, book ? {} : { cacheName: SHELL });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch (error) {
    // A previous edition stays readable offline until the reader updates it.
    if (book) {
      const old = await caches.match(request, { ignoreSearch: true });
      if (old) return old;
    }
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.cache === 'no-store' || !request.url.startsWith(ROOT)) return;
  const path = request.url.slice(ROOT.length).split('?')[0];
  if (request.mode === 'navigate' && (path === '' || path === 'index.html')) {
    event.respondWith(openReader(request));
  } else if (/^(data\/reader|assets\/(illus|covers|redrawn))\//.test(path)) {
    event.respondWith(resource(request, true));
  } else if (FILES.includes(request.url.slice(ROOT.length))) {
    event.respondWith(resource(request, false));
  }
});
