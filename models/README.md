# Shared model store

Every local model weight on this machine lives here, once. Projects load weights from
here and never keep their own copies. The weights are git-ignored; this README is tracked.

## Environment

Set once per machine (user scope), then restart terminals and agents:

| Variable | Value | Read by |
|---|---|---|
| `MODELS_HOME` | this folder | project code, for `gguf/`, `comfy/` and `files/` |
| `HF_HOME` | `$MODELS_HOME/hf` | every Hugging Face library (transformers, hub, faster-whisper, diffusers) |

Windows: `[Environment]::SetEnvironmentVariable('MODELS_HOME', '<path>', 'User')`, and the
same for `HF_HOME`. macOS/Linux: export both in the shell profile.

The old default folders are junctions into this store, so a tool that ignores the variables
still lands here: `~/.cache/huggingface` → `hf/`, `~/.lmstudio/models` → `gguf/`, and Comfy
Desktop's `ComfyUI-Shared/models` → `comfy/`.

## Layout

| Folder | What goes in it | How code finds it |
|---|---|---|
| `hf/` | Anything from the Hugging Face Hub (the HF cache layout) | the repo id, e.g. `from_pretrained("Qwen/...")`, with no `cache_dir`, `local_dir` or `download_root` |
| `gguf/<publisher>/<repo>/` | GGUF files for LM Studio and llama.cpp (LM Studio layout) | LM Studio lists them; llama-server uses `$MODELS_HOME/gguf/<repo>/<file>` |
| `comfy/<kind>/` | ComfyUI weights (`diffusion_models`, `vae`, `loras`, ...) | ComfyUI model search paths |
| `files/<name>/` | Loose weights that aren't on the Hub (kokoro onnx, YuNet, dnsmos) | `$MODELS_HOME/files/<name>/<file>` |
| `engines/<runtime>/` | Venvs the local model server runs models in (`speech`, `qwen-tts`, `kokoro`), plus `engines/logs/` | the model server only; projects call it over HTTP (see `home/model-server/README.md` in llm-setup) |
| `models.json` | Index of every model: path, size, source, which projects use it | read it before downloading |

## Rules

- Check `models.json` (or the folder) before downloading anything. Reuse what is here.
- Download only into this store. Never into a project, a project-local `HF_HOME`, or a tool's
  own cache folder.
- Add or update a `models.json` entry for every download (path, source, size, `used_by`).
  When a project stops using a model, remove it from `used_by`.
- Delete a model only after `used_by` is empty, and ask first.
- Exception: a shipped app installs its own models for its users (Mew keeps its own copies in
  `%LOCALAPPDATA%\Mew Data\models`).
