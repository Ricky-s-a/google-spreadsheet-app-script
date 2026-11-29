// 権限を「このスプレッドシートだけ」に絞る（ほかのスプレッドシートにはアクセスしない）。
/**
 * @OnlyCurrentDoc
 */

const CONFIG = {
  SHEET_NAME: '3行日記質問リスト100',
  HEADER_ROW: 6,   // 見出し行
  FIRST_COL: 2,    // B列
  LAST_COL: 12,    // L列
  // B列〜L列の順に対応するフィールド名
  FIELDS: [
    'no', 'category', 'question', 'questionPinyin', 'answer', 'answerPinyin',
    'status', 'doneDate', 'memo', 'corrected', 'expressions',
  ],
};

// 学習ステータス（シートの入力規則と同じ値）
const STATUSES = ['未着手', '勉強中', '復習中', '完了'];

// 画面から文章を編集できる列（J列：自作日記メモ、K列：添削後、L列：表現）
const EDITABLE_TEXT_FIELDS = ['memo', 'corrected', 'expressions'];
const MAX_TEXT_LENGTH = 2000;

// 画面（google.script.run）から呼べるのは、名前が「_」で終わらない関数だけ。
// 画面から呼べる関数を追加するときは、最初に権限を確認すること。

function doGet() {
  if (!isAllowed_()) {
    return HtmlService.createHtmlOutput('アクセス権がありません。');
  }
  const tpl = HtmlService.createTemplateFromFile('index');
  // </script> などで画面が壊れないように < をエスケープする
  tpl.dataJson = JSON.stringify(getRows_()).replace(/</g, '\\u003c');
  return tpl.evaluate()
    .setTitle('中国語3行日記')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ステータスを変更する（画面から呼ぶ）。
// 「完了」にしたら、完了日を今日の日付にする（最後に完了した日）。「完了」から別のステータスに戻しても、完了日は消さない。
function updateStatus(no, status) {
  assertAllowed_();
  if (!STATUSES.includes(status)) {
    throw new Error('ステータスの値が正しくありません。');
  }
  return withLock_(() => {
    const sheet = getSheet_();
    const row = findRowByNo_(sheet, no);
    const statusCell = sheet.getRange(row, columnOf_('status'));
    const doneDateCell = sheet.getRange(row, columnOf_('doneDate'));
    statusCell.setValue(status);
    // 完了日は消さない（「完了」から戻しても残す）。「完了」にするたびに今日の日付にする
    if (status === '完了') doneDateCell.setValue(today_());
    SpreadsheetApp.flush();
    return { ok: true, row: readRow_(sheet, row) };
  });
}

// 自作日記メモ・添削後・表現を更新する（画面から呼ぶ）。
// baseText は、画面で編集を始めたとき（または前回保存したとき）の値。
// 今のセルの値と違うときは、ほかの場所（PCなど）で変更されているので保存せず、最新の行を返す。
function updateText(no, field, text, baseText) {
  assertAllowed_();
  if (!EDITABLE_TEXT_FIELDS.includes(field)) {
    throw new Error('この項目は編集できません。');
  }
  if (typeof text !== 'string' || typeof baseText !== 'string') {
    throw new Error('入力の形式が正しくありません。');
  }
  const value = normalizeNewlines_(text);
  if (value.length > MAX_TEXT_LENGTH) {
    throw new Error(`${MAX_TEXT_LENGTH}字以内で入力してください。`);
  }
  return withLock_(() => {
    const sheet = getSheet_();
    const row = findRowByNo_(sheet, no);
    const cell = sheet.getRange(row, columnOf_(field));
    if (cell.getDisplayValue() !== normalizeNewlines_(baseText)) {
      return { ok: false, conflict: true, row: readRow_(sheet, row) };
    }
    if (value === '') {
      cell.clearContent();
    } else {
      // 先頭に ' を付けて、数式・数値・日付として扱われないようにする（' はセルに残らない）
      cell.setValue("'" + value);
    }
    SpreadsheetApp.flush();
    return { ok: true, row: readRow_(sheet, row) };
  });
}

// ---- 権限 ----

// 閲覧を許可するメールアドレス（カンマ区切り）。
// リポジトリに書かないため、Apps Script の「プロジェクトの設定 → スクリプト プロパティ」に
// キー「ALLOWED_USERS」で設定する。未設定の場合は全員閲覧不可。
function getAllowedUsers_() {
  return (PropertiesService.getScriptProperties().getProperty('ALLOWED_USERS') || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function isAllowed_() {
  const me = Session.getActiveUser().getEmail();
  return getAllowedUsers_().includes(me);
}

function assertAllowed_() {
  if (!isAllowed_()) throw new Error('アクセス権がありません。');
}

// ---- 問題データ ----

// 問題データ（全員で共通）は、src/Questions.gs の QUESTIONS にある（同じプロジェクトのファイルは、1つの共通の空間で動くので、別ファイルの定数をそのまま使える）。
// 形式は docs/questions-format.md を見ること。個人の記録は含まない（記録は、ユーザーごとの記録シート）。
// 将来ほかの言語を足せるように、問題は言語コード（lang）を持つ。今は 'zh-CN' だけ。
const DEFAULT_LANG = 'zh-CN';

// 注意：返す問題は QUESTIONS の要素そのもの（全員で共通）なので、呼び出し側で書き換えない（読み取り専用として扱う）。
// QUESTIONS が無い（src/Questions.gs の貼り忘れ）と、下の関数を呼んだときに ReferenceError になる。

// 指定した言語の問題の一覧（並びは QUESTIONS のまま）
function getQuestions_(lang) {
  return QUESTIONS.filter(q => q.lang === lang);
}

// 「言語＋No.」で、問題を1つ引く。見つからなければ null。
// 言語が違えば、同じ No. でも別の問題として扱う。No. は、数値でも文字列でもよい。
function findQuestion_(lang, no) {
  const key = String(no === null || no === undefined ? '' : no).trim();
  if (key === '') return null;
  return QUESTIONS.find(q => q.lang === lang && String(q.no) === key) || null;
}

// ---- シートの読み書き ----

function getSheet_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error(`シート「${CONFIG.SHEET_NAME}」が見つかりません。`);
  return sheet;
}

function getRows_() {
  const sheet = getSheet_();
  const firstRow = CONFIG.HEADER_ROW + 1;
  const lastRow = sheet.getLastRow();
  if (lastRow < firstRow) return [];

  const width = CONFIG.LAST_COL - CONFIG.FIRST_COL + 1;
  return sheet
    .getRange(firstRow, CONFIG.FIRST_COL, lastRow - firstRow + 1, width)
    .getDisplayValues()
    .filter(r => r.some(v => v !== ''))
    .map(toRowObject_);
}

function toRowObject_(values) {
  return Object.fromEntries(CONFIG.FIELDS.map((f, i) => [f, values[i]]));
}

// フィールド名から列番号を求める（例：'status' → 8 = H列）
function columnOf_(field) {
  return CONFIG.FIRST_COL + CONFIG.FIELDS.indexOf(field);
}

// No.（B列）で行を探す。行番号は並べ替えなどで変わるため、画面からは受け取らない。
function findRowByNo_(sheet, no) {
  const key = String(no === null || no === undefined ? '' : no).trim();
  if (key === '' || key.length > 20) throw new Error('No. が正しくありません。');
  const firstRow = CONFIG.HEADER_ROW + 1;
  const lastRow = sheet.getLastRow();
  if (lastRow < firstRow) throw new Error(`No.${key} の行が見つかりません。`);
  const nos = sheet
    .getRange(firstRow, columnOf_('no'), lastRow - firstRow + 1, 1)
    .getDisplayValues()
    .map(r => r[0].trim());
  const index = nos.indexOf(key);
  if (index === -1) throw new Error(`No.${key} の行が見つかりません。`);
  if (nos.indexOf(key, index + 1) !== -1) throw new Error(`No.${key} が重複しているため、更新できません。`);
  return firstRow + index;
}

function readRow_(sheet, row) {
  const width = CONFIG.LAST_COL - CONFIG.FIRST_COL + 1;
  return toRowObject_(sheet.getRange(row, CONFIG.FIRST_COL, 1, width).getDisplayValues()[0]);
}

function normalizeNewlines_(s) {
  return s.replace(/\r\n?/g, '\n');
}

// 保存が同時に実行されても混ざらないように、1件ずつ順番に処理する
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000); // 10秒待っても順番が来なければエラーにする
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// スプレッドシートのタイムゾーンでの今日の日付（例：2026-11-28）
function today_() {
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
}
