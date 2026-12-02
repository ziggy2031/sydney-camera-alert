// Offline cache for the whole app, including the Sydney street map.
const VERSION = 'camalert-v2';
const FILES = [
  './', 'index.html', 'app.js', 'manifest.webmanifest',
  'lib/maplibre-gl.js', 'lib/maplibre-gl.css', 'lib/pmtiles.js', 'lib/basemaps.js',
  'data/cameras.json', 'map/sydney.pmtiles.part0', 'map/sydney.pmtiles.part1',
  'glyphs/0-255.pbf', 'glyphs/256-511.pbf', 'glyphs/512-767.pbf', 'glyphs/768-1023.pbf', 'glyphs/8192-8447.pbf',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-192-maskable.png', 'icons/icon-512-maskable.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
