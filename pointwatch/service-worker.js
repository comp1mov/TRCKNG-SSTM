'use strict';
const cacheName = 'toollab-pointwatch-0.3.0';
const assets = ['./', './index.html', './watch.css?v=0.3.0', './store.js?v=0.3.0', './cloud.js', './watch.js?v=0.3.0',
  '../v2/auth-config.js', '../v2/vendor/supabase-2.116.0.js', '../v2/fonts/RobotoMono-Medium.ttf',
  '../v2/fonts/RobotoDigits-Medium.ttf'];
const shell = new Set(assets.map(asset => new URL(asset, self.registration.scope).href));
self.addEventListener('install', event => {
  const requests = assets.map(path => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('toollab-pointwatch-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  if (request.method !== 'GET' || !shell.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(url.href, response.clone());
      return response;
    } catch {
      return await cache.match(url.href) || Response.error();
    }
  })());
});
