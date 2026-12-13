# 説明用ランディングページ

共有時のプレビューと初回アクセス時の説明のため、説明ページを GitHub Pages で公開する。
アプリ本体（GAS）の URL は変わらない。共有するときは説明ページの URL を渡す。

- 説明ページの実体: `docs/index.html`
- 公開 URL: https://ricky-s-a.github.io/google-spreadsheet-app-script/

## GitHub Pages の設定手順

1. GitHub でリポジトリを開く
2. Settings → 左メニューの Pages
3. Build and deployment の Source で「Deploy from a branch」を選ぶ
4. Branch を `main`、フォルダを `/docs` にして Save
5. 数分待つと公開 URL で開けるようになる

## 運用メモ

- 説明文や OGP（共有プレビュー用のタイトル・説明）を変えるときは `docs/index.html` を編集する
- アプリ本体のデプロイ URL が変わったら、`docs/index.html` のボタンリンクも更新する
- アプリ本体の URL が公開リポジトリに入るが、記録データはログインと
  ALLOWED_USERS で守られている
