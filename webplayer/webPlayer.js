'use strict';
// webplayer/webPlayer.js
// ─────────────────────────────────────────────────────────────
// 瀏覽器音樂串流播放器（Web Player）。
//
// 為什麼要另外做一組路由，而不是直接用 /api/music/*：
//   瀏覽器的 <audio src="..."> 沒辦法帶自訂 header（x-music-lib-key），
//   所以網頁改用「Discord 登入 → HttpOnly Cookie」驗證；Bot 之間的內部 API
//   完全不受影響。
//
// 預設關閉：只有 Discord 登入設定好才會掛載，避免服務一旦有公開網域
// 就意外把整個音樂庫曝露出去。任何 Discord 帳號都能登入；標「管理員」的路由只限 OWNER_USER_ID。
//
// 環境變數：見 webAuth.js（DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET / PUBLIC_BASE_URL / OWNER_USER_ID …）
//
// 這個檔案只負責組裝與曲目清單／靜態頁／音檔串流；其餘拆在同資料夾（各檔開頭有自己的路由說明，完整清單見 README）：
//   webAuth.js         Discord 登入、管理員、Cookie、主畫面 App 的代碼交接（/auth/*、/web/api/me、POST /auth/logout）
//   onlineRoutes.js    線上串流 API（/web/api/capabilities|search|info、/web/play）
//   playlistRoutes.js  播放清單 API（/web/api/playlists/*，每個帳號各自一份）
//   uploadRoutes.js    音檔上傳（/web/api/upload*；管理員；可選私人上傳 .private/<uid>/，只有本人看得到）
//   ../search/jaIndex.js    日文歌名的羅馬拼音與英文意思（/web/api/list 與 /web/api/playlists 會帶上 alt，前端搜尋用）
//   durationStore.js   歌曲長度快取（ffprobe 讀取，/web/api/list 會帶上 duration）
//   libraryManageRoutes.js  音樂庫管理：移動（收藏到資料夾）／重新命名／刪除（/web/api/library/*；管理員）
//   ../botSync/routes.js    Bot 正在播放＋遠端控制（/web/api/bots/*；管理員）
//
// 本檔路由：
//   GET  /player             播放器頁面（純靜態，不含任何音樂庫資料）
//   GET  /web/api/list       曲目清單（需登入）
//   GET  /web/stream/*       串流音檔，支援 Range 拖曳進度（需登入）
//   GET  /web/api/status     服務狀態（管理員；內容同 /api/music/status，見 status.js）

const fs = require('fs');
const path = require('path');
const express = require('express');
const online = require('../ytdlp/onlineStream');
const { mountWebAuth } = require('./webAuth');
const { mountOnlineRoutes } = require('./onlineRoutes');
const { mountPlaylists } = require('./playlistRoutes');
const { mountUploadRoutes } = require('./uploadRoutes');
const { mountLibraryManageRoutes } = require('./libraryManageRoutes');
const durationStore = require('./durationStore');
const jaIndex = require('../search/jaIndex');
const { mountWebApi: mountBotWebApi } = require('../botSync/routes');

function mountWebPlayer(app, { store, libSecret, status, botHub }) {
  const auth = mountWebAuth(app, { libSecret });
  if (!auth) return false;
  const { requireWebAuth, requireWebAdmin, requireAdminPage, isAdmin } = auth;

  // 私人上傳只限管理員本人（OWNER_USER_ID）：其他帳號、只帶內部金鑰的呼叫端（沒有 id）一律不帶 uid，私人路徑會被拒絕
  const privateScope = (req) => (req.webUser && req.webUser.admin && req.webUser.id ? { uid: req.webUser.id } : {});

  app.get('/', (req, res) => res.redirect('/player'));
  app.use('/player-assets', express.static(path.join(__dirname, '..', 'public'), { index: false, maxAge: 0 }));
  app.get('/manifest.webmanifest', (req, res) => {
    res.type('application/manifest+json');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, '..', 'public', 'manifest.webmanifest'));
  });
  // Service Worker 必須由根路徑提供才能控制整個網站（離線開啟播放器頁面用）
  app.get('/player-sw.js', (req, res) => {
    res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/', 'X-ML-Version': swVersion });
    res.sendFile(path.join(__dirname, '..', 'public', 'sw.js'));
  });
  // 這一版的版本號(sw.js 的 VERSION)只在這裡讀一次,同時交給頁面(meta)和 /player-sw.js 的回應標頭:
  // Service Worker 裝好新版時,前端拿兩者比對,判斷頁面是不是真的過期
  // (頁面是網路優先載入的,多半已經是新版,不該每次部署後都叫使用者重新載入)
  const swVersion = (fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1] || '';
  if (!swVersion) console.warn('⚠️ [MusicLibrary] 讀不到 sw.js 的 VERSION,「有新版本」提示會在每次更新後都出現');
  const playerHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'player.html'), 'utf8')
    .replace('<meta name="ml-version" content="">', `<meta name="ml-version" content="${swVersion}">`);
  app.get('/player', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(playerHtml);
  });

  app.get('/web/api/list', requireWebAuth, async (req, res) => {
    try {
      // 管理員本人的私人上傳（.private/<uid>/）只會出現在自己的清單裡；其他人、Bot 的 /api/music/list 都看不到
      const scope = privateScope(req);
      const files = scope.uid ? [...await store.listAll(), ...await store.listPrivate(scope.uid)] : await store.listAll();
      // duration:歌曲長度(秒),還沒讀到的曲目不帶;durationsPending=true 表示背景還在讀,前端可稍後再要一次
      const { durations, pending } = durationStore.lookup(files, (fn) => store.resolveForRead(fn, scope));
      const ja = jaIndex.lookup(files.map((f) => f.name));
      res.set('Cache-Control', 'no-store');
      res.json({
        files: files.map(({ filename, name, size, private: priv }) => {
          const duration = durations.get(filename);
          const f = duration ? { filename, name, size, duration } : { filename, name, size };
          if (priv) f.private = true;
          if (store.isCachePath(filename)) f.cache = true; // 線上播放時自動存下的，空間不夠時會被清掉
          return f;
        }),
        durationsPending: pending,
        alt: ja.alt, // 歌名 → 羅馬拼音與英文意思,只有日文歌名才有
        altPending: ja.pending,
      });
    } catch (err) {
      console.error('❌ [MusicLibrary] /web/api/list 失敗:', err);
      res.status(500).json({ error: '音樂庫清單沒有載入成功，請稍後再試一次。' });
    }
  });

  // res.sendFile 內建 Range / If-Range / ETag，<audio> 拖曳進度靠它
  app.get('/web/stream/*', requireWebAuth, (req, res) => {
    try {
      const absPath = store.resolveForRead(req.params[0], privateScope(req));
      if (!absPath) return res.status(404).json({ error: '找不到這首歌的檔案，可能已被移除。' });
      store.touchCache(absPath); // 播放＝使用中，延後被快取清理（LRU）
      res.sendFile(absPath, { dotfiles: 'allow', headers: { 'Cache-Control': 'private, max-age=3600' } }, (err) => {
        if (err && !res.headersSent) {
          if (store.isNotFoundError(err)) return res.status(404).json({ error: '找不到這首歌的檔案，可能已被移除。' });
          console.error('❌ [MusicLibrary] 串流失敗:', err.message);
          res.status(500).json({ error: '這首串流中斷了，請再試一次。' });
        }
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  mountOnlineRoutes(app, { requireWebAuth });

  mountPlaylists(app, { requireWebAuth, online, privateScope });
  // 以下會影響所有人（共用音樂庫、Bot 所在的伺服器）或屬於內部資訊：只限管理員（OWNER_USER_ID）
  mountUploadRoutes(app, { store, requireWebAuth: requireWebAdmin, requireWebPage: requireAdminPage });
  mountLibraryManageRoutes(app, { store, requireWebAuth: requireWebAdmin, privateScope });
  if (botHub) {
    mountBotWebApi(app, {
      hub: botHub, requireWebAuth: requireWebAdmin, isAuthenticated: isAdmin,
      store, isAllowedUrl: online.isAllowedUrl, cleanUrl: online.cleanUrl,
    });
  }

  if (status) {
    app.get('/web/api/status', requireWebAdmin, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json(await status.collect());
    });
  }

  return true;
}

module.exports = { mountWebPlayer };
