// Lets the installed app open offline, and takes files shared from other apps.
// Trips are not here: the page keeps them in IndexedDB.
const APP = 'heatway-app', MAP = 'heatway-map', SHARED = 'heatway-shared';
const FILES = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const MAP_HOST = 'tiles.openfreemap.org';
const MAX_MAP_FILES = 1200;

self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  if (url.origin === location.origin) {
    if (request.method === 'POST' && url.pathname.endsWith('/share')) e.respondWith(takeShared(request));
    else if (request.method === 'GET') e.respondWith(appFile(e, request));
  } else if (url.host === MAP_HOST && request.method === 'GET') e.respondWith(mapFile(e, request, url));
});

/** Opens at once from the saved copy, and fetches a newer one for next time. */
async function appFile(e, request) {
  const cache = await caches.open(APP), key = request.mode === 'navigate' ? './' : request;
  const saved = await cache.match(key);
  const fresh = fetch(request).then(async r => { if (r.ok && !r.redirected) await cache.put(key, r.clone()); return r; });
  if (!saved) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  return saved;
}

/** Tiles, fonts and icons have dated or fixed addresses, so a saved copy is good. The style and tile list can change. */
async function mapFile(e, request, url) {
  const cache = await caches.open(MAP), saved = await cache.match(request);
  const fixed = /\.(pbf|png|webp|jpg)$|\/sprites\//.test(url.pathname);
  if (saved && fixed) return saved;
  try {
    const r = await fetch(request);
    if (r.ok) e.waitUntil(cache.put(request, r.clone()).then(() => trim(cache)));
    return r;
  } catch (error) {
    if (saved) return saved;
    throw error;
  }
}
let puts = 0;
/** Drops the oldest tiles, but never the style and tile list, which are needed to draw anything. */
async function trim(cache) {
  if (++puts % 50) return;
  const tiles = (await cache.keys()).filter(k => /\/\d+\/\d+\/\d+\.\w+$/.test(new URL(k.url).pathname));
  await Promise.all(tiles.slice(0, Math.max(0, tiles.length - MAX_MAP_FILES)).map(k => cache.delete(k)));
}

/** Keeps shared files until the page has imported them. */
async function takeShared(request) {
  const files = (await request.formData()).getAll('files').filter(f => f instanceof File);
  const cache = await caches.open(SHARED);
  await Promise.all(files.map((f, i) => cache.put(`./shared/${Date.now()}-${i}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name) } }))));
  return Response.redirect('./?shared', 303);
}
