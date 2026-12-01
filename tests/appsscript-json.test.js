// 権限とデプロイの設定（src/appsscript.json）のテスト。実際の Google のサービスには触れない。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
const codeGs = fs.readFileSync(path.join(SRC, 'Code.gs'), 'utf8');

test('@OnlyCurrentDoc が無い', () => {
  assert.ok(!/@OnlyCurrentDoc/.test(codeGs));
});

test('oauthScopes は明示され、drive.file と userinfo.email の2つだけ', () => {
  assert.deepEqual(
    [...manifest.oauthScopes].sort(),
    [
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.email',
    ]
  );
});

test('広い権限（drive、spreadsheets など）が入っていない', () => {
  const broad = /auth\/(drive|drive\.readonly|spreadsheets|spreadsheets\.readonly|spreadsheets\.currentonly)$/;
  for (const s of manifest.oauthScopes) assert.ok(!broad.test(s), `広い権限が入っている: ${s}`);
});

test('高度なサービス Sheets（v4）と Drive（v3）が有効', () => {
  const list = manifest.dependencies.enabledAdvancedServices;
  assert.ok(list.some(s => s.userSymbol === 'Sheets' && s.serviceId === 'sheets' && s.version === 'v4'));
  assert.ok(list.some(s => s.userSymbol === 'Drive' && s.serviceId === 'drive' && s.version === 'v3'));
});

test('Web App は「アクセスしているユーザーとして実行」「Google アカウントを持つ全員」（匿名は不可）', () => {
  assert.equal(manifest.webapp.executeAs, 'USER_ACCESSING');
  assert.equal(manifest.webapp.access, 'ANYONE');
  assert.notEqual(manifest.webapp.access, 'ANYONE_ANONYMOUS');
});

test('タイムゾーンと V8 ランタイムが指定されている', () => {
  assert.equal(manifest.timeZone, 'Asia/Tokyo');
  assert.equal(manifest.runtimeVersion, 'V8');
});

// 画面から呼べる関数（名前が「_」で終わらない関数）は、権限の確認を最初に行う
test('doGet と、画面から呼べるすべての関数が、最初に権限を確認する', () => {
  const re = /^function ([A-Za-z0-9]+)\([^)]*\) \{\n([\s\S]*?)\n\}/gm;
  const found = [];
  let m;
  while ((m = re.exec(codeGs))) {
    if (m[1].endsWith('_')) continue;
    found.push(m[1]);
    const firstLine = m[2].split('\n').find(l => l.trim() && !l.trim().startsWith('//')).trim();
    assert.ok(
      /^assertAllowed_\([^)]*\);$/.test(firstLine) || firstLine === 'if (!isAllowed_()) {',
      `${m[1]} の最初の処理が権限の確認ではない: ${firstLine}`
    );
  }
  assert.deepEqual(found.sort(), ['doGet', 'saveCard', 'updateStatus', 'updateText']);
});
