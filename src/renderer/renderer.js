import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { marked } from './vendor/marked.esm.js';
import DOMPurify from './vendor/purify.es.mjs';

const api = window.api;
const $ = (id) => document.getElementById(id);
const editor = $('editor'), preview = $('preview');
const previewPane = $('preview-pane'), terminalPane = $('terminal-pane');

// ---- Preview ----
// DOMPurify, then a script-less opaque-origin iframe (sandbox=""), the inherited CSP, and
// main's navigation block. github-markdown-css is inlined so the iframe fetches nothing.
let css = '';
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Front matter ("---" ... "---" at the top) is shown as a key/value table, not as Markdown.
function frontMatter(src) {
  const m = src.match(/^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!m) return ['', src];
  const rows = [];
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+)\s*:\s?(.*)$/);
    if (kv) rows.push([kv[1], kv[2].trim().replace(/^"(.*)"$/, (_, v) => v.replace(/\\(["\\])/g, '$1')).replace(/^'(.*)'$/, '$1')]);
    else if (line.trim() && rows.length) rows.at(-1)[1] += (rows.at(-1)[1] && '\n') + line.trim();
  }
  const table = rows.length ? `<table class="front-matter">${rows.map(([k, v]) =>
    `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>` : '';
  return [table, src.slice(m[0].length)];
}

function renderPreview() {
  const [meta, body] = frontMatter(editor.value);
  const html = DOMPurify.sanitize(meta + marked.parse(body), { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'] });
  preview.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${css}` +
    'body{margin:0;padding:16px 24px;min-height:100vh;box-sizing:border-box}.markdown-body .front-matter{font-size:12px;margin-bottom:24px}.markdown-body .front-matter th{text-align:left;white-space:nowrap}' +
    `</style><body class="markdown-body">${html}</body>`;
}

let timer;
editor.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(renderPreview, 150); });
const ghCss = $('gh-md-css');
const loadCss = () => { try { css = Array.from(ghCss.sheet.cssRules, (r) => r.cssText).join('\n'); } catch {} renderPreview(); };
if (ghCss.sheet) loadCss(); else { ghCss.addEventListener('load', loadCss, { once: true }); ghCss.addEventListener('error', renderPreview, { once: true }); }

// ---- Terminal ----
const dark = matchMedia('(prefers-color-scheme: dark)');
const termTheme = () => (dark.matches
  ? { background: '#0d1117', foreground: '#e6edf3', cursor: '#e6edf3', selectionBackground: '#264f78' }
  : { background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', selectionBackground: '#b6d7ff' });
const term = new Terminal({ fontSize: 13, fontFamily: 'ui-monospace, Menlo, monospace', cursorBlink: true, theme: termTheme() });
dark.addEventListener('change', () => { term.options.theme = termTheme(); });
const fitAddon = new FitAddon();
term.loadAddon(fitAddon);
term.open($('terminal'));

const fit = () => { if (!terminalPane.classList.contains('collapsed')) fitAddon.fit(); };
let started = false;
function startTerminal() { fit(); api.pty.start(term.cols, term.rows); started = true; }
term.onData((d) => api.pty.write(d));
term.onResize(({ cols, rows }) => { if (started) api.pty.resize(cols, rows); });
api.pty.onData((d) => term.write(d));
api.pty.onExit(() => {
  started = false;
  term.write('\r\n[process exited — press any key to restart]\r\n');
  const sub = term.onData(() => { sub.dispose(); term.reset(); startTerminal(); });
});
new ResizeObserver(fit).observe($('terminal'));
requestAnimationFrame(startTerminal);

// ---- Panes ----
function togglePane(pane, label, key) {
  const collapsed = pane.classList.toggle('collapsed');
  pane.querySelector('.pane-body').inert = collapsed;
  const btn = pane.querySelector('.pane-toggle');
  btn.setAttribute('aria-expanded', String(!collapsed));
  btn.title = `${label}を${collapsed ? '開く' : '閉じる'} (${key})`;
  return !collapsed;
}

// Splitters set a CSS variable (data-var) to the pane's new size. The space comes from the
// editor (or the editor+preview row), which keeps at least 200px; panes keep at least 120px.
for (const sp of document.querySelectorAll('.splitter')) {
  const target = $(sp.dataset.target), y = sp.classList.contains('horizontal'), sign = Number(sp.dataset.sign);
  const size = (el) => el.getBoundingClientRect()[y ? 'height' : 'width'];
  let start = 0, pos = 0, max = 0;
  const begin = () => { start = size(target); max = start + size(y ? $('top') : editor) - 200; };
  const apply = (v) => document.documentElement.style.setProperty(sp.dataset.var, `${Math.round(Math.max(120, Math.min(max, v)))}px`);
  const end = () => document.body.classList.remove('resizing', 'resizing-x', 'resizing-y');
  sp.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault(); sp.setPointerCapture(e.pointerId); begin();
    pos = y ? e.clientY : e.clientX;
    document.body.classList.add('resizing', y ? 'resizing-y' : 'resizing-x');
  });
  sp.addEventListener('pointermove', (e) => { if (sp.hasPointerCapture(e.pointerId)) apply(start + sign * ((y ? e.clientY : e.clientX) - pos)); });
  sp.addEventListener('pointerup', end);
  sp.addEventListener('pointercancel', end);
  sp.addEventListener('keydown', (e) => {
    const dir = { [y ? 'ArrowUp' : 'ArrowLeft']: -1, [y ? 'ArrowDown' : 'ArrowRight']: 1 }[e.key];
    if (dir) { e.preventDefault(); begin(); apply(start + sign * dir * 16); }
  });
}

// ---- Document state ----
let dirty = false, savedName = 'Untitled', activeRow = null;
const showName = () => { $('filename').textContent = savedName + (dirty ? ' •' : ''); };
function status(msg, error = false) { $('status').textContent = msg; $('status').classList.toggle('error', error); }
// invoke() wraps main errors as "Error invoking remote method ...: Error: <msg>".
const errText = (e) => `エラー: ${String(e.message || e).replace(/^.*Error: /, '')}`;
const discardOk = () => !dirty || confirm('未保存の変更を破棄しますか？');
editor.addEventListener('input', () => { if (!dirty) { dirty = true; showName(); } });

function setActive(row) { activeRow?.classList.remove('active'); activeRow = row; row?.classList.add('active'); }
function showDoc(r, msg = `開きました: ${r.name}`) {
  editor.value = r.text; renderPreview();
  savedName = r.name; dirty = false; showName(); status(msg);
}

// ---- Folder tree (textContent only; items carry ids from main, never paths) ----
function renderEntries(entries, ul) {
  for (const ent of entries) {
    const li = document.createElement('li'), row = document.createElement('div');
    const label = (open) => { row.textContent = (ent.dir ? (open ? '▾ ' : '▸ ') : '') + ent.name; };
    row.className = 'tree-row'; row.title = ent.name; label(false);
    li.append(row); ul.append(li);
    let child = null;
    row.addEventListener('click', async () => {
      try {
        if (!ent.dir) {
          if (discardOk()) { showDoc(await api.openTreeFile(ent.id)); setActive(row); }
        } else if (child) {
          label(!child.classList.toggle('hidden'));
        } else {
          const entries = await api.listFolder(ent.id);
          child = document.createElement('ul'); renderEntries(entries, child); li.append(child); label(true);
        }
      } catch (e) { status(errText(e), true); }
    });
  }
}

// ---- Commands (toolbar, pane headers, menu) ----
async function run(cmd) {
  try {
    if (cmd === 'new' || cmd === 'newArticle') {
      if (!discardOk()) return;
      const r = await (cmd === 'new' ? api.newFile() : api.newArticle());
      if (!r) return;
      showDoc(r, cmd === 'new' ? '新規作成' : `記事を作成しました: ${r.name}`); setActive(null);
      editor.focus(); editor.setSelectionRange(r.text.length, r.text.length);
    } else if (cmd === 'open') {
      const r = discardOk() && await api.openFile();
      if (r) { showDoc(r); setActive(null); }
    } else if (cmd === 'openFolder') {
      const r = await api.openFolder();
      if (!r) return;
      setActive(null);
      $('tree-title').textContent = r.name;
      const ul = document.createElement('ul'); renderEntries(r.entries, ul); $('tree-body').replaceChildren(ul);
      // LRM keeps "~" and "/" in place under direction: rtl (start-side ellipsis).
      $('folderpath').textContent = `\u200E${r.displayPath}\u200E`; $('folderpath').title = r.displayPath;
      status(`フォルダを開きました: ${r.name}`);
    } else if (cmd === 'save' || cmd === 'saveAs') {
      const r = await api[cmd](editor.value);
      if (r) { savedName = r.name; dirty = false; showName(); status(`保存しました: ${r.name}`); }
    } else if (cmd === 'togglePreview') {
      togglePane(previewPane, 'プレビュー', 'Cmd+P');
    } else if (cmd === 'toggleTerminal') {
      (togglePane(terminalPane, 'ターミナル', 'Cmd+J') ? term : editor).focus();
    }
  } catch (e) { status(errText(e), true); }
}
api.onMenu(run);
document.addEventListener('click', (e) => { const cmd = e.target.closest('button[data-cmd]')?.dataset.cmd; if (cmd) run(cmd); });

// Tab inserts two spaces instead of leaving the editor.
editor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') { e.preventDefault(); editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end'); }
});
