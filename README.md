# Charcoal

<img src="build/icon.png" width="96" alt="Charcoal icon">

**A local-only Markdown editor for writing articles, with live preview and a built-in terminal.**

English | [日本語](README-ja.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="Charcoal: folder tree, editor, preview and terminal" width="900">
</picture>

## Features

- **Write and preview.** GitHub-style live preview. Front matter is shown as a table. Light and dark follow the OS.
- **Four view modes.** Editor only, editor + preview, preview only, or **Hybrid**: the lines around the caret stay raw Markdown and everything else is rendered. You choose how many lines (the number box next to the mode buttons).
- **New article in one click.** Creates `new-post-<timestamp>.md` with front matter (Hugo style) in the open folder.
- **Pull in one click.** Runs `git pull --ff-only` in the open folder.
- **Publish.** Asks first, then opens a PR from a new branch or pushes to the default branch. Only the open file is committed.
- **Folder tree and terminal.** Browse `.md` files. The terminal runs your login shell.
- **Private by design.** The preview is sandboxed and the UI makes no network requests. See [Security](docs/security.md).

## Download

Get the latest `.dmg` or `.zip` from [Releases](../../releases/latest). macOS, Apple Silicon.

The app is not notarized. On first launch, right-click it and choose Open, or run `xattr -cr Charcoal.app`.

## Usage

| Action | Key |
|---|---|
| New article | Shift+Cmd+N |
| Open file / folder | Cmd+O / Shift+Cmd+O |
| Save | Cmd+S |
| Pull | Shift+Cmd+L |
| Editor / split / preview / hybrid | Cmd+1 / 2 / 3 / 4 |
| Toggle preview / terminal | Cmd+P / Cmd+J |

The **Publish…** button sits at the right end of the toolbar. It opens a window with three choices: PR, push to the default branch, or cancel. PRs need the [GitHub CLI](https://cli.github.com/) (`gh`), logged in.

## Development

Requires Node.js.

```
npm install
npm start        # run
npm run dist     # build .dmg and .zip into dist/
```

To release, bump `version` in `package.json` and push a matching tag such as `v1.2.0`. GitHub Actions builds the app and creates a GitHub Release with generated notes.
