# Personal agent environment bootstrap

One version-controlled repository that installs your skills, instructions, and tools into
**every coding-agent harness on a machine** — OpenAI Codex CLI, Claude Code, pi, and any
future harness — from a single `home/` payload. Push a skill from any harness, sync on any
device, use your custom setup everywhere.

Clone this repository, open it in your agent, and say:

> Read AGENTS.md and set up my personal agent environment.

`AGENTS.md` is the canonical operating manual (install model, sync rules, repository
rules); this README is the short human-facing overview.

## Layout

- `home/` — the exact payload installed everywhere: global personal instructions
  (`home/AGENTS.md`), `home/skills/`, Codex config profiles, and the optional
  dependency-free local-LLM MCP server.
- `adapters/<name>.json` — maps the payload into one harness. Adding a harness is one
  JSON file and no code; see `adapters/README.md`.
- `integrations/*.mcp.json` — declarative MCP registrations reconciled per harness.
- `scripts/` — cross-platform installer (`install.mjs` behind `bootstrap.ps1` /
  `bootstrap.sh`), unified CLI (`agents.mjs`), and drift verifier (`verify.mjs`).

Skills and helper tools install once to the shared standard location `~/.agents/`
(override with `$AGENTS_HOME`); harnesses that do not read it yet (Claude Code) also get a
private copy. Authentication, keys, history, sessions, logs, and caches are never
versioned — secrets belong in the OS keychain or environment variables.

## Commands

Install (Windows, then macOS/Linux):

```sh
powershell -ExecutionPolicy Bypass -File scripts/bootstrap.ps1
bash scripts/bootstrap.sh
node scripts/verify.mjs
```

Publish a skill from one machine, pull it on another:

```sh
node scripts/agents.mjs push my-skill --dry-run   # preview, then add --commit --push
node scripts/agents.mjs sync                      # clean checkout, ff-only pull, reinstall
```

`node scripts/agents.mjs targets` shows what a machine will install; `doctor` lints skills
for cross-harness portability and runs on every `push` and `verify`. Re-running install is
safe — differing destination files are first backed up under
`.bootstrap-backups/<timestamp>/`. Restart each affected harness afterward.

## Claude Code skill settings

`adapters/claude.json` sets `skillOverrides` in `~/.claude/settings.json`: the listed skills
run only when typed as `/name`, so Claude does not pick them on its own. Change the list
there; a value changed only in `/skills` is overwritten by the next install.

## Herdr app

`home/herdr-app/` holds personal Herdr desktop app layouts, themes and mods, installed
into the app's folder (`~/.config/herdr-app`) on machines that have it. Edit them live in
the app, then bring the changes back with `node scripts/herdr.mjs capture` (add a name to
start tracking a new layout or mod) and commit; `agents.mjs sync` puts them on the next
machine. The same step installs session resume: Claude Code hooks record which session
each Herdr terminal runs, and a managed block in `~/.zshrc` / `~/.bashrc` reopens it with
`claude --resume` when the terminal comes back as a plain shell after a reboot.

It also installs `/split`: typed in a Claude Code chat inside a Herdr terminal, it copies
the chat into a new terminal of the same space (`claude --resume <id> --fork-session`) and
leaves the original as it is, then shows the copy. `/split <text>` gives the copy a first
prompt, `/split -b` keeps the app on the original, and `/split -w` puts the copy in its
own git worktree, so the two chats do not share files (a worktree starts from the last
commit, without uncommitted changes). A hook takes the
prompt before it reaches the model, so a split costs no turn; the `split` skill is there
because Claude Code rejects a slash command it does not know before hooks run.

## Notes

- Codex profiles: `codex --profile deep-review`, `codex --oss --local-provider lmstudio`.
- The optional local-LLM MCP server installs to `~/.agents/tools/local-llm/server.py` and
  registers into every MCP-capable harness; the `local-llm` skill carries the offload
  policy and configuration. Start the endpoint with `node scripts/local-llm.mjs start`,
  diagnose it with `doctor`.
- Customize by editing `home/` or `adapters/`, committing, and rerunning bootstrap. Never
  edit installed copies; `verify.mjs` reports drift.
- Pin per-machine targets with a git-ignored `targets.local.json`:
  `{ "targets": ["codex", "claude"] }`.
