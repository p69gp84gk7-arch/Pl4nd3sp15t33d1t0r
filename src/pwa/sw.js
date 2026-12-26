/**
 * Mémoire hors réseau (« service worker ») : garde sur l'appareil les fichiers de l'application,
 * pour qu'elle s'ouvre tout de suite et même sans réseau, en haut des pistes.
 *
 * - La page elle-même est toujours demandée au site d'abord : on a la dernière version dès
 *   qu'elle est publiée. Sans réseau (ou s'il ne répond pas en 5 secondes), celle de l'appareil.
 * - Les fichiers « assets/ » ont un nom qui change avec leur contenu : ceux de l'appareil suffisent.
 *
 * La liste des fichiers est écrite à la construction (voir vite.config.ts).
 */
const FILES = /* fichiers */ [];
const CACHE = 'plan-des-pistes-app';
const FONTS = 'plan-des-pistes-polices';
const FONT_URL = 'https://demotiles.maplibre.org/font/';
const NAV_TIMEOUT = 5000;
const page = () => new URL('./', self.registration.scope).href;

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const f of FILES) if (!(await cache.match(new URL(f, page()).href))) await cache.add(new URL(f, page()).href);
      // La page en dernier : elle n'est remplacée que quand tous ses fichiers sont là.
      const res = await fetch(page(), { cache: 'reload' });
      if (!res.ok) throw new Error(`page ${res.status}`);
      await cache.put(page(), res);
    })(),
  );
});

// Prend la main quand plus aucune page de l'ancienne version n'est ouverte : on peut ranger.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const keep = new Set([page(), ...FILES.map((f) => new URL(f, page()).href)]);
      for (const r of await cache.keys()) if (!keep.has(r.url)) await cache.delete(r);
      await self.clients.claim();
    })(),
  );
});

async function openPage(req) {
  const saved = await caches.match(page(), { cacheName: CACHE });
  // « no-cache » : on demande toujours au site si une version plus récente existe.
  const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
  if (!saved) return net;
  const late = new Promise((r) => setTimeout(() => r(undefined), NAV_TIMEOUT));
  try {
    const res = await Promise.race([net, late]);
    return res && res.ok ? res : saved;
  } catch {
    return saved;
  }
}

async function saved(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req.url, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    // Seulement l'application (avec ses « ?ecran= », « ?registre= »), pas un autre fichier du site.
    if (new URL(req.url).pathname === new URL(page()).pathname) e.respondWith(openPage(req));
  } else if (req.url.startsWith(`${page()}assets/`)) e.respondWith(saved(req, CACHE));
  // Les lettres des noms écrits sur la carte.
  else if (req.url.startsWith(FONT_URL)) e.respondWith(saved(req, FONTS));
});
