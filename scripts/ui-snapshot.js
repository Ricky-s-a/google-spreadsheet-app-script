// 画面のスクリーンショットと寸法をまとめて出す（UI の確認用）。
//
// コードを読むだけでは、折り返し・はみ出し・位置のずれに気づきにくい。
// このスクリプトで、実際にブラウザへ表示したときの画像と数値を出す。
//
// 使い方:
//   node scripts/ui-snapshot.js
//   node scripts/ui-snapshot.js --widths=360 --themes=light --states=all
//
//   --widths  画面の幅（既定 360,390）
//   --themes  light,dark（既定は両方）
//   --states  top,scrolled,detail,conflict,empty（既定は top。all で全部）
//             既定は 2幅 × 2テーマ × 1状態 = 4枚。状態を増やすと、その分だけ枚数が増える。
//               top      初期表示
//               scrolled 下にスクロールした状態（「一番上へ戻る」ボタンの見え方）
//               detail   最初のカードの詳細を開いた状態
//               conflict 保存が競合した状態
//               empty    検索で0件になった状態
//   --out     画像の出力先（既定は一時フォルダ。場所は結果の「出力先」に出る）
//
// 画像のファイル名は <幅>-<テーマ>-<状態>.png。結果は JSON で標準出力に出る。
// 架空のサンプルデータを使うので、実際のスプレッドシートには触れない。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, SAMPLE_ROWS } = require('../tests/helpers/app-server');

// 一覧が画面より長くなるように、架空のサンプルを繰り返して使う（スクロールの様子を見るため）
function snapshotRows(count = 21) {
  return Array.from({ length: count }, (_, i) => ({ ...SAMPLE_ROWS[i % SAMPLE_ROWS.length], no: String(i + 1) }));
}

const ALL_STATES = ['top', 'scrolled', 'detail', 'conflict', 'empty'];
const ALL_THEMES = ['light', 'dark'];
const VIEWPORT_HEIGHT = 740;

function parseArgs(argv) {
  const args = { widths: [360, 390], themes: [...ALL_THEMES], states: ['top'], outDir: null };
  for (const a of argv) {
    const m = /^--([a-z]+)=(.+)$/.exec(a);
    if (!m) throw new Error(`引数の形が正しくありません: ${a}`);
    const [, key, value] = m;
    if (key === 'widths') args.widths = value.split(',').map(Number);
    else if (key === 'themes') args.themes = value.split(',');
    else if (key === 'states') args.states = value === 'all' ? [...ALL_STATES] : value.split(',');
    else if (key === 'out') args.outDir = value;
    else throw new Error(`知らない引数です: --${key}`);
  }
  for (const w of args.widths) if (!Number.isFinite(w) || w < 200) throw new Error('--widths は 200 以上の数値で指定してください');
  for (const t of args.themes) if (!ALL_THEMES.includes(t)) throw new Error(`知らないテーマです: ${t}`);
  for (const s of args.states) if (!ALL_STATES.includes(s)) throw new Error(`知らない状態です: ${s}`);
  return args;
}

// 画面をその状態にする
async function setupState(page, state) {
  if (state === 'top') return;
  if (state === 'scrolled') {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(100);
    return;
  }
  if (state === 'empty') {
    await page.fill('#q', 'ありません');
    return;
  }
  await page.locator('details').first().evaluate(d => { d.open = true; });
  if (state === 'detail') return;
  // 競合を起こすには入力欄が要る。「完了」のカードでは自作日記メモが折りたたまれているので開く
  await page.locator('.memo-fold').first().evaluate(d => { d.open = true; });
  // conflict: ほかの場所で変更された、という応答を返して保存する
  await page.evaluate(() => {
    window.__serverReply = () => ({
      value: { ok: false, conflict: true, row: { no: '1', memo: 'ほかの場所で変更された内容' } },
    });
  });
  await page.fill('.editor textarea', '画面で書いた内容');
  await page.locator('.save').first().click();
  await page.waitForSelector('.msg.conflict');
}

// 画像では分かりにくい数値（位置・高さ・文字の大きさ・はみ出し）を measure する
async function measure(page) {
  return page.evaluate(() => {
    // 閉じた <details> の中は、画面に出ていなくても寸法を返すので、見えているものだけにする
    const visible = e => e && !e.hidden && e.offsetParent !== null && !e.closest('details:not([open])');
    const box = sel => {
      const e = document.querySelector(sel);
      if (!visible(e)) return null;
      const r = e.getBoundingClientRect();
      return { 上端: Math.round(r.top), 高さ: Math.round(r.height) };
    };
    const fontSize = sel => {
      const e = document.querySelector(sel);
      return visible(e) ? Math.round(parseFloat(getComputedStyle(e).fontSize)) : null;
    };
    const root = document.documentElement;
    const save = document.querySelector('.save');
    return {
      横のはみ出し: root.scrollWidth - root.clientWidth,
      見出しと進捗: box('.head'),
      検索欄: box('#q'),
      ステータスのチップ: box('#chips'),
      カテゴリーのチップ: box('#categories'),
      続きから: box('#next'),
      最初のカード: box('#list .card:not([hidden])'),
      ステータスのボタン: box('.status-buttons button'),
      自作日記メモの見出し: box('.memo-fold > summary'),
      保存ボタン: box('.save'),
      保存ボタンの文言: visible(save) ? save.textContent : null,
      メッセージの文字の大きさ: fontSize('.editor-foot .msg'),
      最新の内容: box('.latest'),
      該当なしの案内: box('#empty'),
    };
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = args.outDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ui-snapshot-'));
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const server = await startServer({ rows: snapshotRows() });
  const result = { 出力先: path.resolve(outDir), 画面: [] };
  try {
    for (const width of args.widths) {
      for (const theme of args.themes) {
        for (const state of args.states) {
          const context = await browser.newContext({
            viewport: { width, height: VIEWPORT_HEIGHT },
            locale: 'ja-JP',
            colorScheme: theme,
          });
          const page = await context.newPage();
          await page.goto(server.url);
          await setupState(page, state);
          const file = path.resolve(outDir, `${width}-${theme}-${state}.png`);
          await page.screenshot({ path: file });
          result.画面.push({ 幅: width, テーマ: theme, 状態: state, 画像: file, 寸法: await measure(page) });
          await context.close();
        }
      }
    }
  } finally {
    await server.close();
    await browser.close();
  }
  console.log(JSON.stringify(result, null, 2));
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
