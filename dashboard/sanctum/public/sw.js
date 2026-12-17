// Service Worker — makes the app shell available offline.
// Always asks the network first, so an update shows up on the next load.
// API answers are never stored: they hold private data.
const CACHE_NAME = 'dashboard-v5';
const SHELL_URLS = [
  '/css/sanctum.css',
  '/js/app.js',
  '/js/ui.js',
  '/js/vigil.js',
  '/js/codex.js',
  '/js/ordination.js',
  '/js/noosphere.js',
  '/js/reliquary.js',
  '/js/voice-call.js',
  '/vendor/d3.v7.min.js',
  '/manifest.json',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => new Response(
      '<!doctype html><meta charset="utf-8"><title>Offline</title><p style="font-family:system-ui;padding:2rem">The dashboard can\'t be reached. Check that the server is running, then reload.</p>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )));
    return;
  }
  if (!SHELL_URLS.includes(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok) event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (err) {
      const cached = await cache.match(request);
      if (cached) return cached;
      throw err;
    }
  })());
});
