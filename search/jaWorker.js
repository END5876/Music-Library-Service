'use strict';
// search/jaWorker.js — 在獨立執行緒載入斷詞器與辭典，處理完這一批歌名就結束，記憶體隨之釋放（見 jaIndex.js）
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { parentPort, workerData } = require('worker_threads');
const { describe } = require('./jaText');

(async () => {
  const { TokenizerBuilder } = await import('@patdx/kuromoji');
  const { default: NodeDictionaryLoader } = await import('@patdx/kuromoji/node');
  const dicPath = path.join(__dirname, '..', 'node_modules', '@patdx', 'kuromoji', 'dict');
  const tokenizer = await new TokenizerBuilder({ loader: new NodeDictionaryLoader({ dic_path: dicPath }) }).build();
  const dict = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'ja-en.json.gz'))).toString('utf8'));
  parentPort.postMessage(workerData.map((title) => {
    try { return [title, describe(title, (s) => tokenizer.tokenize(s), dict)]; } catch { return [title, '']; }
  }));
})().catch((err) => { setImmediate(() => { throw err; }); });
