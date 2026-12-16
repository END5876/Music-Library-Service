'use strict';
// sw.js — 讓播放器頁面與清單在離線時仍能開啟（離線音檔本身存在 IndexedDB，由 player.js 處理）
// 由 /player-sw.js 提供（scope 為 /），改版時把 VERSION 加一即可讓舊快取失效。
const VERSION = 'v37';
const SHELL = `ml-shell-${VERSION}`;
const DATA = `ml-data-${VERSION}`;
const SHELL_URLS = [
  '/player',
  '/manifest.webmanifest',
  '/player-assets/player.css',
  '/player-assets/zhFold.js',
  '/player-assets/searchMatch.js',
  '/player-assets/offlineStore.js',
  '/player-assets/downloader.js',
  '/player-assets/playerUi.js',
  '/player-assets/playerDebug.js',
  '/player-assets/playerPlatform.js',
  '/player-assets/playerGestures.js',
  '/player-assets/playerBots.js',
  '/player-assets/playerUpload.js',
  '/player-assets/playerState.js',
  '/player-assets/playerAccount.js',
  '/player-assets/playerLibrary.js',
  '/player-assets/playerQueue.js',
  '/player-assets/playerPlayback.js',
  '/player-assets/playerControls.js',
  '/player-assets/playerSource.js',
  '/player-assets/playerDownloads.js',
  '/player-assets/playerPlaylists.js',
  '/player-assets/playerMenus.js',
  '/player-assets/player.js',
  '/player-assets/icons/icon-192.png',
  '/player-assets/icons/icon-512.png',
  '/player-assets/icons/icon-maskable-512.png',
  '/player-assets/icons/favicon-32.png',
];
const API_PATHS = ['/web/api/list', '/web/api/playlists', '/web/api/capabilities'];
const TIMEOUT_MS = 6000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL)
      .then((c) => c.addAll(SHELL_URLS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 網路優先；網路失敗或逾時才用快取。只快取成功（2xx）的回應，401 之類不會被存起來
function networkFirst(req, cacheName) {
  let netFailed = false; // 真的連不上（不是只是慢）才標成快取
  const net = fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(cacheName).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  }, (err) => { netFailed = true; throw err; });
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT_MS));
  return Promise.race([net, timeout]).catch(async () => {
    const hit = await caches.match(req, { cacheName });
    if (!hit) return net.catch(() => Response.error());
    // 清單等資料因為連不上而改用快取時加上標頭，頁面才分得出「連不上伺服器、看到的是舊資料」；
    // 只是回應太慢（逾時）不算，免得網路慢就把整個音樂庫標成無法播放
    if (cacheName !== DATA || !netFailed) return hit;
    const headers = new Headers(hit.headers);
    headers.set('X-ML-Cached', '1');
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;

  if (req.mode === 'navigate' && (p === '/' || p === '/player')) {
    e.respondWith(networkFirst(req, SHELL).then((res) => res.type === 'error' ? caches.match('/player', { cacheName: SHELL }) : res));
  } else if (p.startsWith('/player-assets/') || p === '/manifest.webmanifest') {
    e.respondWith(networkFirst(req, SHELL));
  } else if (API_PATHS.includes(p)) {
    e.respondWith(networkFirst(req, DATA));
  }
  // 其餘（串流、搜尋、登入…）一律不攔截
});
