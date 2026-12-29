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
m, sr, info = mc.music('ace-step-xl-turbo', 'solo bansuri over a tanpura drone', seed=7, duration=20, keyscale='D minor')
mc.unload('chatterbox-multilingual')   # hand the GPU back before a heavy stage
```

- The client starts the server on first use. The project needs only numpy.
- Keyword options go **unchanged** to the library call (`generate`, `create`,
  `transcribe`, ACE-Step's `GenerationParams`), so the output matches calling the library in-process. `seed`
  runs `torch.manual_seed` first. `load={...}` picks how a model is loaded (e.g.
  `{'device': 'cpu', 'compute_type': 'int8'}`); each load variant is its own instance.
- Models: `registry.json` (`kokoro`, `chatterbox`, `chatterbox-multilingual`, `chatterbox-hindi`,
  `qwen3-tts-voicedesign`, `qwen3-tts-base`, `whisper-<size>`, `phones-espeak`, `clap`,
  `ace-step-turbo`, `ace-step-xl-turbo`). Weights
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
| `speech` | Chatterbox (en, multilingual, Hindi), faster-whisper, CLAP, espeak phone model | — |
| `qwen-tts` | Qwen3-TTS | needs transformers 4.57; `speech` has 5.x |
| `kokoro` | Kokoro ONNX | small CPU-only env (no torch) |
| `ace-step` | ACE-Step 1.5 (music) | Python 3.12, transformers 4.57, its own list of audio libraries |

To rebuild one, use the frozen list in `runtimes/` (the torch wheels come from the cu128 index):

```
uv venv --python 3.11 $MODELS_HOME/engines/<runtime>
uv pip install --python $MODELS_HOME/engines/<runtime>/Scripts/python.exe \
  --index-url https://download.pytorch.org/whl/cu128 --extra-index-url https://pypi.org/simple \
  --index-strategy unsafe-best-match --no-deps -r runtimes/<runtime>.txt
```

- `ace-step` needs `--python 3.12` in the first line; the library itself comes from its git commit (see the list).
- Keep `av` on 18.1.x in `speech`: PyAV 19 breaks faster-whisper's file decoding.
- To add a model, add an engine class in `engines.py`, add a `registry.json`
  entry and, if needed, a runtime. A project never builds its own.

## Hindi speech in batches, and phone timing

- `chatterbox-hindi` = Chatterbox Multilingual V3 tuned for Hindi (MIT), with its own batched sampler: give `mc.speech` a
  list of texts and every option as one value or as a list per text; 16 rows go through together. Options:
  `audio_prompt_path` (whose voice), `style_prompt_path` (another clip for how it is said), `exaggeration`, `cfg_weight`,
  `temperature`, `repetition_penalty`, `max_seconds`, and `convert=<wav>` to re-voice a recording. 6 GB; a batch of 16 short
  lines takes about 40 s. `load={'weights': 'v2'}` runs the older multilingual weights the same way.
  `mc.embed('chatterbox-hindi', audio=[x16k])` gives speaker embeddings.
- `mc.transcribe('phones-espeak', x16k)` returns, every 10 ms, how likely each espeak phone is (`logp`, base64 float16;
  `phones`, `blank`, `hop`, `first`), to align a known text for lip-sync. CPU, or `load={'device': 'cuda'}`.
- Qwen3-TTS: keep a batch under about 600 new tokens in all (12.5 tokens are one second); 15 takes of 13 s filled the card.
- `severed-studio/tools/voice` is the full tool on top (many takes, measuring, ranking, timing, voice effects).

## Music (ACE-Step 1.5, MIT)

`mc.music(model, caption, seed=, lyrics=, bpm=, keyscale=, duration=, task_type=, src_audio=, ...)` returns 48 kHz stereo.

- `ace-step-xl-turbo` (5B, 11 GB on the card) sounds best; `ace-step-turbo` (2B, 5 GB) also has the language model that
  plans songs (`thinking=True`) and listens (`task_type='understand'`). Neither fits beside another big model: unload
  what is there first, and unload it again when done. A take of 20 s needs about 8 s; loading needs 40 s, minutes when RAM is short.
- To have a composed melody performed: `task_type='cover-nofsq', src_audio=guide.wav, audio_cover_strength=0.88,
  cover_noise_strength=0`, several seeds. About half of the takes are new performances that keep the tune, the others stay
  close to the guide's own sound. Any noise copies that sound; strength under 0.8 loses the tune (it moves in eighths).
- Songs: `lyrics` with `[Verse]` and `[Chorus]`, `vocal_language='hi'`, `thinking=True` on `ace-step-turbo`. Of 35 sung
  Hindi words Whisper understood 33 in the best of 18 takes, 27 in the middle one: make several and check the words.
- One passage again: `task_type='repaint', src_audio=take.wav, repainting_start=12.8, repainting_end=16.4,
  chunk_mask_mode='explicit', repaint_wav_crossfade_sec=.03`, full lyrics. The rest stays bit for bit the same; good for a
  badly sung line, but it does not keep a composed tune inside the passage.
- With `ace-step-xl-turbo` loaded, the machine's committed memory grows by about 20 GB. Check that much is free: another
  program's allocation may fail otherwise.
- `severed-studio/tools/music` is the full tool on top (guides, many takes, measuring, ranking, finishing).
