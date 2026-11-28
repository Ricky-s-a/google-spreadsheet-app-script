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

// 閲覧を許可するメールアドレス（実際のアドレスに置き換える。コミットしない）
const ALLOWED_USERS = ['[許可するメールアドレス]'];

function doGet() {
  const me = Session.getActiveUser().getEmail();
  if (!ALLOWED_USERS.includes(me)) {
    return HtmlService.createHtmlOutput('アクセス権がありません。');
  }
  const tpl = HtmlService.createTemplateFromFile('index');
  // </script> などで画面が壊れないように < をエスケープする
  tpl.dataJson = JSON.stringify(getRows()).replace(/</g, '\\u003c');
  return tpl.evaluate()
    .setTitle('中国語3行日記')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getRows() {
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
