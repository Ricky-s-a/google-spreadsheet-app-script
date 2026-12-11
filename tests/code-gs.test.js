// 書き込み（src/Code.gs の saveCard）のテスト：書き込みの先は、ユーザーごとの記録シート。
// データは、すべて架空のもの。実際の Google のサービスには触れない。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMock, apiError } = require('./helpers/record-sheet-mock');

const OTHER = 'someone-else@example.com';
const HEADERS = ['言語', 'No.', 'ステータス', '完了日', '自作日記メモ', '添削後', '表現', '最終更新日時'];
const TODAY = '2026-11-29'; // モックの今日（Asia/Tokyo）

function q(no, lang = 'zh-CN') {
  return {
    lang, no, category: `カテゴリ${no}`, question: `質問${no}`, questionReading: `qp${no}`, questionTranslation: `和訳${no}`,
    answer: `回答${no}`, answerReading: `ap${no}`, answerTranslation: `回答の和訳${no}`,
  };
}

// 記録の1行: [言語, No., ステータス, 完了日, メモ, 添削後, 表現]
function setup(records = [], opts = {}) {
  const m = createMock({ questions: [q(1), q(2), q(3), q(1, 'en')], ...opts });
  const id = m.api.getRecordSpreadsheetId_();
  m.setGrid(id, [HEADERS, ...records]);
  m.writes.length = 0; // 準備の書き込みは数えない
  return { m, id };
}

// 記録シートの行（1始まり。見出し行は1）を、フィールド名のオブジェクトで読む
function rec(m, id, row) {
  const v = m.getGrid(id)[row - 1] || [];
  return { lang: v[0], no: v[1], status: v[2], doneDate: v[3], memo: v[4], corrected: v[5], expressions: v[6] };
}

// 記録シートの行（1始まり）の最終更新日時
function stamp(m, id, row) {
  return (m.getGrid(id)[row - 1] || [])[7];
}

// ---- 権限 ----

test('許可されていないユーザーは、状態を変更できない（何も呼ばれない）', () => {
  const m = createMock({ activeUser: OTHER, questions: [q(1)] });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), /アクセス権がありません/);
  assert.deepEqual(m.log, []);
  assert.equal(m.counters.create, 0);
});

test('許可されていないユーザーは、本文を更新できない（何も呼ばれない）', () => {
  const m = createMock({ activeUser: OTHER, questions: [q(1)] });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: '' } }), /アクセス権がありません/);
  assert.deepEqual(m.log, []);
  assert.equal(m.counters.create, 0);
});

test('ALLOWED_USERS が未設定なら、全員が編集できない', () => {
  const m = createMock({ allowedUsers: '', questions: [q(1)] });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

test('メールアドレスが空のときは、編集できない', () => {
  const m = createMock({ activeUser: '', questions: [q(1)] });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

test('ALLOWED_USERS にカンマ区切りで複数指定できる', () => {
  const m = createMock({ allowedUsers: `${OTHER} , tester@example.com`, questions: [q(1)] });
  assert.doesNotThrow(() => m.api.saveCard('zh-CN', '1', { status: '勉強中' }));
});

test('ALLOWED_USERS が「*」なら、一覧に無いユーザーも使える。記録は、そのユーザーの記録シートに入る（#46）', () => {
  const m = createMock({ allowedUsers: 'tester@example.com', questions: [q(1)] });
  const ownerId = m.api.getRecordSpreadsheetId_();
  m.scriptProps.set('ALLOWED_USERS', ' * ');
  m.env.activeUser = OTHER;
  assert.equal(m.api.saveCard('zh-CN', '1', { status: '勉強中' }).ok, true);
  const otherId = m.propsOf().get(m.api.RECORD_ID_KEY);
  assert.notEqual(otherId, ownerId);
  assert.equal(m.getGrid(otherId)[1][2], '勉強中');
  assert.equal(m.getGrid(ownerId).length, 1); // 持ち主の記録シートは変わらない（見出しだけ）
});

test('ALLOWED_USERS が「*」でも、メールアドレスが空なら拒否する（何も作らない）', () => {
  const m = createMock({ allowedUsers: '*', activeUser: '', questions: [q(1)] });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), /アクセス権がありません/);
  assert.throws(() => m.api.getRows_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

// ---- ログイン中のアカウントの表示（#62） ----

test('画面を開くと、画面を開いたユーザー本人のメールアドレスが画面に渡される', () => {
  const { m } = setup([['zh-CN', '1', '未着手', '', 'メモ']]);
  m.api.doGet();
  assert.equal(JSON.parse(m.templates[m.templates.length - 1].emailJson), 'tester@example.com');
});

test('許可されていないユーザーには、メールアドレスを画面に渡さない（画面自体を作らない）', () => {
  const m = createMock({ activeUser: OTHER, questions: [q(1)] });
  m.api.doGet();
  assert.equal(m.templates.length, 0);
});

// ---- 画面を開いたアカウントと、保存を呼んだアカウント（#60） ----

// 画面（doGet）が渡した印
function viewerOf(m) {
  return JSON.parse(m.templates[m.templates.length - 1].viewerJson);
}

test('画面を開くと、ユーザーの印が画面に渡され、その印で保存できる。開き直しても印は変わらない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'メモ']]);
  m.api.doGet();
  const viewer = viewerOf(m);
  assert.equal(m.userProps.get(m.api.VIEWER_KEY), viewer);
  m.api.doGet();
  assert.equal(viewerOf(m), viewer);
  assert.equal(m.api.saveCard('zh-CN', '1', { memo: { text: '新しい', base: 'メモ' } }, viewer).ok, true);
  assert.equal(m.api.saveCard('zh-CN', '1', { status: '完了' }, viewer).ok, true);
  assert.equal(rec(m, id, 2).memo, '新しい');
});

test('別のアカウントで保存が呼ばれたときは、保存せず、そのアカウントのドライブに何も作らない', () => {
  const { m, id } = setup([['zh-CN', '1', '完了', '', '', '', '移行した表現']], { allowedUsers: `tester@example.com,${OTHER}` });
  m.api.doGet();
  const viewer = viewerOf(m);
  m.env.activeUser = OTHER; // 保存の呼び出しだけが、ブラウザの既定のアカウント（どちらも許可済み）で動いた場面
  m.counters.create = 0;
  m.log.length = 0;
  for (const call of [
    () => m.api.saveCard('zh-CN', '1', { expressions: { text: '画面で直した表現', base: '移行した表現' } }, viewer),
    () => m.api.saveCard('zh-CN', '1', { status: '勉強中' }, viewer),
  ]) {
    assert.throws(call, { message: m.api.VIEWER_MESSAGES.mismatch });
  }
  assert.equal(m.counters.create, 0);
  assert.deepEqual(m.log.filter(x => x !== 'getProperty'), []); // ロックも、記録シートも、触っていない
  assert.deepEqual(m.writes, []);
  assert.equal(rec(m, id, 2).expressions, '移行した表現');
});

test('保存が、許可されていない既定のアカウントで呼ばれたときは、複数アカウントの案内を出し、何も触らない', () => {
  const { m } = setup([['zh-CN', '1', '完了', '', '', '', '移行した表現']]);
  m.api.doGet();
  const viewer = viewerOf(m);
  m.env.activeUser = OTHER; // OTHER は ALLOWED_USERS に無い
  m.log.length = 0;
  assert.throws(() => m.api.saveCard('zh-CN', '1', { expressions: { text: 'x', base: '移行した表現' } }, viewer), { message: m.api.VIEWER_MESSAGES.denied });
  assert.match(m.api.VIEWER_MESSAGES.denied, /アクセス権がありません/);
  assert.deepEqual(m.log, []);
  assert.deepEqual(m.writes, []);
});

test('印が無い・違う呼び出し（読み込み直す前の古い画面など）は、保存しない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'メモ']]);
  m.api.doGet();
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: 'メモ' } }, undefined), { message: m.api.VIEWER_MESSAGES.stale });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: 'メモ' } }, null), { message: m.api.VIEWER_MESSAGES.stale });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }, ''), { message: m.api.VIEWER_MESSAGES.stale });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: 'メモ' } }, 'uuid-other'), { message: m.api.VIEWER_MESSAGES.mismatch });
  assert.deepEqual(m.writes, []);
  assert.equal(rec(m, id, 2).memo, 'メモ');
});

// ---- ステータスと完了日 ----

test('既存の行：ステータスが、正しい行・見出しの列に書かれる（ほかの問題の行は変わらない）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手'], ['zh-CN', '2', '勉強中', '', 'メモ2']]);
  const res = m.api.saveCard('zh-CN', '2', { status: '復習中' });
  assert.equal(res.ok, true);
  assert.deepEqual(rec(m, id, 3), { lang: 'zh-CN', no: '2', status: '復習中', doneDate: '', memo: 'メモ2', corrected: undefined, expressions: undefined });
  assert.equal(rec(m, id, 2).status, '未着手');
});

test('列の並びが違う記録シートでも、見出しの名前の列に書かれる', () => {
  const { m, id } = setup();
  m.setGrid(id, [['表現', '完了日', 'No.', '言語', 'ステータス', '添削後', '自作日記メモ'], ['', '', '1', 'zh-CN', '未着手']]);
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  const row = m.getGrid(id)[1];
  assert.equal(row[4], '完了');
  assert.equal(row[1], TODAY);
});

test('「完了」にすると、完了日に今日の日付が入る', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  const res = m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).status, '完了');
  assert.equal(rec(m, id, 2).doneDate, TODAY);
});

test('完了日は、スクリプトのタイムゾーンの日付で入る（日付が変わる時刻の違いで、別の日にならない）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.clock.zone = 'America/Los_Angeles';
  m.clock.dates['America/Los_Angeles'] = '2026-11-28';
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(rec(m, id, 2).doneDate, '2026-11-28');
  assert.deepEqual([...new Set(m.clock.zones)], ['America/Los_Angeles']);
});

test('「完了」にするたびに、完了日は今日の日付になる（最後に完了した日）', () => {
  const { m, id } = setup([['zh-CN', '1', '完了', '2026-01-01']]);
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(rec(m, id, 2).doneDate, TODAY);
});

test('完了→戻す→再度完了で、完了日が今日になる（今週・連続の集計に入る）', () => {
  const { m, id } = setup([['zh-CN', '1', '完了', '2026-01-01']]);
  m.api.saveCard('zh-CN', '1', { status: '復習中' });
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(rec(m, id, 2).doneDate, TODAY);
});

test('「完了」から別の状態に変えても、完了日は残る（消えて戻せなくなるのを防ぐ）', () => {
  const { m, id } = setup([['zh-CN', '1', '完了', '2026-01-01']]);
  m.api.saveCard('zh-CN', '1', { status: '復習中' });
  assert.equal(rec(m, id, 2).status, '復習中');
  assert.equal(rec(m, id, 2).doneDate, '2026-01-01');
});

test('「完了」以外から別の状態に変えても、完了日は変わらない', () => {
  const { m, id } = setup([['zh-CN', '1', '勉強中', '2026-01-01']]);
  m.api.saveCard('zh-CN', '1', { status: '未着手' });
  assert.equal(rec(m, id, 2).doneDate, '2026-01-01');
});

test('ステータスに、定められていない値は入れられない（何も書かれず、呼ばれもしない）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.log.length = 0;
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '不明' }), /ステータスの値が正しくありません/);
  assert.equal(rec(m, id, 2).status, '未着手');
  assert.deepEqual(m.writes, []);
});

test('ステータスの更新は、更新後の行（画面に渡す形）を返す', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  const res = m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  assert.deepEqual(res.row, {
    lang: 'zh-CN', no: '1', category: 'カテゴリ1', question: '質問1', questionReading: 'qp1', questionTranslation: '和訳1', answer: '回答1', answerReading: 'ap1', answerTranslation: '回答の和訳1',
    status: '勉強中', doneDate: '', memo: '', corrected: '', expressions: '', updatedAt: `${TODAY} 09:05`,
  });
});

// ---- 行の追加と、言語 ----

test('記録に行が無いときは、行が追加されて書かれる（言語と No. も入る）', () => {
  const { m, id } = setup([]);
  const res = m.api.saveCard('zh-CN', '2', { status: '完了' });
  assert.equal(res.ok, true);
  assert.deepEqual(rec(m, id, 2), { lang: 'zh-CN', no: '2', status: '完了', doneDate: TODAY, memo: '', corrected: '', expressions: '' });
  assert.equal(m.getGrid(id).length, 2);
  assert.equal(res.row.status, '完了');
});

test('同じ問題を続けて更新しても、行は2つにならない', () => {
  const { m, id } = setup([]);
  m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  m.api.saveCard('zh-CN', '1', { memo: { text: 'メモ', base: '' } });
  assert.equal(m.getGrid(id).length, 2);
  assert.deepEqual(rec(m, id, 2), { lang: 'zh-CN', no: '1', status: '完了', doneDate: TODAY, memo: 'メモ', corrected: '', expressions: '' });
});

test('見出しの前に空の行や、途中に空の行があっても、行は末尾に追加される', () => {
  const { m, id } = setup([['zh-CN', '1', '完了'], [], ['zh-CN', '2', '勉強中']]);
  m.api.saveCard('zh-CN', '3', { status: '復習中' });
  assert.equal(rec(m, id, 5).no, '3');
  assert.equal(rec(m, id, 3).no, undefined);
});

test('言語が違えば、同じ No. でも別の記録：ほかの言語の同じ No. の行を書き換えない', () => {
  const { m, id } = setup([['en', '1', '勉強中', '', 'enのメモ']]);
  m.api.saveCard('zh-CN', '1', { status: '完了' }); // zh-CN の No.1（記録に行が無い）
  assert.deepEqual(rec(m, id, 2), { lang: 'en', no: '1', status: '勉強中', doneDate: '', memo: 'enのメモ', corrected: undefined, expressions: undefined });
  assert.equal(rec(m, id, 3).lang, 'zh-CN');
  assert.equal(rec(m, id, 3).status, '完了');
});

test('追加した行は、読み込み（getRows_）で、その問題に正しくつながる', () => {
  const { m } = setup([]);
  m.api.saveCard('zh-CN', '2', { status: '完了' });
  m.api.saveCard('zh-CN', '2', { corrected: { text: '添削', base: '' } });
  const r2 = m.api.getRows_().find(r => r.no === '2');
  assert.equal(r2.status, '完了');
  assert.equal(r2.doneDate, TODAY);
  assert.equal(r2.corrected, '添削');
});

// ---- 入力の確認 ----

test('問題データに無い No. は、受け付けない（記録シートに行を作らない）', () => {
  const { m, id } = setup([]);
  assert.throws(() => m.api.saveCard('zh-CN', '99', { status: '完了' }), /No\.99 の問題が見つかりません/);
  assert.throws(() => m.api.saveCard('zh-CN', '99', { memo: { text: 'x', base: '' } }), /No\.99 の問題が見つかりません/);
  assert.equal(m.getGrid(id).length, 1);
  assert.deepEqual(m.writes, []);
});

test('No. が空・null・長すぎると、エラーになる', () => {
  const { m } = setup([]);
  for (const no of ['', '  ', null, undefined, 'x'.repeat(21)]) {
    assert.throws(() => m.api.saveCard('zh-CN', no, { status: '完了' }), /No\. が正しくありません/);
  }
});

test('記録に同じ「言語＋No.」の行が複数あるときは、更新できない（どちらか決められない）', () => {
  const { m } = setup([['zh-CN', '1', '完了'], ['zh-CN', '1', '勉強中']]);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '復習中' }), /同じ問題（No\.1）の行が複数あります/);
  assert.deepEqual(m.writes, []);
});

test('編集できない項目は、更新できない', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { answer: { text: 'x', base: '' } }), /この項目は編集できません/);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: { text: 'x', base: '' } }), /ステータスの値が正しくありません/);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { lang: { text: 'x', base: '' } }), /この項目は編集できません/);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { no: { text: 'x', base: '' } }), /この項目は編集できません/);
  assert.deepEqual(m.writes, []);
});

test('文字列でない値は、受け付けない', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 123, base: '' } }), /入力の形式/);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: null } }), /入力の形式/);
});

test('2000字を超える本文は、保存できない。2000字ちょうどは保存できる', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'あ'.repeat(2001), base: '' } }), /2000字以内/);
  assert.equal(rec(m, id, 2).memo, undefined);
  m.api.saveCard('zh-CN', '1', { memo: { text: 'あ'.repeat(2000), base: '' } });
  assert.equal(rec(m, id, 2).memo.length, 2000);
});

// ---- 本文（メモ・添削後・表現）----

test('本文を保存すると、記録シートの正しい行・見出しの列に書かれ、画面に渡す形で返る', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: { text: '今日は雨でした。', base: '' } });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).memo, '今日は雨でした。');
  assert.equal(res.row.memo, '今日は雨でした。');
  assert.equal(res.row.question, '質問1');
});

test('3つの項目は、それぞれ別の列に書かれる', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.api.saveCard('zh-CN', '1', { memo: { text: 'M', base: '' } });
  m.api.saveCard('zh-CN', '1', { corrected: { text: 'C', base: '' } });
  m.api.saveCard('zh-CN', '1', { expressions: { text: 'E', base: '' } });
  const r = rec(m, id, 2);
  assert.deepEqual([r.memo, r.corrected, r.expressions], ['M', 'C', 'E']);
});

test('改行は、CRLF も LF もそろえて保存する', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.api.saveCard('zh-CN', '1', { corrected: { text: 'あ\r\nい\rう', base: '' } });
  assert.equal(rec(m, id, 2).corrected, 'あ\nい\nう');
});

test('空の文字で保存すると、セルが空になる', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', '前の内容']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: { text: '', base: '前の内容' } });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).memo, '');
  assert.equal(res.row.memo, '');
});

test('数式として解釈されそうな文字（= や +）も、文字として保存される（RAW で書く）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.api.saveCard('zh-CN', '1', { expressions: { text: '=1+1', base: '' } });
  assert.equal(rec(m, id, 2).expressions, '=1+1');
  assert.ok(m.writes.length > 0);
  assert.ok(m.writes.every(w => w.valueInputOption === 'RAW'), '書き込みは、すべて RAW');
});

test('行の追加も、ステータスの更新も、RAW で書く（日付や数値に変換させない）', () => {
  const { m } = setup([]);
  m.api.saveCard('zh-CN', '1', { status: '完了' }); // 追加
  m.api.saveCard('zh-CN', '1', { status: '勉強中' }); // 更新
  assert.deepEqual(m.writes.map(w => w.kind), ['append', 'batchUpdate', 'batchUpdate']); // 更新は、状態と更新日時の2つの範囲（API は1回）
  assert.ok(m.writes.every(w => w.valueInputOption === 'RAW'));
});

// ---- 最終更新日時（並び替え「更新順」で使う。#44）----

test('保存するたびに、最終更新日時が今の日時（スクリプトのタイムゾーン）になる。行の追加も更新も同じ', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  assert.equal(stamp(m, id, 2), `${TODAY} 09:05`);
  m.clock.time = '10:30';
  const res = m.api.saveCard('zh-CN', '2', { memo: { text: 'メモ', base: '' } });
  assert.equal(stamp(m, id, 3), `${TODAY} 10:30`); // 新しい行
  assert.equal(res.row.updatedAt, `${TODAY} 10:30`);
  assert.equal(stamp(m, id, 2), `${TODAY} 09:05`); // ほかの問題は変わらない
});

test('競合で保存しなかったときは、最終更新日時を変えない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'PCで変更', '', '', '2026-11-01 08:00']]);
  m.api.saveCard('zh-CN', '1', { memo: { text: '画面の内容', base: '古い内容' } });
  assert.equal(stamp(m, id, 2), '2026-11-01 08:00');
});

test('最終更新日時の保存は、状態や本文の保存と同じ1回の書き込みで行う（API 呼び出しを増やさない）', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  m.log.length = 0;
  m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  assert.equal(m.log.filter(x => x === 'batchUpdate').length, 1);
  assert.ok(m.writes.length >= 2);
});

test('保存の API 呼び出しは、ファイルの確認 1 回、記録シートの読み取り 1 回、書き込み 1 回だけ（#52）', () => {
  const { m } = setup([['zh-CN', '1', '未着手'], ['zh-CN', '2', '未着手']]);
  m.log.length = 0;
  m.api.saveCard('zh-CN', '2', { memo: { text: 'メモ', base: '' } });
  const api = m.log.filter(x => ['driveGet', 'valuesGet', 'batchGet', 'update', 'batchUpdate', 'append'].includes(x));
  assert.deepEqual(api, ['driveGet', 'valuesGet', 'batchUpdate']);
});

test('記録に行が無い問題を保存するときも、読み取りは 1 回（行の追加は append 1 回）', () => {
  const { m } = setup([]);
  m.log.length = 0;
  m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  const api = m.log.filter(x => ['driveGet', 'valuesGet', 'batchGet', 'update', 'batchUpdate', 'append'].includes(x));
  assert.deepEqual(api, ['driveGet', 'valuesGet', 'append']);
});

// ---- 競合 ----

test('記録の値が、画面の基準値と違うなら保存しない（競合）。最新の行を返す', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'PCで変更された内容']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: { text: '画面の内容', base: '古い内容' } });
  assert.equal(res.ok, false);
  assert.equal(res.conflict, true);
  assert.equal(rec(m, id, 2).memo, 'PCで変更された内容');
  assert.equal(res.row.memo, 'PCで変更された内容');
  assert.deepEqual(m.writes, []);
});

test('基準値と同じなら保存できる。基準値が改行を含むときも、CRLF と LF の違いで競合にしない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'あ\nい']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: { text: '新しい', base: 'あ\r\nい' } });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).memo, '新しい');
});

test('記録の値が CRLF のままでも、読み込みでは LF にそろって返り、LF の基準値での保存は競合にならない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'あ\r\nい\rう']]);
  assert.equal(m.api.getRows_().find(r => r.no === '1').memo, 'あ\nい\nう');
  const res = m.api.saveCard('zh-CN', '1', { memo: { text: '新しい', base: 'あ\nい\nう' } });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).memo, '新しい');
});

test('記録に行が無いときは、基準値が空なら保存できる。空でなければ競合（ほかの場所で消された）', () => {
  const a = setup([]);
  assert.equal(a.m.api.saveCard('zh-CN', '1', { memo: { text: '新しい', base: '' } }).ok, true);
  const b = setup([]);
  const res = b.m.api.saveCard('zh-CN', '1', { memo: { text: '新しい', base: '以前の内容' } });
  assert.equal(res.conflict, true);
  assert.equal(b.m.getGrid(b.id).length, 1); // 行も追加しない
});

// ---- カードの全項目をまとめて保存（saveCard。#82） ----

const T = (text, base = '') => ({ text, base });

test('saveCard：全項目を1回の書き込みで保存する（ステータス、メモ、添削後、表現）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.log.length = 0;
  const res = m.api.saveCard('zh-CN', '1', { status: '勉強中', memo: T('メモ'), corrected: T('添削後'), expressions: T('表現') });
  assert.equal(res.ok, true);
  assert.deepEqual(rec(m, id, 2), { lang: 'zh-CN', no: '1', status: '勉強中', doneDate: undefined, memo: 'メモ', corrected: '添削後', expressions: '表現' });
  assert.equal(res.row.memo, 'メモ');
  assert.equal(res.row.status, '勉強中');
  assert.equal(m.log.filter(x => x === 'batchUpdate').length, 1);
  assert.equal(m.log.filter(x => x === 'valuesGet').length, 1);
});

test('saveCard：「完了」にすると完了日を今日にする。文章だけの保存では、ステータスと完了日に触れない', () => {
  const { m, id } = setup([['zh-CN', '1', '完了', '2026-01-01']]);
  m.api.saveCard('zh-CN', '1', { memo: T('メモ') });
  assert.equal(rec(m, id, 2).status, '完了');
  assert.equal(rec(m, id, 2).doneDate, '2026-01-01');
  m.api.saveCard('zh-CN', '1', { status: '勉強中' });
  assert.equal(rec(m, id, 2).doneDate, '2026-01-01'); // 戻しても消さない
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(rec(m, id, 2).doneDate, TODAY);
});

test('saveCard：競合した項目だけ保存せず、ほかの項目は保存する', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'PCで変更', '', '']]);
  const res = m.api.saveCard('zh-CN', '1', { status: '復習中', memo: T('画面の内容', '古い内容'), corrected: T('添削') });
  assert.equal(res.ok, false);
  assert.equal(res.conflict, true);
  assert.deepEqual(res.conflicts, ['memo']);
  assert.deepEqual(res.saved.sort(), ['corrected', 'status']);
  assert.equal(rec(m, id, 2).memo, 'PCで変更');
  assert.equal(rec(m, id, 2).corrected, '添削');
  assert.equal(rec(m, id, 2).status, '復習中');
  assert.equal(res.row.memo, 'PCで変更'); // 最新の値を返す
});

test('saveCard：すべて競合なら何も書かない（最終更新日時も変えない）', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'PCで変更', '', '', '2026-11-01 08:00']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: T('画面の内容', '古い内容') });
  assert.equal(res.ok, false);
  assert.deepEqual(res.conflicts, ['memo']);
  assert.deepEqual(res.saved, []);
  assert.deepEqual(m.writes, []);
  assert.equal(stamp(m, id, 2), '2026-11-01 08:00');
});

test('saveCard：基準値を最新の値にして送れば、競合した項目を上書きできる', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手', '', 'PCで変更']]);
  const res = m.api.saveCard('zh-CN', '1', { memo: T('画面の内容', 'PCで変更') });
  assert.equal(res.ok, true);
  assert.equal(rec(m, id, 2).memo, '画面の内容');
});

test('saveCard：記録に行が無ければ、1行追加する', () => {
  const { m, id } = setup([]);
  const res = m.api.saveCard('zh-CN', '2', { status: '勉強中', memo: T('メモ') });
  assert.equal(res.ok, true);
  assert.deepEqual(rec(m, id, 2), { lang: 'zh-CN', no: '2', status: '勉強中', doneDate: '', memo: 'メモ', corrected: '', expressions: '' });
});

test('saveCard：入力の検証（項目、形式、ステータス、文字数、No.）', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  const bad = c => assert.throws(() => m.api.saveCard('zh-CN', '1', c));
  bad(null); bad([]); bad('memo'); bad({});
  bad({ no: T('x') });                         // 編集できない項目
  bad({ doneDate: '2026-01-01' });
  bad({ status: '不明' });
  bad({ memo: 'text only' });                  // { text, base } ではない
  bad({ memo: { text: 'x' } });
  bad({ memo: { text: 1, base: '' } });
  bad({ memo: T('あ'.repeat(2001)) });
  assert.throws(() => m.api.saveCard('zh-CN', '999', { memo: T('x') }), /見つかりません/);
  assert.deepEqual(m.writes, []);
  m.api.saveCard('zh-CN', '1', { memo: T('あ'.repeat(2000)) }); // ちょうど上限は保存できる
});

test('saveCard：許可されていないユーザーと、別アカウントの保存は、何も書かない', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  m.env.activeUser = OTHER;
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }));
  m.env.activeUser = 'tester@example.com';
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }, 'wrong-token'), { message: m.api.VIEWER_MESSAGES.mismatch });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }, ''), { message: m.api.VIEWER_MESSAGES.stale });
  assert.deepEqual(m.writes, []);
});

// ---- ロックと、エラー ----

test('ユーザーロックの中で、読んで、書く（書いたあとにロックを放す）', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  m.log.length = 0;
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  const lock = m.log.indexOf('lock', m.log.indexOf('unlock')); // 記録シートの確認のロックのあとの、保存のロック
  assert.ok(lock > 0);
  assert.ok(m.log.indexOf('batchUpdate') > lock);
  assert.equal(m.log[m.log.length - 1], 'unlock');
  assert.equal(m.isLockHeld(), false);
});

test('別の画面が保存している間は、ロックが取れず、分かるメッセージで何も書かない', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  let second;
  // 1つ目の画面が、保存のために読んでいる間（ロックを持っている間）に、2つ目の画面が保存した場面
  m.hooks.beforeWrite = () => {
    m.hooks.beforeWrite = undefined;
    try { m.api.saveCard('zh-CN', '1', { status: '勉強中' }); } catch (err) { second = err; }
  };
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  assert.equal(second.message, m.api.RECORD_MESSAGES.busy);
  assert.equal(rec(m, id, 2).status, '完了');
  assert.equal(m.isLockHeld(), false);
});

test('書き込みに失敗したときは、内部の詳細（ID など）を含まない決まったメッセージになる', () => {
  const { m, id } = setup([['zh-CN', '1', '未着手']]);
  m.faults.batchUpdate = apiError(500, `Backend Error ${id}`);
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), err => {
    assert.equal(err.message, m.api.RECORD_MESSAGES.unavailable);
    assert.ok(!err.message.includes(id));
    return true;
  });
  assert.equal(m.isLockHeld(), false);
});

test('権限が足りないときは、許可の画面を案内するメッセージになる（行の追加）', () => {
  const { m } = setup([]);
  m.faults.append = apiError(403, 'Insufficient Permission');
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), { message: m.api.RECORD_MESSAGES.permission });
});

// ---- 標準のサービスを使わない・問題データを書き換えない ----

test('書き込みで、標準のサービス（SpreadsheetApp、DriveApp）を呼ばない', () => {
  const { m } = setup([['zh-CN', '1', '未着手']]);
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: '' } });
  m.api.saveCard('zh-CN', '3', { status: '完了' }); // 行の追加
  assert.equal(m.counters.standardServices, 0);
});

test('問題データ（QUESTIONS_ZH_CN など）は、書き込みで変わらない', () => {
  const m = createMock({ questions: [q(1), q(2)] });
  const before = JSON.stringify(m.questions());
  m.api.saveCard('zh-CN', '1', { status: '完了' });
  m.api.saveCard('zh-CN', '2', { memo: { text: 'メモ', base: '' } });
  assert.equal(JSON.stringify(m.questions()), before);
});

test('src/Code.gs に、SpreadsheetApp.getActive() の呼び出しが残っていない（書き出しの設定 CONFIG は、旧シートの定義として残る。例外は、記録の移行の節だけ）', () => {
  // 記録の移行（#28）は、今のスプレッドシートを読むので、この節だけは除いて確かめる
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8').split('// ---- 記録の移行')[0];
  const code = source.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(code, /getActive\(\)/);
  assert.doesNotMatch(code, /SpreadsheetApp\./);
  assert.doesNotMatch(code, /getScriptLock|getSpreadsheetTimeZone/);
});

// ---- 言語（lang）の確認（#96） ----

const BAD_LANGS = ['fr', 'xx', 'zh-cn', ' zh-CN', '', null, undefined, 1, {}, ['zh-CN'], '__proto__'];

test('登録表にない言語は、保存できない（記録シートを開かない・作らない・書かない）', () => {
  const m = createMock({ questions: [q(1), q(1, 'en')] });
  for (const lang of BAD_LANGS) {
    assert.throws(() => m.api.saveCard(lang, '1', { status: '完了' }), /言語が正しくありません/, JSON.stringify(lang));
  }
  assert.equal(m.counters.create, 0);
  assert.deepEqual(m.writes, []);
});

test('許可されていないユーザーには、言語が正しくなくても、アクセス権のエラーを返す（許可の確認が先）', () => {
  const m = createMock({ activeUser: OTHER, questions: [q(1)] });
  assert.throws(() => m.api.saveCard('xx', '1', { status: '完了' }), /アクセス権がありません/);
  assert.throws(() => m.api.setLang('xx'), /アクセス権がありません/);
  assert.throws(() => m.api.getRows_('xx'), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
  assert.equal(m.userProps.has('USER_LANG'), false);
});

test('getRows_：登録表にない言語は、エラー（記録シートを作らない）', () => {
  const m = createMock({ questions: [q(1), q(1, 'en')] });
  for (const lang of BAD_LANGS.filter(l => l !== undefined)) {
    assert.throws(() => m.api.getRows_(lang), /言語が正しくありません/, JSON.stringify(lang));
  }
  assert.equal(m.counters.create, 0);
});

test('getRows_：言語を省くと、選んだ言語（未選択や、表にない値が入っているときは zh-CN）の問題を返す', () => {
  const { m } = setup([]);
  assert.deepEqual(m.api.getRows_().map(r => r.lang), ['zh-CN', 'zh-CN', 'zh-CN']);
  m.userProps.set('USER_LANG', 'zh-CN');
  assert.equal(m.api.getRows_().length, 3);
  m.userProps.set('USER_LANG', 'xx'); // 壊れた値でも、画面が開けなくならない
  assert.deepEqual(m.api.getRows_().map(r => r.lang), ['zh-CN', 'zh-CN', 'zh-CN']);
});

test('setLang：登録表にある言語を、ユーザーのプロパティに保存する', () => {
  const m = createMock({ questions: [q(1)] });
  m.api.doGet();
  const res = m.api.setLang('zh-CN', viewerOf(m));
  assert.equal(res.ok, true);
  assert.equal(res.lang, 'zh-CN');
  assert.deepEqual(res.rows.map(r => r.lang), ['zh-CN']); // 選んだ言語の問題も返す（画面が、再読み込みなしで入れ替える）
  assert.equal(m.userProps.get('USER_LANG'), 'zh-CN');
});

test('setLang：登録表にない言語は、保存しない', () => {
  const m = createMock({ questions: [q(1)] });
  for (const lang of BAD_LANGS) {
    assert.throws(() => m.api.setLang(lang), /言語が正しくありません/, JSON.stringify(lang));
  }
  assert.equal(m.userProps.has('USER_LANG'), false);
});

test('setLang：画面を開いたときの印と違うときは、保存しない', () => {
  const m = createMock({ questions: [q(1)] });
  m.api.doGet();
  assert.throws(() => m.api.setLang('zh-CN', ''), { message: m.api.VIEWER_MESSAGES.stale });
  assert.throws(() => m.api.setLang('zh-CN', 'wrong'), { message: m.api.VIEWER_MESSAGES.mismatch });
  assert.equal(m.userProps.has('USER_LANG'), false);
});

test('migrateRecords_：登録表にない言語は、エラー（何も読み書きしない）', () => {
  const m = createMock({ questions: [q(1)] });
  assert.throws(() => m.api.migrateRecords_('xx'), /言語が正しくありません/);
  assert.equal(m.counters.create, 0);
});

test('画面を開くと、言語の登録表（LANGUAGES）が画面に渡される（問題データは含まない）', () => {
  const { m } = setup([]);
  m.api.doGet();
  const langs = JSON.parse(m.templates[m.templates.length - 1].languagesJson);
  assert.deepEqual(langs.find(l => l.code === 'zh-CN'), { code: 'zh-CN', name: '中国語（簡体字）', readingLabel: 'ピンイン' });
  for (const l of langs) assert.deepEqual(Object.keys(l).sort(), ['code', 'name', 'readingLabel']);
});

test('setLang：問題が1件も無い言語は、保存しない（次回から空の画面で開かないように）', () => {
  const m = createMock({ questions: [] });
  m.api.doGet();
  assert.throws(() => m.api.setLang('zh-CN', viewerOf(m)), /この言語の問題がありません/);
  assert.equal(m.userProps.has('USER_LANG'), false);
});
