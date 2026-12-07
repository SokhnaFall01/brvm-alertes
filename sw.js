// Service worker : appli hors ligne + réception des notifications.
const CACHE = 'brvm-v1';
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))));
  self.clients.claim();
});

// Réseau d'abord (pour avoir la dernière version), cache si pas de connexion.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && !e.request.url.includes('/data/')) caches.open(CACHE).then((c) => c.put(e.request, r.clone()));
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { titre: 'Alertes BRVM', message: e.data ? e.data.text() : '' }; }
  e.waitUntil(
    self.registration.showNotification(d.titre || 'Alertes BRVM', {
      body: d.message || '',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      tag: 'brvm-' + Date.now(),
      data: { url: d.url || './' },
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((liste) => {
      for (const c of liste) if ('focus' in c) return c.focus();
      return self.clients.openWindow(e.notification.data.url || './');
    })
  );
});
