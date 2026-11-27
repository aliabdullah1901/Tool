# ClipForge

Web dashboard and Python clipper pipeline (`clipper.py`) for turning long streams, VODs, and video files into short vertical clips with captions, hooks, and split-cam layouts.

## Prerequisites

- **Node.js 20+**
- **Python 3.10+**
- **FFmpeg & FFprobe** on `PATH`
  - Windows: `winget install Gyan.FFmpeg`
  - macOS: `brew install ffmpeg`
  - Linux (Debian/Ubuntu): `sudo apt-get install ffmpeg`

## Quick Start

1. **Install Node dependencies**
   ```bash
   npm install
   ```

2. **Create a Python `.venv` and install Python dependencies**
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

3. **Configure environment variables**
   Copy `.env.example` to `.env` and fill in your LLM / Whisper settings:
   - Windows: `copy .env.example .env`
   - macOS / Linux: `cp .env.example .env`

4. **Run the app**
   ```bash
   npm run dev
   ```
   Open **http://localhost:3000** in your browser. The server automatically uses `.venv` if present.

## More Guides

See [RUN_GUIDE.md](RUN_GUIDE.md) for full details on local setup, Kaggle GPU, and Google Colab.
