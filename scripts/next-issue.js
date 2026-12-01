// 自動化の次の一手を決める（以前の project-manager agent の判定を、決まった基準のスクリプトにしたもの）。
// Claude を起動する前にこれを実行し、Claude が要らないとき（待機・停止・何もない）は起動しない。
//
// 判定の順番:
//   1. 自動化の PR（ブランチ名が issue- で始まる）が開いている → wait（同時に進めるのは1件）
//   2. 止める条件に当たる（scripts/stop-check.js）            → stop
//   3. 対象の Issue に、優先度ラベルが無いものがある           → triage（issue-manager が付ける）
//   4. 取り組める Issue がある                                  → develop（1件だけ選ぶ）
//   5. 無い：起票の間隔（scripts/filing-gate.js）を満たす        → file / 満たさない → idle
//
// 対象の Issue:
//   - 作成者がオーナーのアカウント（gh api user）であること（agent の起票もオーナーの gh で行う）
//   - stop / stop-all ラベルが無いこと
//   - <!-- automation-failure --> のコメントが3回未満であること
// 取り組める Issue（develop の候補）は、さらに次を満たすもの:
//   - 本文に「受け入れ条件」がある
//   - 本文の「## 前提」の節に書かれた #番号 の Issue が、すべて閉じている（確認できなければ選ばない）
// 並べ方: priority:high → medium → low、同じなら番号の小さいもの。
//
// 使い方:
//   node scripts/next-issue.js
//   終了コード 0 = Claude が要る（action: triage / develop / file） / 2 = 要らない（wait / stop / idle）
//   GitHub の状態を確認できないときは stop（安全側）。gh の場所は環境変数 GH_BIN で指定できる。
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { checkStop, STOP_LABEL, STOP_ALL_LABEL } = require('./stop-check');
const { canFileNow, readState } = require('./filing-gate');
const { findOpenAutomationPrs, failureCount, FAILURE_LIMIT } = require('./gate');

const PRIORITIES = ['priority:high', 'priority:medium', 'priority:low'];
const NEEDS_CLAUDE = new Set(['triage', 'develop', 'file']);

function labelNames(issue) {
  return (issue.labels || []).map(l => l.name);
}

function priorityOf(issue) {
  const names = labelNames(issue);
  return PRIORITIES.find(p => names.includes(p)) || null;
}

// 本文の「## 前提」の節（次の ## 見出しまで）に書かれた #番号（数字だけ）
function prerequisites(body) {
  if (typeof body !== 'string') return [];
  const m = body.match(/^##\s*前提[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!m) return [];
  return [...new Set([...m[1].matchAll(/#(\d+)/g)].map(x => Number(x[1])))];
}

function hasAcceptanceCriteria(body) {
  return typeof body === 'string' && body.includes('受け入れ条件');
}

// 対象の Issue と、対象外にした理由
function eligibleIssues(openIssues, owner) {
  const eligible = [];
  const excluded = [];
  for (const issue of openIssues) {
    const labels = labelNames(issue);
    const login = issue.author && issue.author.login;
    if (!owner || login !== owner) excluded.push({ number: issue.number, reason: '作成者がオーナーではない' });
    else if (labels.includes(STOP_LABEL) || labels.includes(STOP_ALL_LABEL)) excluded.push({ number: issue.number, reason: '止めるラベルがある' });
    else if (failureCount(issue.comments || []) >= FAILURE_LIMIT) excluded.push({ number: issue.number, reason: `失敗が${FAILURE_LIMIT}回に達した（人が見る必要がある）` });
    else eligible.push(issue);
  }
  return { eligible, excluded };
}

// 判定本体（入出力だけを持つ。テストしやすいように gh は呼ばない）
// prereqStates: { [番号]: 'OPEN' | 'CLOSED' | 'UNKNOWN' }
function decideNext({ prs = [], stop, openIssues = [], owner, prereqStates = {}, filing = { allowed: false, reason: '' } }) {
  const openPrs = findOpenAutomationPrs(prs);
  if (openPrs.length > 0) {
    return { action: 'wait', reason: `自動化の PR が開いている（#${openPrs.map(p => p.number).join(', #')}）` };
  }
  if (!stop || stop.stop) {
    return { action: 'stop', reason: (stop && stop.reasons || ['停止の確認がない']).join(' / ') };
  }

  const { eligible, excluded } = eligibleIssues(openIssues, owner);

  const untriaged = eligible.filter(i => !priorityOf(i)).map(i => i.number);
  if (untriaged.length > 0) {
    return { action: 'triage', reason: '優先度ラベルが無い Issue がある', triage: untriaged, excluded };
  }

  const candidates = [];
  for (const issue of eligible) {
    if (!hasAcceptanceCriteria(issue.body)) {
      excluded.push({ number: issue.number, reason: '受け入れ条件がない' });
      continue;
    }
    const pending = prerequisites(issue.body).filter(n => prereqStates[n] !== 'CLOSED');
    if (pending.length > 0) {
      excluded.push({ number: issue.number, reason: `前提が済んでいない（#${pending.join(', #')}）` });
      continue;
    }
    candidates.push(issue);
  }
  candidates.sort((a, b) =>
    PRIORITIES.indexOf(priorityOf(a)) - PRIORITIES.indexOf(priorityOf(b)) || a.number - b.number);

  if (candidates.length > 0) {
    const top = candidates[0];
    return {
      action: 'develop',
      reason: '取り組める Issue を1件選んだ',
      issue: { number: top.number, title: top.title, priority: priorityOf(top), failures: failureCount(top.comments || []) },
      excluded,
    };
  }
  if (filing.allowed) return { action: 'file', reason: '取り組める Issue が無い。起票してよい', excluded };
  return { action: 'idle', reason: `取り組める Issue が無い。${filing.reason}`, excluded };
}

function needsClaude(decision) {
  return NEEDS_CLAUDE.has(decision.action);
}

// 実際の状態を集めて判定する。runGh(args) は gh の標準出力を返す（テストでは差し替える）。
function collectAndDecide({ root, runGh, state = {}, now = new Date() }) {
  let prs; let openIssues; let owner;
  try {
    prs = JSON.parse(runGh(['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'number,headRefName,state']));
    openIssues = JSON.parse(runGh(['issue', 'list', '--state', 'open', '--limit', '100',
      '--json', 'number,title,labels,body,comments,author']));
    owner = runGh(['api', 'user', '--jq', '.login']).trim();
  } catch (err) {
    return { action: 'stop', reason: `GitHub の状態を確認できないため止めます（${err.message.split('\n')[0]}）` };
  }
  const stop = checkStop({ root, runGh });

  // 前提の Issue の状態（開いている一覧にあれば OPEN、無ければ1件ずつ確認する）
  const openNumbers = new Set(openIssues.map(i => i.number));
  const prereqStates = {};
  for (const issue of openIssues) {
    for (const n of prerequisites(issue.body)) {
      if (n in prereqStates) continue;
      if (openNumbers.has(n)) { prereqStates[n] = 'OPEN'; continue; }
      try {
        prereqStates[n] = JSON.parse(runGh(['issue', 'view', String(n), '--json', 'state'])).state;
      } catch {
        prereqStates[n] = 'UNKNOWN';
      }
    }
  }

  const filing = canFileNow({ queueEmpty: true, lastFiledAt: state.lastFiledAt, now });
  return decideNext({ prs, stop, openIssues, owner, prereqStates, filing });
}

function runGhDefault(args) {
  const bin = process.env.GH_BIN || 'gh';
  return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

module.exports = { decideNext, needsClaude, collectAndDecide, prerequisites, hasAcceptanceCriteria, eligibleIssues, priorityOf };

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const decision = collectAndDecide({ root, runGh: runGhDefault, state: readState() });
  console.log(JSON.stringify(decision, null, 2));
  process.exitCode = needsClaude(decision) ? 0 : 2;
}
