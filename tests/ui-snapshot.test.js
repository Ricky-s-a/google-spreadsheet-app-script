// 画面を撮る道具（scripts/ui-snapshot.js）が、どの状態でも動くことを確かめる。
// 画面の作りを変えると黙って壊れることがあり、壊れると UI のレビューで画面を見られなくなるため。
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('ui-snapshot は、すべての状態を撮れる', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-snapshot-test-'));
  const stdout = execFileSync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'ui-snapshot.js'),
    '--widths=360', '--themes=light', '--states=all', `--out=${outDir}`,
  ], { encoding: 'utf8' });

  const result = JSON.parse(stdout);
  const states = result.画面.map(s => s.状態);
  assert.deepEqual(states, ['top', 'scrolled', 'detail', 'conflict', 'empty']);
  for (const shot of result.画面) {
    assert.ok(fs.existsSync(shot.画像), `画像が出ていない: ${shot.状態}`);
    assert.ok(fs.statSync(shot.画像).size > 1000, `画像が小さすぎる: ${shot.状態}`);
  }
  // 状態ごとの寸法が取れていること（画像だけでなく数値も使うため）
  const detail = result.画面.find(s => s.状態 === 'detail');
  assert.ok(detail.寸法.最初のカード, '詳細の状態でカードの寸法が取れていない');
  const conflict = result.画面.find(s => s.状態 === 'conflict');
  assert.equal(conflict.寸法.保存ボタンの文言, '上書き保存', '競合の状態になっていない');
});
