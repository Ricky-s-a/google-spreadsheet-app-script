# 開発者向けの情報

## ファイル構成

| ファイル | 役割 |
|---|---|
| `src/Code.gs` | 使える人の確認、問題と記録の読み込み、ウェブアプリを返す。画面からの保存（ステータス、メモなど）を受け付ける（サーバー側） |
| `src/Questions_zh-CN.gs` | 問題データ（中国語。全員で共通。個人の記録は含まない。言語ごとにファイルを分ける） |
| `src/appsscript.json` | 権限、高度なサービス、ウェブアプリの設定 |
| `src/index.html` | スマホ向けの画面（カード表示、検索、絞り込み、編集） |
| `tests/` | テスト（`npm test` で実行。Node.js と Playwright） |
| `scripts/` | 開発用のスクリプト（画面のスクリーンショットと寸法、停止の確認、マージの判定） |
| `reference/` | 元になったスプレッドシート（参照用。Git の管理外で、手元にだけ置く。編集しない） |
| `issues/` | 設計で決めたことの記録 |
| `docs/` | 導入手順（[setup.md](setup.md)）、問題データの形式（[questions-format.md](questions-format.md)）、自動化の流れ（[automation.md](automation.md)）、説明ページ（[landing-page.md](landing-page.md)） |
| `CLAUDE.md` | 開発時のルール（Claude Code 用） |
| `.claude/` | Claude Code の agent と skill の定義 |

## テスト

初回だけ、必要なものを入れます。

```
npm install
npx playwright install chromium
```

あとは `npm test` で実行します。`src/Code.gs` は Apps Script の機能（`SpreadsheetApp` など）を偽物に置き換えて動かし、`src/index.html` は実際のブラウザ（Chromium）に架空のデータを表示して確認します。実際のスプレッドシートには触れません。

実際のシートの内容、権限、公開範囲、使える人の設定、デプロイ済み Web App の動き、使う人ごとの記録シートが作られることは、テストでは確かめられません。これらは Apps Script の画面と Web App で確認してください。使う人ごとの動きは、2つ目の Google アカウントで確認します。
