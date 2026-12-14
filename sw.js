// IronSplit service worker – gör appen snabb och användbar offline.
// Din data ligger i telefonens lagring (localStorage) och påverkas inte av uppdateringar.
const CACHE = 'ironsplit-v66';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './fig3d.min.js', './models/man.glb', './models/kvinna.glb', './assets/fonts/fonts.css', './assets/fonts/Archivo-400-900.woff2', './assets/fonts/AtkinsonHyperlegible-400.woff2', './assets/fonts/AtkinsonHyperlegible-700.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return; // API-anrop går direkt till nätet
  if (req.mode === 'navigate') {
    // Nätet först, så att nya versioner syns direkt. Offline: senast sparade versionen.
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // gymredskapen och tvillingens bilder hämtas när en övning visas första gången och sparas sedan för offline
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok && (req.url.includes('/models/gym/') || req.url.includes('/assets/'))) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  })));
});
