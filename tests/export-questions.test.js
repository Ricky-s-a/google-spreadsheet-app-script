// scripts/export-questions.gs（問題データの書き出し）のテスト。
// データは、すべて架空のもの。実際の問題データは使わない。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_GS = path.join(__dirname, '..', 'src', 'Code.gs');
const EXPORT_GS = path.join(__dirname, '..', 'scripts', 'export-questions.gs');

// src/Code.gs（CONFIG を使うため）と、書き出しのスクリプトを、同じ場所で読み込む
function load(sandbox = {}) {
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(CODE_GS, 'utf8'), sandbox, { filename: 'src/Code.gs' });
  vm.runInContext(
    fs.readFileSync(EXPORT_GS, 'utf8') +
      '\n;this.__api = { splitReadingAndTranslation_, buildQuestions_, formatQuestionsSource_, questionsConstName_, exportQuestions };',
    sandbox,
    { filename: 'scripts/export-questions.gs' },
  );
  const raw = sandbox.__api;
  // vm の中で作られたオブジェクトは、assert.deepEqual で別の実体として扱われるため、JSON を通して返す
  const plain = x => JSON.parse(JSON.stringify(x));
  return {
    splitReadingAndTranslation_: cell => plain(raw.splitReadingAndTranslation_(cell)),
    buildQuestions_: (rows, lang) => plain(raw.buildQuestions_(rows, lang)),
    formatQuestionsSource_: questions => raw.formatQuestionsSource_(questions),
    questionsConstName_: lang => raw.questionsConstName_(lang),
    exportQuestions: () => raw.exportQuestions(),
  };
}

const api = load();

function row(no, overrides = {}) {
  return {
    no: String(no), category: 'テスト', question: `質問${no}`, questionReading: 'ni hao (こんにちは)',
    answer: `回答${no}`, answerReading: 'xie xie (ありがとう)', ...overrides,
  };
}

test('「読み（和訳）」を、読みと和訳に分ける（全角の括弧）', () => {
  assert.deepEqual(api.splitReadingAndTranslation_('nǐ hǎo（こんにちは）'),
    { ok: true, reading: 'nǐ hǎo', translation: 'こんにちは' });
});

test('「読み(和訳)」を、読みと和訳に分ける（半角の括弧）', () => {
  assert.deepEqual(api.splitReadingAndTranslation_('nǐ hǎo (こんにちは)'),
    { ok: true, reading: 'nǐ hǎo', translation: 'こんにちは' });
});

test('和訳の中に括弧があっても、最初の括弧から最後の括弧までを和訳にする', () => {
  const r = api.splitReadingAndTranslation_('ni hao（こんにちは（丁寧））');
  assert.equal(r.ok, true);
  assert.equal(r.reading, 'ni hao');
  assert.equal(r.translation, 'こんにちは（丁寧）');
});

test('複数行のセルは、行ごとに分けて、行の数をそろえる', () => {
  const r = api.splitReadingAndTranslation_('yi (いち)\nër (に)\nsān (さん)');
  assert.deepEqual(r, { ok: true, reading: 'yi\nër\nsān', translation: 'いち\nに\nさん' });
});

test('和訳が途中で改行されていても、セル全体で分ける', () => {
  const r = api.splitReadingAndTranslation_('ni hao （こんにちは\nお元気ですか）');
  assert.equal(r.ok, true);
  assert.equal(r.reading, 'ni hao');
  assert.equal(r.translation, 'こんにちは\nお元気ですか');
});

test('行ごとの組が混ざったセルは、誤って1組として分けず、分けられないとして一覧に回す', () => {
  const cells = [
    'a（x）\nb（）',                    // 2行目の和訳が空
    '読みだけの行\nb（和訳）',           // 1行目が読みだけ
    'a（x）\nb（y）\nc',                 // 3行目に括弧が無い
    'a（x）と（y）',                     // 閉じたあとに続きがある（組が2つ）
    'a（x（y）',                         // 括弧の数が合わない
  ];
  for (const cell of cells) {
    const r = api.splitReadingAndTranslation_(cell);
    assert.equal(r.ok, false, JSON.stringify(cell));
    assert.equal(r.reading, cell);
    assert.equal(r.translation, '');
  }
});

test('和訳が途中で改行され、和訳の中に括弧があるセルは、セル全体で分ける', () => {
  const r = api.splitReadingAndTranslation_('ni hao （こんにちは（丁寧）\nお元気ですか）');
  assert.deepEqual(r, { ok: true, reading: 'ni hao', translation: 'こんにちは（丁寧）\nお元気ですか' });
});

test('空のセルは、空の読みと和訳になる（問題にしない）', () => {
  assert.deepEqual(api.splitReadingAndTranslation_(''), { ok: true, reading: '', translation: '' });
  assert.deepEqual(api.splitReadingAndTranslation_(null), { ok: true, reading: '', translation: '' });
});

test('括弧が無い・和訳が空・読みが空のセルは、分けられない（元の文字を読みに残す）', () => {
  for (const cell of ['ni hao', 'ni hao ()', '（こんにちは）']) {
    const r = api.splitReadingAndTranslation_(cell);
    assert.equal(r.ok, false, cell);
    assert.equal(r.reading, cell);
    assert.equal(r.translation, '');
  }
});

test('問題の一覧に、形式どおりの項目だけが入る（個人の記録は入らない）', () => {
  const { questions, problems } = api.buildQuestions_([
    { ...row(1), status: '完了', doneDate: '2026-01-01', memo: 'm', corrected: 'c', expressions: 'e' },
  ], 'zh-CN');
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(questions[0]), [
    'lang', 'no', 'category', 'question', 'questionReading', 'questionTranslation',
    'answer', 'answerReading', 'answerTranslation',
  ]);
  assert.equal(questions[0].lang, 'zh-CN');
  assert.equal(questions[0].no, 1);
  assert.equal(questions[0].questionReading, 'ni hao');
  assert.equal(questions[0].questionTranslation, 'こんにちは');
  assert.equal(questions[0].answerTranslation, 'ありがとう');
});

test('分けられないセルは、No. と項目の一覧に出る', () => {
  const { questions, problems } = api.buildQuestions_([
    row(1), row(2, { questionReading: 'ni hao' }), row(3, { answerReading: 'xie xie' }),
  ], 'zh-CN');
  assert.equal(questions.length, 3);
  assert.deepEqual(problems.map(p => [p.no, p.field]), [['2', 'questionReading'], ['3', 'answerReading']]);
});

test('必須の項目が空・No. の重複・No. が数でない行は、一覧に出る', () => {
  const { questions, problems } = api.buildQuestions_([
    row(1), row(1), row(2, { question: '' }), row('x'), row(4, { category: ' ' }),
  ], 'zh-CN');
  // 必須が空の行は、手で直せるように、問題にも残す（一覧にも出す）。重複した2つ目と、No. が数でない行は入れない
  assert.deepEqual(questions.map(q => q.no), [1, 2, 4]);
  assert.deepEqual(problems.map(p => [p.no, p.field]), [
    ['1', 'no'], ['2', 'question'], ['x', 'no'], ['4', 'category'],
  ]);
});

test('全部の項目が空の行（空行）は、問題にも一覧にも入れない', () => {
  const blank = { no: '', category: '', question: '', questionReading: '', answer: '', answerReading: '' };
  const { questions, problems } = api.buildQuestions_([row(1), blank], 'zh-CN');
  assert.equal(questions.length, 1);
  assert.deepEqual(problems, []);
});

test('No. が空でも、ほかの項目に値がある行は、落とさずに一覧に出す（問題には入れない）', () => {
  const { questions, problems } = api.buildQuestions_([row(1), row('', { question: 'メモ' })], 'zh-CN');
  assert.equal(questions.length, 1);
  assert.deepEqual(problems.map(p => [p.no, p.field]), [['（空）', 'no']]);
});

test('No. は、数字だけの正の整数だけを受け付ける（1e2、0x10、1.0、0、-1 は一覧に出す）', () => {
  const rows = ['1e2', '0x10', '1.0', '0', '-1', '007'].map(n => row(n));
  const { questions, problems } = api.buildQuestions_(rows, 'zh-CN');
  assert.equal(questions.length, 0);
  assert.equal(problems.length, 6);
});

test('No. が重複したときは、先に出た行を使い、2つ目を一覧に出す', () => {
  const { questions, problems } = api.buildQuestions_([row(1, { question: '先' }), row(1, { question: '後' })], 'zh-CN');
  assert.deepEqual(questions.map(q => q.question), ['先']);
  assert.deepEqual(problems.map(p => [p.no, p.field]), [['1', 'no']]);
});

test('問題は No. の順に並ぶ', () => {
  const { questions } = api.buildQuestions_([row(3), row(1), row(2)], 'zh-CN');
  assert.deepEqual(questions.map(q => q.no), [1, 2, 3]);
});

test('出力は、const QUESTIONS_ZH_CN = [...] の形の、Apps Script として読める文になる', () => {
  const { questions } = api.buildQuestions_([row(1), row(2, { question: '引用符"と\\と改行\nを含む' })], 'zh-CN');
  const source = api.formatQuestionsSource_(questions);
  assert.match(source, /^\/\/ 問題データ/);
  assert.match(source, /\nconst QUESTIONS_ZH_CN = \[/);
  const ctx = vm.createContext({});
  vm.runInContext(source + '\n;this.__result = QUESTIONS_ZH_CN;', ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.__result)), questions);
});

// ---- exportQuestions（シートを読んで、ダイアログに出す）----

function sheetFrom(dataRows) {
  // 見出し行は6行目（CONFIG.HEADER_ROW）、B列（2列目）から L列まで
  const grid = [];
  for (let i = 0; i < 5; i++) grid.push([]);
  grid.push(['', 'No.', 'カテゴリー', '質問', 'ピンイン', '回答', 'ピンイン', '状態', '完了日', '自作日記メモ', '添削後', '表現']);
  for (const d of dataRows) grid.push(['', ...d]);
  const requested = [];
  return {
    requested,
    getLastRow: () => grid.length,
    getRange: (r, c, nr, nc) => ({
      getDisplayValues: () => requested.push({ r, c, nr, nc }) &&
        Array.from({ length: nr }, (_, i) =>
          Array.from({ length: nc }, (_, j) => String((grid[r - 1 + i] || [])[c - 1 + j] ?? ''))),
    }),
  };
}

function loadWithSheet(sheet) {
  const shown = {};
  const logs = [];
  const sandbox = {
    SpreadsheetApp: {
      getActive: () => ({ getSheetByName: name => (name === '3行日記質問リスト100' ? sheet : null) }),
      getUi: () => ({ showModalDialog: (html, title) => { shown.html = html.content; shown.title = title; } }),
    },
    HtmlService: {
      createHtmlOutput: content => ({
        content,
        setWidth() { return this; },
        setHeight() { return this; },
      }),
    },
    console: { log: m => logs.push(m) },
  };
  return { api: load(sandbox), shown, logs };
}

test('exportQuestions：ダイアログに、書き出した文と、要確認の一覧が出る', () => {
  const sheet = sheetFrom([
    ['1', 'テスト', '質問1', 'ni hao (こんにちは)', '回答1', 'xie xie (ありがとう)', 'DONE_SECRET', 'DATE_SECRET', 'MEMO_SECRET', 'CORR_SECRET', 'EXPR_SECRET'],
    ['2', 'テスト', '質問2', 'ni hao', '回答2', 'xie xie (ありがとう)', '', '', '', '', ''],
  ]);
  const { api: a, shown, logs } = loadWithSheet(sheet);
  a.exportQuestions();
  assert.equal(shown.title, '問題データの書き出し');
  assert.match(shown.html, /2件の問題を書き出しました/);
  assert.match(shown.html, /No\.2：questionReading/);
  assert.match(shown.html, /const QUESTIONS_ZH_CN = /);
  // 個人の記録は、出力に入らない
  assert.doesNotMatch(shown.html, /_SECRET/);
  // ログには、件数だけを書く（問題の中身は書かない）
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /質問|回答/);
});

test('exportQuestions：読む範囲は B〜G列の6列だけ（個人の記録の列は読まない）', () => {
  const sheet = sheetFrom([
    ['1', 'テスト', '質問1', 'ni hao (こんにちは)', '回答1', 'xie xie (ありがとう)', 'a', 'b', 'c', 'd', 'e'],
  ]);
  const { api: a } = loadWithSheet(sheet);
  a.exportQuestions();
  assert.deepEqual(sheet.requested, [{ r: 7, c: 2, nr: 1, nc: 6 }]);
});

test('exportQuestions：ダイアログに出す文は、HTML として解釈されない', () => {
  const sheet = sheetFrom([
    ['1', 'テスト', '<script>alert(1)</script>', 'ni hao (こんにちは)', '回答1', 'xie xie (ありがとう)', '', '', '', '', ''],
  ]);
  const { api: a, shown } = loadWithSheet(sheet);
  a.exportQuestions();
  assert.doesNotMatch(shown.html, /<script>/);
  assert.match(shown.html, /&lt;script&gt;/);
});

test('exportQuestions：シートが無いときは、分かるエラーになる', () => {
  const { api: a } = loadWithSheet(null);
  assert.throws(() => a.exportQuestions(), /シートが見つかりません/);
});

test('書き出しのスクリプトは、個人の記録を読む列（状態以降）を使わない', () => {
  const source = fs.readFileSync(EXPORT_GS, 'utf8');
  for (const field of ['status', 'doneDate', 'memo', 'corrected', 'expressions']) {
    // CONFIG.FIELDS の全項目を行に入れるが、出力の項目（buildQuestions_ の返り値）には使わない
    assert.doesNotMatch(source, new RegExp(`row\\.${field}\\b`), field);
  }
});

test('言語コードから、定数の名前が決まる（zh-CN → QUESTIONS_ZH_CN、ja-x-osaka → QUESTIONS_JA_X_OSAKA）', () => {
  assert.equal(api.questionsConstName_('zh-CN'), 'QUESTIONS_ZH_CN');
  assert.equal(api.questionsConstName_('ja-x-osaka'), 'QUESTIONS_JA_X_OSAKA');
});
