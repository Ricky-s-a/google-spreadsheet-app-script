// src/Questions_<言語コード>.gs（問題データ）の形式を確かめるテスト。形式は docs/questions-format.md を見ること。
// 実際のデータを読むが、中身は表示しない（失敗したときも、No. と項目名だけを出す）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 形式で決めた9項目（これ以外の項目は入れない）
const FIELDS = [
  'lang', 'no', 'category', 'question', 'questionReading', 'questionTranslation',
  'answer', 'answerReading', 'answerTranslation',
];
// 必須の項目（空だと不可）。読みと和訳は、元のセルが空なら空でよい。
const REQUIRED = ['lang', 'no', 'category', 'question', 'answer'];
// 個人の記録の項目（問題データには入れない。記録はユーザーごとの記録シートに保存する）
const PERSONAL_FIELDS = ['status', 'doneDate', 'memo', 'corrected', 'expressions'];

// 問題データのある言語。言語を足すときは、ここに1行足す。
const LANG_FILES = [
  { lang: 'zh-CN', file: 'Questions_zh-CN.gs', constName: 'QUESTIONS_ZH_CN' },
  { lang: 'en-GB', file: 'Questions_en-GB.gs', constName: 'QUESTIONS_EN_GB' },
  { lang: 'es', file: 'Questions_es.gs', constName: 'QUESTIONS_ES' },
  { lang: 'ko', file: 'Questions_ko.gs', constName: 'QUESTIONS_KO' },
  { lang: 'ja', file: 'Questions_ja.gs', constName: 'QUESTIONS_JA' },
  { lang: 'ja-x-osaka', file: 'Questions_ja-x-osaka.gs', constName: 'QUESTIONS_JA_X_OSAKA' },
  { lang: 'ja-x-hakata', file: 'Questions_ja-x-hakata.gs', constName: 'QUESTIONS_JA_X_HAKATA' },
];

function loadQuestions(file, constName) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8') + `
;this.__q = ${constName};`, sandbox, { filename: `src/${file}` });
  return JSON.parse(JSON.stringify(sandbox.__q)); // vm の外の assert で比べられる形にする
}

for (const { lang, file, constName } of LANG_FILES) {
  const questions = loadQuestions(file, constName);
  const t = (name, fn) => test(`[${lang}] ${name}`, fn);


  t(`${constName} は、1問以上の配列`, () => {
    assert.ok(Array.isArray(questions));
    assert.ok(questions.length > 0);
  });

  t('すべての問題が、形式の9項目だけを持つ（個人の記録の項目は無い）', () => {
    const bad = questions
      .filter(x => JSON.stringify(Object.keys(x).sort()) !== JSON.stringify([...FIELDS].sort()))
      .map(x => `No.${x.no}`);
    assert.deepEqual(bad, [], `項目が合わない問題：${bad.join(', ')}`);
    for (const x of questions) {
      for (const f of PERSONAL_FIELDS) assert.ok(!(f in x), `No.${x.no} に個人の記録の項目 ${f} がある`);
    }
  });

  t(`すべての問題の言語コード（lang）が、${lang} である`, () => {
    const bad = questions.filter(x => x.lang !== lang).map(x => `No.${x.no}`);
    assert.deepEqual(bad, [], `言語コードが正しくない問題：${bad.join(', ')}`);
  });

  t('No. は正の整数で、同じ言語の中で重複しない', () => {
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

  t('必須の項目（lang、no、category、question、answer）が空でない', () => {
    const bad = [];
    for (const x of questions) {
      for (const f of REQUIRED) {
        if (String(x[f]).trim() === '') bad.push(`No.${x.no} ${f}`);
      }
    }
    assert.deepEqual(bad, [], `必須の項目が空：${bad.join(', ')}`);
  });

  t('すべての項目の値は、文字列（No. は整数）', () => {
    const bad = [];
    for (const x of questions) {
      for (const f of FIELDS) {
        if (f === 'no') continue;
        if (typeof x[f] !== 'string') bad.push(`No.${x.no} ${f}`);
      }
    }
    assert.deepEqual(bad, [], `文字列でない項目：${bad.join(', ')}`);
  });

  t('読みに、分けられなかった括弧が残っていない', () => {
    const bad = [];
    for (const x of questions) {
      for (const f of ['questionReading', 'answerReading']) {
        if (/[（()）]/.test(x[f])) bad.push(`No.${x.no} ${f}`);
      }
    }
    assert.deepEqual(bad, [], `読みに括弧が残っている：${bad.join(', ')}`);
  });

  t('読みがあれば、読みと和訳の行の数がそろっている', () => {
    const lines = s => (s === '' ? 0 : s.split('\n').length);
    const bad = [];
    for (const x of questions) {
      // 読みが空の言語（英語など）は、行の数を比べない
      if (x.questionReading !== '' && lines(x.questionReading) !== lines(x.questionTranslation)) bad.push(`No.${x.no} question`);
      if (x.answerReading !== '' && lines(x.answerReading) !== lines(x.answerTranslation)) bad.push(`No.${x.no} answer`);
    }
    assert.deepEqual(bad, [], `読みと和訳の行の数が違う：${bad.join(', ')}`);
  });
}
