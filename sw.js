/* Atlas SAP · service worker. Troque VERSION a cada release para renovar o cache. */
const VERSION = '1.2.0';
const CACHE = 'atlas-sap-' + VERSION;
const CORE = [
  './', './index.html', './manifest.webmanifest', './atlas-sap-logo.svg',
  './assets/style.css', './assets/i18n.js', './assets/sync.js', './assets/app.js',
  './content/_init.js', './content/catalog.js', './content/glossary.js', './content/sources.js',
  './content/core.pt.js', './content/core.en.js', './content/core.es.js',
  './content/sd.pt.js', './content/sd.en.js', './content/sd.es.js',
  './content/mm.pt.js', './content/mm.en.js', './content/mm.es.js',
  './content/fi.pt.js', './content/fi.en.js', './content/fi.es.js',
  './content/co.pt.js', './content/co.en.js', './content/co.es.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/maskable-192.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'
];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('atlas-sap-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !FONT_HOSTS.includes(url.hostname)) return;
  /* Nunca cachear chamadas da API de sincronização (mesmo se hospedada na mesma origem). */
  if (same && (url.pathname.startsWith('/auth/') || url.pathname === '/progress' || url.pathname === '/health')) return;

  /* Página: rede primeiro, para a versão nova aparecer logo; cache se estiver offline. */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  /* Demais arquivos e fontes: responde do cache e atualiza em segundo plano. */
  e.respondWith(
    caches.open(CACHE).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }))
  );
});
