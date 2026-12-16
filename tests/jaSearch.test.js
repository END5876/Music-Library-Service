'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { tempDir } = require('./helpers');

const DATA = tempDir();
process.env.JA_INDEX_FILE = path.join(DATA, 'ja-index.json');
const ja = require('../search/jaIndex');
const { kanaToRomaji } = require('../search/jaText');

test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

// 瀏覽器端的比對程式：在獨立的 context 裡載入
function loadMatcher() {
  const ctx = vm.createContext({});
  ctx.window = ctx;
  for (const f of ['zhFold.js', 'searchMatch.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'), ctx);
  return ctx;
}

const TITLES = [
  'YOASOBI「夜に駆ける」', 'YOASOBI「アイドル」', '千本桜', '群青', 'オーバーライド', '東京フラッシュ', '抹茶ラテ',
  '周杰倫 - 晴天', '死了都要愛', 'American Idol Theme', 'Start Again', '星に願いを',
];

test('假名轉羅馬拼音', () => {
  for (const [k, r] of [['しゃしん', 'shashin'], ['キャット', 'kyatto'], ['ファンタジー', 'fantaji'], ['パーティー', 'pati'], ['ジャズ', 'jazu'], ['シェア', 'shea'], ['ウィ', 'ui']]) {
    assert.equal(kanaToRomaji(k), r, k);
  }
});

test('實際斷詞後,用羅馬拼音與英文意思找得到日文歌', async () => {
  ja._reset();
  assert.equal(ja.lookup(TITLES).pending, true);
  await ja._idle();
  const { alt, pending } = ja.lookup(TITLES);
  assert.equal(pending, false);
  assert.equal('Start Again' in alt, false, '沒有日文的歌名不帶資料');
  assert.equal('死了都要愛' in alt, false, '中文歌名不硬套日文讀音');

  const { MLSearch, zhFold } = loadMatcher();
  assert.equal(MLSearch.addAlt(alt), true);
  assert.equal(MLSearch.addAlt(alt), false, '沒有新資料');
  const find = (q) => [...MLSearch.filter(TITLES, q, zhFold, (t) => t)];
  const has = (q, t) => assert.ok(find(q).includes(t), `「${q}」應該找到 ${t}，實際：${find(q).join('、')}`);

  for (const q of ['yoru ni kakeru', 'yorunikakeru', 'kakeru', 'night', 'yoasobi yoru', 'YOASOBI night']) has(q, TITLES[0]);
  for (const q of ['aidoru', 'yoasobi aidoru', 'idol', 'yoasobi idol']) has(q, TITLES[1]);
  for (const q of ['senbonzakura', 'senbon sakura', 'cherry blossom']) has(q, '千本桜');
  for (const q of ['gunjou', 'gunjo', 'gunjō', 'ultramarine']) has(q, '群青');
  for (const q of ['override']) has(q, 'オーバーライド');
  for (const q of ['tokyo', 'toukyou', 'tokyo flash', 'hurassyu']) has(q, '東京フラッシュ');
  for (const q of ['matcha', 'maccha']) has(q, '抹茶ラテ');
  for (const q of ['hoshi', 'star', 'stars', 'the star']) has(q, '星に願いを');

  assert.equal(find('star')[0], 'Start Again', '歌名直接符合的排前面');
  assert.deepEqual(find('周杰伦'), ['周杰倫 - 晴天'], '繁簡通用不受影響');
  assert.deepEqual(find('oru'), [], '不從詞的中間開始比對');
  assert.equal(find('  ').length, TITLES.length);
});

test('結果存檔,重新啟動不必重算;新歌名才處理', async () => {
  ja._reset();
  const runs = [];
  ja._setRun(async (titles) => { runs.push(titles); return titles.map((t) => [t, 'x\t']); });
  assert.equal(ja.lookup(TITLES).pending, false);
  ja.lookup(['新しい歌', 'English only']);
  await ja._idle();
  assert.deepEqual(runs, [['新しい歌']]);
  assert.equal(ja.lookup(['新しい歌']).alt['新しい歌'], 'x\t');
});

test('處理失敗時停用,不影響清單、也不一直重試', async () => {
  ja._reset();
  let calls = 0;
  ja._setRun(async () => { calls++; throw new Error('測試用失敗'); });
  assert.equal(ja.lookup(['失敗の歌']).pending, true);
  await ja._idle();
  const r = ja.lookup(['失敗の歌', '千本桜']);
  assert.equal(r.pending, false);
  assert.equal('千本桜' in r.alt, true, '已經處理過的照常提供');
  assert.equal(calls, 1);
  ja._setRun(null);
});
