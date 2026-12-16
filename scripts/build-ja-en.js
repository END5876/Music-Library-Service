'use strict';
// scripts/build-ja-en.js — 產生 search/ja-en.json.gz（日文單字 → 英文意思，搜尋用）。平常不必執行，要更新辭典時才跑。
//   node scripts/build-ja-en.js <jmdict-eng-*.json> <jmdict-eng-common-*.json>
// 兩個檔案從 https://github.com/scriptin/jmdict-simplified/releases 下載後解壓縮。
// 收錄：常用字全部，加上完整版裡的片假名外來語（ライラック、オーバーライド）與 2～3 字的漢字詞（群青、感電），歌名常見。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [fullPath, commonPath] = process.argv.slice(2);
if (!fullPath || !commonPath) {
  console.error('用法：node scripts/build-ja-en.js <jmdict-eng.json> <jmdict-eng-common.json>');
  process.exit(1);
}

const MAX_SENSES = 2, MAX_GLOSSES = 3, MAX_WORDS = 8;
const STOP = new Set(('a an the to of in on at by for from with as is be are or and not etc esp sth one ones oneself someone something '
  + 'somebody his her its it that this which who into out up used usu also very being having').split(' '));

// 一段釋義 → 單字；太長的是解說不是意思（アイドル的第一個釋義是一整句「performer … with an image cultivated …」）
const glossWords = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\([^)]*\)/g, ' ').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));
const wordsOf = (entry) => {
  const glosses = entry.sense.slice(0, MAX_SENSES)
    .flatMap((s) => s.gloss.slice(0, MAX_GLOSSES))
    .filter((g) => !g.text.startsWith('-')) // 「-ical」「-ish」這類詞綴
    .map((g) => glossWords(g.text))
    .filter((ws) => ws.length <= 4);
  return [...new Set(glosses.sort((a, b) => a.length - b.length).flat())]; // 越短的釋義越準，先收
};

const dict = new Map();
const add = (key, words) => {
  const cur = dict.get(key) || [];
  for (const w of words) if (cur.length < MAX_WORDS && !cur.includes(w)) cur.push(w);
  if (cur.length) dict.set(key, cur);
};

const common = JSON.parse(fs.readFileSync(commonPath, 'utf8')).words;
const sameKana = new Map(); // 讀音 → 有幾個常用字唸這個音；同音字太多的讀音查不準，不收
for (const e of common) for (const k of e.kana) sameKana.set(k.text, (sameKana.get(k.text) || 0) + 1);
for (const e of common) {
  const words = wordsOf(e);
  for (const k of e.kanji) add(k.text, words);
  const usuallyKana = !e.kanji.length || e.sense[0].misc.includes('uk');
  for (const k of e.kana) if (k.text.length > 1 && (usuallyKana || sameKana.get(k.text) === 1)) add(k.text, words);
}
for (const e of JSON.parse(fs.readFileSync(fullPath, 'utf8')).words) {
  const words = wordsOf(e);
  for (const k of e.kanji) if (/^[\u3400-\u9fff\u3005]{2,3}$/.test(k.text) && !dict.has(k.text)) add(k.text, words.slice(0, 4));
  if (e.kanji.length) continue;
  for (const k of e.kana) if (k.text.length > 1 && /^[ァ-ヺー]+$/.test(k.text) && !dict.has(k.text)) add(k.text, words);
}

const out = path.join(__dirname, '..', 'search', 'ja-en.json.gz');
const obj = Object.fromEntries([...dict].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v.join(' ')]));
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(obj), { level: 9 }));
console.log(`${dict.size} 個單字 → ${out}（${Math.round(fs.statSync(out).size / 1024)} KB）`);
