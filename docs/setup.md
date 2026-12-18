# 導入手順（オーナー向け）

このアプリは、問題（100問）を全員で共通に使い、記録（学習ステータス、完了日、自作日記メモ、添削後、表現）を、使う人ごとの Google ドライブに保存します。ウェブアプリは「アクセスしているユーザーとして実行」します。

使う人への案内は [README.md](../README.md) です。URL と一緒に渡してください。開発者向けの情報は [development.md](development.md) にあります。

## 1. コードを貼り付ける

1. 対象のスプレッドシートを開き、「拡張機能 → Apps Script」を選ぶ
2. エディタの `Code.gs` の中身を、このリポジトリの `src/Code.gs` の内容に置き換える
3. 「ファイルを追加（＋）→ スクリプト」を選び、ファイル名を `Questions_zh-CN`（拡張子なし）にして、中身を `src/Questions_zh-CN.gs` の内容にする（問題データ。形式と書き出しの手順は `docs/questions-format.md`）
4. 「ファイルを追加（＋）→ HTML」を選び、ファイル名を `index`（拡張子なし）にして、中身を `src/index.html` の内容にする
5. 左の「プロジェクトの設定」（歯車のアイコン）を開き、「「appsscript.json」マニフェスト ファイルをエディタで表示する」にチェックを入れる。エディタに戻って `appsscript.json` を開き、中身を `src/appsscript.json` の内容に置き換える
6. 保存する（Ctrl+S）

`src/appsscript.json` には、必要な権限（`drive.file` と `userinfo.email` の2つだけ）、高度なサービス、ウェブアプリの設定が入っています。権限を足さないでください（移行のときだけ一時的に足します。下の「以前のバージョンから更新する場合」を参照）。

## 2. 高度なサービスを確認する

記録シートの作成と読み書きに、高度なサービスを使います。エディタの左の「サービス」に、次の2つがあることを確かめます。無ければ「サービス」の「＋」から追加します。

| サービス | ID | バージョン |
|---|---|---|
| Google Sheets API | `Sheets` | v4 |
| Google Drive API | `Drive` | v3 |

## 3. 使える人を設定する（スクリプト プロパティ）

このリポジトリは公開されているため、メールアドレスはコードに書かず、スクリプト プロパティに設定します。

1. Apps Scriptエディタの左側で「プロジェクトの設定」（歯車のアイコン）を開く
2. 一番下の「スクリプト プロパティ」で「スクリプト プロパティを追加」を押す
3. プロパティに `ALLOWED_USERS`、値に使う人の Google アカウントのメールアドレスを入れる（複数の場合はカンマ区切り。例：`user@example.com,friend@example.com`。誰でも使えるようにする場合は `*`。下の説明を参照）
4. 「スクリプト プロパティを保存」を押す

設定がない場合は、誰も閲覧・編集できません。自分のアドレスも入れてください。

友人などに配って、Google アカウントを持つ人なら誰でも使えるようにするときは、値を `*` だけにします（`*` は単独で書きます）。

- 記録は、使う人それぞれの Google ドライブに保存されます。ほかの人の記録は見えません。
- Google アカウントを持っていて URL を知っている人なら、誰でも使えるようになります。URL を渡す相手に気をつけてください。
- 使える人を絞り直すときは、値を `*` からメールアドレス（カンマ区切り）に変えます。

## 4. ウェブアプリとしてデプロイする

1. エディタ右上の「デプロイ → 新しいデプロイ」を選ぶ
2. 種類で「ウェブアプリ」を選ぶ
3. 「次のユーザーとして実行」は「ウェブアプリにアクセスしているユーザー」にする
4. 「アクセスできるユーザー」は「Google アカウントを持つ全員」にする（「全員」や、匿名ユーザーを含む設定は選ばない）
5. 「デプロイ」を押す。発行された URL を、自分で開いて動きを確かめる（初回は、README.md の「はじめて開くとき」と同じ許可の画面が出る）
6. 使う人に、URL と README.md を渡す

使える人は、デプロイの設定ではなく、`ALLOWED_USERS` で決まります。

## 以前のバージョンから更新する場合

1. 上の手順1と同じように、`Code.gs`、`Questions`、`index`、`appsscript.json` の中身を置き換えて保存する
2. 高度なサービス（手順2）と、スクリプト プロパティ `ALLOWED_USERS`（手順3）を確認する
3. 「デプロイ → デプロイをテスト」のURLで動作を確認する（最新のコードで動き、本番のURLには影響しません）
4. 「デプロイ → デプロイを管理」で、今のデプロイの編集（鉛筆のアイコン）を押し、「次のユーザーとして実行」と「アクセスできるユーザー」が手順4のとおりかを確かめる。バージョンで「新バージョン」を選んで「デプロイ」を押す（URLは変わりません）

実行のしかたと権限が変わるので、更新後に最初に開くときは、許可の画面が出ます（README.md の「はじめて開くとき」と同じ）。

## GitHub Actionsで自動デプロイする

`main` の `src/` が更新されると、GitHub Actionsが `npm test` を実行し、成功した場合だけ clasp で `src/` をApps Scriptへ反映して、既存デプロイを新バージョンへ更新します。Web App URLは変わりません。Actions画面から手動実行もできます。

デプロイが成功すると、タグ `deploy-YYYYMMDD-HHMM-<短いコミットSHA>`（日時は日本時間）とGitHub Releaseを自動で作成し、リリースノートは前回のタグ以降の変更から自動生成します（`gh release create --generate-notes`）。同じタグのReleaseが既にある場合は作成をスキップするので、再実行しても失敗しません。タグとReleaseの作成には `contents: write` 権限が必要なため、workflowの `permissions` は `contents: write` にしています。

### 初回だけ必要な設定

1. [Apps Script API](https://script.google.com/home/usersettings) をオンにする
2. PCで `npm install -g @google/clasp` を実行し、`clasp login` でオーナーのGoogleアカウントにログインする
3. GitHubリポジトリの **Settings → Secrets and variables → Actions → New repository secret** で、次の3つを登録する

| Secret名 | 値 |
|---|---|
| `CLASPRC_JSON` | PCの `~/.clasprc.json` の内容全体 |
| `GAS_SCRIPT_ID` | Apps Script「プロジェクトの設定」のスクリプトID |
| `GAS_DEPLOYMENT_ID` | Apps Script「デプロイ → デプロイを管理」で確認できる、現在使っているWeb AppのデプロイID |

4. [`docs/github-actions/deploy-gas.yml`](github-actions/deploy-gas.yml) の内容を、GitHub上で `.github/workflows/deploy-gas.yml` として追加する
5. Actions画面で **Deploy GAS → Run workflow** を実行し、成功後にWeb Appで変更を確認する

`CLASPRC_JSON` はリフレッシュトークンを含む認証情報です。チャットやIssue、PR、リポジトリへ貼らないでください。漏れた可能性がある場合は、Googleアカウント側でclaspのアクセスを取り消し、`clasp login` からやり直してSecretを更新します。

`clasp push` はApps Scriptプロジェクト全体を `src/` の内容で置き換えます。Apps Scriptエディタだけで変更した内容は、次回デプロイで消えます。コード変更は必ずリポジトリ側で行ってください。

## claspで手動反映する（任意）

貼り付けの代わりに、コマンドラインから `src/` をそのまま Apps Script に反映できます。

1. 事前に、[Apps Script API](https://script.google.com/home/usersettings) をオンにする
2. `npm i -g @google/clasp` を実行し、`clasp login` でログインする
3. リポジトリ直下に `.clasp.json` を作る（`{"scriptId": "<スクリプトID>", "rootDir": "src"}`）。スクリプト ID は、エディタの「プロジェクトの設定」で確認する
4. `clasp status` で反映されるファイルを確認し、`clasp push` で反映する

- `.clasp.json` と、ログインの認証情報（`~/.clasprc.json`）は、コミットしない（どちらも `.gitignore` に入っている）
- `clasp push` は `src/appsscript.json` も上書きする。反映の前に、`src/appsscript.json` の中身（公開範囲と権限）を確認する。公開範囲は、「次のユーザーとして実行：ウェブアプリにアクセスしているユーザー」「アクセスできるユーザー：Google アカウントを持つ全員」になる。使える人は `ALLOWED_USERS` で絞る
- `ALLOWED_USERS`（スクリプト プロパティ）は、`clasp push` では変わらない
- 手動反映したあとの本番への切り替えは、上の「以前のバージョンから更新する場合」の手順3・4と同じ

## 注意点（オーナー向け）

- **使える人は、スプレッドシートの共有設定ではなく、`ALLOWED_USERS` で決まります。** Web App は「アクセスしているユーザーとして実行」され、公開範囲は「Google アカウントを持つ全員」です。`ALLOWED_USERS` に入っていない人は、問題も記録も見られません（何も作られません）。「全員（匿名ユーザーを含む）」は使わないでください。
- **使える人の確認はサーバー側で行います。** 画面から呼べるのは `doGet`、`saveCard` だけで、どれも最初にスクリプト プロパティ `ALLOWED_USERS` で確認します。
- コードを変更したら、「デプロイ → デプロイを管理」で新しいバージョンを公開しないと、Web App に反映されません。

## トラブルシューティング（オーナー向け）

| 症状 | 確認すること |
|---|---|
| 「アクセス権がありません。」と表示される（使う人が正しいアカウントでも） | スクリプト プロパティ `ALLOWED_USERS` に、そのアカウントのメールアドレス（または `*`）が入っているか |
| 空の画面になる | `Questions_zh-CN`（`src/Questions_zh-CN.gs`）を貼り付けているか、`index` と `Code.gs` が最新か |
| 変更が反映されない | 新しいデプロイを公開したか |
| 文字化けや表示崩れ | `index` のファイル名が正しいか |
