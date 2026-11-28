const test = require('node:test');
const assert = require('node:assert/strict');
const gate = require('../scripts/gate');

const NOW = new Date(2026, 10, 28, 12, 0, 0); // 2026-11-28 12:00（ローカル）
const TODAY_ISO = new Date(2026, 10, 28, 9, 0, 0).toISOString();
const YESTERDAY_ISO = new Date(2026, 10, 27, 9, 0, 0).toISOString();

function autoPr(number, { state = 'MERGED', createdAt = TODAY_ISO, branch = 'issue-2-status' } = {}) {
  return { number, state, createdAt, headRefName: branch };
}

// 判定のキーは、reviewer の正式名（.claude/agents/ のファイル名）
const PASS_ALL = {
  'security-reviewer': '総合判定：**問題なし**',
  'apps-script-reviewer': 'OK',
  'ui-reviewer': '総合判定：OK',
  'copy-reviewer': '総合判定：OK',
};

// ---- 必要な reviewer ----

test('どのファイルでも、security-reviewer は必要', () => {
  assert.deepEqual(gate.requiredReviewers(['CLAUDE.md']), ['security-reviewer']);
});

test('src/Code.gs を変えると、apps-script-reviewer も必要', () => {
  assert.ok(gate.requiredReviewers(['src/Code.gs']).includes('apps-script-reviewer'));
});

test('src/index.html を変えると、ui-reviewer と copy-reviewer が必要', () => {
  const r = gate.requiredReviewers(['src/index.html']);
  assert.ok(r.includes('ui-reviewer'));
  assert.ok(r.includes('copy-reviewer'));
});

test('README.md を変えると、copy-reviewer が必要', () => {
  assert.ok(gate.requiredReviewers(['README.md']).includes('copy-reviewer'));
});

test('テストだけを変えた場合は、UI の reviewer を求めない', () => {
  assert.deepEqual(gate.requiredReviewers(['tests/gate.test.js']), ['security-reviewer']);
});

// ---- 判定の言葉 ----

test('合格の言葉があれば、合格', () => {
  assert.equal(gate.verdictPasses('総合判定：**問題なし**'), true);
  assert.equal(gate.verdictPasses('OK'), true);
  assert.equal(gate.verdictPasses('整合'), true);
});

test('要修正・要相談・重大などを含むと、合格にしない', () => {
  assert.equal(gate.verdictPasses('総合判定：**要修正**'), false);
  assert.equal(gate.verdictPasses('要相談（OK の判断が必要）'), false);
  assert.equal(gate.verdictPasses('重大な問題があり、OK ではない'), false);
});

test('判定が文字列でない、または空なら、合格にしない', () => {
  assert.equal(gate.verdictPasses(undefined), false);
  assert.equal(gate.verdictPasses(''), false);
});

// ---- 上限・同時実行 ----

test('今日の自動化の PR を数える（昨日の分は数えない、通常の PR も数えない）', () => {
  const prs = [
    autoPr(1), autoPr(2, { createdAt: YESTERDAY_ISO }),
    autoPr(3, { branch: 'docs/something' }),
  ];
  assert.equal(gate.countTodaysAutomationPrs(prs, NOW), 1);
});

test('開いている自動化の PR を見つける（閉じたものは数えない）', () => {
  const prs = [autoPr(1, { state: 'OPEN' }), autoPr(2, { state: 'MERGED' }), autoPr(3, { state: 'OPEN', branch: 'docs/x' })];
  assert.deepEqual(gate.findOpenAutomationPrs(prs).map(p => p.number), [1]);
});

// ---- 失敗の回数 ----

test('失敗の回数は、印の付いたコメントだけを数える', () => {
  const comments = [
    { body: `${gate.FAILURE_MARKER}\nテスト失敗` },
    { body: '普通のコメント' },
    { body: `${gate.FAILURE_MARKER}\n2回目` },
  ];
  assert.equal(gate.failureCount(comments), 2);
  assert.equal(gate.shouldBlockIssue(comments), false);
});

test('失敗が3回に達したら、その Issue は止める', () => {
  const comments = [1, 2, 3].map(n => ({ body: `${gate.FAILURE_MARKER} ${n}` }));
  assert.equal(gate.shouldBlockIssue(comments), true);
});

// ---- 判定本体 ----

function base(overrides = {}) {
  return {
    changedFiles: ['src/Code.gs', 'src/index.html'],
    verdicts: PASS_ALL,
    testsPassed: true,
    stop: { stop: false, reasons: [] },
    prs: [],
    prNumber: 10,
    dailyCap: 2,
    now: NOW,
    ...overrides,
  };
}

test('全部満たせば、マージしてよい', () => {
  const r = gate.canMerge(base());
  assert.equal(r.allowed, true);
  assert.deepEqual(r.reasons, []);
});

test('テストが通っていなければ、マージしない', () => {
  const r = gate.canMerge(base({ testsPassed: false }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /テストが通っていない/);
});

test('止める条件に当たれば、マージしない（理由も出す）', () => {
  const r = gate.canMerge(base({ stop: { stop: true, reasons: ['STOP ファイルがあります'] } }));
  assert.equal(r.allowed, false);
  assert.deepEqual(r.reasons, ['STOP ファイルがあります']);
});

test('停止の確認が無ければ、マージしない（安全側）', () => {
  const r = gate.canMerge(base({ stop: undefined }));
  assert.equal(r.allowed, false);
});

test('判定中の PR 自身は、今日の件数に数えない（上限2件なら2件目はマージできる）', () => {
  const prs = [autoPr(9), autoPr(10, { state: 'OPEN' })];
  const r = gate.canMerge(base({ prs, prNumber: 10, dailyCap: 2 }));
  assert.equal(r.allowed, true);
});

test('ほかに今日の PR が2件あれば、3件目はマージしない', () => {
  const prs = [autoPr(8), autoPr(9), autoPr(10, { state: 'OPEN' })];
  const r = gate.canMerge(base({ prs, prNumber: 10, dailyCap: 2 }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /上限/);
});

test('今日の上限に達していれば、マージしない', () => {
  const prs = [autoPr(1), autoPr(2)];
  const r = gate.canMerge(base({ prs, dailyCap: 2 }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /上限/);
});

test('ほかの自動化の PR が開いていれば、マージしない', () => {
  const prs = [autoPr(7, { state: 'OPEN' }), autoPr(10, { state: 'OPEN' })];
  const r = gate.canMerge(base({ prs, prNumber: 10 }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /#7/);
  assert.doesNotMatch(r.reasons.join(' '), /#10/); // 自分自身は数えない
});

test('必要な reviewer の判定が無ければ、マージしない', () => {
  const r = gate.canMerge(base({ verdicts: { 'security-reviewer': '問題なし' } }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /apps-script-reviewer の判定がない/);
});

test('reviewer が要修正を出したら、マージしない', () => {
  const r = gate.canMerge(base({ verdicts: { ...PASS_ALL, 'ui-reviewer': '総合判定：**要修正**' } }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /ui-reviewer の判定が合格ではない/);
});

test('変更が docs だけなら、UI の判定は求めない', () => {
  // CLAUDE.md は保護対象なので、保護されていない docs（issues/ の記録）で確かめる
  const r = gate.canMerge(base({ changedFiles: ['issues/some-note.md'], verdicts: { 'security-reviewer': '問題なし' } }));
  assert.equal(r.allowed, true);
});

test('CLAUDE.md や .claude/ を変えていれば、マージしない', () => {
  const r = gate.canMerge(base({ changedFiles: ['src/Code.gs', 'CLAUDE.md'] }));
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(' '), /自動では変更しないファイル/);
});

test('.claude/ と reference/ も、自動では変更しない', () => {
  assert.deepEqual(gate.touchesProtected(['.claude/agents/ui-reviewer.md', 'reference/a.xlsx', 'src/Code.gs']),
    ['.claude/agents/ui-reviewer.md', 'reference/a.xlsx']);
});

test('複数の理由が重なれば、すべて報告する', () => {
  const r = gate.canMerge(base({ testsPassed: false, stop: { stop: true, reasons: ['stop-all ラベルがあります'] } }));
  assert.equal(r.allowed, false);
  assert.equal(r.reasons.length, 2);
});
