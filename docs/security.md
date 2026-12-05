# Security design

[日本語](security-ja.md)

## Threats and defenses

| Threat | Defense |
|---|---|
| A malicious `.md` runs script in the preview and reaches the terminal or files | Sanitized with DOMPurify. The preview is an `iframe sandbox=""` (no scripts, opaque origin). CSP has `script-src 'self'`. Front matter values are shown as text, never parsed as HTML. |
| External resources (tracking images, CDNs) are loaded, or data leaves the app | `webRequest` cancels every request except `app://local`. CSP has `connect-src 'none'`. |
| The page is taken over and gets Node privileges | `sandbox`, `contextIsolation`, `nodeIntegration: false`. The preload script exposes fixed functions only, never `ipcRenderer`. |
| Arbitrary files are read or written over IPC | The page never sends paths. Only paths chosen in OS dialogs are used. Files are limited to 10 MB. |
| The folder tree reads files outside the chosen folder | The page only gets random IDs issued by the main process. Every listing and read resolves symlinks with `realpath` and rejects paths outside the folder. Only `.md`, `.markdown` and `.txt` open. Hidden files are not listed. |
| The custom protocol serves arbitrary files | `app://` serves only files on a fixed allowlist. |
| Hybrid view shows rendered Markdown next to the editor | The rendered parts are DOMPurify-sanitized HTML in iframes with `sandbox="allow-same-origin"` and **no** `allow-scripts`, so nothing inside can run even if sanitizing failed. `allow-same-origin` is there only so the page can measure their height and receive clicks. The preview pane keeps the stricter `sandbox=""`. |
| Navigation, new windows, webviews, permission requests | All denied. |
| IPC from other frames | Only requests from the main frame of `app://local` are accepted. |
| Exposure on the network | No listening ports. The PTY runs inside the main process. |
| The page abuses git | The page can only signal "pull" or "publish". It sends no path, branch name or message. The main process runs `git` and `gh` with `execFile` (no shell) and fixed arguments, puts paths after `--` and turns off glob expansion. The publish confirmation is shown by the main process, so the page cannot skip it. It defaults to Cancel. Only the open file is committed. No force push. Commands that need a password fail instead of waiting. |

The terminal is your login shell with your own permissions. Commands run there are outside these protections by design.

## Residual risks

- `git` runs hooks and config of the repository you opened. Do not press Pull or Publish in a folder you do not trust.
- Git error text is shown as is in a dialog. If a remote URL contains credentials, they can appear on screen.
- Releases are ad hoc signed and not notarized. Distributing to others needs a Developer ID signature and notarization.

## Build hardening

`npm run dist` (electron-builder) and `npm run package` (`scripts/package.js`) apply the same Electron fuses:

- Disabled: `RunAsNode`, `NODE_OPTIONS`, `--inspect`, extra privileges for `file://`.
- Enabled: asar integrity validation, loading the app only from the asar, cookie encryption.

node-pty is kept outside the asar, because its native module and `spawn-helper` must run from disk.

## Release workflow

`.github/workflows/release.yml` runs only on tag pushes. Permissions are empty by default and the job gets `contents: write`. Actions are pinned by commit SHA. The tag name is passed through an environment variable, not interpolated into scripts.
