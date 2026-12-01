// src/Code.gs の記録シートの、列の探し方（見出しの名前）と、行の探し方（言語＋No.）のテスト。
// データは、すべて架空のもの。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('./helpers/record-sheet-mock');

const HEADERS = ['言語', 'No.', 'ステータス', '完了日', '自作日記メモ', '添削後', '表現', '最終更新日時'];

// 記録シートを作って、ID と、見出しの名前で探した列を返す
function setup() {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  const columns = m.api.getRecordColumns_(id);
  return { m, id, columns };
}

// ---- 列を見出しの名前で探す ----

test('作ったばかりの記録シートでは、見出しの並びどおりの列が見つかる', () => {
  const { columns } = setup();
  assert.deepEqual(columns, { lang: 0, no: 1, status: 2, doneDate: 3, memo: 4, corrected: 5, expressions: 6, updatedAt: 7 });
});

test('列の並びを入れ替えても、見出しの名前で正しい列が見つかる', () => {
  const { m, id } = setup();
  // 見出しを逆の並びにして、さらに間に別の列（見出しなし）を挟む
  m.setGrid(id, [['表現', '添削後', '自作日記メモ', '完了日', 'ステータス', '', 'No.', '言語']]);
  assert.deepEqual(m.api.getRecordColumns_(id), {
    expressions: 0, corrected: 1, memo: 2, doneDate: 3, status: 4, no: 6, lang: 7, updatedAt: 8, // 見出しが無い「最終更新日時」は、末尾に足される
  });
});

test('見出しの前後の空白があっても、列が見つかる', () => {
  const { m, id } = setup();
  m.setGrid(id, [HEADERS.map(h => ` ${h} `)]);
  assert.equal(m.api.getRecordColumns_(id).no, 1);
});

test('必要な見出しが無いとき：どの見出しかが分かるエラーになる（「言語」も同じ）', () => {
  for (const missing of HEADERS.filter(h => h !== '最終更新日時')) { // 最終更新日時だけは、無ければ自動で足す（#44）
    const { m, id } = setup();
    m.setGrid(id, [HEADERS.filter(h => h !== missing)]);
    assert.throws(() => m.api.getRecordColumns_(id), err => {
      assert.equal(err.message, `記録の表に、列「${missing}」が見つかりません。記録を保存した表の1行目を確認してください。`);
      assert.ok(!err.message.includes(id), 'ID を含めない');
      return true;
    }, missing);
  }
});

test('同じ見出しが2つ以上あるときは、どの列か決められないので、エラーになる', () => {
  const { m, id } = setup();
  m.setGrid(id, [[...HEADERS, 'ステータス']]);
  assert.throws(() => m.api.getRecordColumns_(id), {
    message: '記録の表に、列「ステータス」が複数あります。1つだけ残してください。',
  });
});

test('見出し行が空のとき（作成の途中で失敗した場合）は、見出しを書いて補う', () => {
  const { m, id } = setup();
  m.setGrid(id, []);
  assert.equal(m.api.getRecordColumns_(id).lang, 0);
  assert.deepEqual(m.getGrid(id)[0], HEADERS);
});

test('「最終更新日時」の見出しが無い（この列ができる前の）記録シートでは、見出し行の末尾に足して補う（#44）', () => {
  const { m, id } = setup();
  m.setGrid(id, [HEADERS.slice(0, 7), ['zh-CN', '1', '完了']]);
  assert.equal(m.api.getRecordColumns_(id).updatedAt, 7);
  assert.deepEqual(m.getGrid(id)[0], HEADERS);
  assert.deepEqual(m.getGrid(id)[1], ['zh-CN', '1', '完了']); // 既存の行は変えない
});

test('「最終更新日時」が既にあるときは、見出しを足さない', () => {
  const { m, id } = setup();
  m.writes.length = 0;
  m.api.getRecordColumns_(id);
  assert.deepEqual(m.writes, []);
});

test('列の並びを入れ替えたシートで見出しを足すと、今ある列の右隣に入る（ほかの列を上書きしない）', () => {
  const { m, id } = setup();
  m.setGrid(id, [['表現', '添削後', '自作日記メモ', '完了日', 'ステータス', 'No.', '言語']]);
  assert.equal(m.api.getRecordColumns_(id).updatedAt, 7);
  assert.deepEqual(m.getGrid(id)[0], ['表現', '添削後', '自作日記メモ', '完了日', 'ステータス', 'No.', '言語', '最終更新日時']);
});

// ---- 行を「言語＋No.」で探す ----

function withRecords(records) {
  const { m, id, columns } = setup();
  m.setGrid(id, [HEADERS, ...records]);
  return { m, id, columns };
}

test('「言語＋No.」で、行番号（1始まり）が見つかる', () => {
  const { m, id, columns } = withRecords([
    ['zh-CN', '1', '完了'],
    ['zh-CN', '2', '勉強中'],
    ['zh-CN', '3', '未着手'],
  ]);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 1), 2);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 3), 4);
});

test('言語が違えば、同じ No. でも別の記録として扱う（別の行になる）', () => {
  const { m, id, columns } = withRecords([
    ['zh-CN', '1', '完了'],
    ['en', '1', '勉強中'],
    ['en', '2', '未着手'],
  ]);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 1), 2);
  assert.equal(m.api.findRecordRow_(id, columns, 'en', 1), 3);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 2), 0); // 2 は en にだけある
  assert.equal(m.api.findRecordRow_(id, columns, 'en', 2), 4);
});

test('記録が無い「言語＋No.」は 0（見出し行だけのシートでも 0）', () => {
  const { m, id, columns } = withRecords([]);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 1), 0);
  assert.equal(m.api.findRecordRow_(id, columns, 'ja', 1), 0);
});

test('列の並びを入れ替えたシートでも、「言語＋No.」で行が見つかる', () => {
  const { m, id } = setup();
  m.setGrid(id, [
    ['表現', 'No.', '言語', 'ステータス', '完了日', '自作日記メモ', '添削後'],
    ['', '5', 'zh-CN', '完了'],
    ['', '5', 'en', '勉強中'],
  ]);
  const columns = m.api.getRecordColumns_(id);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 5), 2);
  assert.equal(m.api.findRecordRow_(id, columns, 'en', 5), 3);
});

test('No. は文字列でも、前後の空白があっても探せる。1.0 や 01 は同じ No. として扱わない', () => {
  const { m, id, columns } = withRecords([['zh-CN', '1', '完了']]);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', '1'), 2);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', ' 1 '), 2);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', '1.0'), 0);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', '01'), 0);
});

test('空・null・長すぎる No. は、エラーになる', () => {
  const { m, id, columns } = withRecords([['zh-CN', '1', '完了']]);
  for (const no of ['', '  ', null, undefined, '1'.repeat(21)]) {
    assert.throws(() => m.api.findRecordRow_(id, columns, 'zh-CN', no), /問題の No\. が正しくありません/);
  }
});

test('言語が空・未指定のときは、言語の列が空の行に一致させず、エラーにする', () => {
  const { m, id, columns } = withRecords([['', '1', '完了'], ['zh-CN', '2', '勉強中']]);
  for (const lang of ['', '  ', null, undefined, 1]) {
    assert.throws(() => m.api.findRecordRow_(id, columns, lang, 1), /問題の言語が正しくありません/);
  }
});

test('同じ「言語＋No.」の行が複数あるときは、エラーになる（更新できない）', () => {
  const { m, id, columns } = withRecords([
    ['zh-CN', '1', '完了'],
    ['zh-CN', '1', '勉強中'],
  ]);
  assert.throws(() => m.api.findRecordRow_(id, columns, 'zh-CN', 1), /同じ問題（No\.1）の行が複数あります/);
});

test('途中に空の行があっても、行番号がずれない', () => {
  const { m, id, columns } = withRecords([
    ['zh-CN', '1', '完了'],
    [],
    ['zh-CN', '3', '未着手'],
  ]);
  assert.equal(m.api.findRecordRow_(id, columns, 'zh-CN', 3), 4);
});

// ---- 列の文字 ----

test('columnLetter_：0 → A、25 → Z、26 → AA、51 → AZ、52 → BA', () => {
  const { m } = setup();
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(n => m.api.columnLetter_(n)),
    ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});
