'use strict';
// search/jaIndex.js
// 日文歌名的搜尋資料（羅馬拼音＋英文意思），讓網頁播放器用英文字母也找得到日文歌。
//
//   lookup(titles)  回傳 { alt: { 歌名: 資料 }, pending }，格式見 jaText.js；沒有日文的歌名不在裡面。
//                   還沒處理過的歌名排進背景，pending=true 代表前端可以稍後再要一次。
//
// 斷詞器與辭典載入後很占記憶體，所以放在 worker 執行緒，處理完一批就結束。結果存在 JA_INDEX_FILE
// （預設 <repo root>/data/ja-index.json，Docker 內為 /app/data，掛 Volume），重新啟動不必重算。
// 處理失敗時這個功能停用到下次啟動，清單與一般搜尋照常。

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { Worker } = require('worker_threads');
const { maybeJapanese } = require('./jaText');

const FILE = process.env.JA_INDEX_FILE || path.join(__dirname, '..', 'data', 'ja-index.json');
const VERSION = 1;          // 改了 jaText.js 的輸出或辭典就加一，舊結果會全部重算
const MAX_ENTRIES = 20000;  // 超過時丟掉最久沒用到的
const MAX_TITLE = 300;      // 太長的標題不處理

let cache = null;           // Map 歌名 → 資料（''＝處理過、沒有可搜尋的內容）；順序＝最近使用的在後面
let running = false;
let disabled = false;
const queue = new Set();
const idleWaiters = [];

function runWorker(titles) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'jaWorker.js'), { workerData: titles });
    let result = null;
    w.once('message', (m) => { result = m; });
    w.once('error', reject);
    w.once('exit', (code) => (result ? resolve(result) : reject(new Error(`worker 結束（${code}）`))));
  });
}
let run = runWorker;

function load() {
  if (cache) return;
  cache = new Map();
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (j && j.version === VERSION) for (const [k, v] of j.entries) cache.set(k, v);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('❌ [JaIndex] 讀取失敗，將重新處理日文歌名:', err.message);
  }
}

async function save() {
  const tmp = `${FILE}.tmp`;
  try {
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await fsp.writeFile(tmp, JSON.stringify({ version: VERSION, entries: [...cache] }));
    await fsp.rename(tmp, FILE);
  } catch (err) {
    console.error('❌ [JaIndex] 存檔失敗:', err.message);
  }
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.size && !disabled) {
    const batch = [...queue];
    try {
      for (const [title, alt] of await run(batch)) cache.set(title, alt);
      for (const k of cache.keys()) { if (cache.size <= MAX_ENTRIES) break; cache.delete(k); }
      for (const t of batch) queue.delete(t);
      await save();
    } catch (err) {
      disabled = true;
      queue.clear();
      console.error('❌ [JaIndex] 日文歌名處理失敗，這次啟動不提供羅馬拼音／英文搜尋:', err.message);
    }
  }
  running = false;
  idleWaiters.splice(0).forEach((fn) => fn());
}

function lookup(titles) {
  load();
  const alt = Object.create(null);
  let pending = false;
  for (const title of titles) {
    if (typeof title !== 'string' || title in alt) continue;
    const v = cache.get(title);
    if (v !== undefined) {
      cache.delete(title); cache.set(title, v);
      if (v) alt[title] = v;
    } else if (!disabled && title.length <= MAX_TITLE && maybeJapanese(title)) {
      queue.add(title);
      pending = true;
    }
  }
  if (pending) pump();
  return { alt, pending };
}

module.exports = {
  lookup,
  // 測試用
  _setRun(fn) { run = fn || runWorker; },
  _reset() { cache = null; disabled = false; queue.clear(); },
  _idle() { return running ? new Promise((r) => idleWaiters.push(r)) : Promise.resolve(); },
  FILE,
};
