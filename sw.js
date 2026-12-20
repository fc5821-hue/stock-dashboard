// 加入主畫面用的 service worker：網路優先，只在離線時才用最後一次快取的頁面，資料不會變舊
const CACHE = 'stock-dash-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./manifest.webmanifest', './icon.svg']))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('stock-dash-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url), scope = new URL(self.registration.scope).pathname;
  if (r.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(scope) || r.mode !== 'navigate') return;
  e.respondWith(fetch(r, {cache: 'no-store'}).then(res => {
    if (res.ok && (u.pathname === scope || u.pathname === scope + 'index.html')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./', copy)); }
    return res;
  }).catch(() => caches.match('./').then(res => res || new Response('目前離線，且還沒有可用的快取頁面，請連上網路後再開啟。', {status: 503, headers: {'Content-Type': 'text/plain;charset=utf-8'}}))));
});
