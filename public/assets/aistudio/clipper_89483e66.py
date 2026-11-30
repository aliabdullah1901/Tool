#!/usr/bin/env python3
"""
clipper.py - local livestream clipper (single file), built for LONG streams.

Lite mode (default for URLs): downloads AUDIO ONLY (~200-300 MB for 10h), finds the best
moments, then downloads ONLY those clip sections in 1080p. Use --full to download the whole video.

Pipeline:
  audio -> loudness (streamed) + chat replay + faster-whisper word timestamps (chunked, resumable)
  -> multi-signal highlight score -> LLM judges only the top peaks
  -> download just those sections -> render 9:16 with captions

Install:  pip install faster-whisper numpy openai yt-dlp   (+ ffmpeg on PATH)
Optional GPU (NVIDIA): pip install nvidia-cublas-cu12 nvidia-cudnn-cu12
  (the script adds those DLL folders itself and falls back to CPU if the GPU fails)

LLM env vars (any OpenAI-compatible API):
  LLM_BASE_URL   e.g. https://generativelanguage.googleapis.com/v1beta/openai/
  LLM_API_KEY    your key
  LLM_MODEL      e.g. gemini-2.5-flash
  LLM_REASONING  optional: low / medium / high (defaults to "low" on Gemini, unset elsewhere; "" disables)

Usage:
  python clipper.py "https://youtube.com/watch?v=..." --top 8 --out stream1
  python clipper.py my_stream.mp4 --whisper-model base --out stream1
  python clipper.py URL --device cpu          # force CPU transcription
  python clipper.py URL --full                # download whole video instead of lite mode
  python clipper.py URL --no-render           # only write clips.json / clips.txt

Tip: use a different --out folder per video. Caches live in <out>/work and are tied to the source,
and the script wipes them automatically if you point the same --out at a different video.
"""
import argparse
import json
import os
import re
import site
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

# Windows consoles often choke on emoji/unicode in titles; never crash on print.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def _add_nvidia_dlls():
    """Make pip-installed CUDA libs (nvidia-cublas-cu12, nvidia-cudnn-cu12) visible on Windows."""
    if os.name != "nt":
        return
    bases = set()
    try:
        bases.update(site.getsitepackages())
        bases.add(site.getusersitepackages())
    except Exception:
        pass
    for base in bases:
        for d in (Path(base) / "nvidia").glob("*/bin"):
            if d.is_dir():
                try:
                    os.add_dll_directory(str(d))
                except Exception:
                    pass
                os.environ["PATH"] = str(d) + os.pathsep + os.environ.get("PATH", "")


_add_nvidia_dlls()

MIN_DUR, MAX_DUR = 25, 75
WINDOW_BEFORE, WINDOW_AFTER = 40, 40
PEAK_SEPARATION = 60
CHUNK_SECONDS = 1800          # transcription chunk (30 min)
SECTION_PAD = 3               # extra seconds downloaded around each clip in lite mode
HYPE_RE = re.compile(
    r"\b(oh my god|omg|no way|what the|wtf|holy|bro+|dude|yo+|let'?s go+|"
    r"haha+|lmao|lol|screw|shit|fuck|damn|crazy|insane|cops?|"
    r"kill|shoot|crash|nooo+|ahh+)\b", re.I)

SYSTEM_PROMPT = """You are a ruthless short-form video editor (YouTube Shorts / TikTok / Reels) for gaming livestream clips.
You get a transcript excerpt around a detected loudness/chat spike. Decide if there is ONE genuinely great standalone clip in it.

Rules:
- hook_start MUST be the time of a line that works as a cold open: a scream, shocking/absurd statement, bold claim, panic, punchy insult or the peak reaction. Not filler, setup, menus, or chat reading. A stranger must understand it within 5 seconds.
- Clip must have escalation and a clear payoff. End right after the payoff (clip_end = end time of the last line), no dead air.
- Duration between 25 and 75 seconds.
- Use ONLY the start times / end times shown in the transcript lines.
- Score harshly: 9-10 viral, 7-8 solid, <=6 mediocre. If nothing is good, return {"clip": null}.

Respond with ONLY JSON:
{"clip": {"title": str, "category": str, "hook_start": float, "clip_end": float, "score": int,
"hook_text": "max 6 words, punchy on-screen text for first 3s", "why": str, "editing_tip": str}}
or {"clip": null}"""


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def hms(t):
    t = max(0, int(t))
    return f"{t // 3600:02d}:{t % 3600 // 60:02d}:{t % 60:02d}"


# ---------------------------------------------------------------- cache safety
def check_cache(work, key):
    """Wipe cached artifacts if this --out folder was last used for a different source."""
    kf = work / "source_key.txt"
    if kf.exists() and kf.read_text(encoding="utf-8").strip() != key:
        print("    --out folder was used for a different source: clearing old cache")
        for pat in ("audio.*", "source.*", "loudness.npy", "words_*.json", "chat*", "sec*"):
            for p in work.glob(pat):
                try:
                    p.unlink()
                except Exception:
                    pass
    kf.write_text(key, encoding="utf-8")


def source_key(src):
    if os.path.exists(src):
        p = Path(src).resolve()
        st = p.stat()
        return f"file|{p}|{st.st_size}|{st.st_mtime_ns}"
    return f"url|{src}"


# ---------------------------------------------------------------- input
def get_source(src, work, full):
    """Returns dict(url, audio, video). video is None in lite mode (downloaded per clip later)."""
    if os.path.exists(src):
        p = Path(src).resolve()
        return {"url": None, "audio": p, "video": p}
    if full:
        video = work / "source.mp4"
        if not video.exists():
            print("[1] Downloading FULL video (use lite mode to save space)...")
            run(["yt-dlp", "-f", "bv*[height<=1080]+ba/b", "--merge-output-format", "mp4",
                 "-o", str(work / "source.%(ext)s"), src])
        return {"url": src, "audio": video, "video": video}
    audio = next((p for p in work.glob("audio.*") if p.suffix not in (".part", ".ytdl")), None)
    if audio is None:
        print("[1] Downloading audio only (lite mode)...")
        run(["yt-dlp", "-f", "bestaudio[abr<=70]/worstaudio/bestaudio",
             "-o", str(work / "audio.%(ext)s"), src])
        audio = next((p for p in work.glob("audio.*") if p.suffix not in (".part", ".ytdl")), None)
        if audio is None:
            sys.exit("Audio download failed: no audio file found in the work folder.")
    return {"url": src, "audio": audio, "video": None}


def get_chat_counts(url, work, duration):
    if not url:
        return None
    f = next(work.glob("chat*.live_chat.json"), None)
    if f is None:
        print("[2] Trying to fetch chat replay...")
        subprocess.run(["yt-dlp", "--skip-download", "--write-subs", "--sub-langs", "live_chat",
                        "-o", str(work / "chat"), url], capture_output=True)
        f = next(work.glob("chat*.live_chat.json"), None)
    if f is None:
        print("    no chat replay found (fine, continuing without it)")
        return None
    counts = np.zeros(duration + 1, dtype=np.float32)
    n = 0
    for line in f.read_text(encoding="utf-8", errors="ignore").splitlines():
        try:
            d = json.loads(line)["replayChatItemAction"]
            sec = int(d["videoOffsetTimeMsec"]) // 1000
            if any("addChatItemAction" in a for a in d.get("actions", [])) and 0 <= sec <= duration:
                counts[sec] += 1
                n += 1
        except Exception:
            continue
    print(f"    {n} chat messages loaded")
    return counts if n > 50 else None


# ---------------------------------------------------------------- audio + transcript
def audio_db(path, work):
    """Per-second loudness in dB, streamed so a 10h file never sits in RAM."""
    cache = work / "loudness.npy"
    if cache.exists():
        print("[3] Loudness loaded from cache")
        return np.load(cache)
    print("[3] Measuring loudness (streaming)...")
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000",
                          "-f", "s16le", "-"], stdout=subprocess.PIPE)
    sec_bytes = 16000 * 2
    out, buf = [], b""
    while True:
        data = p.stdout.read(sec_bytes * 60)
        if not data:
            break
        buf += data
        n = len(buf) // sec_bytes
        if n:
            x = np.frombuffer(buf[: n * sec_bytes], dtype=np.int16).astype(np.float32) / 32768.0
            rms = np.sqrt((x.reshape(n, 16000) ** 2).mean(axis=1) + 1e-10)
            out.append(20 * np.log10(rms + 1e-5))
            buf = buf[n * sec_bytes:]
    p.wait()
    db = np.concatenate(out).astype(np.float32) if out else np.zeros(0, dtype=np.float32)
    if len(db) == 0:
        sys.exit("Could not read any audio (is ffmpeg on PATH and the file valid?).")
    np.save(cache, db)
    return db


def load_model(model_size, device):
    """Load faster-whisper tuned for a GTX 1060 3GB (Pascal, no fast float16, small VRAM).
    auto = try GPU (int8) then fall back to CPU; cuda = GPU only; cpu = CPU only."""
    from faster_whisper import WhisperModel
    attempts = []
    if device in ("auto", "cuda"):
        if model_size in ("medium", "large", "large-v2", "large-v3", "distil-large-v3"):
            print("    WARNING: this model is too big for 3GB VRAM and will likely run out of memory. "
                  "Use --whisper-model small (or base).")
        # float16 is skipped on purpose: Pascal cards don't support it well.
        # int8 keeps VRAM use low (small ~0.7GB). int8_float32 is the safe fallback.
        attempts += [("cuda", "int8"), ("cuda", "int8_float32")]
    if device in ("auto", "cpu"):
        attempts.append(("cpu", "int8"))
    last = None
    for dev, ctype in attempts:
        try:
            extra = {"cpu_threads": os.cpu_count() or 4} if dev == "cpu" else {"num_workers": 1}
            m = WhisperModel(model_size, device=dev, compute_type=ctype, **extra)
            # warm-up forces the encoder to run, which is where missing DLLs / OOM blow up
            list(m.transcribe(np.zeros(32000, dtype=np.float32), language="en", vad_filter=False)[0])
            print(f"    whisper running on {dev} ({ctype})")
            return m
        except Exception as e:
            msg = str(e)[:160]
            if "out of memory" in msg.lower():
                msg += "  -> not enough VRAM, try a smaller --whisper-model"
            print(f"    {dev}/{ctype} not usable: {msg}")
            last = e
    raise RuntimeError(f"Could not start faster-whisper: {last}")


def transcribe(audio_path, work, model_size, duration, device="auto", language=None):
    """Chunked + cached: safe to stop and re-run, it resumes where it left off."""
    model, words = None, []
    nchunks = (duration + CHUNK_SECONDS - 1) // CHUNK_SECONDS
    for i in range(nchunks):
        cache = work / f"words_{model_size}_{i}.json"
        off = i * CHUNK_SECONDS
        if cache.exists():
            words += json.loads(cache.read_text(encoding="utf-8"))
            print(f"[4] Transcript chunk {i + 1}/{nchunks} loaded from cache")
            continue
        if model is None:
            print(f"[4] Loading faster-whisper ({model_size}, device={device})...")
            model = load_model(model_size, device)
        print(f"[4] Transcribing chunk {i + 1}/{nchunks} ({hms(off)} onward)...")
        raw = run(["ffmpeg", "-v", "error", "-ss", str(off), "-t", str(CHUNK_SECONDS), "-i", str(audio_path),
                   "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True).stdout
        a = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        cw = []
        if len(a) > 16000:
            segs, _ = model.transcribe(a, word_timestamps=True, vad_filter=True, language=language,
                                       beam_size=1, best_of=1, temperature=0.0,
                                       condition_on_previous_text=False)
            t0 = time.time()
            for seg in segs:
                for w in seg.words or []:
                    cw.append({"s": round(w.start + off, 2), "e": round(w.end + off, 2), "w": w.word.strip()})
                done = seg.end / max(1.0, len(a) / 16000)
                print(f"\r    chunk {i + 1}/{nchunks}: {done * 100:3.0f}% "
                      f"({hms(seg.end + off)} of {hms(duration)}) | {len(cw)} words | "
                      f"{time.time() - t0:.0f}s elapsed", end="", flush=True)
            print()
        cache.write_text(json.dumps(cw, ensure_ascii=False), encoding="utf-8")
        words += cw
    return words


def to_sentences(words):
    sents, cur = [], []
    for i, w in enumerate(words):
        cur.append(w)
        nxt = words[i + 1] if i + 1 < len(words) else None
        if (w["w"].endswith((".", "?", "!")) or nxt is None or len(cur) >= 25
                or nxt["s"] - w["e"] > 0.8):
            sents.append({"s": cur[0]["s"], "e": cur[-1]["e"], "t": " ".join(x["w"] for x in cur),
                          "words": cur})
            cur = []
    return sents


# ---------------------------------------------------------------- signals
def smooth(x, k):
    """Moving average, same length as input, edges padded (no fake dips at the start/end)."""
    x = np.asarray(x, dtype=np.float32)
    if len(x) == 0:
        return x
    k = max(1, min(int(k), len(x)))
    if k == 1:
        return x
    left = k // 2
    right = k - 1 - left
    xp = np.pad(x, (left, right), mode="edge")
    return np.convolve(xp, np.ones(k, dtype=np.float32) / k, mode="valid").astype(np.float32)


def zs(x):
    sd = x.std()
    return (x - x.mean()) / sd if sd > 1e-6 else np.zeros_like(x)


def build_signal(db, words, chat, duration):
    n = duration
    jump = db - smooth(db, 60)
    audio_sig = 0.5 * zs(smooth(db, 3)) + 0.5 * zs(smooth(jump, 3))

    hype = np.zeros(n, dtype=np.float32)
    for w in words:
        if HYPE_RE.search(w["w"]) and 0 <= int(w["s"]) < n:
            hype[int(w["s"])] += 1
    hype_sig = zs(smooth(hype, 5))

    parts, weights = [audio_sig, hype_sig], [0.55, 0.2]
    if chat is not None:
        parts.append(zs(smooth(chat[:n], 5)))
        weights.append(0.25)
    sig = sum(p * w for p, w in zip(parts, weights)) / sum(weights)
    return smooth(sig, 8)


def pick_peaks(sig, k):
    peaks = []
    for idx in np.argsort(sig)[::-1]:
        if all(abs(int(idx) - p) >= PEAK_SEPARATION for p in peaks):
            peaks.append(int(idx))
        if len(peaks) >= k:
            break
    return peaks


# ---------------------------------------------------------------- LLM
LLM_OPTS = {"response_format": {"type": "json_object"}}   # extras that get dropped if the API rejects them


def llm_call(client, model, user, reasoning=""):
    """Returns (parsed_json_or_None, ok). ok=False means the API/parse failed (not 'no clip')."""
    if reasoning and "reasoning_effort" not in LLM_OPTS and not LLM_OPTS.get("_dropped"):
        LLM_OPTS["reasoning_effort"] = reasoning
    for attempt in range(4):
        kw = dict(model=model, temperature=0.4, max_tokens=4096,
                  messages=[{"role": "system", "content": SYSTEM_PROMPT},
                            {"role": "user", "content": user}])
        kw.update({k: v for k, v in LLM_OPTS.items() if not k.startswith("_")})
        try:
            r = client.chat.completions.create(**kw)
        except Exception as e:
            code = getattr(e, "status_code", 0)
            if code == 400 and any(k in LLM_OPTS for k in ("response_format", "reasoning_effort")):
                print(f"    API rejected optional settings ({str(e)[:100]}); retrying without them")
                LLM_OPTS.pop("response_format", None)
                LLM_OPTS.pop("reasoning_effort", None)
                LLM_OPTS["_dropped"] = True
                continue
            wait = 25 * (attempt + 1) if code == 429 else 8 * (attempt + 1)
            print(f"    LLM error ({str(e)[:100]}), waiting {wait}s, retry {attempt + 1}/4")
            time.sleep(wait)
            continue
        choice = r.choices[0]
        txt = choice.message.content or ""
        m = re.search(r"\{.*\}", re.sub(r"```(?:json)?", "", txt), re.S)
        if m:
            try:
                return json.loads(m.group(0)), True
            except Exception:
                pass
        print(f"    could not parse model output (finish={getattr(choice, 'finish_reason', '?')}): "
              f"{txt[:200]!r}")
        time.sleep(3)
    return None, False


def judge_peak(client, model, peak, sents, peak_strength, reasoning=""):
    """Returns (clip_or_None, ok). ok=False only when the LLM call itself failed."""
    lo, hi = peak - WINDOW_BEFORE, peak + WINDOW_AFTER
    win = [s for s in sents if s["e"] >= lo and s["s"] <= hi]
    if len(win) < 3:
        return None, True
    lines = "\n".join(f"[{s['s']:.1f}-{s['e']:.1f}] {s['t']}" for s in win)
    user = (f"Loudness/chat spike detected at {peak:.0f}s (strength {peak_strength:.1f}).\n"
            f"Transcript, format [start-end seconds] text:\n{lines}")
    data, ok = llm_call(client, model, user, reasoning)
    if not ok:
        return None, False
    c = (data or {}).get("clip")
    if not isinstance(c, dict):
        return None, True
    try:
        hs = min(win, key=lambda s: abs(s["s"] - float(c["hook_start"])))
        end_cands = [s for s in win if s["s"] >= hs["s"]]
        ee = min(end_cands, key=lambda s: abs(s["e"] - float(c["clip_end"])))
        while ee["e"] - hs["s"] > MAX_DUR and ee is not end_cands[0]:
            ee = end_cands[end_cands.index(ee) - 1]
        if ee["e"] - hs["s"] < MIN_DUR or ee["e"] - hs["s"] > MAX_DUR + 15:
            return None, True
        c.setdefault("title", "clip")
        c.setdefault("category", "")
        c.setdefault("why", "")
        c.setdefault("editing_tip", "")
        c.setdefault("hook_text", "")
        c.update(start=hs["s"], end=ee["e"], hook_line=hs["t"], peak=peak,
                 llm_score=int(float(c.get("score", 0))))
        return c, True
    except Exception as e:
        print(f"    bad clip fields from LLM ({e}); skipping")
        return None, True


def dedupe(clips):
    kept = []
    for c in sorted(clips, key=lambda c: c["final"], reverse=True):
        if all(min(c["end"], k["end"]) - max(c["start"], k["start"]) <
               0.3 * min(c["end"] - c["start"], k["end"] - k["start"]) for k in kept):
            kept.append(c)
    return kept


# ---------------------------------------------------------------- render
def ass_time(t):
    t = max(0.0, t)
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"


def ass_clean(s):
    return s.replace("\\", "").replace("{", "").replace("}", "").replace("\n", " ")


def make_ass(path, clip, sents, origin):
    """Caption times are relative to `origin` (stream time at the first rendered frame)."""
    words = [w for s in sents for w in s["words"] if origin <= w["s"] <= clip["end"] + 0.1]
    head = ("[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n"
            "[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,"
            "BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,"
            "Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n"
            "Style: Cap,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,7,2,2,60,60,520,1\n"
            "Style: Hook,Arial,76,&H0000F0FF,&H0000F0FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,7,2,8,60,60,260,1\n\n"
            "[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n")
    ev = []
    hook = ass_clean(str(clip.get("hook_text", ""))).upper()
    if hook:
        ev.append(f"Dialogue: 0,{ass_time(0)},{ass_time(3)},Hook,,0,0,0,,{hook}")
    for i in range(0, len(words), 3):
        grp = words[i:i + 3]
        s = grp[0]["s"] - origin
        e = (words[i + 3]["s"] if i + 3 < len(words) else grp[-1]["e"]) - origin
        txt = ass_clean(" ".join(w["w"] for w in grp)).upper()
        ev.append(f"Dialogue: 0,{ass_time(max(0, s))},{ass_time(max(0.1, e))},Cap,,0,0,0,,{txt}")
    Path(path).write_text(head + "\n".join(ev) + "\n", encoding="utf-8")


def fetch_section(url, clip, work, n):
    """Lite mode: download only this clip's section. Returns (file, stream_time_of_file_start)."""
    a = max(0, int(clip["start"]) - SECTION_PAD)
    b = int(clip["end"]) + SECTION_PAD + 1
    for old in work.glob(f"sec{n:02d}.*"):
        old.unlink()
    run(["yt-dlp", "-f", "bv*[height<=1080]+ba/b", "--merge-output-format", "mp4",
         "--download-sections", f"*{a}-{b}", "--force-keyframes-at-cuts",
         "-o", str(work / f"sec{n:02d}.%(ext)s"), url])
    f = next((p for p in work.glob(f"sec{n:02d}.*") if p.suffix not in (".part", ".ytdl")), None)
    if f is None:
        raise RuntimeError("section download produced no file")
    return f.resolve(), float(a)


def render(video, base, clip, sents, out_dir, n, layout, encoder="auto"):
    d = out_dir / f"clip{n:02d}"
    d.mkdir(exist_ok=True)
    local_ss = max(0.0, clip["start"] - 0.3 - base)
    origin = base + local_ss
    make_ass(d / "captions.ass", clip, sents, origin)
    if layout == "crop":
        fc = "[0:v]crop=ih*9/16:ih,scale=1080:1920[v0];[v0]ass=captions.ass[v]"
    else:
        fc = ("[0:v]split=2[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,"
              "crop=1080:1920,boxblur=25:3[bg];[b]scale=1080:-2[fg];"
              "[bg][fg]overlay=(W-w)/2:(H-h)/2[v0];[v0]ass=captions.ass[v]")
    slug = re.sub(r"[^a-z0-9]+", "_", str(clip.get("title") or "clip").lower()).strip("_")[:40] or "clip"
    out = (out_dir / f"clip{n:02d}_{slug}.mp4").resolve()
    base_cmd = ["ffmpeg", "-y", "-v", "error", "-ss", f"{local_ss:.2f}", "-i", str(video),
                "-t", f"{clip['end'] - origin + 0.5:.2f}", "-filter_complex", fc, "-map", "[v]", "-map", "0:a?"]
    tail = ["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(out)]
    cpu_enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"]
    # GTX 1060 NVENC (Pascal): -cq 20 ~ similar quality to crf 20; falls back to CPU if unavailable
    gpu_enc = ["-c:v", "h264_nvenc", "-preset", "slow", "-rc", "vbr", "-cq", "20", "-b:v", "0",
               "-pix_fmt", "yuv420p"]
    if encoder in ("auto", "nvenc"):
        try:
            run(base_cmd + gpu_enc + tail, cwd=str(d))
            return out
        except Exception as e:
            if encoder == "nvenc":
                raise
            print("      NVENC failed, using CPU encoder instead")
    run(base_cmd + cpu_enc + tail, cwd=str(d))
    return out


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source", help="YouTube URL or local video file")
    ap.add_argument("--out", default="clips_out")
    ap.add_argument("--top", type=int, default=8)
    ap.add_argument("--candidates", type=int, default=0, help="peaks to judge (default 3x top)")
    ap.add_argument("--whisper-model", default="small",
                    help="use small or base on a 3GB GPU")
    ap.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto",
                    help="transcription device (auto = GPU, falls back to CPU)")
    ap.add_argument("--encoder", choices=["auto", "nvenc", "cpu"], default="auto",
                    help="video encoder (auto = NVIDIA NVENC, falls back to CPU)")
    ap.add_argument("--language", default=None, help="e.g. en (skips language detection)")
    ap.add_argument("--layout", choices=["blur", "crop"], default="blur")
    ap.add_argument("--min-score", type=int, default=7)
    ap.add_argument("--delay", type=float, default=4.0, help="seconds between LLM calls (free-tier limits)")
    ap.add_argument("--full", action="store_true", help="download the whole video (not lite mode)")
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--no-chat", action="store_true")
    args = ap.parse_args()

    # fail fast on LLM config: don't spend hours transcribing and then find the key missing
    base_url = os.getenv("LLM_BASE_URL", "http://localhost:11434/v1")
    api_key = os.getenv("LLM_API_KEY", "")
    model = os.getenv("LLM_MODEL", "qwen2.5:7b-instruct")
    if not os.getenv("LLM_BASE_URL") and not api_key:
        sys.exit("LLM not configured. Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL first, e.g. (PowerShell):\n"
                 '  $env:LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai/"\n'
                 '  $env:LLM_API_KEY="your-key"\n'
                 '  $env:LLM_MODEL="gemini-2.5-flash"')
    reasoning = os.getenv("LLM_REASONING", "low" if "generativelanguage" in base_url else "")

    out_dir = Path(args.out)
    work = out_dir / "work"
    work.mkdir(parents=True, exist_ok=True)
    check_cache(work, source_key(args.source))

    src = get_source(args.source, work, args.full)
    db = audio_db(src["audio"], work)
    duration = len(db)
    print(f"    stream length: {hms(duration)}")
    chat = None if args.no_chat else get_chat_counts(src["url"], work, duration)
    words = transcribe(src["audio"], work, args.whisper_model, duration, args.device, args.language)
    if not words:
        sys.exit("No speech found.")
    sents = to_sentences(words)

    print("[5] Scoring highlights...")
    sig = build_signal(db, words, chat, duration)
    peaks = pick_peaks(sig, args.candidates or args.top * 3)
    print(f"    judging {len(peaks)} peaks with the LLM ({model})")

    from openai import OpenAI
    client = OpenAI(base_url=base_url, api_key=api_key or "ollama", timeout=120)

    clips, failures = [], 0
    smax = max(float(sig.max()), 1e-6)
    for i, p in enumerate(peaks, 1):
        print(f"  [{i}/{len(peaks)}] peak at {hms(p)}")
        c, ok = judge_peak(client, model, p, sents, float(sig[p]), reasoning)
        if not ok:
            failures += 1
        elif c is None:
            print("      no clip here")
        elif c["llm_score"] >= args.min_score:
            c["signal"] = round(float(sig[p]) / smax * 10, 1)
            c["final"] = round(0.7 * c["llm_score"] + 0.3 * c["signal"], 2)
            clips.append(c)
            print(f"      kept: {c['title']} (llm {c['llm_score']}, signal {c['signal']})")
        else:
            print(f"      scored {c['llm_score']} < {args.min_score}, dropped")
        if i < len(peaks):
            time.sleep(args.delay)

    if failures == len(peaks):
        sys.exit("Every LLM call failed, so no clips could be judged. Check LLM_BASE_URL / LLM_API_KEY / "
                 "LLM_MODEL and the error messages above. The transcript is cached, so re-running is quick.")
    if failures:
        print(f"    note: {failures}/{len(peaks)} peaks could not be judged (API/parse errors)")

    final = dedupe(clips)[: args.top]
    print(f"[6] {len(final)} clips selected")

    for n, c in enumerate(final, 1):
        c["range"] = f"{hms(c['start'])} - {hms(c['end'])}"
        if not args.no_render:
            print(f"    clip {n}/{len(final)}: " + ("downloading section..." if not src["video"] else "rendering..."))
            try:
                if src["video"]:
                    video, base = src["video"], 0.0
                else:
                    video, base = fetch_section(src["url"], c, work, n)
                c["file"] = str(render(video, base, c, sents, out_dir, n, args.layout, args.encoder))
            except Exception as e:
                print(f"      render failed for clip {n}: {str(e)[:200]} (continuing)")
                c["file"] = None

    (out_dir / "clips.json").write_text(json.dumps(final, indent=2, ensure_ascii=False), encoding="utf-8")
    with open(out_dir / "clips.txt", "w", encoding="utf-8") as f:
        for n, c in enumerate(final, 1):
            f.write(f"#{n} {c.get('title', '')}  [final {c['final']} | llm {c['llm_score']} | signal {c['signal']}]\n"
                    f"  {c['range']} (~{c['end'] - c['start']:.0f}s)  category: {c.get('category', '')}\n"
                    f"  hook: \"{c.get('hook_line', '')}\"\n  on-screen: {c.get('hook_text', '')}\n"
                    f"  why: {c.get('why', '')}\n  tip: {c.get('editing_tip', '')}\n\n")
    print(f"[DONE] see {out_dir}/clips.txt")


if __name__ == "__main__":
    main()