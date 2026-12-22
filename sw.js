// 改了任何檔案就把版本號 +1，手機才會更新
const V = 'gymlog-v1', OCR = 'gymlog-ocr-1';
const SHELL = ['./', 'index.html', 'app.css', 'data.js', 'inbody.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const VENDOR = ['vendor/tesseract.min.js', 'vendor/worker.min.js', 'vendor/tesseract-core-simd-lstm.wasm.js', 'vendor/eng.traineddata.gz'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  // 同一個 github.io 網域可能有別的網站，只清自己的快取
  for (const k of await caches.keys()) if (k.startsWith('gymlog-') && k !== V && k !== OCR) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => {
  if (e.data === 'warm') e.waitUntil(caches.open(OCR).then(async c => {
    for (const u of VENDOR) if (!await c.match(u)) await c.add(u);
  }).catch(() => {}));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const hit = await (await caches.open(V)).match(e.request, { ignoreSearch: true }) || await (await caches.open(OCR)).match(e.request);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok && e.request.url.includes('/vendor/')) (await caches.open(OCR)).put(e.request, res.clone());
    return res;
  })());
});
