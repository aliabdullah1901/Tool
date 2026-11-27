# ClipForge

Web dashboard and Python clipper pipeline (`clipper.py`) for turning long streams, VODs, and video files into short vertical clips with captions, hooks, and split-cam layouts.

## Prerequisites

- **Git**
- **Node.js 20+**
- **Python 3.10+**
- **FFmpeg & FFprobe** on `PATH`
  - Windows: `winget install Gyan.FFmpeg`
  - macOS: `brew install ffmpeg`
  - Linux (Debian/Ubuntu): `sudo apt-get install ffmpeg`

## Quick Start

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd Tool
   ```

2. **Install Node dependencies**
   ```bash
   npm install
   ```

3. **Create a Python `.venv` and install Python dependencies**
   ```bash
   python -m venv .venv
   ```
   Activate it:
   - Windows (PowerShell):
     ```powershell
     .\.venv\Scripts\Activate.ps1
     ```
   - macOS / Linux:
     ```bash
     source .venv/bin/activate
     ```
   Install packages:
   ```bash
   pip install -r requirements.txt
   ```
   *(Optional for NVIDIA CUDA 12 GPU acceleration: `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12`)*

4. **Set up your LLM (Ollama or Cloud API)**

   **Option A: Local LLM with Ollama (Free, Default)**
   - Install Ollama from [ollama.com](https://ollama.com).
   - Pull the model configured in `.env.example`:
     ```bash
     ollama pull qwen2.5:3b-instruct
     ```
   - Ensure Ollama is running (launch the Ollama app or run `ollama serve`).

   **Option B: Cloud LLM (Google Gemini / OpenAI-compatible)**
   - Get an API key (e.g., from Google AI Studio) and update `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` in `.env`.

5. **Create `.env` from `.env.example`**
   - Windows: `copy .env.example .env`
   - macOS / Linux: `cp .env.example .env`

   What to put in `.env`:
   | Variable | Purpose | Example (Ollama) | Example (Gemini) |
   |---|---|---|---|
   | `LLM_BASE_URL` | OpenAI-compatible LLM endpoint | `http://localhost:11434/v1` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
   | `LLM_API_KEY` | API key (`ollama` for local Ollama) | `ollama` | `your-gemini-api-key` |
   | `LLM_MODEL` | Model name for highlight judging | `qwen2.5:3b-instruct` | `gemini-2.5-flash` |
   | `GROQ_API_KEY` | Optional Groq key for fast hosted Whisper STT (leave empty for local `faster-whisper`) | `""` | `gsk_...` |

6. **Run the app**
   ```bash
   npm run dev
   ```
   Open **http://localhost:3000** in your browser. The server automatically uses `.venv` if present.

## More Guides

See [RUN_GUIDE.md](RUN_GUIDE.md) for full details on local setup, Kaggle GPU, and Google Colab.
