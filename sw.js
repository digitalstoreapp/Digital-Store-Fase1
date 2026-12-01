/* Digital Store — Service Worker
   Sube CACHE_VERSION cada vez que publiques cambios importantes (opcional,
   ya que la estrategia network-first hace que casi nunca haga falta). */
const CACHE_VERSION = 'v6';
const CACHE_NAME = `digital-store-${CACHE_VERSION}`;
// Caché APARTE para las fotos de Cloudinary: no se borra al subir CACHE_VERSION,
// así las fotos ya vistas siguen disponibles al instante (y sin conexión).
const IMG_CACHE = 'digital-store-img-v1';
const IMG_MAX = 400; // máximo de fotos guardadas; al pasarse se borran las más antiguas

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  // NO se llama a self.skipWaiting() aqui: el Service Worker nuevo debe quedarse
  // en estado "waiting" hasta que la app (index.html) le mande el mensaje SKIP_WAITING,
  // lo cual ocurre solo cuando el gestor toca el boton "Actualizar" del banner.
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL).catch(() => {}))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME && k !== IMG_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function trimImgCache(cache) {
  const keys = await cache.keys();
  if (keys.length > IMG_MAX) {
    await Promise.all(keys.slice(0, keys.length - IMG_MAX).map(k => cache.delete(k)));
  }
}

// Fotos de Cloudinary: primero la copia guardada (instantáneo); si no existe, se descarga
// una vez y se guarda. Se pide en modo CORS para que la respuesta no sea "opaca"
// (las opacas ocupan mucha cuota de almacenamiento en el teléfono).
async function cloudinaryImage(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res && res.ok) {
      cache.put(req.url, res.clone()).then(() => trimImgCache(cache)).catch(() => {});
    }
    return res;
  } catch (e) {
    return fetch(req);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (url.hostname === 'res.cloudinary.com' && !req.headers.has('range')) {
    event.respondWith(cloudinaryImage(req));
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isAppShell = isSameOrigin && (
    req.mode === 'navigate' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('manifest.webmanifest')
  );

  if (isAppShell) {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() =>
        caches.match(req).then(r => r || caches.match('./index.html'))
      )
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(res => {
        if (res && res.status === 200 && isSameOrigin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
