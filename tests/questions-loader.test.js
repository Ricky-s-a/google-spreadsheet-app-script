// src/Code.gs の問題データの読み込み（getQuestions_、findQuestion_）のテスト。
// データは、複数の言語を持つ架空のもの（実際の src/Questions.gs は使わない）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_GS = path.join(__dirname, '..', 'src', 'Code.gs');

function q(lang, no, question) {
  return {
    lang, no, category: 'テスト', question,
    questionReading: '', questionTranslation: '', answer: `回答${no}`, answerReading: '', answerTranslation: '',
  };
}

// 同じプロジェクトのファイルは、1つの共通の空間で動く（別ファイルの定数をそのまま使える）。QUESTIONS を定義してから、src/Code.gs を読み込む。
function load(questions) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`const QUESTIONS = ${JSON.stringify(questions)};`, sandbox);
  vm.runInContext(
    fs.readFileSync(CODE_GS, 'utf8') + '\n;this.__api = { getQuestions_, findQuestion_, DEFAULT_LANG };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  const raw = sandbox.__api;
  const plain = x => (x === null ? null : JSON.parse(JSON.stringify(x))); // vm の外の assert で比べられる形にする
  return {
    getQuestions_: lang => plain(raw.getQuestions_(lang)),
    findQuestion_: (lang, no) => plain(raw.findQuestion_(lang, no)),
    DEFAULT_LANG: raw.DEFAULT_LANG,
  };
}

const DATA = [
  q('zh-CN', 1, '中国語の質問1'),
  q('zh-CN', 2, '中国語の質問2'),
  q('en', 1, '英語の質問1'),
  q('en', 3, '英語の質問3'),
];

test('既定の言語は zh-CN', () => {
  assert.equal(load(DATA).DEFAULT_LANG, 'zh-CN');
});

test('getQuestions_：指定した言語の問題だけを、並びのまま返す', () => {
  const api = load(DATA);
  assert.deepEqual(api.getQuestions_('zh-CN').map(x => x.no), [1, 2]);
  assert.deepEqual(api.getQuestions_('en').map(x => x.no), [1, 3]);
});

test('getQuestions_：未対応の言語は、空の配列', () => {
  assert.deepEqual(load(DATA).getQuestions_('ja'), []);
  assert.deepEqual(load(DATA).getQuestions_(undefined), []);
});

test('findQuestion_：「言語＋No.」で問題を引ける', () => {
  const api = load(DATA);
  assert.equal(api.findQuestion_('zh-CN', 2).question, '中国語の質問2');
  assert.equal(api.findQuestion_('en', 3).question, '英語の質問3');
});

test('findQuestion_：言語が違えば、同じ No. でも別の問題', () => {
  const api = load(DATA);
  assert.equal(api.findQuestion_('zh-CN', 1).question, '中国語の質問1');
  assert.equal(api.findQuestion_('en', 1).question, '英語の質問1');
});

test('findQuestion_：その言語に無い No. は null（ほかの言語にあっても引かない）', () => {
  const api = load(DATA);
  assert.equal(api.findQuestion_('zh-CN', 3), null); // 3 は en にだけある
  assert.equal(api.findQuestion_('en', 2), null);    // 2 は zh-CN にだけある
  assert.equal(api.findQuestion_('zh-CN', 99), null);
  assert.equal(api.findQuestion_('ja', 1), null);
});

test('findQuestion_：No. は文字列でも、前後の空白があっても引ける', () => {
  const api = load(DATA);
  assert.equal(api.findQuestion_('zh-CN', '2').no, 2);
  assert.equal(api.findQuestion_('zh-CN', ' 2 ').no, 2);
});

test('findQuestion_：空・null・undefined の No. は null', () => {
  const api = load(DATA);
  for (const no of ['', '  ', null, undefined]) assert.equal(api.findQuestion_('zh-CN', no), null);
});

test('findQuestion_：数に見えるだけの文字（1.0、01、1e0）は、同じ No. として扱わない', () => {
  const api = load(DATA);
  for (const no of ['1.0', '01', '1e0']) assert.equal(api.findQuestion_('zh-CN', no), null, no);
});
