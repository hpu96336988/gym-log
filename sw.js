// 改了任何檔案就把版本號 +1，手機才會更新
const V = 'gymlog-v15';
const SHELL = ['./', 'index.html', 'app.css', 'data.js', 'inbody.js', 'app.js', 'manifest.webmanifest', 'gymlog-192.png', 'gymlog-512.png', 'inbody270.png', 'digits270.png'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  // 同一個 github.io 網域可能有別的網站，只清自己的快取
  for (const k of await caches.keys()) if (k.startsWith('gymlog-') && k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
