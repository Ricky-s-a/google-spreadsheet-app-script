// 記録の移行（src/Code.gs の migrateRecords_）のテスト。データは、すべて架空のもの。実際の Google のサービスには触れない。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('./helpers/record-sheet-mock');

const OTHER = 'someone-else@example.com';
const HEADERS = ['言語', 'No.', 'ステータス', '完了日', '自作日記メモ', '添削後', '表現', '最終更新日時'];

function q(no, lang = 'zh-CN') {
  return {
    lang, no, category: `カテゴリ${no}`, question: `質問${no}`, questionReading: `qp${no}`, questionTranslation: `和訳${no}`,
    answer: `回答${no}`, answerReading: `ap${no}`, answerTranslation: `回答の和訳${no}`,
  };
}

// 今のスプレッドシートの1行（A列は空。B列から：No.、カテゴリー、質問、質問の読み、回答、回答の読み、ステータス、完了日、メモ、添削後、表現）
function oldRow(no, status = '', doneDate = '', memo = '', corrected = '', expressions = '') {
  return ['', no, 'c', 'q', 'qp', 'a', 'ap', status, doneDate, memo, corrected, expressions];
}
// 見出し行（6行目）までは、空の行
function oldGridOf(rows) {
  return [[], [], [], [], [], ['', 'No.'], ...rows];
}

function setup(rows, opts = {}) {
  const m = createMock({ questions: [q(1), q(2), q(3), q(1, 'en')], oldGrid: oldGridOf(rows), ...opts });
  const id = m.api.getRecordSpreadsheetId_();
  m.writes.length = 0;
  m.log.length = 0;
  return { m, id };
}

// 記録シートの、見出し以外の行
// 移行は「最終更新日時」を書かない（空のまま）ので、比べるのは先頭の7列
const dataRows = (m, id) => JSON.parse(JSON.stringify(m.getGrid(id).slice(1).map(r => r.slice(0, 7)))); // vm の中で作られた配列を、普通の配列にする

test('記録の項目が、「言語＋No.」の行と、見出しの列に移る', () => {
  const { m, id } = setup([oldRow('2', '完了', '2026-11-20', 'メモ2', '添削2', '表現2')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.migrated, ['2']);
  assert.deepEqual(JSON.parse(JSON.stringify(m.getGrid(id)[0])), HEADERS);
  assert.deepEqual(dataRows(m, id), [['zh-CN', '2', '完了', '2026-11-20', 'メモ2', '添削2', '表現2']]);
  // 書いた値は RAW（数式や日付に変換されない）
  assert.ok(m.writes.every(w => w.valueInputOption === 'RAW'));
});

test('移した記録が、読み込み（getRows_）で、その問題につながる', () => {
  const { m } = setup([oldRow('1', '勉強中', '', 'メモ1')]);
  m.api.migrateRecords_();
  const row = m.api.getRows_().find(r => r.no === '1');
  assert.equal(row.status, '勉強中');
  assert.equal(row.memo, 'メモ1');
});

test('言語が違えば、同じ No. でも別の記録として扱う（ほかの言語の行を書き換えない）', () => {
  const { m, id } = setup([oldRow('1', '完了', '2026-11-20')]);
  m.setGrid(id, [HEADERS, ['en', '1', '勉強中', '', 'enのメモ', '', '']]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.migrated, ['1']);
  assert.deepEqual(dataRows(m, id), [
    ['en', '1', '勉強中', '', 'enのメモ', '', ''],
    ['zh-CN', '1', '完了', '2026-11-20', '', '', ''],
  ]);
});

test('2回実行しても、行は重複しない（2回目は、既にある行として飛ばす）', () => {
  const { m, id } = setup([oldRow('1', '完了', '2026-11-20'), oldRow('2', '勉強中')]);
  m.api.migrateRecords_();
  const second = m.api.migrateRecords_();
  assert.deepEqual(second.migrated, []);
  assert.deepEqual(second.skippedExisting, ['1', '2']);
  assert.equal(dataRows(m, id).length, 2);
});

test('記録シートに既にある行は、上書きしない', () => {
  const { m, id } = setup([oldRow('1', '完了', '2026-11-20', '古いメモ')]);
  m.setGrid(id, [HEADERS, ['zh-CN', '1', '勉強中', '', '新しく書いたメモ', '', '']]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.skippedExisting, ['1']);
  assert.deepEqual(dataRows(m, id), [['zh-CN', '1', '勉強中', '', '新しく書いたメモ', '', '']]);
});

test('記録が空の No.（未着手で、ほかも空）は、飛ばす', () => {
  const { m, id } = setup([oldRow('1', '未着手'), oldRow('2', ''), oldRow('3', '未着手', '', 'メモ3')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.skippedEmpty, ['1', '2']);
  assert.deepEqual(r.migrated, ['3']);
  // 「未着手」は、空として保存する（読み込みでは未着手になる）
  assert.deepEqual(dataRows(m, id), [['zh-CN', '3', '', '', 'メモ3', '', '']]);
});

test('問題データに無い No. と、今のスプレッドシートで重複した No. は、飛ばす', () => {
  const { m } = setup([oldRow('99', '完了'), oldRow('1', '完了'), oldRow('1', '勉強中')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.skippedUnknown, ['99']);
  assert.deepEqual(r.skippedDuplicate, ['1']);
  assert.deepEqual(r.migrated, ['1']);
});

test('同じ No. の1行目が空で、2行目に記録があるときは、2行目を移す', () => {
  const { m, id } = setup([oldRow('1', ''), oldRow('1', '完了', '2026-11-20', 'メモ')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.skippedEmpty, ['1']);
  assert.deepEqual(r.migrated, ['1']);
  assert.deepEqual(dataRows(m, id), [['zh-CN', '1', '完了', '2026-11-20', 'メモ', '', '']]);
});

test('想定外のステータスは、空（未着手）として移し、No. をログに出す。完了日は表示のまま移す', () => {
  const { m, id } = setup([oldRow('1', '???', '2025/01/05', 'メモ')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.unknownStatus, ['1']);
  assert.deepEqual(dataRows(m, id), [['zh-CN', '1', '', '2025/01/05', 'メモ', '', '']]);
  assert.match(m.consoleLogs.join('\n'), /想定外のステータスを空にして移した：1件（No. 1）/);
  assert.ok(!m.consoleLogs.join('\n').includes('???'));
});

test('想定外のステータスの No. は、実際に移した行だけに数える（空の行・重複の行は数えない）', () => {
  const { m } = setup([oldRow('1', '???'), oldRow('2', '???', '', 'メモ'), oldRow('2', '???', '', 'メモ')]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.skippedEmpty, ['1']);
  assert.deepEqual(r.skippedDuplicate, ['2']);
  assert.deepEqual(r.migrated, ['2']);
  assert.deepEqual(r.unknownStatus, ['2']);
});

test('移した件数が表示される。ログに出すのは件数と No. だけで、記録の中身は出さない', () => {
  const { m } = setup([oldRow('1', '完了', '2026-11-20', '秘密のメモ', '秘密の添削', '秘密の表現'), oldRow('2', '未着手')]);
  m.api.migrateRecords_();
  const out = m.consoleLogs.join('\n');
  assert.match(out, /移した：1件（No. 1）/);
  assert.match(out, /記録が空で飛ばした：1件（No. 2）/);
  assert.ok(!/秘密/.test(out));
  assert.ok(!out.includes('2026-11-20'));
});

test('今のスプレッドシートは読むだけ（書き換えるメソッドを呼ばない）', () => {
  const { m } = setup([oldRow('1', '完了')]);
  m.api.migrateRecords_();
  assert.ok(m.oldCalls.length > 0);
  assert.ok(m.oldCalls.every(c => ['getSheetByName', 'getLastRow', 'getRange', 'getDisplayValues'].includes(c)), m.oldCalls.join());
});

test('許可されていないユーザーは、何も読まず・作らず・書かない', () => {
  const m = createMock({ activeUser: OTHER, questions: [q(1)], oldGrid: oldGridOf([oldRow('1', '完了')]) });
  assert.throws(() => m.api.migrateRecords_(), /アクセス権がありません/);
  assert.deepEqual(m.log, []);
  assert.deepEqual(m.oldCalls, []);
  assert.equal(m.counters.create, 0);
});

test('移行元のシートが無いときは、分かるエラーにする（記録シートは作らない）', () => {
  const m = createMock({ questions: [q(1)], oldGrid: oldGridOf([]), oldSheetName: '別の名前' });
  assert.throws(() => m.api.migrateRecords_(), /移行元のシート/);
  assert.equal(m.counters.create, 0);
});

test('今のスプレッドシートに記録が1行も無くても、エラーにならない', () => {
  const { m, id } = setup([]);
  const r = m.api.migrateRecords_();
  assert.deepEqual(r.migrated, []);
  assert.equal(dataRows(m, id).length, 0);
});

test('migrateRecords_ は、名前が「_」で終わる（画面の google.script.run からは呼べない）', () => {
  assert.ok(/^function migrateRecords_\(/m.test(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'Code.gs'), 'utf8')));
});
