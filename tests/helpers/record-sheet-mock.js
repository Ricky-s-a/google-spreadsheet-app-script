// 記録シート（src/Code.gs の「記録シート」の節）を Node で動かすためのモック。
// 高度なサービス（Sheets、Drive）、ユーザーのプロパティ、ユーザーロック、許可の確認に必要なものだけを偽物にする。
// 標準のサービス（SpreadsheetApp、DriveApp）は、触られたらエラーにする（使っていないことを確かめるため）。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { defineQuestions, registerExtraLangs, ALL_QUESTIONS_SOURCE } = require('./questions-setup');

const CODE_GS = path.join(__dirname, '..', '..', 'src', 'Code.gs');

// エラーを、Apps Script の高度なサービスのように作る（details.code に HTTP のコードが入る）
function apiError(code, message) {
  const err = new Error(message);
  err.details = { code };
  return err;
}

// 'シート名'!A1 / 'シート名'!1:1 / 'シート名'!A:A を、{ col, row, wholeRow, wholeCol } にする
function parseRange(range) {
  if (!range.includes('!')) return { fromRow: 0, toCol: Infinity }; // 'シート名'（シート全体）
  const a1 = range.split('!')[1];
  let m;
  if ((m = /^([A-Z]+)(\d+)$/.exec(a1))) return { col: colIndex(m[1]), row: Number(m[2]) - 1 };
  if ((m = /^(\d+):(\d+)$/.exec(a1))) return { wholeRow: Number(m[1]) - 1 };
  if ((m = /^([A-Z]+):([A-Z]+)$/.exec(a1))) return { wholeCol: colIndex(m[1]) };
  if ((m = /^A(\d+):([A-Z]+)(\d*)$/.exec(a1))) return { fromRow: Number(m[1]) - 1, toCol: colIndex(m[2]), toRow: m[3] ? Number(m[3]) : undefined }; // 'A2:G'、'A5:G5'
  throw new Error(`モック未対応の範囲: ${range}`);
}

function colIndex(letters) {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

// questions を渡すと、問題データ（src/Questions_*.gs）の代わりに、その架空の問題を使う
// oldGrid を渡すと、「今のスプレッドシート」（SpreadsheetApp.getActive()）を、その架空の表（行の配列。A列から）で用意する。読むメソッドだけを持ち、書くメソッドは無い。
function createMock({ allowedUsers = 'tester@example.com', activeUser = 'tester@example.com', questions = [], oldGrid = null, oldSheetName = '3行日記質問リスト100' } = {}) {
  const env = { activeUser };
  const log = [];                 // 呼ばれた順の記録（'lock'、'getProperty'、'create' など）
  const files = new Map();        // id → { trashed, deleted, grid }
  const userProps = new Map();    // 最初のユーザー（activeUser）のプロパティ
  const propsByUser = new Map([[activeUser, userProps]]); // ユーザーのプロパティは、ユーザーごとに別（env.activeUser を変えると切り替わる）
  const propsOf = () => {
    if (!propsByUser.has(env.activeUser)) propsByUser.set(env.activeUser, new Map());
    return propsByUser.get(env.activeUser);
  };
  const cacheByUser = new Map();  // ユーザーのキャッシュも、ユーザーごとに別
  const cacheClock = { now: 0 };  // キャッシュの時計（秒）。テストが進めると、期限が切れる
  const cacheOf = () => {
    if (!cacheByUser.has(env.activeUser)) cacheByUser.set(env.activeUser, new Map());
    return cacheByUser.get(env.activeUser);
  };
  const templates = [];           // doGet が作ったテンプレート（画面に渡した値を確かめる）
  let nextUuid = 1;
  const scriptProps = new Map([['ALLOWED_USERS', allowedUsers]]);
  const counters = { create: 0, standardServices: 0, scriptCache: 0 };
  const writes = [];              // 書き込みの記録（kind、range、valueInputOption、values）
  const clock = { zone: 'Asia/Tokyo', dates: { 'Asia/Tokyo': '2026-11-29' }, time: '09:05', zones: [] }; // 今日の日付・時刻と、使われたタイムゾーン
  const faults = {};              // { create: Error, get: Error, update: Error } を入れると、その呼び出しで投げる
  const hooks = {};               // { beforeCreate: fn, afterGetProperty: fn } を入れると、その呼び出しの途中で動かす（別の画面が同時に開いた場面を作る）
  const consoleLogs = [];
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

  const oldCalls = [];            // 今のスプレッドシートに対して呼ばれたメソッド名
  const oldSheet = oldGrid && {
    getLastRow: () => { oldCalls.push('getLastRow'); return oldGrid.length; },
    getRange: (row, col, numRows, numCols) => {
      oldCalls.push('getRange');
      return {
        getDisplayValues: () => {
          oldCalls.push('getDisplayValues');
          return Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => {
            const v = (oldGrid[row - 1 + i] || [])[col - 1 + j];
            return v === undefined || v === null ? '' : String(v);
          }));
        },
      };
    },
  };

  const sandbox = {
    SpreadsheetApp: oldGrid
      ? { getActive: () => ({ getSheetByName: name => { oldCalls.push('getSheetByName'); return name === oldSheetName ? oldSheet : null; } }) }
      : forbidden('SpreadsheetApp'),
    DriveApp: forbidden('DriveApp'),
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: k => (scriptProps.has(k) ? scriptProps.get(k) : null) }),
      getUserProperties: () => ({
        getProperty(k) {
          log.push('getProperty');
          const props = propsOf();
          const value = props.has(k) ? props.get(k) : null;
          if (hooks.afterGetProperty) hooks.afterGetProperty();
          return value;
        },
        setProperty(k, v) { log.push('setProperty'); propsOf().set(k, v); },
      }),
    },
    // キャッシュ：ユーザーごとに別。有効期限は、テストが進める時計（cacheClock.now、秒）で決まる。スクリプト全体のキャッシュは使えない（#126）
    CacheService: {
      getUserCache: () => ({
        get(k) {
          log.push('cacheGet');
          if (faults.cache) throw faults.cache;
          const e = cacheOf().get(k);
          return e && e.expires > cacheClock.now ? e.value : null;
        },
        put(k, v, seconds) {
          log.push('cachePut');
          if (faults.cache) throw faults.cache;
          cacheOf().set(k, { value: String(v), expires: cacheClock.now + seconds });
        },
      }),
      getScriptCache: () => { counters.scriptCache++; throw new Error('スクリプト全体のキャッシュは使えません（ユーザー単位のキャッシュだけを使う）'); },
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
          update(resource, id, range, opts) {
            log.push('update');
            if (faults.update) throw faults.update;
            writes.push({ kind: 'update', range, valueInputOption: opts && opts.valueInputOption, values: resource.values });
            putValues(fileOf(id), range, resource.values);
            return {};
          },
          // 複数の範囲を、まとめて書く（どれかが失敗すれば、何も書かない）
          batchUpdate(resource, id) {
            log.push('batchUpdate');
            if (hooks.beforeWrite) hooks.beforeWrite();
            if (faults.batchUpdate) throw faults.batchUpdate;
            const f = fileOf(id);
            for (const d of resource.data) {
              writes.push({ kind: 'batchUpdate', range: d.range, valueInputOption: resource.valueInputOption, values: d.values });
              putValues(f, d.range, d.values);
            }
            return {};
          },
          // 表の最後の行の次に、行を追加する
          append(resource, id, range, opts) {
            log.push('append');
            if (hooks.beforeWrite) hooks.beforeWrite();
            if (faults.append) throw faults.append;
            const f = fileOf(id);
            writes.push({ kind: 'append', range, valueInputOption: opts && opts.valueInputOption, values: resource.values });
            let end = f.grid.length;
            while (end > 0 && f.grid[end - 1].every(v => v === undefined || v === '')) end--;
            f.grid.length = end;
            for (const row of resource.values) f.grid.push(row.slice());
            return {};
          },
          get(id, range) {
            log.push('valuesGet');
            if (faults.valuesGet && !range.includes('1:1')) throw faults.valuesGet; // 全行（見出し行を含む表全体）の読み込みだけ失敗させる（見出し行だけの読み込みは通す）
            if (faults.valuesGetHeader && (range.includes('1:1') || !range.includes('!'))) throw faults.valuesGetHeader; // 見出し行の読み込みだけ失敗させる（タブ名が無いときなど）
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
    // 今日の日付は、テストが決める（clock.now）。どのタイムゾーンで文字列にしたかを、clock.zones に残す
    Session: { getActiveUser: () => ({ getEmail: () => env.activeUser }), getScriptTimeZone: () => clock.zone },
    Utilities: {
      formatDate(_d, zone, fmt) {
        clock.zones.push(zone);
        const date = clock.dates[zone] || '0000-00-00';
        if (fmt === 'yyyy-MM-dd HH:mm') return `${date} ${clock.time}`;
        if (fmt !== 'yyyy-MM-dd') throw new Error(`モック未対応の書式: ${fmt}`);
        return date;
      },
      getUuid: () => `uuid-${nextUuid++}`,
    },
    // 拒否画面（deniedPage_）が、アカウント切り替えの戻り先に使う Web App の URL
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.example.com/exec' }) },
    HtmlService: {
      createHtmlOutput: html => ({ html, setTitle() { return this; } }),
      createTemplateFromFile: () => {
        const tpl = { evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) };
        templates.push(tpl);
        return tpl;
      },
    },
    console: { error() {}, log(...a) { consoleLogs.push(a.join(' ')); } },
  };

  // 'シート名'!B3 を左上として、値を書く
  function putValues(f, range, values) {
    const pos = parseRange(range);
    values.forEach((row, i) => {
      const r = pos.row + i;
      while (f.grid.length <= r) f.grid.push([]);
      row.forEach((v, j) => { f.grid[r][pos.col + j] = v; });
    });
  }

  // 範囲の値を、Sheets API のように返す（行の終わりの空は、切り詰める。空の行は [] になる）
  function readRange(f, range) {
    const pos = parseRange(range);
    if (pos.fromRow !== undefined) {
      // 行の終わりの空は切り詰め、終わりの空の行は省く（途中の空の行は []）
      const rows = f.grid.slice(pos.fromRow, pos.toRow).map(r => {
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
  defineQuestions(sandbox, questions);
  vm.runInContext(
    fs.readFileSync(CODE_GS, 'utf8') +
      '\n;this.__api = { getRows_, doGet, saveCard, setLang, getRecordSpreadsheetId_, getRecordColumns_, migrateRecords_: typeof migrateRecords_ === "function" ? migrateRecords_ : undefined, findRecordRowInTable_, readRecordTable_, columnLetter_, RECORD_FIELDS, RECORD_ID_KEY, RECORD_SHEET_NAME, RECORD_MESSAGES, VIEWER_KEY, VIEWER_MESSAGES };',
    sandbox,
    { filename: 'src/Code.gs' },
  );
  registerExtraLangs(sandbox, questions);
  const api = sandbox.__api;
  const plain = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x))); // assert で比べられる形にする
  // 保存の呼び出しで viewer を省いたときは、今のユーザーが画面を開いたときの印を使う（画面を開いてから保存する、ふつうの場面）。
  // 印が無ければ、画面を開いたときと同じように作っておく（呼び出しの記録 log には残さない）。
  // 印を確かめるテストでは、viewer を明示して渡す。
  const viewerArgs = args => {
    if (args.length > 0) return args;
    const props = propsOf();
    if (!props.has(api.VIEWER_KEY)) props.set(api.VIEWER_KEY, `uuid-${nextUuid++}`);
    return [props.get(api.VIEWER_KEY)];
  };

  return {
    api: {
      getRows_: (...a) => plain(api.getRows_(...a)),
      saveCard: (lang, no, changes, ...viewer) => plain(api.saveCard(lang, no, changes, ...viewerArgs(viewer))),
      setLang: (lang, ...viewer) => plain(api.setLang(lang, ...viewerArgs(viewer))),
      doGet: () => plain(api.doGet()),
      migrateRecords_: (...a) => plain(api.migrateRecords_(...a)),
      getRecordSpreadsheetId_: () => api.getRecordSpreadsheetId_(),
      getRecordColumns_: id => plain(api.getRecordColumns_(id)),
      findRecordRow_: (id, columns, lang, no) => api.findRecordRowInTable_(api.readRecordTable_(id), columns, lang, no),
      columnLetter_: n => api.columnLetter_(n),
      RECORD_FIELDS: plain(api.RECORD_FIELDS),
      RECORD_ID_KEY: api.RECORD_ID_KEY,
      RECORD_SHEET_NAME: api.RECORD_SHEET_NAME,
      RECORD_MESSAGES: plain(api.RECORD_MESSAGES),
      VIEWER_KEY: api.VIEWER_KEY,
      VIEWER_MESSAGES: plain(api.VIEWER_MESSAGES),
    },
    templates, propsOf,
    questions: () => vm.runInContext(ALL_QUESTIONS_SOURCE, sandbox),
    env, log, consoleLogs, oldCalls, files, userProps, scriptProps, counters, faults, hooks, writes, clock, cacheClock,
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
