// 自動化を止めるかどうかを判定する。
//
// 止める条件（どれか1つでも当てはまれば止める）:
//   1. リポジトリ直下に STOP ファイルがある（手元で止める）
//   2. 対象の Issue に「stop」ラベルがある
//   3. 開いている Issue のどれかに「stop-all」ラベルがある
//   4. GitHub の状態を確認できない（自動マージは、確認できないときは進めない）
//
// 使い方:
//   node scripts/stop-check.js [Issue番号]
//   終了コード 0 = 進めてよい / 2 = 止める
//   gh の場所が PATH にない場合は、環境変数 GH_BIN で指定する
//   （例：GH_BIN="/c/Program Files/GitHub CLI/gh.exe"）
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const STOP_FILE = 'STOP';
const STOP_LABEL = 'stop';
const STOP_ALL_LABEL = 'stop-all';

// 純粋な判定（テストしやすいように、入出力だけを持つ）
function evaluateStop({ stopFileExists, issueLabels = [], openIssueLabels = [], githubError = null }) {
  const reasons = [];
  if (githubError) reasons.push(`GitHub の状態を確認できないため止めます（${githubError}）`);
  if (stopFileExists) reasons.push(`${STOP_FILE} ファイルがあります`);
  if (issueLabels.includes(STOP_LABEL)) reasons.push(`この Issue に ${STOP_LABEL} ラベルがあります`);
  if (openIssueLabels.includes(STOP_ALL_LABEL)) reasons.push(`${STOP_ALL_LABEL} ラベルがあります`);
  return { stop: reasons.length > 0, reasons };
}

// 実際の状態を集めて判定する。
// runGh(args) は gh を実行して、標準出力の文字列を返す（テストでは差し替える）。
function checkStop({ root, issueNumber, runGh }) {
  const stopFileExists = fs.existsSync(path.join(root, STOP_FILE));
  let issueLabels = [];
  let openIssueLabels = [];
  try {
    if (issueNumber !== undefined && issueNumber !== null) {
      const issue = JSON.parse(runGh(['issue', 'view', String(issueNumber), '--json', 'labels']));
      issueLabels = issue.labels.map(l => l.name);
    }
    const open = JSON.parse(runGh(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'labels']));
    openIssueLabels = open.flatMap(i => i.labels.map(l => l.name));
  } catch (err) {
    return evaluateStop({ stopFileExists, githubError: err.message.split('\n')[0] });
  }
  return evaluateStop({ stopFileExists, issueLabels, openIssueLabels });
}

function runGhDefault(args) {
  const bin = process.env.GH_BIN || 'gh';
  return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

module.exports = { evaluateStop, checkStop, STOP_FILE, STOP_LABEL, STOP_ALL_LABEL };

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const arg = process.argv[2];
  const result = checkStop({ root, issueNumber: arg, runGh: runGhDefault });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.stop ? 2 : 0;
}
