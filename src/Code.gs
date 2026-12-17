// 旧スプレッドシートの列の定義。書き出し（scripts/export-questions.gs）と、移行（#28）だけが使う。読み込み・書き込みでは使わない。
const CONFIG = {
  SHEET_NAME: '3行日記質問リスト100',
  HEADER_ROW: 6,   // 見出し行
  FIRST_COL: 2,    // B列
  LAST_COL: 12,    // L列
  // B列〜L列の順に対応するフィールド名
  FIELDS: [
    'no', 'category', 'question', 'questionReading', 'answer', 'answerReading',
    'status', 'doneDate', 'memo', 'corrected', 'expressions',
  ],
};

// 学習ステータス（シートの入力規則と同じ値）
const STATUSES = ['未着手', '勉強中', '復習中', '完了'];

// 画面から文章を編集できる項目（自作日記メモ、添削後、表現）
const EDITABLE_TEXT_FIELDS = ['memo', 'corrected', 'expressions'];
const MAX_TEXT_LENGTH = 2000;

// 画面（google.script.run）から呼べるのは、名前が「_」で終わらない関数だけ。
// 画面から呼べる関数を追加するときは、最初に権限を確認すること。

function doGet() {
  if (!isAllowed_()) {
    return deniedPage_();
  }
  const tpl = HtmlService.createTemplateFromFile('index');
  // </script> などで画面が壊れないように < をエスケープする
  let rows;
  let viewer;
  let email;
  let lang;
  try {
    lang = getUserLang_();
    rows = getRows_(lang);
    viewer = getViewerToken_();
    // 画面に「ログイン中のアカウント」を出すための、本人のアドレス（許可の確認のあとなので、許可された本人のものだけ。#62）
    email = Session.getActiveUser().getEmail();
  } catch (err) {
    // 利用者に見せてよいメッセージ（権限の不足など）だけを画面に出す。それ以外は、内部の詳細を見せずに、そのまま投げる
    if (err && err.userFacing) return HtmlService.createHtmlOutput(String(err.message).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'));
    throw err;
  }
  tpl.dataJson = JSON.stringify(rows).replace(/</g, '\\u003c');
  tpl.viewerJson = JSON.stringify(viewer).replace(/</g, '\\u003c');
  tpl.emailJson = JSON.stringify(email).replace(/</g, '\\u003c');
  // 画面が、言語ごとの呼び名（読みの呼び名など）を使えるように、登録表を渡す（問題データ・個人の記録は含まない）
  tpl.languagesJson = JSON.stringify(LANGUAGES).replace(/</g, '\\u003c');
  // 今選んでいる言語（画面の言語の選択欄の初期値）
  tpl.langJson = JSON.stringify(lang).replace(/</g, '\\u003c');
  return tpl.evaluate()
    .setTitle('3行日記')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 権限がないときの画面（#139）。複数アカウントの取り違えに気づけるよう、
// 今開いているアカウントと切り替え方法を表示する。
function deniedPage_() {
  const me = Session.getActiveUser().getEmail();
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const appUrl = ScriptApp.getService().getUrl();
  const chooserUrl = 'https://accounts.google.com/AccountChooser?continue='
    + encodeURIComponent(appUrl);
  const html = '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<div style="font-family:sans-serif;line-height:1.7;padding:24px;max-width:640px;margin:0 auto">'
    + '<h1 style="font-size:22px">アクセス権がありません</h1>'
    + (me
      ? '<p>今は <b>' + esc(me) + '</b> で開いています。このアカウントには権限がありません。</p>'
      : '<p>ログインしていないか、アカウントを確認できませんでした。</p>')
    + '<p>ブラウザで複数のGoogleアカウントにログインしていると、'
    + '意図しないアカウントで開くことがあります。</p>'
    + '<p><a href="' + esc(chooserUrl) + '" target="_top">別のアカウントを選んで開き直す</a></p>'
    + '<p>それでもうまくいかないときは、シークレットモードで、'
    + '使うアカウントだけにログインして開き直してください。'
    + 'URLの末尾に <code>?authuser=使うメールアドレス</code> を付けると、'
    + '開くアカウントを指定することもできます。</p>'
    + '</div>';
  return HtmlService.createHtmlOutput(html).setTitle('3行日記');
}

// カードの全項目（ステータス、自作日記メモ、添削後、表現）を、1回でまとめて保存する（画面から呼ぶ。#82）。
// lang は問題の言語コード（LANGUAGES にある値だけ受け付ける）。画面は、読み書きのたびに明示して渡す（#96）。
// changes は、保存する項目だけを入れたオブジェクト：
//   status: 新しいステータス（文字列）
//   memo / corrected / expressions: { text: 新しい文章, base: 画面が持っている保存済みの値 }
// 文章は、項目ごとに「今のセルの値 = base」のときだけ保存する。違う項目は、ほかの場所で変更されているので保存しない（競合）。
// 競合した項目があっても、ほかの項目は保存する。返す値の conflicts は競合した項目、saved は保存した項目。
// viewer は、画面を開いたときに渡した印（getViewerToken_）。
function saveCard(lang, no, changes, viewer) {
  assertAllowed_(VIEWER_MESSAGES.denied);
  return withScreenErrors_(() => saveCard_(lang, no, changes, viewer));
}

function saveCard_(lang, no, changes, viewer) {
  assertAllowed_(VIEWER_MESSAGES.denied);
  assertSameViewer_(viewer);
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    throw userError_('入力の形式が正しくありません。');
  }
  const keys = Object.keys(changes);
  if (keys.length === 0 || keys.some(k => k !== 'status' && !EDITABLE_TEXT_FIELDS.includes(k))) {
    throw userError_('この項目は編集できません。');
  }
  if (keys.includes('status') && !STATUSES.includes(changes.status)) {
    throw userError_('ステータスの値が正しくありません。');
  }
  const texts = {}; // 項目 → { value: 新しい文章（改行をそろえたもの）, base: 基準値 }
  for (const field of keys.filter(k => k !== 'status')) {
    const c = changes[field];
    if (c === null || typeof c !== 'object' || typeof c.text !== 'string' || typeof c.base !== 'string') {
      throw userError_('入力の形式が正しくありません。');
    }
    const value = normalizeNewlines_(c.text);
    if (value.length > MAX_TEXT_LENGTH) {
      throw userError_(`${MAX_TEXT_LENGTH}字以内で入力してください。`);
    }
    texts[field] = { value, base: normalizeNewlines_(c.base) };
  }
  const q = requireQuestion_(lang, no);
  return saveRecordPartial_(q, current => {
    const toWrite = {};
    const conflicts = [];
    if (keys.includes('status')) {
      // 完了日は消さない（「完了」から戻しても残す）。「完了」にするたびに今日の日付にする
      toWrite.status = changes.status;
      if (changes.status === '完了') toWrite.doneDate = today_();
    }
    for (const [field, { value, base }] of Object.entries(texts)) {
      if (normalizeNewlines_(current[field] || '') === base) toWrite[field] = value;
      else conflicts.push(field);
    }
    return { toWrite, conflicts };
  });
}

// 使う言語を選んで、ユーザーのプロパティに保存し、その言語の問題（と記録）を返す（画面から呼ぶ。選択の画面は #70）。
// 保存した言語は、画面を開いたとき（doGet）に使う。LANGUAGES にない値は受け付けない。
// 問題を読めなかったとき（問題データが無いなど）は、言語を保存しない（次に開いたときに、開けなくならないように）。
function setLang(lang, viewer) {
  assertAllowed_(VIEWER_MESSAGES.denied);
  return withScreenErrors_(() => setLang_(lang, viewer));
}

function setLang_(lang, viewer) {
  assertAllowed_(VIEWER_MESSAGES.denied);
  assertSameViewer_(viewer);
  if (!isSupportedLang_(lang)) throw userError_(LANG_MESSAGE);
  const rows = getRows_(lang);
  // 問題が1件も無い言語（登録表に足して、問題データを足し忘れたなど）は、保存しない。保存すると、次回から空の画面で開く
  if (rows.length === 0) throw userError_('この言語の問題がありません。問題データが貼り付けてあるか確かめてください。');
  withRecordErrors_(() => PropertiesService.getUserProperties().setProperty(LANG_KEY, lang));
  return { ok: true, lang, rows };
}

// ---- 権限 ----

// 使ってよい（閲覧・保存できる）メールアドレス（カンマ区切り）。
// リポジトリに書かないため、Apps Script の「プロジェクトの設定 → スクリプト プロパティ」に
// キー「ALLOWED_USERS」で設定する。未設定の場合は誰も使えない。
// 「*」だけを入れると、Google アカウントでログインした人なら誰でも使える（記録は、各自のドライブに分かれる。#46）。
const ALLOW_EVERYONE = '*';

function getAllowedUsers_() {
  return (PropertiesService.getScriptProperties().getProperty('ALLOWED_USERS') || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

// メールアドレスが取れない（空）ときは、「*」でも許可しない
function isAllowed_() {
  const me = Session.getActiveUser().getEmail();
  if (!me) return false;
  const allowed = getAllowedUsers_();
  return allowed.includes(ALLOW_EVERYONE) || allowed.includes(me);
}

function assertAllowed_(message = 'アクセス権がありません。') {
  if (!isAllowed_()) throw userError_(message);
}

// ---- 画面を開いたユーザーと、保存を呼んだユーザーが同じかの確認 ----

// ブラウザで複数の Google アカウントにログインしていると、画面（doGet）は開いたアカウントで動くのに、
// 保存（google.script.run）はブラウザの既定のアカウントで動くことがある（Apps Script の制限）。
// そのままだと、別のアカウントの記録シートを読んで競合し続けたり、そこに書いたりする（#60）。
// 画面を開いたときに、そのユーザーの印を渡し、保存のときに、呼んだユーザーの印と同じかを確かめる。
const VIEWER_KEY = 'VIEWER_TOKEN'; // ユーザーのプロパティ（getUserProperties）のキー。スクリプト プロパティには保存しない
// 画面では「保存できませんでした：」のあとに出る。シークレット モードでは下書き（localStorage）が引き継がれないので、先にコピーしてもらう
const MULTI_ACCOUNT_HINT = 'ブラウザで複数のアカウントにログインしていると起きることがあります。'
  + '入力中の文章があればコピーしてから、シークレット モードで、使うアカウントだけにログインして開き直してください。';
const VIEWER_MESSAGES = {
  stale: '画面が古くなっています。画面を読み込み直してから、もう一度操作してください（入力中の文章は下書きとして残ります）。',
  mismatch: '画面を開いた Google アカウントと、保存に使われたアカウントが違います。' + MULTI_ACCOUNT_HINT,
  // 保存が、許可されていない既定のアカウントで動いたとき（画面は開けているので、ただの「アクセス権がありません」では分からない）
  denied: 'アクセス権がありません。保存に別の Google アカウントが使われた可能性があります。' + MULTI_ACCOUNT_HINT,
};

// 画面を開いたユーザーの印（ランダムな文字列。トークン）を返す。無ければ作って、ユーザーのプロパティに保存する。
// ほとんどの場合は既にあるので、まずロックなしで読み、無いときだけロックの中で確かめてから作る（同時に開いても1つにする）。
function getViewerToken_() {
  assertAllowed_();
  const read = () => withRecordErrors_(() => PropertiesService.getUserProperties().getProperty(VIEWER_KEY));
  const saved = read();
  if (saved) return saved;
  return withUserLock_(() => read() || withRecordErrors_(() => {
    const token = Utilities.getUuid();
    PropertiesService.getUserProperties().setProperty(VIEWER_KEY, token);
    return token;
  }));
}

// 保存（画面から呼ぶ関数）で、許可の確認（assertAllowed_）の直後に呼ぶ。画面を開いたユーザーと同じかの確認。
// 記録シートを開く・作る・書くより前に止める（別のアカウントのドライブには、何も作らない・書かない）
function assertSameViewer_(viewer) {
  if (typeof viewer !== 'string' || viewer === '' || viewer.length > 100) throw userError_(VIEWER_MESSAGES.stale);
  const token = withRecordErrors_(() => PropertiesService.getUserProperties().getProperty(VIEWER_KEY));
  if (token !== viewer) throw userError_(VIEWER_MESSAGES.mismatch);
}

// ---- 問題データ ----

// 問題データ（全員で共通）は、言語ごとのファイル src/Questions_<言語コード>.gs にある（例：src/Questions_zh-CN.gs の QUESTIONS_ZH_CN）。
// 同じプロジェクトのファイルは、1つの共通の空間で動くので、別ファイルの定数をそのまま使える。
// 形式は docs/questions-format.md を見ること。個人の記録は含まない（記録は、ユーザーごとの記録シート）。
// 問題は言語コード（lang）を持つ。使える言語は LANGUAGES（下）にある。
const DEFAULT_LANG = 'zh-CN';

// 言語コード → その言語の問題の一覧を返す関数。選んだ言語の分だけを読む（関数にして、呼ばれるまで読まない。
// ファイルの読み込み順に左右されないし、ほかの言語のファイルが無くても、その言語を選ばなければ動く）。
// 言語を足すときは、LANGUAGES に1行、ここに1行、問題データのファイルを1つ足す。
const QUESTION_SOURCES = {
  'zh-CN': () => QUESTIONS_ZH_CN,
  'en-GB': () => QUESTIONS_EN_GB,
  'es': () => QUESTIONS_ES,
  'ko': () => QUESTIONS_KO,
  'ja': () => QUESTIONS_JA,
  'ja-x-osaka': () => QUESTIONS_JA_X_OSAKA,
  'ja-x-hakata': () => QUESTIONS_JA_X_HAKATA,
};

// 使える言語の登録表（#96）。言語コードは BCP 47（方言は私用サブタグ。例：ja-x-osaka）。
// code：言語コード。name：画面に出す名前。readingLabel：「読み」の呼び名（ピンイン、ふりがな、ローマ字など）。
// 言語を足すときは、ここに1行足し、問題データを足す。画面から来た lang は、必ずこの表と照合する（isSupportedLang_）。
const LANGUAGES = [
  { code: 'zh-CN', name: '中国語（簡体字）', readingLabel: 'ピンイン' },
  { code: 'en-GB', name: '英語（英国）', readingLabel: '読み' },
  { code: 'es', name: 'スペイン語', readingLabel: '読み' },
  { code: 'ko', name: '韓国語', readingLabel: 'ローマ字' },
  { code: 'ja', name: '日本語（中国語話者向け）', readingLabel: 'ふりがな' },
  { code: 'ja-x-osaka', name: '日本語（大阪弁）', readingLabel: '読み' },
  { code: 'ja-x-hakata', name: '日本語（博多弁）', readingLabel: '読み' },
];

// 登録表にある言語だけ true（文字列以外、空、表にない値は false）
function isSupportedLang_(lang) {
  return typeof lang === 'string' && LANGUAGES.some(l => l.code === lang);
}

// このユーザーが選んだ言語。未選択、または登録表にない値が入っているときは DEFAULT_LANG。
// ユーザーのプロパティを読むので、許可の確認（assertAllowed_）のあとで呼ぶこと。
function getUserLang_() {
  const saved = withRecordErrors_(() => PropertiesService.getUserProperties().getProperty(LANG_KEY));
  return isSupportedLang_(saved) ? saved : DEFAULT_LANG;
}

// 登録表の1行を返す。表にない値は null
function getLanguage_(lang) {
  return isSupportedLang_(lang) ? LANGUAGES.find(l => l.code === lang) : null;
}

const LANG_KEY = 'USER_LANG'; // 選んだ言語を入れる、ユーザーのプロパティ（getUserProperties）のキー。スクリプト プロパティには保存しない
const LANG_MESSAGE = '言語が正しくありません。';

// 注意：返す問題は 問題データの要素そのもの（全員で共通）なので、呼び出し側で書き換えない（読み取り専用として扱う）。
// その言語の問題データのファイル（src/Questions_zh-CN.gs など）の貼り忘れは、下の関数を呼んだときに ReferenceError になる。

// 指定した言語の問題の一覧（並びは問題データのまま）。登録表にない言語は、空の一覧
function getQuestions_(lang) {
  if (!isSupportedLang_(lang) || !Object.prototype.hasOwnProperty.call(QUESTION_SOURCES, lang)) return [];
  let list;
  try {
    list = QUESTION_SOURCES[lang]();
  } catch (err) {
    // 問題データのファイルの貼り忘れ（その定数が無い）は、利用者に分かる文にする。それ以外のエラーは、そのまま投げる
    if (err instanceof ReferenceError) throw userError_(`${lang} の問題データがありません。問題データのファイル（Questions_${lang}）が貼り付けてあるか確かめてください。`);
    throw err;
  }
  return list.filter(q => q.lang === lang);
}

// 「言語＋No.」で、問題を1つ引く。見つからなければ null。
// 言語が違えば、同じ No. でも別の問題として扱う。No. は、数値でも文字列でもよい。
function findQuestion_(lang, no) {
  const key = String(no === null || no === undefined ? '' : no).trim();
  if (key === '') return null;
  return getQuestions_(lang).find(q => String(q.no) === key) || null;
}

// ---- 記録シート（ユーザーごと） ----

// 用語：「記録」は、ステータス、完了日、自作日記メモ、添削後、表現（学習の中身）。「記録シート」は、それを入れる、各ユーザーのドライブのスプレッドシート。
// 記録は、記録シートに保存する。
// 権限を drive.file だけにするため、標準のサービス（SpreadsheetApp、DriveApp）ではなく、
// 高度なサービス（Sheets、Drive）を使う（事前に確かめた結果は、issues/multi-user-spike.md にある）。
const RECORD_FILE_TITLE = '3行日記の記録'; // 新しく作るファイルの名前。以前に作ったファイルは、名前が「中国語3行日記の記録」のまま（変えない。#89）
const RECORD_FILE_LEGACY_TITLE = '中国語3行日記の記録';
const RECORD_SHEET_NAME = '記録';
const RECORD_ID_KEY = 'RECORD_SHEET_ID'; // ユーザーのプロパティ（getUserProperties）のキー。スクリプト プロパティには保存しない

// 記録シートの見出し行（この並びで作る）。列は、位置ではなく見出しの名前で探す。
// autoAdd: 後から足した列。見出しが無いユーザーの記録シートでは、エラーにせず、見出し行の末尾に自動で1列足す（#44）
const RECORD_FIELDS = [
  { field: 'lang', header: '言語' },
  { field: 'no', header: 'No.' },
  { field: 'status', header: 'ステータス' },
  { field: 'doneDate', header: '完了日' },
  { field: 'memo', header: '自作日記メモ' },
  { field: 'corrected', header: '添削後' },
  { field: 'expressions', header: '表現' },
  { field: 'updatedAt', header: '最終更新日時', autoAdd: true },
];

// 利用者に見せるメッセージ。記録シートの ID や内部の詳細（権限の URL、エラーの本文）は含めない。
const RECORD_MESSAGES = {
  permission: 'アプリの許可が足りません。許可の画面で、すべての項目にチェックを入れて、もう一度開いてください。',
  unavailable: '記録を読み込めませんでした。しばらくしてから、もう一度開いてください。',
  busy: 'ただいま混み合っています。しばらくしてから、もう一度開いてください。',
  trashed: `記録の表「${RECORD_FILE_TITLE}」（以前に作った人は「${RECORD_FILE_LEGACY_TITLE}」）がゴミ箱に入っています。Google ドライブのゴミ箱から元に戻して、もう一度開いてください。`
    + '記録を最初からやり直す場合だけ、ゴミ箱から完全に削除してから開いてください（今までの記録は消え、新しい表が作られます）。',
  sheetRenamed: `記録の表に、タブ「${RECORD_SHEET_NAME}」が見つかりません。タブの名前を変えたか、タブを消した可能性があります。`
    + `記録の表を開き、タブの名前を「${RECORD_SHEET_NAME}」に戻してください（しばらく待っても直りません）。`,
};

// 記録シートの ID を返す。無ければ（初めて開いたとき、完全に削除されたとき）作る。
// ゴミ箱に入っているときは作り直さず、元に戻すよう案内する（作り直すと、記録が消えたように見え、戻しても新しい方が使われ続けるため。#48）。
// 許可の確認を先に行う（許可されていないユーザーには、何も作らない）。
// ユーザーロックを取ってから確認・作成するので、同じユーザーが2つの画面で同時に開いても、シートは2つできない。
// ただし、保存済みの ID があり、最近「使える」と確かめたばかり（キャッシュ）のときは、作ることも確かめ直すこともないので、
// ロックを取らずに返す（#130。保存のたびに、ロックを取る時間がかかるため）。ロックの外で読むのは、保存済みの ID とキャッシュだけ。
// 行の読み書きの順番は、呼び出し側（saveRecordPartial_ など）が、自分のロックで守る。
function getRecordSpreadsheetId_() {
  assertAllowed_();
  const known = withRecordErrors_(() => {
    const saved = PropertiesService.getUserProperties().getProperty(RECORD_ID_KEY);
    return saved && isRecordFileKnownOk_(saved) ? saved : null;
  });
  if (known) return known;
  return withUserLock_(() => withRecordErrors_(() => {
    const props = PropertiesService.getUserProperties();
    const saved = props.getProperty(RECORD_ID_KEY);
    if (saved) {
      if (isRecordFileKnownOk_(saved)) return saved; // 最近確かめたばかりなら、Drive に聞き直さない（#126）
      const state = recordFileState_(saved);
      if (state === 'ok') {
        rememberRecordFileOk_(saved);
        return saved;
      }
      if (state === 'trashed') throw userError_(RECORD_MESSAGES.trashed);
    }

    const created = Sheets.Spreadsheets.create({
      properties: { title: RECORD_FILE_TITLE },
      sheets: [{ properties: { title: RECORD_SHEET_NAME } }],
    });
    const id = created.spreadsheetId;
    // 先に ID を保存する（見出しの書き込みに失敗しても、次に開いたときにシートを二重に作らない。見出しは getRecordColumns_ で補う）
    props.setProperty(RECORD_ID_KEY, id);
    writeRecordHeaders_(id);
    return id;
  }));
}

// 「記録シートのファイルは使える（ゴミ箱に入っていない）」という確認結果を、ユーザー単位のキャッシュに短い時間だけ覚える（#126）。
// 毎回の Drive.Files.get（約 300ms）を省くため。入れるのは「使える」という結果だけで、記録の中身は入れない。
// ユーザー単位のキャッシュ（getUserCache）だけを使う（スクリプト全体のキャッシュは、ほかのユーザーと共有されるので使わない）。許可の確認のあとで呼ぶこと。
// 期限（秒）の間にゴミ箱へ入れられたときは、案内（RECORD_MESSAGES.trashed）が、最大でこの時間だけ遅れる。
// キャッシュが使えない（エラー）ときは、覚えず、毎回確認する（動きは変わらない）。
const RECORD_OK_CACHE_SECONDS = 300;

function recordOkCacheKey_(id) {
  return 'RECORD_FILE_OK:' + id;
}

function isRecordFileKnownOk_(id) {
  try {
    return CacheService.getUserCache().get(recordOkCacheKey_(id)) === '1';
  } catch (err) {
    return false;
  }
}

function rememberRecordFileOk_(id) {
  try {
    CacheService.getUserCache().put(recordOkCacheKey_(id), '1', RECORD_OK_CACHE_SECONDS);
  } catch (err) {
    // 覚えられなくても、毎回確認するだけ
  }
}

// 保存した ID のファイルの状態：'ok'（使える）、'trashed'（ゴミ箱に入っている）、'missing'（完全に削除されて見つからない）。
// 権限が足りない・一時的なエラーのときは、そのまま投げる（作り直さない）。
function recordFileState_(id) {
  try {
    return Drive.Files.get(id, { fields: 'id,trashed' }).trashed ? 'trashed' : 'ok';
  } catch (err) {
    if (isNotFoundError_(err)) return 'missing';
    throw err;
  }
}

function writeRecordHeaders_(id) {
  Sheets.Spreadsheets.Values.update(
    { values: [RECORD_FIELDS.map(f => f.header)] },
    id,
    `'${RECORD_SHEET_NAME}'!A1`,
    { valueInputOption: 'RAW' },
  );
}

// 利用者に見せてよいエラー（メッセージだけを、そのまま見せる）
// 画面から呼ぶ関数の共通処理（#113）。利用者に見せてよいエラー（userFacing）だけを
// そのまま返し、想定外のエラーは固定の文に置き換える。詳細はログにだけ残す。
function withScreenErrors_(fn) {
  try {
    return fn();
  } catch (err) {
    if (err && err.userFacing) throw err;
    console.error('想定外のエラー: ' + (err && err.stack || err));
    throw userError_('処理に失敗しました。もう一度試してください。');
  }
}

function userError_(message) {
  const err = new Error(message);
  err.userFacing = true;
  return err;
}

// 記録シートの処理のエラーを、利用者に見せてよい形に直す。元のエラー（ID や権限の URL などを含みうる）は見せない。
function withRecordErrors_(fn) {
  try {
    return fn();
  } catch (err) {
    if (err && err.userFacing) throw err;
    if (isSheetRenamedError_(err)) {
      console.error('記録シートの処理に失敗：タブ名の不一致');
      throw userError_(RECORD_MESSAGES.sheetRenamed);
    }
    const permission = isPermissionError_(err);
    console.error('記録シートの処理に失敗：' + (permission ? '権限' : 'そのほか')); // 詳細（ID など）は、ログにも書かない
    throw userError_(permission ? RECORD_MESSAGES.permission : RECORD_MESSAGES.unavailable);
  }
}

// エラーの分類は、HTTP のコード（err.details.code）があるときは、コードだけで決める。
// コードが無いとき（権限の不足を Apps Script が投げるときなど）だけ、メッセージの文言で決める。
function isNotFoundError_(err) {
  const code = err && err.details && err.details.code;
  if (typeof code === 'number') return code === 404;
  return /not found|notFound|見つかりません/i.test(String((err && err.message) || ''));
}

// タブの名前（RECORD_SHEET_NAME）を変える・消すと、範囲の指定（'記録'!A1 など）が無効になり、
// Sheets API が「範囲を読み取れない」エラーを返す。待っても直らないので、ほかのエラー（busy・unavailable）とは別に、
// タブの名前を戻すよう案内する（#49）。
function isSheetRenamedError_(err) {
  const message = String((err && err.message) || '');
  return /unable to parse range/i.test(message) && message.includes(RECORD_SHEET_NAME);
}

// 混雑（利用回数の制限）は、権限の不足ではない（許可の画面を案内しても直らない）ので、権限のエラーにしない。
function isPermissionError_(err) {
  const message = String((err && err.message) || '');
  if (/rateLimit|quota|too many|usage limit|利用制限|上限/i.test(message)) return false;
  const code = err && err.details && err.details.code;
  if (typeof code === 'number') return code === 401 || code === 403;
  return /permission|not sufficient|insufficient|unauthori[sz]ed|権限|承認/i.test(message);
}

// 同じユーザーの処理を、1つずつ順番に行う（別のユーザーとは、ロックを共有しない）
function withUserLock_(fn) {
  const lock = LockService.getUserLock();
  try {
    lock.waitLock(10000); // 10秒待っても順番が来なければ、あきらめる
  } catch (err) {
    throw userError_(RECORD_MESSAGES.busy);
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// 記録シートの列を、見出しの名前で探す。返す値は、フィールド名 → 列の位置（0始まり）。
// 列の並びが変わっても動く。必要な見出しが無いときは、分かるエラーにする。
// 見出し行が空のとき（作成の途中で失敗したときなど）は、見出しを書いて補う。
function getRecordColumns_(id) {
  return withRecordErrors_(() => {
    let headers = readRecordHeaderRow_(id);
    if (headers.every(h => h === '')) {
      writeRecordHeaders_(id);
      headers = readRecordHeaderRow_(id);
    }
    // 後から足した列（autoAdd）で、まだ見出しが無いものは、末尾に1列足して補う（#44）。
    // 同時に開いた2つの画面が同じ列を足しても、同じ位置（末尾）に同じ見出し名を書くだけなので、壊れない。
    // ただし、これは autoAdd の列が1つだけの間の前提（2列以上になると、位置がずれて見出しが重複しうる。そのときはロックで囲むこと）。
    for (const { header, autoAdd } of RECORD_FIELDS) {
      if (autoAdd && !headers.includes(header)) {
        appendRecordHeader_(id, headers.length, header);
        headers = readRecordHeaderRow_(id);
      }
    }
    return columnsFromHeaders_(headers);
  });
}

// 見出し行（文字列の配列）から、フィールド名 → 列の位置（0始まり）を決める。見出しが重複・不足しているときは、分かるエラーにする。
function columnsFromHeaders_(headers) {
  const columns = {};
  for (const { field, header } of RECORD_FIELDS) {
    const index = headers.indexOf(header);
    // 同じ見出しが2つ以上あると、どちらの列を使うか決められない（記録シートを手で編集したときに起きる）
    if (index !== -1 && headers.indexOf(header, index + 1) !== -1) {
      throw userError_(`記録の表に、列「${header}」が複数あります。1つだけ残してください。`);
    }
    if (index === -1) throw userError_(`記録の表に、列「${header}」が見つかりません。記録を保存した表の1行目を確認してください。`);
    columns[field] = index;
  }
  return columns;
}

function readRecordHeaderRow_(id) {
  const res = Sheets.Spreadsheets.Values.get(id, `'${RECORD_SHEET_NAME}'!1:1`);
  return ((res.values && res.values[0]) || []).map(v => String(v).trim());
}

// 見出し行の末尾（0始まりの列位置）に、1つの見出しを足す
function appendRecordHeader_(id, colIndex, header) {
  Sheets.Spreadsheets.Values.update(
    { values: [[header]] }, id, `'${RECORD_SHEET_NAME}'!${columnLetter_(colIndex)}1`,
    { valueInputOption: 'RAW' },
  );
}

// 記録の行を、「言語＋No.」で探して、行番号（1始まり。見出し行は1行目）を返す。無ければ 0。
// 言語が違えば、同じ No. でも別の記録として扱う。同じ「言語＋No.」が複数あるときは、更新できないのでエラーにする。
// table は、記録シート全体の値（readRecordTable_ の返す値。0 行目が見出し）。
function findRecordRowInTable_(table, columns, lang, no) {
  const key = String(no === null || no === undefined ? '' : no).trim();
  if (key === '' || key.length > 20) throw userError_('問題の No. が正しくありません。');
  // 言語が空だと、言語の列が空の行に一致してしまうので、受け付けない
  if (typeof lang !== 'string' || lang.trim() === '') throw userError_('問題の言語が正しくありません。');
  const text = (row, col) => String(row[col] === undefined || row[col] === null ? '' : row[col]).trim();
  const rows = [];
  for (let i = 1; i < table.length; i++) { // 0 行目は見出し
    if (text(table[i], columns.no) === key && text(table[i], columns.lang) === lang) rows.push(i + 1);
  }
  if (rows.length > 1) throw userError_(`記録に、同じ問題（No.${key}）の行が複数あります。1つだけ残してください。`);
  return rows.length === 1 ? rows[0] : 0;
}

// 記録シート全体の値を、1回で読む（見出し行も含む。0 行目が見出し）。
function readRecordTable_(id) {
  const res = Sheets.Spreadsheets.Values.get(id, `'${RECORD_SHEET_NAME}'`);
  return res.values || [];
}

// 記録シート全体を1回だけ読んで、表（0 行目が見出し）と、列の位置（フィールド名 → 0始まり）をまとめて返す（#52、#127）。
// 見出しが空、または後から足した列（autoAdd）が無いときだけ、見出しを補ってから読み直す。
// 画面を開くとき（readRecords_）と保存のとき（readRecordForSave_）の両方が使う（見出し行だけを別に読まない）。
function readRecordTableAndColumns_(id) {
  let table = readRecordTable_(id);
  let headers = (table[0] || []).map(v => String(v).trim());
  if (headers.every(h => h === '') || RECORD_FIELDS.some(f => f.autoAdd && !headers.includes(f.header))) {
    getRecordColumns_(id); // 見出しを補う
    table = readRecordTable_(id);
    headers = (table[0] || []).map(v => String(v).trim());
  }
  return { table, columns: columnsFromHeaders_(headers) };
}

// 保存のために、記録シートを1回だけ読んで、列の位置・その問題の行・今の記録をまとめて返す（#52）。
function readRecordForSave_(id, q) {
  const { table, columns } = readRecordTableAndColumns_(id);
  const row = findRecordRowInTable_(table, columns, q.lang, q.no);
  return { columns, row, current: row === 0 ? {} : recordFromRow_(table[row - 1] || [], columns) };
}

// 列の位置（0始まり）を、A1 形式の列の文字にする（0 → A、25 → Z、26 → AA）
function columnLetter_(index) {
  let n = index;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

// ---- シートの読み書き ----

// 画面に渡す一覧を返す：問題データ（全員で共通）に、このユーザーの記録を「言語＋No.」でつなぐ。
// 画面に言語コードと、質問・モデル回答の和訳も渡す。
// 記録に行が無い問題は、記録が空（ステータスは「未着手」）として返す。問題データに無い記録は、返さない。
// lang を省くと、このユーザーが選んだ言語（getUserLang_）。許可の確認が先、言語の照合は記録シートを開く前。
function getRows_(lang) {
  assertAllowed_();
  const l = lang === undefined ? getUserLang_() : lang;
  if (!isSupportedLang_(l)) throw new Error(LANG_MESSAGE);
  const questions = getQuestions_(l); // 先に引く（問題データが無いときに、記録シートを作ってから失敗しない）
  const records = readRecords_(getRecordSpreadsheetId_());
  return questions.map(q => toRowObject_(q, records.get(recordKey_(q.lang, q.no)) || {}));
}

function recordKey_(lang, no) {
  return `${lang}\u0000${String(no).trim()}`;
}

// 記録シートの全行を読み、「言語＋No.」→ 記録（フィールド名 → 表示される値の文字列）にして返す。
// 同じ「言語＋No.」が複数あるときは、先にある行を使う（書き込みのときは、別にエラーにする）。
// 見出し行と全行を、1回の読み取りで読む（見出し行だけを別に読まない。#127）。
function readRecords_(id) {
  return withRecordErrors_(() => {
    // 既定の「表示される値」で読む（完了日は、書き込んだときの文字列のまま）
    const { table, columns } = readRecordTableAndColumns_(id);
    const map = new Map();
    for (const row of table.slice(1)) { // 0 行目は見出し
      const text = i => (row[i] === undefined || row[i] === null ? '' : String(row[i]).trim());
      const lang = text(columns.lang);
      const no = text(columns.no);
      if (lang === '' || no === '') continue;
      const key = recordKey_(lang, no);
      if (map.has(key)) continue;
      map.set(key, recordFromRow_(row, columns));
    }
    return map;
  });
}

// 問題と記録（フィールド名 → 文字列。無ければ空）から、画面に渡す1行を作る。
function toRowObject_(q, rec) {
  return {
    lang: q.lang,
    no: String(q.no),
    category: q.category,
    question: q.question,
    questionReading: q.questionReading,
    questionTranslation: q.questionTranslation || '',
    answer: q.answer,
    answerReading: q.answerReading,
    answerTranslation: q.answerTranslation || '',
    status: STATUSES.includes(rec.status) ? rec.status : STATUSES[0],
    doneDate: rec.doneDate || '',
    memo: rec.memo || '',
    corrected: rec.corrected || '',
    expressions: rec.expressions || '',
    updatedAt: rec.updatedAt || '',
  };
}

// 画面から受け取った言語と No. を、問題データにある問題に直す。
// 登録表にない言語、問題データに無い No. は受け付けない（記録シートに、問題に無い行を作らない）。
function requireQuestion_(lang, no) {
  if (!isSupportedLang_(lang)) throw userError_(LANG_MESSAGE);
  const key = String(no === null || no === undefined ? '' : no).trim();
  if (key === '' || key.length > 20) throw userError_('問題の No. が正しくありません。');
  const q = findQuestion_(lang, key);
  if (!q) throw userError_(`No.${key} の問題が見つかりません。`);
  return q;
}

// 記録シートの1行（Sheets API の values の1行）から、記録（フィールド名 → 文字列）を作る。
function recordFromRow_(row, columns) {
  const cell = field => {
    const v = row[columns[field]];
    return v === undefined || v === null ? '' : String(v);
  };
  return {
    status: cell('status').trim(), doneDate: cell('doneDate'),
    memo: normalizeNewlines_(cell('memo')), corrected: normalizeNewlines_(cell('corrected')),
    expressions: normalizeNewlines_(cell('expressions')), updatedAt: cell('updatedAt'),
  };
}

// 1つの問題の記録を、更新して返す。decide(今の記録) が、書く項目 toWrite（フィールド名 → 値）と、競合した項目 conflicts（配列）を返す。
// 書く項目が無ければ、何も書かない。競合があれば ok は false で、conflict は true、conflicts に競合した項目、saved に保存した項目が入る。
// 記録シートに「言語＋No.」の行が無ければ、行を追加する。ユーザーロックの中で、読んで、書くので、同じユーザーの2つの画面が混ざらない。
// 返す row は、画面に渡す形（getRows_ の1行と同じ）。問題データは書き換えない。
function saveRecordPartial_(q, decide) {
  const id = getRecordSpreadsheetId_(); // 許可の確認と、記録シートの作成（ロックは、この中で取って放す）
  return withUserLock_(() => withRecordErrors_(() => {
    const { columns, row, current } = readRecordForSave_(id, q);
    const { toWrite, conflicts } = decide(current);
    const saved = Object.keys(toWrite);
    if (saved.length === 0) return { ok: false, conflict: true, conflicts, saved, row: toRowObject_(q, current) };
    // 保存するたびに、最終更新日時を今の日時にする（並び替え「更新順」で使う。#44）
    const changes = Object.assign({}, toWrite, { updatedAt: nowTimestamp_() });
    writeRecordChanges_(id, columns, row, q, changes);
    const result = { ok: conflicts.length === 0, row: toRowObject_(q, Object.assign({}, current, changes)) };
    if (conflicts.length > 0) Object.assign(result, { conflict: true, conflicts, saved });
    return result;
  }));
}

// 値は RAW で書く（= や + で始まる文章が数式になったり、日付や数値に変換されたりしない）。
function writeRecordChanges_(id, columns, row, q, changes) {
  const fields = Object.keys(changes);
  if (row === 0) {
    const values = new Array(Math.max(...Object.values(columns)) + 1).fill('');
    values[columns.lang] = q.lang;
    values[columns.no] = String(q.no);
    for (const f of fields) values[columns[f]] = changes[f];
    Sheets.Spreadsheets.Values.append(
      { values: [values] }, id, `'${RECORD_SHEET_NAME}'!A1`,
      { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' },
    );
    return;
  }
  Sheets.Spreadsheets.Values.batchUpdate({
    valueInputOption: 'RAW',
    data: fields.map(f => ({ range: `'${RECORD_SHEET_NAME}'!${columnLetter_(columns[f])}${row}`, values: [[changes[f]]] })),
  }, id);
}

function normalizeNewlines_(s) {
  return s.replace(/\r\n?/g, '\n');
}

// スクリプトのタイムゾーンでの今日の日付（例：2026-11-28）
function today_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// スクリプトのタイムゾーンでの今の日時（例：2026-11-28 09:05）。文字列として新しい順に並べられる形。
function nowTimestamp_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

// ---- 記録の移行（1回きり。Apps Script エディタから手動で実行する） ----

// 今のスプレッドシート（CONFIG の列の定義）にある、自分の記録を、実行したユーザーの記録シートに「言語＋No.」で移す（言語は引数 lang。省くと DEFAULT_LANG。今のスプレッドシートは中国語の問題だけ）。
// 末尾が「_」なので、画面（google.script.run）からは呼べない。移行は済んでいる（手順の文書は削除した）。
// - 今のスプレッドシートは読むだけ（書き換えない）。
// - 飛ばすもの：記録が空の問題（空の行は、重複の判定に使わない）、記録シートに既に行がある問題（上書きしない）、問題データに無い No.、今のスプレッドシートで No. が重複した2つ目以降。
//   2回実行しても、行は重複しない（2回目は、既にある行として飛ばす）。
// - ログには、件数と No. だけを出す（メモなどの文章は出さない）。
function migrateRecords_(lang = DEFAULT_LANG) {
  assertAllowed_();
  if (!isSupportedLang_(lang)) throw new Error(LANG_MESSAGE);
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error(`移行元のシート「${CONFIG.SHEET_NAME}」が見つかりません。`);

  const firstDataRow = CONFIG.HEADER_ROW + 1;
  const count = sheet.getLastRow() - CONFIG.HEADER_ROW;
  const old = count > 0
    ? sheet.getRange(firstDataRow, CONFIG.FIRST_COL, count, CONFIG.LAST_COL - CONFIG.FIRST_COL + 1).getDisplayValues()
    : [];

  const id = getRecordSpreadsheetId_();
  const result = { migrated: [], skippedEmpty: [], skippedExisting: [], skippedUnknown: [], skippedDuplicate: [], unknownStatus: [] };
  withUserLock_(() => withRecordErrors_(() => {
    const columns = getRecordColumns_(id);
    const existing = readRecords_(id);
    const seen = new Set();
    const rows = [];
    for (const cells of old) {
      const o = {};
      CONFIG.FIELDS.forEach((f, i) => { o[f] = String(cells[i] === undefined || cells[i] === null ? '' : cells[i]); });
      const no = o.no.trim();
      if (no === '') continue;
      const key = recordKey_(lang, no);
      if (!findQuestion_(lang, no)) { result.skippedUnknown.push(no); continue; }
      const rawStatus = o.status.trim();
      const known = rawStatus === '' || STATUSES.includes(rawStatus);
      // 想定外のステータスは、空（未着手）として移す。実際に移した行だけ、No. をログに出す（下）
      const status = known ? rawStatus : '';
      // 完了日は、表示されている文字列のまま移す（画面は「2026-11-20」「2026/11/20」などを読める）
      const rec = { status: status === STATUSES[0] ? '' : status, doneDate: o.doneDate.trim(), memo: o.memo, corrected: o.corrected, expressions: o.expressions };
      // 空の行は、重複の判定に使わない（1行目が空で、2行目に記録があるときは、2行目を移す）
      if (Object.values(rec).every(v => v.trim() === '')) { result.skippedEmpty.push(no); continue; }
      if (seen.has(key)) { result.skippedDuplicate.push(no); continue; }
      seen.add(key);
      if (existing.has(key)) { result.skippedExisting.push(no); continue; }
      const values = new Array(Math.max(...Object.values(columns)) + 1).fill('');
      values[columns.lang] = lang;
      values[columns.no] = no;
      for (const f of Object.keys(rec)) values[columns[f]] = rec[f];
      rows.push(values);
      result.migrated.push(no);
      if (!known) result.unknownStatus.push(no);
    }
    if (rows.length > 0) {
      Sheets.Spreadsheets.Values.append(
        { values: rows }, id, `'${RECORD_SHEET_NAME}'!A1`,
        { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' },
      );
    }
  }));

  const line = (label, nos) => `${label}：${nos.length}件${nos.length ? '（No. ' + nos.join(', ') + '）' : ''}`;
  console.log([
    line('移した', result.migrated), line('記録が空で飛ばした', result.skippedEmpty),
    line('記録シートに既にあって飛ばした', result.skippedExisting), line('問題データに無くて飛ばした', result.skippedUnknown),
    line('No. が重複して飛ばした', result.skippedDuplicate), line('想定外のステータスを空にして移した', result.unknownStatus),
  ].join('\n'));
  return result;
}
