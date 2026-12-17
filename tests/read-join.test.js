// 読み込み（src/Code.gs の getRows_ と doGet）のテスト：問題データと記録を「言語＋No.」でつなぐ。
// データは、すべて架空のもの。実際の Google のサービスには触れない。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock, apiError } = require('./helpers/record-sheet-mock');

const KEYS = ['answer', 'answerReading', 'answerTranslation', 'category', 'corrected', 'doneDate', 'expressions', 'lang', 'memo', 'no', 'question', 'questionReading', 'questionTranslation', 'status', 'updatedAt'];
const HEADERS = ['言語', 'No.', 'ステータス', '完了日', '自作日記メモ', '添削後', '表現', '最終更新日時'];

function q(no, lang = 'zh-CN') {
  return {
    lang, no, category: `カテゴリ${no}`, question: `質問${no}`, questionReading: `qp${no}`, questionTranslation: `質問の和訳${no}`,
    answer: `回答${no}`, answerReading: `ap${no}`, answerTranslation: `回答の和訳${no}`,
  };
}

// 問題 No.1〜3（zh-CN）と No.1（en）を持つモックを作り、記録の行を置く
function setup(records = [], opts = {}) {
  const m = createMock({ questions: [q(1), q(2), q(3), q(1, 'en')], ...opts });
  const id = m.api.getRecordSpreadsheetId_();
  m.setGrid(id, [HEADERS, ...records]);
  return { m, id };
}

test('画面に渡す形：言語コードとモデル回答の和訳を含み、値はすべて文字列', () => {
  const { m } = setup([['zh-CN', '1', '完了', '2026-11-01', 'メモ', '添削', '表現']]);
  const rows = m.api.getRows_();
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), KEYS);
    for (const k of KEYS) assert.equal(typeof r[k], 'string', k);
  }
});

test('問題と記録が「言語＋No.」でつながる', () => {
  const { m } = setup([
    ['zh-CN', '2', '勉強中', '', 'メモ2', '添削2', '表現2'],
    ['zh-CN', '1', '完了', '2026-11-01', 'メモ1', '', ''],
  ]);
  const [r1, r2] = m.api.getRows_();
  assert.deepEqual(r1, {
    lang: 'zh-CN', no: '1', category: 'カテゴリ1', question: '質問1', questionReading: 'qp1', questionTranslation: '質問の和訳1', answer: '回答1', answerReading: 'ap1', answerTranslation: '回答の和訳1',
    status: '完了', doneDate: '2026-11-01', memo: 'メモ1', corrected: '', expressions: '', updatedAt: '',
  });
  assert.equal(r2.status, '勉強中');
  assert.equal(r2.memo, 'メモ2');
  assert.equal(r2.corrected, '添削2');
});

test('問題の並びは、問題データのままになる（記録の並びに左右されない）', () => {
  const { m } = setup([['zh-CN', '3', '完了'], ['zh-CN', '1', '復習中']]);
  assert.deepEqual(m.api.getRows_().map(r => r.no), ['1', '2', '3']);
});

test('言語が違えば、同じ No. でも別の記録：ほかの言語の記録は、zh-CN の問題につながらない', () => {
  const { m } = setup([['en', '1', '完了', '2026-11-01', 'enのメモ', '', '']]);
  const r1 = m.api.getRows_().find(r => r.no === '1');
  assert.equal(r1.status, '未着手');
  assert.equal(r1.memo, '');
  assert.equal(r1.doneDate, '');
});

test('記録に行が無い問題も返る（記録は空、ステータスは「未着手」）', () => {
  const { m } = setup([]);
  const rows = m.api.getRows_();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => [r.status, r.doneDate, r.memo, r.corrected, r.expressions]),
    [['未着手', '', '', '', ''], ['未着手', '', '', '', ''], ['未着手', '', '', '', '']]);
});

test('ステータスが空・知らない値の行は「未着手」として返す（画面が扱えない値を渡さない）', () => {
  const { m } = setup([['zh-CN', '1', ''], ['zh-CN', '2', 'へんな値']]);
  assert.deepEqual(m.api.getRows_().map(r => r.status), ['未着手', '未着手', '未着手']);
});

test('問題データに無い「言語＋No.」の記録は、返さない', () => {
  const { m } = setup([['zh-CN', '99', '完了'], ['zh-CN', '1', '完了']]);
  const rows = m.api.getRows_();
  assert.equal(rows.length, 3);
  assert.ok(!rows.some(r => r.no === '99'));
});

test('同じ「言語＋No.」の行が複数あっても、表示はできる（先にある行を使う）', () => {
  const { m } = setup([['zh-CN', '1', '完了'], ['zh-CN', '1', '勉強中']]);
  assert.equal(m.api.getRows_()[0].status, '完了');
});

test('No. や言語の前後の空白、途中の空行があっても、つながる', () => {
  const { m } = setup([[' zh-CN ', ' 1 ', '完了'], [], ['zh-CN', '2', '勉強中']]);
  assert.deepEqual(m.api.getRows_().map(r => r.status), ['完了', '勉強中', '未着手']);
});

test('列の並びが違う記録シートでも、見出しの名前で正しく読む', () => {
  const { m, id } = setup();
  m.setGrid(id, [['表現', '完了日', 'No.', '言語', 'ステータス', '添削後', '自作日記メモ'], ['表現1', '2026-11-02', '1', 'zh-CN', '完了']]);
  const r1 = m.api.getRows_()[0];
  assert.equal(r1.expressions, '表現1');
  assert.equal(r1.doneDate, '2026-11-02');
  assert.equal(r1.status, '完了');
});

test('記録の改行や記号は、そのまま渡す', () => {
  const { m } = setup([['zh-CN', '1', '完了', '', 'あ\nい', '=1+1', '<b>']]);
  const r = m.api.getRows_()[0];
  assert.equal(r.memo, 'あ\nい');
  assert.equal(r.corrected, '=1+1');
  assert.equal(r.expressions, '<b>');
});

test('標準のサービス（SpreadsheetApp.getActive など）は、読み込みで呼ばない', () => {
  const { m } = setup([['zh-CN', '1', '完了']]);
  m.api.getRows_();
  m.api.doGet();
  assert.equal(m.counters.standardServices, 0);
});

test('初めて開いたユーザーでも、記録シートが作られて、全問が「未着手」で返る', () => {
  const m = createMock({ questions: [q(1), q(2)] });
  const rows = m.api.getRows_();
  assert.equal(m.counters.create, 1);
  assert.deepEqual(rows.map(r => r.status), ['未着手', '未着手']);
});

test('許可されていないユーザーには、問題も返さず、記録シートも作らない', () => {
  const m = createMock({ activeUser: 'other@example.com', questions: [q(1)] });
  assert.throws(() => m.api.getRows_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
  assert.deepEqual(m.log, []);
});

test('メールアドレスが空のときも、返さない', () => {
  const m = createMock({ activeUser: '', questions: [q(1)] });
  assert.throws(() => m.api.getRows_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

test('doGet：許可されていないユーザーには、通常画面ではなく拒否画面（#139）を返す', () => {
  const m = createMock({ activeUser: 'other@example.com', questions: [q(1)] });
  const out = m.api.doGet();
  assert.match(out.html, /アクセス権がありません/);
  assert.match(out.html, /other@example\.com/); // 今開いているアカウントを表示する
  assert.match(out.html, /別のアカウントを選んで開き直す/);
  assert.equal(m.templates.length, 0); // 通常画面は作らない
  assert.equal(m.counters.create, 0);
});

test('doGet：権限の不足は、決まったメッセージを画面に出す（内部の詳細は出さない）', () => {
  const m = createMock({ questions: [q(1)] });
  const id = m.api.getRecordSpreadsheetId_();
  m.faults.get = apiError(403, `Insufficient Permission for ${id}`);
  const out = m.api.doGet();
  assert.equal(out.html, m.api.RECORD_MESSAGES.permission);
  assert.ok(!out.html.includes(id));
});

test('doGet：記録の読み込みに失敗したときも、内部の詳細は出さず、決まったメッセージを出す', () => {
  const m = createMock({ questions: [q(1)] });
  const id = m.api.getRecordSpreadsheetId_();
  m.faults.valuesGet = apiError(500, `Backend Error ${id}`);
  const out = m.api.doGet();
  assert.equal(out.html, m.api.RECORD_MESSAGES.unavailable);
  assert.ok(!out.html.includes(id));
});

test('画面を開くときの記録の読み取りは、見出し行と全行を1回で読む（#127）', () => {
  const m = createMock({ questions: [q(1)] });
  m.api.getRows_(); // 初回は記録シートを作る
  m.log.length = 0;
  m.api.getRows_();
  assert.equal(m.log.filter(x => x === 'valuesGet').length, 1);
});

test('doGet：成功したときは、画面（テンプレート）を返す', () => {
  const m = createMock({ questions: [q(1)] });
  const out = m.api.doGet();
  assert.equal(out.html, undefined);
});

test('完了日は、読み込みでは変換せず、記録シートに書かれた文字列のまま返す（日付の形を決めるのは書き込み側）', () => {
  const { m } = setup([['zh-CN', '1', '完了', '2026-11-29'], ['zh-CN', '2', '完了', '2026/1/5']]);
  const rows = m.api.getRows_();
  assert.equal(rows[0].doneDate, '2026-11-29');
  assert.equal(rows[1].doneDate, '2026/1/5');
});
