# ClipForge — Local Campaign Clipper Dashboard & Scroll-Stopper Pipeline

A local drag-and-drop web studio powered directly by `clipper.py` that supports local VOD files plus YouTube, Twitch, and other `yt-dlp`-compatible stream platforms, fixes FFmpeg sync and GPU issues, adds Variety Gaming & Funny Rage campaign presets, and bakes 2–3 second scroll-stopping hooks into every clip.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Your Phase 1 choices are locked into this architecture. Review the runtime and workflow notes below before approving.

- **Confirmed — Bug Priorities (FFmpeg + A/V Sync + GPU)**:
  - Fix FFmpeg render crashes and audio-video / caption drift caused by pre-input keyframe seeking (`-ss` before `-i`), inaccurate `yt-dlp` section start timestamps, 10-bit pixel formats, and vertical-crop math errors.
  - Fix **GPU issues** on consumer cards (such as GTX 1060 3GB Pascal): repair Windows CUDA DLL discovery inside `.venv`, catch mid-run CUDA out-of-memory / cuDNN errors with automatic downshift (`small` → `base` → `cpu/int8`), fix NVENC `-preset slow` / 10-bit `h264_nvenc` incompatibilities, and print real FFmpeg/CUDA `stderr` diagnostics instead of generic exit codes.
- **Confirmed — Drag-and-Drop Architecture**: Run a local Node/Express + React dashboard (`localhost:3000`) that accepts dragged video files or pasted stream URLs and directly spawns your local `clipper.py` process with real-time progress streaming and instant clip preview/re-render.
- **Confirmed — Campaign Presets**: Default to **Variety Gaming & Funny Rage Moments**, with switchable presets for Competitive FPS Clutches, IRL/Commentary Reactions, and editable Custom Campaign Briefs.
- **Confirmed — First 2–3s Scroll-Stoppers**: Render and preview **kinetic hook banners, compositor-safe zoom punches, and synthesized opening SFX** (`Impact Boom`, `Whoosh Riser`, `Glitch Pop`) at second zero.
- **Confirmed — Multi-Platform Support (Twitch, YouTube & More)**: Accept **Twitch VODs (`twitch.tv/videos/...`) and Clips**, YouTube Live/VODs, Kick/other `yt-dlp` URLs, and local drag-and-drop files; add Twitch VOD chat-spike fetching (`gql.twitch.tv` comment offset replay with timeout safety) and HLS-compatible `yt-dlp` format fallbacks.
- **Runtime Note (Local PC Execution)**: In a cloud preview sandbox without `ffmpeg`, `yt-dlp`, or your GTX 1060 GPU, the dashboard remains fully interactive for campaign configuration, queue inspection, and hook/caption editing, while live GPU/FFmpeg rendering executes once run on your local Windows environment with `.env` keys configured.

---

## 1. Overview & Core Concept

- **What It Does**: Replaces manual PowerShell flags with a drag-and-drop local campaign workbench. Drop a recorded gaming VOD (`.mp4`, `.mkv`, `.mov`) or paste a **Twitch VOD, YouTube livestream/VOD, or Kick stream URL**, choose a campaign niche preset and 2–3 second hook style, run `clipper.py` directly from the browser, watch live pipeline progress, and inspect, trim, customize hooks, re-render, and export 9:16 Shorts/Reels/TikToks.
- **Target Audience & Context**: Short-form clippers managing multi-niche creator campaigns—especially high-volume **variety gaming and rage-reaction** channels—running on consumer GPUs (such as GTX 1060 3GB) and free/low-cost STT/LLM tiers.
- **Key Value**:
  - Eliminates FFmpeg A/V desync and cryptic render failures across mixed YouTube codecs and local OBS recordings.
  - Cuts turnaround time per campaign batch by letting you tweak a clip's opening hook, trim points, zoom punch, or SFX and re-render just that clip in seconds without re-transcribing the stream.
  - Improves first-3-second retention with automatic kinetic hook styling, dynamic punch-in framing, and audio pattern interrupts.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Zero-State & Environment Readiness**: Opens directly into the Campaign Studio with the **Drop & Launch** intake stage front and center, a left rail listing saved Campaign Profiles (starting with *Variety Gaming & Funny Rage*), and non-intrusive readiness indicators showing detected local tools (`Python`, `FFmpeg`, `NVENC`, `yt-dlp`) and configured `.env` provider availability (without exposing or prompting for raw secrets in the UI).
2. **Drag-and-Drop Intake & Campaign Launch**:
   - Drag a local video file into the dropzone (uploads or attaches directly) OR paste a **Twitch VOD/Clip, YouTube Live/VOD, or Kick URL** (with automatic platform & chat-replay capability detection displayed cleanly inline).
   - Select or customize the Campaign Preset (niche scoring rules, target duration, min score, caption style, and 2–3s hook package: kinetic text + zoom punch + opening SFX).
   - Click **Run Clipper** to start `clipper.py`; live step progress (`Downloading Audio` → `Scanning Loudness` → `Transcribing Peaks` → `Judging Highlights` → `Rendering 9:16`) updates in real time alongside a clean, collapsible run log.
3. **Clip Queue & Scroll-Stopper Studio**:
   - Discovered clips populate a compact high-density clip table sorted by final score (`tabular-nums`, unboxed `·`-separated metadata).
   - Clicking any clip opens it in the right-hand **9:16 Vertical Stage** with synchronized video playback, live interactive 0–3s hook overlay simulation, caption preview, start/end trim controls, editable `hook_text`, selectable `zoom_punch` (`Snap`, `Slow Push`, `Off`) and `hook_sfx` (`Impact Boom`, `Whoosh Riser`, `Glitch Pop`, `None`), plus **Re-render Clip** and **Download MP4**.
4. **Campaign & Niche Presets Manager + Future Expansion Roadmap**:
   - Create/duplicate client campaign briefs (defining target tone, bonus hype keywords, banned topics, preferred 9:16 layout, and hook styling) persisted locally on disk.

### Visual Identity & Theme

- **Aesthetic Direction**: Utilitarian dark editing studio console inspired by precision broadcast/NLE timelines—dense, calm, distraction-free, designed for evaluating dark gaming footage and bright vertical captions without visual noise.
- **Color Palette (60-30-10)**:
  - *Canvas (60%)*: Deep neutral slate `#0B0F17` primary viewport.
  - *Structural Surfaces (30%)*: Elevated slate `#131A26` panels with crisp `1px solid #232D3F` hairline dividers, single-level elevation, and no nested card-inside-card boxes.
  - *Action Accent (10%)*: Focused burnt-orange `#F97316` strictly on primary CTAs, active dropzone highlights, and timeline trim handles.
  - *Semantic States (always paired with explicit text/icons)*: Green `#16A34A` (Ready/Complete), Amber `#D97706` (Running/Warning), Crimson `#DC2626` (Render Error/Missing Tool).
- **Typography & Hierarchy (`2+1` Rule)**:
  - *Display / Headings*: `Outfit` (SemiBold 600, `text-wrap: balance`).
  - *UI / Body Controls*: `Public Sans` (Regular 400 / Medium 500, crisp legibility at 12px–14px).
  - *Timestamps, Scores, & Telemetry*: `JetBrains Mono` with `font-variant-numeric: tabular-nums`.
- **Top Bar & Layout Integrity**:
  - Follows the 3-zone Top Bar Contract (`ClipForge` wordmark — `Studio`, `Campaigns`, `Clips` single-line nav links — `New Drop` primary CTA).
  - Left sidebar (`260px`) for Campaign Presets & Recent Runs; fluid main split (`Drop/Clip Queue` + `9:16 Vertical Hook Studio`) engineered for a 1440px desktop viewport with responsive mobile collapse.

---

## 3. Key Product Decisions & Trade-Offs

### Decision 1: Fixing FFmpeg Render Crashes & Audio-Video Sync Drift
- **Chosen Approach**:
  1. **True Section Origin Probing (`ffprobe`)**: Instead of assuming `yt-dlp --download-sections *{a}-{b}` starts at exact timestamp `a`, inspect the actual downloaded file duration/PTS and anchor `origin` accurately.
  2. **Hybrid Accurate Seek + Timestamp Reset**: Use coarse pre-input `-ss` only when jumping >5s into a full VOD, combined with accurate post-input `-ss` for the final few seconds, and normalize frames inside the filtergraph (`fps=30,setpts=PTS-STARTPTS` and `aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS`) so video, audio, and `captions.ass` start at exact `0.00s` with zero drift.
  3. **Codec & Aspect Guardrails**: Force `setsar=1,format=yuv420p` inside `-filter_complex` before blur/overlay/ASS rendering so 10-bit YouTube streams never crash `h264_nvenc` or `boxblur`; fix `crop` layout math (`scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920`) so portrait/square inputs never throw negative crop widths.
  4. **Actionable FFmpeg Error Capture**: Capture `stderr` on FFmpeg failures and print the exact underlying codec/filter error instead of a generic exit-status line.
- **Why**: Eliminates the main causes of silent A/V drift and cryptic FFmpeg crashes across mixed OBS recordings and YouTube codecs.
- **Alternatives Considered**: Calling FFmpeg with `-copyts` or `-c copy` cuts; rejected because keyframe-only cuts still drift relative to burned-in ASS captions and fail when changing aspect ratio or adding zoom punches.

### Decision 2: Fixing CUDA & NVENC GPU Failures (GTX 1060 3GB & Windows `.venv`)
- **Chosen Approach**:
  1. **Reliable Windows CUDA DLL Discovery**: Expand `_add_nvidia_dlls()` to check `.venv/Lib/site-packages/nvidia/*/bin` and `lib` directories explicitly, add them via both `os.add_dll_directory()` and `PATH`, and report missing `cublas`/`cudnn` DLLs clearly before loading Whisper.
  2. **Mid-Run CUDA OOM & cuDNN Recovery**: Previously, `load_model()` tested on 2 seconds of silence, passed, and could then crash mid-stream during a 120s window when Windows/Chrome/OBS shared the 3GB VRAM. Wrap per-window `model.transcribe()` so if CUDA raises OOM or cuDNN errors mid-run under `--device auto`, `clipper.py` frees the GPU model and automatically downshifts (`cuda/int8` smaller model `base` → `cpu/int8`) without losing already-cached windows.
  3. **Pascal-Safe NVENC Ladder**: Replace legacy `-preset slow` with `-preset p4` (fallback `-preset medium` → `libx264`), enforce 8-bit `yuv420p` inside `-filter_complex` prior to NVENC, and expose a preflight GPU capability probe (`nvidia-smi` + `h264_nvenc` encoder check) in the dashboard so you immediately see why GPU or CPU mode is active.
- **Why**: 3GB VRAM GPUs work smoothly for `faster-whisper` and NVENC only when 8-bit formats, safe presets, and mid-run OOM fallbacks are enforced.
- **Alternatives Considered**: Hardcoding CPU-only mode; rejected because Pascal NVENC renders 3–5× faster than CPU `libx264` when configured safely.

### Decision 3: Scroll-Stopper First 2–3 Seconds (Hook Banner + Zoom Punch + SFX)
- **Chosen Approach**:
  - **Kinetic Hook Text**: Burn an animated ASS upper-third hook plate (`0.0s–2.8s`) using `\t` scale pop-in keyframes, bold yellow/white contrast outline, and safe top/HUD margins so it stays readable above gameplay UI.
  - **Zoom Punch (Zero `zoompan` Desync)**: Apply a frame-accurate time expression on `crop`/`scale` (`eval=frame`) during `0.0s–2.2s` (e.g., punch-in `1.14x → 1.00x` over `0.45s` or rapid step-zoom on beat), which guarantees constant frame rate and locked A/V sync.
  - **Procedural Opening SFX**: Synthesize crisp royalty-free `.wav` stingers (`impact_boom`, `whoosh_riser`, `glitch_pop`) in Python via `numpy`/`wave` and mix at `t=0` (`amix=inputs=2:duration=first:normalize=0`), with safe `-an`/`anullsrc` handling if a source clip has no audio track.
- **Why**: FFmpeg's built-in `zoompan` filter frequently drops frames and breaks A/V sync; expression-based `crop` + synthesized WAV stingers are deterministic, offline, copyright-safe, and fast.
- **High-Value Future Ideas Included in Architecture**:
  - *Facecam Split-Screen Presets* (dedicated top facecam / bottom gameplay crop zones for streamers with fixed webcam corners).
  - *Cold-Open Climax Teaser* (prepend a 1.5s peak scream/laugh flash before the setup line for longer comedic stories).
  - *Campaign Batch Export & Performance Notes* (bundle top clips + `clips.txt` titles/hooks into a single campaign folder ready for client delivery).

### Decision 4: Local Web Runner & Campaign Persistence
- **Chosen Approach**: Express backend spawns `clipper.py` directly via safe argument arrays (`child_process.spawn`), stores campaign definitions and job metadata as JSON in the local `workspace/` folder, streams live stdout progress via Server-Sent Events (SSE), and adds a `--rerender-clip <index>` / `--campaign <preset>` CLI interface to `clipper.py`.
- **Why**: Zero external database setup needed on Windows, keeps large multi-GB VODs on local disk without redundant network copies, and lets CLI users and dashboard users share the exact same `clipper.py` engine and caches.

### Decision 5: Multi-Platform Support (Twitch VODs, YouTube, Kick & Local Files)
- **Chosen Approach**:
  1. **Platform-Aware Format Fallbacks (`yt-dlp`)**: Twitch HLS VODs often expose `audio_only` or muxed HLS streams instead of separate DASH audio/video tracks. Update lite-mode audio selection (`bestaudio[abr<=70]/audio_only/worstaudio/best[height<=360]/bestaudio`) and section downloading (`bv*[height<=1080]+ba/b[height<=1080]/best[height<=1080]/b`) so Twitch VODs, Twitch Clips, YouTube, and Kick all download reliably without format-not-available errors.
  2. **Twitch VOD Chat Replay Fetcher**: Extend `get_chat_counts()` so `twitch.tv/videos/<id>` URLs fetch per-second chat density directly via Twitch's public VOD comment endpoint (with strict `--chat-timeout` guard and `chat_twitch_<id>.json` caching), while YouTube keeps its live chat replay fetcher and unsupported platforms skip gracefully to audio loudness.
  3. **Live Platform Detection in Dashboard**: Parse pasted URLs in the Drop & Launch bar to label source type cleanly (`Twitch VOD`, `YouTube Stream`, `Kick / Stream URL`, `Local VOD`) and configure platform-appropriate flags automatically.
- **Why**: Variety gaming clippers frequently pull VODs from Twitch as well as YouTube; chat spikes on Twitch are one of the strongest signals for funny rage moments and chat-spam reactions.
- **Alternatives Considered**: Requiring external tools like `TwitchDownloaderCLI`; rejected to keep your single-file `clipper.py` dependency footprint minimal while supporting Twitch chat out of the box.

### Decision 6: Security & Environment Key Hygiene
- **Chosen Approach**: Read `LLM_*`, `GROQ_API_KEY`, and `STT_*` strictly from the user's local `.env` / process environment on the server and inside `clipper.py`. The dashboard only reports boolean readiness (`Configured` / `Missing`) without rendering or accepting raw API key inputs in the browser.
- **Why**: Keeps private API keys off client state and browser history while making setup failures transparent.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Flow

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Browser Dashboard (React + Tailwind, localhost:3000)                      │
│  ┌───────────────────┐  ┌──────────────────────────────────────────────┐  │
│  │ Left Rail         │  │ Main Studio                                  │  │
│  │ • Niche Presets   │  │ ┌─────────────────┐  ┌─────────────────────┐ │  │
│  │   - Variety Rage  │  │ │ Drop & Launch   │  │ 9:16 Hook Studio    │ │  │
│  │   - FPS Clutch    │  │ │ • File Dropzone │  │ • Video Player      │ │  │
│  │   - Commentary    │  │ │ • Stream URL    │  │ • 0-3s Hook Preview │ │  │
│  │   - Custom Brief  │  │ │ • Hook/SFX Pick │  │ • Trim & Re-render  │ │  │
│  │ • Run History     │  │ └─────────────────┘  └─────────────────────┘ │  │
│  └───────────────────┘  │ ┌──────────────────────────────────────────┐ │  │
│                         │ │ Clip Queue Table & Live Progress Log     │ │  │
│                         │ └──────────────────────────────────────────┘ │  │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ HTTP / Multipart Upload / SSE
┌────────────────────────────────────▼──────────────────────────────────────┐
│ Local Express Orchestrator (server.ts, port 3000)                         │
│  • Tool, GPU & .env Probe        • VOD Upload & Local Path Intake         │
│  • Campaign Preset Store (JSON)  • Subprocess Runner + SSE Log Stream     │
│  • Clip Media Streaming          • Single-Clip Re-render Trigger          │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ child_process.spawn (safe args)
┌────────────────────────────────────▼──────────────────────────────────────┐
│ Enhanced clipper.py Engine                                                │
│  • Multi-Platform Source & Chat (YouTube + Twitch VOD/GQL Chat + Kick)    │
│  • Niche-Aware Prompts & Hype Regex (--niche / --campaign-json)           │
│  • GPU-Safe Whisper (DLL path fix + mid-run CUDA OOM -> CPU int8 fallback)│
│  • Sync-Locked FFmpeg Renderer (fps=30, aresample=async=1, safe NVENC)    │
│  • 0-3s Scroll-Stopper Synth (ASS kinetic hook + zoom punch + WAV SFX)    │
│  • Fast Single-Clip Re-render Mode (--rerender-clip N)                    │
└───────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **CampaignPreset**: `{ id, name, niche, systemPromptGuidance, extraHypeWords[], minDur, maxDur, minScore, defaultLayout, defaultHookStyle, defaultZoomPunch, defaultSfx }` persisted in local workspace JSON with built-in defaults led by `Variety Gaming & Funny Rage`.
- **ClipJob**: `{ id, sourceType ('upload' | 'url' | 'local_path'), sourceLabel, sourceRef, campaignId, options, status ('queued' | 'running' | 'completed' | 'failed'), stage, progressPct, outDir, logs[], clips[], createdAt }`.
- **ClipCandidate** (from `clips.json`): `{ index, title, category, start, end, range, llm_score, signal, final, hook_line, hook_text, hook_style, zoom_punch, hook_sfx, why, editing_tip, file }`.

### Interactive Component & State Mapping

- **Dropzone & URL Bar**: Dragging a video file triggers `POST /api/upload` with upload progress and automatically locks the job source; pasting a YouTube URL or local disk path switches `sourceType` cleanly and validates non-empty input before enabling **Run Clipper**.
- **Campaign Preset Selector & Editor Modal/Drawer**: Switching presets updates all intake defaults (`minScore`, `layout`, `hookStyle`, `zoomPunch`, `sfx`, niche keywords); saving a custom preset calls `POST /api/campaigns` and updates the left rail immediately.
- **Job Runner & Live SSE Stream**: Clicking **Run Clipper** posts to `POST /api/jobs`, subscribes to `GET /api/jobs/:id/events`, updates stage indicators (`[1]`–`[6]` + clip render progress), handles **Stop Run** (`POST /api/jobs/:id/cancel`), and loads finished `clips.json` automatically on exit.
- **Clip Queue Table**: Supports client-side search, score/category filtering, and row selection; selecting a row binds that clip to the **9:16 Hook Studio** right panel.
- **9:16 Hook Studio**: Plays `/api/jobs/:id/media/:filename`, overlays a real-time 0–3s preview of kinetic hook text edits while scrubbing, lets the user adjust `start`/`end` offsets, `hook_text`, `zoom_punch`, `hook_sfx`, and `layout`, triggers `POST /api/jobs/:id/clips/:n/rerender`, and refreshes the rendered MP4 and download link in place.
