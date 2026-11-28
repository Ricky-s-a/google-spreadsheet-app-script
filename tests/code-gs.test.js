const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCodeGs, buildRows } = require('./helpers/apps-script-mock');

const ME = 'tester@example.com';
const OTHER = 'someone-else@example.com';

// 質問1行: [no, category, question, questionPinyin, answer, answerPinyin, status, doneDate, memo, corrected, expressions]
// overrides は添字（0始まり）で指定する: 6=状態, 7=完了日, 8=メモ, 9=添削後, 10=表現
function question(no, overrides = {}) {
  const base = [String(no), '挨拶', `質問${no}`, 'pinyin', `回答${no}`, 'pinyin', '未着手', '', '', '', ''];
  return base.map((v, i) => overrides[i] ?? v);
}

function setup(dataRows, opts = {}) {
  return loadCodeGs({ sheetRows: buildRows(dataRows), allowedUsers: ME, ...opts });
}

// シート上の1行を、フィールド名のオブジェクトで読む（B〜L列）
function cells(sheet, row) {
  const values = sheet.grid[row - 1] || [];
  return {
    no: values[1], status: values[7], doneDate: values[8],
    memo: values[9], corrected: values[10], expressions: values[11],
  };
}

const TODAY = (() => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();

// ---- 権限 ----

test('許可されていないユーザーは、状態を変更できない', () => {
  const { api, env, sheet } = setup([question(1)]);
  env.activeUser = OTHER;
  assert.throws(() => api.updateStatus('1', '完了'), /アクセス権がありません/);
  assert.equal(cells(sheet, 7).status, '未着手');
});

test('許可されていないユーザーは、本文を更新できない', () => {
  const { api, env, sheet } = setup([question(1)]);
  env.activeUser = OTHER;
  assert.throws(() => api.updateText('1', 'memo', 'x', ''), /アクセス権がありません/);
  assert.equal(cells(sheet, 7).memo, '');
});

test('ALLOWED_USERS が未設定なら、全員が閲覧・編集できない', () => {
  const { api, sheet } = setup([question(1)], { allowedUsers: '' });
  assert.throws(() => api.updateStatus('1', '完了'), /アクセス権がありません/);
  assert.equal(cells(sheet, 7).status, '未着手');
});

test('ALLOWED_USERS にカンマ区切りで複数指定できる', () => {
  const { api } = setup([question(1)], { allowedUsers: `${OTHER} , ${ME}` });
  assert.doesNotThrow(() => api.updateStatus('1', '勉強中'));
});

// ---- ステータスと完了日 ----

test('「完了」にすると、完了日に今日の日付が入る', () => {
  const { api, sheet } = setup([question(1)]);
  const res = api.updateStatus('1', '完了');
  assert.equal(res.ok, true);
  assert.equal(cells(sheet, 7).status, '完了');
  assert.equal(cells(sheet, 7).doneDate, TODAY);
});

test('「完了」にするたびに、完了日は今日の日付になる（最後に完了した日）', () => {
  const { api, sheet } = setup([question(1, { 6: '完了', 7: '2026-01-01' })]);
  api.updateStatus('1', '完了');
  assert.equal(cells(sheet, 7).doneDate, TODAY);
});

test('完了→戻す→再度完了で、完了日が今日になる（今週・連続の集計に入る）', () => {
  const { api, sheet } = setup([question(1, { 6: '完了', 7: '2026-01-01' })]);
  api.updateStatus('1', '復習中');
  api.updateStatus('1', '完了');
  assert.equal(cells(sheet, 7).doneDate, TODAY);
});

test('「完了」から別の状態に変えても、完了日は残る（消えて戻せなくなるのを防ぐ）', () => {
  const { api, sheet } = setup([question(1, { 6: '完了', 7: '2026-01-01' })]);
  api.updateStatus('1', '復習中');
  assert.equal(cells(sheet, 7).status, '復習中');
  assert.equal(cells(sheet, 7).doneDate, '2026-01-01');
});

test('「完了」以外から別の状態に変えても、完了日は変わらない', () => {
  const { api, sheet } = setup([question(1, { 6: '勉強中', 7: '2026-01-01' })]);
  api.updateStatus('1', '未着手');
  assert.equal(cells(sheet, 7).doneDate, '2026-01-01');
});

test('ステータスに、定められていない値は入れられない', () => {
  const { api, sheet } = setup([question(1)]);
  assert.throws(() => api.updateStatus('1', '不明'), /ステータスの値が正しくありません/);
  assert.equal(cells(sheet, 7).status, '未着手');
});

test('No. が見つからないと、エラーになる', () => {
  const { api } = setup([question(1)]);
  assert.throws(() => api.updateStatus('99', '完了'), /No\.99 の行が見つかりません/);
});

test('No. が重複していると、更新できない', () => {
  const { api } = setup([question(1), question(1)]);
  assert.throws(() => api.updateStatus('1', '完了'), /重複/);
});

test('No. が空、または長すぎると、エラーになる', () => {
  const { api } = setup([question(1)]);
  assert.throws(() => api.updateStatus('', '完了'), /No\. が正しくありません/);
  assert.throws(() => api.updateStatus('x'.repeat(21), '完了'), /No\. が正しくありません/);
});

test('ステータスの更新は、更新後の行を返す', () => {
  const { api } = setup([question(1)]);
  const res = api.updateStatus('1', '勉強中');
  assert.equal(res.row.no, '1');
  assert.equal(res.row.status, '勉強中');
});

// ---- 本文（メモ・添削後・表現）----

test('本文を保存すると、シートに書かれる', () => {
  const { api, sheet } = setup([question(1)]);
  const res = api.updateText('1', 'memo', '今日は雨でした。', '');
  assert.equal(res.ok, true);
  assert.equal(cells(sheet, 7).memo, '今日は雨でした。');
  assert.equal(res.row.memo, '今日は雨でした。');
});

test('改行は、CRLF も LF もそろえて保存する', () => {
  const { api, sheet } = setup([question(1)]);
  api.updateText('1', 'corrected', 'あ\r\nい\rう', '');
  assert.equal(cells(sheet, 7).corrected, 'あ\nい\nう');
});

test('空の文字で保存すると、セルが空になる', () => {
  const { api, sheet } = setup([question(1, { 8: '前の内容' })]);
  api.updateText('1', 'memo', '', '前の内容');
  assert.equal(cells(sheet, 7).memo, '');
});

test('セルの値が、画面の基準値と違うなら保存しない（競合）', () => {
  const { api, sheet } = setup([question(1, { 8: 'PCで変更された内容' })]);
  const res = api.updateText('1', 'memo', '画面の内容', '古い内容');
  assert.equal(res.ok, false);
  assert.equal(res.conflict, true);
  assert.equal(cells(sheet, 7).memo, 'PCで変更された内容');
  assert.equal(res.row.memo, 'PCで変更された内容');
});

test('基準値が改行を含む場合も、正しく比べる（CRLF と LF の違いで競合にしない）', () => {
  const { api, sheet } = setup([question(1, { 8: 'あ\nい' })]);
  const res = api.updateText('1', 'memo', '新しい', 'あ\r\nい');
  assert.equal(res.ok, true);
  assert.equal(cells(sheet, 7).memo, '新しい');
});

test('編集できない項目は、更新できない', () => {
  const { api } = setup([question(1)]);
  assert.throws(() => api.updateText('1', 'answer', 'x', ''), /この項目は編集できません/);
  assert.throws(() => api.updateText('1', 'status', 'x', ''), /この項目は編集できません/);
});

test('文字列でない値は、受け付けない', () => {
  const { api } = setup([question(1)]);
  assert.throws(() => api.updateText('1', 'memo', 123, ''), /入力の形式/);
  assert.throws(() => api.updateText('1', 'memo', 'x', null), /入力の形式/);
});

test('2000字を超える本文は、保存できない', () => {
  const { api, sheet } = setup([question(1)]);
  assert.throws(() => api.updateText('1', 'memo', 'あ'.repeat(2001), ''), /2000字以内/);
  assert.equal(cells(sheet, 7).memo, '');
});

test('2000字ちょうどは保存できる', () => {
  const { api, sheet } = setup([question(1)]);
  api.updateText('1', 'memo', 'あ'.repeat(2000), '');
  assert.equal(cells(sheet, 7).memo.length, 2000);
});

test('数式として解釈されそうな文字（= や +）も、文字として保存される', () => {
  const { api, sheet } = setup([question(1)]);
  api.updateText('1', 'expressions', '=1+1', '');
  assert.equal(cells(sheet, 7).expressions, '=1+1');
});

// ---- 読み取り ----

test('getRows_ は、空の行を除き、フィールド名のオブジェクトを返す', () => {
  const rows = buildRows([question(1), question(2)]);
  rows.push([]); // 空の行
  rows.push(['', '', '', '', '', '', '', '', '', '', '', '']);
  const { api } = loadCodeGs({ sheetRows: rows, allowedUsers: ME });
  const result = api.getRows_();
  assert.equal(result.length, 2);
  assert.equal(result[0].no, '1');
  assert.equal(result[0].question, '質問1');
  assert.equal(result[1].answer, '回答2');
  assert.deepEqual(Object.keys(result[0]).sort(), [
    'answer', 'answerPinyin', 'category', 'corrected', 'doneDate', 'expressions', 'memo', 'no', 'question', 'questionPinyin', 'status',
  ]);
});

test('データが無いと、getRows_ は空の配列を返す', () => {
  const { api } = setup([]);
  // vm の中で作られた配列は、テスト側の配列と型が違うので、長さで確認する
  assert.equal(api.getRows_().length, 0);
});
