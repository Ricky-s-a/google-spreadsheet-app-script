// npm test 用の短い reporter（出力を会話に入れる量を減らすため）。
// 通ったテストの一覧は出さず、最後に件数の1行と、本当の失敗（todo ではないもの）だけを出す。
// todo（既知の未修正の問題。Issue 番号が付いている）は、名前だけを1行で出す。
// 全部の出力が欲しいときは `npm run test:verbose`。
//
// 使い方：node --test --test-reporter=./scripts/quiet-reporter.js
const NEWLINE = String.fromCharCode(10);

// 空でない最初の数行（assert の「何と何が違うか」まで見えるように、3行まで）
function firstLines(text, count = 3, max = 200) {
  const lines = String(text || '').split(NEWLINE).filter(l => l.trim()).slice(0, count);
  return lines.map(l => (l.length > max ? `${l.slice(0, max)}…` : l.trim())).join(`${NEWLINE}    `);
}

function describeError(error) {
  if (!error) return '';
  const inner = error.cause && error.cause.message ? error.cause : error;
  return firstLines(inner.message);
}

async function* quietReporter(source) {
  const counts = { tests: 0, pass: 0, fail: 0, skipped: 0, todo: 0 };
  const failures = [];
  const todos = [];

  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const d = event.data;
    if (d.details && d.details.type === 'suite') continue; // スイート自体は数えない（中のテストを数える）
    counts.tests += 1;
    if (d.skip !== undefined && d.skip !== false) { counts.skipped += 1; continue; }
    if (d.todo !== undefined && d.todo !== false) { counts.todo += 1; todos.push(`${d.name}（${d.todo === true ? 'todo' : d.todo}）`); continue; }
    if (event.type === 'test:pass') { counts.pass += 1; continue; }
    counts.fail += 1;
    const where = d.file ? `${d.file.replace(/^.*[\\/](tests[\\/])/, '$1')}${d.line ? `:${d.line}` : ''}` : '';
    failures.push(`✖ ${d.name}${where ? `  (${where})` : ''}\n    ${describeError(d.details && d.details.error)}`);
  }

  yield `tests ${counts.tests} / pass ${counts.pass} / fail ${counts.fail} / todo ${counts.todo} / skipped ${counts.skipped}\n`;
  if (failures.length > 0) yield `\n失敗したテスト:\n${failures.join('\n')}\n`;
  if (todos.length > 0) yield `\n既知の未修正（todo、失敗の数には入れない）:\n${todos.map(t => `- ${t}`).join('\n')}\n`;
}

module.exports = quietReporter;
