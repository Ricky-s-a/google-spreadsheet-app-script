// 自動マージしてよいかを判定する（決まった基準で、毎回同じ結果になるようにする）。
//
// マージしてよい条件（すべて満たすこと）:
//   1. テストが通っている（npm test）
//   2. 止める条件に当たらない（scripts/stop-check.js の結果）
//   3. 今日の自動マージ PR が上限未満
//   4. 自動化の PR が、ほかに開いていない（同時に進めるのは1件）
//   5. 変更したファイルに応じた reviewer が、合格の判定を出している
//
// 使い方（JSON を標準入力に渡す）:
//   echo '{...}' | node scripts/gate.js
//   終了コード 0 = マージしてよい / 2 = マージしない（理由を標準出力に出す）
const path = require('node:path');

const PASS_WORDS = ['問題なし', 'OK', '整合'];
const DEFAULT_DAILY_CAP = 2;
const BRANCH_PREFIX = 'issue-';
const FAILURE_MARKER = '<!-- automation-failure -->';
const FAILURE_LIMIT = 3;

// 変更したファイルから、必要な reviewer を決める
function requiredReviewers(changedFiles) {
  const set = new Set(['security-reviewer']); // 常に必要
  const norm = changedFiles.map(f => f.split(path.sep).join('/'));
  if (norm.includes('src/Code.gs')) set.add('apps-script-reviewer');
  if (norm.includes('src/index.html')) set.add('ui-reviewer');
  if (norm.some(f => ['src/index.html', 'src/Code.gs', 'README.md'].includes(f))) set.add('copy-reviewer');
  return [...set];
}

// reviewer の判定文（報告の1行目など）に、合格の言葉が含まれるか
function verdictPasses(text) {
  if (typeof text !== 'string') return false;
  // 「要修正」「要相談」「重大」「食い違いあり」などを含む報告は、合格にしない
  if (/要修正|要相談|重大|食い違いあり|要確認/.test(text)) return false;
  return PASS_WORDS.some(w => text.includes(w));
}

function localDateKey(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 自動化の PR（ブランチ名が issue- で始まる）
function isAutomationPr(pr) {
  return typeof pr.headRefName === 'string' && pr.headRefName.startsWith(BRANCH_PREFIX);
}

function findOpenAutomationPrs(prs) {
  return prs.filter(pr => isAutomationPr(pr) && pr.state === 'OPEN');
}

// 今日（ローカル時間）に作られた自動化の PR の数
function countTodaysAutomationPrs(prs, now = new Date()) {
  const today = localDateKey(now);
  return prs.filter(pr => isAutomationPr(pr) && localDateKey(new Date(pr.createdAt)) === today).length;
}

// Issue のコメントから、失敗の回数を数える
function failureCount(comments) {
  return comments.filter(c => typeof c.body === 'string' && c.body.includes(FAILURE_MARKER)).length;
}

function shouldBlockIssue(comments) {
  return failureCount(comments) >= FAILURE_LIMIT;
}

// 自動化が変えてはいけないファイル（ルールと agent の定義、実データ）
const PROTECTED_FILES = ['CLAUDE.md'];
const PROTECTED_PREFIXES = ['.claude/', 'reference/'];

function touchesProtected(changedFiles) {
  const norm = changedFiles.map(f => f.split(path.sep).join('/'));
  return norm.filter(f => PROTECTED_FILES.includes(f) || PROTECTED_PREFIXES.some(p => f.startsWith(p)));
}

// 判定本体
function canMerge({ changedFiles = [], verdicts = {}, testsPassed = false, stop = { stop: true, reasons: ['停止の確認がない'] },
  prs = [], prNumber = null, dailyCap = DEFAULT_DAILY_CAP, now = new Date() }) {
  const reasons = [];
  if (testsPassed !== true) reasons.push('テストが通っていない');
  if (stop && stop.stop) reasons.push(...(stop.reasons || ['止める条件に当たっている']));

  const protectedHits = touchesProtected(changedFiles);
  if (protectedHits.length > 0) reasons.push(`自動では変更しないファイルを含む（${protectedHits.join(', ')}）`);

  // 判定中の PR 自身は数えない（数えると、上限が2件でも2件目がマージできなくなる）
  const todays = countTodaysAutomationPrs(prs.filter(pr => pr.number !== prNumber), now);
  if (todays >= dailyCap) reasons.push(`今日の自動マージの上限（${dailyCap} 件）に達している`);

  const others = findOpenAutomationPrs(prs).filter(pr => pr.number !== prNumber);
  if (others.length > 0) reasons.push(`ほかの自動化の PR が開いている（#${others.map(p => p.number).join(', #')}）`);

  for (const name of requiredReviewers(changedFiles)) {
    if (!(name in verdicts)) reasons.push(`${name} の判定がない`);
    else if (!verdictPasses(verdicts[name])) reasons.push(`${name} の判定が合格ではない`);
  }
  return { allowed: reasons.length === 0, reasons, required: requiredReviewers(changedFiles) };
}

module.exports = {
  requiredReviewers, verdictPasses, canMerge, countTodaysAutomationPrs, findOpenAutomationPrs,
  failureCount, shouldBlockIssue, isAutomationPr, touchesProtected, FAILURE_MARKER, FAILURE_LIMIT, DEFAULT_DAILY_CAP, BRANCH_PREFIX,
};

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { input += d; });
  process.stdin.on('end', () => {
    const decision = canMerge(JSON.parse(input || '{}'));
    console.log(JSON.stringify(decision, null, 2));
    process.exitCode = decision.allowed ? 0 : 2;
  });
}
