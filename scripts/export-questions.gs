// 問題データの書き出し（ユーザーが手動で行う。リポジトリのコードとしては動かさない）。
//
// 今のスプレッドシートから、問題データ（全員で共通）を読み、`src/Questions_zh-CN.gs` の本文を作る。
// 使い方は docs/questions-format.md を見ること。
//
// 前提：同じ Apps Script プロジェクトに src/Code.gs が入っていること（CONFIG を使う）。
// このファイルはスプレッドシートの Apps Script に一時的に貼って実行し、終わったら消す。
// 個人の記録（状態、完了日、自作日記メモ、添削後、表現。H列以降）は読まない（読む範囲は B〜G列だけ）。
// 問題データの実際の中身は、このファイルにも、ログにも、書かない。

const EXPORT_LANG = 'zh-CN';

// 読む列の数（CONFIG.FIELDS の先頭から：no、category、question、questionReading、answer、answerReading）
const EXPORT_QUESTION_COLUMNS = 6;

// 形式で必須の項目（空だと問題として一覧に出す）
const EXPORT_REQUIRED_FIELDS = ['no', 'category', 'question', 'answer'];

// セル1つ（「読み（和訳）」の形）を、読みと和訳に分ける。全角（）と半角()の両方を受け付ける。
// 複数行のセルは、1行ずつ分けて、行ごとに読みと和訳をそろえる（行の数は変えない）。
// 和訳の中に、対応のとれた括弧があってもよい（例：読み（和訳（補足）））。
// 分けられないときは、ok: false にして、元の文字を reading に入れる（和訳は空）。
function splitReadingAndTranslation_(cell) {
  const text = String(cell == null ? '' : cell).replace(/\r\n?/g, '\n').trim();
  if (text === '') return { ok: true, reading: '', translation: '' };

  const tryParts = parts => {
    const readings = [];
    const translations = [];
    for (const part of parts) {
      const g = splitAsSingleGroup_(part);
      if (!g) return null;
      readings.push(g.reading);
      translations.push(g.translation);
    }
    return { ok: true, reading: readings.join('\n'), translation: translations.join('\n') };
  };

  // 1行ずつ分ける（読みと和訳が行ごとに並んでいる場合）
  const lines = text.split('\n').map(l => l.trim()).filter(l => l !== '');
  const byLine = tryParts(lines);
  if (byLine) return byLine;
  // セル全体で1組の「読み（和訳）」の場合（和訳の中で改行されているなど）
  const whole = splitAsSingleGroup_(text);
  if (whole) return whole;
  return { ok: false, reading: text, translation: '' };
}

// セル全体を、1組の「読み（和訳）」として分ける。
// 読みに改行が無く、最初の開き括弧に対応する閉じ括弧が末尾にあるときだけ受け付ける
// （行ごとに組になったセルが、途中の1行の失敗で、誤って1組として分けられないようにする）。
function splitAsSingleGroup_(text) {
  const open = text.search(/[（(]/);
  if (open <= 0) return null;
  const reading = text.slice(0, open).trim();
  if (reading === '' || reading.includes('\n')) return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '（' || ch === '(') {
      depth++;
    } else if (ch === '）' || ch === ')') {
      depth--;
      if (depth === 0) {
        if (text.slice(i + 1).trim() !== '') return null; // 閉じたあとに続きがある
        const translation = text.slice(open + 1, i).trim();
        return translation === '' ? null : { ok: true, reading, translation };
      }
    }
  }
  return null;
}

// 行（項目名のオブジェクト）の一覧から、問題の一覧と、要確認の一覧（分けられない・必須が空・No. の重複）を作る。
// rows の各要素：{ no, category, question, questionReading, answer, answerReading }
function buildQuestions_(rows, lang) {
  const questions = [];
  const problems = [];
  const seen = new Set();
  for (const row of rows) {
    const rawNo = String(row.no == null ? '' : row.no).trim();
    if (rawNo === '') {
      // 全部の項目が空の行（空行）は飛ばす。ほかに値があるのに No. が無い行は、落とさずに一覧に出す
      const hasContent = ['category', 'question', 'questionReading', 'answer', 'answerReading']
        .some(f => String(row[f] == null ? '' : row[f]).trim() !== '');
      if (hasContent) problems.push({ no: '（空）', field: 'no', reason: 'No. が空だが、ほかの項目に値がある（この行は入れない）' });
      continue;
    }
    const label = rawNo;
    if (!/^[1-9]\d*$/.test(rawNo)) {
      problems.push({ no: label, field: 'no', reason: 'No. が正の整数ではない（この行は入れない）' });
      continue;
    }
    const no = Number(rawNo);
    if (seen.has(no)) {
      problems.push({ no: label, field: 'no', reason: 'No. が重複している（先に出た行を使い、この行は入れない）' });
      continue;
    }
    seen.add(no);
    for (const field of EXPORT_REQUIRED_FIELDS) {
      if (String(row[field] == null ? '' : row[field]).trim() === '') {
        problems.push({ no: label, field, reason: '必須の項目が空' });
      }
    }
    const q = splitReadingAndTranslation_(row.questionReading);
    if (!q.ok) problems.push({ no: label, field: 'questionReading', reason: '読みと和訳を分けられない' });
    const a = splitReadingAndTranslation_(row.answerReading);
    if (!a.ok) problems.push({ no: label, field: 'answerReading', reason: '読みと和訳を分けられない' });
    questions.push({
      lang,
      no,
      category: String(row.category == null ? '' : row.category).trim(),
      question: String(row.question == null ? '' : row.question).trim(),
      questionReading: q.reading,
      questionTranslation: q.translation,
      answer: String(row.answer == null ? '' : row.answer).trim(),
      answerReading: a.reading,
      answerTranslation: a.translation,
    });
  }
  questions.sort((x, y) => x.no - y.no);
  return { questions, problems };
}

// 言語コード → 定数の名前（zh-CN → QUESTIONS_ZH_CN）。ファイルの名前は src/Questions_<言語コード>.gs（例：src/Questions_zh-CN.gs）
function questionsConstName_(lang) {
  return 'QUESTIONS_' + String(lang).toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

// src/Questions_<言語コード>.gs の本文を作る（言語は、問題の lang から決める）
function formatQuestionsSource_(questions) {
  const lang = questions.length > 0 ? questions[0].lang : 'zh-CN';
  return [
    '// 問題データ（全員で共通）。形式は docs/questions-format.md を見ること。',
    '// 個人の記録（状態、完了日、自作日記メモ、添削後、表現）は入れない。',
    'const ' + questionsConstName_(lang) + ' = ' + JSON.stringify(questions, null, 2) + ';',
    '',
  ].join('\n');
}

function escapeHtml_(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 手動で実行する。結果は、ダイアログに出す（ログには、件数だけを書く）。
function exportQuestions() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('シートが見つかりません: ' + CONFIG.SHEET_NAME);
  const lastRow = sheet.getLastRow();
  const numRows = lastRow - CONFIG.HEADER_ROW;
  if (numRows < 1) throw new Error('データの行がありません');
  // 読むのは、問題データの列だけ（B列の No. から、G列の回答の読みまで）。H列以降の個人の記録は読まない。
  const questionFields = CONFIG.FIELDS.slice(0, EXPORT_QUESTION_COLUMNS);
  const values = sheet.getRange(CONFIG.HEADER_ROW + 1, CONFIG.FIRST_COL, numRows, questionFields.length).getDisplayValues();
  const rows = values.map(v => {
    const row = {};
    questionFields.forEach((field, i) => { row[field] = v[i]; });
    return row;
  });

  const result = buildQuestions_(rows, EXPORT_LANG);
  const source = formatQuestionsSource_(result.questions);
  console.log('書き出した問題：' + result.questions.length + '件、要確認：' + result.problems.length + '件');

  const problemList = result.problems.length === 0
    ? '<p>要確認の行はありません。</p>'
    : '<p>要確認の行（手で直す）：' + result.problems.length + '件</p>' +
      '<div style="max-height:140px;overflow:auto"><ul>' +
      result.problems.map(p =>
        '<li>No.' + escapeHtml_(p.no) + '：' + escapeHtml_(p.field) + '（' + escapeHtml_(p.reason) + '）</li>').join('') +
      '</ul></div>';
  const html = HtmlService.createHtmlOutput(
    '<p>' + result.questions.length + '件の問題を書き出しました。下の文を、src/Questions_' + (result.questions.length ? result.questions[0].lang : 'zh-CN') + '.gs として保存してください。</p>' +
    problemList +
    '<textarea readonly style="width:100%;height:320px" onfocus="this.select()">' + escapeHtml_(source) + '</textarea>',
  ).setWidth(800).setHeight(600);
  SpreadsheetApp.getUi().showModalDialog(html, '問題データの書き出し');
}
