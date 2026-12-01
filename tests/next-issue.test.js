const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decideNext, needsClaude, collectAndDecide, prerequisites } = require('../scripts/next-issue');

const OWNER = 'owner';
const GO = { stop: false, reasons: [] };
const AC = '## 受け入れ条件\n- 直っている';

function issue(number, { labels = ['priority:medium'], author = OWNER, body = AC, comments = [], title = `題名${number}` } = {}) {
  return { number, title, labels: labels.map(name => ({ name })), author: { login: author }, body, comments };
}

test('自動化の PR が開いていれば、待機（Claude は要らない）', () => {
  const d = decideNext({ prs: [{ number: 9, headRefName: 'issue-3-x', state: 'OPEN' }], stop: GO, openIssues: [issue(1)], owner: OWNER });
  assert.equal(d.action, 'wait');
  assert.equal(needsClaude(d), false);
});

test('自動化ではない PR は、待機の理由にしない', () => {
  const d = decideNext({ prs: [{ number: 9, headRefName: 'feature-x', state: 'OPEN' }], stop: GO, openIssues: [issue(1)], owner: OWNER });
  assert.equal(d.action, 'develop');
});

test('止める条件に当たれば、停止', () => {
  const d = decideNext({ stop: { stop: true, reasons: ['STOP ファイルがあります'] }, openIssues: [issue(1)], owner: OWNER });
  assert.equal(d.action, 'stop');
  assert.match(d.reason, /STOP/);
  assert.equal(needsClaude(d), false);
});

test('停止の確認が無ければ、停止（安全側）', () => {
  assert.equal(decideNext({ openIssues: [issue(1)], owner: OWNER }).action, 'stop');
});

test('優先度ラベルが無い Issue があれば、triage（Claude が要る）', () => {
  const d = decideNext({ stop: GO, openIssues: [issue(1), issue(2, { labels: [] })], owner: OWNER });
  assert.equal(d.action, 'triage');
  assert.deepEqual(d.triage, [2]);
  assert.equal(needsClaude(d), true);
});

test('オーナー以外が作った Issue は、対象にしない（優先度が無くても triage しない）', () => {
  const d = decideNext({ stop: GO, openIssues: [issue(1, { author: 'someone', labels: [] })], owner: OWNER, filing: { allowed: false, reason: 'x' } });
  assert.equal(d.action, 'idle');
  assert.deepEqual(d.excluded, [{ number: 1, reason: '作成者がオーナーではない' }]);
});

test('本文に指紋があっても、作成者がオーナーでなければ対象にしない', () => {
  const body = `<!-- fingerprint: code:x -->\n${AC}`;
  const d = decideNext({ stop: GO, openIssues: [issue(1, { author: 'someone', body })], owner: OWNER });
  assert.notEqual(d.action, 'develop');
});

test('stop ラベルと、失敗3回の Issue は対象にしない', () => {
  const fail = { body: '<!-- automation-failure -->' };
  const d = decideNext({
    stop: GO, owner: OWNER, filing: { allowed: false, reason: '' },
    openIssues: [issue(1, { labels: ['priority:high', 'stop'] }), issue(2, { comments: [fail, fail, fail] })],
  });
  assert.equal(d.action, 'idle');
  assert.equal(d.excluded.length, 2);
});

test('失敗2回なら、まだ選ぶ（回数を報告する）', () => {
  const fail = { body: '<!-- automation-failure -->' };
  const d = decideNext({ stop: GO, owner: OWNER, openIssues: [issue(1, { comments: [fail, fail] })] });
  assert.equal(d.action, 'develop');
  assert.equal(d.issue.failures, 2);
});

test('優先度 → 番号の順で、1件だけ選ぶ', () => {
  const d = decideNext({
    stop: GO, owner: OWNER,
    openIssues: [issue(5, { labels: ['priority:low'] }), issue(7, { labels: ['priority:high'] }), issue(6, { labels: ['priority:high'] })],
  });
  assert.equal(d.action, 'develop');
  assert.equal(d.issue.number, 6);
  assert.equal(d.issue.priority, 'priority:high');
});

test('受け入れ条件が無い Issue は選ばない', () => {
  const d = decideNext({ stop: GO, owner: OWNER, openIssues: [issue(1, { body: '直してほしい' })], filing: { allowed: true } });
  assert.equal(d.action, 'file');
  assert.deepEqual(d.excluded, [{ number: 1, reason: '受け入れ条件がない' }]);
});

test('前提の Issue が閉じていなければ（不明も含めて）選ばない', () => {
  const body = `## 前提\n- #3 と #4\n\n${AC}`;
  const open = decideNext({ stop: GO, owner: OWNER, openIssues: [issue(1, { body })], prereqStates: { 3: 'CLOSED', 4: 'OPEN' } });
  assert.notEqual(open.action, 'develop');
  assert.match(open.excluded[0].reason, /#4/);
  const unknown = decideNext({ stop: GO, owner: OWNER, openIssues: [issue(1, { body })], prereqStates: { 3: 'CLOSED' } });
  assert.notEqual(unknown.action, 'develop');
  const done = decideNext({ stop: GO, owner: OWNER, openIssues: [issue(1, { body })], prereqStates: { 3: 'CLOSED', 4: 'CLOSED' } });
  assert.equal(done.action, 'develop');
});

test('前提は「## 前提」の節の中の数字だけを読む', () => {
  const body = '#1 は関係ない\n## 前提\n- #2、#2a、#x\n### 補足 #3\n## 受け入れ条件\n- #4';
  assert.deepEqual(prerequisites(body), [2, 3]);
  assert.deepEqual(prerequisites('前提なし'), []);
  assert.deepEqual(prerequisites(undefined), []);
});

test('取り組める Issue が無いとき、起票の間隔しだいで file / idle', () => {
  assert.equal(decideNext({ stop: GO, owner: OWNER, filing: { allowed: true } }).action, 'file');
  const idle = decideNext({ stop: GO, owner: OWNER, filing: { allowed: false, reason: '6時間たっていない' } });
  assert.equal(idle.action, 'idle');
  assert.equal(needsClaude(idle), false);
});

// 実際の集め方（gh の代わりに偽の関数を渡す）
function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'next-issue-'));
}

function fakeGh({ prs = [], open = [], owner = OWNER, views = {} } = {}) {
  const calls = [];
  const fn = args => {
    calls.push(args.join(' '));
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(prs);
    if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify(open);
    if (args[0] === 'api' && args[1] === 'user') return `${owner}\n`;
    if (args[0] === 'issue' && args[1] === 'view') {
      if (!(args[2] in views)) throw new Error('not found');
      return JSON.stringify({ state: views[args[2]] });
    }
    throw new Error(`想定していない引数: ${args.join(' ')}`);
  };
  fn.calls = calls;
  return fn;
}

test('collectAndDecide：前提が開いている一覧にあれば OPEN、無ければ1件ずつ確認する', () => {
  const body = `## 前提\n- #2 #8\n${AC}`;
  const gh = fakeGh({ open: [issue(1, { body }), issue(2)], views: { 8: 'CLOSED' } });
  const d = collectAndDecide({ root: tempRoot(), runGh: gh });
  assert.equal(d.action, 'develop');
  assert.equal(d.issue.number, 2); // #1 は前提の #2 が開いているので外れる
  assert.deepEqual(d.excluded, [{ number: 1, reason: '前提が済んでいない（#2）' }]);
  assert.ok(gh.calls.includes('issue view 8 --json state'));
  assert.ok(!gh.calls.includes('issue view 2 --json state'));
});

test('collectAndDecide：STOP ファイルがあれば止める', () => {
  const root = tempRoot();
  fs.writeFileSync(path.join(root, 'STOP'), '');
  assert.equal(collectAndDecide({ root, runGh: fakeGh({ open: [issue(1)] }) }).action, 'stop');
});

test('collectAndDecide：GitHub の状態を確認できなければ止める', () => {
  const d = collectAndDecide({ root: tempRoot(), runGh: () => { throw new Error('network down'); } });
  assert.equal(d.action, 'stop');
  assert.match(d.reason, /確認できない/);
});
