"""Model-server worker: runs inside one runtime (venv) and hosts its models for server.py.

One JSON request per stdin line; each answer is ONE stdout line prefixed "@@MS ". Anything a library prints goes to
stderr (the worker's log). Models load on first use and stay until server.py sends "unload".

Requests: {"op": "speech"|"music"|"transcribe"|"embed"|"unload"|"ping", "key": instance key, "model": id, "engine": class,
           "load": {...}, ...}. Audio travels as base64 little-endian float32.
"""
import base64
import json
import sys
import traceback

import engines

MARK = '@@MS '
_inst = {}


def f32_out(x):
    import numpy as np
    return base64.b64encode(np.ascontiguousarray(np.asarray(x, dtype=np.float32).reshape(-1), dtype='<f4').tobytes()).decode()


def f32_in(s):
    import numpy as np
    return np.frombuffer(base64.b64decode(s), dtype='<f4').copy()


def instance(req):
    key = req['key']
    if key not in _inst:
        _inst[key] = engines.ENGINES[req['engine']](req['model'], req.get('load') or {})
    return _inst[key]


def handle(req):
    op = req.get('op')
    if op == 'ping':
        return {'ok': True, 'loaded': sorted(_inst)}
    if op == 'unload':
        _inst.pop(req['key'], None)
        engines.unload()
        return {'ok': True, 'loaded': sorted(_inst)}
    m = instance(req)
    if op == 'speech':
        wavs, sr = m.speech(req['input'], req.get('options') or {}, req.get('seed'))
        return {'ok': True, 'sample_rate': int(sr), 'audio': [f32_out(w) for w in wavs]}
    if op == 'transcribe':
        audio = req['file'] if req.get('file') else f32_in(req['audio'])
        return {'ok': True, **m.transcribe(audio, req.get('options') or {})}
    if op == 'music':
        wav, sr, info = m.music(req.get('options') or {}, req.get('seed'))
        audio = {'audio': f32_out(wav), 'channels': int(wav.shape[1])} if wav is not None else {'audio': None}
        return {'ok': True, 'sample_rate': int(sr), **audio, 'info': info}
    if op == 'embed':
        audios = [f32_in(a) for a in (req.get('audio') or [])]
        return {'ok': True, **m.embed(req.get('input') or [], audios)}
    return {'ok': False, 'error': f'unknown op {op!r}'}


def main():
    out = sys.stdout
    sys.stdout = sys.stderr            # libraries print; only answers go to the real stdout
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            res = handle(json.loads(line))
        except Exception as exc:  # noqa: BLE001 - one bad request is one answer
            traceback.print_exc()
            res = {'ok': False, 'error': f'{type(exc).__name__}: {exc}'}
        out.write(MARK + json.dumps(res) + '\n')
        out.flush()


if __name__ == '__main__':
    main()
