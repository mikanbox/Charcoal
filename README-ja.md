# Charcoal

<img src="build/icon.png" width="96" alt="Charcoal icon">

**ローカルだけで動く、記事を書くための Markdown エディター。プレビューとターミナル付き。**

[English](README.md) | 日本語

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="Charcoal の画面。フォルダ、エディター、プレビュー、ターミナル" width="900">
</picture>

## 機能

- **書いてすぐ確認。** GitHub 風のライブプレビューです。メタデータ（front matter）は表で表示します。ライトとダークは OS に合わせます。
- **4 つの表示モード。** 編集のみ、2画面（編集とプレビュー）、プレビューのみ、**ハイブリッド**。ハイブリッドは、カーソルの前後だけ生の Markdown のまま、ほかは表示します。前後の行数はモードボタンの横の数字で変えられます。
- **ボタンひとつで新規記事。** 開いているフォルダに、メタデータ付き（Hugo 形式）の `new-post-<日時>.md` を作ります。
- **ボタンひとつで pull。** 開いているフォルダで `git pull --ff-only` を実行します。
- **公開。** 確認してから、新しいブランチで PR を作るか、デフォルトブランチに push します。commit するのは開いている記事だけです。
- **フォルダツリーとターミナル。** `.md` を一覧できます。ターミナルはログインシェルです。
- **プライバシー重視。** プレビューは sandbox で動き、画面は外部と通信しません。[セキュリティ](docs/security-ja.md)を参照してください。

## ダウンロード

最新の `.dmg` または `.zip` は [Releases](../../releases/latest) から入手できます。macOS（Apple Silicon）用です。

アプリは公証していません。初回は右クリックして「開く」を選ぶか、`xattr -cr Charcoal.app` を実行してください。

## 使い方

| 操作 | キー |
|---|---|
| 新規記事 | Shift+Cmd+N |
| ファイル / フォルダを開く | Cmd+O / Shift+Cmd+O |
| 保存 | Cmd+S |
| pull | Shift+Cmd+L |
| 編集 / 2画面 / プレビュー / ハイブリッド | Cmd+1 / 2 / 3 / 4 |
| プレビュー / ターミナルの開閉 | Cmd+P / Cmd+J |

**公開…** ボタンはツールバーの右端にあります。押すと、PR、デフォルトブランチへの push、やめる、の 3 択のウィンドウが開きます。PR には [GitHub CLI](https://cli.github.com/)（`gh`）にログインしておく必要があります。

## 開発

Node.js が必要です。

```
npm install
npm start        # 起動
npm run dist     # dist/ に .dmg と .zip を作る
```

リリースするには、`package.json` の `version` を上げて、同じ名前のタグ（例: `v1.2.0`）を push します。GitHub Actions がビルドして、自動生成のリリースノート付きで GitHub Release を作ります。
