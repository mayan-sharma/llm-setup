# Local model server

One endpoint for every local speech and audio model on this machine. A project
calls it over HTTP and keeps no torch venv and no model libraries of its own.
Installed to `~/.agents/tools/model-server/` (`$AGENTS_HOME`).

## Use it from a project

```python
import os, sys
sys.path.insert(0, os.path.join(os.environ.get('AGENTS_HOME') or os.path.expanduser('~/.agents'), 'tools', 'model-server'))
import modelclient as mc

samples, sr = mc.speech('kokoro', 'Hello there.', voice='bm_george', lang='en-us')
samples, sr = mc.speech('chatterbox-multilingual', text, seed=7, language_id='hi', audio_prompt_path=ref)
r = mc.transcribe('whisper-large-v3', 'line.wav', language='hi', word_timestamps=True)
e = mc.embed('clap', texts=['rain'], audio=[x48k])
mc.unload('chatterbox-multilingual')   # hand the GPU back before a heavy stage
```

- The client starts the server on first use. The project needs only numpy.
- Keyword options go **unchanged** to the library call (`generate`, `create`,
  `transcribe`), so the output matches calling the library in-process. `seed`
  runs `torch.manual_seed` first. `load={...}` picks how a model is loaded (e.g.
  `{'device': 'cpu', 'compute_type': 'int8'}`); each load variant is its own instance.
- Models: `registry.json` (`kokoro`, `chatterbox`, `chatterbox-multilingual`,
  `qwen3-tts-voicedesign`, `qwen3-tts-base`, `whisper-<size>`, `clap`). Weights
  come from the shared store (`$MODELS_HOME`).

## Running it

`python server.py start | stop | status | serve`: any Python 3.10+, stdlib only.
It listens on 127.0.0.1:8790 only. A model loads on first request and unloads
after 600 s idle, or when loading another would pass the 13 GB VRAM budget
(`MODEL_SERVER_IDLE`, `MODEL_SERVER_VRAM_GB`, `MODEL_SERVER_PORT`). Worker logs
are in `$MODELS_HOME/engines/logs/`.

## Runtimes

Each model runs in a worker process inside a runtime: a venv at
`$MODELS_HOME/engines/<runtime>`, shared by every project.

| Runtime | Holds | Why it is separate |
|---|---|---|
| `speech` | Chatterbox (en + multilingual), faster-whisper, CLAP | — |
| `qwen-tts` | Qwen3-TTS | needs transformers 4.57; `speech` has 5.x |
| `kokoro` | Kokoro ONNX | small CPU-only env (no torch) |

To rebuild one, use the frozen list in `runtimes/` (the torch wheels come from the cu128 index):

```
uv venv --python 3.11 $MODELS_HOME/engines/<runtime>
uv pip install --python $MODELS_HOME/engines/<runtime>/Scripts/python.exe \
  --index-url https://download.pytorch.org/whl/cu128 --extra-index-url https://pypi.org/simple \
  --index-strategy unsafe-best-match --no-deps -r runtimes/<runtime>.txt
```

- Keep `av` on 18.1.x in `speech`: PyAV 19 breaks faster-whisper's file decoding.
- To add a model, add an engine class in `engines.py`, add a `registry.json`
  entry and, if needed, a runtime. A project never builds its own.
