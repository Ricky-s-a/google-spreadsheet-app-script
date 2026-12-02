// テスト用の架空の問題データを、Apps Script と同じ形（言語ごとの定数と、登録表）にして、vm の空間に入れる。
// 実際の問題データ（src/Questions_*.gs）は使わない。zh-CN、en-GB、es、ko、ja、ja-x-osaka、ja-x-hakata 以外の言語の問題を渡したときは、その言語を、テストの中だけで登録表に足す。
const vm = require('node:vm');

// Code.gs を読み込む「前」に呼ぶ（Questions_*.gs に当たる定数を定義する）
function defineQuestions(sandbox, questions) {
  const zh = questions.filter(q => q.lang === 'zh-CN');
  vm.runInContext(`const QUESTIONS_ZH_CN = ${JSON.stringify(zh)};`, sandbox, { filename: 'Questions_zh-CN.gs' });
  const gb = questions.filter(q => q.lang === 'en-GB');
  vm.runInContext(`const QUESTIONS_EN_GB = ${JSON.stringify(gb)};`, sandbox, { filename: 'Questions_en-GB.gs' });
  const es = questions.filter(q => q.lang === 'es');
  vm.runInContext(`const QUESTIONS_ES = ${JSON.stringify(es)};`, sandbox, { filename: 'Questions_es.gs' });
  const ko = questions.filter(q => q.lang === 'ko');
  vm.runInContext(`const QUESTIONS_KO = ${JSON.stringify(ko)};`, sandbox, { filename: 'Questions_ko.gs' });
  const ja = questions.filter(q => q.lang === 'ja');
  vm.runInContext(`const QUESTIONS_JA = ${JSON.stringify(ja)};`, sandbox, { filename: 'Questions_ja.gs' });
  const ja_x_osaka = questions.filter(q => q.lang === 'ja-x-osaka');
  vm.runInContext(`const QUESTIONS_JA_X_OSAKA = ${JSON.stringify(ja_x_osaka)};`, sandbox, { filename: 'Questions_ja-x-osaka.gs' });
  const ja_x_hakata = questions.filter(q => q.lang === 'ja-x-hakata');
  vm.runInContext(`const QUESTIONS_JA_X_HAKATA = ${JSON.stringify(ja_x_hakata)};`, sandbox, { filename: 'Questions_ja-x-hakata.gs' });
}

// Code.gs を読み込んだ「後」に呼ぶ（zh-CN、en-GB、es、ko、ja、ja-x-osaka、ja-x-hakata 以外の言語を、テストの中だけで登録する）
function registerExtraLangs(sandbox, questions) {
  const langs = [...new Set(questions.map(q => q.lang))].filter(l => !['zh-CN', 'en-GB', 'es', 'ko', 'ja', 'ja-x-osaka', 'ja-x-hakata'].includes(l));
  langs.forEach((lang, i) => {
    const list = questions.filter(q => q.lang === lang);
    vm.runInContext(
      `LANGUAGES.push({ code: ${JSON.stringify(lang)}, name: 'テスト言語', readingLabel: '読み' });\n` +
      `const QUESTIONS_EXTRA_${i} = ${JSON.stringify(list)};\n` +
      `QUESTION_SOURCES[${JSON.stringify(lang)}] = () => QUESTIONS_EXTRA_${i};`,
      sandbox, { filename: `Questions_${lang}.gs` });
  });
}

// 全言語の問題を、まとめて返す（問題データが書き込みで変わらないことの確認に使う）
const ALL_QUESTIONS_SOURCE = '[].concat(...Object.keys(QUESTION_SOURCES).map(k => QUESTION_SOURCES[k]()))';

module.exports = { defineQuestions, registerExtraLangs, ALL_QUESTIONS_SOURCE };
