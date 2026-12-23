/* Service Worker — Cache dasar untuk offline */
const CACHE = 'mutabaah-v2.9-student-savings';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './api.js',
  './finance-integrity.js',
  './student-savings.js',
  './student-profile.js',
  './finance-billing.js',
  './tpq-grades.js',
  './manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== CACHE).map(k => caches.delete(k))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Jangan cache request ke Apps Script
  if (url.hostname.includes('script.google.com')) return;
  // Network-first untuk HTML/JS, cache fallback
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request))
  );
});