const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const f = require('../scripts/filing-gate');

const NOW = new Date('2026-11-28T12:00:00Z');
const HOURS = h => new Date(NOW.getTime() - h * 3600 * 1000).toISOString();

// ---- 起票してよいか ----

test('取り組める Issue がある間は、起票しない', () => {
  const r = f.canFileNow({ queueEmpty: false, lastFiledAt: null, now: NOW });
  assert.equal(r.allowed, false);
  assert.match(r.reason, /無しのときだけ/);
});

test('無しで、一度も起票していなければ、起票してよい', () => {
  assert.equal(f.canFileNow({ queueEmpty: true, lastFiledAt: null, now: NOW }).allowed, true);
});

test('前回から6時間たっていなければ、起票しない', () => {
  const r = f.canFileNow({ queueEmpty: true, lastFiledAt: HOURS(5), now: NOW });
  assert.equal(r.allowed, false);
  assert.match(r.reason, /6時間/);
});

test('ちょうど6時間たっていれば、起票してよい', () => {
  assert.equal(f.canFileNow({ queueEmpty: true, lastFiledAt: HOURS(6), now: NOW }).allowed, true);
});

test('6時間を超えていれば、起票してよい', () => {
  assert.equal(f.canFileNow({ queueEmpty: true, lastFiledAt: HOURS(7), now: NOW }).allowed, true);
});

// ---- 件数の上限 ----

test('1回の起票は、合計で最大3件まで', () => {
  const candidates = [1, 2, 3, 4, 5].map(n => ({ title: `候補${n}`, fingerprint: `fp-${n}` }));
  assert.equal(f.capFilings(candidates).length, 3);
  assert.equal(f.MAX_FILINGS_PER_RUN, 3);
});

test('候補が3件より少ければ、そのまま使う', () => {
  assert.equal(f.capFilings([{ title: 'a' }]).length, 1);
});

// ---- 重複の除外 ----

test('既存の Issue と指紋が同じ候補は、起票しない', () => {
  const candidates = [{ fingerprint: 'docs-code:CLAUDE.md:path' }, { fingerprint: 'code:src/index.html:ui' }];
  const left = f.filterDuplicates(candidates, ['docs-code:CLAUDE.md:path']);
  assert.deepEqual(left.map(c => c.fingerprint), ['code:src/index.html:ui']);
});

test('指紋が無い候補は、重複とみなさず残す（判断は agent が題名で行う）', () => {
  const left = f.filterDuplicates([{ title: '指紋なし' }], ['x']);
  assert.equal(left.length, 1);
});

// ---- 状態の保存 ----

test('状態ファイルが無ければ、空の状態として読む', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filing-'));
  assert.deepEqual(f.readState(path.join(dir, 'none.json')), {});
});

test('状態は書いて読み直せる', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filing-'));
  const file = path.join(dir, 'state.json');
  const next = f.markFiled({}, 2, NOW);
  f.writeState(next, file);
  const back = f.readState(file);
  assert.equal(back.lastFiledAt, NOW.toISOString());
  assert.equal(back.lastFiledCount, 2);
});

test('起票した時刻を記録すると、次の判定で6時間の制限が効く', () => {
  const state = f.markFiled({}, 1, NOW);
  const later = new Date(NOW.getTime() + 60 * 60 * 1000);
  assert.equal(f.canFileNow({ queueEmpty: true, lastFiledAt: state.lastFiledAt, now: later }).allowed, false);
});
