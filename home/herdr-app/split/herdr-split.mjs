#!/usr/bin/env node
// /split: fork the current Claude Code chat into a new Herdr terminal.
//
// Runs as a Claude Code UserPromptSubmit hook (hook JSON on stdin). A prompt
// that is `/split` is taken here and never reaches the model: the chat as it
// stands is copied to a new session (`claude --resume <id> --fork-session`) in
// a new terminal of the same Herdr space, and the original stays as it is.
//
//   /split               fork the chat and show the fork
//   /split <text>        fork it and give the fork <text> as its first prompt
//   /split -w [<text>]   fork it into its own git worktree, so the two chats
//                        do not share files
//   /split -b [<text>]   fork it in the background: the app stays on this chat
//
// Any other prompt passes through untouched. Claude Code rejects a slash command
// it does not know before any hook runs, so the `split` skill exists to make the
// name known; this hook then takes the prompt before the skill reaches the model.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMAND = /^\/split(?:\s+([\s\S]*))?$/;

const hc = (...args) =>
  execFileSync('hc', args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] });

// Take the prompt: it is not sent to the model, and the line is shown instead.
// `continue: false` rather than `decision: "block"`, which would put `/split`
// back in the input box, one Enter away from a second fork.
const answer = stopReason => console.log(JSON.stringify({ continue: false, stopReason, suppressOutput: true }));

// Show the fork in the Herdr app. The app takes a moment to adopt a new
// terminal, so ask a few times; without the app the fork is simply not shown.
function show(address) {
  for (let tries = 0; tries < 10; tries++) {
    try {
      execFileSync('herdr-app', ['do', 'pane.focus', '--terminal', address], { timeout: 3000, stdio: 'ignore' });
      return;
    } catch (error) {
      if (error.code === 'ENOENT') return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

function split(data, rest) {
  const session = data.session_id;
  if (typeof session !== 'string' || !UUID.test(session)) return answer('split: no session id to fork.');
  const here = process.env.HC_TERMINAL_ID;
  if (!here) return answer('split: not in a Herdr terminal. Run: claude --resume ' + session + ' --fork-session');

  // Leading flags, in any order; the rest is the fork's first prompt.
  const flags = new Set();
  let prompt = rest;
  for (let flag; (flag = prompt.match(/^-([wb])(?:\s+|$)/)); prompt = prompt.slice(flag[0].length)) flags.add(flag[1]);
  const worktree = flags.has('w');
  const claude = ['--resume', session, '--fork-session', ...(worktree ? ['--worktree'] : []), ...(prompt ? [prompt] : [])];

  // In a shell, like the app's own terminals: leaving the fork leaves a prompt.
  const shell = process.platform === 'win32' ? null : process.env.SHELL;
  const argv = shell
    ? [shell, '-l', '-c', 'claude "$@"; exec "$0" -l', shell, ...claude]
    : ['claude', ...claude];

  const space = JSON.parse(hc('get', here, '--json')).labels?.['herdr.space'];
  const made = JSON.parse(hc('run', '--bg', '--json', '--no-parent', '--no-notify', '--keep',
    '--cwd', data.cwd || process.cwd(), ...(space ? ['--label', `herdr.space=${space}`] : []), '--', ...argv));
  if (!flags.has('b')) show(made.address);
  answer(`Split into ${made.address}${worktree ? ' (own worktree)' : ''}. This chat is unchanged.`);
}

// `run [-w] [text]`: the same from a shell or a tool call, for when the hook is
// not installed and `/split` reached the model as the skill instead.
const [mode, ...words] = process.argv.slice(2);
if (mode === 'run') {
  try { split({ session_id: process.env.CLAUDE_CODE_SESSION_ID, cwd: process.cwd() }, words.join(' ').trim()); }
  catch (error) { answer(`split failed: ${String(error.stderr || error.message).trim().split('\n')[0]}`); }
} else {
  let data = {};
  try { data = JSON.parse(readFileSync(0, 'utf8')); } catch { /* not a hook call */ }
  const match = typeof data.prompt === 'string' && data.prompt.trim().match(COMMAND);
  if (match) {
    try { split(data, (match[1] ?? '').trim()); }
    catch (error) { answer(`split failed: ${String(error.stderr || error.message).trim().split('\n')[0]}`); }
  }
}
