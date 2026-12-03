// src/index.html を実際のブラウザ（Chromium）で開いて確認する。
// 架空のサンプルデータを使い、google.script.run は偽物に置き換える（helpers/app-server.js）。
// { todo: 'Issue #n' } の項目は、その Issue を直すまで失敗しても数えない（直したら外す）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { startServer, SAMPLE_ROWS, SAMPLE_VIEWER, SAMPLE_EMAIL } = require('./helpers/app-server');

let browser;
let server;

test.before(async () => {
  browser = await chromium.launch({ headless: true });
  server = await startServer();
});

test.after(async () => {
  await browser?.close();
  await server?.close();
});

async function openPage({ width = 390, height = 844 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ja-JP' });
  const page = await context.newPage();
  await page.goto(server.url);
  await page.waitForLoadState('domcontentloaded');
  return { page, close: () => context.close() };
}

// 詳細と、自作日記メモの折りたたみを開く（ステータスが「完了」のカードでは折りたたまれているため）
async function openCardDetails(page, index = 0) {
  await page.locator('#list .card > details').nth(index).evaluate(d => { d.open = true; });
  await page.locator('#list .card .memo-fold').nth(index).evaluate(d => { d.open = true; });
}

const cards = page => page.locator('#list .card:visible');

// 入力欄に、フォーカスを動かさずに文章を入れる（fill は、前の欄から離れて「欄を離れたときの自動保存」が動くため）
const typeWithoutFocus = (locator, text) => locator.evaluate((ta, value) => {
  ta.value = value;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}, text);

// ---- 表示 ----

test('進捗（完了数・今週・連続）が表示される', async () => {
  const { page, close } = await openPage();
  try {
    const stats = await page.locator('#progress .stat').allTextContents();
    assert.deepEqual(stats, ['完了 1/3', '今週 0問', '連続 0日']);
  } finally { await close(); }
});

test('ログイン中のアカウントは、ボタンを押したときだけ表示され、もう一度押すと閉じる（#62）', async () => {
  const { page, close } = await openPage();
  try {
    const btn = page.locator('#account-btn');
    assert.equal(await btn.textContent(), SAMPLE_EMAIL.charAt(0).toUpperCase());
    assert.equal(await page.locator('#account-info').isVisible(), false);
    assert.equal(await btn.getAttribute('aria-expanded'), 'false');
    await btn.click();
    assert.equal(await page.locator('#account-info').isVisible(), true);
    assert.equal(await page.locator('#account-email').textContent(), SAMPLE_EMAIL);
    assert.equal(await btn.getAttribute('aria-expanded'), 'true');
    await btn.click();
    assert.equal(await page.locator('#account-info').isVisible(), false);
  } finally { await close(); }
});

test('アカウントのボタンは、押しやすい大きさで、幅360pxでも検索欄と並ぶ（#62）', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    const box = await page.locator('#account-btn').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `ボタンの大きさ ${box.width}x${box.height}`);
    const q = await page.locator('#q').boundingBox();
    assert.ok(Math.abs(q.y - box.y) < 20, '検索欄と同じ行に並んでいない');
    assert.ok(q.width >= 120, `検索欄が狭い ${q.width}px`);
  } finally { await close(); }
});

test('幅360pxで、見出しと進捗が1行に収まる', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    // 1行なら、見出し（20px）の行の高さに収まる
    const height = await page.evaluate(() => Math.round(document.querySelector('.head').getBoundingClientRect().height));
    assert.ok(height <= 32, `見出しの行の高さ ${height}px（折り返している）`);
  } finally { await close(); }
});

test('ライトモードとダークモードの両方で、文字と背景のコントラストが 4.5:1 以上', async () => {
  const rows = [
    { ...SAMPLE_ROWS[0], status: '完了' },
    { ...SAMPLE_ROWS[1], status: '勉強中' },
    { ...SAMPLE_ROWS[2], status: '未着手' },
    { ...SAMPLE_ROWS[0], no: '4', status: '復習中' },
  ];
  for (const colorScheme of ['light', 'dark']) {
    const { page, close } = await openWithRows(rows, { colorScheme });
    try {
      // .draft-flag、.save、.save.danger、.msg.error、.answer-fold の summary を表示させる
      await openCardDetails(page, 2);
      await page.evaluate(() => {
        window.__serverReply = () => ({ value: { ok: false, conflict: true, row: { no: '3', memo: '最新' } } });
      });
      await page.locator('#list .card').nth(2).locator('.editor textarea').first().fill('下書き');
      await page.locator('#list .card').nth(2).locator('.save').first().click();
      await page.waitForSelector('.msg.conflict');

      const ratios = await page.evaluate(() => {
        const parseRgb = str => str.match(/[\d.]+/g).map(Number);
        const lum = ([r, g, b]) => {
          const toLin = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
        };
        const bgOf = el => {
          for (let cur = el; cur; cur = cur.parentElement) {
            const c = parseRgb(getComputedStyle(cur).backgroundColor);
            if (c.length < 4 || c[3] > 0) return c;
          }
          return [255, 255, 255];
        };
        const contrast = sel => {
          const el = document.querySelector(sel);
          const fg = parseRgb(getComputedStyle(el).color);
          const bg = bgOf(el);
          const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
          return { sel, ratio: +((l1 + 0.05) / (l2 + 0.05)).toFixed(2) };
        };
        return [
          '#chips .chip.active',
          '.status.完了',
          '.status.勉強中',
          '.status.未着手',
          '.status.復習中',
          '.draft-flag:not([hidden])',
          '#list .card > details > summary',
          '.answer-fold > summary',
          '.save.danger',
          '.msg.conflict',
          '.progress',
        ].map(contrast);
      });
      for (const { sel, ratio } of ratios) {
        assert.ok(ratio >= 4.5, `${colorScheme} モードの ${sel} のコントラスト比が不足: ${ratio}:1`);
      }
    } finally { await close(); }
  }
});

test('質問のカードが、件数分だけ表示される', async () => {
  const { page, close } = await openPage();
  try {
    assert.equal(await cards(page).count(), 3);
  } finally { await close(); }
});

test('続きから：勉強中の問題と、次の未着手の問題が出る', async () => {
  const { page, close } = await openPage();
  try {
    const items = page.locator('#next .next-item');
    assert.equal(await items.count(), 2);
    assert.match(await items.nth(0).textContent(), /No\.2/);
    assert.match(await items.nth(1).textContent(), /No\.3/);
  } finally { await close(); }
});

test('絞り込み中は「続きから」を隠し、解除すると戻る', async () => {
  const { page, close } = await openPage();
  try {
    assert.equal(await page.locator('#next').isVisible(), true);
    await page.fill('#q', '多少钱');
    assert.equal(await page.locator('#next').isVisible(), false, '検索中は隠す');
    await page.fill('#q', '');
    assert.equal(await page.locator('#next').isVisible(), true, '検索を消したら戻る');
    await page.locator('#chips .chip', { hasText: '未着手' }).click();
    assert.equal(await page.locator('#next').isVisible(), false, 'ステータスで絞り込み中は隠す');
    await page.selectOption('#categories', '買い物');
    assert.equal(await page.locator('#next').isVisible(), false, 'カテゴリーで絞り込み中は隠す');
  } finally { await close(); }
});

test('絞り込みを始めても、検索欄とチップの位置が動かない', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    const tops = () => page.evaluate(() =>
      ['#q', '#chips', '#categories'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top)));
    const before = await tops();
    await page.fill('#q', '多少钱'); // 「続きから」が隠れる
    assert.deepEqual(await tops(), before, '「続きから」の出し入れで上の部品が動かない');
  } finally { await close(); }
});

test('「続きから」は3件までで、次の「未着手」は必ず出る', async () => {
  // 勉強中が5件ある状態（実データで増えても、画面の上を占めすぎないこと）
  const rows = [1, 2, 3, 4, 5].map(n => ({ ...SAMPLE_ROWS[1], no: String(n), status: '勉強中' }));
  rows.push({ ...SAMPLE_ROWS[2], no: '9', status: '未着手' });
  const srv = await startServer({ rows });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'ja-JP' });
  const page = await context.newPage();
  try {
    await page.goto(srv.url);
    const items = page.locator('#next .next-item');
    assert.equal(await items.count(), 3);
    assert.match(await items.nth(2).textContent(), /No\.9/, '最後は次の「未着手」');
  } finally {
    await context.close();
    await srv.close();
  }
});

// ---- 絞り込み ----

test('検索語で絞り込める', async () => {
  const { page, close } = await openPage();
  try {
    await page.fill('#q', '多少钱');
    assert.equal(await cards(page).count(), 1);
  } finally { await close(); }
});

test('言語コードは検索対象に含めない', async () => {
  const { page, close } = await openPage();
  try {
    await page.fill('#q', 'zh-CN');
    assert.equal(await cards(page).count(), 0);
  } finally { await close(); }
});

test('ステータスのチップで絞り込める', async () => {
  const { page, close } = await openPage();
  try {
    await page.locator('#chips .chip', { hasText: '未着手' }).click();
    assert.equal(await cards(page).count(), 1);
  } finally { await close(); }
});

test('カテゴリーで絞り込める', async () => {
  const { page, close } = await openPage();
  try {
    await page.selectOption('#categories', '挨拶');
    assert.equal(await cards(page).count(), 2);
  } finally { await close(); }
});

// ---- 並び替え（質問順 / 更新順。#44）----

const SORT_ROWS = [
  { ...SAMPLE_ROWS[0], no: '1', updatedAt: '' },
  { ...SAMPLE_ROWS[1], no: '2', updatedAt: '2026-11-28 09:00' },
  { ...SAMPLE_ROWS[2], no: '3', updatedAt: '2026-11-29 18:30' },
  { ...SAMPLE_ROWS[2], no: '4', updatedAt: '2026-11-28 09:00' },
];
const visibleNos = page => page.locator('#list .card:visible .meta > span:first-child').evaluateAll(
  els => els.map(e => e.textContent.match(/No\.(\d+)/)[1]));

test('並び順の初期値は質問順（問題データの並び）', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    assert.deepEqual(await visibleNos(page), ['1', '2', '3', '4']);
    assert.equal(await page.locator('#sort').inputValue(), 'question');
  } finally { await close(); }
});

test('更新順にすると、最終更新日時の新しい順になる（未編集は最後、同じ日時は質問順）', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    await page.selectOption('#sort', 'updated');
    assert.deepEqual(await visibleNos(page), ['3', '2', '4', '1']);
    await page.selectOption('#sort', 'question');
    assert.deepEqual(await visibleNos(page), ['1', '2', '3', '4']);
  } finally { await close(); }
});

test('更新順のまま絞り込んでも、並びは更新順', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    await page.selectOption('#sort', 'updated');
    await page.selectOption('#categories', '買い物');
    assert.deepEqual(await visibleNos(page), ['3', '4']);
  } finally { await close(); }
});

test('選んだ並び順は、開き直しても残る', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    await page.selectOption('#sort', 'updated');
    await page.reload();
    assert.equal(await page.locator('#sort').inputValue(), 'updated');
    assert.deepEqual(await visibleNos(page), ['3', '2', '4', '1']);
  } finally { await close(); }
});

test('保存しても、その場でカードが動かない（並べ直すのは、切り替えや絞り込みのとき）', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    await page.selectOption('#sort', 'updated');
    await openCardDetails(page, 3);
    await page.evaluate(() => { window.__serverReply = (name, args) => ({ value: { ok: true, row: { no: String(args[1]), status: args[2].status, doneDate: '', updatedAt: '2026-12-01 12:00' } } }); });
    await page.locator('#list .card:visible').nth(3).locator('.status-buttons button', { hasText: '勉強中' }).click();
    await page.waitForFunction(() => window.__calls.length > 0);
    assert.deepEqual(await visibleNos(page), ['3', '2', '4', '1']);
    await page.selectOption('#sort', 'question');
    await page.selectOption('#sort', 'updated');
    assert.deepEqual(await visibleNos(page), ['1', '3', '2', '4']);
  } finally { await close(); }
});

test('検索は、最終更新日時の文字には一致しない', async () => {
  const { page, close } = await openWithRows(SORT_ROWS);
  try {
    await page.fill('#q', '2026-11-29');
    assert.equal(await page.isVisible('#empty'), true);
  } finally { await close(); }
});

test('該当がないときは、案内が出る', async () => {
  const { page, close } = await openPage();
  try {
    await page.fill('#q', 'ありません');
    assert.equal(await page.isVisible('#empty'), true);
  } finally { await close(); }
});

// ---- スマホ表示 ----

test('幅360pxで、ステータスのチップが横スクロールなしで1行に収まり、押しやすい大きさ（44px 以上）', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    const metrics = await page.evaluate(() => {
      const chips = [...document.querySelectorAll('#chips .chip')];
      const tops = new Set(chips.map(c => Math.round(c.getBoundingClientRect().top)));
      return {
        rowCount: tops.size,
        chipHeight: Math.round(chips[0].getBoundingClientRect().height),
        categoryHeight: Math.round(document.querySelector('#categories').getBoundingClientRect().height),
        overflow: document.querySelector('#chips').scrollWidth > document.querySelector('#chips').clientWidth,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    assert.equal(metrics.rowCount, 1, 'ステータスのチップが1行に収まる');
    assert.ok(metrics.chipHeight >= 44, `ステータスのチップの高さ ${metrics.chipHeight}px`);
    assert.ok(metrics.categoryHeight >= 44, `カテゴリーの選択欄の高さ ${metrics.categoryHeight}px`);
    assert.equal(metrics.overflow, false, 'ステータスのチップは、横にスクロールしなくても全部見える');
    assert.equal(metrics.pageOverflow, false, '画面が横にはみ出さない');
  } finally { await close(); }
});

test('絞り込みを変えると、ステータスの選択中の印とカテゴリーの選択欄が切り替わる', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    assert.equal(await page.locator('#chips .chip.active').textContent(), 'すべて');
    await page.locator('#chips .chip', { hasText: '未着手' }).click();
    assert.equal(await page.locator('#chips .chip.active').textContent(), '未着手');
    assert.equal(await page.inputValue('#categories'), 'すべて');
    await page.selectOption('#categories', '挨拶');
    assert.equal(await page.inputValue('#categories'), '挨拶');
  } finally { await close(); }
});

// チップは作り直さず、選択中の印だけ付け替える（作り直すと、キーボードのフォーカスや
// 横スクロールの位置が失われる）。
test('ステータスのチップを選んでも、キーボードのフォーカスが外れない', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    await page.locator('#chips .chip', { hasText: '完了' }).focus();
    await page.keyboard.press('Enter');
    const active = await page.evaluate(() => {
      const e = document.activeElement;
      return { tag: e.tagName, text: e.textContent, isActiveChip: e.classList.contains('active') };
    });
    assert.deepEqual(active, { tag: 'BUTTON', text: '完了', isActiveChip: true });
  } finally { await close(); }
});

// 一覧が画面より長くなるように、架空の行をたくさん作る
function manyRows(count = 20) {
  return Array.from({ length: count }, (_, i) => ({
    ...SAMPLE_ROWS[i % SAMPLE_ROWS.length],
    no: String(i + 1),
    status: i === 2 ? '勉強中' : '未着手',
    doneDate: '',
  }));
}

async function openWithRows(rows, options = {}) {
  const srv = await startServer({ rows });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'ja-JP', ...options });
  const page = await context.newPage();
  await page.goto(srv.url);
  return { page, close: async () => { await context.close(); await srv.close(); } };
}

test('少し下にスクロールすると「一番上へ戻る」が出て、押すと戻る', async () => {
  const { page, close } = await openWithRows(manyRows(30));
  try {
    assert.equal(await page.locator('#to-top').isVisible(), false, '一番上では出さない');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForSelector('#to-top:not([hidden])');
    const box = await page.locator('#to-top').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `押しやすい大きさ（${Math.round(box.width)}×${Math.round(box.height)}px）`);
    await page.locator('#to-top').click();
    await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 5000 });
    assert.equal(await page.locator('#to-top').isVisible(), false, '戻ったら消える');
  } finally { await close(); }
});

test('入力中は「一番上へ戻る」を隠す（保存ボタンと押し間違えないため）', async () => {
  const { page, close } = await openWithRows(manyRows(30));
  try {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForSelector('#to-top:not([hidden])');
    // カードの詳細（`.answer-fold` ではなく、カード直下の details）を開く
    await page.locator('#list .card > details').last().evaluate(d => { d.open = true; });
    await page.locator('#list .card > details').last().locator('.editor textarea').first().focus();
    await page.waitForSelector('#to-top', { state: 'hidden' });
    assert.equal(await page.locator('#to-top').isVisible(), false, '入力中は隠す');
    // 欄から出る（画面の位置は変えない）
    await page.locator('#list .card > details').last().locator('.editor textarea').first().evaluate(e => e.blur());
    await page.waitForSelector('#to-top:not([hidden])', { timeout: 5000 });
    assert.equal(await page.locator('#to-top').isVisible(), true, '欄から出たら戻す');
  } finally { await close(); }
});

test('下までスクロールすると、検索と絞り込みは画面から外れる', async () => {
  const { page, close } = await openWithRows(manyRows(30));
  try {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const filtersBottom = await page.evaluate(() =>
      Math.round(document.querySelector('.filters').getBoundingClientRect().bottom));
    assert.ok(filtersBottom <= 0, `検索と絞り込みは画面から外れる（下端 ${filtersBottom}px）`);
  } finally { await close(); }
});

test('「続きから」で移動したカードが、画面に入る', async () => {
  const { page, close } = await openWithRows(manyRows(20));
  try {
    await page.locator('#next .next-item').first().click();
    await page.waitForFunction(() => {
      const c = document.querySelector('#list .card[data-no="3"]');
      return c && c.getBoundingClientRect().top >= 0 && c.getBoundingClientRect().top < 100;
    }, null, { timeout: 5000 });
    const top = await page.evaluate(() =>
      Math.round(document.querySelector('#list .card[data-no="3"]').getBoundingClientRect().top));
    assert.ok(top >= 0 && top < 740, `カードの上端 ${top}px`);
  } finally { await close(); }
});

test('幅360pxで、最初のカードが画面の上半分に出る', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    const top = await page.evaluate(() => Math.round(document.querySelector('#list .card').getBoundingClientRect().top));
    assert.ok(top <= 370, `最初のカードの位置 ${top}px（画面の下の方に押し出されている）`);
  } finally { await close(); }
});

test('幅360pxで、横にはみ出さない', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `横にはみ出している: ${overflow}px`);
  } finally { await close(); }
});

// ---- ステータスが「完了」のときの自作日記メモ ----

test('最初から「完了」のカードでは、自作日記メモを折りたたむ', async () => {
  const { page, close } = await openPage(); // サンプルの1枚目は「完了」
  try {
    await page.locator('#list .card > details').first().evaluate(d => { d.open = true; });
    const fold = page.locator('#list .card').first().locator('.memo-fold');
    assert.equal(await fold.evaluate(d => d.open), false, '「完了」では折りたたむ');
    assert.equal(await fold.locator('summary').textContent(), '自作日記メモ');
    assert.equal(await fold.locator('.editor textarea').isVisible(), false);
  } finally { await close(); }
});

test('最初から「復習中」のカードでも、自作日記メモを折りたたむ（#59）', async () => {
  const { page, close } = await openWithRows([{ ...SAMPLE_ROWS[0], status: '復習中' }]);
  try {
    await page.locator('#list .card > details').first().evaluate(d => { d.open = true; });
    const fold = page.locator('#list .card').first().locator('.memo-fold');
    assert.equal(await fold.evaluate(d => d.open), false, '「復習中」でも折りたたむ');
    assert.equal(await fold.locator('.editor textarea').isVisible(), false);
  } finally { await close(); }
});

test('自作日記メモの見出しは、押しやすい大きさ（44px 以上）', async () => {
  const { page, close } = await openPage();
  try {
    await page.locator('#list .card > details').first().evaluate(d => { d.open = true; });
    const summary = page.locator('.memo-fold > summary').first();
    const box = await summary.boundingBox();
    assert.ok(box.height >= 44, `見出しの高さ ${Math.round(box.height)}px`);
    // 折りたたみの三角が出ていること（display:flex にすると消える）
    assert.notEqual(await summary.evaluate(e => getComputedStyle(e).display), 'flex');
  } finally { await close(); }
});

test('「完了」以外のカードでは、自作日記メモを開いたままにする', async () => {
  const { page, close } = await openPage(); // 2枚目は「勉強中」、3枚目は「未着手」
  try {
    await page.locator('#list .card > details').nth(1).evaluate(d => { d.open = true; });
    const fold = page.locator('#list .card').nth(1).locator('.memo-fold');
    assert.equal(await fold.evaluate(d => d.open), true);
    assert.equal(await fold.locator('.editor textarea').isVisible(), true);
  } finally { await close(); }
});

test('「完了」に変えると、自作日記メモを折りたたむ', async () => {
  const { page, close } = await openPage();
  try {
    await page.locator('#list .card > details').nth(2).evaluate(d => { d.open = true; }); // 未着手
    const card = page.locator('#list .card').nth(2);
    assert.equal(await card.locator('.memo-fold').evaluate(d => d.open), true);
    await card.locator('.status-buttons button', { hasText: '完了' }).click();
    await page.waitForFunction(() =>
      document.querySelectorAll('#list .card')[2].querySelector('.memo-fold').open === false,
      null, { timeout: 5000 });
  } finally { await close(); }
});

test('書きかけがあるときは、「完了」にしても自作日記メモを折りたたまない', async () => {
  const { page, close } = await openPage();
  try {
    await page.locator('#list .card > details').nth(2).evaluate(d => { d.open = true; }); // 未着手
    const card = page.locator('#list .card').nth(2);
    // 自動保存は競合になり、書きかけが残る（保存できた文章は書きかけではないので、折りたたんでよい）
    await page.evaluate(() => {
      window.__serverReply = (name, args) => ({ value: { ok: false, conflict: true, conflicts: args[2].memo ? ['memo'] : [], saved: [],
        row: { no: '3', memo: 'ほかの場所の内容', status: args[2].status || '未着手', doneDate: '' } } });
    });
    await card.locator('.memo-fold .editor textarea').fill('書きかけの文章');
    await card.locator('.status-buttons button', { hasText: '完了' }).click();
    await page.waitForFunction(() =>
      document.querySelectorAll('#list .card')[2].querySelector('.status.完了') !== null,
      null, { timeout: 5000 });
    assert.equal(await card.locator('.memo-fold').evaluate(d => d.open), true, '書きかけは折りたたまない');
  } finally { await close(); }
});

// ---- AIに添削を頼む文章（#47） ----

test('自作日記メモが空のときは、案内を出すだけで、文章は作らない', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    const card = page.locator('#list .card').first();
    await card.locator('.ai-prompt-btn').click();
    assert.equal(await card.locator('.ai-prompt-box').isVisible(), false);
    assert.match(await card.locator('.ai-prompt .msg').textContent(), /自作日記メモを書いてから/);
  } finally { await close(); }
});

test('自作日記メモを書いてから押すと、問題・モデル回答・メモを含む文章が出て、クリップボードにコピーされる', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  try {
    await page.goto(server.url);
    await page.waitForLoadState('domcontentloaded');
    await openCardDetails(page); // 1枚目（No.1、你好吗？）
    const card = page.locator('#list .card').first();
    await card.locator('.memo-fold .editor textarea').fill('我很好，你呢？');
    await card.locator('.ai-prompt-btn').click();
    const box = card.locator('.ai-prompt-box');
    await box.waitFor({ state: 'visible' });
    const text = await box.locator('textarea').inputValue();
    assert.match(text, /你好吗？/, '質問を含む');
    assert.match(text, /我很好。/, 'モデル回答を含む');
    assert.match(text, /我很好，你呢？/, '自分のメモを含む');
    await page.waitForFunction(() => document.querySelector('.ai-prompt .msg').textContent.includes('コピーしました'));
    const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
    assert.equal(clip, text);
  } finally { await context.close(); }
});

// ---- 詳細を開いたときの高さと保存の行 ----

test('詳細を開いても、カード1枚が画面の高さに収まる', async () => {
  const { page, close } = await openPage({ width: 360, height: 740 });
  try {
    await openCardDetails(page);
    const height = await page.evaluate(() =>
      Math.round(document.querySelector('#list .card').getBoundingClientRect().height));
    assert.ok(height <= 700, `カードの高さ ${height}px（1画面に収まらない）`);
  } finally { await close(); }
});

test('書いていない欄は1行に畳み、保存の行を出さない', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    const height = Math.round((await ta.boundingBox()).height);
    assert.ok(height <= 60, `空の入力欄の高さ ${height}px（畳まれていない）`);
    assert.equal(await page.locator('.editor-foot').first().isVisible(), false);
  } finally { await close(); }
});

test('すでに書いてある欄では、保存の行を出したままにする', async () => {
  const rows = [{ ...SAMPLE_ROWS[0], memo: '今日は雨でした。だから家にいました。' }];
  const srv = await startServer({ rows });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'ja-JP' });
  const page = await context.newPage();
  try {
    await page.goto(srv.url);
    await openCardDetails(page);
    assert.equal(await page.locator('.editor-foot').first().isVisible(), true);
    assert.match(await page.locator('.counter').first().textContent(), /18字・2文/);
  } finally {
    await context.close();
    await srv.close();
  }
});

test('タップすると入力欄が広がり、書くと保存できる', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    const before = Math.round((await ta.boundingBox()).height);
    await ta.focus();
    const after = Math.round((await ta.boundingBox()).height);
    assert.ok(after > before, `フォーカスしても広がらない（${before}px → ${after}px）`);
    assert.equal(await page.locator('.editor-foot').first().isVisible(), true);
    assert.equal(await page.locator('.save').first().isDisabled(), true, '書く前は保存できない');
    await ta.fill('今日は雨でした。');
    assert.equal(await page.locator('.save').first().isDisabled(), false, '書いたら保存できる');
  } finally { await close(); }
});

test('文章に \\r\\n が入っていても、開いた直後に「下書きあり」が出ず、保存できない', async () => {
  const { page, close } = await openWithRows([{ ...SAMPLE_ROWS[0], memo: 'あ\r\nい\rう' }]);
  try {
    await openCardDetails(page);
    assert.equal(await page.locator('.editor textarea').first().inputValue(), 'あ\nい\nう');
    assert.equal(await page.locator('.save').first().isDisabled(), true);
    assert.equal(await page.locator('.draft-flag:visible').count(), 0);
  } finally { await close(); }
});

test('同じ No. の下書きは言語ごとに保存・復元・削除される', async () => {
  const rows = [
    { ...SAMPLE_ROWS[0], lang: 'en', status: '未着手' },
    { ...SAMPLE_ROWS[0], lang: 'zh-CN', status: '未着手' },
  ];
  const { page, close } = await openWithRows(rows);
  try {
    await openCardDetails(page, 0);
    await openCardDetails(page, 1);
    await page.evaluate(() => { window.__serverReply = () => ({ fail: 'オフライン' }); }); // 自動保存に失敗して、下書きが残る
    const editors = page.locator('.card .editor textarea:first-of-type');
    await editors.nth(0).fill('English draft');
    await editors.nth(3).fill('中文草稿');
    await page.reload();
    await openCardDetails(page, 0);
    await openCardDetails(page, 1);
    assert.equal(await editors.nth(0).inputValue(), 'English draft');
    assert.equal(await editors.nth(3).inputValue(), '中文草稿');
    await editors.nth(0).fill('');
    await page.reload();
    await openCardDetails(page, 0);
    await openCardDetails(page, 1);
    assert.equal(await editors.nth(0).inputValue(), '');
    assert.equal(await editors.nth(3).inputValue(), '中文草稿');
  } finally { await close(); }
});

test('従来の言語なし下書きは中国語だけに復元し、新しい保存場所へ移す', async () => {
  const rows = [
    { ...SAMPLE_ROWS[0], lang: 'en', status: '未着手' },
    { ...SAMPLE_ROWS[0], lang: 'zh-CN', status: '未着手' },
  ];
  const { page, close } = await openWithRows(rows);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:1:memo',
      JSON.stringify({ text: '以前の下書き', base: '', at: 1 })));
    await page.reload();
    await openCardDetails(page, 0);
    await openCardDetails(page, 1);
    const editors = page.locator('.card .editor textarea:first-of-type');
    assert.equal(await editors.nth(0).inputValue(), '');
    assert.equal(await editors.nth(3).inputValue(), '以前の下書き');
    assert.equal(await page.evaluate(() => localStorage.getItem('cn3diary:draft:1:memo')), null);
    await page.reload();
    await openCardDetails(page, 1);
    assert.equal(await editors.nth(3).inputValue(), '以前の下書き');
  } finally { await close(); }
});

test('旧形式の下書きを移せない場合も復元でき、入力を戻すと消せる', async () => {
  const { page, close } = await openWithRows([{ ...SAMPLE_ROWS[0], status: '未着手' }]);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:1:memo',
      JSON.stringify({ text: '以前の下書き', base: '', at: 1 })));
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.startsWith('cn3diary:draft:zh-CN:')) throw new DOMException('Full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    await page.reload();
    await openCardDetails(page);
    const editor = page.locator('.editor textarea').first();
    assert.equal(await editor.inputValue(), '以前の下書き');
    assert.notEqual(await page.evaluate(() => localStorage.getItem('cn3diary:draft:1:memo')), null);
    await editor.fill('');
    assert.equal(await page.evaluate(() => localStorage.getItem('cn3diary:draft:1:memo')), null);
    await page.reload();
    await openCardDetails(page);
    assert.equal(await editor.inputValue(), '');
  } finally { await close(); }
});

test('完了した問題でも復元した自作日記メモの下書きを開いて表示する', async () => {
  const { page, close } = await openWithRows([{ ...SAMPLE_ROWS[0], status: '完了' }]);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:1:memo',
      JSON.stringify({ text: '以前の下書き', base: '', at: 1 })));
    await page.reload();
    await page.locator('.card > details').first().evaluate(details => { details.open = true; });
    assert.equal(await page.locator('.memo-fold').first().evaluate(details => details.open), true);
    assert.equal(await page.locator('.editor textarea').first().inputValue(), '以前の下書き');
  } finally { await close(); }
});

test('保存すると「保存しました」が出る', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    await page.locator('.editor textarea').first().fill('今日は雨でした。');
    await page.locator('.save').first().click();
    await page.waitForFunction(() =>
      document.querySelector('.editor-foot .msg').textContent === '保存しました');
    assert.equal(await page.locator('.save').first().isDisabled(), true, '保存後は保存できない');
  } finally { await close(); }
});

test('保存（文章・ステータス）では、画面を開いたときに受け取ったユーザーの印を送る', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    await page.locator('.editor textarea').first().fill('今日は雨でした。');
    await page.locator('.save').first().click();
    await page.locator('.status-buttons button[data-status="勉強中"]').first().click();
    await page.waitForFunction(() => window.__calls.length === 2);
    const calls = await page.evaluate(() => window.__calls.map(c => [c.name, c.args[c.args.length - 1]]));
    assert.deepEqual(calls, [['saveCard', SAMPLE_VIEWER], ['saveCard', SAMPLE_VIEWER]]);
  } finally { await close(); }
});

test('ステータスを押すと、書きかけの文章も、同じ1回の保存でまとめて送る（#82）', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    await typeWithoutFocus(page.locator('.editor textarea').nth(0), 'メモの内容');
    await typeWithoutFocus(page.locator('.editor textarea').nth(1), '添削後の内容');
    await page.locator('.status-buttons button[data-status="復習中"]').first().click();
    await page.waitForFunction(() => document.querySelector('.editor-foot .msg').textContent === '保存しました');
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'saveCard');
    assert.deepEqual(calls[0].args[2], { status: '復習中', memo: { text: 'メモの内容', base: '' }, corrected: { text: '添削後の内容', base: '' } });
  } finally { await close(); }
});

test('ステータスを押すと、保存の結果を待たずに、バッジ・選択中の印・進捗が先に変わる（#130）', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => { window.__serverReply = () => ({ delay: 1500 }); }); // 応答を遅らせる
    await page.locator('#list .card > details').nth(2).evaluate(d => { d.open = true; }); // 未着手
    const card = page.locator('#list .card').nth(2);
    await card.locator('.status-buttons button', { hasText: '完了' }).click();
    // 応答が来る前（1500ms 後）の画面
    assert.equal((await card.locator('.badge, .status').first().textContent()).trim(), '完了');
    assert.equal(await card.locator('.status-buttons button[data-status="完了"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.locator('#progress .stat').allTextContents(), ['完了 2/3', '今週 0問', '連続 0日']);
    assert.equal(await card.locator('.status-edit .msg').textContent(), '保存中…');
    assert.equal(await page.evaluate(() => window.__calls.length), 1);
    // 応答が来たら「保存しました」になり、完了日が出る
    await page.waitForFunction(() => document.querySelectorAll('#list .card')[2].querySelector('.status-edit .msg').textContent === '保存しました');
    assert.match(await card.locator('.done-date').textContent(), /完了日：/);
  } finally { await close(); }
});

test('もう一度「完了」にしたとき、保存の結果が返るまで、前の完了日は出さない。失敗したら前の日付に戻る（#130）', async () => {
  const { page, close } = await openPage();
  try {
    const card = page.locator('#list .card').nth(0); // 最初から「完了」（完了日 2026-11-20）
    await page.locator('#list .card > details').nth(0).evaluate(d => { d.open = true; });
    // 「勉強中」に戻す（本物のサーバーと同じく、完了日はシートに残る）
    await page.evaluate(() => { window.__serverReply = () => ({ value: { ok: true, row: { no: '1', status: '勉強中', doneDate: '2026-11-20' } } }); });
    await card.locator('.status-buttons button', { hasText: '勉強中' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#list .card')[0].querySelector('.status-edit .msg').textContent === '保存しました');
    // もう一度「完了」にする（応答は遅く、失敗する）
    await page.evaluate(() => { window.__serverReply = () => ({ fail: '通信できません', delay: 800 }); });
    await card.locator('.status-buttons button', { hasText: '完了' }).click();
    assert.equal(await card.locator('.done-date').isVisible(), false, '応答が来るまで、完了日は出ない');
    await page.waitForSelector('#list .card:nth-child(1) .status-edit .msg.error', { timeout: 3000 });
    assert.equal(await card.locator('.status-buttons button[data-status="勉強中"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await card.locator('.done-date').isVisible(), false, '「勉強中」に戻ったので、完了日は出ない');
  } finally { await close(); }
});

test('ステータスの保存に失敗したら、先に変えた表示を元に戻し、エラーを出す（#130）', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => { window.__serverReply = () => ({ fail: '通信できません', delay: 300 }); });
    await page.locator('#list .card > details').nth(2).evaluate(d => { d.open = true; }); // 未着手
    const card = page.locator('#list .card').nth(2);
    await card.locator('.status-buttons button', { hasText: '完了' }).click();
    assert.deepEqual(await page.locator('#progress .stat').allTextContents(), ['完了 2/3', '今週 0問', '連続 0日'], '先に変わる');
    await page.waitForSelector('#list .card:nth-child(3) .status-edit .msg.error', { timeout: 3000 });
    assert.match(await card.locator('.status-edit .msg').textContent(), /通信できません/);
    assert.equal((await card.locator('.badge, .status').first().textContent()).trim(), '未着手');
    assert.equal(await card.locator('.status-buttons button[data-status="未着手"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await card.locator('.status-buttons button[data-status="完了"]').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await page.locator('#progress .stat').allTextContents(), ['完了 1/3', '今週 0問', '連続 0日'], '元に戻る');
    assert.equal(await card.locator('.status-buttons button[data-status="完了"]').isDisabled(), false, 'もう一度押せる');
  } finally { await close(); }
});

test('どれかの「保存」を押すと、ほかの書きかけの欄もまとめて保存し、どの欄にも「保存しました」が出る（#82）', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    await typeWithoutFocus(page.locator('.editor textarea').nth(0), 'メモの内容');
    await typeWithoutFocus(page.locator('.editor textarea').nth(2), '表現の内容');
    await page.locator('.save').nth(2).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.editor-foot .msg')].slice(0, 3).filter(m => m.textContent === '保存しました').length === 2);
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.keys(calls[0].args[2]).sort(), ['expressions', 'memo']);
    assert.equal(await page.locator('.draft-flag:visible').count(), 0);
  } finally { await close(); }
});

test('一部の項目だけが競合したときは、競合した欄だけ「上書き保存」になり、ほかの欄は保存される（#82）', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, conflicts: ['memo'], saved: ['corrected'],
        row: { no: '1', memo: 'ほかの場所の内容', corrected: '添削後の内容' } } });
    });
    await openCardDetails(page);
    await typeWithoutFocus(page.locator('.editor textarea').nth(0), 'メモの内容');
    await typeWithoutFocus(page.locator('.editor textarea').nth(1), '添削後の内容');
    await page.locator('.save').nth(0).click();
    await page.waitForSelector('.msg.conflict');
    assert.equal(await page.locator('.save').nth(0).textContent(), '上書き保存');
    assert.equal(await page.locator('.save').nth(1).textContent(), '保存');
    assert.equal(await page.locator('.editor-foot .msg').nth(1).textContent(), '保存しました');
    assert.equal(await page.locator('.editor textarea').nth(0).inputValue(), 'メモの内容'); // 入力は残す
  } finally { await close(); }
});

test('競合中の欄は、ほかの欄の保存では送らない。その欄の「上書き保存」を押したときだけ送る（#82）', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => {
      window.__serverReply = (name, args) => args[2].memo && args[2].memo.base === ''
        ? { value: { ok: false, conflict: true, conflicts: ['memo'], saved: [], row: { no: '1', memo: 'ほかの場所の内容' } } } : null;
    });
    await openCardDetails(page);
    await page.locator('.editor textarea').nth(0).fill('メモの内容');
    await page.locator('.save').nth(0).click();
    await page.waitForSelector('.msg.conflict');
    await page.locator('.editor textarea').nth(1).fill('添削後の内容');
    await page.locator('.save').nth(1).click();
    await page.waitForFunction(() => window.__calls.length === 2);
    assert.deepEqual(Object.keys(await page.evaluate(() => window.__calls[1].args[2])), ['corrected']);
    await page.locator('.save').nth(0).click();
    await page.waitForFunction(() => window.__calls.length === 3);
    assert.deepEqual(await page.evaluate(() => window.__calls[2].args[2]), { memo: { text: 'メモの内容', base: 'ほかの場所の内容' } });
  } finally { await close(); }
});

// ---- 自動保存（#82） ----

test('自動保存：入力が止まって2秒たつと、保存ボタンを押さなくても保存される（入力のたびには送らない）', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    await typeWithoutFocus(ta, '今');
    await page.waitForTimeout(1200);
    await typeWithoutFocus(ta, '今日');   // 入力が続くと、待ち時間は数え直す
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => window.__calls.length), 0, '2秒たつまでは送らない');
    await page.waitForFunction(() => document.querySelector('.editor-foot .msg').textContent === '保存しました', null, { timeout: 5000 });
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args[2], { memo: { text: '今日', base: '' } });
    assert.equal(await page.locator('.draft-flag:visible').count(), 0);
  } finally { await close(); }
});

test('自動保存：欄を離れると、待たずにすぐ保存される', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    await ta.fill('今日は雨でした。');
    await ta.blur();
    await page.waitForFunction(() => window.__calls.length === 1, null, { timeout: 1500 });
    assert.deepEqual(await page.evaluate(() => window.__calls[0].args[2]), { memo: { text: '今日は雨でした。', base: '' } });
  } finally { await close(); }
});

test('自動保存：画面が隠れたとき（アプリの切り替えなど）も、待たずに保存される', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page);
    await typeWithoutFocus(page.locator('.editor textarea').first(), '今日は雨でした。');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__calls.length === 1, null, { timeout: 1500 });
  } finally { await close(); }
});

test('自動保存：保存に失敗しても、入力と下書きは残り、エラーが出る', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => { window.__serverReply = () => ({ fail: '通信できません' }); });
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    await ta.fill('今日は雨でした。');
    await ta.blur();
    await page.waitForSelector('.editor-foot .msg.error');
    assert.match(await page.locator('.editor-foot .msg.error').first().textContent(), /通信できません/);
    assert.equal(await ta.inputValue(), '今日は雨でした。');
    assert.equal(await page.locator('.draft-flag:visible').count(), 1);
  } finally { await close(); }
});

test('自動保存：競合した欄は、自動では送らない（ほかの場所の変更を黙って上書きしない）', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, conflicts: ['memo'], saved: [], row: { no: '1', memo: 'ほかの場所の内容' } } });
    });
    await openCardDetails(page);
    const ta = page.locator('.editor textarea').first();
    await ta.fill('画面で書いた内容');
    await ta.blur();
    await page.waitForSelector('.msg.conflict');
    assert.equal(await page.evaluate(() => window.__calls.length), 1);
    await ta.fill('画面で書き足した内容');
    await ta.blur();
    await page.waitForTimeout(2600);
    assert.equal(await page.evaluate(() => window.__calls.length), 1, '競合中は、入力しても自動では送らない');
    assert.equal(await page.locator('.save').first().textContent(), '上書き保存');
    assert.equal(await ta.inputValue(), '画面で書き足した内容');
  } finally { await close(); }
});

// ---- 既知の問題（直すまで todo） ----

test('ステータスのボタンは、押しやすい大きさ（44px 以上）', async () => {
  const { page, close } = await openPage();
  try {
    // ステータスのボタンは、折りたたまれた詳細の中にあるので、先に開く
    await openCardDetails(page);
    const box = await page.locator('.status-buttons button').first().boundingBox();
    assert.ok(box.height >= 44, `高さ ${box.height}px`);
  } finally { await close(); }
});

test('競合のとき、保存ボタンは「上書き保存」になり、メッセージは14px以上', async () => {
  const { page, close } = await openPage();
  try {
    // ほかの場所で変更された、という応答を返す
    await page.evaluate(() => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, row: { no: '1', memo: 'ほかの場所で変更された内容' } } });
    });
    await openCardDetails(page);
    await page.fill('.editor textarea', '画面で書いた内容');
    await page.locator('.save').first().click();
    await page.waitForSelector('.msg.conflict');
    assert.equal(await page.locator('.save').first().textContent(), '上書き保存');
    assert.equal(await page.locator('.save.danger').count(), 1, '上書き保存は赤（danger）で表示する');
    // 最新の内容は、見出し（日本語）と本文（中国語のフォント）に分けて表示する
    const latest = page.locator('.latest').first();
    assert.equal(await latest.locator('.label').textContent(), 'スプレッドシートの最新の内容');
    assert.equal(await latest.locator('.latest-body').textContent(), 'ほかの場所で変更された内容');
    assert.equal(await latest.locator('.latest-body').getAttribute('lang'), 'zh-CN');
    const size = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.msg.conflict')).fontSize));
    assert.ok(size >= 14, `文字の大きさ ${size}px`);
  } finally { await close(); }
});

test('競合のとき、最新の内容が空なら「（空欄）」を日本語として表示する', async () => {
  const { page, close } = await openPage();
  try {
    await page.evaluate(() => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, row: { no: '1', memo: '' } } });
    });
    await openCardDetails(page);
    await page.fill('.editor textarea', '画面で書いた内容');
    await page.locator('.save').first().click();
    await page.waitForSelector('.msg.conflict');
    const body = page.locator('.latest .latest-body').first();
    assert.equal(await body.textContent(), '（空欄）');
    assert.equal(await body.getAttribute('lang'), 'ja');
    assert.equal(await body.evaluate(e => e.classList.contains('is-empty')), true, '空欄の案内だけ、薄い色のクラスが付く');
  } finally { await close(); }
});

test('競合後の再読み込みでも、最新内容を確認してから上書き保存できる', async () => {
  const latest = 'シートの最新内容';
  const rows = [{ ...SAMPLE_ROWS[0], status: '未着手', memo: latest }];
  const { page, close } = await openWithRows(rows, devices['Pixel 5']);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:zh-CN:1:memo',
      JSON.stringify({ text: '手元の下書き', base: '編集開始時', at: 1 })));
    await page.reload();
    await openCardDetails(page);
    await page.evaluate(value => {
      window.__serverReply = (name, args) => name === 'saveCard' && args[2].memo && args[2].memo.base !== value
        ? { value: { ok: false, conflict: true, row: { no: '1', memo: value } } } : null;
    }, latest);
    await page.locator('.save').first().tap();
    await page.waitForSelector('.msg.conflict');
    await page.locator('.editor textarea').first().fill('編集を続けた下書き');
    await page.reload();
    await openCardDetails(page);
    assert.equal(await page.locator('.editor textarea').first().inputValue(), '編集を続けた下書き');
    assert.equal(await page.locator('.latest-body').first().textContent(), latest);
    assert.equal(await page.locator('.save').first().textContent(), '上書き保存');
    assert.equal(await page.locator('.save').first().isEnabled(), true);
    assert.equal(await page.evaluate(() => window.__calls.length), 0);
    await page.locator('.save').first().tap();
    await page.waitForFunction(() => document.querySelector('.editor .msg').classList.contains('ok'));
    assert.equal(await page.evaluate(() => window.__calls[0].args[2].memo.base), latest);
    assert.equal(await page.evaluate(() => localStorage.getItem('cn3diary:draft:zh-CN:1:memo')), null);
  } finally { await close(); }
});

test('競合中に読み直した後は、新しく取得した最新内容を確認して保存する', async () => {
  const rows = [{ ...SAMPLE_ROWS[0], status: '未着手', memo: '読み直し後の最新内容' }];
  const { page, close } = await openWithRows(rows);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:zh-CN:1:memo',
      JSON.stringify({ text: '手元の下書き', base: '以前に確認した内容', conflict: true, at: 1 })));
    await page.reload();
    await openCardDetails(page);
    assert.equal(await page.locator('.latest-body').first().textContent(), '読み直し後の最新内容');
    assert.equal(await page.locator('.save').first().textContent(), '上書き保存');
    assert.equal(await page.evaluate(() => window.__calls.length), 0);
    await page.evaluate(() => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, row: { no: '1', memo: 'さらに変更された内容' } } });
    });
    await page.locator('.save').first().click();
    await page.waitForFunction(() => document.querySelector('.latest-body').textContent === 'さらに変更された内容');
    assert.equal(await page.evaluate(() => window.__calls[0].args[2].memo.base), '読み直し後の最新内容');
    assert.equal(await page.locator('.save').first().textContent(), '上書き保存');
    assert.equal(await page.locator('.editor textarea').first().inputValue(), '手元の下書き');
  } finally { await close(); }
});

test('古い下書きの改行表記だけが違う場合は未編集として扱う', async () => {
  const rows = [{ ...SAMPLE_ROWS[0], status: '未着手', memo: 'シートの最新内容' }];
  const { page, close } = await openWithRows(rows);
  try {
    await page.evaluate(() => localStorage.setItem('cn3diary:draft:zh-CN:1:memo',
      JSON.stringify({ text: 'あ\nい', base: 'あ\r\nい', at: 1 })));
    await page.reload();
    await openCardDetails(page);
    assert.equal(await page.locator('.editor textarea').first().inputValue(), 'シートの最新内容');
    assert.equal(await page.locator('.save').first().isDisabled(), true);
    assert.equal(await page.locator('.draft-flag:visible').count(), 0);
  } finally { await close(); }
});

test('競合のあと、入力を最新の内容に戻すと、競合の表示（ボタン名・赤・メッセージ・最新の内容）が元に戻る', async () => {
  const { page, close } = await openPage();
  try {
    const LATEST = 'ほかの場所で変更された内容';
    await page.evaluate(latest => {
      window.__serverReply = () => ({ value: { ok: false, conflict: true, row: { no: '1', memo: latest } } });
    }, LATEST);
    await openCardDetails(page);
    await page.fill('.editor textarea', '画面で書いた内容');
    await page.locator('.save').first().click();
    await page.waitForSelector('.msg.conflict');
    await page.fill('.editor textarea', LATEST);
    assert.equal(await page.locator('.save').first().textContent(), '保存');
    assert.equal(await page.locator('.save.danger').count(), 0);
    assert.equal(await page.locator('.msg.conflict').count(), 0);
    assert.doesNotMatch(await page.locator('.editor-foot .msg').first().textContent(), /上書き保存/);
    assert.equal(await page.locator('.latest').first().isVisible(), false);
  } finally { await close(); }
});

test('完了以外のステータスでは、完了日を表示しない（日付はシートに残る）', async () => {
  const rows = [{ ...SAMPLE_ROWS[0], status: '復習中', doneDate: '2026-01-01' }];
  const srv = await startServer({ rows });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  const page = await context.newPage();
  try {
    await page.goto(srv.url);
    await openCardDetails(page);
    assert.equal(await page.locator('.done-date').isVisible(), false);
  } finally {
    await context.close();
    await srv.close();
  }
});

test('絞り込みで0件のとき、解除のボタンが出る', { todo: 'Issue #7' }, async () => {
  const { page, close } = await openPage();
  try {
    await page.fill('#q', 'ありません');
    assert.equal(await page.isVisible('#empty button'), true);
  } finally { await close(); }
});

test('保存メッセージは14px以上', async () => {
  const { page, close } = await openPage();
  try {
    await openCardDetails(page, 1);
    const sizes = await page.evaluate(() => ['.msg', '.label', '.counter', '.done-date'].map(sel => {
      const e = document.querySelector('#list .card ' + sel);
      return [sel, e ? parseFloat(getComputedStyle(e).fontSize) : 14];
    }));
    for (const [sel, size] of sizes) assert.ok(size >= 14, `${sel} の文字の大きさ ${size}px`);
  } finally { await close(); }
});

test('詳細の開閉の見出しは、押しやすい大きさ（44px 以上）（#8）', async () => {
  const { page, close } = await openPage();
  try {
    const box = await page.locator('#list .card > details > summary').first().boundingBox();
    assert.ok(box.height >= 44, `見出しの高さ ${Math.round(box.height)}px`);
  } finally { await close(); }
});

// ---- 言語ごとの文言（#96） ----

// 中国語以外の言語の問題（テスト用の架空の言語と登録表）
const OTHER_LANG_ROWS = [{
  ...SAMPLE_ROWS[0], lang: 'ja-x-test', no: '1', question: 'こんにちは', questionReading: 'konnichiwa',
  answer: 'はい', answerReading: 'hai', status: '未着手', doneDate: '',
}];
const OTHER_LANGS = [
  { code: 'zh-CN', name: '中国語（簡体字）', readingLabel: 'ピンイン' },
  { code: 'ja-x-test', name: 'テスト語', readingLabel: 'ローマ字' },
];

async function openOtherLang() {
  const srv = await startServer({ rows: OTHER_LANG_ROWS, languages: OTHER_LANGS });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  await page.goto(srv.url);
  return { page, close: async () => { await context.close(); await srv.close(); } };
}

test('言語ごとに、質問・回答・入力欄の lang と、読みの呼び名が切り替わる（中国語に固定しない）', async () => {
  const { page, close } = await openOtherLang();
  try {
    await openCardDetails(page);
    const card = page.locator('#list .card').first();
    assert.equal(await card.locator('.question').getAttribute('lang'), 'ja-x-test');
    assert.equal(await card.locator('.memo-fold .editor textarea').getAttribute('lang'), 'ja-x-test');
    assert.equal(await page.locator('#next .next-q').first().getAttribute('lang'), 'ja-x-test');
    await card.locator('.answer-fold > summary').click();
    assert.equal(await card.locator('.answer-fold .body').first().getAttribute('lang'), 'ja-x-test');
    assert.equal(await card.locator('.answer-fold .label', { hasText: 'モデル回答の' }).first().textContent(), 'モデル回答のローマ字');
  } finally { await close(); }
});

test('AIへの添削の依頼文が、その言語の名前と、読みの呼び名になる（中国語と書かない）', async () => {
  const { page, close } = await openOtherLang();
  try {
    await openCardDetails(page);
    const card = page.locator('#list .card').first();
    await card.locator('.memo-fold .editor textarea').fill('こんにちは、元気です。');
    await card.locator('.ai-prompt-btn').click();
    const box = card.locator('.ai-prompt-box');
    await box.waitFor({ state: 'visible' });
    const text = await box.locator('textarea').inputValue();
    assert.match(text, /3行日記（テスト語の学習）/);
    assert.match(text, /（質問のローマ字：konnichiwa）/);
    assert.match(text, /（ローマ字：hai）/);
    assert.match(text, /テスト語として自然に直したもの/);
    assert.doesNotMatch(text, /中国語|ピンイン/);
  } finally { await close(); }
});

test('中国語は、今までと同じ文言（中国語（簡体字）、ピンイン）で出る', async () => {
  const srv = await startServer();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  const p = await context.newPage();
  try {
    await p.goto(srv.url);
    await openCardDetails(p);
    const card = p.locator('#list .card').first();
    await card.locator('.memo-fold .editor textarea').fill('我很好');
    await card.locator('.ai-prompt-btn').click();
    const text = await card.locator('.ai-prompt-box textarea').inputValue();
    assert.match(text, /3行日記（中国語（簡体字）の学習）/);
    assert.match(text, /（質問のピンイン：nǐ hǎo ma\?）/);
    assert.equal(await card.locator('.question').getAttribute('lang'), 'zh-CN');
  } finally { await context.close(); await srv.close(); }
});

// ---- 言語の選択（#70） ----

async function openWithLanguages(languages, currentLang) {
  const srv = await startServer({ languages, currentLang });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  const page = await context.newPage();
  await page.goto(srv.url);
  return { page, close: async () => { await context.close(); await srv.close(); } };
}

test('言語が1つだけのときは、言語の選択欄を出さない（#70）', async () => {
  const { page, close } = await openPage();
  try {
    assert.equal(await page.locator('#lang').isVisible(), false);
  } finally { await close(); }
});

test('言語が2つ以上のときは、選択欄を出し、今の言語が選ばれている。押しやすい大きさ（#70）', async () => {
  const { page, close } = await openWithLanguages(OTHER_LANGS, 'zh-CN');
  try {
    const sel = page.locator('#lang');
    assert.equal(await sel.isVisible(), true);
    assert.equal(await sel.inputValue(), 'zh-CN');
    assert.deepEqual(await sel.locator('option').allTextContents(), ['中国語（簡体字）', 'テスト語']);
    assert.ok((await sel.boundingBox()).height >= 44);
  } finally { await close(); }
});

test('言語を選ぶと、setLang を（lang と画面の印つきで）呼び、再読み込みなしで問題が入れ替わる。絞り込みは解除される（#70）', async () => {
  const { page, close } = await openWithLanguages(OTHER_LANGS, 'zh-CN');
  try {
    await page.evaluate(rows => {
      window.__serverReply = (name, args) => name === 'setLang' ? { value: { ok: true, lang: args[0], rows } } : null;
    }, OTHER_LANG_ROWS);
    await page.locator('#q').fill('你好');
    await page.locator('#lang').selectOption('ja-x-test');
    await page.locator('#list .card .question', { hasText: 'こんにちは' }).waitFor();
    const calls = await page.evaluate(() => window.__calls.filter(c => c.name === 'setLang'));
    assert.deepEqual(calls.map(c => c.args), [['ja-x-test', SAMPLE_VIEWER]]);
    assert.equal(await page.locator('#list .card').count(), 1);
    assert.equal(await page.locator('#list .card .question').first().getAttribute('lang'), 'ja-x-test');
    assert.equal(await page.locator('#q').inputValue(), '');
    assert.equal(await page.locator('#progress .stat').first().textContent(), '完了 0/1');
    assert.equal(await page.locator('#lang').inputValue(), 'ja-x-test');
    assert.equal(await page.locator('#lang').isDisabled(), false);
  } finally { await close(); }
});

test('言語を切り替えられなかったときは、選択欄を元に戻し、理由を出す。問題はそのまま（#70）', async () => {
  const { page, close } = await openWithLanguages(OTHER_LANGS, 'zh-CN');
  try {
    await page.evaluate(() => { window.__serverReply = name => name === 'setLang' ? { fail: 'この言語の問題データがありません。' } : null; });
    await page.locator('#lang').selectOption('ja-x-test');
    await page.locator('#lang-msg.error').waitFor();
    assert.match(await page.locator('#lang-msg').textContent(), /この言語の問題データがありません。/);
    assert.equal(await page.locator('#lang').inputValue(), 'zh-CN');
    assert.equal(await page.locator('#list .card').count(), 3);
    assert.equal(await page.locator('#lang').isDisabled(), false);
  } finally { await close(); }
});

test('言語を切り替えたあと、「〇〇に切り替えました」と出る（#70）', async () => {
  const { page, close } = await openWithLanguages(OTHER_LANGS, 'zh-CN');
  try {
    await page.evaluate(rows => {
      window.__serverReply = (name, args) => name === 'setLang' ? { value: { ok: true, lang: args[0], rows } } : null;
    }, OTHER_LANG_ROWS);
    await page.locator('#lang').selectOption('ja-x-test');
    await page.locator('#lang-msg.ok').waitFor();
    assert.equal(await page.locator('#lang-msg').textContent(), 'テスト語に切り替えました');
  } finally { await close(); }
});

test('保存できていない入力があるときは、言語を切り替えない（setLang を呼ばず、理由を出す）（#70）', async () => {
  const { page, close } = await openWithLanguages(OTHER_LANGS, 'zh-CN');
  try {
    await page.evaluate(() => { window.__serverReply = name => name === 'saveCard' ? { fail: '保存に失敗' } : null; });
    await openCardDetails(page);
    await typeWithoutFocus(page.locator('#list .card .memo-fold .editor textarea').first(), '書きかけ');
    await page.locator('#lang').selectOption('ja-x-test');
    await page.locator('#lang-msg.error').waitFor();
    assert.match(await page.locator('#lang-msg').textContent(), /保存できていない入力があります/);
    assert.equal(await page.locator('#lang').inputValue(), 'zh-CN');
    assert.equal(await page.evaluate(() => window.__calls.filter(c => c.name === 'setLang').length), 0);
    assert.equal(await page.locator('#list .card').count(), 3);
  } finally { await close(); }
});
