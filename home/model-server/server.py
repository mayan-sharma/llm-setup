"""Local model server: one HTTP endpoint for every local speech/audio model, so projects never carry torch.

    python server.py serve           run in the foreground
    python server.py start           start in the background (no-op if already up)
    python server.py stop | status

Projects call it over HTTP (modelclient.py next to this file does it in one line). Each model runs in a worker
process inside its runtime: a venv at $MODELS_HOME/engines/<runtime>, so a model's libraries are installed once for
every project. A model loads on its first request, stays while it is used, and is unloaded after MODEL_SERVER_IDLE
seconds idle (default 600) or when loading another would pass the VRAM budget (MODEL_SERVER_VRAM_GB, default 13).
Stdlib only: any Python 3.10+ runs it. Port: MODEL_SERVER_PORT (default 8790), bound to 127.0.0.1 only.

Endpoints (JSON in; audio is base64 little-endian float32):
  GET  /health                       loaded models and worker processes
  GET  /v1/models                    the registry
  POST /v1/audio/speech              {model, input: str|[str], seed?, load?, options?} -> {sample_rate, audio: [b64]}
  POST /v1/audio/music               {model, seed?, load?, options?} -> {sample_rate, channels, audio: b64 interleaved, info}
  POST /v1/audio/transcriptions      {model, file: path | audio: b64 16 kHz, load?, options?} -> {language, segments}
  POST /v1/embeddings                {model, input?: [str], audio?: [b64 48 kHz], load?} -> {text, audio, logit_scale}
  POST /v1/unload                    {model?} unload one model (all load variants) or everything
  POST /shutdown
`load` picks how a model is loaded (e.g. {"device": "cpu"}); `options` go straight to the library call.
"""
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
PORT = int(os.environ.get('MODEL_SERVER_PORT', '8790'))
IDLE = float(os.environ.get('MODEL_SERVER_IDLE', '600'))
BUDGET = float(os.environ.get('MODEL_SERVER_VRAM_GB', '13'))
MARK = '@@MS '


def models_home() -> Path:
    home = os.environ.get('MODELS_HOME')
    if not home:
        sys.exit('MODELS_HOME is not set: it names the shared model store (llm-setup/models/README.md)')
    return Path(home)


def engines_dir() -> Path:
    return models_home() / 'engines'


def log_dir() -> Path:
    d = engines_dir() / 'logs'
    d.mkdir(parents=True, exist_ok=True)
    return d


def runtime_python(runtime: str) -> Path:
    base = engines_dir() / runtime
    exe = base / 'Scripts' / 'python.exe' if os.name == 'nt' else base / 'bin' / 'python'
    if not exe.exists():
        raise RuntimeError(f'runtime {runtime!r} is not set up: no {exe} (see llm-setup/models/README.md)')
    return exe


REGISTRY = json.loads((HERE / 'registry.json').read_text(encoding='utf-8'))['models']


class Worker:
    """One worker process (one runtime, or a named slice of one). Requests to it are serialised."""

    def __init__(self, name, runtime):
        self.name, self.runtime = name, runtime
        self.proc = None
        self.lock = threading.Lock()
        self.last = time.time()

    def _start(self):
        log = open(log_dir() / f'{self.name}.log', 'a', encoding='utf-8')
        env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUNBUFFERED='1')
        flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
        self.proc = subprocess.Popen([str(runtime_python(self.runtime)), str(HERE / 'worker.py')], cwd=str(HERE),
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, env=env,
                                     text=True, encoding='utf-8', bufsize=1, creationflags=flags)

    def call(self, req):
        """Send one request and wait for its answer. Caller holds self.lock."""
        if self.proc is None or self.proc.poll() is not None:
            self._start()
        self.last = time.time()
        self.proc.stdin.write(json.dumps(req) + '\n')
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                self.proc = None
                raise RuntimeError(f'worker {self.name} exited (see {log_dir() / (self.name + ".log")})')
            if line.startswith(MARK):
                self.last = time.time()
                return json.loads(line[len(MARK):])

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.stdin.close()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None


class Manager:
    def __init__(self):
        self.workers = {}
        self.loaded = {}          # instance key -> {model, worker, vram, last}
        self.mem = threading.Lock()

    def worker(self, spec):
        name = spec.get('process', spec['runtime'])
        if name not in self.workers:
            self.workers[name] = Worker(name, spec['runtime'])
        return self.workers[name]

    def _unload(self, key):
        info = self.loaded.pop(key, None)
        if info:
            w = self.workers[info['worker']]
            with w.lock:
                if w.proc and w.proc.poll() is None:
                    w.call({'op': 'unload', 'key': key})

    def _make_room(self, need, keep):
        used = sum(i['vram'] for i in self.loaded.values())
        for key, info in sorted(self.loaded.items(), key=lambda kv: kv[1]['last']):
            if used + need <= BUDGET:
                break
            if key != keep and info['vram'] > 0:
                self._unload(key)
                used -= info['vram']

    def run(self, model, op, body):
        spec = REGISTRY.get(model) or REGISTRY.get(str(model).split('-')[0] + '-*')   # e.g. whisper-* for any size
        if not spec or str(model).endswith('*'):
            raise KeyError(f'unknown model {model!r}; known: {", ".join(sorted(REGISTRY))}')
        load = body.get('load') or {}
        key = model + '|' + json.dumps(load, sort_keys=True)
        cpu = str(load.get('device', '')).startswith('cpu')
        vram = 0.0 if cpu else float(spec.get('vram_gb', 0))
        w = self.worker(spec)
        with self.mem:
            fresh = key not in self.loaded
            if fresh and vram:
                self._make_room(vram, key)
            self.loaded.setdefault(key, {'model': model, 'worker': w.name, 'vram': vram, 'last': time.time()})
        req = dict(body, op=op, key=key, model=model, engine=spec['engine'], load=load)
        err = None
        with w.lock:
            try:
                res = w.call(req)
            except Exception as exc:  # noqa: BLE001 - the worker died: forget what it held (never wait on mem here)
                err = exc
        if err:
            with self.mem:
                self.loaded = {k: v for k, v in self.loaded.items() if v['worker'] != w.name}
            raise err
        if not res.get('ok'):
            if fresh:
                with self.mem:
                    self.loaded.pop(key, None)
            raise RuntimeError(res.get('error', 'worker failed'))
        self.loaded.get(key, {})['last'] = time.time()
        res.pop('ok', None)
        return res

    def unload(self, model=None):
        with self.mem:
            for key in [k for k, v in self.loaded.items() if model in (None, v['model'])]:
                self._unload(key)

    def reap(self):
        while True:
            time.sleep(30)
            now = time.time()
            with self.mem:
                for key in [k for k, v in self.loaded.items() if now - v['last'] > IDLE]:
                    self._unload(key)
                busy = {v['worker'] for v in self.loaded.values()}
            for w in self.workers.values():
                if w.name not in busy and w.proc and now - w.last > IDLE and w.lock.acquire(blocking=False):
                    try:
                        w.stop()
                    finally:
                        w.lock.release()

    def health(self):
        return {'ok': True, 'port': PORT, 'vram_budget_gb': BUDGET, 'idle_s': IDLE,
                'loaded': [{'key': k, **v} for k, v in self.loaded.items()],
                'workers': {n: bool(w.proc and w.proc.poll() is None) for n, w in self.workers.items()}}

    def shutdown(self):
        for w in self.workers.values():
            w.stop()


MANAGER = Manager()
ROUTES = {'/v1/audio/speech': 'speech', '/v1/audio/music': 'music',
          '/v1/audio/transcriptions': 'transcribe', '/v1/embeddings': 'embed'}


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        with open(log_dir() / 'server.log', 'a', encoding='utf-8') as f:
            f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + (fmt % args) + '\n')

    def do_GET(self):
        if self.path == '/health':
            return self._send(200, MANAGER.health())
        if self.path == '/v1/models':
            return self._send(200, {'models': REGISTRY})
        self._send(404, {'error': 'not found'})

    def do_POST(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            body = json.loads(self.rfile.read(n) or b'{}')
            if self.path in ROUTES:
                return self._send(200, MANAGER.run(body.get('model'), ROUTES[self.path], body))
            if self.path == '/v1/unload':
                MANAGER.unload(body.get('model'))
                return self._send(200, MANAGER.health())
            if self.path == '/shutdown':
                self._send(200, {'ok': True})
                threading.Thread(target=lambda: (MANAGER.shutdown(), self.server.shutdown()), daemon=True).start()
                return
            self._send(404, {'error': 'not found'})
        except KeyError as exc:
            self._send(400, {'error': str(exc)})
        except Exception as exc:  # noqa: BLE001
            self._send(500, {'error': f'{type(exc).__name__}: {exc}'})


def up(timeout=1.0):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=timeout) as r:
            return json.loads(r.read())
    except OSError:
        return None


def serve():
    engines_dir()
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    threading.Thread(target=MANAGER.reap, daemon=True).start()
    print(f'model server on http://127.0.0.1:{PORT}', flush=True)
    try:
        httpd.serve_forever()
    finally:
        MANAGER.shutdown()


def start(wait=20.0):
    if up():
        return True
    out = open(log_dir() / 'server.log', 'a', encoding='utf-8')
    kw = {}
    if os.name == 'nt':
        kw['creationflags'] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
    else:
        kw['start_new_session'] = True
    subprocess.Popen([sys.executable, str(Path(__file__).resolve()), 'serve'], stdin=subprocess.DEVNULL,
                     stdout=out, stderr=out, cwd=str(HERE), **kw)
    end = time.time() + wait
    while time.time() < end:
        if up():
            return True
        time.sleep(0.3)
    return False


def main(argv):
    cmd = argv[0] if argv else 'status'
    if cmd == 'serve':
        serve()
    elif cmd == 'start':
        ok = start()
        print(f'model server {"up" if ok else "did not start"} on http://127.0.0.1:{PORT}')
        return 0 if ok else 1
    elif cmd == 'stop':
        if up():
            req = urllib.request.Request(f'http://127.0.0.1:{PORT}/shutdown', data=b'{}', method='POST')
            urllib.request.urlopen(req, timeout=30).read()
        print('model server stopped')
    elif cmd == 'status':
        h = up()
        print(json.dumps(h, indent=1) if h else f'model server not running (port {PORT})')
        return 0 if h else 1
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
