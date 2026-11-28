// Service worker servido direto ao navegador: JavaScript puro, sem anotações de
// tipo. O lint do apps/web roda `node --check` neste arquivo.
//
// Dois caches: o do shell (páginas e assets, sem dados) e o da API (dados
// financeiros). O logout apaga só o da API (ver lib/pwa-cache.ts), então o app
// continua abrindo offline. Os nomes precisam bater com lib/pwa-cache.ts.
const SHELL_CACHE = 'gotardo-shell-v2';
const API_CACHE = 'gotardo-api-v2';
const CURRENT_CACHES = [SHELL_CACHE, API_CACHE];
const SHELL = ['/', '/dashboard', '/login', '/register', '/familia', '/offline'];

const putInCache = (cacheName, key, res) => {
  if (!res.ok) return;
  const copy = res.clone();
  caches.open(cacheName).then((cache) => cache.put(key, copy));
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => !CURRENT_CACHES.includes(key)).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  if (request.url.includes('/api/v1/')) {
    // Chave só com a URL: o token de acesso muda a cada 15 min, e incluí-lo na
    // chave fazia o cache quase nunca acertar e crescer sem limite.
    event.respondWith(
      fetch(request)
        .then((res) => {
          putInCache(API_CACHE, request.url, res);
          return res;
        })
        .catch(() => caches.match(request.url, { cacheName: API_CACHE })),
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          putInCache(SHELL_CACHE, request, res);
          return res;
        })
        .catch(async () => (await caches.match(request)) || caches.match('/offline')),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          putInCache(SHELL_CACHE, request, res);
          return res;
        }),
    ),
  );
});
