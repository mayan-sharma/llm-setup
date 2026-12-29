"""Engine adapters: one class per model family, loaded inside a worker running in that family's runtime (venv).

Each adapter keeps the library's own call as close to untouched as possible: request options are passed straight
through as keyword arguments, so a project gets exactly what it got when it called the library in-process.
Imports happen inside the classes, so a runtime only needs the libraries of the engines it hosts.
"""
import copy
import os


def _models_home():
    home = os.environ.get('MODELS_HOME')
    if not home:
        raise RuntimeError('MODELS_HOME is not set (the shared model store, see llm-setup/models/README.md)')
    return home


def torch_dlls():
    """ctranslate2 (faster-whisper) finds cuBLAS/cuDNN through plain LoadLibrary; torch ships them in its lib/."""
    try:
        import torch
    except ImportError:
        return
    lib = os.path.join(os.path.dirname(torch.__file__), 'lib')
    if os.path.isdir(lib):
        os.environ['PATH'] = lib + os.pathsep + os.environ.get('PATH', '')
        if hasattr(os, 'add_dll_directory'):
            os.add_dll_directory(lib)


def seed_torch(seed):
    if seed is None:
        return
    import torch
    torch.manual_seed(int(seed))          # also seeds every CUDA device


def _unload_torch():
    try:
        import gc
        import torch
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except ImportError:
        pass


class Kokoro:
    """kokoro-onnx, CPU. options -> Kokoro.create(text, **options): voice, speed, lang."""

    def __init__(self, model_id, load):
        from kokoro_onnx import Kokoro as K
        d = os.path.join(_models_home(), 'files', 'kokoro-82m')
        self.k = K(os.path.join(d, 'kokoro-v1.0.onnx'), os.path.join(d, 'voices-v1.0.bin'))

    def speech(self, text, options, seed):
        texts = text if isinstance(text, list) else [text]
        out, sr = [], None
        for t in texts:
            x, sr = self.k.create(t, **options)
            out.append(x)
        return out, sr


class Chatterbox:
    """Resemble Chatterbox (English) or Chatterbox Multilingual. options -> model.generate(text, **options).

    audio_prompt_path (a reference wav to clone) is turned into conditionals once and cached per (file, exaggeration);
    without it the model's built-in voice is used, restored fresh each time so one caller's clone never leaks into the
    next caller's request.
    """

    def __init__(self, model_id, load):
        if model_id == 'chatterbox-multilingual':
            from chatterbox.mtl_tts import ChatterboxMultilingualTTS as C
        else:
            from chatterbox.tts import ChatterboxTTS as C
        self.m = C.from_pretrained(device=load.get('device', 'cuda'))
        self.default = copy.deepcopy(self.m.conds)
        self.key = ('default',)

    def speech(self, text, options, seed):
        opts = dict(options)
        ref = opts.pop('audio_prompt_path', None)
        exag = opts.get('exaggeration', 0.5)
        key = (ref, os.path.getmtime(ref), exag) if ref else ('default',)
        if key != self.key:
            if ref:
                self.m.prepare_conditionals(ref, exaggeration=exag)
            else:
                self.m.conds = copy.deepcopy(self.default)
            self.key = key
        texts = text if isinstance(text, list) else [text]
        out = []
        for t in texts:
            seed_torch(seed)
            wav = self.m.generate(t, **opts)
            out.append(wav.squeeze(0).detach().cpu().numpy())
        return out, self.m.sr


class QwenTTS:
    """Qwen3-TTS. With options.instruct: voice design; with options.ref_audio (+ ref_text): voice clone, the clone
    prompt cached per reference. Other options go straight to generate_voice_design / generate_voice_clone, and a
    list input is generated as one batch, exactly as the library does it."""

    REPOS = {'qwen3-tts-voicedesign': 'Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign',
             'qwen3-tts-base': 'Qwen/Qwen3-TTS-12Hz-1.7B-Base'}

    def __init__(self, model_id, load):
        import torch
        from qwen_tts import Qwen3TTSModel
        kw = dict(device_map=load.get('device', 'cuda:0'), dtype=torch.bfloat16)
        if load.get('attn_implementation'):
            kw['attn_implementation'] = load['attn_implementation']
        self.m = Qwen3TTSModel.from_pretrained(self.REPOS[model_id], **kw)
        self.prompts = {}

    def speech(self, text, options, seed):
        opts = dict(options)
        seed_torch(seed)
        if 'ref_audio' in opts:
            ra, rt = opts.pop('ref_audio'), opts.pop('ref_text', None)
            key = (ra, os.path.getmtime(ra), rt)
            if key not in self.prompts:
                self.prompts[key] = self.m.create_voice_clone_prompt(ref_audio=ra, ref_text=rt)
            prompt = self.prompts[key]
            if isinstance(text, list):
                prompt = prompt * len(text)
            wavs, sr = self.m.generate_voice_clone(text=text, voice_clone_prompt=prompt, **opts)
        else:
            wavs, sr = self.m.generate_voice_design(text=text, **opts)
        return [w for w in wavs], sr


class Whisper:
    """faster-whisper. load: device (cuda), compute_type (float16 on cuda, int8 on cpu), cpu_threads.
    options -> WhisperModel.transcribe(audio, **options)."""

    def __init__(self, model_id, load):
        torch_dlls()
        from faster_whisper import WhisperModel
        device = load.get('device', 'cuda')
        kw = {k: load[k] for k in ('cpu_threads', 'num_workers') if k in load}
        self.m = WhisperModel(model_id[len('whisper-'):], device=device,
                              compute_type=load.get('compute_type', 'float16' if device == 'cuda' else 'int8'), **kw)

    def transcribe(self, audio, options):
        segments, info = self.m.transcribe(audio, **options)
        segs = []
        for s in segments:
            segs.append({'id': s.id, 'start': s.start, 'end': s.end, 'text': s.text,
                         'avg_logprob': s.avg_logprob, 'no_speech_prob': s.no_speech_prob,
                         'compression_ratio': s.compression_ratio, 'temperature': s.temperature,
                         'words': [{'word': w.word, 'start': w.start, 'end': w.end, 'probability': w.probability}
                                   for w in (s.words or [])]})
        return {'language': info.language, 'language_probability': info.language_probability,
                'duration': info.duration, 'segments': segs}


class Clap:
    """LAION CLAP (laion/larger_clap_general), CPU. Audio is 48 kHz mono float32, embedded in 10 s windows whose
    normalised embeddings are averaged (the wayfarer sfxlab recipe); text embeddings are normalised."""

    def __init__(self, model_id, load):
        import torch
        from transformers import ClapModel, ClapProcessor
        torch.set_num_threads(int(load.get('threads', 4)))
        self.torch = torch
        self.m = ClapModel.from_pretrained('laion/larger_clap_general').eval()
        self.p = ClapProcessor.from_pretrained('laion/larger_clap_general')

    def _feat(self, e):
        torch = self.torch
        return e if torch.is_tensor(e) else (e.pooler_output if getattr(e, 'pooler_output', None) is not None else e[0])

    def embed(self, texts, audios):
        torch = self.torch
        out = {'logit_scale': float(self.m.logit_scale_a.exp()) if hasattr(self.m, 'logit_scale_a') else 100.0}
        with torch.no_grad():
            if texts:
                inp = self.p(text=list(texts), return_tensors='pt', padding=True)
                t = self._feat(self.m.get_text_features(**inp))
                out['text'] = (t / t.norm(dim=-1, keepdim=True)).tolist()
            if audios:
                out['audio'] = []
                win = 48000 * 10
                for x in audios:
                    chunks = [x[i:i + win] for i in range(0, max(1, len(x) - win // 2), win)] or [x]
                    chunks = [c for c in chunks if len(c) > 48000 * 2] or [x]
                    inp = self.p(audio=chunks, sampling_rate=48000, return_tensors='pt')
                    e = self._feat(self.m.get_audio_features(**inp))
                    e = e / e.norm(dim=-1, keepdim=True)
                    e = e.mean(0)
                    out['audio'].append((e / e.norm()).tolist())
        return out


ENGINES = {c.__name__: c for c in (Kokoro, Chatterbox, QwenTTS, Whisper, Clap)}
unload = _unload_torch
