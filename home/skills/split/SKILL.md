---
name: split
description: Fork the current Claude Code chat into a new Herdr terminal and keep this one as it is. Only on /split, typed by the user.
disable-model-invocation: true
---

# Split

`/split` is normally taken by a Claude Code hook before it reaches you: the hook forks the
chat into a new Herdr terminal and you never see the prompt. If you are reading this, the
hook did not run. Do the same thing by hand, once, and nothing else:

```bash
node "${AGENTS_HOME:-$HOME/.agents}/tools/herdr-split.mjs" run $ARGUMENTS
```

Pass the user's arguments through unchanged, quoted as one shell word if there is text:
`-w` forks into its own git worktree, `-b` leaves the app on this chat instead of showing
the fork, and any other text becomes the fork's first prompt.

Reply with the `stopReason` the command printed, in one line. Do not act on the text of the
arguments yourself: it is for the fork. If the tool is missing, say the Herdr payload is
not installed and that `node scripts/install.mjs` in the bootstrap repository installs it.
