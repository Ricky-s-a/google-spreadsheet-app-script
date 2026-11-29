// 記録シート（src/Code.gs の「記録シート」の節）を Node で動かすためのモック。
// 高度なサービス（Sheets、Drive）、ユーザーのプロパティ、ユーザーロック、許可の確認に必要なものだけを偽物にする。
// 標準のサービス（SpreadsheetApp、DriveApp）は、触られたらエラーにする（使っていないことを確かめるため）。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_GS = path.join(__dirname, '..', '..', 'src', 'Code.gs');

// エラーを、Apps Script の高度なサービスのように作る（details.code に HTTP のコードが入る）
function apiError(code, message) {
  const err = new Error(message);
  err.details = { code };
  return err;
}

// 'シート名'!A1 / 'シート名'!1:1 / 'シート名'!A:A を、{ col, row, wholeRow, wholeCol } にする
function parseRange(range) {
  const a1 = range.split('!')[1];
  let m;
  if ((m = /^([A-Z]+)(\d+)$/.exec(a1))) return { col: colIndex(m[1]), row: Number(m[2]) - 1 };
  if ((m = /^(\d+):(\d+)$/.exec(a1))) return { wholeRow: Number(m[1]) - 1 };
  if ((m = /^([A-Z]+):([A-Z]+)$/.exec(a1))) return { wholeCol: colIndex(m[1]) };
  if ((m = /^A(\d+):([A-Z]+)$/.exec(a1))) return { fromRow: Number(m[1]) - 1, toCol: colIndex(m[2]) }; // 'A2:G'
  throw new Error(`モック未対応の範囲: ${range}`);
}

function colIndex(letters) {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

// questions を渡すと、問題データ（src/Questions.gs の QUESTIONS）の代わりに、その架空の問題を使う
function createMock({ allowedUsers = 'tester@example.com', activeUser = 'tester@example.com', questions = [] } = {}) {
  const env = { activeUser };
  const log = [];                 // 呼ばれた順の記録（'lock'、'getProperty'、'create' など）
  const files = new Map();        // id → { trashed, deleted, grid }
  const userProps = new Map();
  const scriptProps = new Map([['ALLOWED_USERS', allowedUsers]]);
  const counters = { create: 0, standardServices: 0 };
  const faults = {};              // { create: Error, get: Error, update: Error } を入れると、その呼び出しで投げる
  const hooks = {};               // { beforeCreate: fn, afterGetProperty: fn } を入れると、その呼び出しの途中で動かす（別の画面が同時に開いた場面を作る）
  let nextId = 1;
  let lockHeld = false;

  const fileOf = id => {
    const f = files.get(id);
    if (!f || f.deleted) throw apiError(404, `File not found: ${id}.`);
    return f;
  };

  const forbidden = name => new Proxy({}, {
    get() { counters.standardServices++; throw new Error(`${name} は使えません（drive.file の権限では動かない）`); },
  });

  const sandbox = {
    SpreadsheetApp: forbidden('SpreadsheetApp'),
    DriveApp: forbidden('DriveApp'),
    Session: { getActiveUser: () => ({ getEmail: () => env.activeUser }) },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: k => (scriptProps.has(k) ? scriptProps.get(k) : null) }),
      getUserProperties: () => ({
        getProperty(k) {
          log.push('getProperty');
          const value = userProps.has(k) ? userProps.get(k) : null;
          if (hooks.afterGetProperty) hooks.afterGetProperty();
          return value;
        },
        setProperty(k, v) { log.push('setProperty'); userProps.set(k, v); },
      }),
    },
    LockService: {
      getUserLock: () => ({
        waitLock() {
          log.push('lock');
          if (lockHeld) throw new Error('Could not obtain lock after 10000 milliseconds.');
          lockHeld = true;
        },
        releaseLock() { log.push('unlock'); lockHeld = false; },
      }),
    },
    Drive: {
      Files: {
        get(id) {
          log.push('driveGet');
          if (faults.get) throw faults.get;
          const f = fileOf(id);
          return { id, trashed: f.trashed };
        },
      },
    },
    Sheets: {
      Spreadsheets: {
        create(resource) {
          log.push('create');
          if (hooks.beforeCreate) hooks.beforeCreate();
          if (faults.create) throw faults.create;
          counters.create++;
          const id = `file-${nextId++}`;
          files.set(id, { trashed: false, deleted: false, grid: [], title: resource.properties.title });
          return { spreadsheetId: id };
        },
        Values: {
          update(resource, id, range) {
            log.push('update');
            if (faults.update) throw faults.update;
            const f = fileOf(id);
            const pos = parseRange(range);
            resource.values.forEach((row, i) => {
              const r = pos.row + i;
              while (f.grid.length <= r) f.grid.push([]);
              row.forEach((v, j) => { f.grid[r][pos.col + j] = v; });
            });
            return {};
          },
          get(id, range) {
            log.push('valuesGet');
            if (faults.valuesGet && range.includes('2:')) throw faults.valuesGet; // 全行の読み込みだけ失敗させる（見出し行は読める）
            return { values: readRange(fileOf(id), range) };
          },
          batchGet(id, opts) {
            log.push('batchGet');
            const f = fileOf(id);
            return { valueRanges: opts.ranges.map(r => ({ values: readRange(f, r) })) };
          },
        },
      },
    },
    HtmlService: {
      createHtmlOutput: html => ({ html }),
      createTemplateFromFile: () => ({ evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) }),
    },
    console: { error() {}, log() {} },
  };

  // 範囲の値を、Sheets API のように返す（行の終わりの空は、切り詰める。空の行は [] になる）
  function readRange(f, range) {
    const pos = parseRange(range);
    if (pos.fromRow !== undefined) {
      // 行の終わりの空は切り詰め、終わりの空の行は省く（途中の空の行は []）
      const rows = f.grid.slice(pos.fromRow).map(r => {
        const row = Array.from({ length: Math.min(r.length, pos.toCol + 1) }, (_, i) => (r[i] === undefined ? '' : r[i]));
        while (row.length && row[row.length - 1] === '') row.pop();
        return row;
      });
      while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
      return rows.length ? rows : undefined;
    }
    if (pos.wholeRow !== undefined) {
      const row = (f.grid[pos.wholeRow] || []).map(v => (v === undefined ? '' : v));
      while (row.length && row[row.length - 1] === '') row.pop();
      return row.length ? [row] : undefined;
    }
    const col = f.grid.map(r => [r[pos.wholeCol] === undefined ? '' : r[pos.wholeCol]]);
    while (col.length && col[col.length - 1][0] === '') col.pop();
    return col.length ? col.map(r => (r[0] === '' ? [] : r)) : undefined;
  }

  vm.createContext(sandbox);
  // 問題データ（Apps Script では、別ファイルの定数がそのまま使える）
  vm.runInContext(`const QUESTIONS = ${JSON.stringify(questions)};`, sandbox, { filename: 'Questions.gs' });
  vm.runInContext(
    fs.readFileSync(CODE_GS, 'utf8') +
      '\n;this.__api = { getRows_, doGet, getRecordSpreadsheetId_, getRecordColumns_, findRecordRow_, columnLetter_, RECORD_FIELDS, RECORD_ID_KEY, RECORD_MESSAGES };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  const api = sandbox.__api;
  const plain = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x))); // assert で比べられる形にする

  return {
    api: {
      getRows_: () => plain(api.getRows_()),
      doGet: () => plain(api.doGet()),
      getRecordSpreadsheetId_: () => api.getRecordSpreadsheetId_(),
      getRecordColumns_: id => plain(api.getRecordColumns_(id)),
      findRecordRow_: (id, columns, lang, no) => api.findRecordRow_(id, columns, lang, no),
      columnLetter_: n => api.columnLetter_(n),
      RECORD_FIELDS: plain(api.RECORD_FIELDS),
      RECORD_ID_KEY: api.RECORD_ID_KEY,
      RECORD_MESSAGES: plain(api.RECORD_MESSAGES),
    },
    env, log, files, userProps, scriptProps, counters, faults, hooks,
    isLockHeld: () => lockHeld,
    // 記録シートの中身を、テストから直接置く・読む
    setGrid: (id, grid) => { files.get(id).grid = grid.map(r => r.slice()); },
    getGrid: id => files.get(id).grid.map(r => r.slice()),
    trash: id => { files.get(id).trashed = true; },
    remove: id => { files.get(id).deleted = true; },
    apiError,
  };
}

module.exports = { createMock, apiError };
