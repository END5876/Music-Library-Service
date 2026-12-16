'use strict';
// search/jaText.js — 把一個日文歌名變成可用英文字母搜尋的字串（純函式，斷詞器與辭典由呼叫端傳入）。
//
//   「夜に駆ける」→ "yoru-ni kakeru\tnight run advance …"
//   Tab 前：羅馬拼音，空白＝詞的開頭（搜尋只從詞的開頭比對），「-」＝助詞等接在前一個詞後面
//   Tab 後：各個詞的英文意思（小寫單字，空白分隔）

const KANA = {
  ア: 'a', イ: 'i', ウ: 'u', エ: 'e', オ: 'o', カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  ガ: 'ga', ギ: 'gi', グ: 'gu', ゲ: 'ge', ゴ: 'go', サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so',
  ザ: 'za', ジ: 'ji', ズ: 'zu', ゼ: 'ze', ゾ: 'zo', タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ダ: 'da', ヂ: 'ji', ヅ: 'zu', デ: 'de', ド: 'do', ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no',
  ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho', バ: 'ba', ビ: 'bi', ブ: 'bu', ベ: 'be', ボ: 'bo',
  パ: 'pa', ピ: 'pi', プ: 'pu', ペ: 'pe', ポ: 'po', マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo',
  ヤ: 'ya', ユ: 'yu', ヨ: 'yo', ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro',
  ワ: 'wa', ヰ: 'i', ヱ: 'e', ヲ: 'o', ン: 'n', ヴ: 'vu', ヵ: 'ka', ヶ: 'ke',
};
const SMALL = { ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o', ャ: 'ya', ュ: 'yu', ョ: 'yo', ヮ: 'wa' };

const toKatakana = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

/** 假名 → 羅馬拼音（平文式）；不是假名的字略過 */
function kanaToRomaji(s) {
  let out = '', double = false;
  for (const c of toKatakana(s)) {
    if (c === 'ッ') { double = true; continue; }
    let r = KANA[c];
    if (!r && SMALL[c]) {
      const v = SMALL[c];
      if (/[ャュョ]/.test(c) && /i$/.test(out)) { // キャ kya、シャ sha、ジャ ja
        out = out.slice(0, -1) + (/(sh|ch|j)i$/.test(out) ? v.slice(1) : v);
        continue;
      }
      if (/[ァィゥェォ]/.test(c) && /[^aiueon]u$|[td][eo]$|(sh|ch|j)i$/.test(out)) { // ファ fa、ティ ti、シェ she
        out = out.slice(0, -1) + v;
        continue;
      }
      r = v;
    }
    if (!r) { double = false; continue; } // 長音「ー」與其他符號
    if (double && /^[^aiueon]/.test(r)) out += r[0];
    double = false;
    out += r;
  }
  return out;
}

const HAN = /[\u3400-\u9fff\u3005]/;
const KANA_RE = /[ぁ-ゖァ-ヺ]/;
/** 有假名或漢字才需要處理 */
const maybeJapanese = (title) => { const s = String(title).normalize('NFKC'); return KANA_RE.test(s) || HAN.test(s); };

const MAX_COMPOUND = 4;

function describe(title, tokenize, dict) {
  const text = String(title).normalize('NFKC');
  if (!maybeJapanese(text)) return '';
  const tokens = tokenize(text);
  // 沒有假名、又有斷詞器不認得的漢字：多半是中文歌名，硬套日文讀音只會讓搜尋結果變亂
  // （或拆成一個字一個字，例如「死了都要愛」）
  if (!KANA_RE.test(text)) {
    const han = tokens.filter((t) => HAN.test(t.surface_form));
    if (han.some((t) => t.word_type === 'UNKNOWN') || han.filter((t) => t.surface_form.length === 1).length >= 3) return '';
  }

  let romaji = '';
  const english = new Set();
  const addEnglish = (key) => {
    if (!Object.hasOwn(dict, key)) return false;
    for (const w of dict[key].split(' ')) english.add(w);
    return true;
  };
  tokens.forEach((t, i) => {
    const s = t.surface_form;
    const particle = t.pos === '助詞' || t.pos === '助動詞';
    let r = '';
    if (/^[a-z0-9]+$/i.test(s)) r = s.toLowerCase();
    else if (KANA_RE.test(s) || HAN.test(s)) {
      // 助詞的「は」「へ」唸 wa、e，要看發音欄；其他詞用讀音欄（發音欄會把長音寫成「ー」）
      const reading = particle ? t.pronunciation || t.reading : t.reading;
      r = kanaToRomaji(reading && reading !== '*' ? reading : HAN.test(s) ? '' : s);
    }
    if (r) romaji += (romaji ? (particle ? '-' : ' ') : '') + r;

    if (particle || !(KANA_RE.test(s) || HAN.test(s))) return;
    // 複合詞整個查得到就一併加入（斷詞器可能把它拆開）
    let compound = s;
    for (let j = i + 1; j < Math.min(tokens.length, i + MAX_COMPOUND); j++) {
      compound += tokens[j].surface_form;
      addEnglish(compound);
    }
    if (t.pos_detail_2 === '人名' && s.length > 1) return; // 人名不查意思
    if (s.length === 1 && !HAN.test(s)) return;
    if (!addEnglish(s) && t.basic_form && t.basic_form !== '*') addEnglish(t.basic_form);
  });
  if (!romaji && !english.size) return '';
  return romaji + '\t' + [...english].join(' ');
}

module.exports = { describe, kanaToRomaji, maybeJapanese };
