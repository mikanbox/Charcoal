// Pure logic for the hybrid view (no DOM): split a document into blocks and pick the raw window.

// Front matter: "---" ... "---" at the very top.
export const FM_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

// Blocks cover the whole text with no gaps: [front matter], then marked's top-level tokens.
// `lex` is marked.lexer. Returns null if the pieces do not add up to the source.
export function splitBlocks(src, lex) {
  const blocks = [];
  let pos = 0;
  const fm = src.match(FM_RE);
  if (fm) { blocks.push({ start: 0, end: fm[0].length, front: true }); pos = fm[0].length; }
  for (const token of lex(src.slice(pos))) {
    blocks.push({ start: pos, end: pos + token.raw.length, token });
    pos += token.raw.length;
  }
  return pos === src.length ? blocks : null;
}

export function lineStarts(src) {
  const a = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) a.push(i + 1);
  return a;
}

// Index of the last element of the sorted array `a` that is <= x (0 if none).
function lastLE(a, x) {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (a[mid] <= x) lo = mid; else hi = mid - 1; }
  return lo;
}

export const lineOf = (ls, off) => lastLE(ls, off);

// Raw window: the caret's line +- n lines, widened to whole blocks.
// Returns { a, b, start, end }: blocks a..b (inclusive) are shown raw; a > b means no blocks (empty doc).
export function windowFor(src, blocks, caret, n) {
  if (!blocks.length) return { a: 0, b: -1, start: 0, end: src.length };
  const starts = blocks.map((b) => b.start);
  const ls = lineStarts(src);
  const line = lineOf(ls, Math.min(caret, src.length));
  const loLine = Math.max(0, line - n), hiLine = Math.min(ls.length - 1, line + n);
  const loOff = ls[loLine];
  const hiOff = hiLine + 1 < ls.length ? ls[hiLine + 1] : src.length; // end of that line, newline included
  const a = lastLE(starts, loOff);
  const b = lastLE(starts, Math.max(loOff, hiOff - 1));
  return { a, b, start: blocks[a].start, end: blocks[b].end };
}

// Number of "\n" before offset `pos` in `text` (= zero-based line index) and in total.
export function lineCount(text, pos = text.length) {
  let k = 0;
  for (let i = 0; i < pos; i++) if (text.charCodeAt(i) === 10) k++;
  return k;
}

// Should the window slide? True when the caret is within `margin` lines of a raw edge
// that has more document behind it.
export function needsSlide(text, caretInText, n, hasBefore, hasAfter) {
  const margin = Math.max(1, Math.floor(n / 2));
  const at = lineCount(text, caretInText), total = lineCount(text);
  return (hasBefore && at < margin) || (hasAfter && total - at < margin);
}
