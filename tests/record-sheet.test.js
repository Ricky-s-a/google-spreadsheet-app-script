// src/Code.gs の「記録シート」の節（作成・ID の保存・作り直し・許可・ロック・エラー）のテスト。
// データは、すべて架空のもの。実際の Google のサービスには触れない。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock, apiError } = require('./helpers/record-sheet-mock');

const HEADERS = ['言語', 'No.', 'ステータス', '完了日', '自作日記メモ', '添削後', '表現', '最終更新日時'];

// ---- 作成と ID の保存 ----

test('ID が保存されていないとき：記録シートが作られ、見出しが書かれ、ID が保存される', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  assert.equal(m.counters.create, 1);
  assert.deepEqual(m.getGrid(id)[0], HEADERS);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), id);
});

test('ID はユーザーのプロパティに保存し、スクリプト プロパティには保存しない', () => {
  const m = createMock();
  m.api.getRecordSpreadsheetId_();
  assert.deepEqual([...m.scriptProps.keys()], ['ALLOWED_USERS']);
  assert.ok(m.userProps.has(m.api.RECORD_ID_KEY));
});

test('ID が保存されていて、シートがあるときは、新しく作らない', () => {
  const m = createMock();
  const first = m.api.getRecordSpreadsheetId_();
  const second = m.api.getRecordSpreadsheetId_();
  assert.equal(second, first);
  assert.equal(m.counters.create, 1);
});

test('シートがゴミ箱に入っているときは、作り直さず、元に戻すよう案内する（ID も変えない。#48）', () => {
  const m = createMock();
  const first = m.api.getRecordSpreadsheetId_();
  m.trash(first);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.trashed });
  assert.equal(m.counters.create, 1);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), first);
  assert.ok(!m.api.RECORD_MESSAGES.trashed.includes(first)); // ID は見せない
  assert.equal(m.isLockHeld(), false);
});

test('ゴミ箱から元に戻すと、同じシートをそのまま使う', () => {
  const m = createMock();
  const first = m.api.getRecordSpreadsheetId_();
  m.trash(first);
  assert.throws(() => m.api.getRecordSpreadsheetId_());
  m.files.get(first).trashed = false; // 利用者がゴミ箱から元に戻した
  assert.equal(m.api.getRecordSpreadsheetId_(), first);
  assert.equal(m.counters.create, 1);
});

// ---- ファイルの確認結果のキャッシュ（#126） ----

const driveGets = m => m.log.filter(x => x === 'driveGet').length;

test('「ファイルは使える」という確認結果を、短い間キャッシュして、Drive に聞き直さない（#126）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_(); // 作成（確認はしない）
  assert.equal(m.api.getRecordSpreadsheetId_(), id); // 1回目の確認 → キャッシュに覚える
  assert.equal(driveGets(m), 1);
  m.log.length = 0;
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.equal(driveGets(m), 0);
});

test('キャッシュの期限が切れたら、Drive に聞き直す。期限内にゴミ箱へ入れられたときの案内は、期限が切れてから出る（#126）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.api.getRecordSpreadsheetId_();
  m.trash(id);
  assert.equal(m.api.getRecordSpreadsheetId_(), id); // 期限内：まだ気づかない（許容している遅れ）
  m.cacheClock.now += m.api.RECORD_OK_CACHE_SECONDS + 1;
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.trashed });
});

test('ゴミ箱に入っているという結果は、キャッシュしない（元に戻したら、すぐ使える）（#126）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.trash(id);
  m.log.length = 0;
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.trashed });
  assert.equal(m.log.filter(x => x === 'cachePut').length, 0);
  m.files.get(id).trashed = false;
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
});

test('キャッシュが使えない（エラー）ときも、毎回確認して、普通に動く（#126）', () => {
  const m = createMock();
  m.faults.cache = new Error('Service invoked too many times');
  const id = m.api.getRecordSpreadsheetId_();
  m.log.length = 0;
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.equal(driveGets(m), 2);
});

test('許可されていないユーザーは、キャッシュにも触れず、何も作らない（#126）', () => {
  const m = createMock({ allowedUsers: 'someone-else@example.com' });
  assert.throws(() => m.api.getRecordSpreadsheetId_());
  assert.equal(m.log.filter(x => x.startsWith('cache')).length, 0);
  assert.equal(m.counters.create, 0);
});

test('キャッシュは、ユーザー単位だけを使う（スクリプト全体のキャッシュは、ほかのユーザーと共有されるので使わない）（#126）', () => {
  const m = createMock();
  m.api.getRecordSpreadsheetId_();
  m.api.getRecordSpreadsheetId_();
  assert.equal(m.counters.scriptCache, 0);
});

test('ゴミ箱に入っているとき、画面（doGet）には、元に戻す案内を出す', () => {
  const m = createMock();
  m.trash(m.api.getRecordSpreadsheetId_());
  assert.deepEqual(m.api.doGet(), { html: m.api.RECORD_MESSAGES.trashed.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';') });
  assert.equal(m.counters.create, 1);
});

test('ゴミ箱に入っているとき、保存も案内を出して止まり、何も書かない', () => {
  const m = createMock({ questions: [{ lang: 'zh-CN', no: 1, category: 'c', question: 'q', questionReading: 'qp', answer: 'a', answerReading: 'ap' }] });
  m.trash(m.api.getRecordSpreadsheetId_());
  m.writes.length = 0;
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: '' } }), { message: m.api.RECORD_MESSAGES.trashed });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), { message: m.api.RECORD_MESSAGES.trashed });
  assert.deepEqual(m.writes, []);
  assert.equal(m.counters.create, 1);
});

// ---- タブの名前を変えた・消したとき ----

test('記録シートのタブ名を変える・消すと、「しばらくして」ではなく、タブ名を戻すよう案内する（#49）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.faults.valuesGetHeader = apiError(400, `Unable to parse range: '${m.api.RECORD_SHEET_NAME}'!1:1`);
  assert.throws(() => m.api.getRecordColumns_(id), { message: m.api.RECORD_MESSAGES.sheetRenamed });
});

test('タブ名が変わっているとき、画面（doGet）にも、タブ名を戻す案内を出す', () => {
  const m = createMock();
  m.api.getRecordSpreadsheetId_();
  m.faults.valuesGetHeader = apiError(400, `Unable to parse range: '${m.api.RECORD_SHEET_NAME}'!1:1`);
  assert.deepEqual(m.api.doGet(), { html: m.api.RECORD_MESSAGES.sheetRenamed.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';') });
});

test('タブ名が変わっているとき、保存も案内を出して止まり、何も書かない', () => {
  const m = createMock({ questions: [{ lang: 'zh-CN', no: 1, category: 'c', question: 'q', questionReading: 'qp', answer: 'a', answerReading: 'ap' }] });
  m.api.getRecordSpreadsheetId_();
  m.faults.valuesGetHeader = apiError(400, `Unable to parse range: '${m.api.RECORD_SHEET_NAME}'!1:1`);
  m.writes.length = 0;
  assert.throws(() => m.api.saveCard('zh-CN', '1', { memo: { text: 'x', base: '' } }), { message: m.api.RECORD_MESSAGES.sheetRenamed });
  assert.throws(() => m.api.saveCard('zh-CN', '1', { status: '完了' }), { message: m.api.RECORD_MESSAGES.sheetRenamed });
  assert.deepEqual(m.writes, []);
});

test('ほかのタブ名が原因の「範囲を読み取れない」エラーは、無関係なので、通常の一時的なエラーとして扱う', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.faults.valuesGetHeader = apiError(400, "Unable to parse range: 'ほかのタブ'!1:1");
  assert.throws(() => m.api.getRecordColumns_(id), { message: m.api.RECORD_MESSAGES.unavailable });
});

test('シートが削除されている（見つからない）ときは、作り直して ID を保存し直す', () => {
  const m = createMock();
  const first = m.api.getRecordSpreadsheetId_();
  m.remove(first);
  const second = m.api.getRecordSpreadsheetId_();
  assert.notEqual(second, first);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), second);
});

test('標準のサービス（SpreadsheetApp、DriveApp）は使わない', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.trash(id);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.trashed });
  m.remove(id);
  m.api.getRecordSpreadsheetId_();
  m.api.getRecordColumns_(m.userProps.get(m.api.RECORD_ID_KEY));
  assert.equal(m.counters.standardServices, 0);
});

// ---- 許可の確認が先 ----

test('ALLOWED_USERS に無いユーザーは、シートを作れない（何も呼ばれない）', () => {
  const m = createMock({ activeUser: 'other@example.com' });
  assert.throws(() => m.api.getRecordSpreadsheetId_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
  assert.deepEqual(m.log, []); // ロックも、プロパティも、Drive も、触っていない
  assert.equal(m.userProps.size, 0);
});

test('メールアドレスが空のときは、拒否する（シートを作らない）', () => {
  const m = createMock({ activeUser: '' });
  assert.throws(() => m.api.getRecordSpreadsheetId_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

test('ALLOWED_USERS が未設定のときは、全員拒否する', () => {
  const m = createMock({ allowedUsers: '' });
  assert.throws(() => m.api.getRecordSpreadsheetId_(), /アクセス権がありません/);
  assert.equal(m.counters.create, 0);
});

// ---- 同時に開いたとき ----

test('ID が無いときは、ロックを取ってから ID を確認し、作ったあとにロックを放す（最初の getProperty は、ロックの外の確認）', () => {
  const m = createMock();
  m.api.getRecordSpreadsheetId_();
  assert.deepEqual(m.log, ['getProperty', 'lock', 'getProperty', 'create', 'setProperty', 'update', 'unlock']);
  assert.equal(m.isLockHeld(), false);
});

test('作っている間に、同じユーザーの別の画面が開いても、シートは2つできない', () => {
  const m = createMock();
  let second;
  // 1つ目の画面が、シートを作る直前（ロックを持っている間）に、2つ目の画面が開いた場面
  m.hooks.beforeCreate = () => {
    m.hooks.beforeCreate = undefined;
    try { m.api.getRecordSpreadsheetId_(); } catch (err) { second = err; }
  };
  m.api.getRecordSpreadsheetId_();
  assert.equal(m.counters.create, 1);
  assert.match(second.message, /混み合っています/); // 2つ目の画面は、ロックが取れず、作らずにあきらめた
});

test('保存済みの ID があり、最近確かめたばかり（キャッシュ）のときは、ロックを取らず、Drive にも聞かない（#130）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_(); // 作る
  m.api.getRecordSpreadsheetId_(); // 確かめて、キャッシュに覚える
  m.log.length = 0;
  m.counters.create = 0;
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.deepEqual(m.log, ['getProperty', 'cacheGet']); // ロックも、Drive の確認もない
  assert.equal(m.counters.create, 0);
});

test('キャッシュが切れたら、ロックを取って確かめ直す（#130）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.api.getRecordSpreadsheetId_();
  m.cacheClock.now += 10000; // 期限（秒）を過ぎる
  m.log.length = 0;
  assert.equal(m.api.getRecordSpreadsheetId_(), id);
  assert.ok(m.log.includes('lock'));
  assert.equal(m.counters.create, 1);
});

test('許可されていないユーザーは、ロックも取らず、何も作らない（#130）', () => {
  const m = createMock({ activeUser: 'stranger@example.com' });
  assert.throws(() => m.api.getRecordSpreadsheetId_(), /アクセス権がありません/);
  assert.deepEqual(m.log, []);
  assert.equal(m.counters.create, 0);
});

test('別の画面の処理中でロックが取れなかったとき：分かるメッセージで、何も作らない', () => {
  const m = createMock();
  m.api.getRecordSpreadsheetId_(); // 先に作っておく
  m.counters.create = 0;
  let second;
  // 1つ目の画面が ID を確認している間（ロックを持っている間）に、2つ目の画面が開いた場面
  // （最初の getProperty はロックの外の確認なので、2回目の getProperty＝ロックの中で動かす）
  let reads = 0;
  m.hooks.afterGetProperty = () => {
    if (++reads !== 2) return;
    m.hooks.afterGetProperty = undefined;
    try { m.api.getRecordSpreadsheetId_(); } catch (err) { second = err; }
  };
  m.api.getRecordSpreadsheetId_();
  assert.equal(second.message, m.api.RECORD_MESSAGES.busy);
  assert.equal(m.counters.create, 0);
  assert.equal(m.isLockHeld(), false); // 1つ目の画面が終わったら、ロックは放されている
});

// ---- 権限が足りない・一時的なエラー ----

const PERMISSION_URL = 'https://www.googleapis.com/auth/drive.file';

test('権限が足りないとき（作成）：分かるメッセージを出し、シートも ID も作らない。URL などの内部の詳細は含めない', () => {
  const m = createMock();
  m.faults.create = new Error(`Specified permissions are not sufficient to call Sheets.Spreadsheets.create. Required permissions: ${PERMISSION_URL}`);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), err => {
    assert.equal(err.message, m.api.RECORD_MESSAGES.permission);
    assert.doesNotMatch(err.message, /https?:|Sheets\.|drive\.file/);
    return true;
  });
  assert.equal(m.counters.create, 0);
  assert.equal(m.userProps.size, 0);
  assert.equal(m.isLockHeld(), false);
});

test('権限が足りないとき（日本語のエラー）も、同じ分かるメッセージになる', () => {
  const m = createMock();
  m.faults.create = new Error(`Sheets.Spreadsheets.create を呼び出す権限がありません。必要な権限: ${PERMISSION_URL}`);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.permission });
});

test('権限が足りないとき（保存済みの ID の確認）：作り直さず、ID も変えず、ID をメッセージに含めない', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.counters.create = 0;
  m.faults.get = apiError(403, `Insufficient Permission for ${id}`);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), err => {
    assert.equal(err.message, m.api.RECORD_MESSAGES.permission);
    assert.ok(!err.message.includes(id));
    return true;
  });
  assert.equal(m.counters.create, 0);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), id);
});

test('混雑（利用回数の制限、403 や 429）は、権限の不足ではなく、一時的なエラーとして扱う（作り直さない）', () => {
  for (const fault of [apiError(403, 'User Rate Limit Exceeded. userRateLimitExceeded'), apiError(429, 'Too Many Requests')]) {
    const m = createMock();
    const id = m.api.getRecordSpreadsheetId_();
    m.counters.create = 0;
    m.faults.get = fault;
    assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.unavailable });
    assert.equal(m.counters.create, 0);
    assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), id);
  }
});

test('HTTP のコードがあるときは、コードだけで決める（コードが 500 なら、文言に「not found」があっても作り直さない）', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.counters.create = 0;
  m.faults.get = apiError(500, 'Backend Error: related file not found');
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.unavailable });
  assert.equal(m.counters.create, 0);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), id);
});

test('コードが無い「見つからない」エラー（文言だけ）でも、削除済みとして作り直す', () => {
  const m = createMock();
  const first = m.api.getRecordSpreadsheetId_();
  m.faults.get = new Error('File not found: abc');
  const second = m.api.getRecordSpreadsheetId_();
  assert.notEqual(second, first);
});

test('一時的なエラー（500）のときは、作り直さず（二重に作らず）、分かるメッセージを出す', () => {
  const m = createMock();
  const id = m.api.getRecordSpreadsheetId_();
  m.counters.create = 0;
  m.faults.get = apiError(500, `Backend Error while reading ${id}`);
  assert.throws(() => m.api.getRecordSpreadsheetId_(), err => {
    assert.equal(err.message, m.api.RECORD_MESSAGES.unavailable);
    assert.ok(!err.message.includes(id));
    return true;
  });
  assert.equal(m.counters.create, 0);
  assert.equal(m.userProps.get(m.api.RECORD_ID_KEY), id);
});

test('見出しの書き込みに失敗しても、ID は保存済みなので、次に開いたときにシートを二重に作らない', () => {
  const m = createMock();
  m.faults.update = apiError(500, 'Backend Error');
  assert.throws(() => m.api.getRecordSpreadsheetId_(), { message: m.api.RECORD_MESSAGES.unavailable });
  assert.equal(m.counters.create, 1);
  assert.ok(m.userProps.has(m.api.RECORD_ID_KEY));
  m.faults.update = undefined;
  const id = m.api.getRecordSpreadsheetId_();
  assert.equal(m.counters.create, 1); // 新しく作っていない
  assert.equal(id, m.userProps.get(m.api.RECORD_ID_KEY));
});
