'use strict';
// git / gh helpers (main process only). Commands run through execFile with fixed argument
// lists and no shell. The renderer never supplies a path, branch name or message.

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');

const execFileP = promisify(execFile);

// GUI apps start with a minimal PATH, so add the Homebrew locations (gh lives there).
// No prompts: a command that wants a password or a choice fails instead of hanging.
const env = () => ({
  ...process.env,
  PATH: ['/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].filter(Boolean).join(':'),
  GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GH_PROMPT_DISABLED: '1',
  GIT_LITERAL_PATHSPECS: '1', // a file name like "*.md" is a name, not a glob
});

async function exec(cmd, args, cwd, timeout = 90_000) {
  try {
    const { stdout } = await execFileP(cmd, args, { cwd, env: env(), timeout, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trimEnd();
  } catch (e) {
    const detail = e.code === 'ENOENT' ? `${cmd} が見つかりません`
      : e.killed ? 'タイムアウトしました'
      : String(e.stderr || e.stdout || e.message || '').trim();
    throw new Error(`${cmd} ${args.slice(0, 2).join(' ')} に失敗しました\n${detail.slice(0, 1500)}`);
  }
}

// Appends what state the repo is left in, so a half-finished publish is understandable.
async function note(text, fn) {
  try { return await fn(); } catch (e) { e.message += `\n\n${text}`; throw e; }
}

const p2 = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) =>
  `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;

// Fast-forward only: never creates a merge commit and never needs an editor.
async function pull(cwd) {
  const out = await exec('git', ['pull', '--ff-only'], cwd);
  const lines = out.split('\n').filter(Boolean);
  const summary = lines.find((l) => /Already up to date|files? changed/i.test(l));
  return (summary ?? lines.at(-1) ?? 'pull しました').trim();
}

async function defaultBranch(top) {
  try { return (await exec('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], top)).replace(/^origin\//, ''); } catch {}
  for (const b of ['main', 'master']) {
    try { await exec('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], top); return b; } catch {}
  }
  throw new Error('デフォルトブランチ（main / master）が見つかりません');
}

// What publishing the open file would do. Throws with a readable message if it cannot.
async function plan(currentPath) {
  const file = await fs.realpath(currentPath);
  const top = await fs.realpath(await exec('git', ['rev-parse', '--show-toplevel'], path.dirname(file)));
  const rel = path.relative(top, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('ファイルが git リポジトリの外にあります');
  await exec('git', ['remote', 'get-url', 'origin'], top);
  const branch = await exec('git', ['symbolic-ref', '--short', 'HEAD'], top); // fails on a detached HEAD
  const base = await defaultBranch(top);
  const st = await exec('git', ['status', '--porcelain', '--', rel], top);
  const state = !st ? 'clean' : /^(\?\?|A)/.test(st) ? 'new' : 'modified';
  const name = path.basename(file);
  const slug = path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'article';
  return {
    file, top, rel, name, branch, base, state,
    message: `${state === 'new' ? 'Add' : 'Update'} ${name}`,
    prBranch: `post/${slug}-${stamp()}`,
  };
}

// Commits only this file, even if other changes are staged.
async function commit(p) {
  await exec('git', ['add', '--', p.rel], p.top);
  await exec('git', ['commit', '-m', p.message, '--', p.rel], p.top);
}

async function pushMain(p) {
  await commit(p);
  await note('commit はローカルに残っています。push だけ失敗しました。', () => exec('git', ['push', 'origin', p.base], p.top));
}

// Branch off the current commit, commit, push, open the PR. Stays on the new branch afterwards.
async function pushPr(p) {
  await exec('gh', ['--version'], p.top); // fail before touching the repo if gh is missing
  await exec('git', ['switch', '-c', p.prBranch], p.top);
  const where = `現在のブランチ: ${p.prBranch}`;
  await note(where, () => commit(p));
  await note(`${where}\ncommit はローカルに残っています。push だけ失敗しました。`, () => exec('git', ['push', '-u', 'origin', p.prBranch], p.top));
  const out = await note(`${where}\nブランチは push 済みです。PR だけ作れませんでした。`, () =>
    exec('gh', ['pr', 'create', '--base', p.base, '--head', p.prBranch, '--title', p.message, '--body', 'Charcoal から作成した記事の PR です。'], p.top));
  const url = out.split('\n').at(-1).trim();
  if (!/^https:\/\/\S+$/.test(url)) throw new Error(`PR の URL を取得できませんでした\n${out.slice(0, 500)}`);
  return url;
}

module.exports = { stamp, pull, plan, pushMain, pushPr };
