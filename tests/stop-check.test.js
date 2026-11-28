const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { evaluateStop, checkStop } = require('../scripts/stop-check');

// 判定そのもの
test('何も無ければ、止めない', () => {
  assert.deepEqual(evaluateStop({}), { stop: false, reasons: [] });
});

test('STOP ファイルがあれば、止める', () => {
  const r = evaluateStop({ stopFileExists: true });
  assert.equal(r.stop, true);
  assert.match(r.reasons[0], /STOP ファイル/);
});

test('対象の Issue に stop ラベルがあれば、止める', () => {
  const r = evaluateStop({ issueLabels: ['bug', 'stop'] });
  assert.equal(r.stop, true);
  assert.match(r.reasons[0], /stop ラベル/);
});

test('どれかの Issue に stop-all ラベルがあれば、止める', () => {
  const r = evaluateStop({ openIssueLabels: ['bug', 'stop-all'] });
  assert.equal(r.stop, true);
  assert.match(r.reasons[0], /stop-all/);
});

test('GitHub の状態を確認できなければ、止める（安全側）', () => {
  const r = evaluateStop({ githubError: 'network down' });
  assert.equal(r.stop, true);
  assert.match(r.reasons[0], /確認できない/);
});

test('複数の理由が重なると、すべて報告する', () => {
  const r = evaluateStop({ stopFileExists: true, issueLabels: ['stop'], openIssueLabels: ['stop-all'] });
  assert.equal(r.reasons.length, 3);
});

// 実際の確認（gh の代わりに、偽の関数を渡す）
function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stop-check-'));
}

function fakeGh({ issue = { labels: [] }, open = [] } = {}) {
  return args => {
    if (args[0] === 'issue' && args[1] === 'view') return JSON.stringify(issue);
    if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify(open);
    throw new Error(`想定していない引数: ${args.join(' ')}`);
  };
}

test('checkStop：STOP ファイルがあれば、gh を呼ばなくても止まる', () => {
  const root = tempRoot();
  fs.writeFileSync(path.join(root, 'STOP'), '');
  const r = checkStop({ root, issueNumber: 2, runGh: fakeGh() });
  assert.equal(r.stop, true);
});

test('checkStop：何も無ければ、進めてよい', () => {
  const r = checkStop({ root: tempRoot(), issueNumber: 2, runGh: fakeGh({ issue: { labels: [{ name: 'bug' }] } }) });
  assert.equal(r.stop, false);
});

test('checkStop：対象の Issue の stop ラベルを読んで、止める', () => {
  const r = checkStop({
    root: tempRoot(), issueNumber: 2,
    runGh: fakeGh({ issue: { labels: [{ name: 'stop' }] } }),
  });
  assert.equal(r.stop, true);
});

test('checkStop：開いている Issue の stop-all を読んで、止める', () => {
  const r = checkStop({
    root: tempRoot(), issueNumber: 2,
    runGh: fakeGh({ open: [{ labels: [{ name: 'stop-all' }] }] }),
  });
  assert.equal(r.stop, true);
});

test('checkStop：gh が失敗したら、止める', () => {
  const runGh = () => { throw new Error('gh: not logged in\nmore'); };
  const r = checkStop({ root: tempRoot(), issueNumber: 2, runGh });
  assert.equal(r.stop, true);
  assert.match(r.reasons[0], /gh: not logged in/);
});

test('checkStop：Issue 番号を省略したときは、stop ラベルを見ない', () => {
  const calls = [];
  const runGh = args => { calls.push(args.join(' ')); return JSON.stringify([]); };
  const r = checkStop({ root: tempRoot(), runGh });
  assert.equal(r.stop, false);
  assert.equal(calls.some(c => c.startsWith('issue view')), false);
});
