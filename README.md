# Charcoal

<img src="build/icon.png" width="96" alt="Charcoal icon">

ローカルだけで動く、記事を書くための Markdown エディターです。プレビューとターミナルが付いています。Electron で作っていて、セキュリティを最優先にしています。外部への通信はしません。

## 機能

- **エディターとプレビュー:** 左でエディター、右で GitHub 風のプレビューを表示します。ライトとダークは OS の設定に合わせて切り替わります。
- **メタデータ（front matter）:** 先頭の `---` から次の `---` までは、Markdown として描画せずに表で表示します。
- **新規記事:** 作成時刻を入れたメタデータ付きの記事ファイルを作ります（Hugo の archetype と同じ形）。
- **フォルダツリー:** 開いたフォルダの中の `.md`、`.markdown`、`.txt` を表示して開けます。
- **ターミナル:** ログインシェルを下のペインで使えます。
- **レイアウト:** プレビューとターミナルはヘッダーのボタンで開閉でき、境界をドラッグして大きさを変えられます。

## ショートカット

| 操作 | キー |
|---|---|
| 新規 | Cmd+N |
| 新規記事 | Shift+Cmd+N |
| 開く | Cmd+O |
| フォルダを開く | Shift+Cmd+O |
| 保存 | Cmd+S |
| 別名で保存 | Shift+Cmd+S |
| プレビューの開閉 | Cmd+P |
| ターミナルの開閉 | Cmd+J |

## 新規記事のテンプレート

保存ダイアログで `my-first-post.md` を指定すると、次の内容で作成します。`date` はローカル時刻の RFC 3339 形式です。同じ名前のファイルがあるときは上書きしません。

```yaml
---
title: "My First Post"
date: 2026-12-04T18:05:09+09:00
draft: true
showTableOfContents: true
type: post
tags: []
---
```

## 開発

macOS（Apple Silicon）で確認しています。Node.js が必要です。

```
npm install
npm start
```

`npm install` の `postinstall` で、node-pty の `spawn-helper` に実行権限を付けます。

## ビルド

```
npm run package
```

`dist/Charcoal-darwin-<arch>/Charcoal.app` ができます。`scripts/package.js` が次を行います。

1. `@electron/packager` でアプリを asar にまとめます。node-pty はネイティブモジュールと `spawn-helper` をディスクから実行するので、asar の外に出します。
2. `@electron/fuses` で、次の設定を Electron の実行ファイルに書き込みます。
   - 無効: `RunAsNode`、`NODE_OPTIONS`、`--inspect`、`file://` の追加権限
   - 有効: asar の改ざん検知、asar 以外からの読み込みの禁止、Cookie の暗号化

署名は ad hoc です。自分の Mac では動きますが、他の人に配るには Developer ID での署名と公証が必要です。

## セキュリティ設計

| 脅威 | 対策 |
|---|---|
| 悪意のある .md がプレビューでスクリプトを動かし、ターミナルやファイルに手を出す | DOMPurify で無害化します。プレビューは `iframe sandbox=""`（スクリプト無効、opaque origin）に入れます。CSP は `script-src 'self'` です。メタデータの値は HTML として解釈せず、文字として表示します。 |
| 外部リソース（追跡用の画像、CDN）の読み込みやデータの持ち出し | `webRequest` で `app://local` 以外の要求をすべて取り消します。CSP は `connect-src 'none'` です。 |
| 画面側が乗っ取られて Node の権限を得る | `sandbox`、`contextIsolation`、`nodeIntegration: false` にしています。preload は固定の関数だけを公開し、`ipcRenderer` そのものは渡しません。 |
| IPC で任意のファイルを読み書きされる | 画面側からパスは受け取りません。OS のダイアログで選んだパスだけを使い、1 ファイルは 10MB までです。 |
| フォルダツリーから、選んだフォルダの外のファイルを読まれる | 画面側には main が発行したランダムな ID だけを渡します。一覧と読み込みのたびに `realpath` で symlink を解決し、フォルダの外なら拒否します。開けるのは `.md`、`.markdown`、`.txt` だけで、隠しファイルは表示しません。 |
| 独自プロトコルで任意のファイルを読まれる | `app://` は固定の許可リストにあるファイルだけを返します。 |
| ページ遷移、新しいウィンドウ、webview、権限要求 | すべて拒否します。 |
| 他のフレームからの IPC | `app://local` のメインフレームからの要求だけを受け付けます。 |
| ネットワークへの公開 | 待ち受けるポートはありません。PTY は main プロセスの中で動きます。 |

ターミナルは、ユーザー自身の権限で動くログインシェルです。そこで実行するコマンドは保護の対象外です（仕様）。

## 使っているパッケージ

electron、node-pty、@xterm/xterm、@xterm/addon-fit、marked、dompurify、github-markdown-css。ビルドには @electron/packager と @electron/fuses を使います。バージョンは `package.json` で固定しています。
