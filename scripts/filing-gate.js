// Issue を起票してよいかを判定する（issue-reviewer と docs-code-reviewer の起票を制御する）。
//
// 決まり（CLAUDE.md・オーナーの承認どおり）:
//   1. 起票は、取り組める Issue が無いとき（scripts/next-issue.js が「無し」）だけ行う
//   2. 起票は、前回から6時間以上たってから行う（最後に行った時刻は .automation-state.json に書く）
//   3. 1回の起票は、合計で最大3件（issue-reviewer と docs-code-reviewer の合計）
//   4. 指紋（<!-- fingerprint: ... -->）が既存の Issue と同じものは起票しない
//
// 使い方:
//   node scripts/filing-gate.js            … 今、起票してよいかを表示（終了コード 0 = よい / 2 = だめ）
const fs = require('node:fs');
const path = require('node:path');

const STATE_FILE = path.join(__dirname, '..', '.automation-state.json');
const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_FILINGS_PER_RUN = 3;

function readState(file = STATE_FILE) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

function writeState(state, file = STATE_FILE) {
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

// 今、起票してよいか（取り組める Issue が無いときだけ、かつ前回から6時間以上）
function canFileNow({ queueEmpty, lastFiledAt, now = new Date() }) {
  if (!queueEmpty) return { allowed: false, reason: '取り組める Issue がある（無しのときだけ起票する）' };
  if (lastFiledAt) {
    const elapsed = now.getTime() - new Date(lastFiledAt).getTime();
    if (elapsed < MIN_INTERVAL_MS) {
      const wait = Math.ceil((MIN_INTERVAL_MS - elapsed) / 60000);
      return { allowed: false, reason: `前回の起票から6時間たっていない（あと約${wait}分）` };
    }
  }
  return { allowed: true, reason: '' };
}

// 候補を、上限まで切り詰める（先頭から順に採る）
function capFilings(candidates, limit = MAX_FILINGS_PER_RUN) {
  return candidates.slice(0, limit);
}

// 既存の Issue と指紋が同じ候補を除く（指紋が無い候補は、重複とみなさず残す）
function filterDuplicates(candidates, existingFingerprints) {
  const existing = new Set(existingFingerprints);
  return candidates.filter(c => !c.fingerprint || !existing.has(c.fingerprint));
}

// 起票した後の状態
function markFiled(state, count, now = new Date()) {
  return { ...state, lastFiledAt: now.toISOString(), lastFiledCount: count };
}

module.exports = {
  canFileNow, capFilings, filterDuplicates, markFiled, readState, writeState,
  MIN_INTERVAL_MS, MAX_FILINGS_PER_RUN, STATE_FILE,
};

if (require.main === module) {
  const state = readState();
  // 「無し」の判定は、この CLI の外（scripts/next-issue.js）で行うので、ここでは時間の条件だけを見る
  const decision = canFileNow({ queueEmpty: true, lastFiledAt: state.lastFiledAt });
  console.log(JSON.stringify({ state, ...decision }, null, 2));
  process.exitCode = decision.allowed ? 0 : 2;
}
