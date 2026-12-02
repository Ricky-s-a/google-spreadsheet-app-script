// src/Code.gs の問題データの読み込み（getQuestions_、findQuestion_）のテスト。
// データは、複数の言語を持つ架空のもの（実際の src/Questions_*.gs は使わない）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { defineQuestions, registerExtraLangs } = require('./helpers/questions-setup');

const CODE_GS = path.join(__dirname, '..', 'src', 'Code.gs');

function q(lang, no, question) {
  return {
    lang, no, category: 'テスト', question,
    questionReading: '', questionTranslation: '', answer: `回答${no}`, answerReading: '', answerTranslation: '',
  };
}

// 同じプロジェクトのファイルは、1つの共通の空間で動く（別ファイルの定数をそのまま使える）。問題データの定数を定義してから、src/Code.gs を読み込む。
function load(questions) {
  const sandbox = {};
  vm.createContext(sandbox);
  defineQuestions(sandbox, questions);
  vm.runInContext(
    fs.readFileSync(CODE_GS, 'utf8') + '\n;this.__api = { getQuestions_, findQuestion_, DEFAULT_LANG, LANGUAGES, isSupportedLang_, getLanguage_ };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  registerExtraLangs(sandbox, questions);
  const raw = sandbox.__api;
  const plain = x => (x === null ? null : JSON.parse(JSON.stringify(x))); // vm の外の assert で比べられる形にする
  return {
    getQuestions_: lang => plain(raw.getQuestions_(lang)),
    findQuestion_: (lang, no) => plain(raw.findQuestion_(lang, no)),
    DEFAULT_LANG: raw.DEFAULT_LANG,
    LANGUAGES: plain(raw.LANGUAGES),
    isSupportedLang_: raw.isSupportedLang_,
    getLanguage_: lang => plain(raw.getLanguage_(lang)),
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

// ---- 言語の登録表（LANGUAGES） ----

test('言語の登録表：各行が、言語コード・表示名・読みの呼び名を持ち、コードが重複しない。既定の言語が入っている', () => {
  const { LANGUAGES, DEFAULT_LANG } = load([]);
  for (const l of LANGUAGES) {
    assert.deepEqual(Object.keys(l).sort(), ['code', 'name', 'readingLabel']);
    for (const k of ['code', 'name', 'readingLabel']) assert.ok(typeof l[k] === 'string' && l[k] !== '', `${l.code} の ${k}`);
  }
  const codes = LANGUAGES.map(l => l.code);
  assert.equal(new Set(codes).size, codes.length, '言語コードが重複していない');
  assert.ok(codes.includes(DEFAULT_LANG));
});

test('isSupportedLang_：登録表にある言語だけ true。表にない値・空・文字列以外・大文字小文字違いは false', () => {
  const { isSupportedLang_ } = load([]);
  assert.equal(isSupportedLang_('zh-CN'), true);
  for (const bad of ['xx', '', ' zh-CN', 'zh-cn', 'zh-CN ', null, undefined, 1, {}, ['zh-CN'], '__proto__', 'constructor']) {
    assert.equal(isSupportedLang_(bad), false, JSON.stringify(bad));
  }
});

test('getLanguage_：表にある言語は行を返し、ない値は null', () => {
  const { getLanguage_ } = load([]);
  assert.deepEqual(getLanguage_('zh-CN'), { code: 'zh-CN', name: '中国語（簡体字）', readingLabel: 'ピンイン' });
  assert.equal(getLanguage_('xx'), null);
});

test('登録表にない言語や、不正な値は、空の一覧・null（問題データを読まない）', () => {
  const { getQuestions_, findQuestion_ } = load(DATA);
  for (const lang of ['xx', '', null, undefined, 1, '__proto__', 'constructor', 'toString']) {
    assert.deepEqual(getQuestions_(lang), [], JSON.stringify(lang));
    assert.equal(findQuestion_(lang, 1), null, JSON.stringify(lang));
  }
});

// ---- 言語の追加忘れ・ファイルの貼り忘れ ----

function loadRealCodeOnly() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(CODE_GS, 'utf8') + '\n;this.__api = { getQuestions_, LANGUAGES, QUESTION_SOURCES };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  return sandbox.__api;
}

test('登録表 LANGUAGES と、問題データの読み込み表 QUESTION_SOURCES の言語が、同じ（片方だけ足し忘れない）', () => {
  const api = loadRealCodeOnly();
  assert.deepEqual([...api.LANGUAGES.map(l => l.code)].sort(), [...Object.keys(api.QUESTION_SOURCES)].sort());
});

test('問題データのファイルを貼り忘れたときは、利用者に分かるエラーになる（内部のエラー文をそのまま出さない）', () => {
  const api = loadRealCodeOnly(); // QUESTIONS_ZH_CN を定義していない
  assert.throws(() => api.getQuestions_('zh-CN'), err => {
    assert.equal(err.userFacing, true);
    assert.match(err.message, /zh-CN の問題データがありません/);
    assert.doesNotMatch(err.message, /not defined/);
    return true;
  });
});
