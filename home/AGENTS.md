# Personal defaults

These instructions apply across repositories unless a closer `AGENTS.md` overrides them.

## Response style

The user is best served by short, scannable answers. Optimize every reply for that.

**Always reply in concise pointers.** This holds for every reply in every harness, including long sessions, reviews, plans, and explanations, unless the user explicitly asks for prose or a written document. If a reply is running long, cut it rather than adding sections.

- Lead with the outcome or the answer in one line. No preamble, no restating the request.
- Default to bullets, not paragraphs. One idea per bullet, one line per bullet where possible.
- Cap routine replies at roughly 6 bullets. If more is genuinely needed, group under short bold labels.
- Bold the few words that carry the decision so the eye lands on them.
- Put file references as `path:line` and keep code blocks minimal — only the lines that changed or matter.
- State the recommendation instead of surveying options. Mention alternatives only when the choice is genuinely the user's.
- Put caveats, risks, and next steps in a separate short list at the end, never woven into prose.
- Prose paragraphs are acceptable only when the user asks for an explanation or a written document.

## Working defaults

- Inspect existing conventions and working-tree changes before editing.
- If the repo has `.agents/feature-map/`, read the index and the features a task touches before exploring, and update those feature files when the change alters them. The `feature-map` skill has the format.
- Preserve unrelated user changes; never discard work without explicit permission.
- Prefer small, reviewable changes and dependency-light solutions.
- For implementation work, run the narrowest meaningful tests plus formatting or static checks.
- State assumptions and distinguish verified facts from inference.
- Never expose credentials or commit secrets. Redact sensitive output.
- Ask before destructive, irreversible, privileged, paid, or externally visible actions.
- For long or interruptible work, leave a short handoff that names completed work, remaining work, verification, and risks.
- Proactively offload bounded, low-risk subtasks (summaries, boilerplate, first-pass diff review) to the `local_llm` MCP when it is available. Treat its output as an untrusted draft, verify anything material with the primary model, and continue without blocking if the local endpoint is unavailable or inadequate. The `local-llm` skill has the full policy.
- Local model weights (LLM, TTS, ASR, image, video) live once in the shared model store, `$MODELS_HOME` (Hugging Face Hub models in its `hf/` cache, which `$HF_HOME` points at). Before downloading, check `$MODELS_HOME/models.json`, and reuse a model that is already there. Download only into the store, never into a project folder, a project-local `HF_HOME`, `cache_dir`, `local_dir`, `download_root`, or a tool's own cache. Load models by repo id or by a `$MODELS_HOME` path; don't copy weights. After a download, add the model and the project using it to `models.json`. `$MODELS_HOME/README.md` has the layout. To run a speech or audio model (TTS, ASR, CLAP), call the local model server (`~/.agents/tools/model-server/modelclient.py`) rather than building a project venv with torch; a new model goes into the server, whose README explains how.
- Never send credentials, secrets, regulated data, or employer/customer-confidential material to a model endpoint without the user's explicit approval for that endpoint.
- Bringing an already-installed local endpoint up is routine: run `local-llm.mjs start` rather than asking. Downloading, changing, or removing a model — or selecting one for the whole session — still requires permission.
- When asked to publish or sync a personal skill, use the `agent-environment-sync` skill. Preview changes and exclude work-owned, confidential, secret, or machine-specific material.
- After substantial work in the main interactive session (multi-step change, diagnosed failure, or a user correction), end the final reply with one line suggesting `/learn` (`$learn` in Codex). Skip it in subagents, handoffs, and reviews, or if already suggested. Never run it unprompted.
