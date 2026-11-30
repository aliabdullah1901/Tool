#!/usr/bin/env python3
"""
clipper.py - fast livestream clipper (single file), built for LONG (10h+) streams.

Fast Peak-First Pipeline (default --mode peaks):
  1. Lite mode (URLs): downloads AUDIO ONLY (~200-300 MB for 10h)
  2. Fetches YouTube chat replay counts (optional, --no-chat to skip)
  3. Streams per-second audio loudness (ffmpeg -> loudness.npy)
  4. Finds top candidate spikes from loudness + chat FIRST
  5. Transcribes ONLY ~100s around those peaks (merged & cached per window):
       - Local GPU/CPU via faster-whisper (tuned for GTX 1060 3GB Pascal)
       - OR Hosted Whisper API (Groq whisper-large-v3-turbo / OpenAI) for <1 min STT
  6. Re-ranks peaks with hype-word density + LLM judges only the top candidates
  7. Downloads ONLY the winning clip sections in 1080p and renders 9:16 with captions

Install:
  pip install faster-whisper numpy openai yt-dlp   (+ ffmpeg on PATH)
Optional NVIDIA GPU (Windows/Linux CUDA 12):
  pip install nvidia-cublas-cu12 nvidia-cudnn-cu12

LLM env vars (set in PowerShell OR put in a .env file next to clipper.py):
  LLM_BASE_URL   e.g. https://generativelanguage.googleapis.com/v1beta/openai/
  LLM_API_KEY    your key
  LLM_MODEL      e.g. gemini-2.5-flash
  LLM_REASONING  optional: low / medium / high (default "low" on Gemini; "" disables)

Optional Hosted Whisper API env vars (for --whisper-backend api):
  GROQ_API_KEY   (auto-configures Groq https://api.groq.com/openai/v1 + whisper-large-v3-turbo)
  -- or --
  STT_BASE_URL   e.g. https://api.groq.com/openai/v1  or  https://api.openai.com/v1
  STT_API_KEY    your Groq / OpenAI / compatible key
  STT_MODEL      e.g. whisper-large-v3-turbo  or  whisper-1

Usage:
  python clipper.py "https://youtu.be/..." --top 8 --language en --out stream1
  python clipper.py "https://youtu.be/..." --whisper-backend api --language en --out stream1
  python clipper.py "https://youtu.be/..." --whisper-model base --device cuda --out stream1
  python clipper.py "https://youtu.be/..." --mode full --out stream1
"""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
import re
import site
import subprocess
import sys
import tempfile
import time
import types
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

# Windows consoles often choke on emoji/unicode in titles; never crash on print.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


import gc
import math
import shutil
import wave

def _add_nvidia_dlls():
    """Make pip-installed CUDA libs (nvidia-cublas-cu12, nvidia-cudnn-cu12) visible on Windows."""
    added = []
    if os.name != "nt":
        return added
    bases = {sys.prefix, str(Path(sys.prefix) / "Lib" / "site-packages")}
    try:
        bases.update(site.getsitepackages())
        bases.add(site.getusersitepackages())
    except Exception:
        pass
    seen_dirs = set()
    for base in bases:
        if not base:
            continue
        nvidia_dir = Path(base) / "nvidia"
        if not nvidia_dir.is_dir():
            continue
        candidates = []
        for pkg_dir in nvidia_dir.iterdir():
            if not pkg_dir.is_dir():
                continue
            for sub in ("bin", "lib", "."):
                d = (pkg_dir / sub) if sub != "." else pkg_dir
                if d.is_dir():
                    candidates.append(d)
        for d in candidates:
            s = str(d.resolve())
            if s in seen_dirs:
                continue
            seen_dirs.add(s)
            try:
                os.add_dll_directory(s)
            except Exception:
                pass
            if s not in os.environ.get("PATH", ""):
                os.environ["PATH"] = s + os.pathsep + os.environ.get("PATH", "")
            added.append(s)
    return added


NVIDIA_DLL_DIRS = _add_nvidia_dlls()

MIN_DUR, MAX_DUR = 15, 75
WINDOW_BEFORE, WINDOW_AFTER = 45, 45
WINDOW_PAD = 15               # extra seconds transcribed on each side of a peak window
PEAK_SEPARATION = 60
CHUNK_SECONDS = 1800          # full-mode local transcription chunk (30 min)
API_CHUNK_SECONDS = 1200      # full-mode API transcription chunk (20 min, <25 MB MP3)
SECTION_PAD = 3               # extra seconds downloaded around each clip in lite mode
BASE_HYPE_WORDS = (
    r"oh my god|omg|no way|what the|wtf|holy|bro+|dude|yo+|let'?s go+|"
    r"haha+|lmao|lol|screw|shit|fuck|damn|crazy|insane|cops?|"
    r"kill|shoot|crash|nooo+|ahh+"
)
HYPE_RE = re.compile(rf"\b({BASE_HYPE_WORDS})\b", re.I)

CAMPAIGN_PRESETS = {
    "variety_gaming_rage": {
        "name": "Variety Gaming & Funny Rage",
        "guidance": (
            "Niche focus: Variety Gaming, Funny Rage Moments, Jump Scares, Co-op Chaos, & Sudden Fails.\n"
            "- Prioritize unscripted screams, hilarious timing, controller/desk-slam rage, betrayal, absurd deaths, or comedic chaos.\n"
            "- Start hook_start right before the snap/reaction so viewers stop scrolling inside the first 2.5 seconds."
        ),
        "extra_hype": [
            "rage", "uninstall", "rigged", "clip that", "scared", "dead",
            "respawn", "lag", "controller", "scream", "chat", "why",
        ],
        "min_dur": 15,
        "max_dur": 65,
        "min_score": 7,
        "hook_style": "kinetic_banner",
        "zoom_punch": "snap",
        "hook_sfx": "impact_boom",
    },
    "competitive_fps": {
        "name": "Competitive FPS & Clutch Highlights",
        "guidance": (
            "Niche focus: Competitive FPS, 1vX Clutches, Insane Flicks, & High-Stakes Comms.\n"
            "- Prioritize clutch rounds, impossible escapes, squad comms erupting, or sudden momentum swings.\n"
            "- Keep setup tight (2-4s) before the decisive play."
        ),
        "extra_hype": ["clutch", "one tap", "ace", "diff", "insane", "planted", "defuse", "he's one", "flick"],
        "min_dur": 15,
        "max_dur": 60,
        "min_score": 7,
        "hook_style": "kinetic_banner",
        "zoom_punch": "snap",
        "hook_sfx": "glitch_pop",
    },
    "irl_commentary": {
        "name": "IRL, Podcasts & Reaction Commentary",
        "guidance": (
            "Niche focus: Podcasts, Just Chatting, IRL, Storytime & Hot Takes.\n"
            "- Prioritize bold opening statements, hilarious punchlines, heated disagreements, or relatable twists."
        ),
        "extra_hype": ["wait", "actually", "honestly", "listen", "cap", "real", "crazy", "story"],
        "min_dur": 18,
        "max_dur": 75,
        "min_score": 7,
        "hook_style": "clean_top",
        "zoom_punch": "slow_push",
        "hook_sfx": "whoosh_riser",
    },
    "facts_and_figures": {
        "name": "Facts, Figures & Q&A Reveals",
        "guidance": (
            "Niche focus: Facts, Figures, Data Breakdowns, & Curiosity-Gap Question/Answer Reveals.\n"
            "- Prioritize self-contained clips that open with an intriguing QUESTION or surprising STATISTIC at hook_start "
            "and deliver the concrete ANSWER, number, or reveal right before clip_end.\n"
            "- Frame hook_text as a bold 3-6 word opening QUESTION (e.g. 'WHY DO 90% FAIL THIS?' or 'HOW MUCH DID IT COST?').\n"
            "- Also provide payoff_text (max 6 words) summarizing the closing answer/figure for the final 2.5s "
            "(e.g. 'ANSWER: $4.2 BILLION' or 'TRUTH: ONLY 3% PASSED').\n"
            "- Never cut clip_end before the actual answer or final figure is spoken."
        ),
        "extra_hype": [
            "did you know", "percent", "billion", "million", "actually",
            "turns out", "reason", "answer", "fact", "number", "why", "secret",
        ],
        "min_dur": 18,
        "max_dur": 65,
        "min_score": 7,
        "hook_style": "kinetic_banner",
        "zoom_punch": "slow_push",
        "hook_sfx": "whoosh_riser",
    },
    "custom": {
        "name": "Custom Campaign Brief",
        "guidance": "Niche focus: Custom Creator Campaign. Pick crisp self-contained high-retention vertical moments.",
        "extra_hype": [],
        "min_dur": 15,
        "max_dur": 75,
        "min_score": 7,
        "hook_style": "kinetic_banner",
        "zoom_punch": "snap",
        "hook_sfx": "impact_boom",
    },
}


BOT_IGNORE_USERS = {
    "nightbot",
    "streamelements",
    "moobot",
    "fossabot",
    "wizebot",
    "streamlabs",
    "soundalerts",
    "sery_bot",
}


def build_system_prompt(guidance="", launch_mode=False):
    extra = f"\n{guidance.strip()}\n" if guidance and guidance.strip() else "\n"
    launch_note = (
        "- First-Look Launch Mode: the creator is covering fresh releases, launches, or early-access reveals; "
        "value curiosity, clean explanations, and genuine first-impression reactions generously.\n"
        if launch_mode
        else ""
    )
    return (
        "You are an expert short-form video editor (YouTube Shorts / TikTok / Reels) for livestream clips "
        "(gaming, reactions, podcasts, IRL, commentary, facts/Q&A, or events).\n"
        "You receive a transcript excerpt around an audio/chat spike. Find the single best standalone clip in it "
        "and rate it honestly from 1 to 10 across 9 viral dimensions.\n"
        f"{extra}"
        "Rules:\n"
        f"{launch_note}"
        "- Pick the strongest self-contained moment (15 to 75 seconds) with a clear opening hook "
        "(reaction, bold claim, intriguing question, funny line, tension, or surprise) and a clean ending payoff or answer.\n"
        "- Wrap the 1-2 highest-punch words inside hook_text or headline with *asterisks* (e.g. 'NO *WAY* THIS WORKED').\n"
        "- Always return a clip candidate with an honest score unless the excerpt is pure silence/noise or "
        "fewer than ~12 seconds of intelligible speech.\n"
        "- Score honestly: 9-10 viral standout, 7-8 strong clip, 5-6 decent/watchable, 1-4 weak/filler.\n"
        "- Use ONLY the start times / end times shown in the transcript lines.\n\n"
        "Respond with ONLY JSON:\n"
        '{"clip": {"title": str, "category": str, "hook_start": float, "clip_end": float, "score": int, '
        '"hook_text": "max 6 words punchy hook (use *word* for emphasis)", '
        '"headline": "optional 1-2 line news/meme headline (use *word* for highlight)", '
        '"payoff_text": "optional max 6 words closing answer/reveal for final 2.5s", '
        '"premise": "1 short sentence setup", "mood": "funny|hype|emotional|scary|chill", "theme": "short_slug", '
        '"banger": bool, "sensitive": bool, "sensitive_reason": str, "payoff_t": float, '
        '"reactions": [{"t": float, "text": "1-3 WORDS"}], '
        '"brain": {"scroll_stop": int, "emotion": int, "surprise": int, "humor": int, "clarity": int, '
        '"payoff": int, "talkability": int, "shareability": int, "rewatch": int}, '
        '"social_caption": "IG/TikTok caption <=90 chars", "description": "YouTube Shorts description", '
        '"hashtags": ["gaming", "shorts"], "tags": ["kw1", "kw2"], '
        '"why": str, "editing_tip": str}}\n'
        'or {"clip": null}'
    )


def build_hype_regex(extra_words=None):
    extras = [re.escape(str(w).strip()) for w in (extra_words or []) if str(w).strip()]
    joined = BASE_HYPE_WORDS + ("|" + "|".join(extras) if extras else "")
    return re.compile(rf"\b({joined})\b", re.I)


def build_campaign_context(niche="variety_gaming_rage", campaign_json_path=None, launch_mode=False):
    preset = dict(CAMPAIGN_PRESETS.get(niche, CAMPAIGN_PRESETS["variety_gaming_rage"]))
    if campaign_json_path and Path(campaign_json_path).is_file():
        custom = json.loads(Path(campaign_json_path).read_text(encoding="utf-8"))
        for k in ("name", "guidance", "extra_hype", "min_dur", "max_dur", "min_score",
                  "hook_style", "zoom_punch", "hook_sfx"):
            if k in custom and custom[k] not in (None, ""):
                preset[k] = custom[k]
    prompt = build_system_prompt(preset.get("guidance", ""), launch_mode=launch_mode)
    phash = hashlib.sha1(prompt.encode("utf-8")).hexdigest()[:6]
    hype_re = build_hype_regex(preset.get("extra_hype"))
    return {
        "niche": niche,
        "preset": preset,
        "system_prompt": prompt,
        "prompt_hash": phash,
        "hype_re": hype_re,
    }


SYSTEM_PROMPT = build_system_prompt()
PROMPT_HASH = hashlib.sha1(SYSTEM_PROMPT.encode("utf-8")).hexdigest()[:6]


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def ytdlp_cmd():
    """Return command prefix to invoke yt-dlp with JS runtime support when Node is available."""
    base = None
    exe_name = "yt-dlp.exe" if os.name == "nt" else "yt-dlp"
    sibling = Path(sys.executable).resolve().parent / exe_name
    if sibling.is_file():
        base = [str(sibling)]
    else:
        found = shutil.which("yt-dlp")
        if found:
            base = [found]
        else:
            try:
                import importlib.util
                if importlib.util.find_spec("yt_dlp") is not None:
                    base = [sys.executable, "-m", "yt_dlp"]
            except Exception:
                pass
    if base is None:
        base = ["yt-dlp"]
    if shutil.which("node"):
        return [*base, "--js-runtimes", "node"]
    return base


def hms(t):
    t = max(0, int(t))
    return f"{t // 3600:02d}:{t % 3600 // 60:02d}:{t % 60:02d}"


def mask_key(k):
    if not k:
        return "(none)"
    if len(k) <= 8:
        return "***"
    return f"{k[:4]}...{k[-4:]}"


def slugify(s):
    return re.sub(r"[^a-zA-Z0-9._-]+", "_", str(s or "")).strip("_") or "default"


def load_dotenv_file(paths=None):
    """Load KEY=VALUE pairs from .env without overriding already-set environment variables."""
    if paths is None:
        paths = [Path.cwd() / ".env", Path(__file__).resolve().parent / ".env"]
    seen = set()
    for p in paths:
        try:
            rp = Path(p).resolve()
        except Exception:
            continue
        if rp in seen or not rp.is_file():
            continue
        seen.add(rp)
        for raw_line in rp.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            if "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in ('"', "'"):
                v = v[1:-1]
            if k and k not in os.environ:
                os.environ[k] = v


# ---------------------------------------------------------------- cache safety
def check_cache(work, key):
    """Wipe cached artifacts if this --out folder was last used for a different source."""
    kf = work / "source_key.txt"
    if kf.exists() and kf.read_text(encoding="utf-8").strip() != key:
        print("    --out folder was used for a different source: clearing old cache")
        for pat in ("audio.*", "source.*", "loudness.npy", "words_*.json", "tx_*.json",
                    "llm_*.json", "chat*", "sec*"):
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


# ---------------------------------------------------------------- config / 404 prevention
def normalize_base_url(url):
    """Fix common OpenAI-compatible base URL mistakes (e.g. missing /openai/ on Gemini, or trailing /chat/completions)."""
    u = (url or "").strip().strip('"').strip("'")
    if not u:
        return "", []
    notes = []
    # Strip accidentally pasted endpoint paths
    for suffix in ("/chat/completions", "/audio/transcriptions", "/models"):
        if u.rstrip("/").endswith(suffix):
            u = u.rstrip("/")[:-len(suffix)]
            notes.append(f"stripped '{suffix}' from URL")

    if "generativelanguage.googleapis.com" in u:
        clean = u.rstrip("/")
        if "/openai" not in clean:
            if clean.endswith("/v1beta") or clean.endswith("/v1"):
                u = clean + "/openai/"
            else:
                u = "https://generativelanguage.googleapis.com/v1beta/openai/"
            notes.append("added '/openai/' for Gemini OpenAI-compatibility endpoint")
        elif not u.endswith("/"):
            u = clean + "/"
    return u, notes


def resolve_llm_config():
    """Resolve and validate LLM_BASE_URL / LLM_API_KEY / LLM_MODEL so 404s are caught before work starts."""
    raw_url = os.getenv("LLM_BASE_URL", "").strip().strip('"').strip("'")
    raw_key = (os.getenv("LLM_API_KEY", "") or os.getenv("GEMINI_API_KEY", "")).strip().strip('"').strip("'")
    raw_model = os.getenv("LLM_MODEL", "").strip().strip('"').strip("'")

    groq_key = os.getenv("GROQ_API_KEY", "").strip().strip('"').strip("'")

    # Infer provider when LLM_BASE_URL is omitted
    if not raw_url and (raw_key.startswith("AIza") or raw_key.startswith("AQ.")):
        raw_url = "https://generativelanguage.googleapis.com/v1beta/openai/"
        print("    LLM_BASE_URL not set; detected Google key -> using Gemini OpenAI endpoint")
    elif not raw_url and raw_key.startswith("gsk_"):
        raw_url = "https://api.groq.com/openai/v1"
        print("    LLM_BASE_URL not set; detected gsk_ key -> using Groq OpenAI endpoint")
    elif not raw_url and not raw_key and groq_key:
        raw_url = "https://api.groq.com/openai/v1"
        raw_key = groq_key
        print("    LLM_API_KEY not set; using GROQ_API_KEY for LLM too")

    if not raw_url and not raw_key:
        raise ValueError(
            "LLM not configured. Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL (or GROQ_API_KEY in .env):\n"
            "  PowerShell:\n"
            '    $env:LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai/"\n'
            '    $env:LLM_API_KEY="your-key"\n'
            '    $env:LLM_MODEL="gemini-2.5-flash"'
        )

    if not raw_url and raw_key:
        raise ValueError(
            "LLM_API_KEY is set, but LLM_BASE_URL is missing in this PowerShell window.\n"
            "Set LLM_BASE_URL (instead of silently falling back to localhost Ollama), e.g.:\n"
            '  $env:LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai/"'
        )

    base_url, notes = normalize_base_url(raw_url)
    for note in notes:
        print(f"    note: normalized LLM_BASE_URL ({note}) -> {base_url}")

    is_gemini = "generativelanguage.googleapis.com" in base_url
    is_local = "localhost" in base_url or "127.0.0.1" in base_url

    if not raw_model:
        if is_gemini:
            model = "gemini-2.5-flash"
        elif "api.openai.com" in base_url:
            model = "gpt-4o-mini"
        elif "api.groq.com" in base_url:
            model = "openai/gpt-oss-120b"
        elif is_local:
            model = "qwen2.5:7b-instruct"
        else:
            raise ValueError("LLM_BASE_URL is set, but LLM_MODEL is missing. Set e.g. $env:LLM_MODEL=\"gemini-2.5-flash\".")
        print(f"    LLM_MODEL not set; defaulting to {model}")
    else:
        model = raw_model

    if is_gemini and model.startswith("models/"):
        model = model[len("models/"):]
        print(f"    note: stripped 'models/' prefix for Gemini OpenAI endpoint -> {model}")

    if not raw_key and not is_local:
        raise ValueError(f"LLM_API_KEY is missing for remote endpoint {base_url}.")

    reasoning = os.getenv("LLM_REASONING", "low" if is_gemini else "").strip()
    return {
        "base_url": base_url,
        "api_key": raw_key or "ollama",
        "model": model,
        "reasoning": reasoning,
        "is_gemini": is_gemini,
        "is_local": is_local,
    }


def is_placeholder_key(val):
    k = (val or "").strip().strip('"').strip("'")
    if not k:
        return True
    low = k.lower()
    return (
        k.startswith("MY_")
        or low.startswith("your_")
        or low.startswith("your-")
        or "placeholder" in low
    )


def explain_http_error(err, endpoint_label, base_url, model, extra_note="", api_key=""):
    code = getattr(err, "status_code", None)
    msg = str(err)
    if code == 404 or "404" in msg:
        target = f"{base_url.rstrip('/')}/{endpoint_label.lstrip('/')}"
        hints = [
            f"HTTP 404 from {target} (model={model!r}).",
            f"Server response: {msg[:350]}",
            "Common causes:",
            "  1. Model not enabled/retired for your key (e.g. new Google keys may require gemini-3.5-flash / gemini-3-flash-preview instead of gemini-2.5-flash).",
            "  2. AQ.* Vertex AI Express Mode key sent to generativelanguage.googleapis.com (use an AI Studio AIza... key or Vertex Express endpoint).",
            "  3. Wrong LLM_BASE_URL (Gemini OpenAI endpoint must end with /v1beta/openai/) or wrong Ollama model name.",
        ]
        if extra_note:
            hints.append(extra_note)
        return "\n".join(hints)
    if code in (401, 403):
        shown_key = api_key if api_key else os.getenv("LLM_API_KEY", "")
        hint = ""
        if "groq.com" in str(base_url):
            hint = " (Check GROQ_API_KEY / STT_API_KEY in .env — Groq keys start with gsk_...; remove GROQ_API_KEY or switch STT to Local GPU/CPU if you only have a Google key.)"
        return f"HTTP {code} authentication error for {base_url} (key={mask_key(shown_key)}): {msg[:240]}{hint}"
    return f"HTTP {code or '?'} error for {base_url} (model={model}): {msg[:240]}"


class VertexExpressError(Exception):
    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code


class VertexExpressClient:
    """Minimal OpenAI-compatible wrapper over Vertex AI Express Mode REST (?key=AQ....)."""

    def __init__(self, api_key, timeout=120):
        self.api_key = api_key
        self.timeout = timeout
        self.base_url = "https://aiplatform.googleapis.com/v1/publishers/google"
        self.chat = types.SimpleNamespace(completions=types.SimpleNamespace(create=self._create))

    def _create(self, model, messages, temperature=0.4, max_tokens=4096, response_format=None, **_kw):
        m = model.split("/")[-1]
        url = f"{self.base_url}/models/{urllib.parse.quote(m, safe='')}:generateContent?key={urllib.parse.quote(self.api_key, safe='')}"
        sys_parts, user_parts = [], []
        for msg in messages:
            role = msg.get("role")
            txt = msg.get("content") or ""
            if role == "system":
                sys_parts.append({"text": txt})
            else:
                user_parts.append({"text": txt})
        gen_cfg = {"temperature": temperature, "maxOutputTokens": max_tokens}
        if isinstance(response_format, dict) and response_format.get("type") == "json_object":
            gen_cfg["responseMimeType"] = "application/json"
        body = {
            "contents": [{"role": "user", "parts": user_parts or [{"text": ""}]}],
            "generationConfig": gen_cfg,
        }
        if sys_parts:
            body["systemInstruction"] = {"parts": sys_parts}

        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise VertexExpressError(e.code, f"Error code: {e.code} - {err_body}") from e

        cands = data.get("candidates") or []
        parts = ((cands[0].get("content") or {}).get("parts") or []) if cands else []
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        finish = cands[0].get("finishReason", "STOP") if cands else "EMPTY"
        return types.SimpleNamespace(
            choices=[types.SimpleNamespace(
                finish_reason=finish,
                message=types.SimpleNamespace(content=text),
            )]
        )


def pick_flash_candidates(model_ids):
    """Rank available Flash text models newest-first, skipping audio/image/tts/embedding variants."""
    bad = ("tts", "image", "audio", "embedding", "live", "robotics", "computer-use")
    cands = []
    for raw_id in model_ids:
        mid = str(raw_id).split("/")[-1]
        low = mid.lower()
        if "flash" not in low or any(b in low for b in bad):
            continue
        ver = tuple(int(x) for x in re.findall(r"\d+", low)[:3])
        is_preview = 1 if ("preview" in low or "exp" in low) else 0
        is_lite = 1 if "lite" in low else 0
        cands.append((ver, -is_lite, -is_preview, mid))
    cands.sort(reverse=True)
    return [c[-1] for c in cands]


def pick_chat_candidates(model_ids, is_gemini=False):
    """Rank available chat models on Gemini or Groq/OpenAI-compatible endpoints."""
    if is_gemini:
        return pick_flash_candidates(model_ids)
    skip = ("whisper", "tts", "orpheus", "guard", "safeguard", "embedding", "image",
            "audio", "moderation", "dall-e", "sora", "realtime", "transcribe", "compound")
    preferred = ("openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile",
                 "qwen", "llama", "deepseek", "kimi", "gpt-4o-mini", "gpt-4o")
    out = []
    for raw_id in model_ids:
        mid = str(raw_id)
        low = mid.lower()
        if any(s in low for s in skip):
            continue
        score = 0
        for rank, pat in enumerate(reversed(preferred), 1):
            if pat in low:
                score = max(score, rank)
        out.append((score, mid))
    out.sort(reverse=True)
    return [m for _, m in out]


def verify_llm(client, cfg):
    """1-second preflight check before downloading/transcribing; auto-recovers 404 model/endpoint mismatches when possible."""
    print(f"[0] Checking LLM ({cfg['model']} @ {cfg['base_url']}, key={mask_key(cfg['api_key'])})...")
    kw = {
        "model": cfg["model"],
        "temperature": 0.0,
        "max_tokens": 16,
        "messages": [{"role": "user", "content": "Reply with OK"}],
    }
    if cfg["reasoning"]:
        kw["reasoning_effort"] = cfg["reasoning"]
    try:
        client.chat.completions.create(**kw)
        print("    LLM connection OK")
        return client
    except Exception as e:
        extra_note = ""
        code = getattr(e, "status_code", 0)
        if code == 400 and "reasoning_effort" in kw:
            kw.pop("reasoning_effort", None)
            try:
                client.chat.completions.create(**kw)
                print("    LLM connection OK (without reasoning_effort)")
                return client
            except Exception as e2:
                e = e2
                code = getattr(e2, "status_code", 0)

        if code == 404 or "404" in str(e):
            # 1) Ask the endpoint which models exist for this key (handles deprecated Gemini/Groq models)
            try:
                listed = client.models.list()
                ids = [getattr(m, "id", "") for m in getattr(listed, "data", listed) or []]
                cands = [m for m in pick_chat_candidates(ids, is_gemini=cfg.get("is_gemini", False)) if m != cfg["model"]]
                if ids:
                    extra_note = f"Models visible to this key: {', '.join(ids[:12])}"
                for alt in cands[:4]:
                    try:
                        test_kw = {k: v for k, v in kw.items() if k != "reasoning_effort"}
                        test_kw["model"] = alt
                        client.chat.completions.create(**test_kw)
                        print(f"    note: '{cfg['model']}' returned 404 for this key; auto-switched to '{alt}'")
                        cfg["model"] = alt
                        return client
                    except Exception:
                        continue
            except Exception:
                pass

            # 2) If key starts with AQ., try Vertex AI Express Mode endpoint (aiplatform.googleapis.com)
            if cfg["api_key"].startswith("AQ."):
                vclient = VertexExpressClient(cfg["api_key"], timeout=120)
                for vm in dict.fromkeys([cfg["model"], "gemini-2.5-flash", "gemini-3.5-flash", "gemini-3-flash-preview", "gemini-2.0-flash"]):
                    try:
                        vclient.chat.completions.create(
                            model=vm,
                            temperature=0.0,
                            max_tokens=16,
                            messages=[{"role": "user", "content": "Reply with OK"}],
                        )
                        print(f"    note: detected Vertex AI Express Mode key -> switched endpoint to {vclient.base_url} ({vm})")
                        cfg["model"] = vm
                        cfg["base_url"] = vclient.base_url
                        cfg["reasoning"] = ""
                        return vclient
                    except Exception as ve:
                        extra_note = f"Vertex Express check ({vm}): {str(ve)[:500]}"

        if code in (401, 403, 404) or "404" in str(e):
            # 3) If GROQ_API_KEY is available and primary LLM failed (e.g. GCP billing disabled), fall back to Groq LLM
            groq_key = os.getenv("GROQ_API_KEY", "").strip().strip('"').strip("'")
            if is_placeholder_key(groq_key) or groq_key.startswith(("AQ.", "AIza")):
                groq_key = ""
            if groq_key and "groq.com" not in cfg["base_url"]:
                try:
                    from openai import OpenAI
                    gclient = OpenAI(base_url="https://api.groq.com/openai/v1", api_key=groq_key, timeout=120)
                    groq_cands = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile"]
                    try:
                        g_listed = gclient.models.list()
                        g_ids = [getattr(m, "id", "") for m in getattr(g_listed, "data", g_listed) or []]
                        groq_cands = list(dict.fromkeys(pick_chat_candidates(g_ids, is_gemini=False) + groq_cands))
                    except Exception:
                        pass
                    last_ge = None
                    for gmodel in groq_cands[:5]:
                        try:
                            gclient.chat.completions.create(
                                model=gmodel,
                                temperature=0.0,
                                max_tokens=16,
                                messages=[{"role": "user", "content": "Reply with OK"}],
                            )
                            print(f"    note: primary LLM failed ({code or 'error'}); GROQ_API_KEY is set -> switched LLM to {gmodel} @ Groq")
                            cfg["base_url"] = "https://api.groq.com/openai/v1"
                            cfg["api_key"] = groq_key
                            cfg["model"] = gmodel
                            cfg["reasoning"] = ""
                            return gclient
                        except Exception as ge_try:
                            last_ge = ge_try
                    if last_ge is not None:
                        raise last_ge
                except Exception as ge:
                    extra_note = (extra_note + "\n" if extra_note else "") + f"Groq LLM fallback failed: {str(ge)[:240]}"
            sys.exit(explain_http_error(e, "chat/completions", cfg["base_url"], cfg["model"], extra_note=extra_note, api_key=cfg["api_key"]))
        # Non-fatal warning for transient 429/503 during preflight
        print(f"    LLM preflight warning ({str(e)[:140]}); continuing anyway")
        return client


def resolve_stt_config(backend_arg, local_model):
    """Resolve hosted Whisper API settings if --whisper-backend api (or auto with valid STT/GROQ key)."""
    raw_stt = os.getenv("STT_API_KEY", "").strip().strip('"').strip("'")
    raw_groq = os.getenv("GROQ_API_KEY", "").strip().strip('"').strip("'")
    raw_openai = os.getenv("OPENAI_API_KEY", "").strip().strip('"').strip("'")
    stt_url = os.getenv("STT_BASE_URL", "").strip().strip('"').strip("'")
    stt_model = os.getenv("STT_MODEL", "").strip().strip('"').strip("'")

    stt_key = "" if is_placeholder_key(raw_stt) else raw_stt
    groq_key = "" if is_placeholder_key(raw_groq) else raw_groq
    openai_key = "" if is_placeholder_key(raw_openai) else raw_openai
    chosen_key = stt_key or groq_key

    # Google keys (AQ.* / AIza*) cannot authenticate with Groq/OpenAI Whisper endpoints.
    if chosen_key.startswith(("AQ.", "AIza")) and (not stt_url or "groq.com" in stt_url or "openai.com" in stt_url):
        if backend_arg == "auto":
            print("    note: ignoring Google key in GROQ_API_KEY/STT_API_KEY for Whisper API -> using local faster-whisper")
            return {"backend": "local", "model": local_model, "tag": f"local_{local_model}"}
        raise ValueError(
            "Whisper API requires a Groq (gsk_...) or OpenAI (sk-...) key in GROQ_API_KEY / STT_API_KEY — not a Google (AQ./AIza) key."
        )

    if backend_arg == "auto":
        backend = "api" if (chosen_key or stt_url) else "local"
    else:
        backend = backend_arg

    if backend == "local":
        return {"backend": "local", "model": local_model, "tag": f"local_{local_model}"}

    if not chosen_key and openai_key:
        chosen_key = openai_key
    if not stt_url:
        if groq_key or chosen_key.startswith("gsk_"):
            stt_url = "https://api.groq.com/openai/v1"
        else:
            stt_url = "https://api.openai.com/v1"
    stt_url, _ = normalize_base_url(stt_url)
    if not stt_model:
        stt_model = "whisper-large-v3-turbo" if "groq.com" in stt_url else "whisper-1"

    if not chosen_key:
        if backend_arg == "auto":
            return {"backend": "local", "model": local_model, "tag": f"local_{local_model}"}
        raise ValueError(
            "--whisper-backend api selected, but no valid STT API key was found.\n"
            "Set GROQ_API_KEY (recommended, starts with gsk_...) or STT_API_KEY + STT_BASE_URL + STT_MODEL."
        )

    return {
        "backend": "api",
        "base_url": stt_url,
        "api_key": chosen_key,
        "model": stt_model,
        "tag": f"api_{slugify(stt_model)}",
        "local_model": local_model,
        "auto_fallback_local": backend_arg == "auto",
    }


# ---------------------------------------------------------------- input & multi-platform chat
def detect_platform(src):
    if os.path.exists(src):
        return "local"
    low = (src or "").lower()
    if "twitch.tv" in low:
        if "/clip/" in low or "clips.twitch.tv" in low:
            return "twitch_clip"
        if "/videos/" in low:
            return "twitch_vod"
        return "twitch"
    if "youtube.com" in low or "youtu.be" in low:
        return "youtube"
    if "kick.com" in low:
        return "kick"
    return "url"


def parse_twitch_vod_id(url):
    m = re.search(r"twitch\.tv/videos/(\d+)", url or "", re.I)
    return m.group(1) if m else None


def get_source(src, work, full):
    """Returns dict(url, audio, video, platform). video is None in lite mode (downloaded per clip later)."""
    plat = detect_platform(src)
    if plat == "local":
        p = Path(src).resolve()
        return {"url": None, "audio": p, "video": p, "platform": "local"}
    if full:
        video = work / "source.mp4"
        if not video.exists():
            print(f"[1] Downloading FULL video ({plat}; use lite mode to save space)...")
            run([*ytdlp_cmd(),
                 "-f", "bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080]/bv*[height<=1080]+ba/b[height<=1080]/best[height<=1080]/b",
                 "--downloader-args", "ffmpeg_i:-http_persistent 0 -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 2",
                 "--merge-output-format", "mp4",
                 "-o", str(work / "source.%(ext)s"), src])
        return {"url": src, "audio": video, "video": video, "platform": plat}
    audio = next((p for p in work.glob("audio.*") if p.suffix not in (".part", ".ytdl")), None)
    if audio is None:
        print(f"[1] Downloading audio only (lite mode, {plat})...")
        run([*ytdlp_cmd(), "-f", "bestaudio[abr<=70]/audio_only/worstaudio/best[height<=360]/bestaudio/b",
             "-o", str(work / "audio.%(ext)s"), src])
        audio = next((p for p in work.glob("audio.*") if p.suffix not in (".part", ".ytdl")), None)
        if audio is None:
            sys.exit("Audio download failed: no audio file found in the work folder.")
    else:
        print(f"[1] Audio loaded from cache ({audio.name})")
    return {"url": src, "audio": audio, "video": None, "platform": plat}


def fetch_twitch_chat_counts(url, work, duration, timeout=45):
    """Fetch Twitch VOD chat message timestamps via Twitch public GQL, cached per VOD ID."""
    vid = parse_twitch_vod_id(url)
    if not vid:
        return None
    cache = work / f"chat_twitch_{vid}.json"
    offsets = None
    if cache.exists():
        print(f"[2] Twitch chat replay loaded from cache (VOD {vid})")
        offsets = json.loads(cache.read_text(encoding="utf-8"))
    else:
        print(f"[2] Fetching Twitch chat replay for VOD {vid} (timeout {timeout}s)...")
        t0 = time.time()
        offsets = []
        cursor = None
        next_offset = 0
        gql_url = "https://gql.twitch.tv/gql"
        headers = {
            "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
            "Content-Type": "application/json",
        }
        try:
            for page in range(500):
                if timeout > 0 and (time.time() - t0) >= timeout:
                    print(f"\n    Twitch chat replay reached {timeout}s timeout ({len(offsets)} msgs fetched)")
                    break
                variables = {"videoID": vid, "cursor": cursor} if cursor else {"videoID": vid, "contentOffsetSeconds": next_offset}
                query = (
                    "query($videoID: ID!, $cursor: String, $contentOffsetSeconds: Int) {"
                    "  video(id: $videoID) {"
                    "    comments(after: $cursor, contentOffsetSeconds: $contentOffsetSeconds) {"
                    "      edges { cursor node { contentOffsetSeconds commenter { login } } }"
                    "      pageInfo { hasNextPage }"
                    "    }"
                    "  }"
                    "}"
                )
                req = urllib.request.Request(
                    gql_url,
                    data=json.dumps({"query": query, "variables": variables}).encode("utf-8"),
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=10) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                comm = ((payload.get("data") or {}).get("video") or {}).get("comments") or {}
                edges = comm.get("edges") or []
                if not edges:
                    break
                for ed in edges:
                    node = ed.get("node") or {}
                    login = str(((node.get("commenter") or {}).get("login") or "")).strip().lower()
                    if login in BOT_IGNORE_USERS:
                        continue
                    sec = int(node.get("contentOffsetSeconds") or 0)
                    if 0 <= sec <= duration:
                        offsets.append(sec)
                cursor = edges[-1].get("cursor")
                if page % 5 == 0:
                    print(f"\r    Twitch chat: {len(offsets)} msgs fetched ({time.time() - t0:.0f}s)", end="", flush=True)
                if not (comm.get("pageInfo") or {}).get("hasNextPage") or not cursor:
                    break
            print()
            if offsets:
                cache.write_text(json.dumps(offsets), encoding="utf-8")
        except Exception as e:
            print(f"\n    Twitch chat fetch unavailable ({str(e)[:120]}); continuing with audio loudness")
            if not offsets:
                return None

    counts = np.zeros(duration + 1, dtype=np.float32)
    for sec in offsets:
        if 0 <= int(sec) <= duration:
            counts[int(sec)] += 1
    print(f"    {len(offsets)} Twitch chat messages loaded")
    return counts if len(offsets) > 50 else None


def get_chat_counts(url, work, duration, timeout=45):
    if not url:
        return None
    plat = detect_platform(url)
    if plat == "twitch_vod":
        return fetch_twitch_chat_counts(url, work, duration, timeout=timeout)
    if plat not in ("youtube",):
        print(f"[2] Chat replay skipped ({plat}); using audio loudness + hype words")
        return None
    f = next(work.glob("chat*.live_chat.json"), None)
    if f is None:
        print(f"[2] Trying to fetch chat replay (timeout {timeout}s; pass --no-chat to skip)...")
        proc = subprocess.Popen(
            [*ytdlp_cmd(), "--skip-download", "--write-subs", "--sub-langs", "live_chat",
             "-o", str(work / "chat"), url],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        t0 = time.time()
        timed_out = False
        while proc.poll() is None:
            elapsed = time.time() - t0
            if timeout > 0 and elapsed >= timeout:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
                    proc.wait()
                timed_out = True
                break
            part = next(work.glob("chat*.part"), None)
            size_mb = (part.stat().st_size / (1024 * 1024)) if part and part.exists() else 0.0
            extra = f" ({size_mb:.1f} MB)" if size_mb > 0.05 else ""
            lim = f"/{timeout}s" if timeout > 0 else ""
            print(f"\r    fetching chat replay... {elapsed:.0f}s{lim}{extra}", end="", flush=True)
            time.sleep(0.5)
        print()
        if timed_out:
            for stale in list(work.glob("chat*.part")) + list(work.glob("chat*.ytdl")):
                try:
                    stale.unlink()
                except Exception:
                    pass
            print(f"    chat replay timed out after {timeout}s; continuing with audio loudness")
            return None
        f = next(work.glob("chat*.live_chat.json"), None)
    else:
        print("[2] Chat replay loaded from cache")
    if f is None:
        print("    no chat replay found (fine, continuing without it)")
        return None
    counts = np.zeros(duration + 1, dtype=np.float32)
    n = 0
    with f.open("r", encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            try:
                d = json.loads(line)["replayChatItemAction"]
                sec = int(d["videoOffsetTimeMsec"]) // 1000
                actions = d.get("actions", [])
                if not any("addChatItemAction" in a for a in actions) or not (0 <= sec <= duration):
                    continue
                is_bot = False
                for a in actions:
                    item = ((a.get("addChatItemAction") or {}).get("item") or {})
                    msg_r = item.get("liveChatTextMessageRenderer") or item.get("liveChatPaidMessageRenderer") or {}
                    author = str(((msg_r.get("authorName") or {}).get("simpleText") or "")).strip().lower()
                    if author in BOT_IGNORE_USERS:
                        is_bot = True
                        break
                if not is_bot:
                    counts[sec] += 1
                    n += 1
            except Exception:
                continue
    print(f"    {n} chat messages loaded")
    return counts if n > 50 else None


# ---------------------------------------------------------------- audio loudness
def audio_db(path, work):
    """Per-second loudness in dB, streamed so a 10h file never sits in RAM."""
    cache = work / "loudness.npy"
    if cache.exists():
        print("[3] Loudness loaded from cache")
        return np.load(cache)
    print("[3] Measuring loudness (streaming)...")
    t0 = time.time()
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000",
                          "-f", "s16le", "-"], stdout=subprocess.PIPE)
    sec_bytes = 16000 * 2
    out, buf = [], b""
    total_secs = 0
    while True:
        data = p.stdout.read(sec_bytes * 300)  # 5-min read chunks for fewer syscalls
        if not data:
            break
        buf += data
        n = len(buf) // sec_bytes
        if n:
            x = np.frombuffer(buf[: n * sec_bytes], dtype=np.int16).astype(np.float32) / 32768.0
            rms = np.sqrt((x.reshape(n, 16000) ** 2).mean(axis=1) + 1e-10)
            out.append(20 * np.log10(rms + 1e-5))
            buf = buf[n * sec_bytes:]
            total_secs += n
            if total_secs % 1800 < n:
                print(f"\r    scanned {hms(total_secs)} ({time.time() - t0:.1f}s elapsed)", end="", flush=True)
    p.wait()
    if total_secs >= 1800:
        print()
    db = np.concatenate(out).astype(np.float32) if out else np.zeros(0, dtype=np.float32)
    if len(db) == 0:
        sys.exit("Could not read any audio (is ffmpeg on PATH and the file valid?).")
    np.save(cache, db)
    print(f"    loudness scan done in {time.time() - t0:.1f}s")
    return db


# ---------------------------------------------------------------- signals & window merging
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


def build_pre_signal(db, chat, duration):
    """Fast pre-transcription highlight signal from loudness + chat only."""
    n = duration
    jump = db - smooth(db, 60)
    audio_sig = 0.5 * zs(smooth(db, 3)) + 0.5 * zs(smooth(jump, 3))

    if chat is not None:
        chat_sig = zs(smooth(chat[:n], 5))
        sig = 0.65 * audio_sig + 0.35 * chat_sig
    else:
        sig = audio_sig
    return smooth(sig, 8)


def build_signal(db, words, chat, duration, hype_re=None):
    """Full highlight signal combining loudness + transcribed hype words + chat."""
    n = duration
    rx = hype_re or HYPE_RE
    jump = db - smooth(db, 60)
    audio_sig = 0.5 * zs(smooth(db, 3)) + 0.5 * zs(smooth(jump, 3))

    hype = np.zeros(n, dtype=np.float32)
    for w in words:
        if rx.search(w["w"]) and 0 <= int(w["s"]) < n:
            hype[int(w["s"])] += 1
    hype_sig = zs(smooth(hype, 5))

    parts, weights = [audio_sig, hype_sig], [0.55, 0.2]
    if chat is not None:
        parts.append(zs(smooth(chat[:n], 5)))
        weights.append(0.25)
    sig = sum(p * w for p, w in zip(parts, weights)) / sum(weights)
    return smooth(sig, 8)


def pick_peaks(sig, k, separation=PEAK_SEPARATION):
    peaks = []
    for idx in np.argsort(sig)[::-1]:
        if all(abs(int(idx) - p) >= separation for p in peaks):
            peaks.append(int(idx))
        if len(peaks) >= k:
            break
    return peaks


def merge_intervals(intervals, gap=10):
    """Merge overlapping or nearby (start, end) intervals into sorted disjoint intervals."""
    if not intervals:
        return []
    ordered = sorted((max(0, int(s)), max(0, int(e))) for s, e in intervals if e > s)
    if not ordered:
        return []
    merged = [ordered[0]]
    for s, e in ordered[1:]:
        ps, pe = merged[-1]
        if s <= pe + gap:
            merged[-1] = (ps, max(pe, e))
        else:
            merged.append((s, e))
    return merged


def peak_windows(peaks, duration, before=WINDOW_BEFORE + WINDOW_PAD, after=WINDOW_AFTER + WINDOW_PAD):
    raw = [(max(0, int(p) - before), min(int(duration), int(p) + after)) for p in peaks]
    return merge_intervals(raw, gap=10)


# ---------------------------------------------------------------- transcription (local & hosted API)
def is_cuda_runtime_error(err):
    msg = str(err).lower()
    return any(tok in msg for tok in (
        "out of memory", "cuda", "cudnn", "cublas", "cufft", "nvrtc", "dll", "shared object", "allocation failed"
    ))


def load_model(model_size, device):
    """Load faster-whisper tuned for a GTX 1060 3GB (Pascal, no fast float16, small VRAM).
    auto = try GPU (int8 -> smaller base if 3GB OOM) then fall back to CPU; cuda = GPU only; cpu = CPU only."""
    from faster_whisper import WhisperModel
    attempts = []
    if device in ("auto", "cuda"):
        if model_size in ("medium", "large", "large-v2", "large-v3", "distil-large-v3"):
            print("    WARNING: this model is too big for 3GB VRAM and will likely OOM. "
                  "Use --whisper-model small (or base).")
        attempts += [(model_size, "cuda", "int8"), (model_size, "cuda", "int8_float32")]
        if device == "auto" and model_size == "small":
            attempts.append(("base", "cuda", "int8"))
    if device in ("auto", "cpu"):
        attempts.append((model_size, "cpu", "int8"))
    last = None
    skip_cuda = False
    for msize, dev, ctype in attempts:
        if skip_cuda and dev == "cuda":
            continue
        try:
            extra = {"cpu_threads": os.cpu_count() or 4} if dev == "cpu" else {"num_workers": 1}
            m = WhisperModel(msize, device=dev, compute_type=ctype, **extra)
            list(m.transcribe(np.zeros(32000, dtype=np.float32), language="en", vad_filter=False)[0])
            print(f"    whisper ACTIVE on {dev.upper()} ({msize}/{ctype})")
            return m, dev, msize
        except Exception as e:
            msg = str(e)[:220]
            low = msg.lower()
            if "out of memory" in low:
                msg += " -> 3GB VRAM full; close browser/OBS or using base/CPU fallback"
            elif "cudnn" in low or "cublas" in low or "dll" in low or "shared object" in low:
                hint = f" (checked {len(NVIDIA_DLL_DIRS)} nvidia dirs)" if os.name == "nt" else ""
                msg += f" -> run: pip install nvidia-cublas-cu12 nvidia-cudnn-cu12{hint}"
                if dev == "cuda":
                    skip_cuda = True
            print(f"    {msize}/{dev}/{ctype} failed: {msg}")
            last = e
    raise RuntimeError(f"Could not start faster-whisper: {last}")


def slice_audio_pcm(audio_path, start_s, dur_s):
    raw = run(["ffmpeg", "-v", "error", "-ss", str(start_s), "-t", str(dur_s),
               "-i", str(audio_path), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
              capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def slice_audio_mp3(audio_path, start_s, dur_s, out_mp3):
    run(["ffmpeg", "-y", "-v", "error", "-ss", str(start_s), "-t", str(dur_s),
         "-i", str(audio_path), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k",
         "-f", "mp3", str(out_mp3)], capture_output=True)


def extract_stt_words(resp, offset=0.0):
    """Extract word-level [{s, e, w}] from OpenAI/Groq verbose_json response, with segment fallback."""
    words_raw = getattr(resp, "words", None)
    if words_raw is None and isinstance(resp, dict):
        words_raw = resp.get("words")

    out = []
    if words_raw:
        for w in words_raw:
            txt = (w.get("word") if isinstance(w, dict) else getattr(w, "word", "")) or ""
            txt = txt.strip()
            if not txt:
                continue
            ws = float(w.get("start") if isinstance(w, dict) else getattr(w, "start", 0.0))
            we = float(w.get("end") if isinstance(w, dict) else getattr(w, "end", ws))
            out.append({"s": round(ws + offset, 2), "e": round(max(ws, we) + offset, 2), "w": txt})
        return out

    # Fallback: some providers return segments without word timestamps; distribute evenly per word
    segs_raw = getattr(resp, "segments", None)
    if segs_raw is None and isinstance(resp, dict):
        segs_raw = resp.get("segments")
    if segs_raw:
        for seg in segs_raw:
            stext = (seg.get("text") if isinstance(seg, dict) else getattr(seg, "text", "")) or ""
            tokens = stext.strip().split()
            if not tokens:
                continue
            ss = float(seg.get("start") if isinstance(seg, dict) else getattr(seg, "start", 0.0))
            se = float(seg.get("end") if isinstance(seg, dict) else getattr(seg, "end", ss + 0.5))
            span = max(0.1, se - ss) / len(tokens)
            for idx, tok in enumerate(tokens):
                ws = ss + idx * span
                we = ws + span
                out.append({"s": round(ws + offset, 2), "e": round(we + offset, 2), "w": tok})
    return out


def api_transcribe_interval(client, model, audio_path, start_s, end_s, language=None):
    dur_s = max(1, int(end_s - start_s))
    with tempfile.TemporaryDirectory() as td:
        mp3_path = Path(td) / "slice.mp3"
        slice_audio_mp3(audio_path, start_s, dur_s, mp3_path)
        if not mp3_path.exists() or mp3_path.stat().st_size < 256:
            return []
        for attempt in range(5):
            try:
                with mp3_path.open("rb") as fh:
                    kw = {
                        "model": model,
                        "file": fh,
                        "response_format": "verbose_json",
                        "timestamp_granularities": ["word", "segment"],
                    }
                    if language:
                        kw["language"] = language
                    resp = client.audio.transcriptions.create(**kw)
                return extract_stt_words(resp, offset=float(start_s))
            except Exception as e:
                code = getattr(e, "status_code", 0)
                if code in (401, 403, 404):
                    raise RuntimeError(
                        explain_http_error(
                            e,
                            "audio/transcriptions",
                            str(client.base_url),
                            model,
                            api_key=getattr(client, "api_key", ""),
                        )
                    ) from e
                if code == 400 and "timestamp_granularities" in str(e):
                    with mp3_path.open("rb") as fh:
                        kw = {"model": model, "file": fh, "response_format": "verbose_json"}
                        if language:
                            kw["language"] = language
                        resp = client.audio.transcriptions.create(**kw)
                    return extract_stt_words(resp, offset=float(start_s))
                wait = (15 if code == 429 else 4) * (attempt + 1)
                print(f"    STT API retry {attempt + 1}/5 ({str(e)[:100]}), waiting {wait}s")
                time.sleep(wait)
        raise RuntimeError(f"Hosted Whisper API failed after retries on interval {start_s}-{end_s}")


def load_covering_cache(work, tag, start_s, end_s):
    """Reuse an already-cached tx_ file if one covers [start_s, end_s]."""
    exact = work / f"tx_{tag}_{start_s}_{end_s}.json"
    if exact.exists():
        return json.loads(exact.read_text(encoding="utf-8")), True
    # Check any slightly wider cached window from an earlier run
    for p in work.glob(f"tx_{tag}_*.json"):
        m = re.match(rf"^tx_{re.escape(tag)}_(\d+)_(\d+)\.json$", p.name)
        if not m:
            continue
        cs, ce = int(m.group(1)), int(m.group(2))
        if cs <= start_s and ce >= end_s:
            words = json.loads(p.read_text(encoding="utf-8"))
            return [w for w in words if start_s - 0.5 <= w["s"] <= end_s + 0.5], True
    return None, False


def transcribe_intervals(audio_path, work, stt_cfg, intervals, device="auto", language=None, stt_workers=2):
    """Transcribe only the given (start, end) intervals, cached & resumable per interval."""
    tag = stt_cfg["tag"]
    results = {}
    todo = []

    for s, e in intervals:
        cached, hit = load_covering_cache(work, tag, s, e)
        if hit:
            results[(s, e)] = cached
        else:
            todo.append((s, e))

    cached_count = len(intervals) - len(todo)
    if cached_count:
        print(f"    {cached_count}/{len(intervals)} intervals loaded from cache")

    if todo:
        use_local = stt_cfg["backend"] != "api"
        local_tag = stt_cfg.get("tag")
        local_model_name = stt_cfg.get("local_model") or stt_cfg["model"]

        if not use_local:
            from openai import OpenAI
            client = OpenAI(base_url=stt_cfg["base_url"], api_key=stt_cfg["api_key"], timeout=120)
            workers = max(1, min(int(stt_workers), len(todo)))
            print(f"    transcribing {len(todo)} intervals via {stt_cfg['model']} ({workers} workers)...")
            t0 = time.time()

            def _job(iv):
                s, e = iv
                w = api_transcribe_interval(client, stt_cfg["model"], audio_path, s, e, language)
                cache = work / f"tx_{tag}_{s}_{e}.json"
                cache.write_text(json.dumps(w, ensure_ascii=False), encoding="utf-8")
                return iv, w

            try:
                done_n = 0
                with ThreadPoolExecutor(max_workers=workers) as pool:
                    futs = [pool.submit(_job, iv) for iv in todo]
                    for fut in as_completed(futs):
                        iv, w = fut.result()
                        results[iv] = w
                        done_n += 1
                        print(f"\r    API STT: {done_n}/{len(todo)} done | {time.time() - t0:.1f}s elapsed",
                              end="", flush=True)
                print()
            except RuntimeError as api_err:
                if stt_cfg.get("auto_fallback_local") and ("401" in str(api_err) or "403" in str(api_err)):
                    print(f"\n    {api_err}\n    STT auto mode: falling back to local faster-whisper ({local_model_name})...")
                    use_local = True
                    local_tag = f"local_{local_model_name}"
                else:
                    raise

        if use_local:
            tag = local_tag or tag
            print(f"    loading faster-whisper ({local_model_name}, device={device})...")
            loaded = load_model(local_model_name, device)
            model, active_dev, active_size = loaded if isinstance(loaded, tuple) else (loaded, device, local_model_name)
            detected_lang = language
            t_all = time.time()
            for idx, (s, e) in enumerate(todo, 1):
                dur = max(1, e - s)
                t0 = time.time()
                a = slice_audio_pcm(audio_path, s, dur)
                cw = []
                if len(a) > 16000:
                    while True:
                        try:
                            segs, info = model.transcribe(
                                a, word_timestamps=True, vad_filter=True, language=detected_lang,
                                beam_size=1, best_of=1, temperature=0.0, condition_on_previous_text=False
                            )
                            cw = []
                            for seg in segs:
                                for w in seg.words or []:
                                    cw.append({"s": round(w.start + s, 2), "e": round(w.end + s, 2), "w": w.word.strip()})
                            break
                        except Exception as te:
                            if active_dev != "cpu" and device == "auto" and is_cuda_runtime_error(te):
                                print(f"\n    GPU whisper error mid-run ({str(te)[:120]}); switching safely to CPU int8...")
                                del model
                                gc.collect()
                                loaded = load_model(active_size, "cpu")
                                model, active_dev, active_size = loaded if isinstance(loaded, tuple) else (loaded, "cpu", active_size)
                                continue
                            raise
                    # Reuse detected language across remaining windows to avoid repeating detection
                    if not detected_lang and cw and getattr(info, "language", None):
                        detected_lang = info.language
                        print(f"    detected language: {detected_lang} (reusing for remaining windows)")
                cache = work / f"tx_{tag}_{s}_{e}.json"
                cache.write_text(json.dumps(cw, ensure_ascii=False), encoding="utf-8")
                results[(s, e)] = cw
                dt = max(0.05, time.time() - t0)
                print(f"    [{idx}/{len(todo)}] {hms(s)}-{hms(e)} ({dur}s): "
                      f"{len(cw)} words in {dt:.1f}s ({dur / dt:.1f}x realtime)")
            print(f"    local transcription finished in {time.time() - t_all:.1f}s")
            del model
            gc.collect()

    words = []
    for iv in sorted(intervals):
        words.extend(results.get(iv, []))
    words.sort(key=lambda w: w["s"])
    return words


def transcribe_full(audio_path, work, stt_cfg, duration, device="auto", language=None, stt_workers=2):
    """Full-stream chunked transcription (for --mode full)."""
    step = API_CHUNK_SECONDS if stt_cfg["backend"] == "api" else CHUNK_SECONDS
    intervals = [(i * step, min(duration, (i + 1) * step))
                 for i in range((duration + step - 1) // step)]
    # Check legacy local chunk cache words_<model>_<i>.json too
    if stt_cfg["backend"] == "local":
        legacy = [work / f"words_{stt_cfg['model']}_{i}.json" for i in range(len(intervals))]
        if intervals and all(p.exists() for p in legacy):
            print("[4] Full transcript loaded from legacy chunk cache")
            words = []
            for p in legacy:
                words += json.loads(p.read_text(encoding="utf-8"))
            return words
    return transcribe_intervals(audio_path, work, stt_cfg, intervals, device, language, stt_workers)


def to_sentences(words):
    sents, cur = [], []
    for i, w in enumerate(words):
        cur.append(w)
        nxt = words[i + 1] if i + 1 < len(words) else None
        if (w["w"].endswith((".", "?", "!")) or nxt is None or len(cur) >= 12
                or nxt["s"] - w["e"] > 0.8):
            sents.append({"s": cur[0]["s"], "e": cur[-1]["e"], "t": " ".join(x["w"] for x in cur),
                          "words": cur})
            cur = []
    return sents


# ---------------------------------------------------------------- LLM
LLM_OPTS = {"response_format": {"type": "json_object"}}


def parse_ts(val):
    """Parse float seconds or MM:SS / HH:MM:SS string into float seconds."""
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if ":" in s:
        parts = [float(p) for p in s.split(":")]
        if len(parts) == 2:
            return parts[0] * 60 + parts[1]
        if len(parts) == 3:
            return parts[0] * 3600 + parts[1] * 60 + parts[2]
    return float(s)


def llm_call(client, model, user, reasoning="", system_prompt=None):
    """Returns (parsed_json_or_None, ok). ok=False means the API/parse failed (not 'no clip')."""
    if reasoning and "reasoning_effort" not in LLM_OPTS and not LLM_OPTS.get("_dropped"):
        LLM_OPTS["reasoning_effort"] = reasoning
    sys_msg = system_prompt or SYSTEM_PROMPT
    for attempt in range(4):
        kw = dict(model=model, temperature=0.4, max_tokens=8192,
                  messages=[{"role": "system", "content": sys_msg},
                            {"role": "user", "content": user}])
        kw.update({k: v for k, v in LLM_OPTS.items() if not k.startswith("_")})
        try:
            r = client.chat.completions.create(**kw)
        except Exception as e:
            code = getattr(e, "status_code", 0)
            if code in (401, 403, 404):
                print(explain_http_error(e, "chat/completions", str(client.base_url), model, api_key=getattr(client, "api_key", "")))
                return None, False
            if code == 400 and any(k in LLM_OPTS for k in ("response_format", "reasoning_effort")):
                print(f"    API rejected optional settings ({str(e)[:100]}); retrying without them")
                LLM_OPTS.pop("response_format", None)
                LLM_OPTS.pop("reasoning_effort", None)
                LLM_OPTS["_dropped"] = True
                continue
            if code == 429:
                m_retry = re.search(r"retry\s*(?:in|after)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*s", str(e), re.I)
                if m_retry:
                    wait = max(10, min(65, int(math.ceil(float(m_retry.group(1))) + 2)))
                else:
                    wait = (30, 62, 65, 65)[min(attempt, 3)]
            else:
                wait = 8 * (attempt + 1)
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


def _snap_clip_from_llm_dict(data, win, peak, min_dur=MIN_DUR, max_dur=MAX_DUR):
    """Snap LLM timestamps to transcript sentences, rescuing slightly short clips by expanding context."""
    c = (data or {}).get("clip") if isinstance(data, dict) else None
    if c is None and isinstance(data, dict) and "hook_start" in data and "clip_end" in data:
        c = dict(data)
    elif isinstance(c, dict):
        c = dict(c)
    if not isinstance(c, dict):
        print("      no clip here (LLM returned null)")
        return None
    try:
        hs_t = parse_ts(c["hook_start"])
        ce_t = parse_ts(c["clip_end"])
        hs = min(win, key=lambda s: abs(s["s"] - hs_t))
        end_cands = [s for s in win if s["s"] >= hs["s"]]
        ee = min(end_cands, key=lambda s: abs(s["e"] - ce_t))
        while ee["e"] - hs["s"] > max_dur and ee is not end_cands[0]:
            ee = end_cands[end_cands.index(ee) - 1]

        start_sec = float(hs["s"])
        end_sec = float(ee["e"])
        # Rescue clips whose spoken segment was slightly shorter than min_dur (common when gaming silence follows a shout)
        if end_sec - start_sec < min_dur:
            for cand in end_cands:
                if min_dur <= cand["e"] - start_sec <= max_dur:
                    end_sec = float(cand["e"])
                    break
            if end_sec - start_sec < min_dur:
                hs_idx = win.index(hs)
                while hs_idx > 0 and end_sec - win[hs_idx - 1]["s"] <= max_dur:
                    hs_idx -= 1
                    hs = win[hs_idx]
                    start_sec = float(hs["s"])
                    if end_sec - start_sec >= min_dur:
                        break
            if end_sec - start_sec < min_dur:
                end_sec = min(float(peak + WINDOW_AFTER), start_sec + float(min_dur))

        dur = end_sec - start_sec
        if dur < min(8.0, float(min_dur)) or dur > max_dur + 15:
            print(f"      dropped (snapped clip duration {dur:.1f}s outside {min_dur}-{max_dur}s)")
            return None
        c.setdefault("title", "clip")
        c.setdefault("category", "")
        c.setdefault("why", "")
        c.setdefault("editing_tip", "")
        c.setdefault("hook_text", "")
        c.setdefault("payoff_text", "")
        c.setdefault("headline", "")
        c.setdefault("premise", "")
        mood = str(c.get("mood") or "hype").lower().strip()
        if mood not in ("funny", "hype", "emotional", "scary", "chill"):
            mood = "hype"
        c["mood"] = mood
        c["theme"] = slugify(c.get("theme") or c.get("category") or "highlight")

        raw_brain = c.get("brain") if isinstance(c.get("brain"), dict) else {}
        llm_int = int(float(c.get("score", 0)))
        brain_keys = (
            "scroll_stop", "emotion", "surprise", "humor", "clarity",
            "payoff", "talkability", "shareability", "rewatch",
        )
        brain = {}
        for bk in brain_keys:
            try:
                brain[bk] = max(0, min(10, int(round(float(raw_brain.get(bk, max(1, min(10, llm_int))))))))
            except Exception:
                brain[bk] = max(1, min(10, llm_int))
        c["brain"] = brain
        brain_avg = sum(brain.values()) / max(1, len(brain))
        c["banger"] = bool(c.get("banger")) or llm_int >= 9 or brain_avg >= 8.5
        c["sensitive"] = bool(c.get("sensitive", False))
        c["sensitive_reason"] = str(c.get("sensitive_reason") or "").strip()

        try:
            payoff_t = float(c.get("payoff_t") or 0.0)
            if payoff_t > dur:
                payoff_t = max(0.0, payoff_t - start_sec)
            c["payoff_t"] = round(max(0.0, min(dur - 0.8, payoff_t)), 2) if payoff_t > 0.5 else 0.0
        except Exception:
            c["payoff_t"] = 0.0

        clean_reactions = []
        if isinstance(c.get("reactions"), list):
            for rx in c["reactions"][:4]:
                if isinstance(rx, dict) and rx.get("text"):
                    try:
                        rt = float(rx.get("t", 0.0))
                        if rt > dur:
                            rt = max(0.0, rt - start_sec)
                        if 0.5 <= rt <= dur - 0.8:
                            clean_reactions.append({
                                "t": round(rt, 2),
                                "text": str(rx["text"]).strip().upper()[:24],
                            })
                    except Exception:
                        continue
        c["reactions"] = clean_reactions

        plain_title = re.sub(r"\*([^*]+)\*", r"\1", str(c["title"])).strip()
        raw_cap = str(c.get("social_caption") or c.get("hook_text") or hs["t"] or plain_title).strip()
        raw_cap = re.sub(r"\*([^*]+)\*", r"\1", raw_cap)
        c["social_caption"] = raw_cap[:90]

        raw_tags = c.get("tags") if isinstance(c.get("tags"), list) else []
        c["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()][:15] or [
            str(c["category"] or "gaming"), "shorts", "livestream", "viral"
        ]
        raw_hashes = c.get("hashtags") if isinstance(c.get("hashtags"), list) else []
        cleaned_hashes = [re.sub(r"[^a-zA-Z0-9_]", "", str(h).lstrip("#")).lower() for h in raw_hashes]
        cleaned_hashes = [h for h in cleaned_hashes if h][:8] or [
            re.sub(r"[^a-zA-Z0-9_]", "", str(c["category"] or "gaming")).lower() or "gaming", "shorts"
        ]
        c["hashtags"] = cleaned_hashes
        if not str(c.get("description") or "").strip():
            c["description"] = f"{c.get('premise') or c.get('why') or plain_title}\n\n" + " ".join(f"#{h}" for h in cleaned_hashes)
        c.setdefault("review_status", "pending")

        c.update(start=start_sec, end=end_sec, hook_line=hs["t"], peak=peak, llm_score=llm_int)
        return c
    except Exception as e:
        print(f"      bad clip fields from LLM ({e}); skipping")
        return None


def judge_peak(client, model, peak, sents, peak_strength, reasoning="", work=None, rejudge=False,
               system_prompt=None, prompt_hash=None, min_dur=MIN_DUR, max_dur=MAX_DUR):
    """Returns (clip_or_None, ok, made_api_call). Caches valid responses per peak."""
    lo, hi = peak - WINDOW_BEFORE, peak + WINDOW_AFTER
    win = [s for s in sents if s["e"] >= lo and s["s"] <= hi]
    word_count = sum(len(s["t"].split()) for s in win)
    if len(win) == 0 or word_count < 12:
        print(f"      skipped (too little speech in window: {word_count} words)")
        return None, True, False

    ph = prompt_hash or PROMPT_HASH
    cache_file = None
    if work is not None:
        cache_file = work / f"llm_{slugify(model)}_{ph}_{int(peak)}.json"
        if cache_file.exists() and not rejudge:
            data = json.loads(cache_file.read_text(encoding="utf-8"))
            return _snap_clip_from_llm_dict(data, win, peak, min_dur=min_dur, max_dur=max_dur), True, False

    lines = "\n".join(f"[{s['s']:.1f}-{s['e']:.1f}] {s['t']}" for s in win)
    user = (f"Audio/chat spike detected at {peak:.0f}s (strength {peak_strength:.1f}).\n"
            f"Transcript, format [start-end seconds] text:\n{lines}")
    data, ok = llm_call(client, model, user, reasoning, system_prompt=system_prompt)
    if cache_file is not None and ok:
        cache_file.write_text(json.dumps(data or {}, ensure_ascii=False), encoding="utf-8")

    if not ok:
        return None, False, True
    return _snap_clip_from_llm_dict(data, win, peak, min_dur=min_dur, max_dur=max_dur), True, True


def judge_peaks_batch(client, model, items, sents, reasoning="", work=None, rejudge=False,
                      system_prompt=None, prompt_hash=None, min_dur=MIN_DUR, max_dur=MAX_DUR):
    """Score up to 5 peaks in a single LLM request to cut Gemini 429 rate-limits 5x while keeping per-peak cache."""
    ph = prompt_hash or PROMPT_HASH
    results = {}
    pending = []

    for peak, strength in items:
        lo, hi = peak - WINDOW_BEFORE, peak + WINDOW_AFTER
        win = [s for s in sents if s["e"] >= lo and s["s"] <= hi]
        word_count = sum(len(s["t"].split()) for s in win)
        if len(win) == 0 or word_count < 12:
            results[peak] = (None, True, False)
            continue
        if work is not None and not rejudge:
            cf = work / f"llm_{slugify(model)}_{ph}_{int(peak)}.json"
            if cf.exists():
                data = json.loads(cf.read_text(encoding="utf-8"))
                results[peak] = (_snap_clip_from_llm_dict(data, win, peak, min_dur=min_dur, max_dur=max_dur), True, False)
                continue
        pending.append((peak, strength, win))

    if not pending:
        return results, False

    blocks = []
    for idx, (peak, strength, win) in enumerate(pending, 1):
        lines = "\n".join(f"[{s['s']:.1f}-{s['e']:.1f}] {s['t']}" for s in win)
        blocks.append(f"--- PEAK #{idx} (id={idx}, spike={peak:.0f}s, strength={strength:.1f}) ---\n{lines}")

    batch_prompt = (
        f"Evaluate these {len(pending)} independent candidate peak windows and score EACH one.\n"
        f'Return a single JSON object with key "results" containing an array of {len(pending)} objects, '
        f'each with {{"peak_index": <int 1..{len(pending)}>, "clip": <clip_object_or_null>}} '
        "using the exact same clip schema as single-peak evaluation.\n\n"
        + "\n\n".join(blocks)
    )
    data, ok = llm_call(client, model, batch_prompt, reasoning, system_prompt=system_prompt)
    if not ok:
        for peak, _strength, _win in pending:
            results[peak] = (None, False, True)
        return results, True

    raw_list = data.get("results") if isinstance(data, dict) else None
    parsed_by_idx = {}
    if isinstance(raw_list, list):
        for entry in raw_list:
            if isinstance(entry, dict) and "peak_index" in entry:
                try:
                    pi = int(entry["peak_index"])
                    parsed_by_idx[pi] = {"clip": entry.get("clip")}
                except Exception:
                    pass

    for idx, (peak, strength, win) in enumerate(pending, 1):
        entry_data = parsed_by_idx.get(idx)
        snapped = (
            _snap_clip_from_llm_dict(entry_data, win, peak, min_dur=min_dur, max_dur=max_dur)
            if entry_data is not None
            else None
        )
        if snapped is not None:
            if work is not None:
                cf = work / f"llm_{slugify(model)}_{ph}_{int(peak)}.json"
                cf.write_text(json.dumps(entry_data, ensure_ascii=False), encoding="utf-8")
            results[peak] = (snapped, True, True)
        elif entry_data is not None and len(pending) == 1:
            if work is not None:
                cf = work / f"llm_{slugify(model)}_{ph}_{int(peak)}.json"
                cf.write_text(json.dumps(entry_data, ensure_ascii=False), encoding="utf-8")
            results[peak] = (None, True, True)
        else:
            # Small/local models often drop or null one item inside multi-peak batches; rescue via single-peak call
            results[peak] = judge_peak(
                client, model, peak, sents, strength, reasoning=reasoning,
                work=work, rejudge=rejudge, system_prompt=system_prompt,
                prompt_hash=ph, min_dur=min_dur, max_dur=max_dur
            )
    return results, True


def dedupe(clips):
    kept = []
    for c in sorted(clips, key=lambda c: c["final"], reverse=True):
        if all(min(c["end"], k["end"]) - max(c["start"], k["start"]) <
               0.3 * min(c["end"] - c["start"], k["end"] - k["start"]) for k in kept):
            kept.append(c)
    return kept


# ---------------------------------------------------------------- render, backups & scroll-stoppers
DEFAULT_CAM_CROP = {"x": 0.02, "y": 0.62, "w": 0.24, "h": 0.34}
DEFAULT_GAME_CROP = {"x": 0.14, "y": 0.0, "w": 0.72, "h": 1.0}


def parse_crop_rect(raw, default):
    """Parse normalized crop rect from dict or 'x,y,w,h' string, clamped safely to [0, 1]."""
    d = dict(default)
    try:
        if isinstance(raw, dict):
            x, y, w, h = float(raw["x"]), float(raw["y"]), float(raw["w"]), float(raw["h"])
        elif isinstance(raw, str) and raw.strip():
            parts = [float(p.strip()) for p in raw.split(",")]
            if len(parts) != 4:
                return d
            x, y, w, h = parts
        else:
            return d
        w = max(0.08, min(1.0, w))
        h = max(0.08, min(1.0, h))
        x = max(0.0, min(1.0 - w, x))
        y = max(0.0, min(1.0 - h, y))
        return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}
    except Exception:
        return d


def hex_to_ass_color(hex_color, alpha="00"):
    """Convert #RRGGBB hex string into ASS &HAABBGGRR color."""
    s = str(hex_color or "").strip().lstrip("#")
    if len(s) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", s):
        return f"&H{alpha}00E6FF"
    r, g, b = s[0:2], s[2:4], s[4:6]
    return f"&H{alpha}{b.upper()}{g.upper()}{r.upper()}"


def ass_time(t):
    t = max(0.0, t)
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"


def ass_clean(s):
    return s.replace("\\", "").replace("{", "").replace("}", "").replace("\n", " ")


def ass_format_markup(raw, base_color="&H00FFFFFF", accent_color="&H005533FF"):
    """Highlight *asterisk-wrapped* keywords using ASS override tags cleanly."""
    text = ass_clean(str(raw or ""))
    if "*" not in text:
        return text
    parts = re.split(r"(\*[^*]+\*)", text)
    out = []
    for p in parts:
        if len(p) >= 2 and p.startswith("*") and p.endswith("*"):
            inner = p[1:-1]
            if inner:
                out.append(rf"{{\c{accent_color}}}{inner}{{\c{base_color}}}")
        elif p:
            out.append(p)
    return "".join(out)


def make_ass(
    path,
    clip,
    sents,
    origin,
    hook_style="kinetic_banner",
    caption_template="hormozi_pop",
    caption_position="bottom",
    caption_accent="#FFE600",
    words_per_line=3,
    hook_duration=2.8,
    creator_tag="",
    layout="blur",
    watermark_style="off",
    watermark_text="",
    watermark_opacity=0.25,
    watermark_size="medium",
):
    """Build pro-grade ASS captions with active speaker highlight, headline/meme cards, beat reactions, and dynamic watermark."""
    words = [w for s in sents for w in s["words"] if origin - 0.1 <= w["s"] <= clip["end"] + 0.1]
    accent_ass = hex_to_ass_color(caption_accent or "#FFE600", "00")
    crimson_ass = hex_to_ass_color("#FF3355", "00")
    white_ass = "&H00FFFFFF"
    dark_ass = "&H0008090C"

    pos = str(caption_position or "bottom").lower()
    if pos == "middle":
        cap_align, cap_margin_v = 5, 0
    elif pos == "top":
        cap_align, cap_margin_v = 8, 340
    else:
        cap_align, cap_margin_v = 2, 290

    tpl = str(caption_template or "hormozi_pop").lower()
    if tpl == "boxed_dark":
        cap_style = (
            f"Style: Cap,Segoe UI,68,{white_ass},{accent_ass},&HCC0B0E14,&HBB090B10,"
            f"-1,0,0,0,100,100,0.8,0,3,14,0,{cap_align},64,64,{cap_margin_v},1"
        )
        base_color = white_ass
        active_color = accent_ass
        pop_active = True
    elif tpl == "clean_bold":
        cap_style = (
            f"Style: Cap,Segoe UI,72,{white_ass},{accent_ass},&H000D1017,&H7A000000,"
            f"-1,0,0,0,100,100,0.6,0,1,3.5,2,{cap_align},64,64,{cap_margin_v},1"
        )
        base_color = white_ass
        active_color = accent_ass
        pop_active = False
    elif tpl == "neon_cyan":
        cyan_ass = hex_to_ass_color(caption_accent or "#38BDF8", "00")
        cap_style = (
            f"Style: Cap,Arial Black,74,{white_ass},{cyan_ass},&H00090D16,&H88000000,"
            f"-1,0,0,0,100,100,1.0,0,1,4.5,2,{cap_align},64,64,{cap_margin_v},1"
        )
        base_color = white_ass
        active_color = cyan_ass
        pop_active = True
    elif tpl == "minimal_lower":
        cap_style = (
            f"Style: Cap,Segoe UI,58,&H00E8EDF5,{accent_ass},&H00090A0F,&H66000000,"
            f"-1,0,0,0,100,100,0.4,0,1,2.5,1.5,{cap_align},72,72,{cap_margin_v},1"
        )
        base_color = "&H00E8EDF5"
        active_color = accent_ass
        pop_active = False
    else:  # hormozi_pop
        cap_style = (
            f"Style: Cap,Arial Black,76,{white_ass},{accent_ass},&H0008090C,&H8A000000,"
            f"-1,0,0,0,100,100,1.0,0,1,4.5,2.5,{cap_align},64,64,{cap_margin_v},1"
        )
        base_color = white_ass
        active_color = accent_ass
        pop_active = True

    wm_size_key = str(watermark_size or "medium").lower()
    wm_fs = 26 if wm_size_key == "small" else (48 if wm_size_key == "large" else 36)

    head = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\n\n"
        "[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,"
        "BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,"
        "Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n"
        f"{cap_style}\n"
        f"Style: Hook,Segoe UI,64,{accent_ass},{accent_ass},&HE0090B10,&HCC090B10,-1,0,0,0,100,100,1.0,0,3,16,0,8,64,64,170,1\n"
        f"Style: Headline,Arial Black,66,{white_ass},{crimson_ass},&H0008090C,&H80000000,-1,0,0,0,100,100,0.8,0,1,3,1,5,72,72,0,1\n"
        f"Style: MemeBox,Arial Black,56,{dark_ass},{crimson_ass},&H00F4F4F5,&H00F4F4F5,-1,0,0,0,100,100,0.4,0,3,26,0,5,72,72,0,1\n"
        f"Style: React,Arial Black,56,{accent_ass},{white_ass},&HE0090B10,&H99090B10,-1,0,0,0,100,100,0.8,0,3,14,0,5,64,64,0,1\n"
        f"Style: Watermark,Segoe UI,{wm_fs},&H00FFFFFF,&H00FFFFFF,&H80000000,&H00000000,-1,0,0,0,100,100,1.2,0,1,2,1,5,44,44,44,1\n"
        "Style: Tag,Segoe UI,32,&H99FFFFFF,&H99FFFFFF,&H80000000,&H00000000,-1,0,0,0,100,100,0.5,0,1,2,1,9,44,44,54,1\n\n"
        "[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n"
    )
    ev = []
    clip_len = max(2.0, float(clip.get("end", 0)) - float(origin))
    hd = max(1.2, min(6.0, float(hook_duration or 2.8)))

    if layout in ("headline", "meme"):
        banner_raw = str(clip.get("headline") or clip.get("hook_text") or clip.get("title") or "").strip().upper()
        if banner_raw:
            if layout == "headline":
                banner_fmt = ass_format_markup(banner_raw, base_color=white_ass, accent_color=crimson_ass)
                ev.append(rf"Dialogue: 2,{ass_time(0)},{ass_time(clip_len)},Headline,,0,0,0,,{{\an5\pos(540,420)}}{banner_fmt}")
            else:
                banner_fmt = ass_format_markup(banner_raw, base_color=dark_ass, accent_color=crimson_ass)
                ev.append(rf"Dialogue: 2,{ass_time(0)},{ass_time(clip_len)},MemeBox,,0,0,0,,{{\an5\pos(540,410)}}{banner_fmt}")
    else:
        hook_raw = str(clip.get("hook_text", "")).strip().upper()
        if hook_raw and hook_style != "none":
            hook_fmt = ass_format_markup(hook_raw, base_color=accent_ass, accent_color=crimson_ass)
            if hook_style == "kinetic_banner":
                anim = r"{\an8\fscx86\fscy86\t(0,140,\fscx104\fscy104)\t(140,250,\fscx100\fscy100)\fad(40,180)}"
            elif hook_style == "minimal":
                anim = r"{\an8\fs56\fad(120,180)}"
            else:
                anim = r"{\an8\fad(60,150)}"
            ev.append(f"Dialogue: 1,{ass_time(0)},{ass_time(hd)},Hook,,0,0,0,,{anim}{hook_fmt}")

    payoff = ass_format_markup(str(clip.get("payoff_text", "")).strip().upper(), base_color=accent_ass, accent_color=white_ass)
    if payoff and clip_len >= 4.0:
        p_start = max(hd + 0.3, clip_len - 2.6)
        if clip_len - p_start >= 1.0:
            p_anim = r"{\an8\fscx90\fscy90\t(0,140,\fscx103\fscy103)\t(140,240,\fscx100\fscy100)\fad(80,150)}"
            ev.append(f"Dialogue: 1,{ass_time(p_start)},{ass_time(clip_len)},Hook,,0,0,0,,{p_anim}{payoff}")

    # Beat reactions at exact key seconds
    reactions = clip.get("reactions") or []
    for rx in reactions:
        if isinstance(rx, dict) and rx.get("text"):
            try:
                rt = float(rx.get("t", 0.0))
            except Exception:
                continue
            if 0.4 <= rt <= clip_len - 0.6:
                r_end = min(clip_len, rt + 1.35)
                r_txt = ass_clean(str(rx["text"]).strip().upper())
                ev.append(
                    rf"Dialogue: 3,{ass_time(rt)},{ass_time(r_end)},React,,0,0,0,,"
                    rf"{{\an5\pos(540,760)\fscx86\fscy86\t(0,120,\fscx108\fscy108)\t(120,220,\fscx100\fscy100)\fad(60,150)}}{r_txt}"
                )

    # Dynamic watermark layer (kept in middle safe zone, separate from corner creator_tag)
    wm_st = str(watermark_style or "off").lower()
    wm_txt = ass_clean(str(watermark_text or creator_tag or "").strip())
    if wm_st != "off" and wm_txt:
        op = max(0.10, min(0.60, float(watermark_opacity or 0.25)))
        alpha_byte = max(0, min(240, int(round((1.0 - op) * 255))))
        alpha_hex = f"{alpha_byte:02X}"
        if wm_st == "drift":
            wm_tag = rf"{{\an5\1a&H{alpha_hex}&\3a&H{alpha_hex}&\move(240,1100,840,1150)}}"
        elif wm_st == "low":
            wm_tag = rf"{{\an5\1a&H{alpha_hex}&\3a&H{alpha_hex}&\pos(540,1380)}}"
        else:  # center
            wm_tag = rf"{{\an5\1a&H{alpha_hex}&\3a&H{alpha_hex}&\pos(540,1114)}}"
        ev.append(f"Dialogue: 2,{ass_time(0)},{ass_time(clip_len)},Watermark,,0,0,0,,{wm_tag}{wm_txt}")

    tag_clean = ass_clean(str(creator_tag or "").strip())
    if tag_clean:
        ev.append(f"Dialogue: 2,{ass_time(0)},{ass_time(clip_len)},Tag,,0,0,0,,{tag_clean}")

    step = max(1, min(6, int(words_per_line or 3)))
    for i in range(0, len(words), step):
        grp = words[i:i + step]
        grp_end = (words[i + step]["s"] if i + step < len(words) else grp[-1]["e"]) - origin
        tokens = [
            ass_clean(w["w"]).upper() if tpl != "minimal_lower" else ass_clean(w["w"])
            for w in grp
        ]
        # Render word-by-word active speaker highlight inside the phrase cue
        for wi, w in enumerate(grp):
            ws = max(0.0, float(w["s"]) - origin)
            we = (float(grp[wi + 1]["s"]) - origin) if wi + 1 < len(grp) else grp_end
            we = max(ws + 0.08, we)
            rendered_tokens = []
            for tj, tok in enumerate(tokens):
                if tj == wi:
                    if pop_active:
                        rendered_tokens.append(
                            rf"{{\c{active_color}\fscx112\fscy112\t(0,80,\fscx100\fscy100)}}{tok}{{\r}}"
                        )
                    else:
                        rendered_tokens.append(rf"{{\c{active_color}}}{tok}{{\r}}")
                else:
                    rendered_tokens.append(rf"{{\c{base_color}}}{tok}{{\r}}")
            line_text = " ".join(rendered_tokens)
            ev.append(f"Dialogue: 0,{ass_time(ws)},{ass_time(we)},Cap,,0,0,0,,{line_text}")
    Path(path).write_text(head + "\n".join(ev) + "\n", encoding="utf-8")


def generate_hook_sfx(kind, out_wav, sample_rate=48000):
    """Synthesize royalty-free opening 2-3s scroll-stopper SFX WAV cleanly without external assets."""
    if not kind or kind == "none":
        return None
    dur = 0.85 if kind == "impact_boom" else (0.75 if kind == "whoosh_riser" else 0.45)
    n_samples = int(sample_rate * dur)
    pcm = bytearray()
    for i in range(n_samples):
        t = i / sample_rate
        if kind == "impact_boom":
            freq = 130.0 * math.exp(-5.5 * t) + 42.0
            env = math.exp(-4.2 * t)
            click = (0.35 * math.sin(2 * math.pi * 880 * t) * math.exp(-45.0 * t))
            val = 0.55 * env * math.sin(2 * math.pi * freq * t) + click
        elif kind == "whoosh_riser":
            prog = min(1.0, t / dur)
            freq = 160.0 + 780.0 * (prog ** 2)
            env = math.sin(math.pi * prog) ** 1.4
            noise = math.sin(i * 12.9898) * 43758.5453
            noise = (noise - math.floor(noise)) * 2.0 - 1.0
            val = 0.25 * env * (0.6 * math.sin(2 * math.pi * freq * t) + 0.4 * noise)
        else:  # glitch_pop
            step = int(t * 24)
            freq = 440.0 * (1.0 + 0.5 * (step % 3))
            env = math.exp(-7.5 * t)
            val = 0.35 * env * (1.0 if math.sin(2 * math.pi * freq * t) >= 0 else -1.0)
        s16 = max(-32767, min(32767, int(val * 32767)))
        pcm += s16.to_bytes(2, "little", signed=True) * 2  # stereo
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(pcm))
    return Path(out_wav)


def generate_music_bed(mood, out_wav, duration=65.0, sample_rate=48000):
    """Locate custom workspace/music/<mood>/ track or synthesize a clean harmonic background bed."""
    if not mood or mood == "none":
        return None
    music_dir = Path(__file__).resolve().parent / "workspace" / "music" / str(mood).lower()
    if music_dir.is_dir():
        for ext in ("*.mp3", "*.wav", "*.m4a", "*.ogg"):
            found = next(music_dir.glob(ext), None)
            if found is not None and found.is_file():
                return found

    dur = max(10.0, min(180.0, float(duration or 65.0)))
    n_samples = int(sample_rate * dur)
    pcm = bytearray()
    if mood == "hype":
        freqs = (110.0, 164.81, 220.0)
    elif mood == "emotional":
        freqs = (130.81, 164.81, 196.0)
    else:  # chill
        freqs = (146.83, 174.61, 220.0)
    for i in range(n_samples):
        t = i / sample_rate
        pulse = (0.75 + 0.25 * math.sin(2 * math.pi * (2.0 if mood == "hype" else 0.5) * t))
        sig = sum(math.sin(2 * math.pi * f * t) for f in freqs) / len(freqs)
        fade_in = min(1.0, t / 1.5)
        val = 0.18 * fade_in * pulse * sig
        s16 = max(-32767, min(32767, int(val * 32767)))
        pcm += s16.to_bytes(2, "little", signed=True) * 2
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(pcm))
    return Path(out_wav)


def probe_media_info(path):
    """Probe real media properties via ffprobe so render() avoids A/V sync & missing-audio crashes."""
    info = {"has_audio": True, "width": 1920, "height": 1080, "duration": 0.0, "start_time": 0.0}
    try:
        res = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries",
             "format=duration,start_time:stream=codec_type,width,height",
             "-of", "json", str(path)],
            capture_output=True, text=True, timeout=15
        )
        if res.returncode != 0 or not res.stdout.strip():
            return info
        data = json.loads(res.stdout)
        fmt = data.get("format") or {}
        if fmt.get("duration"):
            info["duration"] = float(fmt["duration"])
        if fmt.get("start_time"):
            info["start_time"] = float(fmt["start_time"])
        streams = data.get("streams") or []
        info["has_audio"] = any(s.get("codec_type") == "audio" for s in streams)
        vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
        if vstream:
            info["width"] = int(vstream.get("width") or 1920)
            info["height"] = int(vstream.get("height") or 1080)
    except Exception:
        pass
    return info


def is_valid_media_file(path):
    """Verify rendered MP4 is non-empty and decodable via ffprobe (or size check when ffprobe unavailable)."""
    p = Path(path)
    if not p.is_file() or p.stat().st_size < 8192:
        return False
    info = probe_media_info(p)
    return info.get("duration", 0.0) > 0.5


def create_render_backup(out_path, out_dir):
    """Preserve the previous valid MP4 in backups/ before overwriting so renders are recoverable."""
    src = Path(out_path)
    if not src.is_file() or src.stat().st_size < 4096:
        return None
    bdir = Path(out_dir) / "backups"
    bdir.mkdir(parents=True, exist_ok=True)
    bak = (bdir / f"{src.stem}_bak{src.suffix}").resolve()
    shutil.copy2(src, bak)
    return bak


def save_backup_snapshot(out_dir, clips, source_ref=""):
    """Persist lightweight checkpoint metadata so crash/resume never loses clip state."""
    bdir = Path(out_dir) / "backups"
    bdir.mkdir(parents=True, exist_ok=True)
    snap = {
        "updated_at": time.time(),
        "source": source_ref,
        "clips": clips,
    }
    (bdir / "backup_state.json").write_text(json.dumps(snap, indent=2, ensure_ascii=False), encoding="utf-8")


def restore_clip_backup(out_dir, clip_index):
    """Restore previous rendered MP4 backup for clip_index into active clip output."""
    clips_file = Path(out_dir) / "clips.json"
    if not clips_file.is_file():
        sys.exit(f"clips.json not found in {out_dir}")
    clips = json.loads(clips_file.read_text(encoding="utf-8"))
    if clip_index < 1 or clip_index > len(clips):
        sys.exit(f"Clip #{clip_index} out of range (1..{len(clips)})")

    clip = clips[clip_index - 1]
    bak_raw = clip.get("backup_file")
    bak_path = Path(bak_raw) if bak_raw else None
    if bak_path and not bak_path.is_absolute():
        bak_path = (Path(out_dir) / "backups" / bak_path.name).resolve()
    if not bak_path or not bak_path.is_file():
        # Fallback search in backups/ by clip prefix
        bdir = Path(out_dir) / "backups"
        bak_path = next(bdir.glob(f"clip{clip_index:02d}_*_bak.mp4"), None) if bdir.is_dir() else None
    if not bak_path or not bak_path.is_file():
        sys.exit(f"No backup render found for clip #{clip_index}")

    target_raw = clip.get("file")
    if target_raw:
        target = Path(target_raw) if Path(target_raw).is_absolute() else (Path(out_dir) / Path(target_raw).name)
    else:
        slug = re.sub(r"[^a-z0-9]+", "_", str(clip.get("title") or "clip").lower()).strip("_")[:40] or "clip"
        target = (Path(out_dir) / f"clip{clip_index:02d}_{slug}.mp4").resolve()

    if target.is_file():
        swap_tmp = target.with_suffix(".swap.mp4")
        shutil.copy2(target, swap_tmp)
        shutil.copy2(bak_path, target)
        shutil.move(str(swap_tmp), str(bak_path))
    else:
        shutil.copy2(bak_path, target)

    clip["file"] = str(target.resolve())
    clip["backup_file"] = str(bak_path.resolve())
    clips_file.write_text(json.dumps(clips, indent=2, ensure_ascii=False), encoding="utf-8")
    save_backup_snapshot(out_dir, clips)
    print(f"[DONE] restored backup for clip #{clip_index} -> {target}")
    return target


def detect_person_crop(video_path, t_sec=2.0):
    """Detect facecam / person region in a 16:9 stream video via OpenCV (if available) or FFmpeg+NumPy skin/border/motion heuristics."""
    result = {
        "cam_crop": dict(DEFAULT_CAM_CROP),
        "game_crop": dict(DEFAULT_GAME_CROP),
        "confidence": 0.0,
        "method": "default_fallback",
    }
    p = Path(video_path)
    if not p.is_file():
        return result

    w, h = 320, 180
    frames = []
    # Skip initial fade-in frames if caller passed t_sec=0, and probe forward offsets
    offsets = (2.5, 5.0, 8.0, 12.0) if float(t_sec) < 0.5 else (0.0, 2.5, 5.5, 9.0, 14.0)
    for dt in offsets:
        ss = max(0.0, float(t_sec) + dt)
        try:
            proc = subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-ss", f"{ss:.2f}", "-i", str(p),
                    "-frames:v", "1", "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
                ],
                capture_output=True,
                timeout=12,
            )
            if proc.returncode == 0 and len(proc.stdout) == w * h * 3:
                arr = np.frombuffer(proc.stdout, dtype=np.uint8).reshape((h, w, 3))
                # Skip near-black fade-in/transition frames
                if float(np.mean(arr)) >= 12.0:
                    frames.append(arr)
                if len(frames) >= 3:
                    break
        except Exception:
            continue

    if not frames:
        return result

    # 1) Try OpenCV frontal face detection across all bright frames
    try:
        import cv2
        cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        if cascade_path.is_file():
            clf = cv2.CascadeClassifier(str(cascade_path))
            best_face = None
            for frm in frames:
                gray = cv2.cvtColor(frm, cv2.COLOR_RGB2GRAY)
                faces = clf.detectMultiScale(gray, scaleFactor=1.12, minNeighbors=4, minSize=(20, 20))
                if len(faces) > 0:
                    fx, fy, fw, fh = sorted(faces, key=lambda b: b[2] * b[3], reverse=True)[0]
                    best_face = (fx / w, fy / h, fw / w, fh / h)
                    break
            if best_face is not None:
                fx, fy, fw, fh = best_face
                face_cx = fx + fw * 0.5
                face_cy = fy + fh * 0.5
                cam_w = max(0.24, min(0.34, fw * 3.6))
                cam_h = max(0.34, min(0.45, fh * 2.9))
                cam_x = max(0.0, min(1.0 - cam_w, face_cx - cam_w * 0.5))
                cam_y = max(0.0, min(1.0 - cam_h, fy - fh * 0.45))
                # Snap into standard OBS corner anchors when face sits near a stream corner
                if face_cx < 0.28:
                    cam_x = 0.0
                elif face_cx > 0.72:
                    cam_x = max(0.0, 1.0 - cam_w)
                if face_cy > 0.58:
                    cam_y = max(0.0, min(cam_y, 1.0 - cam_h))
                elif face_cy < 0.38:
                    cam_y = min(cam_y, 0.02)
                cam = parse_crop_rect({"x": cam_x, "y": cam_y, "w": cam_w, "h": cam_h}, DEFAULT_CAM_CROP)
                game_x = 0.20 if cam["x"] < 0.25 else (0.04 if cam["x"] > 0.6 else 0.14)
                game = parse_crop_rect({"x": game_x, "y": 0.0, "w": 0.72, "h": 1.0}, DEFAULT_GAME_CROP)
                return {"cam_crop": cam, "game_crop": game, "confidence": 0.92, "method": "opencv_face"}
    except Exception:
        pass

    # 2) Zero-dependency YCbCr skin density + edge-box + speaker-motion heuristic averaged over sampled frames
    skin_stack = []
    luma_ref = None
    for frm in frames:
        ff = frm.astype(np.float32)
        r, g, b = ff[:, :, 0], ff[:, :, 1], ff[:, :, 2]
        cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b
        cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        skin_stack.append(((cb >= 77) & (cb <= 129) & (cr >= 133) & (cr <= 176) & (lum >= 38)).astype(np.float32))
        if luma_ref is None:
            luma_ref = lum
    skin = np.mean(skin_stack, axis=0).astype(np.float32)
    luma = luma_ref

    if len(frames) >= 2:
        diff = np.mean(np.abs(frames[1].astype(np.float32) - frames[0].astype(np.float32)), axis=2)
    else:
        diff = np.zeros((h, w), dtype=np.float32)

    # Edge strength helps lock onto OBS webcam borders
    gx = np.abs(np.diff(luma, axis=1, prepend=luma[:, :1]))
    gy = np.abs(np.diff(luma, axis=0, prepend=luma[:1, :]))

    best_score = -1.0
    best_rect = dict(DEFAULT_CAM_CROP)
    # Candidate webcam positions: 4 corners + top/bottom center & side-middle
    candidates = [
        (0.01, 0.62, 0.24, 0.35), (0.75, 0.62, 0.24, 0.35),
        (0.01, 0.03, 0.24, 0.35), (0.75, 0.03, 0.24, 0.35),
        (0.38, 0.02, 0.24, 0.32), (0.38, 0.66, 0.24, 0.32),
        (0.01, 0.32, 0.24, 0.35), (0.75, 0.32, 0.24, 0.35),
        (0.02, 0.56, 0.28, 0.40), (0.70, 0.56, 0.28, 0.40),
    ]
    for cx, cy, cw, ch in candidates:
        x0, y0 = int(cx * w), int(cy * h)
        x1, y1 = min(w, int((cx + cw) * w)), min(h, int((cy + ch) * h))
        if x1 - x0 < 16 or y1 - y0 < 16:
            continue
        skin_patch = skin[y0:y1, x0:x1]
        skin_ratio = float(np.mean(skin_patch))
        # Center of webcam box usually holds the face more than edges
        my0, my1 = y0 + (y1 - y0) // 6, y1 - (y1 - y0) // 6
        mx0, mx1 = x0 + (x1 - x0) // 5, x1 - (x1 - x0) // 5
        center_skin = float(np.mean(skin[my0:my1, mx0:mx1])) if (my1 > my0 and mx1 > mx0) else skin_ratio
        # Check border contrast along box perimeter
        border_score = float(np.mean(gy[y0, x0:x1]) + np.mean(gy[y1 - 1, x0:x1]) + np.mean(gx[y0:y1, x0]) + np.mean(gx[y0:y1, x1 - 1])) / 80.0
        # Moderate internal motion (head/mouth movement) relative to wild gameplay or static HUD
        motion = float(np.mean(diff[y0:y1, x0:x1]))
        motion_bonus = 0.25 if 2.0 <= motion <= 22.0 else 0.05
        score = center_skin * 3.0 + skin_ratio * 1.5 + min(1.0, border_score) * 0.4 + motion_bonus
        if score > best_score:
            best_score = score
            best_rect = {"x": cx, "y": cy, "w": cw, "h": ch}

    cam = parse_crop_rect(best_rect, DEFAULT_CAM_CROP)
    game_x = 0.20 if cam["x"] < 0.25 else (0.04 if cam["x"] > 0.6 else 0.14)
    game = parse_crop_rect({"x": game_x, "y": 0.0, "w": 0.72, "h": 1.0}, DEFAULT_GAME_CROP)
    conf = round(min(0.88, max(0.35, best_score / 2.2)), 2)
    return {"cam_crop": cam, "game_crop": game, "confidence": conf, "method": "skin_border_heuristic"}


def build_render_filter(
    layout="blur",
    has_audio=True,
    zoom_punch="snap",
    has_sfx=False,
    fps=30,
    cam_crop=None,
    game_crop=None,
    split_ratio=0.38,
    zoom_intensity=1.14,
    audio_normalize=False,
    zoom_at=0.0,
    has_music=False,
    music_db=-22.0,
):
    """Build deterministic A/V-sync-locked FFmpeg filter_complex with StreamLadder split-cam, headline/meme canvas, payoff zoom, & ducked music."""
    vnorm = f"[0:v]fps={int(fps or 30)},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vn]"
    if layout == "split_cam":
        cam = parse_crop_rect(cam_crop, DEFAULT_CAM_CROP)
        game = parse_crop_rect(game_crop, DEFAULT_GAME_CROP)
        ratio = max(0.25, min(0.55, float(split_ratio or 0.38)))
        top_h = max(240, min(1320, int(round((1920 * ratio) / 2.0)) * 2))
        bot_h = 1920 - top_h
        vlayout = (
            "[vn]split=2[vcsrc][vgsrc];"
            f"[vcsrc]crop=w='min(iw,max(32,trunc(iw*{cam['w']}/2)*2))':h='min(ih,max(32,trunc(ih*{cam['h']}/2)*2))':"
            f"x='min(iw-ow,max(0,trunc(iw*{cam['x']}/2)*2))':y='min(ih-oh,max(0,trunc(ih*{cam['y']}/2)*2))',"
            f"scale=1080:{top_h}:force_original_aspect_ratio=increase,"
            f"pad=max(iw\\,1080):max(ih\\,{top_h}):(ow-iw)/2:(oh-ih)/2,"
            f"crop=1080:{top_h}:(iw-1080)/2:(ih-{top_h})/2,setsar=1[vcam];"
            f"[vgsrc]crop=w='min(iw,max(32,trunc(iw*{game['w']}/2)*2))':h='min(ih,max(32,trunc(ih*{game['h']}/2)*2))':"
            f"x='min(iw-ow,max(0,trunc(iw*{game['x']}/2)*2))':y='min(ih-oh,max(0,trunc(ih*{game['y']}/2)*2))',"
            f"scale=1080:{bot_h}:force_original_aspect_ratio=increase,"
            f"pad=max(iw\\,1080):max(ih\\,{bot_h}):(ow-iw)/2:(oh-ih)/2,"
            f"crop=1080:{bot_h}:(iw-1080)/2:(ih-{bot_h})/2,setsar=1[vgame];"
            "[vcam][vgame]vstack=inputs=2[v0]"
        )
    elif layout == "headline":
        vlayout = "[vn]scale=1080:-2:flags=lanczos,pad=1080:1920:0:700:color=black[v0]"
    elif layout == "meme":
        vlayout = "[vn]scale=1080:-2:flags=lanczos,pad=1080:1920:0:720:color=black[v0]"
    elif layout == "crop":
        vlayout = "[vn]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[v0]"
    else:
        vlayout = (
            "[vn]split=2[a][b];"
            "[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:3[bg];"
            "[b]scale=1080:-2:flags=lanczos[fg];"
            "[bg][fg]overlay=(W-w)/2:(H-h)/2[v0]"
        )

    zi = max(1.04, min(1.30, float(zoom_intensity or 1.14)))
    delta = round(zi - 1.0, 4)
    za = max(0.0, float(zoom_at or 0.0))
    if zoom_punch == "snap":
        if za > 0.5:
            zexpr = (
                f"if(lt(t,0.45),{zi:.3f}-{delta:.3f}*(t/0.45),"
                f"if(between(t,{za:.2f},{za + 0.55:.2f}),{zi:.3f}-{delta:.3f}*((t-{za:.2f})/0.55),1.0))"
            )
        else:
            zexpr = f"if(lt(t,0.45),{zi:.3f}-{delta:.3f}*(t/0.45),1.0)"
        vzoom = (f"[v0]crop=w='trunc(1080/({zexpr})/2)*2':h='trunc(1920/({zexpr})/2)*2':"
                 f"x='(iw-ow)/2':y='(ih-oh)/2',scale=1080:1920:eval=frame:flags=bilinear[vz]")
        vin = "[vz]"
    elif zoom_punch == "slow_push":
        push_delta = min(0.16, delta)
        zexpr = f"if(lt(t,2.2),1.0+{push_delta:.3f}*(t/2.2),1.0)"
        vzoom = (f"[v0]crop=w='trunc(1080/({zexpr})/2)*2':h='trunc(1920/({zexpr})/2)*2':"
                 f"x='(iw-ow)/2':y='(ih-oh)/2',scale=1080:1920:eval=frame:flags=bilinear[vz]")
        vin = "[vz]"
    else:
        vzoom = ""
        vin = "[v0]"

    vcaps = f"{vin}ass=captions.ass,format=yuv420p[v]"

    norm_filter = ",loudnorm=I=-14:TP=-1.5:LRA=11" if (audio_normalize and has_audio) else ""
    if has_audio:
        anorm = f"[0:a]aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo{norm_filter}[abase]"
    else:
        anorm = "anullsrc=r=48000:cl=stereo[abase]"

    audio_chains = [anorm]
    cur_label = "[abase]"
    next_in_idx = 1

    if has_sfx:
        delay_ms = int(round(za * 1000)) if za > 0.5 else 0
        delay_f = f",adelay={delay_ms}|{delay_ms}" if delay_ms > 0 else ""
        sfx_in = f"[{next_in_idx}:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=0.85{delay_f}[asfx]"
        audio_chains.append(sfx_in)
        next_in_idx += 1
        amix_out = "[amix1]" if has_music else "[aout]"
        audio_chains.append(f"{cur_label}[asfx]amix=inputs=2:duration=first:normalize=0{amix_out}")
        cur_label = amix_out

    if has_music:
        mdb = max(-36.0, min(-8.0, float(music_db or -22.0)))
        if has_audio:
            audio_chains.append(f"{cur_label}asplit=2[avoice][asc]")
            audio_chains.append(f"[{next_in_idx}:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume={mdb:.1f}dB[amus]")
            audio_chains.append("[amus][asc]sidechaincompress=threshold=0.04:ratio=6:attack=40:release=350[aduck]")
            audio_chains.append("[avoice][aduck]amix=inputs=2:duration=first:normalize=0[aout]")
        else:
            audio_chains.append(f"[{next_in_idx}:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume={mdb:.1f}dB[amus]")
            audio_chains.append(f"{cur_label}[amus]amix=inputs=2:duration=first:normalize=0[aout]")
        cur_label = "[aout]"
    elif not has_sfx:
        audio_chains[0] = audio_chains[0].replace("[abase]", "[aout]")

    parts = [vnorm, vlayout]
    if vzoom:
        parts.append(vzoom)
    parts.append(vcaps)
    parts.extend(audio_chains)
    return ";".join(parts)


def fetch_section(url, clip, work, n):
    """Lite mode: download only this clip's section (cached by time range for fast resume/re-render)."""
    a = max(0, int(clip["start"]) - SECTION_PAD)
    b = int(clip["end"]) + SECTION_PAD + 1
    cached = next((p for p in work.glob(f"sec{n:02d}_{a}_{b}.*") if p.suffix not in (".part", ".ytdl") and is_valid_media_file(p)), None)
    if cached is not None:
        return cached.resolve(), float(a)
    for old in work.glob(f"sec{n:02d}*"):
        old.unlink()
    run([*ytdlp_cmd(),
         "-f", "bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080]/bv*[height<=1080]+ba/b[height<=1080]/best[height<=1080]/b",
         "--downloader-args", "ffmpeg_i:-http_persistent 0 -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 2",
         "--merge-output-format", "mp4",
         "--download-sections", f"*{a}-{b}",
         "-o", str(work / f"sec{n:02d}_{a}_{b}.%(ext)s"), url])
    f = next((p for p in work.glob(f"sec{n:02d}_{a}_{b}.*") if p.suffix not in (".part", ".ytdl")), None)
    if f is None:
        raise RuntimeError("section download produced no file")
    return f.resolve(), float(a)


def run_ffmpeg_checked(cmd, cwd):
    res = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        lines = [line.strip() for line in err.splitlines() if line.strip()]
        # FFmpeg 7/8 prints noisy thread-teardown lines last; surface the real root-cause lines first.
        useful = [
            l for l in lines
            if "Task finish" not in l and "Terminating thread with return code" not in l
        ]
        chosen = useful[:4] if useful else lines[-4:]
        tail = " | ".join(chosen)
        raise RuntimeError(tail or f"ffmpeg exited with code {res.returncode}")
    return res


ENCODER_PRESETS = {
    "nvenc": [
        ["-c:v", "h264_nvenc", "-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "20", "-b:v", "0", "-pix_fmt", "yuv420p"],
        ["-c:v", "h264_nvenc", "-preset", "medium", "-rc", "vbr", "-cq", "20", "-b:v", "0", "-pix_fmt", "yuv420p"],
        ["-c:v", "h264_nvenc", "-preset", "fast", "-cq", "22", "-pix_fmt", "yuv420p"],
    ],
    "qsv": [
        ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "21", "-pix_fmt", "yuv420p"],
    ],
    "amf": [
        ["-c:v", "h264_amf", "-quality", "balanced", "-qp_i", "20", "-qp_p", "22", "-pix_fmt", "yuv420p"],
    ],
    "videotoolbox": [
        ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"],
    ],
    "vaapi": [
        ["-vaapi_device", "/dev/dri/renderD128", "-c:v", "h264_vaapi", "-qp", "20"],
    ],
}

_HW_ENCODER_PROBE_CACHE = None


def probe_working_hw_encoders():
    """Return list of hardware encoder family names verified via 1-frame FFmpeg test."""
    global _HW_ENCODER_PROBE_CACHE
    if _HW_ENCODER_PROBE_CACHE is not None:
        return list(_HW_ENCODER_PROBE_CACHE)
    working = []
    try:
        enc_res = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True, timeout=6)
        enc_txt = enc_res.stdout or ""
    except Exception:
        enc_txt = ""
    codec_map = {
        "nvenc": "h264_nvenc",
        "qsv": "h264_qsv",
        "amf": "h264_amf",
        "videotoolbox": "h264_videotoolbox",
        "vaapi": "h264_vaapi",
    }
    for hw, codec in codec_map.items():
        if codec not in enc_txt:
            continue
        if hw == "vaapi" and not Path("/dev/dri/renderD128").exists():
            continue
        try:
            test_cmd = ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1", "-frames:v", "1"]
            if hw == "vaapi":
                test_cmd += ["-vaapi_device", "/dev/dri/renderD128", "-vf", "format=nv12,hwupload", "-c:v", codec]
            else:
                test_cmd += ["-c:v", codec]
            test_cmd += ["-f", "null", "-"]
            r = subprocess.run(test_cmd, capture_output=True, text=True, timeout=8)
            if r.returncode == 0:
                working.append(hw)
        except Exception:
            pass
    _HW_ENCODER_PROBE_CACHE = working
    return list(working)


def encoder_attempt_order(encoder="auto"):
    enc = str(encoder or "auto").lower()
    if enc == "cpu":
        return []
    if enc == "auto":
        return ["nvenc", "qsv", "amf", "videotoolbox", "vaapi"]
    if enc in ENCODER_PRESETS:
        return [enc]
    return []


def render(
    video,
    base,
    clip,
    sents,
    out_dir,
    n,
    layout,
    encoder="auto",
    hook_style="kinetic_banner",
    zoom_punch="snap",
    hook_sfx="impact_boom",
    caption_template="hormozi_pop",
    caption_position="bottom",
    caption_accent="#FFE600",
    words_per_line=3,
    hook_duration=2.8,
    zoom_intensity=1.14,
    cam_crop=None,
    game_crop=None,
    split_ratio=0.38,
    audio_normalize=False,
    fps=30,
    creator_tag="",
    watermark_style="off",
    watermark_text="",
    watermark_opacity=0.25,
    watermark_size="medium",
    music_mood="none",
    music_db=-22.0,
    require_gpu=False,
):
    d = out_dir / f"clip{n:02d}"
    d.mkdir(parents=True, exist_ok=True)
    info = probe_media_info(video)
    local_ss = max(0.0, float(clip["start"]) - 0.3 - float(base))
    clip_dur = max(1.0, float(clip["end"]) - (float(base) + local_ss) + 0.4)
    origin = float(base) + local_ss

    make_ass(
        d / "captions.ass",
        clip,
        sents,
        origin,
        hook_style=hook_style,
        caption_template=caption_template,
        caption_position=caption_position,
        caption_accent=caption_accent,
        words_per_line=words_per_line,
        hook_duration=hook_duration,
        creator_tag=creator_tag,
        layout=layout,
        watermark_style=watermark_style,
        watermark_text=watermark_text,
        watermark_opacity=watermark_opacity,
        watermark_size=watermark_size,
    )
    sfx_path = generate_hook_sfx(hook_sfx, d / "hook_sfx.wav") if hook_sfx and hook_sfx != "none" else None
    music_path = generate_music_bed(music_mood, d / "music_bed.wav", duration=clip_dur + 2.0) if music_mood and music_mood != "none" else None
    zoom_at = float(clip.get("payoff_t") or 0.0)
    if zoom_at >= clip_dur - 0.8:
        zoom_at = 0.0

    fc = build_render_filter(
        layout=layout,
        has_audio=info["has_audio"],
        zoom_punch=zoom_punch,
        has_sfx=sfx_path is not None,
        fps=fps,
        cam_crop=cam_crop,
        game_crop=game_crop,
        split_ratio=split_ratio,
        zoom_intensity=zoom_intensity,
        audio_normalize=audio_normalize,
        zoom_at=zoom_at,
        has_music=music_path is not None,
        music_db=music_db,
    )

    slug = re.sub(r"[^a-z0-9]+", "_", str(clip.get("title") or "clip").lower()).strip("_")[:40] or "clip"
    out = (out_dir / f"clip{n:02d}_{slug}.mp4").resolve()
    tmp_out = (out_dir / f".tmp_clip{n:02d}_{slug}.mp4").resolve()

    if local_ss > 5.0:
        in_seek = ["-ss", f"{local_ss - 4.0:.3f}"]
        out_seek = ["-ss", "4.000"]
    else:
        in_seek = []
        out_seek = ["-ss", f"{local_ss:.3f}"] if local_ss > 0.05 else []

    inputs = in_seek + ["-i", str(video)] + out_seek
    if sfx_path is not None:
        inputs += ["-i", str(sfx_path)]
    if music_path is not None:
        inputs += ["-stream_loop", "-1", "-i", str(music_path)]

    base_cmd = ["ffmpeg", "-y", "-v", "error"] + inputs + [
        "-t", f"{clip_dur:.3f}",
        "-filter_complex", fc,
        "-map", "[v]", "-map", "[aout]",
        "-r", str(int(fps or 30)),
    ]
    tail = ["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(tmp_out)]

    cpu_enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
    rendered = False
    used_encoder = "cpu:libx264"
    last_err = None
    hw_order = encoder_attempt_order(encoder)
    for hw in hw_order:
        if hw == "vaapi" and not Path("/dev/dri/renderD128").exists():
            continue
        for gpu_enc in ENCODER_PRESETS[hw]:
            try:
                cmd_enc = list(gpu_enc)
                cmd_base = list(base_cmd)
                if hw == "vaapi":
                    va_idx = cmd_enc.index("-vaapi_device")
                    dev = cmd_enc.pop(va_idx + 1)
                    cmd_enc.pop(va_idx)
                    cmd_base = ["ffmpeg", "-y", "-v", "error", "-vaapi_device", dev] + inputs + [
                        "-t", f"{clip_dur:.3f}",
                        "-filter_complex", fc.replace("[v]", "[v_pre]") + ";[v_pre]format=nv12,hwupload[v]",
                        "-map", "[v]", "-map", "[aout]",
                        "-r", str(int(fps or 30)),
                    ]
                run_ffmpeg_checked(cmd_base + cmd_enc + tail, cwd=d)
                rendered = True
                used_encoder = f"gpu:{gpu_enc[1]}"
                print(f"      rendered on GPU ({gpu_enc[1]})")
                break
            except Exception as e:
                last_err = e
                low_e = str(e).lower()
                if "driver does not support" in low_e or "nvenc api version" in low_e or "no nvenc capable" in low_e:
                    break
        if rendered:
            break

    if hw_order and not rendered:
        if encoder != "auto" or require_gpu:
            if tmp_out.exists():
                tmp_out.unlink()
            raise RuntimeError(f"GPU encoding required ({encoder}), failed: {last_err}")
        print(f"      Hardware encoder unavailable ({str(last_err)[:200]}), using CPU libx264 instead")

    if not rendered:
        run_ffmpeg_checked(base_cmd + cpu_enc + tail, cwd=d)
        used_encoder = "cpu:libx264"

    if not tmp_out.is_file() or tmp_out.stat().st_size < 4096:
        raise RuntimeError("FFmpeg produced an empty output file")

    bak = create_render_backup(out, out_dir)
    if bak is not None:
        clip["backup_file"] = str(bak)
    clip["render_encoder"] = used_encoder
    os.replace(str(tmp_out), str(out))
    return out


def rerender_single_clip(out_dir, clip_index, overrides_path=None, encoder="auto", layout_default="blur"):
    """Re-render a single clip from clips.json + cached sents/section while keeping a backup of the prior MP4."""
    clips_file = out_dir / "clips.json"
    if not clips_file.is_file():
        sys.exit(f"clips.json not found in {out_dir}")
    clips = json.loads(clips_file.read_text(encoding="utf-8"))
    if clip_index < 1 or clip_index > len(clips):
        sys.exit(f"Clip #{clip_index} out of range (1..{len(clips)})")

    clip = clips[clip_index - 1]
    if overrides_path and Path(overrides_path).is_file():
        ov = json.loads(Path(overrides_path).read_text(encoding="utf-8"))
        for k in (
            "start", "end", "hook_text", "payoff_text", "headline", "hook_style", "zoom_punch", "hook_sfx", "layout",
            "title", "caption_template", "caption_position", "caption_accent", "words_per_line",
            "hook_duration", "zoom_intensity", "cam_crop", "game_crop", "split_ratio",
            "audio_normalize", "creator_tag", "watermark_style", "watermark_text", "watermark_opacity",
            "watermark_size", "music_mood", "music_db", "payoff_t", "reactions",
        ):
            if k in ov and ov[k] is not None:
                clip[k] = ov[k]

    work = out_dir / "work"
    sents_file = work / "sents.json"
    sents = json.loads(sents_file.read_text(encoding="utf-8")) if sents_file.is_file() else []

    src_key_file = work / "source_key.txt"
    src_val = src_key_file.read_text(encoding="utf-8").strip() if src_key_file.is_file() else ""
    video = next((p for p in work.glob(f"sec{clip_index:02d}*") if p.suffix not in (".part", ".ytdl") and is_valid_media_file(p)), None)
    if video is not None:
        m = re.match(rf"^sec{clip_index:02d}_(\d+)_(\d+)", video.stem)
        base = float(m.group(1)) if m else max(0, int(clip["start"]) - SECTION_PAD)
    elif src_val.startswith("file|"):
        video = Path(src_val.split("|", 2)[1])
        base = 0.0
    elif (work / "source.mp4").exists():
        video = work / "source.mp4"
        base = 0.0
    elif src_val.startswith("url|"):
        url = src_val.split("|", 1)[1]
        video, base = fetch_section(url, clip, work, clip_index)
    else:
        sys.exit("Cannot locate source video or section to re-render.")

    out = render(
        video,
        base,
        clip,
        sents,
        out_dir,
        clip_index,
        clip.get("layout", layout_default),
        encoder,
        hook_style=clip.get("hook_style", "kinetic_banner"),
        zoom_punch=clip.get("zoom_punch", "snap"),
        hook_sfx=clip.get("hook_sfx", "impact_boom"),
        caption_template=clip.get("caption_template", "hormozi_pop"),
        caption_position=clip.get("caption_position", "bottom"),
        caption_accent=clip.get("caption_accent", "#FFE600"),
        words_per_line=clip.get("words_per_line", 3),
        hook_duration=clip.get("hook_duration", 2.8),
        zoom_intensity=clip.get("zoom_intensity", 1.14),
        cam_crop=clip.get("cam_crop"),
        game_crop=clip.get("game_crop"),
        split_ratio=clip.get("split_ratio", 0.38),
        audio_normalize=bool(clip.get("audio_normalize", False)),
        creator_tag=clip.get("creator_tag", ""),
        watermark_style=clip.get("watermark_style", "off"),
        watermark_text=clip.get("watermark_text", ""),
        watermark_opacity=clip.get("watermark_opacity", 0.25),
        watermark_size=clip.get("watermark_size", "medium"),
        music_mood=clip.get("music_mood", "none"),
        music_db=clip.get("music_db", -22.0),
    )
    clip["file"] = str(out)
    clip["range"] = f"{hms(clip['start'])} - {hms(clip['end'])}"
    clips_file.write_text(json.dumps(clips, indent=2, ensure_ascii=False), encoding="utf-8")
    save_backup_snapshot(out_dir, clips)
    print(f"[DONE] re-rendered clip #{clip_index} -> {out}")
    return out


# ---------------------------------------------------------------- main
def main():
    load_dotenv_file()

    ap = argparse.ArgumentParser()
    ap.add_argument("source", nargs="?", default="", help="YouTube/Twitch URL or local video file")
    ap.add_argument("--out", default="clips_out")
    ap.add_argument("--top", type=int, default=8)
    ap.add_argument("--candidates", type=int, default=0, help="peaks to judge with LLM (default 3x top)")
    ap.add_argument("--pre-candidates", type=int, default=0,
                    help="peak windows to transcribe in peaks mode (default ~1.35x candidates)")
    ap.add_argument("--mode", choices=["peaks", "full"], default="peaks",
                    help="peaks = transcribe only ~100s around spikes (minutes for 10h); full = whole audio")
    ap.add_argument("--whisper-backend", choices=["auto", "local", "api"], default="auto",
                    help="local = faster-whisper; api = Groq/OpenAI Whisper API; auto = api if STT/GROQ key set")
    ap.add_argument("--whisper-model", default="small",
                    help="local faster-whisper model (use small or base on 3GB GPU)")
    ap.add_argument("--stt-workers", type=int, default=2, help="parallel uploads when --whisper-backend api")
    ap.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto",
                    help="local transcription device (auto = GPU, falls back to CPU)")
    ap.add_argument("--encoder", choices=["auto", "nvenc", "qsv", "amf", "videotoolbox", "vaapi", "cpu"], default="auto",
                    help="video encoder (auto = hardware NVENC/QSV/AMF/VideoToolbox/VAAPI, falls back to CPU)")
    ap.add_argument("--require-gpu", action="store_true", help="fail instead of falling back to CPU libx264")
    ap.add_argument("--language", default=None, help="e.g. en (skips language detection)")
    ap.add_argument("--layout", choices=["blur", "crop", "split_cam", "headline", "meme"], default="blur")
    ap.add_argument("--cam-crop", default="0.02,0.62,0.24,0.34", help="normalized facecam x,y,w,h for split_cam")
    ap.add_argument("--game-crop", default="0.14,0.0,0.72,1.0", help="normalized gameplay x,y,w,h for split_cam")
    ap.add_argument("--split-ratio", type=float, default=0.38, help="top facecam height ratio (0.25..0.55)")
    ap.add_argument("--auto-cam", action="store_true", help="auto-detect person/facecam region for split_cam")
    ap.add_argument("--detect-person", action="store_true", help="print JSON detected facecam/game crops for source and exit")
    ap.add_argument("--detect-time", type=float, default=2.0, help="timestamp (s) for --detect-person")
    ap.add_argument("--fps", type=int, choices=[30, 60], default=30, help="output frame rate")
    ap.add_argument("--min-score", type=int, default=0)
    ap.add_argument("--niche", choices=list(CAMPAIGN_PRESETS.keys()), default="variety_gaming_rage",
                    help="campaign niche preset (default: variety_gaming_rage)")
    ap.add_argument("--campaign-json", default=None, help="optional JSON file overriding niche brief & hype words")
    ap.add_argument("--hook-style", choices=["kinetic_banner", "clean_top", "minimal", "none"], default="kinetic_banner")
    ap.add_argument("--hook-duration", type=float, default=2.8, help="seconds to show 0-3s hook text")
    ap.add_argument("--zoom-punch", choices=["snap", "slow_push", "off"], default="snap")
    ap.add_argument("--zoom-intensity", type=float, default=1.14, help="zoom punch peak scale (1.04..1.30)")
    ap.add_argument("--hook-sfx", choices=["impact_boom", "whoosh_riser", "glitch_pop", "none"], default="impact_boom")
    ap.add_argument("--caption-template", choices=["hormozi_pop", "clean_bold", "boxed_dark", "neon_cyan", "minimal_lower"], default="hormozi_pop")
    ap.add_argument("--caption-position", choices=["bottom", "middle", "top"], default="bottom")
    ap.add_argument("--caption-accent", default="#FFE600", help="hex color for caption accent (#RRGGBB)")
    ap.add_argument("--words-per-line", type=int, default=3, help="caption words per cue (1..6)")
    ap.add_argument("--audio-normalize", action="store_true", help="apply EBU R128 loudness normalization")
    ap.add_argument("--creator-tag", default="", help="optional subtle @handle corner tag")
    ap.add_argument("--watermark-style", choices=["off", "drift", "center", "low"], default="off")
    ap.add_argument("--watermark-text", default="", help="dynamic safe-band watermark text")
    ap.add_argument("--watermark-opacity", type=float, default=0.25, help="watermark opacity (0.10..0.60)")
    ap.add_argument("--watermark-size", choices=["small", "medium", "large"], default="medium")
    ap.add_argument("--music-mood", choices=["none", "hype", "emotional", "chill"], default="none")
    ap.add_argument("--music-db", type=float, default=-22.0, help="background music bed dB (-36..-8)")
    ap.add_argument("--launch-mode", action="store_true", help="score first-look / launch coverage generously")
    ap.add_argument("--rerender-clip", type=int, default=0, help="re-render a single clip index from clips.json")
    ap.add_argument("--restore-backup", type=int, default=0, help="restore prior backup render for clip index")
    ap.add_argument("--resume-render", action="store_true", help="resume unfinished clips from clips.json cache")
    ap.add_argument("--clip-overrides", default=None, help="JSON overrides for --rerender-clip")
    ap.add_argument("--delay", type=float, default=6.0, help="seconds between live LLM batch calls")
    ap.add_argument("--skip-llm-check", action="store_true", help="skip startup LLM preflight check")
    ap.add_argument("--rejudge", action="store_true", help="ignore cached LLM judgments and re-score peaks")
    ap.add_argument("--full", action="store_true", help="download the whole video (not lite mode)")
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--no-chat", action="store_true")
    ap.add_argument("--chat-timeout", type=int, default=45,
                    help="max seconds to wait for chat replay (0 = no limit)")
    args = ap.parse_args()

    out_dir = Path(args.out)
    if args.detect_person:
        if not args.source:
            ap.error("source is required with --detect-person")
        print(json.dumps(detect_person_crop(args.source, t_sec=args.detect_time)))
        return
    if args.restore_backup > 0:
        restore_clip_backup(out_dir, args.restore_backup)
        return
    if args.rerender_clip > 0:
        rerender_single_clip(out_dir, args.rerender_clip, args.clip_overrides, args.encoder, args.layout)
        return

    if not args.source:
        ap.error("source is required unless --rerender-clip or --restore-backup is specified")

    cam_crop = parse_crop_rect(args.cam_crop, DEFAULT_CAM_CROP)
    game_crop = parse_crop_rect(args.game_crop, DEFAULT_GAME_CROP)

    campaign = build_campaign_context(args.niche, args.campaign_json, launch_mode=args.launch_mode)
    preset = campaign["preset"]
    min_score = args.min_score if args.min_score > 0 else int(preset.get("min_score", 7))
    min_dur = int(preset.get("min_dur", MIN_DUR))
    max_dur = int(preset.get("max_dur", MAX_DUR))

    t_start = time.time()
    work = out_dir / "work"
    work.mkdir(parents=True, exist_ok=True)
    check_cache(work, source_key(args.source))

    # Fast resume mode: recover directly from cached clips.json & sents.json if already scored
    clips_file = out_dir / "clips.json"
    sents_file = work / "sents.json"
    resumed_final = None
    if args.resume_render and clips_file.is_file() and sents_file.is_file():
        try:
            resumed_final = json.loads(clips_file.read_text(encoding="utf-8"))
            sents = json.loads(sents_file.read_text(encoding="utf-8"))
            if isinstance(resumed_final, list) and resumed_final:
                print(f"[5] Resuming {len(resumed_final)} cached clip candidates from {clips_file}")
                src = get_source(args.source, work, args.full)
            else:
                resumed_final = None
        except Exception:
            resumed_final = None

    if resumed_final is None:
        try:
            llm_cfg = resolve_llm_config()
            stt_cfg = resolve_stt_config(args.whisper_backend, args.whisper_model)
        except ValueError as e:
            sys.exit(str(e))

        from openai import OpenAI
        client = OpenAI(base_url=llm_cfg["base_url"], api_key=llm_cfg["api_key"], timeout=120)
        if not args.skip_llm_check:
            client = verify_llm(client, llm_cfg)

        src = get_source(args.source, work, args.full)
        db = audio_db(src["audio"], work)
        duration = len(db)
        print(f"    stream length: {hms(duration)} | niche: {preset['name']}")
        chat = None if args.no_chat else get_chat_counts(src["url"], work, duration, timeout=args.chat_timeout)

        n_candidates = args.candidates or args.top * 3

        if args.mode == "peaks":
            pre_k = args.pre_candidates or max(n_candidates, int(round(n_candidates * 1.35)))
            pre_sig = build_pre_signal(db, chat, duration)
            pre_peaks = pick_peaks(pre_sig, pre_k)
            intervals = peak_windows(pre_peaks, duration)
            tx_secs = sum(e - s for s, e in intervals)
            pct = 100.0 * tx_secs / max(1, duration)
            print(f"[4] Peak-only transcription ({stt_cfg['backend']}:{stt_cfg['model']}): "
                  f"{len(pre_peaks)} spikes -> {len(intervals)} windows "
                  f"({tx_secs / 60:.1f} min of {hms(duration)}, {pct:.1f}% of stream)")
            words = transcribe_intervals(src["audio"], work, stt_cfg, intervals,
                                         args.device, args.language, args.stt_workers)
        else:
            print(f"[4] Full-stream transcription ({stt_cfg['backend']}:{stt_cfg['model']})...")
            words = transcribe_full(src["audio"], work, stt_cfg, duration,
                                    args.device, args.language, args.stt_workers)
            pre_peaks = None

        if not words:
            sys.exit("No speech found.")
        sents = to_sentences(words)
        sents_file.write_text(json.dumps(sents, ensure_ascii=False), encoding="utf-8")

        print("[5] Scoring highlights...")
        sig = build_signal(db, words, chat, duration, hype_re=campaign["hype_re"])
        if pre_peaks is not None:
            peaks = sorted(pre_peaks, key=lambda p: float(sig[p]), reverse=True)[:n_candidates]
        else:
            peaks = pick_peaks(sig, n_candidates)
        print(f"    judging {len(peaks)} peaks with {llm_cfg['model']}")

        clips, failures, best_seen = [], 0, 0
        smax = max(float(sig.max()), 1e-6)
        batch_size = 2 if llm_cfg.get("is_local") else 5
        effective_delay = 0.0 if llm_cfg.get("is_local") else args.delay
        for b_start in range(0, len(peaks), batch_size):
            batch_peaks = peaks[b_start:b_start + batch_size]
            batch_items = [(p, float(sig[p])) for p in batch_peaks]
            b_end = b_start + len(batch_peaks)
            print(f"  [{b_start + 1}-{b_end}/{len(peaks)}] judging {len(batch_peaks)} peaks...")
            batch_res, made_api = judge_peaks_batch(
                client, llm_cfg["model"], batch_items, sents,
                llm_cfg["reasoning"], work=work, rejudge=args.rejudge,
                system_prompt=campaign["system_prompt"], prompt_hash=campaign["prompt_hash"],
                min_dur=min_dur, max_dur=max_dur,
            )
            for idx_off, p in enumerate(batch_peaks, 1):
                g_idx = b_start + idx_off
                c, ok, _ = batch_res.get(p, (None, False, False))
                if not ok:
                    failures += 1
                    print(f"    [{g_idx}/{len(peaks)}] {hms(p)} -> API/parse failure")
                elif c is None:
                    pass
                elif c["llm_score"] >= min_score:
                    best_seen = max(best_seen, c["llm_score"])
                    c["signal"] = round(float(sig[p]) / smax * 10, 1)
                    c["final"] = round(0.7 * c["llm_score"] + 0.3 * c["signal"], 2)
                    c["hook_style"] = args.hook_style
                    c["hook_duration"] = args.hook_duration
                    c["zoom_punch"] = args.zoom_punch
                    c["zoom_intensity"] = args.zoom_intensity
                    c["hook_sfx"] = args.hook_sfx
                    c["layout"] = args.layout
                    c["caption_template"] = args.caption_template
                    c["caption_position"] = args.caption_position
                    c["caption_accent"] = args.caption_accent
                    c["words_per_line"] = args.words_per_line
                    c["cam_crop"] = cam_crop
                    c["game_crop"] = game_crop
                    c["split_ratio"] = args.split_ratio
                    c["audio_normalize"] = args.audio_normalize
                    c["creator_tag"] = args.creator_tag
                    c["watermark_style"] = args.watermark_style
                    c["watermark_text"] = args.watermark_text
                    c["watermark_opacity"] = args.watermark_opacity
                    c["watermark_size"] = args.watermark_size
                    c["music_mood"] = args.music_mood
                    c["music_db"] = args.music_db
                    clips.append(c)
                    print(f"    [{g_idx}/{len(peaks)}] {hms(p)} kept: {c['title']} (llm {c['llm_score']}, signal {c['signal']})")
                else:
                    best_seen = max(best_seen, c["llm_score"])
                    print(f"    [{g_idx}/{len(peaks)}] {hms(p)} scored {c['llm_score']} < {min_score}, dropped ({c.get('title', '')})")
            if made_api and b_end < len(peaks) and effective_delay > 0:
                time.sleep(effective_delay)

        if failures == len(peaks):
            sys.exit("Every LLM call failed, so no clips could be judged. Check LLM_BASE_URL / LLM_API_KEY / "
                     "LLM_MODEL and the error messages above. Transcripts are cached, so re-running is instant.")
        if failures:
            print(f"    note: {failures}/{len(peaks)} peaks could not be judged (API/parse errors)")

        final = dedupe(clips)[: args.top]
        print(f"[6] {len(final)} clips selected")
        if not final and best_seen > 0:
            print(f"    tip: highest LLM score was {best_seen} (below --min-score {min_score}). "
                  f"Re-run with --min-score {max(1, min(best_seen, min_score - 1))} to keep them.")
    else:
        final = resumed_final
        print(f"[6] Resuming render queue ({len(final)} clips)")

    # Save candidate metadata immediately before rendering starts so crash/cancel keeps all picks
    for n, c in enumerate(final, 1):
        c["index"] = n
        c["range"] = f"{hms(c['start'])} - {hms(c['end'])}"
    clips_file.write_text(json.dumps(final, indent=2, ensure_ascii=False), encoding="utf-8")
    save_backup_snapshot(out_dir, final, args.source)

    for n, c in enumerate(final, 1):
        if args.no_render:
            continue
        existing = c.get("file")
        if args.resume_render and existing and is_valid_media_file(existing):
            print(f"    clip {n}/{len(final)}: cached valid MP4 found, skipping")
            continue
        print(f"    clip {n}/{len(final)}: " + ("downloading section..." if not src["video"] else "rendering..."))
        try:
            if src["video"]:
                video, base = src["video"], 0.0
            else:
                video, base = fetch_section(src["url"], c, work, n)
            eff_layout = c.get("layout", args.layout)
            eff_cam = c.get("cam_crop", cam_crop)
            eff_game = c.get("game_crop", game_crop)
            if args.auto_cam and eff_layout == "split_cam":
                det = detect_person_crop(video, t_sec=max(0.5, float(c["start"]) - float(base) + 2.0))
                if det.get("confidence", 0) >= 0.35:
                    eff_cam = det["cam_crop"]
                    eff_game = det["game_crop"]
                    c["cam_crop"] = eff_cam
                    c["game_crop"] = eff_game
                    print(f"      auto-detected person ({det['method']}, conf={det['confidence']}): cam={eff_cam}")
            out_path = render(
                video, base, c, sents, out_dir, n,
                eff_layout, args.encoder,
                hook_style=c.get("hook_style", args.hook_style),
                zoom_punch=c.get("zoom_punch", args.zoom_punch),
                hook_sfx=c.get("hook_sfx", args.hook_sfx),
                caption_template=c.get("caption_template", args.caption_template),
                caption_position=c.get("caption_position", args.caption_position),
                caption_accent=c.get("caption_accent", args.caption_accent),
                words_per_line=c.get("words_per_line", args.words_per_line),
                hook_duration=c.get("hook_duration", args.hook_duration),
                zoom_intensity=c.get("zoom_intensity", args.zoom_intensity),
                cam_crop=eff_cam,
                game_crop=eff_game,
                split_ratio=c.get("split_ratio", args.split_ratio),
                audio_normalize=bool(c.get("audio_normalize", args.audio_normalize)),
                fps=args.fps,
                creator_tag=c.get("creator_tag", args.creator_tag),
                watermark_style=c.get("watermark_style", args.watermark_style),
                watermark_text=c.get("watermark_text", args.watermark_text),
                watermark_opacity=c.get("watermark_opacity", args.watermark_opacity),
                watermark_size=c.get("watermark_size", args.watermark_size),
                music_mood=c.get("music_mood", args.music_mood),
                music_db=c.get("music_db", args.music_db),
                require_gpu=args.require_gpu,
            )
            c["file"] = str(out_path)
        except Exception as e:
            print(f"      render failed for clip {n}: {str(e)[:220]} (continuing)")
            c["file"] = None
        clips_file.write_text(json.dumps(final, indent=2, ensure_ascii=False), encoding="utf-8")
        save_backup_snapshot(out_dir, final, args.source)

    with open(out_dir / "clips.txt", "w", encoding="utf-8") as f:
        for n, c in enumerate(final, 1):
            f.write(f"#{n} {c.get('title', '')}  [final {c['final']} | llm {c['llm_score']} | signal {c['signal']}]\n"
                    f"  {c['range']} (~{c['end'] - c['start']:.0f}s)  category: {c.get('category', '')}\n"
                    f"  hook: \"{c.get('hook_line', '')}\"\n  on-screen: {c.get('hook_text', '')}\n"
                    f"  scroll-stopper: {c.get('hook_style')} / {c.get('zoom_punch')} / {c.get('hook_sfx')} | tpl={c.get('caption_template')}\n"
                    f"  ig/tiktok: {c.get('social_caption', '')}\n"
                    f"  why: {c.get('why', '')}\n  tip: {c.get('editing_tip', '')}\n\n")
    print(f"[DONE] finished in {time.time() - t_start:.1f}s -> see {out_dir}/clips.txt")


if __name__ == "__main__":
    main()
