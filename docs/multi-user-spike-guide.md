# 事前の確認（#30）の手順書

複数ユーザー対応（#21〜#29）の前提が、実際の Apps Script で成り立つかを確かめる手順です。
確かめるのは、#30 の項目1〜5です。結果は、最後のひな形を `issues/multi-user-spike.md` に写して記録します。

所要時間の目安：1〜2時間。

## 0. 守ること

- **本物のスプレッドシートは使わない。** 空の試し用のスプレッドシートで確かめる（実データを2つ目のアカウントに見せないため）。
- **エンドユーザーは、個人の Google アカウント（Gmail）とする。** 自分のアカウントとは別の、個人の Google アカウントを1つ用意する（以下「2つ目のアカウント」）。
- **スプレッドシートやスクリプトを、2つ目のアカウントに共有しない。** 共有なしで開けるかを確かめるのが目的です。
- 記録や Issue に、メールアドレス、スプレッドシートやスクリプトの ID、Web App の URL を書かない。試し用のコードは、メールアドレスを「取得できた（@ドメイン）」の形でしか出さない。
- Web App の URL は、2つ目のアカウント以外に教えない。確認が終わったら、デプロイを消す（「7. 後片付け」）。

## 1. 準備

1. ブラウザを2つ用意する。おすすめは、Chrome のプロファイルを分けること（自分用と、2つ目のアカウント用）。シークレット ウィンドウでもよい。
2. 自分のアカウントで、Google ドライブに空のスプレッドシートを新しく作る。名前は `spike-試し用` にする（中身は空のまま）。
3. そのスプレッドシートで「拡張機能 → Apps Script」を開く。プロジェクトの名前を `spike-multi-user` にする（左上の「無題のプロジェクト」をクリックして変える）。
4. 左の「プロジェクトの設定」（歯車）を開き、次をする。
   - 「「appsscript.json」マニフェスト ファイルをエディタで表示する」にチェックを入れる。
   - 「スクリプト プロパティ」に、プロパティ `ALLOWED_USERS`、値に「自分のアドレス,2つ目のアカウントのアドレス」（カンマ区切り）を追加して保存する。
5. 左の「エディタ」（`< >`）に戻る。
6. 「サービス」の「＋」から、次の2つを追加する（権限の設定 B で使う）。
   - 「Google Sheets API」（ID は `Sheets`、バージョン v4）
   - 「Drive API」（ID は `Drive`、バージョン v3）

## 2. 試し用のコード

### 2-1. `Code.gs`

エディタの `コード.gs`（または `Code.gs`）の中身を、すべて次に置き換えて保存する。

```js
// 事前の確認（#30）用の試しのコード。本番のコードではない。確認が終わったら、プロジェクトごと削除する。
// 画面には、メールアドレスをそのまま出さない（「取得できた（@ドメイン）」の形にする）。

function doGet(e) {
  const mode = (e && e.parameter && e.parameter.mode) || '';
  const lines = [];

  const email = safe_(lines, 'getActiveUser', () => Session.getActiveUser().getEmail());
  lines.push('項目3 アクセスしているユーザー（getActiveUser）：' + mask_(email));
  const effective = safe_(lines, 'getEffectiveUser', () => Session.getEffectiveUser().getEmail());
  lines.push('実行しているユーザー（getEffectiveUser）：' + mask_(effective) +
    (email && effective === email ? '（本人として実行されている）' : '（本人と違う、または取得できない）'));

  if (!isAllowed_(email)) {
    lines.push('ALLOWED_USERS：許可されていない。ここで止める（ファイルは作らない）。');
    return render_(lines, false);
  }
  lines.push('ALLOWED_USERS：許可');

  if (mode === 'A') runA_(lines);
  if (mode === 'B') runB_(lines);
  return render_(lines, true);
}

// A：標準のサービス（SpreadsheetApp、DriveApp）
function runA_(lines) {
  lines.push('--- 項目4 A：標準のサービス（SpreadsheetApp、DriveApp） ---');
  try {
    const props = PropertiesService.getUserProperties();
    let id = props.getProperty('SPIKE_A_ID');
    if (id) {
      try {
        const trashed = DriveApp.getFileById(id).isTrashed();
        lines.push('保存した ID のファイル：あり。ゴミ箱：' + (trashed ? 'はい（作り直す）' : 'いいえ'));
        if (trashed) id = null;
      } catch (err) {
        lines.push('保存した ID のファイルを確かめられない（作り直す）：' + err.message);
        id = null;
      }
    }
    if (!id) {
      id = SpreadsheetApp.create('spike-記録-A').getId();
      props.setProperty('SPIKE_A_ID', id);
      lines.push('記録シートを新しく作り、ID をユーザーのプロパティに保存した');
    }
    const sheet = SpreadsheetApp.openById(id).getSheets()[0];
    sheet.appendRow([new Date().toISOString(), 'A']);
    lines.push('ID で開いて1行書いた。今の行数：' + sheet.getLastRow());
  } catch (err) {
    lines.push('失敗：' + err.message);
  }
}

// B：高度なサービス（Sheets API、Drive API）と drive.file
function runB_(lines) {
  lines.push('--- 項目4 B：高度なサービス（Sheets API、Drive API）と drive.file ---');
  try {
    const props = PropertiesService.getUserProperties();
    let id = props.getProperty('SPIKE_B_ID');
    if (id) {
      try {
        const trashed = Drive.Files.get(id, { fields: 'id,trashed' }).trashed;
        lines.push('保存した ID のファイル：あり。ゴミ箱：' + (trashed ? 'はい（作り直す）' : 'いいえ'));
        if (trashed) id = null;
      } catch (err) {
        lines.push('保存した ID のファイルを確かめられない（作り直す）：' + err.message);
        id = null;
      }
    }
    if (!id) {
      id = Sheets.Spreadsheets.create({ properties: { title: 'spike-記録-B' } }).spreadsheetId;
      props.setProperty('SPIKE_B_ID', id);
      lines.push('記録シートを新しく作り、ID をユーザーのプロパティに保存した');
    }
    Sheets.Spreadsheets.Values.append(
      { values: [[new Date().toISOString(), 'B']] }, id, 'A1', { valueInputOption: 'RAW' });
    const got = Sheets.Spreadsheets.Values.get(id, 'A:B');
    lines.push('ID で開いて1行書いた。今の行数：' + ((got.values || []).length));
  } catch (err) {
    lines.push('失敗：' + err.message);
  }
}

function isAllowed_(email) {
  if (!email) return false; // 空のときは拒否する
  const raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_USERS') || '';
  const list = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

function mask_(email) {
  if (!email) return '（空）';
  const at = email.indexOf('@');
  return '取得できた（' + (at >= 0 ? email.slice(at) : '@?') + '）';
}

function safe_(lines, label, fn) {
  try {
    return fn() || '';
  } catch (err) {
    lines.push(label + ' でエラー：' + err.message);
    return '';
  }
}

function render_(lines, showLinks) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  let html = '<div style="font:16px sans-serif;line-height:1.6">' + lines.map(esc).join('<br>');
  if (showLinks) {
    const url = ScriptApp.getService().getUrl();
    html += '<p><a target="_top" href="' + esc(url) + '?mode=B">B を試す</a>　' +
      '<a target="_top" href="' + esc(url) + '?mode=A">A を試す</a>　' +
      '<a target="_top" href="' + esc(url) + '">最初の画面</a></p>';
  }
  return HtmlService.createHtmlOutput(html + '</div>').setTitle('spike');
}
```

### 2-2. `appsscript.json`（権限の設定 B：狭い権限）

最初は B で試す。エディタの `appsscript.json` を、次に置き換えて保存する。

```json
{
  "timeZone": "Asia/Tokyo",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "dependencies": {
    "enabledAdvancedServices": [
      { "userSymbol": "Sheets", "serviceId": "sheets", "version": "v4" },
      { "userSymbol": "Drive", "serviceId": "drive", "version": "v3" }
    ]
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/userinfo.email"
  ],
  "webapp": {
    "executeAs": "USER_ACCESSING",
    "access": "ANYONE"
  }
}
```

### 2-3. `appsscript.json`（権限の設定 A：標準のサービス。広い権限）

B のあとで、A に切り替えて試す（「5. 項目4 A」）。

```json
{
  "timeZone": "Asia/Tokyo",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "dependencies": {},
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/userinfo.email"
  ],
  "webapp": {
    "executeAs": "USER_ACCESSING",
    "access": "ANYONE"
  }
}
```

## 3. 項目1：デプロイの設定を選べるか

1. 右上の「デプロイ → 新しいデプロイ」を選ぶ。
2. 「種類の選択」（歯車）で「ウェブアプリ」を選ぶ。
3. 次を選べるかを確かめる。
   - 「次のユーザーとして実行」：「ウェブアプリにアクセスしているユーザー」
   - 「アクセスできるユーザー」：「Google アカウントを持つ全員」
4. **記録する：** 両方を選べたか。「Google アカウントを持つ全員」が無い場合は、選べた選択肢を書く（会社などの Google Workspace のアカウントでは、管理者の設定で出ないことがある）。選べなければ、ここで止めて結果を記録する。
5. 「デプロイ」を押す。自分のアカウントでの許可を求められたら、内容を見て許可する（「5-2」の観察もここでしておくとよい）。
6. 表示された「ウェブアプリ」の URL をコピーする（記録には書かない）。

## 4. 項目2・3・5：2つ目のアカウントで開く

### 4-1. 自分のアカウントで開く（基準）
1. 自分のブラウザで URL を開く。
2. 画面に「項目3 アクセスしているユーザー：取得できた（@…）」「本人として実行されている」「ALLOWED_USERS：許可」が出ることを確かめる。

### 4-2. 2つ目のアカウントで開く
1. 2つ目のアカウントのブラウザで、同じ URL を開く（スプレッドシートもスクリプトも、共有していない状態で）。
2. **記録する（項目2）：** 開けたか。開けなかった場合は、出た文言（例：「ファイルを開くことができません」）を、メールアドレスや ID を除いて書く。
   - 開けなかった場合は、「4-4. 独立したプロジェクトで試す」に進む。**スプレッドシートを共有して解決しない。**
3. 許可の画面が出たら、すぐには許可せず、「5-2」の観察をしてから進める。
4. **記録する（項目5）：** 次を、それぞれ書く（スクリーンショットを撮る場合は、メールアドレスが写った部分を消してから使う）。
   - 警告画面（「このアプリは Google で確認されていません」など）の文言と、進むために押したボタン（「詳細」→「（プロジェクト名）（安全ではないページ）に移動」など）。
   - 許可の画面に出た権限の一覧（文言）。
   - 許可の画面に、オーナー（自分）のメールアドレスが表示されたか。
   - 権限を個別に選ぶチェックボックスが出たか。
5. すべての権限にチェックを入れて「続行」（「許可」）を押す。
6. **記録する（項目3）：**
   - 「アクセスしているユーザー（getActiveUser）」が「取得できた（@gmail.com）」になったか、「（空）」だったか。
   - 「本人として実行されている」と出たか。
   - 「ALLOWED_USERS：許可」と出たか。

### 4-3. 許可されていないアカウントで開く（任意）
1. `ALLOWED_USERS` から2つ目のアカウントのアドレスを一時的に外し、2つ目のアカウントで開き直す。
2. **記録する：** 「許可されていない。ここで止める」と出て、2つ目のアカウントのドライブに `spike-記録-…` が作られていないか。
3. `ALLOWED_USERS` を元に戻す。

### 4-4. 独立したプロジェクトで試す（4-2 で開けなかった場合だけ）
1. 自分のアカウントで https://script.google.com を開き、「新しいプロジェクト」を作る。名前は `spike-multi-user-standalone` にする。
2. 「1. 準備」の手順4〜6と、「2. 試し用のコード」の 2-1・2-2 を、このプロジェクトに対して行う。
3. 「3. 項目1」と「4-1〜4-2」を、このプロジェクトでやり直す（スクリプトのファイルも、共有しない）。
4. **記録する：** 独立したプロジェクトなら、共有なしで開けたか。

## 5. 項目4：記録シートの作成・保存・読み書き・ゴミ箱の判定

### 5-1. B（高度なサービスと drive.file）
2つ目のアカウントで、次を順に行う。
1. 画面の「B を試す」を押す。
2. **記録する：** 「記録シートを新しく作り、ID をユーザーのプロパティに保存した」「ID で開いて1行書いた。今の行数：1」が出たか。「失敗：」が出た場合は、その文言（ID を除く）。
3. もう一度「B を試す」を押す。**記録する：** 「保存した ID のファイル：あり。ゴミ箱：いいえ」が出て、行数が2になったか（新しく作られていないか）。
4. 2つ目のアカウントの Google ドライブで、`spike-記録-B` が自分のドライブ（マイドライブ）に作られていることを確かめる。自分（オーナー）のドライブには無いことも確かめる。
5. `spike-記録-B` をゴミ箱に移す。
6. 「B を試す」を押す。**記録する：** 「ゴミ箱：はい（作り直す）」が出て、新しい `spike-記録-B` が作られたか。
7. 自分のアカウントでも「B を試す」を押し、同じように動くかを確かめる（ユーザーごとに別のシートになること）。

### 5-2. 許可の画面で権限を外したとき（項目5）
2つ目のアカウントで、次を行う。
1. https://myaccount.google.com/connections を開き、`spike-multi-user`（または `spike-multi-user-standalone`）を選んで、アクセス権を削除する。
2. Web App の URL を開き直す。許可の画面で、権限のチェックを1つ外して（例：ドライブの項目）「続行」を押す。
3. **記録する：** 画面に何が出たか（エラーの文言、または許可の画面がもう一度出るか）。「B を試す」を押したときに何が出たか。中途半端な記録シートが作られていないか。
4. 終わったら、もう一度アクセス権を削除し、すべてにチェックを入れて許可し直す。

### 5-3. A（標準のサービス。広い権限）
1. 自分のアカウントで、エディタの `appsscript.json` を「2-3」の内容に置き換えて保存する。左の「サービス」から、Sheets API と Drive API を削除してよい（A では使わない）。
2. 「デプロイ → デプロイを管理」で、今のデプロイを「編集」（鉛筆）し、「バージョン」を「新バージョン」にして「デプロイ」を押す（URL は変わらない）。
3. 2つ目のアカウントで URL を開き直す。許可の画面が再び出たら、**記録する：** 出た権限の一覧（B のときと比べて、何が増えたか）。
4. 「A を試す」を押し、「5-1」の手順1〜6と同じ確認をする（`spike-記録-A` で行う）。
5. **記録する：** A で、作成、ID で開く、読み書き、ゴミ箱の判定がすべて動いたか。

## 6. 判断

記録をもとに、次を決める（決めたことと理由を、ひな形に書く）。
- B（狭い権限）が全部動いたなら、B にする。B で動かないものがあれば、A（広い権限）を受け入れるか、動かない機能（例：ゴミ箱の判定）をやめるかを決める。
- スプレッドシートに紐づいたプロジェクトのままでよいか、独立したプロジェクトにするか。
- 前提が成り立たない点があれば、#24〜#28 のどこを変えるか。

## 7. 後片付け

1. 「デプロイ → デプロイを管理」で、試し用のデプロイを「アーカイブ」する（URL を使えなくする）。
2. 2つ目のアカウントで、https://myaccount.google.com/connections から試し用のアプリのアクセス権を削除し、ドライブの `spike-記録-A`、`spike-記録-B` を削除する（ゴミ箱も空にする）。
3. 自分のアカウントでも、`spike-記録-A`、`spike-記録-B` を削除する。
4. 試し用のスプレッドシート `spike-試し用`（と、作った場合は `spike-multi-user-standalone`）を削除する。

## 8. 結果のひな形（`issues/multi-user-spike.md` に写す）

メールアドレス、ID、URL は書かない。

```markdown
# 事前の確認：ユーザーとして実行する Web App の権限と動き（#30）

> 確認日：YYYY-MM-DD　確認したアカウント：自分（オーナー）／2つ目（個人の Google アカウント）
> オーナーのアカウントの種類：個人 ／ Google Workspace（どちらか）

## 結果

| 項目 | 確かめたこと | 結果 | メモ |
|---|---|---|---|
| 1 | 「アクセスしているユーザーとして実行」「Google アカウントを持つ全員」を選べる | ○／× | |
| 1 | 2つ目のアカウントで Web App を開ける | ○／× | |
| 2 | 紐づいたプロジェクトで、スプレッドシートの共有なしに開ける | ○／× | 出た文言： |
| 2 | （2が×のとき）独立したプロジェクトで、共有なしに開ける | ○／×／未実施 | |
| 3 | getActiveUser が 2つ目のアカウント（@gmail.com）を返す | ○／×（空） | |
| 3 | 本人として実行されている（getEffectiveUser と一致） | ○／× | |
| 3 | ALLOWED_USERS に無いと止まり、ファイルが作られない | ○／×／未実施 | |
| 4-B | 作成・ID の保存・ID で開く・読み書き | ○／× | 失敗の文言： |
| 4-B | ゴミ箱の判定と作り直し | ○／× | |
| 4-B | 記録シートが、そのユーザーのドライブにだけ作られる | ○／× | |
| 4-A | 作成・ID の保存・ID で開く・読み書き | ○／× | |
| 4-A | ゴミ箱の判定と作り直し | ○／× | |
| 5 | 警告画面の文言と、進むためのボタン | | |
| 5 | 許可の画面の権限の一覧（B） | | |
| 5 | 許可の画面の権限の一覧（A） | | |
| 5 | 許可の画面に、オーナーのメールアドレスが表示される | ○／× | |
| 5 | 権限を個別に外したときの動き | | |

## 決めたこと

- 権限の設定：A ／ B（理由：）
- 必要な oauthScopes：
  - 
- プロジェクトの形：スプレッドシートに紐づいたまま ／ 独立したプロジェクト（理由：）
- 権限を外されたときの扱い：

## 後続の Issue への影響

- #24：
- #25：
- #26：
- #27：
- #28：
- #29（README の案内）：
```
