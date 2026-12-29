"""Client for the local model server (server.py beside this file). Stdlib only; numpy is used when present.

From any project:

    import os, sys
    sys.path.insert(0, os.path.join(os.environ.get('AGENTS_HOME') or os.path.expanduser('~/.agents'), 'tools', 'model-server'))
    import modelclient as mc

    x, sr = mc.speech('kokoro', 'Hello there', voice='af_heart', speed=1.0, lang='en-us')
    x, sr = mc.speech('chatterbox-multilingual', text, seed=7, language_id='hi', audio_prompt_path=ref, exaggeration=0.5)
    r = mc.transcribe('whisper-large-v3', 'clip.wav', language='en', word_timestamps=True, beam_size=5)
    m, sr, info = mc.music('ace-step-turbo', 'solo bansuri over a tanpura drone', seed=7, duration=20, keyscale='D minor')
    e = mc.embed('clap', texts=['rain on a tin roof'], audio=[x48k])

Keyword arguments go straight to the library call (Kokoro.create, model.generate, WhisperModel.transcribe, ...).
`load=` picks how the model is loaded, e.g. load={'device': 'cpu'}. The server is started on first use.
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

URL = os.environ.get('MODEL_SERVER_URL') or f"http://127.0.0.1:{os.environ.get('MODEL_SERVER_PORT', '8790')}"
SERVER = Path(__file__).resolve().parent / 'server.py'


class ModelServerError(RuntimeError):
    pass


def _health(timeout=1.0):
    try:
        with urllib.request.urlopen(URL + '/health', timeout=timeout) as r:
            return json.loads(r.read())
    except OSError:
        return None


def ensure(wait=25.0):
    """Start the server if it is not answering. Returns its /health."""
    h = _health()
    if h:
        return h
    subprocess.run([sys.executable, str(SERVER), 'start'], check=False, stdout=subprocess.DEVNULL,
                   timeout=wait + 5)
    end = time.time() + wait
    while time.time() < end:
        h = _health()
        if h:
            return h
        time.sleep(0.3)
    raise ModelServerError(f'model server is not answering at {URL} (log: $MODELS_HOME/engines/logs/server.log)')


def _post(path, body):
    ensure()
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=None) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as exc:
        try:
            msg = json.loads(exc.read()).get('error')
        except Exception:  # noqa: BLE001
            msg = str(exc)
        raise ModelServerError(f'{path}: {msg}') from None


def _dec(s):
    raw = base64.b64decode(s)
    try:
        import numpy as np
        return np.frombuffer(raw, dtype='<f4').copy()
    except ImportError:
        import array
        a = array.array('f')
        a.frombytes(raw)
        if sys.byteorder != 'little':
            a.byteswap()
        return a


def _enc(x):
    try:
        import numpy as np
        return base64.b64encode(np.ascontiguousarray(np.asarray(x, dtype=np.float32).reshape(-1), dtype='<f4').tobytes()).decode()
    except ImportError:
        import array
        a = array.array('f', x)
        if sys.byteorder != 'little':
            a.byteswap()
        return base64.b64encode(a.tobytes()).decode()


def speech(model, text, *, seed=None, load=None, **options):
    """-> (samples, sample_rate); a list of texts gives (list of samples, sample_rate). Samples are float32."""
    r = _post('/v1/audio/speech', {'model': model, 'input': text, 'seed': seed, 'load': load or {}, 'options': options})
    wavs = [_dec(a) for a in r['audio']]
    return (wavs if isinstance(text, list) else wavs[0]), r['sample_rate']


def music(model, caption='', *, seed=None, load=None, **options):
    """-> (samples, sample_rate, info). Samples are float32, shaped (frames, channels) when numpy is present, or None
    for task_type='understand'. info: seed, metadata and audio_codes of the language model, time.
    Options are ACE-Step's GenerationParams (see engines.AceStep): lyrics, bpm, keyscale, timesignature, duration,
    task_type, src_audio, reference_audio, audio_cover_strength, cover_noise_strength, thinking, ..."""
    for k in ('src_audio', 'reference_audio'):
        if options.get(k):
            options[k] = str(Path(options[k]).resolve())
    r = _post('/v1/audio/music', {'model': model, 'seed': seed, 'load': load or {},
                                  'options': dict(options, caption=caption)})
    x = _dec(r['audio']) if r.get('audio') else None
    if x is not None and hasattr(x, 'reshape'):
        x = x.reshape(-1, r['channels'])
    return x, r['sample_rate'], r['info']


def transcribe(model, audio, *, load=None, **options):
    """audio: a file path (decoded by the engine) or 16 kHz mono float32 samples.
    -> {language, language_probability, duration, segments: [{start, end, text, words: [{word, start, end, probability}]}]}"""
    body = {'model': model, 'load': load or {}, 'options': options}
    if isinstance(audio, (str, os.PathLike)):
        body['file'] = str(Path(audio).resolve())
    else:
        body['audio'] = _enc(audio)
    return _post('/v1/audio/transcriptions', body)


def embed(model, texts=None, audio=None, *, load=None):
    """texts: strings; audio: 48 kHz mono float32 arrays (clap). -> {text: [[...]], audio: [[...]], logit_scale}"""
    return _post('/v1/embeddings', {'model': model, 'input': list(texts or []),
                                    'audio': [_enc(a) for a in (audio or [])], 'load': load or {}})


def unload(model=None):
    """Free one model (or all) now instead of waiting for the idle timeout."""
    return _post('/v1/unload', {'model': model})
