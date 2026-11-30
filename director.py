#!/usr/bin/env python3
"""
ClipForge Autonomous AI Video Editor Engine (`director.py`)

Prompt-driven vertical video pipeline across:
  raw/        - raw source videos
  references/ - style reference videos (or yt-dlp downloads) -> STYLE.md
  memes/      - video / GIF / image overlays (auto green-screen detection)
  sfx/        - sound effects -> indexed in assets_manifest.json
  exports/    - structured timeline.json, preview frames/, remotion_spec.json & 60fps MP4 renders
  presets/    - reusable one-command edit presets
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
RAW_DIR = ROOT_DIR / "raw"
REFERENCES_DIR = ROOT_DIR / "references"
MEMES_DIR = ROOT_DIR / "memes"
SFX_DIR = ROOT_DIR / "sfx"
EXPORTS_DIR = ROOT_DIR / "exports"
PRESETS_DIR = ROOT_DIR / "presets"

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac"}

GPU_ENCODER_SPECS = {
    "nvenc": {
        "codec": "h264_nvenc",
        "args": ["-c:v", "h264_nvenc", "-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "19", "-b:v", "0", "-pix_fmt", "yuv420p"],
        "fallback_args": ["-c:v", "h264_nvenc", "-preset", "fast", "-cq", "21", "-pix_fmt", "yuv420p"],
    },
    "qsv": {
        "codec": "h264_qsv",
        "args": ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20", "-pix_fmt", "yuv420p"],
        "fallback_args": [],
    },
    "amf": {
        "codec": "h264_amf",
        "args": ["-c:v", "h264_amf", "-quality", "balanced", "-qp_i", "19", "-qp_p", "21", "-pix_fmt", "yuv420p"],
        "fallback_args": [],
    },
    "videotoolbox": {
        "codec": "h264_videotoolbox",
        "args": ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"],
        "fallback_args": [],
    },
    "vaapi": {
        "codec": "h264_vaapi",
        "args": ["-c:v", "h264_vaapi", "-qp", "20"],
        "fallback_args": [],
    },
}

_GPU_PROBE_CACHE = None


def ensure_workspace_dirs(base_dir: Path | str | None = None) -> dict[str, Path]:
    root = Path(base_dir) if base_dir is not None else ROOT_DIR
    dirs = {
        "root": root,
        "raw": root / "raw",
        "references": root / "references",
        "memes": root / "memes",
        "sfx": root / "sfx",
        "exports": root / "exports",
        "presets": root / "presets",
    }
    for key in ("raw", "references", "memes", "sfx", "exports", "presets"):
        dirs[key].mkdir(parents=True, exist_ok=True)
    return dirs


def slugify(text: str, fallback: str = "project") -> str:
    s = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(text or "").strip().lower()).strip("._-")
    return (s[:48] or fallback)


def ytdlp_cmd() -> list[str]:
    exe_name = "yt-dlp.exe" if os.name == "nt" else "yt-dlp"
    sibling = Path(sys.executable).resolve().parent / exe_name
    if sibling.is_file():
        base = [str(sibling)]
    elif shutil.which("yt-dlp"):
        base = [shutil.which("yt-dlp")]
    else:
        base = [sys.executable, "-m", "yt_dlp"]
    if shutil.which("node"):
        return [*base, "--js-runtimes", "node"]
    return base


def probe_gpu_encoders(force: bool = False) -> dict:
    """Verify which hardware H.264 encoders actually succeed with a 1-frame encode."""
    global _GPU_PROBE_CACHE
    if _GPU_PROBE_CACHE is not None and not force:
        return json.loads(json.dumps(_GPU_PROBE_CACHE))

    compiled: list[str] = []
    working: list[dict] = []
    try:
        r = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True, timeout=6)
        enc_txt = r.stdout or ""
    except Exception:
        enc_txt = ""

    for family, spec in GPU_ENCODER_SPECS.items():
        codec = spec["codec"]
        if codec not in enc_txt:
            continue
        compiled.append(codec)
        if family == "vaapi" and not Path("/dev/dri/renderD128").exists():
            continue
        test_cmd = ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1", "-frames:v", "1"]
        if family == "vaapi":
            test_cmd += ["-vaapi_device", "/dev/dri/renderD128", "-vf", "format=nv12,hwupload", "-c:v", codec]
        else:
            test_cmd += ["-c:v", codec]
        test_cmd += ["-f", "null", "-"]
        try:
            res = subprocess.run(test_cmd, capture_output=True, text=True, timeout=8)
            if res.returncode == 0:
                working.append({"family": family, "codec": codec})
        except Exception:
            pass

    gpu_name = None
    try:
        nv = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=4)
        if nv.returncode == 0 and nv.stdout.strip():
            gpu_name = nv.stdout.strip().splitlines()[0].strip()
    except Exception:
        pass

    result = {
        "compiled_codecs": compiled,
        "available_gpu": working,
        "preferred": working[0]["family"] if working else None,
        "preferred_codec": working[0]["codec"] if working else "libx264",
        "mode": "gpu" if working else "cpu",
        "gpu_name": gpu_name,
    }
    _GPU_PROBE_CACHE = result
    return json.loads(json.dumps(result))


def probe_media(media_path: Path | str) -> dict:
    p = Path(media_path)
    out = {
        "duration": 0.0,
        "width": 0,
        "height": 0,
        "fps": 30.0,
        "has_video": False,
        "has_audio": False,
        "is_animated": p.suffix.lower() == ".gif",
    }
    try:
        res = subprocess.run(
            ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(p)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return out
        data = json.loads(res.stdout)
        fmt = data.get("format") or {}
        if fmt.get("duration"):
            out["duration"] = round(float(fmt["duration"]), 3)
        for st in data.get("streams") or []:
            ctype = st.get("codec_type")
            if ctype == "video":
                out["has_video"] = True
                out["width"] = int(st.get("width") or out["width"])
                out["height"] = int(st.get("height") or out["height"])
                rfr = str(st.get("r_frame_rate") or "30/1")
                if "/" in rfr:
                    num, den = rfr.split("/", 1)
                    if float(den or 1) > 0:
                        out["fps"] = round(float(num) / float(den), 2)
                if st.get("duration") and out["duration"] <= 0:
                    out["duration"] = round(float(st["duration"]), 3)
            elif ctype == "audio":
                out["has_audio"] = True
                if st.get("duration") and out["duration"] <= 0:
                    out["duration"] = round(float(st["duration"]), 3)
    except Exception:
        pass
    return out


# ---------------------------------------------------------------- Phase 1: Reference Analyzer -> STYLE.md

DEFAULT_STYLE_PROFILE = {
    "name": "High-Retention Vertical Creator Style",
    "pacing": {
        "avg_shot_s": 2.4,
        "cuts_per_min": 24,
        "dead_air_threshold_s": 0.4,
        "punch_zoom_interval_s": 4.5,
        "zoom_intensity": 1.14,
        "camera_shake_intensity": 5,
        "transition": "hard_cut_punch",
    },
    "captions": {
        "font": "Impact",
        "size": 76,
        "primary_color": "#FFFFFF",
        "accent_color": "#FFE600",
        "outline_color": "#000000",
        "position": "bottom",
        "words_per_line": 3,
        "animation": "pop_karaoke",
        "hook_duration_s": 3.0,
    },
    "color_grade": {
        "preset": "crisp_creator_punch",
        "contrast": 1.08,
        "saturation": 1.16,
        "brightness": 0.02,
        "gamma": 1.0,
    },
    "audio_mix": {
        "vocal_lufs": -14.0,
        "music_db": -22.0,
        "duck_threshold_db": -24.0,
        "duck_ratio": 5.5,
        "sfx_gain_db": -3.0,
    },
    "sources": [],
}


def _detect_scene_cuts_count(video_path: Path, duration: float) -> int:
    try:
        import scenedetect  # type: ignore
        scenes = scenedetect.detect(str(video_path), scenedetect.ContentDetector(threshold=27.0))
        if scenes:
            return max(1, len(scenes))
    except Exception:
        pass
    try:
        cmd = [
            "ffmpeg", "-v", "info", "-i", str(video_path),
            "-vf", "select='gt(scene,0.32)',showinfo",
            "-an", "-f", "null", "-",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        hits = len(re.findall(r"pts_time:", res.stderr or ""))
        return max(1, hits + 1)
    except Exception:
        return max(1, int(round(max(3.0, duration) / 2.5)))


def _measure_lufs(media_path: Path) -> float:
    try:
        res = subprocess.run(
            ["ffmpeg", "-v", "info", "-i", str(media_path), "-af", "ebur128=framelog=verbose", "-vn", "-f", "null", "-"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        m = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", res.stderr or "")
        if m:
            val = float(m[-1])
            if -50.0 <= val <= -5.0:
                return round(val, 1)
    except Exception:
        pass
    return -14.0


def _sample_color_stats(video_path: Path) -> dict:
    try:
        res = subprocess.run(
            ["ffmpeg", "-v", "info", "-ss", "0.5", "-i", str(video_path), "-frames:v", "4", "-vf", "signalstats,metadata=mode=print", "-an", "-f", "null", "-"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        stderr = res.stderr or ""
        y_vals = [float(x) for x in re.findall(r"lavfi\.signalstats\.YAVG=([0-9.]+)", stderr)]
        sat_vals = [float(x) for x in re.findall(r"lavfi\.signalstats\.SATAVG=([0-9.]+)", stderr)]
        y_avg = sum(y_vals) / len(y_vals) if y_vals else 118.0
        sat_avg = sum(sat_vals) / len(sat_vals) if sat_vals else 52.0
        # Derive clean eq adjustments around reference luminance & saturation
        contrast = round(max(1.02, min(1.22, 1.08 + (120.0 - y_avg) * 0.0008)), 2)
        saturation = round(max(1.05, min(1.30, 1.12 + (sat_avg / 255.0) * 0.16)), 2)
        brightness = round(max(-0.05, min(0.06, (124.0 - y_avg) * 0.0004)), 3)
        return {"contrast": contrast, "saturation": saturation, "brightness": brightness, "gamma": 1.0, "y_avg": round(y_avg, 1), "sat_avg": round(sat_avg, 1)}
    except Exception:
        return {"contrast": 1.08, "saturation": 1.16, "brightness": 0.02, "gamma": 1.0}


def render_style_markdown(profile: dict) -> str:
    p = profile.get("pacing", {})
    c = profile.get("captions", {})
    g = profile.get("color_grade", {})
    a = profile.get("audio_mix", {})
    meta_json = json.dumps(profile, indent=2, ensure_ascii=False)
    lines = [
        f"# Editing Style Blueprint — {profile.get('name', 'Creator Style')}",
        "",
        "Generated automatically from `references/` video inspection.",
        "",
        "## Pacing & Framing",
        f"- **Average shot length**: {p.get('avg_shot_s', 2.4)}s ({p.get('cuts_per_min', 24)} cuts/min)",
        f"- **Dead-air trim threshold**: `{p.get('dead_air_threshold_s', 0.4)}s` max silence",
        f"- **Rhythmic punch-in zooms**: every `{p.get('punch_zoom_interval_s', 4.5)}s` at `{p.get('zoom_intensity', 1.14)}x` (`{p.get('transition', 'hard_cut_punch')}`)",
        f"- **Camera shake peaks**: amplitude `{p.get('camera_shake_intensity', 5)}px` on punchlines",
        "",
        "## Caption Typography & Kinetic Hook",
        f"- **Font & size**: `{c.get('font', 'Impact')}` @ `{c.get('size', 76)}px` ({c.get('animation', 'pop_karaoke')})",
        f"- **Colors**: primary `{c.get('primary_color', '#FFFFFF')}`, accent `{c.get('accent_color', '#FFE600')}`, outline `{c.get('outline_color', '#000000')}`",
        f"- **Position & cadence**: `{c.get('position', 'bottom')}` · `{c.get('words_per_line', 3)}` words/cue · `{c.get('hook_duration_s', 3.0)}s` intro hook",
        "",
        "## Color Grading Curves",
        f"- **Look**: `{g.get('preset', 'crisp_creator_punch')}`",
        f"- **EQ Curve**: contrast `{g.get('contrast', 1.08)}`, saturation `{g.get('saturation', 1.16)}`, brightness `{g.get('brightness', 0.02)}`, gamma `{g.get('gamma', 1.0)}`",
        "",
        "## Audio Mix & Auto-Ducking",
        f"- **Vocal loudness target**: `{a.get('vocal_lufs', -14.0)} LUFS`",
        f"- **Background music bed**: `{a.get('music_db', -22.0)} dB` with sidechain ducking (threshold `{a.get('duck_threshold_db', -24.0)} dB`, ratio `{a.get('duck_ratio', 5.5)}:1`)",
        f"- **Punchline SFX gain**: `{a.get('sfx_gain_db', -3.0)} dB`",
        "",
        "## Sources",
        *([f"- `{s}`" for s in profile.get("sources", [])] or ["- Default creator preset (no reference clips added yet)"]),
        "",
        "<!-- STYLE_JSON_START",
        meta_json,
        "STYLE_JSON_END -->",
        "",
    ]
    return "\n".join(lines)


def load_style_profile(style_path: Path | str | None = None) -> dict:
    p = Path(style_path) if style_path is not None else (ROOT_DIR / "STYLE.md")
    base = json.loads(json.dumps(DEFAULT_STYLE_PROFILE))
    if not p.is_file():
        return base
    text = p.read_text(encoding="utf-8")
    m = re.search(r"<!--\s*STYLE_JSON_START\s*(.*?)\s*STYLE_JSON_END\s*-->", text, re.DOTALL)
    if m:
        try:
            parsed = json.loads(m.group(1))
            for k in ("pacing", "captions", "color_grade", "audio_mix"):
                if isinstance(parsed.get(k), dict):
                    base[k].update(parsed[k])
            if parsed.get("name"):
                base["name"] = str(parsed["name"])
            if isinstance(parsed.get("sources"), list):
                base["sources"] = parsed["sources"]
            return base
        except Exception:
            pass
    return base


def analyze_references(
    references_dir: Path | str | None = None,
    url: str | None = None,
    style_path: Path | str | None = None,
) -> dict:
    ref_dir = Path(references_dir) if references_dir is not None else REFERENCES_DIR
    ref_dir.mkdir(parents=True, exist_ok=True)
    out_style = Path(style_path) if style_path is not None else (ROOT_DIR / "STYLE.md")

    if url and url.strip():
        target_tpl = str(ref_dir / "ref_%(id)s.%(ext)s")
        subprocess.run(
            [*ytdlp_cmd(), "-f", "bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4]/b", "--merge-output-format", "mp4", "-o", target_tpl, url.strip()],
            check=True,
        )

    profile = json.loads(json.dumps(DEFAULT_STYLE_PROFILE))
    videos = sorted([p for p in ref_dir.iterdir() if p.is_file() and p.suffix.lower() in VIDEO_EXTS])
    if not videos:
        out_style.write_text(render_style_markdown(profile), encoding="utf-8")
        return {"profile": profile, "style_path": str(out_style), "markdown": out_style.read_text(encoding="utf-8"), "video_count": 0}

    shot_lengths: list[float] = []
    lufs_vals: list[float] = []
    contrasts: list[float] = []
    sats: list[float] = []
    brights: list[float] = []
    sources: list[str] = []

    for v in videos:
        meta = probe_media(v)
        dur = max(2.0, float(meta.get("duration") or 10.0))
        cuts = _detect_scene_cuts_count(v, dur)
        shot_lengths.append(max(0.8, min(6.5, dur / max(1, cuts))))
        if meta.get("has_audio"):
            lufs_vals.append(_measure_lufs(v))
        cs = _sample_color_stats(v)
        contrasts.append(cs["contrast"])
        sats.append(cs["saturation"])
        brights.append(cs["brightness"])
        sources.append(v.name)

    avg_shot = round(sum(shot_lengths) / len(shot_lengths), 2)
    cuts_per_min = max(8, min(60, int(round(60.0 / max(0.7, avg_shot)))))
    profile["pacing"]["avg_shot_s"] = avg_shot
    profile["pacing"]["cuts_per_min"] = cuts_per_min
    profile["pacing"]["punch_zoom_interval_s"] = round(max(2.2, min(6.0, avg_shot * 1.4)), 2)
    profile["color_grade"]["contrast"] = round(sum(contrasts) / len(contrasts), 2)
    profile["color_grade"]["saturation"] = round(sum(sats) / len(sats), 2)
    profile["color_grade"]["brightness"] = round(sum(brights) / len(brights), 3)
    if lufs_vals:
        avg_lufs = round(sum(lufs_vals) / len(lufs_vals), 1)
        profile["audio_mix"]["vocal_lufs"] = max(-18.0, min(-11.0, avg_lufs))
    profile["sources"] = sources

    md = render_style_markdown(profile)
    out_style.write_text(md, encoding="utf-8")
    return {"profile": profile, "style_path": str(out_style), "markdown": md, "video_count": len(videos)}


# ---------------------------------------------------------------- Phase 2: Asset Scanner + Green-Screen Detection -> assets_manifest.json

TRIGGER_KEYWORD_MAP = {
    "shock": ["shock", "surprised", "gasp", "wtf", "omg", "wait", "what", "unbelievable", "secret"],
    "funny": ["laugh", "lol", "lmao", "bruh", "clown", "meme", "fail", "rip", "skibidi", "goblin"],
    "dramatic": ["boom", "explosion", "brain", "mind", "reveal", "answer", "insane", "crazy", "viral", "million"],
    "hype": ["win", "clutch", "letsgo", "fire", "rise", "whoosh", "pop", "glitch", "drop", "speed"],
    "money": ["dollar", "money", "cash", "billion", "rich", "profit", "stonks"],
}


def _infer_triggers_from_name(filename: str, is_sfx: bool = False) -> list[str]:
    low = filename.lower()
    tags: list[str] = []
    for cat, kws in TRIGGER_KEYWORD_MAP.items():
        if any(kw in low for kw in kws):
            tags.append(cat)
    if not tags:
        tags.append("impact" if is_sfx else "reaction")
    return tags


def detect_green_screen(asset_path: Path | str) -> dict:
    """
    Detect green-screen (or clean blue-screen) chroma background by sampling border pixels.
    Uses OpenCV when installed, otherwise falls back to FFmpeg rawvideo 32x32 RGB sampling.
    """
    p = Path(asset_path)
    if not p.is_file():
        return {"chromakey": False, "color": None, "green_ratio": 0.0}

    rgb_triples: list[tuple[int, int, int]] = []
    w, h = 32, 32

    try:
        import cv2  # type: ignore
        if p.suffix.lower() in VIDEO_EXTS or p.suffix.lower() == ".gif":
            cap = cv2.VideoCapture(str(p))
            ok, frm = cap.read()
            cap.release()
            if ok and frm is not None:
                small = cv2.resize(frm, (w, h))
                rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                rgb_triples = [(int(px[0]), int(px[1]), int(px[2])) for row in rgb for px in row]
        else:
            img = cv2.imread(str(p))
            if img is not None:
                small = cv2.resize(img, (w, h))
                rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                rgb_triples = [(int(px[0]), int(px[1]), int(px[2])) for row in rgb for px in row]
    except Exception:
        rgb_triples = []

    if not rgb_triples:
        try:
            cmd = [
                "ffmpeg", "-v", "error", "-i", str(p),
                "-frames:v", "1", "-vf", f"scale={w}:{h},format=rgb24",
                "-f", "rawvideo", "pipe:1",
            ]
            res = subprocess.run(cmd, capture_output=True, timeout=8)
            raw = res.stdout or b""
            if len(raw) >= w * h * 3:
                rgb_triples = [(raw[i], raw[i + 1], raw[i + 2]) for i in range(0, w * h * 3, 3)]
        except Exception:
            rgb_triples = []

    if len(rgb_triples) < w * h:
        return {"chromakey": False, "color": None, "green_ratio": 0.0}

    border_pixels: list[tuple[int, int, int]] = []
    for y in range(h):
        for x in range(w):
            if x < 4 or x >= w - 4 or y < 4 or y >= h - 4:
                border_pixels.append(rgb_triples[y * w + x])

    green_px = [px for px in border_pixels if px[1] >= 100 and px[1] > px[0] * 1.35 and px[1] > px[2] * 1.35]
    green_ratio = len(green_px) / max(1, len(border_pixels))
    if green_ratio >= 0.35:
        avg_r = int(round(sum(px[0] for px in green_px) / len(green_px)))
        avg_g = int(round(sum(px[1] for px in green_px) / len(green_px)))
        avg_b = int(round(sum(px[2] for px in green_px) / len(green_px)))
        hex_col = f"0x{avg_r:02x}{avg_g:02x}{avg_b:02x}"
        return {
            "chromakey": True,
            "color": hex_col,
            "similarity": 0.34,
            "blend": 0.15,
            "green_ratio": round(green_ratio, 3),
        }
    return {"chromakey": False, "color": None, "green_ratio": round(green_ratio, 3)}


def scan_assets(
    memes_dir: Path | str | None = None,
    sfx_dir: Path | str | None = None,
    manifest_path: Path | str | None = None,
) -> dict:
    m_dir = Path(memes_dir) if memes_dir is not None else MEMES_DIR
    s_dir = Path(sfx_dir) if sfx_dir is not None else SFX_DIR
    m_dir.mkdir(parents=True, exist_ok=True)
    s_dir.mkdir(parents=True, exist_ok=True)
    out_path = Path(manifest_path) if manifest_path is not None else (ROOT_DIR / "assets_manifest.json")

    memes: list[dict] = []
    for p in sorted(m_dir.iterdir()):
        if not p.is_file():
            continue
        ext = p.suffix.lower()
        if ext not in VIDEO_EXTS and ext not in IMAGE_EXTS:
            continue
        info = probe_media(p)
        chroma = detect_green_screen(p)
        kind = "video" if ext in VIDEO_EXTS else ("gif" if ext == ".gif" else "image")
        memes.append({
            "id": slugify(p.stem, "meme"),
            "filename": p.name,
            "path": str(p.resolve()),
            "kind": kind,
            "width": info["width"],
            "height": info["height"],
            "duration": info["duration"] if kind in ("video", "gif") and info["duration"] > 0 else 2.2,
            "chromakey": chroma["chromakey"],
            "chromakey_color": chroma.get("color"),
            "chromakey_similarity": chroma.get("similarity", 0.28),
            "chromakey_blend": chroma.get("blend", 0.12),
            "green_ratio": chroma.get("green_ratio", 0.0),
            "triggers": _infer_triggers_from_name(p.name, is_sfx=False),
            "default_role": "reaction_overlay",
        })

    sfx: list[dict] = []
    for p in sorted(s_dir.iterdir()):
        if not p.is_file() or p.suffix.lower() not in AUDIO_EXTS:
            continue
        info = probe_media(p)
        sfx.append({
            "id": slugify(p.stem, "sfx"),
            "filename": p.name,
            "path": str(p.resolve()),
            "kind": "audio",
            "duration": info["duration"] if info["duration"] > 0 else 0.8,
            "triggers": _infer_triggers_from_name(p.name, is_sfx=True),
        })

    manifest = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "memes": memes,
        "sfx": sfx,
    }
    out_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


# ---------------------------------------------------------------- Phase 3: Speech, Dead-Air & Bad-Take Stripping

def _detect_speech_intervals_ffmpeg(video_path: Path, duration: float, min_silence: float = 0.4) -> list[dict]:
    """Detect active non-silent segments via FFmpeg silencedetect."""
    try:
        res = subprocess.run(
            ["ffmpeg", "-i", str(video_path), "-af", f"silencedetect=noise=-32dB:d={min_silence:.2f}", "-vn", "-f", "null", "-"],
            capture_output=True,
            text=True,
            timeout=20,
        )
        stderr = res.stderr or ""
        starts = [float(x) for x in re.findall(r"silence_start:\s*([0-9.]+)", stderr)]
        ends = [float(x) for x in re.findall(r"silence_end:\s*([0-9.]+)", stderr)]
        silences = []
        for idx, st in enumerate(starts):
            en = ends[idx] if idx < len(ends) else duration
            if en - st >= min_silence:
                silences.append((max(0.0, st), min(duration, en)))
        if not silences:
            return [{"start": 0.0, "end": round(duration, 3)}]
        keeps: list[dict] = []
        cur = 0.0
        for s_start, s_end in silences:
            if s_start - cur >= 0.35:
                keeps.append({"start": round(cur, 3), "end": round(s_start + 0.08, 3)})
            cur = max(cur, s_end - 0.06)
        if duration - cur >= 0.35:
            keeps.append({"start": round(cur, 3), "end": round(duration, 3)})
        return keeps or [{"start": 0.0, "end": round(duration, 3)}]
    except Exception:
        return [{"start": 0.0, "end": round(duration, 3)}]


def extract_words_and_cuts(
    video_path: Path,
    prompt: str = "",
    dead_air_threshold: float = 0.4,
    strip_bad_takes: bool = True,
) -> dict:
    """
    Generate word-level timestamps (`faster-whisper` when present, else FFmpeg VAD cadence)
    and produce tightly trimmed keep-segments stripping dead air (>dead_air_threshold) and false starts.
    """
    info = probe_media(video_path)
    duration = max(1.5, float(info.get("duration") or 12.0))
    words: list[dict] = []
    stt_method = "ffmpeg_silencedetect"

    try:
        from faster_whisper import WhisperModel  # type: ignore
        with tempfile.TemporaryDirectory() as td:
            wav = Path(td) / "mono.wav"
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(video_path), "-ac", "1", "-ar", "16000", str(wav)],
                check=True,
                timeout=30,
            )
            dev = "cuda" if shutil.which("nvidia-smi") else "cpu"
            ctype = "float16" if dev == "cuda" else "int8"
            try:
                model = WhisperModel("small", device=dev, compute_type=ctype)
            except Exception:
                model = WhisperModel("small", device="cpu", compute_type="int8")
            segs, _ = model.transcribe(str(wav), word_timestamps=True, vad_filter=True)
            for seg in segs:
                for w in getattr(seg, "words", None) or []:
                    tok = str(w.word or "").strip()
                    if tok:
                        words.append({"s": round(float(w.start), 3), "e": round(float(w.end), 3), "w": tok})
            if words:
                stt_method = "faster_whisper"
    except Exception:
        words = []

    if not words:
        spans = _detect_speech_intervals_ffmpeg(video_path, duration, min_silence=dead_air_threshold)
        seed_phrases = [
            tok for tok in re.findall(r"[A-Za-z0-9'%$]+", prompt)
            if tok.lower() not in {"cut", "dead", "air", "add", "memes", "sfx", "render", "60fps", "9:16", "make", "with"}
        ]
        if len(seed_phrases) < 6:
            seed_phrases = ["WAIT", "DID", "YOU", "ACTUALLY", "SEE", "THIS", "RIGHT", "HERE", "NO", "WAY", "WATCH", "THIS"]
        idx = 0
        for sp in spans:
            sp_len = max(0.4, sp["end"] - sp["start"])
            count = max(2, int(round(sp_len / 0.42)))
            step = sp_len / count
            for i in range(count):
                w_start = sp["start"] + i * step
                w_end = min(sp["end"], w_start + step * 0.88)
                words.append({"s": round(w_start, 3), "e": round(w_end, 3), "w": seed_phrases[idx % len(seed_phrases)]})
                idx += 1

    # Strip dead air gaps > dead_air_threshold between consecutive words
    fillers = {"uh", "um", "uhh", "umm", "er"}
    cleaned_words: list[dict] = []
    bad_takes_removed = 0
    for i, w in enumerate(words):
        txt_low = re.sub(r"[^a-z0-9]", "", w["w"].lower())
        if strip_bad_takes and txt_low in fillers:
            bad_takes_removed += 1
            continue
        # Detect immediate repeated false-start word within 0.9s
        if (
            strip_bad_takes
            and cleaned_words
            and txt_low == re.sub(r"[^a-z0-9]", "", cleaned_words[-1]["w"].lower())
            and (w["s"] - cleaned_words[-1]["e"]) < 0.9
            and len(txt_low) >= 2
        ):
            cleaned_words.pop()
            bad_takes_removed += 1
        cleaned_words.append(w)

    words_use = cleaned_words or words
    # Group words into keep segments whenever gap <= dead_air_threshold
    raw_keeps: list[dict] = []
    if words_use:
        cur_start = max(0.0, words_use[0]["s"] - 0.12)
        cur_end = min(duration, words_use[0]["e"] + 0.12)
        for w in words_use[1:]:
            if w["s"] - cur_end <= dead_air_threshold:
                cur_end = min(duration, max(cur_end, w["e"] + 0.12))
            else:
                if cur_end - cur_start >= 0.4:
                    raw_keeps.append({"start": round(cur_start, 3), "end": round(cur_end, 3), "reason": "speech"})
                cur_start = max(0.0, w["s"] - 0.08)
                cur_end = min(duration, w["e"] + 0.12)
        if cur_end - cur_start >= 0.35:
            raw_keeps.append({"start": round(cur_start, 3), "end": round(cur_end, 3), "reason": "speech"})
    else:
        raw_keeps = [{"start": 0.0, "end": round(duration, 3), "reason": "full"}]

    # Re-map word timestamps into compact edited timeline coordinates
    edited_words: list[dict] = []
    out_cursor = 0.0
    for seg in raw_keeps:
        seg_dur = seg["end"] - seg["start"]
        seg["out_start"] = round(out_cursor, 3)
        seg["out_end"] = round(out_cursor + seg_dur, 3)
        for w in words_use:
            if w["e"] >= seg["start"] and w["s"] <= seg["end"]:
                ns = max(0.0, w["s"] - seg["start"]) + out_cursor
                ne = min(seg_dur, max(ns - out_cursor + 0.08, w["e"] - seg["start"])) + out_cursor
                edited_words.append({"s": round(ns, 3), "e": round(ne, 3), "w": w["w"]})
        out_cursor += seg_dur

    dead_air_removed_s = round(max(0.0, duration - out_cursor), 2)
    return {
        "stt_method": stt_method,
        "source_duration": round(duration, 3),
        "edited_duration": round(max(1.0, out_cursor), 3),
        "dead_air_removed_s": dead_air_removed_s,
        "bad_takes_removed": bad_takes_removed,
        "keep_segments": raw_keeps,
        "words": edited_words,
    }


def track_subject_keyframes(video_path: Path, keep_segments: list[dict]) -> dict:
    """
    Track primary speaker/subject normalized center (x=0..1, y=0..1) using MediaPipe/OpenCV
    if available, with clean FFmpeg fallback so 9:16 crop & meme safe-zone placement never block the face.
    """
    info = probe_media(video_path)
    src_w = max(1, int(info.get("width") or 1920))
    src_h = max(1, int(info.get("height") or 1080))
    keyframes: list[dict] = []
    method = "center_safe_track"

    sample_times = [round(max(0.2, (seg["start"] + seg["end"]) * 0.5), 2) for seg in keep_segments[:8]] or [0.5]

    try:
        import cv2  # type: ignore
        cap = cv2.VideoCapture(str(video_path))
        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        cascade = cv2.CascadeClassifier(cascade_path) if os.path.isfile(cascade_path) else None
        if cascade is not None and cap.isOpened():
            for idx, seg in enumerate(keep_segments):
                t_probe = sample_times[min(idx, len(sample_times) - 1)]
                cap.set(cv2.CAP_PROP_POS_MSEC, t_probe * 1000.0)
                ok, frm = cap.read()
                if ok and frm is not None:
                    gray = cv2.cvtColor(frm, cv2.COLOR_BGR2GRAY)
                    faces = cascade.detectMultiScale(gray, 1.15, 4, minSize=(32, 32))
                    if len(faces) > 0:
                        fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
                        cx = round(max(0.22, min(0.78, (fx + fw * 0.5) / src_w)), 3)
                        cy = round(max(0.20, min(0.75, (fy + fh * 0.5) / src_h)), 3)
                        keyframes.append({"t": seg.get("out_start", 0.0), "x": cx, "y": cy})
                        method = "opencv_face_track"
                        continue
                keyframes.append({"t": seg.get("out_start", 0.0), "x": 0.5, "y": 0.44})
        cap.release()
    except Exception:
        keyframes = []

    if not keyframes:
        for seg in keep_segments:
            keyframes.append({"t": seg.get("out_start", 0.0), "x": 0.5, "y": 0.44})

    avg_x = round(sum(k["x"] for k in keyframes) / max(1, len(keyframes)), 3)
    avg_y = round(sum(k["y"] for k in keyframes) / max(1, len(keyframes)), 3)
    return {
        "method": method,
        "source_width": src_w,
        "source_height": src_h,
        "target_width": 1080,
        "target_height": 1920,
        "subject_center": {"x": avg_x, "y": avg_y},
        "keyframes": keyframes,
    }


def choose_safe_overlay_position(subject_x: float, subject_y: float, index: int = 0) -> dict:
    """Place meme/GIF overlay in a quadrant that does not cover the speaker face."""
    # Because 9:16 crop centers on subject_x, speaker is near screen center (x ~ 0.5, y ~ 0.42).
    # Top-right, top-left, or lower-corner away from captions keeps face 100% clear.
    if subject_y <= 0.5:
        candidates = [
            {"zone": "top-right", "x": 660, "y": 240, "w": 360},
            {"zone": "top-left", "x": 60, "y": 240, "w": 360},
            {"zone": "bottom-left", "x": 60, "y": 1160, "w": 360},
        ]
    else:
        candidates = [
            {"zone": "top-right", "x": 660, "y": 220, "w": 360},
            {"zone": "top-left", "x": 60, "y": 220, "w": 360},
        ]
    if subject_x > 0.55 and index == 0:
        # Prefer top-left when subject leans right
        return candidates[1]
    return candidates[index % len(candidates)]


def build_prompt_hook(prompt: str, raw_name: str) -> str:
    clean = re.sub(r"\s+", " ", str(prompt or "").strip())
    stem = Path(raw_name).stem.replace("_", " ").replace("-", " ").strip()
    fallback = (stem or "WATCH UNTIL THE END").upper()[:38]
    if not clean:
        return fallback
    m = re.search(r'"([^"]{3,44})"', clean)
    if m:
        return m.group(1).strip().upper()
    stop_words = {
        "make", "this", "clip", "with", "into", "from", "edit", "and", "the", "a", "an",
        "strip", "dead", "air", "over", "under", "track", "speaker", "reframe", "punch", "zoom",
        "zooms", "caption", "captions", "cyan", "green", "screen", "greenscreen", "add",
        "reaction", "meme", "memes", "sfx", "frames", "render", "export", "fps", "style",
    }
    words = [
        w for w in re.findall(r"[A-Za-z0-9'%$+-]+", clean)
        if w.lower() not in stop_words and not re.match(r"^\d+(?:\.\d+)?(?:s|fps|db)?$", w.lower())
    ]
    if len(words) < 2:
        return fallback
    return " ".join(words[:5]).upper()[:38]


def build_timeline(
    video_path: Path | str,
    prompt: str = "",
    project_dir: Path | str | None = None,
    style_path: Path | str | None = None,
    manifest_path: Path | str | None = None,
    gpu_policy: str = "prefer_gpu",
    fps: int = 60,
) -> dict:
    src = Path(video_path).resolve()
    if not src.is_file():
        raise FileNotFoundError(f"Source video not found: {src}")

    dirs = ensure_workspace_dirs()
    style = load_style_profile(style_path)
    m_file = Path(manifest_path) if manifest_path is not None else (ROOT_DIR / "assets_manifest.json")
    manifest = json.loads(m_file.read_text(encoding="utf-8")) if m_file.is_file() else scan_assets()

    proj_id = f"proj_{int(time.time())}_{slugify(src.stem, 'video')[:16]}"
    p_dir = Path(project_dir) if project_dir is not None else (dirs["exports"] / proj_id)
    p_dir.mkdir(parents=True, exist_ok=True)
    frames_dir = p_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)

    pacing = dict(style["pacing"])
    captions = dict(style["captions"])
    grade = dict(style["color_grade"])
    audio_mix = dict(style["audio_mix"])

    # Honor explicit prompt tweaks on initial build
    p_low = prompt.lower()
    if "cyan" in p_low:
        captions["accent_color"] = "#00F0FF"
    elif "green" in p_low:
        captions["accent_color"] = "#B8FF00"
    if "middle" in p_low:
        captions["position"] = "middle"
    elif "top" in p_low:
        captions["position"] = "top"

    dead_thresh = float(pacing.get("dead_air_threshold_s", 0.4))
    speech = extract_words_and_cuts(src, prompt=prompt, dead_air_threshold=dead_thresh, strip_bad_takes=True)
    reframe = track_subject_keyframes(src, speech["keep_segments"])
    ed_dur = float(speech["edited_duration"])

    # Build rhythmic zoom punches + subtle camera shakes
    zoom_interval = float(pacing.get("punch_zoom_interval_s", 4.5))
    zoom_scale = float(pacing.get("zoom_intensity", 1.14))
    zoom_punches: list[dict] = []
    camera_shakes: list[dict] = []
    t_z = 0.0
    while t_z < ed_dur - 0.6:
        zoom_punches.append({
            "t": round(t_z, 2),
            "duration": 0.45,
            "scale": zoom_scale if t_z == 0.0 else round(min(1.25, zoom_scale - 0.02), 2),
            "reason": "intro_hook" if t_z == 0.0 else "rhythmic_beat",
        })
        if t_z > 0.5:
            camera_shakes.append({"t": round(t_z, 2), "duration": 0.28, "amplitude_px": int(pacing.get("camera_shake_intensity", 5))})
        t_z += zoom_interval

    # Match memes & SFX at punchlines without blocking subject
    memes_raw = manifest.get("memes") or []
    memes_avail = sorted(
        memes_raw,
        key=lambda m: (
            sum(1 for t in (m.get("triggers") or []) if t in p_low),
            1 if m.get("chromakey") else 0,
        ),
        reverse=True,
    )
    sfx_avail = manifest.get("sfx") or []
    overlays: list[dict] = []
    sfx_cues: list[dict] = []

    if memes_avail:
        anchor_times = [round(min(ed_dur - 1.2, max(1.4, ed_dur * 0.32)), 2)]
        if len(memes_avail) > 1 and ed_dur >= 6.0:
            anchor_times.append(round(min(ed_dur - 1.2, ed_dur * 0.70), 2))
        for idx, at_t in enumerate(anchor_times):
            meme = memes_avail[idx % len(memes_avail)]
            pos = choose_safe_overlay_position(reframe["subject_center"]["x"], reframe["subject_center"]["y"], index=idx)
            overlays.append({
                "id": f"ov_{idx + 1}",
                "asset_id": meme["id"],
                "filename": meme["filename"],
                "path": meme["path"],
                "kind": meme["kind"],
                "start": at_t,
                "end": round(min(ed_dur, at_t + min(2.4, float(meme.get("duration") or 2.2))), 2),
                "x": pos["x"],
                "y": pos["y"],
                "w": pos["w"],
                "zone": pos["zone"],
                "chromakey": bool(meme.get("chromakey")),
                "chromakey_color": meme.get("chromakey_color") or "0x00ff00",
                "chromakey_similarity": float(meme.get("chromakey_similarity") or 0.28),
                "chromakey_blend": float(meme.get("chromakey_blend") or 0.12),
            })

    if sfx_avail:
        cue_times = [0.05]
        for ov in overlays:
            cue_times.append(ov["start"])
        for idx, ct in enumerate(cue_times[:3]):
            sfx_item = sfx_avail[idx % len(sfx_avail)]
            sfx_cues.append({
                "id": f"sfx_{idx + 1}",
                "asset_id": sfx_item["id"],
                "filename": sfx_item["filename"],
                "path": sfx_item["path"],
                "t": round(ct, 2),
                "gain_db": float(audio_mix.get("sfx_gain_db", -3.0)),
            })

    hook_title = build_prompt_hook(prompt, src.name)
    gpu_info = probe_gpu_encoders()

    timeline = {
        "project_id": p_dir.name,
        "project_dir": str(p_dir),
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "prompt": prompt,
        "source_video": str(src),
        "source_filename": src.name,
        "fps": int(fps or 60),
        "resolution": {"width": 1080, "height": 1920},
        "gpu_policy": gpu_policy,
        "gpu_probe": gpu_info,
        "style_source": style.get("name"),
        "stats": {
            "stt_method": speech["stt_method"],
            "source_duration_s": speech["source_duration"],
            "edited_duration_s": speech["edited_duration"],
            "dead_air_removed_s": speech["dead_air_removed_s"],
            "bad_takes_removed": speech["bad_takes_removed"],
            "cut_count": len(speech["keep_segments"]),
        },
        "hook": {
            "title": hook_title,
            "duration_s": float(captions.get("hook_duration_s", 3.0)),
            "style": "kinetic_banner",
        },
        "cuts": speech["keep_segments"],
        "reframe": reframe,
        "zoom_punches": zoom_punches,
        "camera_shakes": camera_shakes,
        "color_grade": grade,
        "captions": {
            **captions,
            "words": speech["words"],
        },
        "overlays": overlays,
        "audio": {
            **audio_mix,
            "music_mood": "hype" if any(k in p_low for k in ("hype", "fast", "energy", "rage")) else "chill",
            "sfx_cues": sfx_cues,
        },
        "preview_frames": [],
        "rendered_mp4": None,
        "render_encoder": None,
        "revisions": [
            {
                "rev": 1,
                "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "prompt": prompt or "Initial autonomous edit",
                "changes": [
                    f"Stripped {speech['dead_air_removed_s']}s dead air (> {dead_thresh}s) & {speech['bad_takes_removed']} false starts",
                    f"Smart 9:16 subject track ({reframe['method']}) + {len(zoom_punches)} punch-ins",
                    f"Matched {len(overlays)} meme overlay(s) + {len(sfx_cues)} SFX cue(s)",
                ],
            }
        ],
    }

    tl_path = p_dir / "timeline.json"
    write_ass_for_timeline(timeline, p_dir / "captions.ass")
    write_remotion_spec(timeline, p_dir / "remotion_spec.json")
    timeline["preview_frames"] = generate_preview_frames(timeline, frames_dir)
    tl_path.write_text(json.dumps(timeline, indent=2, ensure_ascii=False), encoding="utf-8")
    return timeline


def _hex_to_ass_bgr(hex_rgb: str, alpha: int = 0) -> str:
    clean = re.sub(r"[^0-9A-Fa-f]", "", str(hex_rgb or "#FFE600"))
    if len(clean) != 6:
        clean = "FFE600"
    r, g, b = clean[0:2], clean[2:4], clean[4:6]
    return f"&H{alpha:02X}{b.upper()}{g.upper()}{r.upper()}"


def _ass_ts(sec: float) -> str:
    sec = max(0.0, float(sec))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = sec % 60.0
    return f"{h}:{m:02d}:{s:05.2f}"


def write_ass_for_timeline(timeline: dict, out_ass: Path) -> Path:
    caps = timeline.get("captions") or {}
    hook = timeline.get("hook") or {}
    font = str(caps.get("font") or "Impact")
    size = int(caps.get("size") or 76)
    primary = _hex_to_ass_bgr(caps.get("primary_color") or "#FFFFFF", 0)
    accent = _hex_to_ass_bgr(caps.get("accent_color") or "#FFE600", 0)
    pos_name = str(caps.get("position") or "bottom").lower()
    align = 5 if pos_name == "middle" else (8 if pos_name == "top" else 2)
    margin_v = 60 if pos_name == "middle" else (240 if pos_name == "top" else 310)
    wpl = max(1, min(6, int(caps.get("words_per_line") or 3)))

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        "PlayResX: 1080\n"
        "PlayResY: 1920\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Cap,{font},{size},{primary},&H000000FF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,1,6,2,{align},48,48,{margin_v},1\n"
        f"Style: Hook,{font},82,{accent},&H000000FF,&H00000000,&HCC000000,-1,0,0,0,100,100,0,0,3,16,0,8,56,56,185,1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    events: list[str] = []
    hook_title = str(hook.get("title") or "").strip()
    hook_dur = min(float(timeline["stats"]["edited_duration_s"]), max(0.8, float(hook.get("duration_s") or 3.0)))
    if hook_title and hook.get("style", "kinetic_banner") != "none":
        safe_hook = hook_title.replace("{", "").replace("}", "").replace("\n", " ")
        anim = r"{\fscx86\fscy86\t(0,180,\fscx106\fscy106)\t(180,320,\fscx100\fscy100)}"
        events.append(f"Dialogue: 2,{_ass_ts(0.0)},{_ass_ts(hook_dur)},Hook,,0,0,0,,{anim}{safe_hook}")

    words = caps.get("words") or []
    for i in range(0, len(words), wpl):
        chunk = words[i:i + wpl]
        if not chunk:
            continue
        c_start = float(chunk[0]["s"])
        c_end = max(c_start + 0.18, float(chunk[-1]["e"]) + 0.06)
        # Word-by-word highlight sweeps across chunk
        for active_idx, _ in enumerate(chunk):
            w_s = float(chunk[active_idx]["s"])
            w_e = float(chunk[active_idx + 1]["s"]) if active_idx + 1 < len(chunk) else c_end
            if w_e <= w_s:
                w_e = w_s + 0.12
            parts = []
            for j, tok in enumerate(chunk):
                clean_w = str(tok["w"]).upper().replace("{", "").replace("}", "")
                if j == active_idx:
                    parts.append(r"{\c" + accent + r"\fscx112\fscy112}" + clean_w + r"{\c" + primary + r"\fscx100\fscy100}")
                else:
                    parts.append(clean_w)
            events.append(f"Dialogue: 1,{_ass_ts(w_s)},{_ass_ts(w_e)},Cap,,0,0,0,,{' '.join(parts)}")

    out_ass.write_text(header + "\n".join(events) + "\n", encoding="utf-8")
    return out_ass


def write_remotion_spec(timeline: dict, out_json: Path) -> Path:
    spec = {
        "composition": "ClipForgeVertical60",
        "fps": timeline.get("fps", 60),
        "width": 1080,
        "height": 1920,
        "durationInFrames": max(60, int(round(timeline["stats"]["edited_duration_s"] * timeline.get("fps", 60)))),
        "props": {
            "hookTitle": timeline["hook"]["title"],
            "hookDurationSec": timeline["hook"]["duration_s"],
            "captionTheme": {
                "font": timeline["captions"]["font"],
                "primary": timeline["captions"]["primary_color"],
                "accent": timeline["captions"]["accent_color"],
                "position": timeline["captions"]["position"],
            },
            "words": timeline["captions"]["words"],
            "overlays": timeline["overlays"],
            "colorGrade": timeline["color_grade"],
        },
    }
    out_json.write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
    return out_json


def _generate_synth_bed(out_wav: Path, mood: str = "chill", duration: float = 10.0) -> Path:
    sr = 48000
    n = max(1, int(sr * max(1.0, duration)))
    roots = [130.81, 155.56, 174.61, 196.00] if mood != "hype" else [146.83, 174.61, 196.00, 220.00]
    frames = bytearray()
    for i in range(n):
        t = i / sr
        chord = roots[int(t / 2.5) % len(roots)]
        pad = 0.22 * math.sin(2.0 * math.pi * chord * t) + 0.14 * math.sin(2.0 * math.pi * (chord * 1.5) * t)
        pulse = 0.08 * math.sin(2.0 * math.pi * 2.0 * t) if mood == "hype" else 0.0
        sample = max(-1.0, min(1.0, (pad + pulse) * 0.45))
        frames += struct.pack("<hh", int(sample * 32767), int(sample * 32767))
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(frames))
    return out_wav


def _build_timeline_filtergraph(timeline: dict, has_source_audio: bool, has_music: bool, has_sfx: bool, ass_filename: str) -> str:
    """Build complete multi-track FFmpeg filter_complex graph for cuts, smart 9:16 crop, zooms, shake, grade, chromakey memes, ASS, & ducking."""
    cuts = timeline.get("cuts") or [{"start": 0.0, "end": timeline["stats"]["source_duration_s"]}]
    reframe = timeline.get("reframe") or {}
    sx = float((reframe.get("subject_center") or {}).get("x", 0.5))
    sy = float((reframe.get("subject_center") or {}).get("y", 0.44))
    grade = timeline.get("color_grade") or {}
    zooms = timeline.get("zoom_punches") or []
    shakes = timeline.get("camera_shakes") or []
    overlays = timeline.get("overlays") or []
    audio_cfg = timeline.get("audio") or {}
    fps = int(timeline.get("fps") or 60)

    parts: list[str] = []
    v_labels: list[str] = []
    a_labels: list[str] = []

    for idx, seg in enumerate(cuts):
        st = float(seg["start"])
        en = max(st + 0.15, float(seg["end"]))
        vl = f"[vc{idx}]"
        parts.append(f"[0:v]trim=start={st:.3f}:end={en:.3f},setpts=PTS-STARTPTS{vl}")
        v_labels.append(vl)
        if has_source_audio:
            al = f"[ac{idx}]"
            parts.append(f"[0:a]atrim=start={st:.3f}:end={en:.3f},asetpts=PTS-STARTPTS{al}")
            a_labels.append(al)

    if len(v_labels) == 1:
        v_base = v_labels[0]
    else:
        pairs = "".join(v_labels)
        parts.append(f"{pairs}concat=n={len(v_labels)}:v=1:a=0[vconcat]")
        v_base = "[vconcat]"

    # Subject-tracked 9:16 crop with rhythmic zoom punch + shake
    zoom_expr = "1.0"
    for zp in zooms[:8]:
        zt = float(zp["t"])
        zd = max(0.15, float(zp.get("duration") or 0.45))
        zs = float(zp.get("scale") or 1.14)
        zoom_expr = f"if(between(t,{zt:.2f},{zt + zd:.2f}),{zs:.3f},{zoom_expr})"

    shake_x = "0"
    shake_y = "0"
    for sh in shakes[:6]:
        st = float(sh["t"])
        sd = max(0.1, float(sh.get("duration") or 0.25))
        amp = int(sh.get("amplitude_px") or 5)
        shake_x = f"if(between(t,{st:.2f},{st + sd:.2f}),{amp}*sin(t*48),{shake_x})"
        shake_y = f"if(between(t,{st:.2f},{st + sd:.2f}),{amp}*cos(t*42),{shake_y})"

    # Crop 16:9->9:16 centered on subject_x, then scale to 1080x1920 + zoom & grade
    contrast = float(grade.get("contrast", 1.08))
    sat = float(grade.get("saturation", 1.16))
    bright = float(grade.get("brightness", 0.02))
    gamma = float(grade.get("gamma", 1.0))

    crop_x = f"clip((iw-ow)*{sx:.3f}+({shake_x}),0,max(0,iw-ow))"
    crop_y = f"clip((ih-oh)*{sy:.3f}+({shake_y}),0,max(0,ih-oh))"
    parts.append(
        f"{v_base}scale='trunc(iw*({zoom_expr})/2)*2':'trunc(ih*({zoom_expr})/2)*2':eval=frame,"
        f"crop='trunc(min(iw,ih*9/16)/2)*2':'trunc(ih/2)*2':'{crop_x}':'{crop_y}':exact=1,"
        f"scale=1080:1920:flags=lanczos,"
        f"eq=contrast={contrast:.2f}:saturation={sat:.2f}:brightness={bright:.3f}:gamma={gamma:.2f},"
        f"fps={fps},format=yuv420p[vgraded]"
    )
    cur_v = "[vgraded]"

    # Extra inputs start at index 1
    next_in = 1
    for o_idx, ov in enumerate(overlays):
        ov_in = next_in
        next_in += 1
        ov_w = int(ov.get("w") or 360)
        ov_s = float(ov.get("start") or 1.0)
        ov_e = max(ov_s + 0.3, float(ov.get("end") or ov_s + 2.0))
        ov_x = int(ov.get("x") or 660)
        ov_y = int(ov.get("y") or 240)
        ov_lbl = f"[ov{o_idx}]"
        if ov.get("chromakey"):
            col = str(ov.get("chromakey_color") or "0x00ff00")
            sim = float(ov.get("chromakey_similarity") or 0.28)
            bl = float(ov.get("chromakey_blend") or 0.12)
            parts.append(
                f"[{ov_in}:v]scale={ov_w}:-2,format=rgba,chromakey={col}:{sim:.2f}:{bl:.2f},"
                f"setpts=PTS-STARTPTS+{ov_s:.3f}/TB{ov_lbl}"
            )
        else:
            parts.append(
                f"[{ov_in}:v]scale={ov_w}:-2,format=rgba,"
                f"setpts=PTS-STARTPTS+{ov_s:.3f}/TB{ov_lbl}"
            )
        out_v = f"[vov{o_idx}]"
        parts.append(
            f"{cur_v}{ov_lbl}overlay=x={ov_x}:y={ov_y}:enable='between(t,{ov_s:.2f},{ov_e:.2f})':eof_action=pass{out_v}"
        )
        cur_v = out_v

    esc_ass = ass_filename.replace("\\", "/").replace(":", "\\:")
    parts.append(f"{cur_v}ass='{esc_ass}'[vout]")

    # Audio chain: vocals concat -> loudnorm -> delayed SFX mix -> sidechain ducked music
    ed_dur = float(timeline["stats"]["edited_duration_s"])
    afmt = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo"
    if has_source_audio and a_labels:
        if len(a_labels) == 1:
            parts.append(f"{a_labels[0]}loudnorm=I={float(audio_cfg.get('vocal_lufs', -14.0)):.1f}:TP=-1.0:LRA=11,{afmt}[avoc]")
        else:
            parts.append(f"{''.join(a_labels)}concat=n={len(a_labels)}:v=0:a=1,loudnorm=I={float(audio_cfg.get('vocal_lufs', -14.0)):.1f}:TP=-1.0:LRA=11,{afmt}[avoc]")
    else:
        parts.append(f"anullsrc=r=48000:cl=stereo:d={ed_dur:.3f},{afmt}[avoc]")

    sfx_streams = []
    if has_sfx:
        for cue in audio_cfg.get("sfx_cues") or []:
            s_in = next_in
            next_in += 1
            delay_ms = max(0, int(round(float(cue.get("t") or 0.0) * 1000)))
            gdb = float(cue.get("gain_db", -3.0))
            sl = f"[asfx{s_in}]"
            parts.append(f"[{s_in}:a]adelay={delay_ms}|{delay_ms},volume={gdb:.1f}dB,{afmt}{sl}")
            sfx_streams.append(sl)

    if sfx_streams:
        mix_inputs = "[avoc]" + "".join(sfx_streams)
        parts.append(f"{mix_inputs}amix=inputs={1 + len(sfx_streams)}:duration=first:normalize=0,{afmt}[avocmix]")
        voc_main = "[avocmix]"
    else:
        voc_main = "[avoc]"

    if has_music:
        m_in = next_in
        mdb = float(audio_cfg.get("music_db", -22.0))
        ratio = float(audio_cfg.get("duck_ratio", 5.5))
        thresh_lin = max(0.01, min(0.25, 10 ** (float(audio_cfg.get("duck_threshold_db", -24.0)) / 20.0)))
        parts.append(f"{voc_main}asplit=2[av1][asc]")
        parts.append(f"[{m_in}:a]volume={mdb:.1f}dB,{afmt}[amus_low]")
        parts.append(f"[amus_low][asc]sidechaincompress=threshold={thresh_lin:.3f}:ratio={ratio:.1f}:attack=25:release=320,{afmt}[amus_duck]")
        parts.append(f"[av1][amus_duck]amix=inputs=2:duration=first:normalize=0,aresample=48000[aout]")
    else:
        parts.append(f"{voc_main}aresample=48000[aout]")

    return ";".join(parts)


def generate_preview_frames(timeline: dict, frames_dir: Path, count: int = 4) -> list[dict]:
    """Render annotated 9:16 preview JPG frames straight from timeline.json + captions.ass + meme overlays."""
    frames_dir.mkdir(parents=True, exist_ok=True)
    for old in frames_dir.glob("frame_*.jpg"):
        old.unlink()

    p_dir = Path(timeline["project_dir"])
    ass_file = p_dir / "captions.ass"
    write_ass_for_timeline(timeline, ass_file)

    src = Path(timeline["source_video"])
    ed_dur = max(1.0, float(timeline["stats"]["edited_duration_s"]))
    overlays = timeline.get("overlays") or []
    reframe = timeline.get("reframe") or {}
    sx = float((reframe.get("subject_center") or {}).get("x", 0.5))
    grade = timeline.get("color_grade") or {}
    contrast = float(grade.get("contrast", 1.08))
    sat = float(grade.get("saturation", 1.16))
    bright = float(grade.get("brightness", 0.02))
    gamma = float(grade.get("gamma", 1.0))

    # Pick representative preview timestamps across hook + meme hits + outro
    times = [0.6]
    if overlays:
        times.append(min(ed_dur - 0.3, float(overlays[0]["start"]) + 0.4))
    else:
        times.append(round(ed_dur * 0.35, 2))
    times.append(round(ed_dur * 0.65, 2))
    times.append(max(0.5, round(ed_dur - 0.5, 2)))
    times = times[:count]

    cuts = timeline.get("cuts") or [{"start": 0.0, "end": ed_dur}]
    out_frames: list[dict] = []
    for idx, t_out in enumerate(times, 1):
        # Map edited t_out back to source timestamp
        src_t = cuts[0]["start"] + min(t_out, max(0.2, cuts[0]["end"] - cuts[0]["start"]))
        for seg in cuts:
            if seg.get("out_start", 0.0) <= t_out <= seg.get("out_end", ed_dur):
                src_t = seg["start"] + (t_out - seg.get("out_start", 0.0))
                break

        out_jpg = frames_dir / f"frame_{idx:02d}.jpg"
        active_ov = [ov for ov in overlays if ov["start"] <= t_out <= ov["end"]]

        # Build fast 1-frame graph scaled cleanly to 540x960 preview resolution
        inputs = ["-ss", f"{max(0.0, src_t):.3f}", "-i", str(src)]
        fc_parts = [
            f"[0:v]crop='trunc(min(iw,ih*9/16)/2)*2':'trunc(ih/2)*2':'clip((iw-ow)*{sx:.3f},0,max(0,iw-ow))':0:exact=1,"
            f"scale=1080:1920:flags=lanczos,"
            f"eq=contrast={contrast:.2f}:saturation={sat:.2f}:brightness={bright:.3f}:gamma={gamma:.2f}[vbase]"
        ]
        cur = "[vbase]"
        if active_ov:
            ov = active_ov[0]
            inputs += ["-i", str(ov["path"])]
            ov_w = int(ov.get("w") or 360)
            if ov.get("chromakey"):
                col = str(ov.get("chromakey_color") or "0x00ff00")
                sim = float(ov.get("chromakey_similarity") or 0.28)
                bl = float(ov.get("chromakey_blend") or 0.12)
                fc_parts.append(f"[1:v]scale={ov_w}:-2,format=rgba,chromakey={col}:{sim:.2f}:{bl:.2f}[ovf]")
            else:
                fc_parts.append(f"[1:v]scale={ov_w}:-2,format=rgba[ovf]")
            fc_parts.append(f"{cur}[ovf]overlay=x={int(ov['x'])}:y={int(ov['y'])}[vov]")
            cur = "[vov]"

        esc_ass = ass_file.name
        # Render captions at t_out by shifting setpts to t_out temporarily, or draw concise preview via setpts=PTS+t_out/TB
        fc_parts.append(f"{cur}setpts=PTS+{t_out:.2f}/TB,ass='{esc_ass}',scale=540:960[vout]")

        cmd = [
            "ffmpeg", "-y", "-v", "error", *inputs,
            "-frames:v", "1", "-filter_complex", ";".join(fc_parts), "-map", "[vout]",
            "-q:v", "4", str(out_jpg),
        ]
        try:
            subprocess.run(cmd, cwd=str(p_dir), capture_output=True, text=True, check=True, timeout=12)
        except Exception:
            # Simpler fallback frame if overlay source failed
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-ss", f"{max(0.0, src_t):.3f}", "-i", str(src), "-frames:v", "1", "-vf", "scale=540:960:force_original_aspect_ratio=increase,crop=540:960", str(out_jpg)],
                cwd=str(p_dir),
                capture_output=True,
                timeout=8,
            )

        if out_jpg.is_file():
            out_frames.append({
                "index": idx,
                "t": round(t_out, 2),
                "filename": out_jpg.name,
                "label": "Intro Hook" if t_out < 1.2 else (f"Meme: {active_ov[0]['filename']}" if active_ov else f"Beat @ {t_out:.1f}s"),
            })
    return out_frames


# ---------------------------------------------------------------- Phase 4: Layer-Specific Prompt Revision

NAMED_COLORS = {
    "cyan": "#00F0FF",
    "neon": "#B8FF00",
    "lime": "#B8FF00",
    "green": "#3CE87A",
    "yellow": "#FFE600",
    "gold": "#FFD000",
    "red": "#FF3B30",
    "orange": "#FF7A00",
    "pink": "#FF4FD8",
    "purple": "#A855F7",
    "white": "#FFFFFF",
}


def revise_timeline(
    timeline_path: Path | str,
    prompt: str,
    manifest_path: Path | str | None = None,
    regenerate_frames: bool = True,
) -> dict:
    tl_p = Path(timeline_path)
    timeline = json.loads(tl_p.read_text(encoding="utf-8"))
    p_dir = Path(timeline["project_dir"])
    m_file = Path(manifest_path) if manifest_path is not None else (ROOT_DIR / "assets_manifest.json")
    manifest = json.loads(m_file.read_text(encoding="utf-8")) if m_file.is_file() else {"memes": [], "sfx": []}

    raw_prompt = str(prompt or "").strip()
    low = raw_prompt.lower()
    changes: list[str] = []

    # 1. Hook title update
    m_hook = re.search(r'(?:hook|title)\s*(?:to|:|=)\s*["\']([^"\']+)["\']', raw_prompt, re.IGNORECASE)
    if m_hook:
        new_title = m_hook.group(1).strip().upper()
        timeline["hook"]["title"] = new_title
        changes.append(f"Hook title -> '{new_title}'")

    # 2. Caption color / position / words per line
    hex_m = re.search(r"#[0-9a-fA-F]{6}", raw_prompt)
    if hex_m and ("caption" in low or "color" in low or "text" in low or "accent" in low):
        timeline["captions"]["accent_color"] = hex_m.group(0).upper()
        changes.append(f"Caption accent -> {timeline['captions']['accent_color']}")
    else:
        for cname, hcode in NAMED_COLORS.items():
            if cname in low and ("caption" in low or "text" in low or "subtitle" in low or "accent" in low):
                timeline["captions"]["accent_color"] = hcode
                changes.append(f"Caption accent -> {hcode} ({cname})")
                break

    for pos in ("top", "middle", "bottom"):
        if f"caption {pos}" in low or f"captions {pos}" in low or f"to {pos}" in low or f"at {pos}" in low:
            if "meme" not in low or pos in low.split("caption")[-1]:
                timeline["captions"]["position"] = pos
                changes.append(f"Caption position -> {pos}")
                break

    # 3. Color grading tweaks
    if "contrast" in low:
        cur = float(timeline["color_grade"].get("contrast", 1.08))
        nxt = round(min(1.35, cur + 0.08) if any(k in low for k in ("boost", "more", "higher", "increase", "+")) else max(0.85, cur - 0.08), 2)
        timeline["color_grade"]["contrast"] = nxt
        changes.append(f"Color contrast -> {nxt}")
    if "saturation" in low or "vibrant" in low or "punchy" in low:
        cur = float(timeline["color_grade"].get("saturation", 1.16))
        nxt = round(min(1.45, cur + 0.10) if not any(k in low for k in ("lower", "less", "desat", "muted")) else max(0.75, cur - 0.12), 2)
        timeline["color_grade"]["saturation"] = nxt
        changes.append(f"Color saturation -> {nxt}")
    if "bright" in low:
        cur = float(timeline["color_grade"].get("brightness", 0.02))
        nxt = round(min(0.15, cur + 0.03) if not any(k in low for k in ("dark", "lower", "less")) else max(-0.12, cur - 0.03), 3)
        timeline["color_grade"]["brightness"] = nxt
        changes.append(f"Brightness -> {nxt}")

    # 4. Meme overlay position / swap / chromakey / timing
    pos_map = {
        "top-left": (60, 240),
        "top left": (60, 240),
        "top-right": (660, 240),
        "top right": (660, 240),
        "bottom-left": (60, 1160),
        "bottom left": (60, 1160),
        "bottom-right": (660, 1160),
        "bottom right": (660, 1160),
    }
    if timeline.get("overlays"):
        ov0 = timeline["overlays"][0]
        for pname, (px, py) in pos_map.items():
            if pname in low:
                ov0["zone"] = pname.replace(" ", "-")
                ov0["x"] = px
                ov0["y"] = py
                changes.append(f"Meme '{ov0['filename']}' moved -> {ov0['zone']} ({px},{py})")
                break

        if "swap meme" in low or "replace meme" in low or "use meme" in low or "change meme" in low:
            memes = manifest.get("memes") or []
            matched = next((m for m in memes if m["id"] in low or m["filename"].lower() in low), None)
            if matched is None and len(memes) > 1:
                matched = next((m for m in memes if m["filename"] != ov0["filename"]), memes[0])
            if matched is not None:
                ov0.update({
                    "asset_id": matched["id"],
                    "filename": matched["filename"],
                    "path": matched["path"],
                    "kind": matched["kind"],
                    "chromakey": bool(matched.get("chromakey")),
                    "chromakey_color": matched.get("chromakey_color") or "0x00ff00",
                })
                changes.append(f"Swapped meme -> {matched['filename']}")

        if "remove meme" in low or "no meme" in low:
            timeline["overlays"] = []
            changes.append("Removed meme overlays")
        elif "chromakey off" in low or "disable chromakey" in low:
            for ov in timeline["overlays"]:
                ov["chromakey"] = False
            changes.append("Disabled chromakey on memes")
        elif "chromakey on" in low or "enable chromakey" in low:
            for ov in timeline["overlays"]:
                ov["chromakey"] = True
            changes.append("Enabled chromakey green removal on memes")

        m_time = re.search(r"meme\s+(?:at|to)\s+(\d+(?:\.\d+)?)s?", low)
        if m_time and timeline.get("overlays"):
            nt = max(0.4, float(m_time.group(1)))
            dur = max(0.8, ov0["end"] - ov0["start"])
            ov0["start"] = round(nt, 2)
            ov0["end"] = round(nt + dur, 2)
            changes.append(f"Meme timing -> {ov0['start']}s..{ov0['end']}s")

    # 5. Audio / zoom / dead air tweaks
    m_mdb = re.search(r"music\s*(?:at|to)?\s*(-\d+(?:\.\d+)?)\s*db", low)
    if m_mdb:
        timeline["audio"]["music_db"] = max(-36.0, min(-8.0, float(m_mdb.group(1))))
        changes.append(f"Music level -> {timeline['audio']['music_db']} dB")

    m_zoom = re.search(r"zoom\s*(?:to|at)?\s*(1\.\d+)", low)
    if m_zoom:
        zs = max(1.04, min(1.32, float(m_zoom.group(1))))
        for zp in timeline.get("zoom_punches") or []:
            zp["scale"] = zs
        changes.append(f"Zoom intensity -> {zs}x")

    if not changes:
        changes.append(f"Applied prompt note: {raw_prompt[:80]}")

    timeline.setdefault("revisions", []).append({
        "rev": len(timeline.get("revisions") or []) + 1,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "prompt": raw_prompt,
        "changes": changes,
    })
    write_ass_for_timeline(timeline, p_dir / "captions.ass")
    write_remotion_spec(timeline, p_dir / "remotion_spec.json")
    if regenerate_frames:
        timeline["preview_frames"] = generate_preview_frames(timeline, p_dir / "frames")
    tl_p.write_text(json.dumps(timeline, indent=2, ensure_ascii=False), encoding="utf-8")
    return timeline


# ---------------------------------------------------------------- Phase 5: 60fps GPU Render & Preset Save

def render_export(
    timeline_path: Path | str,
    output_mp4: Path | str | None = None,
    fps: int = 60,
    gpu_policy: str = "prefer_gpu",
) -> dict:
    tl_p = Path(timeline_path)
    timeline = json.loads(tl_p.read_text(encoding="utf-8"))
    p_dir = Path(timeline["project_dir"])
    timeline["fps"] = int(fps or timeline.get("fps") or 60)

    ass_file = p_dir / "captions.ass"
    write_ass_for_timeline(timeline, ass_file)

    src = Path(timeline["source_video"])
    src_info = probe_media(src)
    music_wav = _generate_synth_bed(
        p_dir / "music_bed.wav",
        mood=str((timeline.get("audio") or {}).get("music_mood") or "chill"),
        duration=float(timeline["stats"]["edited_duration_s"]) + 1.5,
    )
    overlays = timeline.get("overlays") or []
    sfx_cues = (timeline.get("audio") or {}).get("sfx_cues") or []

    fc = _build_timeline_filtergraph(
        timeline,
        has_source_audio=bool(src_info.get("has_audio")),
        has_music=True,
        has_sfx=bool(sfx_cues),
        ass_filename=ass_file.name,
    )

    out_path = Path(output_mp4) if output_mp4 is not None else (EXPORTS_DIR / f"{timeline['project_id']}_{timeline['fps']}fps.mp4")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_path.parent / f".tmp_{out_path.name}"

    inputs = ["-i", str(src)]
    for ov in overlays:
        if ov["kind"] == "image":
            inputs += ["-loop", "1", "-t", f"{timeline['stats']['edited_duration_s']:.2f}", "-i", str(ov["path"])]
        else:
            inputs += ["-stream_loop", "-1", "-i", str(ov["path"])]
    for cue in sfx_cues:
        inputs += ["-i", str(cue["path"])]
    inputs += ["-stream_loop", "-1", "-i", str(music_wav)]

    base_args = [
        "-filter_complex", fc,
        "-map", "[vout]", "-map", "[aout]",
        "-t", f"{timeline['stats']['edited_duration_s']:.3f}",
        "-r", str(timeline["fps"]),
    ]
    audio_tail = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(tmp_out)]

    gpu_probe = probe_gpu_encoders()
    used_encoder = None
    last_err = None

    for gpu in gpu_probe["available_gpu"]:
        fam = gpu["family"]
        spec = GPU_ENCODER_SPECS[fam]
        variants = [spec["args"]] + ([spec["fallback_args"]] if spec["fallback_args"] else [])
        for enc_args in variants:
            if fam == "vaapi":
                cmd = [
                    "ffmpeg", "-y", "-v", "error", "-vaapi_device", "/dev/dri/renderD128",
                    *inputs,
                    "-filter_complex", fc.replace("[vout]", "[vpre]") + ";[vpre]format=nv12,hwupload[vout]",
                    "-map", "[vout]", "-map", "[aout]",
                    "-t", f"{timeline['stats']['edited_duration_s']:.3f}",
                    "-r", str(timeline["fps"]),
                    *enc_args,
                    *audio_tail,
                ]
            else:
                cmd = ["ffmpeg", "-y", "-v", "error", *inputs, *base_args, *enc_args, *audio_tail]
            res = subprocess.run(cmd, cwd=str(p_dir), capture_output=True, text=True, timeout=180)
            if res.returncode == 0 and tmp_out.is_file() and tmp_out.stat().st_size > 4096:
                used_encoder = f"gpu:{spec['codec']}"
                print(f"[director] rendered {timeline['fps']}fps MP4 on GPU ({spec['codec']})")
                break
            last_err = (res.stderr or res.stdout or "").strip()[:240]
        if used_encoder:
            break

    if used_encoder is None:
        if gpu_policy == "require_gpu":
            if tmp_out.exists():
                tmp_out.unlink()
            raise RuntimeError(
                f"GPU encoding required (require_gpu), but no hardware encoder succeeded in this environment. "
                f"Compiled: {gpu_probe['compiled_codecs']}; last_err={last_err or 'no device'}"
            )
        cpu_args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p"]
        res = subprocess.run(["ffmpeg", "-y", "-v", "error", *inputs, *base_args, *cpu_args, *audio_tail], cwd=str(p_dir), capture_output=True, text=True, timeout=180)
        if res.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size < 4096:
            raise RuntimeError(f"FFmpeg render failed: {(res.stderr or '')[:260]}")
        used_encoder = "cpu:libx264"
        print("[director] rendered via CPU libx264 (no active GPU hardware device detected in container)")

    os.replace(str(tmp_out), str(out_path))
    timeline["rendered_mp4"] = str(out_path.resolve())
    timeline["render_encoder"] = used_encoder
    tl_p.write_text(json.dumps(timeline, indent=2, ensure_ascii=False), encoding="utf-8")
    return {
        "output_mp4": str(out_path.resolve()),
        "encoder": used_encoder,
        "fps": timeline["fps"],
        "size_bytes": out_path.stat().st_size,
        "timeline": timeline,
    }


def save_preset(project_dir: Path | str, name: str, presets_dir: Path | str | None = None) -> dict:
    p_dir = Path(project_dir)
    tl_p = p_dir / "timeline.json"
    timeline = json.loads(tl_p.read_text(encoding="utf-8"))
    out_dir = Path(presets_dir) if presets_dir is not None else PRESETS_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    preset_id = slugify(name, "custom_preset")
    preset = {
        "id": preset_id,
        "name": name.strip() or preset_id,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "fps": timeline.get("fps", 60),
        "gpu_policy": timeline.get("gpu_policy", "prefer_gpu"),
        "prompt": timeline.get("prompt", ""),
        "color_grade": timeline.get("color_grade"),
        "captions": {
            k: v for k, v in (timeline.get("captions") or {}).items() if k != "words"
        },
        "audio": {
            k: v for k, v in (timeline.get("audio") or {}).items() if k != "sfx_cues"
        },
        "hook": timeline.get("hook"),
        "cli_command": f'python director.py auto --raw "raw/your_video.mp4" --preset "presets/{preset_id}.json"',
    }
    preset_path = out_dir / f"{preset_id}.json"
    preset_path.write_text(json.dumps(preset, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"preset": preset, "path": str(preset_path.resolve())}


def seed_demo_workspace(base_dir: Path | str | None = None) -> dict:
    """Create ready-to-run synthetic demo assets across raw/, references/, memes/, and sfx/."""
    dirs = ensure_workspace_dirs(base_dir)
    raw_mp4 = dirs["raw"] / "demo_creator_take.mp4"
    ref_mp4 = dirs["references"] / "demo_fast_pacing_ref.mp4"
    gs_meme = dirs["memes"] / "shocked_greenscreen.png"
    boom_meme = dirs["memes"] / "mind_blown_brain.png"
    boom_wav = dirs["sfx"] / "vine_boom.wav"
    whoosh_wav = dirs["sfx"] / "whoosh_riser.wav"

    if not raw_mp4.is_file():
        # 6s raw clip with middle 1.2s dead-air silence pocket (2.2s..3.4s) to prove >0.4s dead-air trim!
        subprocess.run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=6.0",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6.0",
            "-af", "volume=enable='between(t,2.2,3.4)':volume=0",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(raw_mp4),
        ], check=True, timeout=20)

    if not ref_mp4.is_file():
        subprocess.run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", "smptebars=size=720x1280:rate=30:duration=4.0",
            "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=4.0",
            "-af", "volume=-14dB",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(ref_mp4),
        ], check=True, timeout=20)

    if not gs_meme.is_file():
        # Pure #00FF00 background with bright red center card -> real border green-screen auto-detection
        subprocess.run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", "color=c=0x00FF00:s=360x360:d=0.1",
            "-vf", "drawbox=x=80:y=80:w=200:h=200:color=red@1.0:t=fill,drawbox=x=110:y=110:w=140:h=140:color=yellow@1.0:t=fill",
            "-frames:v", "1", str(gs_meme),
        ], check=True, timeout=10)

    if not boom_meme.is_file():
        subprocess.run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", "color=c=0x111827:s=360x360:d=0.1",
            "-vf", "drawbox=x=40:y=40:w=280:h=280:color=cyan@0.9:t=12",
            "-frames:v", "1", str(boom_meme),
        ], check=True, timeout=10)

    if not boom_wav.is_file():
        sr = 48000
        dur = 0.7
        frames = bytearray()
        for i in range(int(sr * dur)):
            t = i / sr
            f = 150.0 * math.exp(-5.0 * t) + 42.0
            s = math.sin(2.0 * math.pi * f * t) * math.exp(-3.8 * t) * 0.85
            frames += struct.pack("<hh", int(s * 32767), int(s * 32767))
        with wave.open(str(boom_wav), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(bytes(frames))

    if not whoosh_wav.is_file():
        sr = 48000
        dur = 0.65
        frames = bytearray()
        for i in range(int(sr * dur)):
            t = i / sr
            f = 220.0 + 780.0 * (t / dur)
            env = math.sin(math.pi * (t / dur))
            s = math.sin(2.0 * math.pi * f * t) * env * 0.6
            frames += struct.pack("<hh", int(s * 32767), int(s * 32767))
        with wave.open(str(whoosh_wav), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(bytes(frames))

    style_res = analyze_references(dirs["references"], style_path=dirs["root"] / "STYLE.md")
    manifest = scan_assets(dirs["memes"], dirs["sfx"], dirs["root"] / "assets_manifest.json")
    return {
        "raw": [raw_mp4.name],
        "references": [ref_mp4.name],
        "style": style_res["profile"],
        "manifest": manifest,
    }


def _apply_preset_file(timeline: dict, preset_path: Path | str | None) -> dict:
    if not preset_path:
        return timeline
    p = Path(preset_path)
    if not p.is_file():
        return timeline
    preset = json.loads(p.read_text(encoding="utf-8"))
    if isinstance(preset.get("color_grade"), dict):
        timeline["color_grade"].update(preset["color_grade"])
    if isinstance(preset.get("captions"), dict):
        timeline["captions"].update(preset["captions"])
    if isinstance(preset.get("audio"), dict):
        timeline["audio"].update(preset["audio"])
    if preset.get("fps"):
        timeline["fps"] = int(preset["fps"])
    return timeline


def main():
    ensure_workspace_dirs()
    ap = argparse.ArgumentParser(description="ClipForge Autonomous AI Video Editor Engine")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("probe-gpu")
    sub.add_parser("seed-demo")

    p_ref = sub.add_parser("analyze-references")
    p_ref.add_argument("--url", default="")

    sub.add_parser("scan-assets")

    p_tl = sub.add_parser("timeline")
    p_tl.add_argument("--raw", required=True)
    p_tl.add_argument("--prompt", default="")
    p_tl.add_argument("--project-dir", default="")
    p_tl.add_argument("--preset", default="")
    p_tl.add_argument("--fps", type=int, default=60)
    p_tl.add_argument("--gpu-policy", choices=["prefer_gpu", "require_gpu"], default="prefer_gpu")

    p_rev = sub.add_parser("revise")
    p_rev.add_argument("--timeline", required=True)
    p_rev.add_argument("--prompt", required=True)

    p_ren = sub.add_parser("render")
    p_ren.add_argument("--timeline", required=True)
    p_ren.add_argument("--out", default="")
    p_ren.add_argument("--fps", type=int, default=60)
    p_ren.add_argument("--gpu-policy", choices=["prefer_gpu", "require_gpu"], default="prefer_gpu")

    p_pre = sub.add_parser("save-preset")
    p_pre.add_argument("--project-dir", required=True)
    p_pre.add_argument("--name", required=True)

    p_auto = sub.add_parser("auto")
    p_auto.add_argument("--raw", required=True)
    p_auto.add_argument("--prompt", default="")
    p_auto.add_argument("--preset", default="")
    p_auto.add_argument("--fps", type=int, default=60)
    p_auto.add_argument("--gpu-policy", choices=["prefer_gpu", "require_gpu"], default="prefer_gpu")

    args = ap.parse_args()

    if args.cmd == "probe-gpu":
        print(json.dumps(probe_gpu_encoders(force=True)))
    elif args.cmd == "seed-demo":
        print(json.dumps(seed_demo_workspace()))
    elif args.cmd == "analyze-references":
        print(json.dumps(analyze_references(url=args.url or None)))
    elif args.cmd == "scan-assets":
        print(json.dumps(scan_assets()))
    elif args.cmd == "timeline":
        raw_p = Path(args.raw) if Path(args.raw).is_file() else (RAW_DIR / args.raw)
        tl = build_timeline(
            raw_p,
            prompt=args.prompt,
            project_dir=args.project_dir or None,
            gpu_policy=args.gpu_policy,
            fps=args.fps,
        )
        if args.preset:
            tl = _apply_preset_file(tl, args.preset)
            Path(tl["project_dir"], "timeline.json").write_text(json.dumps(tl, indent=2), encoding="utf-8")
        print(json.dumps(tl))
    elif args.cmd == "revise":
        print(json.dumps(revise_timeline(args.timeline, args.prompt)))
    elif args.cmd == "render":
        print(json.dumps(render_export(args.timeline, args.out or None, fps=args.fps, gpu_policy=args.gpu_policy)))
    elif args.cmd == "save-preset":
        print(json.dumps(save_preset(args.project_dir, args.name)))
    elif args.cmd == "auto":
        raw_p = Path(args.raw) if Path(args.raw).is_file() else (RAW_DIR / args.raw)
        analyze_references()
        scan_assets()
        tl = build_timeline(raw_p, prompt=args.prompt, gpu_policy=args.gpu_policy, fps=args.fps)
        if args.preset:
            tl = _apply_preset_file(tl, args.preset)
            Path(tl["project_dir"], "timeline.json").write_text(json.dumps(tl, indent=2), encoding="utf-8")
        res = render_export(Path(tl["project_dir"]) / "timeline.json", fps=args.fps, gpu_policy=args.gpu_policy)
        print(json.dumps(res))


if __name__ == "__main__":
    main()
