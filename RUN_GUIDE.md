# ClipForge — Local PC, Kaggle & Google Colab Run Guide

## 1. Run on Your Local Machine (Windows / macOS / Linux)

### Prerequisites
- **Node.js 20+** and **Python 3.10+**
- **FFmpeg + FFprobe** on PATH (`winget install Gyan.FFmpeg` on Windows, or `brew install ffmpeg` on macOS)
- **yt-dlp** on PATH (`pip install -U yt-dlp`)

### Setup
```bash
# 1. Clone the repository
git clone <your-repo-url>
cd Tool

# 2. Install web dashboard dependencies
npm install

# 3. Create Python virtual environment & install clipper dependencies
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt

# Optional for NVIDIA GTX/RTX GPU (CUDA 12):
pip install nvidia-cublas-cu12 nvidia-cudnn-cu12
```

### LLM Setup & Configure `.env`
Copy `.env.example` to `.env` in the project root (`copy .env.example .env` on Windows, `cp .env.example .env` on macOS/Linux).

**Option A — Local LLM with Ollama (Free, Default in `.env.example`):**
1. Install Ollama from [ollama.com](https://ollama.com) and make sure it is running (`ollama serve` or the Ollama desktop app).
2. Pull the model:
   ```bash
   ollama pull qwen2.5:3b-instruct
   ```
3. Keep the default Ollama settings in `.env`:
   ```env
   LLM_BASE_URL="http://localhost:11434/v1"
   LLM_API_KEY="ollama"
   LLM_MODEL="qwen2.5:3b-instruct"
   GROQ_API_KEY=""
   ```

**Option B — Cloud LLM (Google Gemini / OpenAI-compatible):**
```env
LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai/"
LLM_API_KEY="your-gemini-ai-studio-key"
LLM_MODEL="gemini-2.5-flash"

# Optional fast Whisper API (free tier available on Groq; leave empty for local faster-whisper):
GROQ_API_KEY="your-groq-key"
```

### Launch Dashboard
```bash
npm run dev
```
Open **http://localhost:3000** in your browser. Drag & drop `.mp4`/`.mkv`/`.mov` files or paste a Twitch VOD, YouTube stream, or Kick URL.

---

## 2. Run `clipper.py` on Kaggle Cloud (Free GPU T4 x2 / P100)

Kaggle gives **30 hours/week of free GPU**, fast internet, and `ffmpeg` pre-installed, making it great for long 10h+ VODs.

1. Create a new Kaggle Notebook -> **Settings** -> **Accelerator: GPU T4 x2** and **Internet: On**.
2. Upload `clipper.py` into `/kaggle/working/` (or attach as a Dataset).
3. Run these cells in order:

```python
# Cell 1: Install tools & CUDA libraries
!apt-get -qq update && apt-get -qq install -y ffmpeg
!pip install -q faster-whisper numpy openai opencv-python yt-dlp nvidia-cublas-cu12 nvidia-cudnn-cu12
```

```python
# Cell 2: Set API keys via Kaggle Secrets (Add-ons -> Secrets) or env vars
import os
from kaggle_secrets import UserSecretsClient
secrets = UserSecretsClient()
os.environ["LLM_BASE_URL"] = "https://generativelanguage.googleapis.com/v1beta/openai/"
os.environ["LLM_API_KEY"] = secrets.get_secret("GEMINI_API_KEY")
os.environ["LLM_MODEL"] = "gemini-2.5-flash"
# Optional: os.environ["GROQ_API_KEY"] = secrets.get_secret("GROQ_API_KEY")
```

```bash
# Cell 3: Run clipper.py with StreamLadder split-cam + Hormozi captions + GPU Whisper
!python clipper.py "https://www.twitch.tv/videos/YOUR_VOD_ID" \
  --out /kaggle/working/out1 \
  --top 8 \
  --niche variety_gaming_rage \
  --layout split_cam \
  --cam-crop 0.02,0.62,0.24,0.34 \
  --game-crop 0.14,0.0,0.72,1.0 \
  --caption-template hormozi_pop \
  --hook-style kinetic_banner \
  --zoom-punch snap \
  --hook-sfx impact_boom \
  --audio-normalize \
  --device cuda
```

> **Tip**: If a Kaggle session disconnects mid-render, re-run the exact same command with `--resume-render` — it reuses all downloaded sections, transcripts, and valid rendered MP4s in `out1/work/`. Zip `/kaggle/working/out1/*.mp4` to download clips from Kaggle's Output panel.

---

## 3. Run on Google Colab (Free T4 GPU)

```python
!apt-get -qq update && apt-get -qq install -y ffmpeg
!pip install -q faster-whisper numpy openai opencv-python yt-dlp
```
Upload `clipper.py`, set `os.environ["LLM_API_KEY"] = "..."` (using Colab Secrets `userdata.get`), and run the exact same `!python clipper.py ...` command above (optionally writing `--out /content/drive/MyDrive/clips_out` after mounting Google Drive so clips persist safely).
