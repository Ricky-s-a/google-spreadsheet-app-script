// src/index.html を、Apps Script の外でブラウザ表示するためのローカルサーバー。
// - テンプレートの <?!= dataJson ?>、<?!= viewerJson ?>、<?!= emailJson ?> を、架空のサンプルで置き換える（実データは使わない）
// - google.script.run は偽物に置き換え、呼ばれた内容を記録する
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const INDEX_HTML = path.join(__dirname, '..', '..', 'src/index.html');

// 架空のサンプル（実データではない）
const SAMPLE_ROWS = [
  { lang: 'zh-CN', no: '1', category: '挨拶', question: '你好吗？', questionReading: 'nǐ hǎo ma?', answer: '我很好。', answerReading: 'wǒ hěn hǎo.',
    status: '完了', doneDate: '2026-11-20', memo: '', corrected: '', expressions: '' },
  { lang: 'zh-CN', no: '2', category: '挨拶', question: '早上好。', questionReading: 'zǎo shang hǎo.', answer: '早上好！', answerReading: 'zǎo shang hǎo!',
    status: '勉強中', doneDate: '', memo: '', corrected: '', expressions: '' },
  { lang: 'zh-CN', no: '3', category: '買い物', question: '多少钱？', questionReading: 'duō shao qián?', answer: '十块。', answerReading: 'shí kuài.',
    status: '未着手', doneDate: '', memo: '', corrected: '', expressions: '' },
];

// 画面の中で google.script.run の代わりになる偽物。呼び出しを window.__calls に記録する。
// 応答は window.__serverReply（テストから差し替え可能）で決める。
const FAKE_GOOGLE = `
(function () {
  window.__calls = [];
  window.__serverReply = null; // null のときは、本物のサーバーと同じように更新後の行を返す
  // 本物の saveCard は、保存した値が入った行を返す。それに合わせる。
  function defaultReply(name, args) {
    if (name === 'saveCard') {
      const [, no, changes] = args;
      const row = { no: String(no) };
      if (changes.status !== undefined) {
        const d = new Date();
        const p = n => String(n).padStart(2, '0');
        const today = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
        row.status = changes.status;
        row.doneDate = changes.status === '完了' ? today : '';
      }
      for (const f of ['memo', 'corrected', 'expressions']) {
        if (changes[f] !== undefined) row[f] = changes[f].text;
      }
      return { ok: true, row };
    }
    return { ok: true, row: null };
  }
  function makeRunner(handlers) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') return fn => makeRunner({ ...handlers, success: fn });
        if (prop === 'withFailureHandler') return fn => makeRunner({ ...handlers, failure: fn });
        return (...args) => {
          window.__calls.push({ name: prop, args });
          const reply = window.__serverReply ? window.__serverReply(prop, args) : null;
          setTimeout(() => {
            if (reply && reply.fail) { handlers.failure && handlers.failure(new Error(reply.fail)); }
            else { handlers.success && handlers.success(reply && reply.value !== undefined ? reply.value : defaultReply(prop, args)); }
          }, (reply && reply.delay) || 0); // delay（ミリ秒）で、応答を遅らせられる（先に画面へ反映する動きの確認用）
        };
      },
    });
  }
  window.google = { script: { run: makeRunner({}) } };
})();
`;

// 言語の登録表（サーバーの LANGUAGES と同じ形。テスト用）
const SAMPLE_LANGUAGES = [{ code: 'zh-CN', name: '中国語（簡体字）', readingLabel: 'ピンイン' }];

// 画面を開いたユーザーの印（架空）
const SAMPLE_VIEWER = 'viewer-sample';
// 画面を開いたアカウントのメールアドレス（架空）
const SAMPLE_EMAIL = 'user@example.com';

function renderIndex(rows = SAMPLE_ROWS, languages = SAMPLE_LANGUAGES, currentLang = languages[0].code) {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const dataJson = JSON.stringify(rows).replace(/</g, '\\u003c');
  const withData = html.replace('<?!= dataJson ?>', dataJson);
  if (withData === html) throw new Error('src/index.html のテンプレート（<?!= dataJson ?>）が見つかりません');
  const rendered = withData.replace('<?!= viewerJson ?>', JSON.stringify(SAMPLE_VIEWER));
  if (rendered === withData) throw new Error('src/index.html のテンプレート（<?!= viewerJson ?>）が見つかりません');
  const withEmail = rendered.replace('<?!= emailJson ?>', JSON.stringify(SAMPLE_EMAIL));
  if (withEmail === rendered) throw new Error('src/index.html のテンプレート（<?!= emailJson ?>）が見つかりません');
  const withLangs = withEmail.replace('<?!= languagesJson ?>', JSON.stringify(languages));
  if (withLangs === withEmail) throw new Error('src/index.html のテンプレート（<?!= languagesJson ?>）が見つかりません');
  const withLang = withLangs.replace('<?!= langJson ?>', JSON.stringify(currentLang));
  if (withLang === withLangs) throw new Error('src/index.html のテンプレート（<?!= langJson ?>）が見つかりません');
  // google.script.run の偽物は、画面のスクリプトより前に読み込む
  return withLang.replace('<script>', `<script>${FAKE_GOOGLE}</script>\n<script>`);
}

// 起動して { url, close } を返す
function startServer({ rows, languages, currentLang } = {}) {
  const html = renderIndex(rows, languages, currentLang);
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url.startsWith('/?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise(r => server.close(r)) });
    });
  });
}

module.exports = { startServer, SAMPLE_ROWS, SAMPLE_VIEWER, SAMPLE_EMAIL, renderIndex };
