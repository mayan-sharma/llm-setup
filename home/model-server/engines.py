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


class ChatterboxTakes:
    """Chatterbox Multilingual V3 tuned for Hindi (ResembleAI/Chatterbox-Multilingual-hi), many takes in one batch.

    The network is the one `chatterbox-multilingual` runs, with other weights. The library samples one take at a time;
    here a list input is one batch, so sixteen takes of a line cost little more than one. As upstream does for V3: no
    alignment analyser, repetition penalty 1.2, and the audio of the last speech token (noise) is dropped.
    load={'weights': 'v2'} runs the older multilingual weights through the same sampler, to compare them.

    options, each one value for all texts or a list with one value per text:
      audio_prompt_path     whose voice: a clean reference (its first 10 s are used)
      style_prompt_path     how it is said: another clip to prompt the token model with (default: the same file)
      exaggeration .5, cfg_weight .5, temperature .8, repetition_penalty 1.2, min_p .05, top_p 1., language_id 'hi'
      max_seconds 12        ends a take that runs away
      convert               a recording to re-voice: its words, timing and much of its melody, spoken by the reference
                            voice (the text is ignored)
    embed(audio at 16 kHz) returns speaker embeddings, to check that takes stay in one voice.
    """

    BATCH = 16

    def __init__(self, model_id, load):
        from pathlib import Path

        import torch
        from chatterbox import mtl_tts as lib
        from huggingface_hub import snapshot_download
        from safetensors.torch import load_file
        self.torch, self.lib = torch, lib
        dev, old = load.get('device', 'cuda'), load.get('weights') == 'v2'
        base = Path(snapshot_download('ResembleAI/chatterbox', local_files_only=True, allow_patterns=[
            've.pt', 'grapheme_mtl_merged_expanded_v1.json', 'Cangjie5_TC.json', *(['t3_mtl23ls_v2.safetensors', 's3gen.pt'] if old else [])]))
        ve, t3, s3gen = lib.VoiceEncoder(), lib.T3(lib.T3Config.multilingual()), lib.S3Gen()
        ve.load_state_dict(torch.load(base / 've.pt', map_location='cpu', weights_only=True))
        if old:
            t3.load_state_dict(load_file(base / 't3_mtl23ls_v2.safetensors'))
            s3gen.load_state_dict(torch.load(base / 's3gen.pt', map_location='cpu', weights_only=True))
        else:
            hi = Path(snapshot_download('ResembleAI/Chatterbox-Multilingual-hi', local_files_only=True,
                                        allow_patterns=['t3_hi.safetensors', 's3gen_v3.safetensors']))
            t3.load_state_dict(load_file(hi / 't3_hi.safetensors'))
            s3gen.load_state_dict(load_file(hi / 's3gen_v3.safetensors'), strict=False)   # lacks one derived mel buffer
        self.dtype = torch.bfloat16 if dev.startswith('cuda') else torch.float32
        rope = {k: v.clone() for k, v in t3.tfmr.rotary_emb.named_buffers()}
        t3.tfmr.to(self.dtype)
        for k, v in rope.items():                       # rotary frequencies must stay float32
            setattr(t3.tfmr.rotary_emb, k, v)
        self.m = lib.ChatterboxMultilingualTTS(t3.to(dev).eval(), s3gen.to(dev).eval(), ve.to(dev).eval(),
                                               lib.MTLTokenizer(str(base / 'grapheme_mtl_merged_expanded_v1.json')), dev)
        self.m.watermarker = lib.perth.PerthImplicitWatermarker(device=dev)     # on the CPU it took longer than the speech
        self.voices = {}

    def _voice(self, path):
        key = (path, os.path.getmtime(path))
        if key not in self.voices:
            self.m.prepare_conditionals(path, exaggeration=0.5)
            self.voices[key] = self.m.conds
        return self.voices[key]

    def _tokens(self, rows, max_steps):
        """rows: [{ids, cond, cfg, temperature, repetition, min_p, top_p}] -> one list of speech tokens per row"""
        torch, t3, n = self.torch, self.m.t3, len(rows)
        hp, dev = t3.hp, t3.device
        bos = (t3.speech_emb.weight[hp.start_speech_token] + t3.speech_pos_emb.get_fixed_embedding(0)[0, 0])[None]
        with_text, without = [], []
        for r in rows:
            ids = torch.tensor([[hp.start_text_token, *r['ids'], hp.stop_text_token]], device=dev)
            cond, pos = t3.prepare_conditioning(r['cond'])[0], t3.text_pos_emb(ids).view(ids.shape[1], -1)
            with_text.append(torch.cat([cond, t3.text_emb(ids)[0] + pos, bos, bos]))    # the library feeds BOS twice
            without.append(torch.cat([cond, pos, bos, bos]))                            # guidance: same, no words
        seqs = with_text + without
        size = max(len(s) for s in seqs)
        x = torch.zeros(2 * n, size, seqs[0].shape[1], device=dev, dtype=self.dtype)
        mask = torch.zeros(2 * n, size, device=dev, dtype=torch.long)
        for i, s in enumerate(seqs):
            x[i, size - len(s):], mask[i, size - len(s):] = s.to(self.dtype), 1
        place = (mask.cumsum(1) - 1).clamp_min(0)
        col = lambda k: torch.tensor([float(r[k]) for r in rows], device=dev)[:, None]  # noqa: E731
        cfg, temp, rep, min_p, top_p = (col(k) for k in ('cfg', 'temperature', 'repetition', 'min_p', 'top_p'))
        out = t3.tfmr(inputs_embeds=x, attention_mask=mask, position_ids=place, use_cache=True)
        place, eos = place[:, -1:], hp.stop_speech_token
        vocab = t3.speech_head.out_features
        seen = torch.zeros(n, vocab, dtype=torch.bool, device=dev)
        seen[:, hp.start_speech_token] = True
        banned = torch.arange(vocab, device=dev) >= hp.start_speech_token    # ids past the codebook are not sound
        banned[eos] = False
        done, toks = torch.zeros(n, dtype=torch.bool, device=dev), []
        for i in range(max_steps):
            lg = t3.speech_head(out.last_hidden_state[:, -1].to(t3.speech_head.weight.dtype)).float()
            lg = lg[:n] + cfg * (lg[:n] - lg[n:])
            lg = torch.where(seen, torch.where(lg < 0, lg * rep, lg / rep), lg).masked_fill(banned, -float('inf')) / temp
            p = lg.softmax(-1)
            lg = lg.masked_fill(p < min_p * p.amax(-1, keepdim=True), -float('inf'))
            if float(top_p.min()) < 1:
                sp, si = lg.softmax(-1).sort(-1, descending=True)
                lg = lg.masked_fill(torch.zeros_like(seen).scatter(1, si, (sp.cumsum(-1) - sp) > top_p), -float('inf'))
            t = torch.multinomial(lg.softmax(-1), 1)[:, 0]
            t = torch.where(done, torch.full_like(t, eos), t)
            toks.append(t)
            seen.scatter_(1, t[:, None], True)
            done = done | (t == eos)
            if bool(done.all()):
                break
            e = (t3.speech_emb(t)[:, None] + t3.speech_pos_emb.get_fixed_embedding(i + 1)).to(self.dtype)
            mask, place = torch.cat([mask, mask.new_ones(2 * n, 1)], 1), place + 1
            out = t3.tfmr(inputs_embeds=torch.cat([e, e]), attention_mask=mask, position_ids=place,
                          past_key_values=out.past_key_values, use_cache=True)
        res = torch.stack(toks, 1).tolist()
        return [r[:r.index(eos)] if eos in r else r for r in res]

    def speech(self, text, options, seed):
        import sys
        import time

        import numpy as np
        torch = self.torch
        texts = text if isinstance(text, list) else [text]
        per = {k: (v if isinstance(v, list) else [v] * len(texts)) for k, v in options.items()}
        get = lambda k, i, d: per[k][i] if per.get(k) is not None and per[k][i] is not None else d  # noqa: E731
        seed_torch(seed)
        out = []
        with torch.inference_mode():
            for a in range(0, len(texts), self.BATCH):
                rows, toks, back = [], {}, []
                for i in range(a, min(a + self.BATCH, len(texts))):
                    voice = self._voice(get('audio_prompt_path', i, None))
                    src = get('convert', i, None)
                    if src:
                        import librosa
                        x16 = torch.from_numpy(librosa.load(src, sr=16000)[0]).float().to(self.m.device)[None]
                        toks[i] = self.m.s3gen.tokenizer(x16)[0][0].tolist()
                    else:
                        how = self._voice(get('style_prompt_path', i, None) or get('audio_prompt_path', i, None)).t3
                        ids = self.m.tokenizer.text_to_tokens(self.lib.punc_norm(texts[i]), language_id=get('language_id', i, 'hi'))
                        cond = self.lib.T3Cond(speaker_emb=how.speaker_emb, cond_prompt_speech_tokens=how.cond_prompt_speech_tokens,
                                               emotion_adv=float(get('exaggeration', i, .5)) * torch.ones(1, 1, 1)).to(device=self.m.device)
                        rows.append(dict(ids=ids[0].tolist(), cond=cond, cfg=get('cfg_weight', i, .5), temperature=get('temperature', i, .8),
                                         repetition=get('repetition_penalty', i, 1.2), min_p=get('min_p', i, .05), top_p=get('top_p', i, 1.)))
                        back.append(i)
                    toks.setdefault(i, None)
                t0 = time.time()
                if rows:
                    secs = max(float(get('max_seconds', i, 12)) for i in back)
                    toks.update(zip(back, self._tokens(rows, int(secs * 25))))
                t1 = time.time()
                for i in sorted(toks):
                    t = toks[i]
                    if len(t) < 3:
                        out.append(np.zeros(2400, np.float32))
                        continue
                    ref = self._voice(get('audio_prompt_path', i, None)).gen
                    wav = self.m.s3gen.inference(speech_tokens=torch.tensor(t, device=self.m.device), ref_dict=ref)[0]
                    wav = wav.squeeze(0).float().cpu().numpy()[:(len(t) - 1) * self.m.sr // 25]
                    out.append(self.m.watermarker.apply_watermark(wav, sample_rate=self.m.sr))
                print(f'[takes] {len(toks)} takes, longest {max(map(len, toks.values())) / 25:.1f} s: words {t1 - t0:.1f} s, '
                      f'sound {time.time() - t1:.1f} s', file=sys.stderr, flush=True)
        return out, self.m.sr

    def embed(self, texts, audios):
        e = [self.m.ve.embeds_from_wavs([a], sample_rate=16000).mean(axis=0) for a in audios]
        return {'audio': [(v / max(1e-9, float((v ** 2).sum()) ** .5)).tolist() for v in e]}


class PhoneCTC:
    """facebook/wav2vec2-lv-60-espeak-cv-ft: how likely every espeak phone is in each 10 ms of a recording. A caller that
    knows the text aligns its phones to this (lip-sync, cutting at word edges). CPU; load={'device': 'cuda'} for many files.

    transcribe(audio at 16 kHz, options {}) -> {hop, first: time of frame 0's centre, phones: [names], shape,
    logp: base64 float16 log-probabilities, frames x phones, blank: index of the CTC blank}. The model looks every 20 ms;
    it runs a second time on the sound moved by 10 ms and the two are interleaved."""

    def __init__(self, model_id, load):
        import json

        import torch
        from huggingface_hub import snapshot_download
        from transformers import Wav2Vec2ForCTC
        torch.set_num_threads(int(load.get('threads', 4)))
        d = snapshot_download('facebook/wav2vec2-lv-60-espeak-cv-ft', local_files_only=True,
                              allow_patterns=['config.json', 'vocab.json', 'pytorch_model.bin'])
        with open(os.path.join(d, 'vocab.json'), encoding='utf-8') as f:
            v = json.load(f)
        self.phones = [k for k, _ in sorted(v.items(), key=lambda kv: kv[1])]
        self.torch, self.dev = torch, load.get('device', 'cpu')
        self.m = Wav2Vec2ForCTC.from_pretrained(d).to(self.dev).eval()

    def transcribe(self, audio, options):
        import base64

        import numpy as np
        torch = self.torch
        x = np.concatenate([np.asarray(audio, np.float32), np.zeros(800, np.float32)])
        x = (x - x.mean()) / np.sqrt(x.var() + 1e-7)
        with torch.inference_mode():
            a, b = (self.m(torch.from_numpy(x[s:]).float()[None].to(self.dev)).logits[0].float().log_softmax(-1).cpu().numpy()
                    for s in (0, 160))
        n = min(len(a), len(b))
        lp = np.stack([a[:n], b[:n]], 1).reshape(2 * n, -1).astype('<f2')
        return {'hop': .01, 'first': .0125, 'phones': self.phones, 'blank': self.phones.index('<pad>'),
                'shape': list(lp.shape), 'logp': base64.b64encode(lp.tobytes()).decode()}


class AceStep:
    """ACE-Step 1.5 (MIT): text to music, songs with lyrics, covers of a guide, repainting. 48 kHz stereo.

    options -> acestep.inference.GenerationParams(**options): caption, lyrics, vocal_language, bpm, keyscale,
    timesignature, duration, task_type (text2music, cover, cover-nofsq, repaint), src_audio and reference_audio
    (paths), audio_cover_strength, cover_noise_strength, inference_steps, guidance_scale, ... Defaults that differ
    from the library: shift 3 (the turbo models were distilled for it), no peak normalisation, and the 5 Hz language
    model stays off unless thinking=True or a use_cot_* switch asks for it (songs sound better with it).
    task_type "understand" listens instead of playing: src_audio -> info {caption, bpm, keyscale, lyrics, ...}.

    The library's handler runs as it is except for loading: weights are read where the shared store has them (nothing
    is downloaded here, no model code is copied into the Hugging Face cache), the XL transformers come from Comfy-Org's
    bf16 single files, and the VAE runs in float32. load: offload (default true: text encoder, VAE and language model
    wait in RAM between uses, the transformer stays on the GPU).
    """

    BUNDLE = 'ACE-Music/Ace-Step1.5'      # 2B turbo, VAE, text encoder, language model
    SINGLE = 'Comfy-Org/ACE-Step-1.5'
    DITS = {                              # model id: (module in acestep.models, repo, folder, file in SINGLE)
        'ace-step-turbo': ('turbo.modeling_acestep_v15_turbo', BUNDLE, 'acestep-v15-turbo', None),
        'ace-step-xl-turbo': ('xl_turbo.modeling_acestep_v15_xl_turbo', 'ACE-Music/acestep-v15-xl-turbo', '',
                              'split_files/diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors'),
    }

    def __init__(self, model_id, load):
        os.environ.setdefault('HF_HUB_OFFLINE', '1')
        os.environ.setdefault('PYTORCH_CUDA_ALLOC_CONF', 'expandable_segments:True')
        import importlib
        import torch
        from huggingface_hub import hf_hub_download, snapshot_download
        from acestep.handler import AceStepHandler

        module, repo, folder, single = self.DITS[model_id]
        self.bundle = snapshot_download(self.BUNDLE, local_files_only=True)
        where = os.path.join(snapshot_download(repo, local_files_only=True), folder)
        os.environ['ACESTEP_CHECKPOINTS_DIR'] = self.bundle
        self.device, self.offload = load.get('device', 'cuda'), bool(load.get('offload', True))
        self.xl, self.lm = '-xl-' in model_id, None

        class Handler(AceStepHandler):
            def _ensure_models_present(self, **_):
                return None

            def _sync_model_code_if_needed(self, *_):
                pass

            def _save_progress_estimates(self):
                pass

            def _get_vae_dtype(self, device=None):
                return torch.float32

            def _load_text_encoder_and_tokenizer(self, **kw):
                path = super()._load_text_encoder_and_tokenizer(**kw)
                self.text_encoder.to(self.dtype)
                return path

            def _load_main_model_from_checkpoint(self, *, device, **_):
                cls = importlib.import_module('acestep.models.' + module).AceStepConditionGenerationModel
                if single:                # straight onto the GPU: 10 GB would not fit the free RAM as well
                    from accelerate import init_empty_weights
                    from safetensors.torch import load_file
                    cfg = cls.config_class.from_pretrained(where)
                    cfg._attn_implementation = 'sdpa'
                    with init_empty_weights(include_buffers=False):
                        m = cls(cfg)
                    m.load_state_dict(load_file(hf_hub_download(AceStep.SINGLE, single, local_files_only=True),
                                                device=device), assign=True)
                else:
                    m = cls.from_pretrained(where, dtype=self.dtype, attn_implementation='sdpa')
                self.model = m.to(device).to(self.dtype).eval()
                self.config = self.model.config
                self._sync_alignment_config()
                self._apply_cuda_bool_argsort_workaround()
                silence = torch.load(os.path.join(where, 'silence_latent.pt'), weights_only=True)
                self.silence_latent = silence.transpose(1, 2).to(device).to(self.dtype)
                return 'sdpa'

        self.dit = Handler()
        msg, ok = self.dit.initialize_service(project_root='', config_path='acestep-v15-' + model_id[len('ace-step-'):],
                                              device=self.device, offload_to_cpu=self.offload)
        if not ok:
            raise RuntimeError(msg)

    def _language_model(self):
        if self.lm is None:
            if self.xl:
                raise ValueError('the XL model and the language model do not fit 16 GB together: plan with '
                                 'ace-step-turbo (thinking=True) and pass its info["audio_codes"] as audio_codes')
            from acestep.llm_inference import LLMHandler
            from transformers import AutoModelForCausalLM

            class Lm(LLMHandler):
                def _load_pytorch_model(self, model_path, device):
                    m = AutoModelForCausalLM.from_pretrained(model_path, dtype=self.dtype).eval()
                    self.llm = m if self.offload_to_cpu else m.to(device)
                    self.llm_backend, self.llm_initialized = 'pt', True
                    return True, 'loaded'

            lm = Lm()
            msg, ok = lm.initialize(checkpoint_dir=self.bundle, lm_model_path='acestep-5Hz-lm-1.7B', backend='pt',
                                    device=self.device, offload_to_cpu=self.offload)
            if not ok:
                raise RuntimeError(msg)
            self.lm = lm
        return self.lm

    def music(self, options, seed):
        import json
        import random
        from acestep.inference import GenerationConfig, GenerationParams, generate_music, understand_music
        opts = dict({'task_type': 'text2music', 'shift': 3.0, 'enable_normalization': False, 'thinking': False,
                     'use_cot_metas': False, 'use_cot_caption': False, 'use_cot_language': False}, **options)
        seed = random.SystemRandom().randrange(2 ** 31) if seed is None else int(seed)
        random.seed(seed)                 # the library draws its excerpts of reference_audio from it
        seed_torch(seed)
        for k in ('src_audio', 'reference_audio'):
            if opts.get(k) and not os.path.isfile(opts[k]):
                raise FileNotFoundError(f'{k}: {opts[k]}')
        if opts['task_type'] == 'understand':
            codes = self.dit.convert_src_audio_to_codes(opts['src_audio'])
            if not codes.startswith('<|audio_code_'):
                raise RuntimeError(codes)
            r = understand_music(self._language_model(), codes, temperature=opts.get('lm_temperature', 0.3))
            if not r.success:
                raise RuntimeError(r.error)
            keep = ('caption', 'lyrics', 'bpm', 'duration', 'keyscale', 'language', 'timesignature')
            return None, 48000, {'seed': seed, 'audio_codes': codes, **{k: getattr(r, k) for k in keep}}
        lm = None
        if opts['thinking'] or opts['use_cot_metas'] or opts['use_cot_caption'] or opts['use_cot_language']:
            lm = self._language_model()
        r = generate_music(self.dit, lm, GenerationParams(**opts),
                           GenerationConfig(batch_size=1, use_random_seed=False, seeds=[seed], audio_format='wav'))
        if not r.success:
            raise RuntimeError(r.error)
        a = r.audios[0]
        info = {'seed': seed, 'audio_codes': a['params'].get('audio_codes') or '',
                'metadata': r.extra_outputs.get('lm_metadata'), 'time': r.extra_outputs.get('time_costs')}
        return a['tensor'].float().cpu().numpy().T, a['sample_rate'], json.loads(json.dumps(info, default=str))


ENGINES = {c.__name__: c for c in (AceStep, Kokoro, Chatterbox, ChatterboxTakes, QwenTTS, Whisper, Clap, PhoneCTC)}
unload = _unload_torch
