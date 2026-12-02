'use strict';
const cacheName = 'toollab-pointwatch-0.1.0';
const assets = ['./', './index.html', './watch.css', './store.js', './cloud.js', './watch.js',
  '../v2/auth-config.js', '../v2/vendor/supabase-2.116.0.js', '../v2/fonts/JetBrainsMono-Regular.woff2',
  '../v2/fonts/RobotoDigits-Regular.ttf'];
const shell = new Set(assets.map(asset => new URL(asset, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('toollab-pointwatch-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  url.search = '';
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
