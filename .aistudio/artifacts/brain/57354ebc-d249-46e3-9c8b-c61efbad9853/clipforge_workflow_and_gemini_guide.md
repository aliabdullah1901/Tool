# ClipForge — Complete Code Workflow & Latest Gemini API Guide

## 1. High-Level Architecture

ClipForge splits responsibilities across three layers so the browser handles studio controls and previews, Express manages files and background processes, and Python performs heavy media/AI work:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Frontend: React 19 + Tailwind (src/App.tsx & src/components/*)          │
│  • DropIntakePanel + StyleSamplePreview (live 9:16 preview before run)  │
│  • RunProgressPanel (SSE live progress + logs)                          │
│  • ClipQueueTable + HookStudioPanel + SplitAreaSelector (9:16 editor)   │
└───────────────┬─────────────────────────────────────────▲───────────────┘
                │ HTTP + XHR Upload + POST Actions        │ SSE (/events)
                ▼                                         │ + MP4/JPG URLs
┌─────────────────────────────────────────────────────────────────────────┐
│ Backend: Express + Vite Middleware (server.ts, port 3000)               │
│  • /api/system/check   -> probes Python, FFmpeg, yt-dlp, NVENC, .env    │
│  • /api/upload         -> Multer disk upload to workspace/uploads/      │
│  • /api/jobs           -> spawns `clipper.py`, tracks workspace/jobs    │
│  • /api/detect-person  -> invokes `clipper.py --detect-person`          │
│  • /api/jobs/.../rerender | restore -> single-clip re-render & backup   │
│  • /api/storage/clean  -> purges work caches or deletes old runs        │
└───────────────┬─────────────────────────────────────────▲───────────────┘
                │ spawn(python, buildClipperArgs(...))    │ stdout + files
                ▼                                         │ (clips.json)
┌─────────────────────────────────────────────────────────────────────────┐
│ Media & AI Engine: Python (clipper.py)                                  │
│  [0] LLM Preflight -> [1] Audio/Source -> [2] Chat Replay ->            │
│  [3] Loudness Scan -> [4] Peak STT (Groq/CUDA Whisper) ->               │
│  [5] Batched LLM Judge (5 peaks/call) -> [6] FFmpeg 9:16 NVENC Render   │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Step-by-Step Code Workflow

### A. Frontend Layer (`src/`)
1. **App Initialization (`src/App.tsx`)**:
   - Loads `/api/system/check`, `/api/campaigns`, `/api/jobs`, and `/api/storage` on mount.
   - Connects to `/api/jobs/:id/events` via `EventSource` whenever the selected job has `status === 'running'`, appending log lines and updating progress percentages monotonically.
2. **Navigation & Storage (`src/components/TopNav.tsx`, `SidebarRail.tsx`)**:
   - Switches between **Studio**, **Campaigns**, and **Clips** views.
   - Sidebar lists saved campaign presets, **Recent Drops** (with per-job delete), **Workspace Storage** (`Clean Caches` keeps final MP4s while purging heavy raw audio/work files; `Clear Old Runs` removes finished jobs), and **Local Runner Status**.
3. **Intake & Live 9:16 Sample (`DropIntakePanel.tsx`, `StyleSamplePreview.tsx`)**:
   - Accepts either a stream URL (`detectPlatformClient()` detects Twitch VOD/Clip, YouTube, Kick, or local paths) or a drag-and-drop video uploaded with XHR progress to `/api/upload`.
   - Always exposes hook text animation, zoom punch, opening SFX, 9:16 framing (`blur`, `crop`, `split_cam`), and the **Caption Bar** (`hormozi_pop`, `clean_bold`, `boxed_dark`, `neon_cyan`, `minimal_lower`, position, accent color, words per cue), updating `StyleSamplePreview` immediately.
4. **Clip Queue & 9:16 Hook Studio (`ClipQueueTable.tsx`, `HookStudioPanel.tsx`, `SplitAreaSelector.tsx`)**:
   - Inspects scored clips, trims `Start`/`End` seconds, edits the 0–3s hook overlay and caption style, opens the **Split-Cam Area Selector** modal to drag facecam/gameplay crop boxes or run **Auto-Find Person**, and triggers single-clip re-renders or backup restores.

---

### B. Express Server Layer (`server.ts`)
- **Tooling Probe (`probeSystem`)**: Searches `.venv` and `PATH` for Python, `yt-dlp`, `ffmpeg`, `ffprobe`, `nvidia-smi`, and validates `h264_nvenc` with a 1-frame test encode (caching the result for 60s). Also validates `.env` keys (`LLM_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `STT_API_KEY`), ignoring Google keys on Whisper endpoints.
- **Job Lifecycle**:
  - `POST /api/jobs` writes `campaign.json`, calls `buildClipperArgs()` from `src/utils/clipForge.ts`, spawns `python -u clipper.py ...`, and streams stdout lines through `parseClipperStage()` (`5% -> 100%`) to SSE listeners.
  - `POST /api/jobs/:id/resume` re-launches `clipper.py --resume-render` using cached `clips.json` & `sents.json`.
  - `POST /api/jobs/:id/clips/:index/rerender` writes `override_<idx>.json` and invokes `--rerender-clip`, appending a `render_rev` cache-buster for `<video>` playback.
  - `GET /api/preview-frame` extracts a JPEG frame via `ffmpeg` (or fetches the video thumbnail for URL runs) so `SplitAreaSelector` previews actual footage when available.

---

### C. Python Clipper Pipeline (`clipper.py`)

| Stage | Functions | Purpose | Cache Artifacts (`work/`) |
| :--- | :--- | :--- | :--- |
| **[0] Config & Preflight** | `resolve_llm_config()`, `verify_llm()` | Resolves URL/key/model, normalizes Gemini `/v1beta/openai/`, auto-switches `AQ.*` keys to `VertexExpressClient`, falls back to Groq on 403/404 if valid | `source_key.txt` |
| **[1] Media Source** | `get_source()` | In lite mode, downloads audio-only via `yt-dlp` (~200–300 MB for 10h streams); reads local files directly | `audio.*` or `source.mp4` |
| **[2] Chat Replay** | `get_chat_counts()`, `fetch_twitch_chat_counts()` | Fetches Twitch VOD comments (public GQL) or YouTube live chat with timeout protection (`--chat-timeout`) | `chat_twitch_<id>.json` / `chat*.live_chat.json` |
| **[3] Loudness Scan** | `audio_db()` | Streams 16 kHz mono PCM from FFmpeg to compute per-second dB loudness without loading full streams into RAM | `loudness.npy` |
| **[4] Peak-Only STT** | `build_pre_signal()`, `pick_peaks()`, `peak_windows()`, `transcribe_intervals()` | Transcribes only merged spike windows via Groq/OpenAI Whisper or local `faster-whisper` (CUDA `small/int8`, with automatic 401/403 and CUDA OOM fallbacks) | `tx_<tag>_<s>_<e>.json`, `sents.json` |
| **[5] Batched Highlight Judge** | `build_signal()`, `judge_peaks_batch()`, `_snap_clip_from_llm_dict()` | Re-ranks spikes using loudness + hype regex + chat; scores **5 uncached peaks per LLM call** (cuts RPM 5x); parses `retry-in` 429 headers; rescues short 9–14s reactions to `min_dur`; deduplicates overlaps | `llm_<model>_<hash>_<peak>.json`, `clips.json` |
| **[6] 9:16 Render & Post** | `download_section()`, `detect_person_crop()`, `render_clip()` | Downloads only winning clip ranges (lite mode), optional OpenCV Haar/skin facecam detection (`--auto-cam`), builds ASS hook + word captions + zoom punch + opening SFX, encodes with `h264_nvenc` (or `libx264` fallback), saves `bak_*.mp4` before re-renders | `sec<idx>_*.mp4`, `clip<idx>_*.mp4`, `bak_*.mp4` |

---

## 3. Latest Gemini API Methods vs. Current Code

Google has updated both the active **Gemini model lineup** and the **official SDK methods**. Below is what changed and how it compares to how `clipper.py` currently invokes Gemini.

### 1. Deprecated vs. Current Models
- **Deprecated / Avoid**: `gemini-1.5-flash`, `gemini-1.5-pro`, `gemini-pro`, `gemini-2.0-flash`, `gemini-2.0-pro`, `gemini-2.0-flash-thinking`.
- **Current Standard Models**:
  - **`gemini-4-hydrogen`** — default fast/Flash-class text & multimodal model (recommended replacement for `gemini-2.5-flash` in `clipper.py`).
  - **`gemini-3.1-flash-lite`** — lowest-latency, lightest Flash tier.
  - **`gemini-4-neon`** / **`gemini-4-carbon`** — complex & deep reasoning models (paid tier).
  - **`gemini-3.5-transcribe`** — pre-recorded audio transcription via `generateContent`.
  - **`gemini-decision-1`** — calibrated binary (`noul`), multi-class (`choice`), and rubric scoring (`score`) model via the **Decisions API**.

### 2. SDK & Method Changes (`@google/genai` & `google-genai`)
The legacy `google-generativeai` (`GenerativeModel` / `getGenerativeModel`) package and `generationConfig` / `SchemaType` / `response.text()` patterns are obsolete. The modern SDK exposes **three primary methods**:

| Capability | Modern Method (TypeScript `@google/genai >= 2.29.1` / Python `google-genai`) | Key Parameter Changes |
| :--- | :--- | :--- |
| **Standard Generation & Structured JSON** | `ai.models.generateContent({ model: "gemini-4-hydrogen", contents, config })` | Read `response.text` (property, not `.text()`). Use `Type` for `responseSchema`, `thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }` (replaces `thinkingBudget`), and avoid deprecated `temperature` / `topP` / `topK` on Gemini 4 models. |
| **Stateful Multi-Turn / Agents / Omni Video** | `ai.interactions.create({ model: "gemini-4-hydrogen", input, system_instruction, generation_config })` | Supports `previous_interaction_id` for stateful turns, `generation_config: { thinking_level: "low" }`, lowercase `response_modalities` (`['text']`, `['audio']`), and managed agents / `gemini-omni-1.2-flash`. |
| **Calibrated Rubric Scoring** | `ai.decisions.create({ model: "gemini-decision-1", ... })` (`apiVersion: "v1beta"`, SDK `>= 3.2.0`) | Zero-output-token calibrated scoring (`score` / `choice` / `noul`) over shared inputs—well suited for scoring candidate clip transcripts against a viral-clip rubric. |

### 3. How ClipForge Currently Calls Gemini (and Optional Upgrade Path)
- **What `clipper.py` does right now**:
  - `server.ts` already includes `@google/genai` in `package.json`, while `clipper.py` calls Gemini via the Python `openai` SDK pointed at `https://generativelanguage.googleapis.com/v1beta/openai/` (plus `VertexExpressClient` REST `generateContent` if an `AQ.` Vertex Express key is used). That keeps one provider interface across Gemini, Groq, OpenAI, and Ollama.
  - However, `clipper.py` and `.env.example` still default `LLM_MODEL` to `gemini-2.5-flash` and send `temperature=0.4` / `max_tokens=8192` / `reasoning_effort` over OpenAI-compat.
- **Recommended Modern Upgrade (if you want native Gemini 4 support)**:
  1. Update default `LLM_MODEL` from `gemini-2.5-flash` to `gemini-4-hydrogen` (or `gemini-3.1-flash-lite` for higher free-tier RPM headroom).
  2. Either switch Gemini calls in `clipper.py` to the official `google-genai` Python SDK (`client = genai.Client()`, `client.models.generate_content(...)` with `response_mime_type="application/json"` + `thinking_level="LOW"`, omitting `temperature` on Gemini 4) **or** route highlight judging through a dedicated `server.ts` `/api/llm/judge` endpoint using `@google/genai` (`ai.models.generateContent` / `ai.decisions.create`).
