// src/Code.gs を Node で動かすためのモック。
// src/Code.gs は書き換えず、vm の中で実行し、Apps Script のグローバル（SpreadsheetApp など）だけ偽物を渡す。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_GS = path.join(__dirname, '..', '..', 'src/Code.gs');
const SHEET_NAME = '3行日記質問リスト100';
const HEADER_ROW = 6;
const FIRST_DATA_ROW = 7;

// 1始まりの行・列で値を読み書きする、単純なシートのモック
function createSheetMock(rows) {
  const grid = rows.map(r => r.slice());
  const cell = (r, c) => {
    const row = grid[r - 1];
    return row && row[c - 1] !== undefined ? String(row[c - 1]) : '';
  };
  const setCell = (r, c, v) => {
    while (grid.length < r) grid.push([]);
    const row = grid[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = v;
  };
  return {
    grid,
    getLastRow: () => grid.length,
    getRange(row, col, numRows = 1, numCols = 1) {
      return {
        getDisplayValue: () => cell(row, col),
        getDisplayValues: () =>
          Array.from({ length: numRows }, (_, i) =>
            Array.from({ length: numCols }, (_, j) => cell(row + i, col + j))),
        setValue(v) {
          // Apps Script では、先頭の ' は表示されずに文字として扱われる
          const stored = typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v;
          setCell(row, col, stored);
        },
        clearContent: () => setCell(row, col, ''),
      };
    },
  };
}

// 質問データ1行（B〜L列の11項目）から、シート全体の行を作る
// fields: [no, category, question, questionPinyin, answer, answerPinyin, status, doneDate, memo, corrected, expressions]
function buildRows(dataRows) {
  const rows = [];
  for (let i = 0; i < HEADER_ROW - 1; i++) rows.push([]);
  rows.push(['', 'No.', 'カテゴリー', '質問', 'ピンイン', '回答', 'ピンイン', '状態', '完了日', '自作日記メモ', '添削後', '表現']);
  for (const data of dataRows) rows.push(['', ...data]);
  return rows;
}

// Apps Script の Utilities.formatDate の代わり（yyyy-MM-dd だけ対応）。タイムゾーンは無視する。
function formatDate(date, _tz, fmt) {
  if (fmt !== 'yyyy-MM-dd') throw new Error(`モック未対応の書式: ${fmt}`);
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// src/Code.gs を読み込み、テストから呼べる関数を返す
function loadCodeGs({ sheetRows, allowedUsers = '', activeUser = 'tester@example.com' }) {
  const sheet = createSheetMock(sheetRows);
  const spreadsheet = {
    getSheetByName: name => (name === SHEET_NAME ? sheet : null),
    getSpreadsheetTimeZone: () => 'Asia/Tokyo',
  };
  const env = { activeUser };
  const sandbox = {
    SpreadsheetApp: { getActive: () => spreadsheet, flush() {} },
    Session: { getActiveUser: () => ({ getEmail: () => env.activeUser }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => (key === 'ALLOWED_USERS' ? allowedUsers : null),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { formatDate },
  };
  vm.createContext(sandbox);
  const source = fs.readFileSync(CODE_GS, 'utf8');
  vm.runInContext(
    source + '\n;this.__api = { updateStatus, updateText, getRows_, findRowByNo_ };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  return { api: sandbox.__api, sheet, env };
}

module.exports = { loadCodeGs, buildRows, FIRST_DATA_ROW };
