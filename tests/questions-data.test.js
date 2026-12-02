// src/Questions_zh-CN.gs（問題データ）の形式を確かめるテスト。形式は docs/questions-format.md を見ること。
// 実際のデータを読むが、中身は表示しない（失敗したときも、No. と項目名だけを出す）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const QUESTIONS_GS = path.join(__dirname, '..', 'src', 'Questions_zh-CN.gs');

// 形式で決めた9項目（これ以外の項目は入れない）
const FIELDS = [
  'lang', 'no', 'category', 'question', 'questionReading', 'questionTranslation',
  'answer', 'answerReading', 'answerTranslation',
];
// 必須の項目（空だと不可）。読みと和訳は、元のセルが空なら空でよい。
const REQUIRED = ['lang', 'no', 'category', 'question', 'answer'];
// 個人の記録の項目（問題データには入れない。記録はユーザーごとの記録シートに保存する）
const PERSONAL_FIELDS = ['status', 'doneDate', 'memo', 'corrected', 'expressions'];
const KNOWN_LANGS = ['zh-CN'];

function loadQuestions() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(QUESTIONS_GS, 'utf8') + '\n;this.__q = QUESTIONS_ZH_CN;', sandbox, { filename: 'src/Questions_zh-CN.gs' });
  return JSON.parse(JSON.stringify(sandbox.__q)); // vm の外の assert で比べられる形にする
}

const questions = loadQuestions();

test('QUESTIONS_ZH_CN は、1問以上の配列', () => {
  assert.ok(Array.isArray(questions));
  assert.ok(questions.length > 0);
});

test('すべての問題が、形式の9項目だけを持つ（個人の記録の項目は無い）', () => {
  const bad = questions
    .filter(x => JSON.stringify(Object.keys(x).sort()) !== JSON.stringify([...FIELDS].sort()))
    .map(x => `No.${x.no}`);
  assert.deepEqual(bad, [], `項目が合わない問題：${bad.join(', ')}`);
  for (const x of questions) {
    for (const f of PERSONAL_FIELDS) assert.ok(!(f in x), `No.${x.no} に個人の記録の項目 ${f} がある`);
  }
});

test('すべての問題に言語コード（lang）があり、今は zh-CN だけ', () => {
  const bad = questions.filter(x => !KNOWN_LANGS.includes(x.lang)).map(x => `No.${x.no}`);
  assert.deepEqual(bad, [], `言語コードが正しくない問題：${bad.join(', ')}`);
});

test('No. は正の整数で、同じ言語の中で重複しない', () => {
  const bad = questions.filter(x => !Number.isInteger(x.no) || x.no <= 0).map(x => String(x.no));
  assert.deepEqual(bad, [], `No. が正の整数でない問題：${bad.join(', ')}`);
  const seen = new Set();
  const dup = [];
  for (const x of questions) {
    const key = `${x.lang}:${x.no}`;
    if (seen.has(key)) dup.push(key);
    seen.add(key);
  }
  assert.deepEqual(dup, [], `No. が重複している：${dup.join(', ')}`);
});

test('必須の項目（lang、no、category、question、answer）が空でない', () => {
  const bad = [];
  for (const x of questions) {
    for (const f of REQUIRED) {
      if (String(x[f]).trim() === '') bad.push(`No.${x.no} ${f}`);
    }
  }
  assert.deepEqual(bad, [], `必須の項目が空：${bad.join(', ')}`);
});

test('すべての項目の値は、文字列（No. は整数）', () => {
  const bad = [];
  for (const x of questions) {
    for (const f of FIELDS) {
      if (f === 'no') continue;
      if (typeof x[f] !== 'string') bad.push(`No.${x.no} ${f}`);
    }
  }
  assert.deepEqual(bad, [], `文字列でない項目：${bad.join(', ')}`);
});

test('読み（ピンイン）に、分けられなかった括弧が残っていない', () => {
  const bad = [];
  for (const x of questions) {
    for (const f of ['questionReading', 'answerReading']) {
      if (/[（()）]/.test(x[f])) bad.push(`No.${x.no} ${f}`);
    }
  }
  assert.deepEqual(bad, [], `読みに括弧が残っている：${bad.join(', ')}`);
});

test('読みと和訳の行の数が、そろっている', () => {
  const lines = s => (s === '' ? 0 : s.split('\n').length);
  const bad = [];
  for (const x of questions) {
    if (lines(x.questionReading) !== lines(x.questionTranslation)) bad.push(`No.${x.no} question`);
    if (lines(x.answerReading) !== lines(x.answerTranslation)) bad.push(`No.${x.no} answer`);
  }
  assert.deepEqual(bad, [], `読みと和訳の行の数が違う：${bad.join(', ')}`);
});
