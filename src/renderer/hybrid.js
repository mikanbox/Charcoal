// Hybrid view: the lines around the caret are raw Markdown in a textarea; everything else is
// rendered. Layout: [rendered above] [raw textarea] [rendered below], in one scrolling column.
//
// Security: the rendered parts are sanitized HTML (DOMPurify) inside iframes with
// sandbox="allow-same-origin" and no allow-scripts, so nothing in them can run. same-origin is
// only there so this page can measure their height and receive clicks.

import { splitBlocks, windowFor, needsSlide, lineCount } from './hybrid-core.js';

const TEMPLATE = (css) => `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${css}
html,body{margin:0;background:transparent}
body{padding:6px 24px;box-sizing:border-box}
.blk{cursor:text;border-radius:4px}
.blk:hover{background:rgba(128,128,128,.08)}
.markdown-body .front-matter{font-size:12px}.markdown-body .front-matter th{text-align:left;white-space:nowrap}
</style><body class="markdown-body"></body>`;

export function createHybrid({ root, editor, marked, sanitize, renderFront, getCss, getN, onEdit }) {
  const top = root.querySelector('#hy-top'), bottom = root.querySelector('#hy-bottom'), ta = root.querySelector('#hy-edit');
  let src = '', blocks = [], links = {}, win = { a: 0, b: -1, start: 0, end: 0 };
  let shift = 0;           // how far text after the window moved since the last build (edits in the window)
  let composing = false, active = false, ready = null;
  let undo = [], redo = [], burst = false, burstTimer = 0, cur = { src: '', caret: 0 };
  const cache = new Map(); let cacheSig = '';

  // ---- rendering ----
  const link = (t) => { t.links = links; return t; }; // reference-style links are defined elsewhere in the doc
  function html(b) {
    const raw = src.slice(b.start, b.end);
    let h = cache.get(raw);
    if (h === undefined) {
      h = b.front ? sanitize(renderFront(raw)) : sanitize(marked.parser(link([b.token])));
      if (cache.size > 2000) cache.clear();
      cache.set(raw, h);
    }
    return h && `<div class="blk" data-s="${b.start}" data-e="${b.end}">${h}</div>`;
  }

  function fill(frame, list) {
    const body = frame.contentDocument?.body;
    if (!body) return;
    const h = list.map(html).join('');
    frame.classList.toggle('hidden', !h);
    if (frame._h !== h) { body.innerHTML = h; frame._h = h; }
    fit(frame);
  }
  function fit(frame) {
    const d = frame.contentDocument;
    if (!d || frame.classList.contains('hidden')) return;
    // Measuring needs the frame collapsed, which would clamp the scroll position: put it back.
    const st = root.scrollTop;
    frame.style.height = '0px';
    frame.style.height = `${Math.ceil(d.documentElement.getBoundingClientRect().height)}px`;
    root.scrollTop = st;
  }
  function autosize() { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; }

  // Viewport Y of a caret position in the textarea (mirror div with the same text metrics).
  let mirror = null;
  function caretY(pos) {
    if (!mirror) { mirror = document.createElement('div'); mirror.className = 'hy-mirror'; document.body.append(mirror); }
    const cs = getComputedStyle(ta);
    for (const p of ['fontFamily', 'fontSize', 'lineHeight', 'letterSpacing', 'padding', 'tabSize', 'boxSizing', 'borderLeftWidth', 'borderRightWidth'])
      mirror.style[p] = cs[p];
    mirror.style.width = `${ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    mirror.textContent = ta.value.slice(0, pos);
    const mark = document.createElement('span'); mark.textContent = '\u200b'; mirror.append(mark);
    return ta.getBoundingClientRect().top + mark.offsetTop;
  }

  // Rebuild around a global caret offset. anchorY keeps that caret at the same screen height.
  function build(caret, anchorY) {
    src = editor.value;
    blocks = splitBlocks(src, (s) => { const t = marked.lexer(s); links = t.links; return t; }) ?? []; // [] = could not split: all raw
    const sig = JSON.stringify(links);
    if (sig !== cacheSig) { cache.clear(); cacheSig = sig; }
    caret = Math.max(0, Math.min(caret, src.length));
    win = blocks.length ? windowFor(src, blocks, caret, getN()) : { a: 0, b: -1, start: 0, end: src.length };
    shift = 0;
    ta.value = src.slice(win.start, win.end);
    ta.setSelectionRange(caret - win.start, caret - win.start);
    fill(top, blocks.slice(0, win.a));
    fill(bottom, blocks.slice(win.b + 1));
    autosize();
    if (anchorY != null) root.scrollTop += caretY(caret - win.start) - anchorY;
    else ensureVisible();
  }

  function ensureVisible() {
    const y = caretY(ta.selectionStart), r = root.getBoundingClientRect(), lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    if (y < r.top + 8) root.scrollTop -= r.top + 8 - y;
    else if (y + lh > r.bottom - 8) root.scrollTop += y + lh - (r.bottom - 8);
  }

  const globalCaret = () => win.start + ta.selectionStart;
  const hasBefore = () => win.a > 0, hasAfter = () => win.b + 1 < blocks.length;
  function rebuildAround(caret, anchorY = caretY(ta.selectionStart)) { build(caret, anchorY); }

  // ---- editing ----
  function commit(text) { editor.value = text; onEdit(); }

  function onInput() {
    const next = src.slice(0, win.start) + ta.value + src.slice(win.end);
    shift += ta.value.length - (win.end - win.start);
    win.end = win.start + ta.value.length;
    // History: one entry per burst of typing.
    if (!burst) { undo.push(cur); if (undo.length > 300) undo.shift(); redo = []; }
    burst = true; clearTimeout(burstTimer); burstTimer = setTimeout(() => { burst = false; }, 600);
    src = next;
    cur = { src, caret: globalCaret() };
    commit(src);
    autosize();
    if (!composing) { ensureVisible(); maybeSlide(); }
  }

  function maybeSlide() {
    if (composing || ta.selectionStart !== ta.selectionEnd) return;
    if (!needsSlide(ta.value, ta.selectionStart, getN(), hasBefore(), hasAfter())) return;
    const before = { start: win.start, end: win.end };
    const y = caretY(ta.selectionStart), caret = globalCaret();
    const probe = splitBlocks(src, (s) => marked.lexer(s));
    if (probe) {
      const w = windowFor(src, probe, caret, getN());
      if (w.start === before.start && w.end === before.end) return; // same window: nothing to do
    }
    rebuildAround(caret, y);
  }

  function restore(state) {
    cur = state; commit(state.src);
    build(state.caret);
    ta.focus();
  }

  // Our own history: the textarea's own is lost whenever the window moves.
  function step(redoing) {
    const from = redoing ? redo : undo, to = redoing ? undo : redo;
    if (from.length) { to.push(cur); burst = false; restore(from.pop()); }
  }
  // The Edit menu's Undo/Redo reach the textarea as these input types.
  ta.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); step(e.inputType === 'historyRedo'); }
  });
  ta.addEventListener('input', onInput);
  ta.addEventListener('compositionstart', () => { composing = true; });
  ta.addEventListener('compositionend', () => { composing = false; ensureVisible(); maybeSlide(); });
  ta.addEventListener('keyup', (e) => { if (!e.isComposing && /^(Arrow|Page|Home|End)/.test(e.key)) { ensureVisible(); maybeSlide(); } });
  ta.addEventListener('mouseup', () => maybeSlide());

  ta.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey); return; }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
    if (mod || e.altKey || e.shiftKey) return;
    const s = ta.selectionStart, collapsed = s === ta.selectionEnd;
    if (!collapsed) return;
    const nl = lineCount(ta.value), at = lineCount(ta.value, s);
    const atStart = s === 0, atEnd = s === ta.value.length;
    const go = (caret) => { e.preventDefault(); rebuildAround(caret); ta.focus(); };
    // Leave the raw window upward / downward.
    if (hasBefore() && ((e.key === 'ArrowUp' && at === 0) || (e.key === 'ArrowLeft' && atStart))) return go(Math.max(0, win.start - 1));
    if (hasAfter() && ((e.key === 'ArrowDown' && at === nl) || (e.key === 'ArrowRight' && atEnd))) return go(win.end);
    if (e.key === 'Backspace' && atStart && hasBefore()) { // join with the line before
      e.preventDefault();
      const p = win.start - 1; commitEdit(src.slice(0, p) + src.slice(p + 1), p);
    } else if (e.key === 'Delete' && atEnd && hasAfter()) {
      e.preventDefault(); commitEdit(src.slice(0, win.end) + src.slice(win.end + 1), win.end);
    }
  });

  function commitEdit(next, caret) {
    if (!burst) { undo.push(cur); redo = []; }
    burst = false;
    cur = { src: next, caret }; commit(next);
    build(caret);
    ta.focus();
  }

  // Clicking rendered text puts the caret in that block (start, or end if you clicked its lower half).
  function wire(frame, isBottom) {
    frame.contentDocument.addEventListener('click', (e) => {
      const el = e.target.closest?.('.blk');
      e.preventDefault();
      if (!el) return;
      const off = isBottom ? shift : 0;
      const s = Number(el.dataset.s) + off, end = Number(el.dataset.e) + off;
      const r = el.getBoundingClientRect(), lower = e.clientY > r.top + r.height / 2;
      const anchor = frame.getBoundingClientRect().top + e.clientY;
      const text = editor.value;
      const caret = lower ? Math.max(s, end - (text[end - 1] === '\n' ? 1 : 0)) : s;
      rebuildAround(caret, anchor);
      ta.focus();
    });
  }

  function mount(frame, isBottom) {
    return new Promise((resolve) => {
      frame.addEventListener('load', () => { wire(frame, isBottom); resolve(); }, { once: true });
      frame.srcdoc = TEMPLATE(getCss());
    });
  }

  new ResizeObserver(() => { if (active) { fit(top); fit(bottom); autosize(); } }).observe(root);

  return {
    get active() { return active; },
    async enter(caret) {
      active = true;
      ready ??= Promise.all([mount(top, false), mount(bottom, true)]);
      await ready;
      if (!active) return;
      undo = []; redo = []; burst = false;
      build(caret);
      cur = { src: editor.value, caret };
      ta.focus();
    },
    // Called when the document is replaced (open, new, pull).
    refresh(caret = 0) { if (!active) return; undo = []; redo = []; build(caret); cur = { src: editor.value, caret }; },
    // Returns the caret to hand back to the plain editor.
    leave() { const c = active ? globalCaret() : 0; active = false; return c; },
    caret: () => globalCaret(),
    focus() { if (active) ta.focus(); },
    setN() { if (active) rebuildAround(globalCaret()); },
  };
}
