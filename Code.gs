// 権限を「このスプレッドシートだけ」に絞る（ほかのスプレッドシートにはアクセスしない）。
/**
 * @OnlyCurrentDoc
 */

const CONFIG = {
  SHEET_NAME: '3行日記質問リスト100',
  HEADER_ROW: 6,   // 見出し行
  FIRST_COL: 2,    // B列
  LAST_COL: 12,    // L列
  // B列〜L列の順に対応するフィールド名
  FIELDS: [
    'no', 'category', 'question', 'questionPinyin', 'answer', 'answerPinyin',
    'status', 'doneDate', 'memo', 'corrected', 'expressions',
  ],
};

// 画面（google.script.run）から呼べるのは、名前が「_」で終わらない関数だけ。
// 画面から呼べる関数を追加するときは、最初に権限を確認すること。

function doGet() {
  if (!isAllowed_()) {
    return HtmlService.createHtmlOutput('アクセス権がありません。');
  }
  const tpl = HtmlService.createTemplateFromFile('index');
  // </script> などで画面が壊れないように < をエスケープする
  tpl.dataJson = JSON.stringify(getRows_()).replace(/</g, '\\u003c');
  return tpl.evaluate()
    .setTitle('中国語3行日記')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 閲覧を許可するメールアドレス（カンマ区切り）。
// リポジトリに書かないため、Apps Script の「プロジェクトの設定 → スクリプト プロパティ」に
// キー「ALLOWED_USERS」で設定する。未設定の場合は全員閲覧不可。
function getAllowedUsers_() {
  return (PropertiesService.getScriptProperties().getProperty('ALLOWED_USERS') || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function isAllowed_() {
  const me = Session.getActiveUser().getEmail();
  return getAllowedUsers_().includes(me);
}

function getRows_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_NAME);
  const firstRow = CONFIG.HEADER_ROW + 1;
  const lastRow = sheet.getLastRow();
  if (lastRow < firstRow) return [];

  const width = CONFIG.LAST_COL - CONFIG.FIRST_COL + 1;
  return sheet
    .getRange(firstRow, CONFIG.FIRST_COL, lastRow - firstRow + 1, width)
    .getDisplayValues()
    .filter(r => r.some(v => v !== ''))
    .map(r => Object.fromEntries(CONFIG.FIELDS.map((f, i) => [f, r[i]])));
}
