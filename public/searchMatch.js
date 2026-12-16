'use strict';
// searchMatch.js — 搜尋比對：歌名直接符合的排前面，接著是用羅馬拼音或英文意思找到的日文歌名。
// 日文歌名的拼音與意思由伺服器算好（alt，格式見 search/jaText.js），隨清單一起送來。
// 必須晚於 zhFold.js、早於 player*.js 載入。
(() => {
  // 英文搜尋字裡沒有鑑別度的字：和其他字一起打時忽略
  const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'and', 'or', 'is']);
  const alts = new Map(); // 歌名 → { starts, loose, words }

  // 各種拼法統一：shi/si、tsu/tu、ou/oo/ō/o、n 的寫法……比對兩邊都轉過再比
  function normRomaji(s) {
    return s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '')
      .replace(/[tc](?=ch)/g, 't')
      .replace(/sh(?=[auoe])/g, 'sy').replace(/shi?/g, (m) => (m === 'shi' ? 'si' : 's'))
      .replace(/ch(?=[auoe])/g, 'ty').replace(/chi?/g, (m) => (m === 'chi' ? 'ti' : 't'))
      .replace(/ts(?=u|$)/g, 't').replace(/dz(?=u)|d(?=u)/g, 'z')
      .replace(/jy?(?=[auoe])/g, 'zy').replace(/j/g, 'z')
      .replace(/fu/g, 'hu').replace(/l/g, 'r').replace(/v/g, 'b')
      .replace(/m(?=[bp])/g, 'n').replace(/nn+/g, 'n')
      .replace(/ou/g, 'o').replace(/([aiueo])\1+/g, '$1');
  }
  // 連濁：千本桜的「桜」唸 zakura，斷詞器給的是 sakura。清濁音視為相同，只給較長的搜尋字用
  const unvoice = (s) => s.replace(/g/g, 'k').replace(/z/g, 's').replace(/d/g, 't').replace(/[bp]/g, 'h');

  function parseAlt(alt) {
    const [romaji = '', english = ''] = alt.split('\t');
    const tokens = romaji.split(' ').filter(Boolean);
    // 從每個詞的開頭往後接起來：「yoru-ni kakeru」→ yorunikakeru、kakeru。只比對開頭，才不會從詞中間亂中
    const starts = tokens.map((_, i) => normRomaji(tokens.slice(i).join('')));
    return { starts, loose: starts.map(unvoice), words: english.split(' ').filter(Boolean) };
  }

  // 收進伺服器給的 { 歌名: alt }；有新的就回傳 true
  function addAlt(map) {
    let added = false;
    for (const [title, alt] of Object.entries(map || {})) {
      if (!alts.has(title)) { alts.set(title, parseAlt(alt)); added = true; }
    }
    return added;
  }

  function romajiHit(a, q) {
    const n = normRomaji(q);
    if (n.length < 2) return false;
    if (a.starts.some((s) => s.startsWith(n))) return true;
    const l = unvoice(n);
    return n.length >= 5 && a.loose.some((s) => s.startsWith(l));
  }
  // 英文要整個字符合（單複數不拘）；打了 5 個字母以上才開始比對字首，免得 star 找到 start
  const englishHit = (a, q) => q.length >= 3
    && a.words.some((w) => w === q || w + 's' === q || w + 'es' === q || q + 's' === w || q + 'es' === w || (q.length >= 5 && w.startsWith(q)));

  function altHit(title, text, q) {
    const a = alts.get(title);
    if (!a) return false;
    if (/^[a-z\u00c0-\u017f0-9\s'’.,!?-]+$/.test(q) && romajiHit(a, q)) return true;
    // 逐字：每個字都要在歌名、拼音或英文意思裡找得到（可以混打，例如「yoasobi idol」）
    let words = q.split(/\s+/).filter(Boolean);
    const main = words.filter((w) => !STOP.has(w));
    if (main.length) words = main;
    return words.every((w) => {
      if (text.includes(w)) return true;
      return /^[a-z\u00c0-\u017f0-9'’-]+$/.test(w) && (romajiHit(a, w) || englishHit(a, w));
    });
  }

  // textOf 要回傳 zhFold 過的文字；titleOf 回傳原本的歌名（對應 alt）
  function filter(list, query, textOf, titleOf) {
    const q = zhFold(query.trim());
    if (!q) return list;
    const direct = [], viaAlt = [];
    for (const it of list) {
      const text = textOf(it);
      if (text.includes(q)) direct.push(it);
      else if (altHit(titleOf(it), text, q)) viaAlt.push(it);
    }
    return direct.concat(viaAlt);
  }

  window.MLSearch = { addAlt, filter };
})();
