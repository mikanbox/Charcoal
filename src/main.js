'use strict';
// Main process: owns file I/O, the PTY and window policy. The sandboxed renderer only
// reaches the IPC handlers below, and never sends file paths.

const { app, BrowserWindow, ipcMain, dialog, protocol, session, Menu, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const pty = require('node-pty');

const ROOT = path.join(__dirname, '..');
const MAX_FILE = 10 * 1024 * 1024;
const TEXT_EXTS = ['.md', '.markdown', '.txt'];

// app:// serves only these files.
const ASSETS = new Map([
  ['/index.html', 'src/renderer/index.html'],
  ['/renderer.js', 'src/renderer/renderer.js'],
  ['/style.css', 'src/renderer/style.css'],
  ['/vendor/xterm.mjs', 'node_modules/@xterm/xterm/lib/xterm.mjs'],
  ['/vendor/addon-fit.mjs', 'node_modules/@xterm/addon-fit/lib/addon-fit.mjs'],
  ['/vendor/xterm.css', 'node_modules/@xterm/xterm/css/xterm.css'],
  ['/vendor/marked.esm.js', 'node_modules/marked/lib/marked.esm.js'],
  ['/vendor/purify.es.mjs', 'node_modules/dompurify/dist/purify.es.mjs'],
  ['/vendor/github-markdown.css', 'node_modules/github-markdown-css/github-markdown.css'],
]);
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; frame-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
app.enableSandbox();

let win = null;
let term = null;
let currentPath = null; // open document
let rootPath = null;    // real path of the opened folder
const treeIds = new Map(); // random id -> { abs, dir }

// URL.origin is "null" for custom schemes, so compare protocol and host.
const isAppUrl = (raw) => { try { const u = new URL(raw); return u.protocol === 'app:' && u.host === 'local'; } catch { return false; } };

function trusted(e) {
  const f = e.senderFrame, main = win?.webContents.mainFrame;
  return !!(f && main && e.sender.id === win.webContents.id && !f.parent &&
    f.processId === main.processId && f.routingId === main.routingId && isAppUrl(f.url));
}
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => { if (!trusted(e)) throw new Error('untrusted sender'); return fn(...a); });
const on = (ch, fn) => ipcMain.on(ch, (e, ...a) => { if (trusted(e)) fn(...a); });

// ---- Documents ----
function setDoc(p) {
  currentPath = p;
  win?.setTitle(p ? path.basename(p) : 'Untitled');
  return p ? path.basename(p) : 'Untitled';
}

async function openDoc(p) {
  const st = await fs.stat(p);
  if (!st.isFile() || st.size > MAX_FILE) throw new Error('not a file or too large');
  const text = await fs.readFile(p, 'utf8');
  return { name: setDoc(p), text };
}

function checkText(t) {
  if (typeof t !== 'string' || Buffer.byteLength(t) > MAX_FILE) throw new Error('invalid');
}

const saveDialog = (opts) => dialog.showSaveDialog(win, { filters: [{ name: 'Markdown', extensions: ['md'] }], ...opts });
const defaultDir = () => rootPath ?? os.homedir();

async function saveAs(text) {
  const r = await saveDialog({ defaultPath: currentPath ?? path.join(defaultDir(), 'untitled.md') });
  if (r.canceled || !r.filePath) return null;
  await fs.writeFile(r.filePath, text, 'utf8');
  return { name: setDoc(r.filePath) };
}

handle('file:new', () => ({ name: setDoc(null), text: '' }));

handle('file:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: TEXT_EXTS.map((x) => x.slice(1)) }] });
  return r.canceled || r.filePaths.length !== 1 ? null : openDoc(r.filePaths[0]);
});

handle('file:save', async (text) => {
  checkText(text);
  if (!currentPath) return saveAs(text);
  await fs.writeFile(currentPath, text, 'utf8');
  return { name: path.basename(currentPath) };
});

handle('file:saveAs', (text) => { checkText(text); return saveAs(text); });

// Hugo archetype: title = file name with "-" -> " ", each word capitalized; date = RFC 3339 local time.
function articleTemplate(name, d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${p(Math.floor(a / 60))}:${p(a % 60)}`;
  const title = name.replace(/-/g, ' ').replace(/(^|\s)\S/g, (c) => c.toUpperCase()).replace(/[\\"]/g, '\\$&');
  return `---\ntitle: "${title}"\ndate: ${date}\ndraft: true\nshowTableOfContents: true\ntype: post\ntags: []\n---\n\n`;
}

handle('file:newArticle', async () => {
  const r = await saveDialog({ title: 'New Article', defaultPath: path.join(defaultDir(), 'new-post.md') });
  if (r.canceled || !r.filePath) return null;
  const text = articleTemplate(path.basename(r.filePath, path.extname(r.filePath)));
  await fs.writeFile(r.filePath, text, { encoding: 'utf8', flag: 'wx' }); // never overwrite
  return { name: setDoc(r.filePath), text };
});

// ---- Folder tree: renderer gets random ids only; every access re-resolves symlinks ----
function inRoot(real) {
  const rel = rootPath && path.relative(rootPath, real);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

async function realInRoot(p) {
  const real = await fs.realpath(p);
  if (!inRoot(real)) throw new Error('outside folder');
  return real;
}

function lookup(id, dir) {
  const e = typeof id === 'string' ? treeIds.get(id) : undefined;
  if (!e || e.dir !== dir) throw new Error('not found');
  return e.abs;
}

async function listDir(p) {
  const real = await realInRoot(p);
  const out = [];
  for (const d of await fs.readdir(real, { withFileTypes: true })) {
    if (d.name.startsWith('.') || out.length >= 2000 || treeIds.size >= 50000) continue;
    const abs = path.join(real, d.name);
    let dir = d.isDirectory();
    if (d.isSymbolicLink()) {
      try { dir = (await fs.stat(await realInRoot(abs))).isDirectory(); } catch { continue; }
    } else if (!dir && !d.isFile()) continue;
    if (!dir && !TEXT_EXTS.includes(path.extname(d.name).toLowerCase())) continue;
    const id = crypto.randomBytes(16).toString('hex');
    treeIds.set(id, { abs, dir });
    out.push({ id, name: d.name, dir });
  }
  return out.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
}

handle('folder:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (r.canceled || r.filePaths.length !== 1) return null;
  rootPath = await fs.realpath(r.filePaths[0]);
  treeIds.clear();
  const home = os.homedir();
  const displayPath = (rootPath + path.sep).startsWith(home + path.sep) ? '~' + rootPath.slice(home.length) : rootPath;
  return { name: path.basename(rootPath), displayPath, entries: await listDir(rootPath) };
});

handle('folder:list', (id) => listDir(lookup(id, true)));

handle('folder:openFile', async (id) => {
  const real = await realInRoot(lookup(id, false));
  if (!TEXT_EXTS.includes(path.extname(real).toLowerCase())) throw new Error('unsupported file type');
  return openDoc(real);
});

// ---- Terminal: the user's login shell ----
const dim = (n) => Number.isInteger(n) && n > 0 && n <= 1000;

on('pty:start', (cols, rows) => {
  if (term || !dim(cols) || !dim(rows)) return;
  term = pty.spawn(process.env.SHELL || '/bin/zsh', ['-l'], {
    name: 'xterm-256color', cols, rows, env: process.env,
    cwd: currentPath ? path.dirname(currentPath) : os.homedir(),
  });
  term.onData((d) => win?.webContents.send('pty:data', d));
  term.onExit(() => { term = null; win?.webContents.send('pty:exit'); });
});
on('pty:input', (d) => { if (term && typeof d === 'string' && d.length <= 65536) term.write(d); });
on('pty:resize', (cols, rows) => { if (term && dim(cols) && dim(rows)) term.resize(cols, rows); });

// ---- Window and menu ----
function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 800,
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 }, // toolbar is the title bar
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#151b23' : '#f6f8fa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false,
    },
  });
  win.loadURL('app://local/index.html');
  win.on('closed', () => { win = null; term?.kill(); term = null; });
}

function buildMenu() {
  const item = (label, accelerator, cmd) => ({ label, accelerator, click: () => win?.webContents.send('menu', cmd) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [
      item('New', 'CmdOrCtrl+N', 'new'),
      item('New Article…', 'Shift+CmdOrCtrl+N', 'newArticle'),
      { type: 'separator' },
      item('Open…', 'CmdOrCtrl+O', 'open'),
      item('Open Folder…', 'Shift+CmdOrCtrl+O', 'openFolder'),
      item('Save', 'CmdOrCtrl+S', 'save'),
      item('Save As…', 'Shift+CmdOrCtrl+S', 'saveAs'),
      { type: 'separator' },
      { role: 'close' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      item('Toggle Preview', 'CmdOrCtrl+P', 'togglePreview'),
      item('Toggle Terminal', 'CmdOrCtrl+J', 'toggleTerminal'),
    ] },
  ]));
}

app.whenReady().then(() => {
  if (!app.isPackaged && process.platform === 'darwin') app.dock.setIcon(path.join(ROOT, 'build/icon.png'));

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  // No network: cancel everything except app:// (and devtools://).
  ses.webRequest.onBeforeRequest(({ url }, cb) => cb({ cancel: !(url.startsWith('app://local/') || url.startsWith('devtools://')) }));

  // Read with fs: net.fetch('file://') would itself be cancelled by the rule above.
  protocol.handle('app', async (req) => {
    const rel = isAppUrl(req.url) && ASSETS.get(new URL(req.url).pathname);
    if (!rel) return new Response('Not found', { status: 404 });
    return new Response(await fs.readFile(path.join(ROOT, rel)), {
      headers: {
        'Content-Type': `${MIME[path.extname(rel)]}; charset=utf-8`,
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  buildMenu();
  createWindow();
});

// Every webContents: no navigation (the preview iframe may only hold srcdoc), no new windows, no webview.
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-frame-navigate', (e) => { if (!e.isMainFrame && e.url !== 'about:srcdoc') e.preventDefault(); });
  wc.on('will-redirect', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.on('window-all-closed', () => app.quit());
