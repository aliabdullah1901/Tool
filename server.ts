import 'dotenv/config';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import type {
  CampaignPreset,
  ClipCandidate,
  ClipJob,
  DoctorCheck,
  JobOptions,
  ReviewStatus,
  SystemDoctorReport,
  SystemStatus,
} from './src/shared/types';
import {
  buildClipperArgs,
  clampCropRect,
  DEFAULT_CAM_CROP,
  DEFAULT_CAMPAIGNS,
  DEFAULT_GAME_CROP,
  detectPlatformClient,
  parseClipperStage,
  SAMPLE_VARIETY_CLIPS,
} from './src/utils/clipForge';
import { JobStore } from './src/utils/jobStore';
import { formatSocialCaptionPack } from './src/utils/seoExport';
import { createDirectorRouter } from './src/server/directorRoutes';

const execFileAsync = promisify(execFile);
const ROOT_DIR = process.cwd();
const WORKSPACE_DIR = path.join(ROOT_DIR, 'workspace');
const UPLOADS_DIR = path.join(WORKSPACE_DIR, 'uploads');
const RUNS_DIR = path.join(WORKSPACE_DIR, 'runs');
const CAMPAIGNS_FILE = path.join(WORKSPACE_DIR, 'campaigns.json');
const JOBS_FILE = path.join(WORKSPACE_DIR, 'jobs.json');
const CLIPPER_SCRIPT = path.join(ROOT_DIR, 'clipper.py');

for (const dir of [WORKSPACE_DIR, UPLOADS_DIR, RUNS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath: string, data: unknown): void {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function loadCampaigns(): CampaignPreset[] {
  const saved = readJsonSafe<CampaignPreset[]>(CAMPAIGNS_FILE, []);
  if (!Array.isArray(saved) || saved.length === 0) {
    writeJsonSafe(CAMPAIGNS_FILE, DEFAULT_CAMPAIGNS);
    return [...DEFAULT_CAMPAIGNS];
  }
  const existingIds = new Set(saved.map((c) => c.id));
  const missingBuiltIns = DEFAULT_CAMPAIGNS.filter((c) => !existingIds.has(c.id));
  if (missingBuiltIns.length > 0) {
    const merged = [...saved, ...missingBuiltIns];
    writeJsonSafe(CAMPAIGNS_FILE, merged);
    return merged;
  }
  return saved;
}

const jobStore = new JobStore({
  filePath: JOBS_FILE,
  maxJobs: 100,
  flushDelayMs: 120,
});

async function commandExists(cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  try {
    const res = await execFileAsync(cmd, args, { timeout: 4000 });
    return { ok: true, stdout: `${res.stdout || ''}`.trim() };
  } catch {
    return { ok: false, stdout: '' };
  }
}

async function resolvePythonCommand(): Promise<string | null> {
  const venvWin = path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe');
  const venvPosix = path.join(ROOT_DIR, '.venv', 'bin', 'python');
  const candidates = [venvWin, venvPosix, 'python', 'python3'];
  for (const c of candidates) {
    if ((c.includes(path.sep) && !fs.existsSync(c))) continue;
    const probe = await commandExists(c, ['--version']);
    if (probe.ok) return c;
  }
  return null;
}

async function resolveYtDlpExec(pythonCmd: string | null): Promise<{ cmd: string; prefixArgs: string[] } | null> {
  if ((await commandExists('yt-dlp', ['--version'])).ok) {
    return { cmd: 'yt-dlp', prefixArgs: [] };
  }
  const venvBins = [
    path.join(ROOT_DIR, '.venv', 'Scripts', 'yt-dlp.exe'),
    path.join(ROOT_DIR, '.venv', 'bin', 'yt-dlp'),
  ];
  for (const bin of venvBins) {
    if (fs.existsSync(bin) && (await commandExists(bin, ['--version'])).ok) {
      return { cmd: bin, prefixArgs: [] };
    }
  }
  if (pythonCmd) {
    const modCheck = await commandExists(pythonCmd, ['-m', 'yt_dlp', '--version']);
    if (modCheck.ok) {
      return { cmd: pythonCmd, prefixArgs: ['-m', 'yt_dlp'] };
    }
  }
  return null;
}

async function resolveYtDlpOk(pythonCmd: string | null): Promise<boolean> {
  return Boolean(await resolveYtDlpExec(pythonCmd));
}

function buildPythonEnv(pythonCmd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1' };
  if (pythonCmd.includes(path.sep)) {
    const binDir = path.dirname(pythonCmd);
    env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ''}`;
  }
  return env;
}

let cachedNvencProbe: { key: string; ok: boolean; at: number } | null = null;

async function probeSystem(): Promise<SystemStatus> {
  const pythonCmd = await resolvePythonCommand();
  const [ffmpeg, ffprobe, ytdlpOk, nvSmi, encoders] = await Promise.all([
    commandExists('ffmpeg', ['-version']),
    commandExists('ffprobe', ['-version']),
    resolveYtDlpOk(pythonCmd),
    commandExists('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader']),
    commandExists('ffmpeg', ['-hide_banner', '-encoders']),
  ]);

  const gpuName = nvSmi.ok && nvSmi.stdout ? nvSmi.stdout.split(/\r?\n/)[0].trim() : null;
  const hasNvencEncoder = Boolean(gpuName) && encoders.ok && encoders.stdout.includes('h264_nvenc');
  let nvencOk = false;
  if (hasNvencEncoder) {
    const cacheKey = `${gpuName}|${ffmpeg.stdout.slice(0, 48)}`;
    if (cachedNvencProbe && cachedNvencProbe.key === cacheKey && Date.now() - cachedNvencProbe.at < 60_000) {
      nvencOk = cachedNvencProbe.ok;
    } else {
      const nvTest = await commandExists('ffmpeg', [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1',
        '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-',
      ]);
      nvencOk = nvTest.ok;
      cachedNvencProbe = { key: cacheKey, ok: nvencOk, at: Date.now() };
    }
  }

  const cleanKey = (val?: string) => {
    const k = (val || '').trim();
    if (!k || k.startsWith('MY_') || k.toLowerCase().startsWith('your')) return '';
    return k;
  };
  const groqKey = cleanKey(process.env.GROQ_API_KEY);
  const sttKey = cleanKey(process.env.STT_API_KEY);
  const openaiKey = cleanKey(process.env.OPENAI_API_KEY);
  const isGoogleKey = (k: string) => k.startsWith('AQ.') || k.startsWith('AIza');

  const llmBaseUrl = (process.env.LLM_BASE_URL || '').trim().toLowerCase();
  const isLocalLlm = llmBaseUrl.includes('localhost') || llmBaseUrl.includes('127.0.0.1');

  return {
    pythonCmd,
    pythonOk: Boolean(pythonCmd),
    ffmpegOk: ffmpeg.ok,
    ffprobeOk: ffprobe.ok,
    ytdlpOk,
    gpuName,
    nvencOk,
    llmConfigured: Boolean(
      isLocalLlm || cleanKey(process.env.LLM_API_KEY) || cleanKey(process.env.GEMINI_API_KEY) || (groqKey && !isGoogleKey(groqKey))
    ),
    sttConfigured: Boolean(
      (sttKey && !isGoogleKey(sttKey)) || (groqKey && !isGoogleKey(groqKey)) || openaiKey
    ),
    platformOs: process.platform,
  };
}

async function runSystemDoctor(): Promise<SystemDoctorReport> {
  const sys = await probeSystem();
  const [encOut, cvCheck, fwCheck] = await Promise.all([
    commandExists('ffmpeg', ['-hide_banner', '-encoders']),
    sys.pythonCmd
      ? commandExists(sys.pythonCmd, ['-c', 'import cv2; print(cv2.__version__)'])
      : Promise.resolve({ ok: false, stdout: '' }),
    sys.pythonCmd
      ? commandExists(sys.pythonCmd, ['-c', 'import faster_whisper; print("ok")'])
      : Promise.resolve({ ok: false, stdout: '' }),
  ]);

  const encText = encOut.stdout || '';
  const hwList: string[] = [];
  if (sys.nvencOk) hwList.push('h264_nvenc');
  if (encText.includes('h264_qsv')) hwList.push('h264_qsv');
  if (encText.includes('h264_amf')) hwList.push('h264_amf');
  if (encText.includes('h264_videotoolbox')) hwList.push('h264_videotoolbox');

  const musicDir = path.join(WORKSPACE_DIR, 'music');
  let customTracks = 0;
  if (fs.existsSync(musicDir)) {
    for (const mood of ['hype', 'emotional', 'chill']) {
      const mdir = path.join(musicDir, mood);
      if (fs.existsSync(mdir)) {
        customTracks += fs.readdirSync(mdir).filter((f) => /\.(mp3|wav|m4a|ogg)$/i.test(f)).length;
      }
    }
  }

  const checks: DoctorCheck[] = [
    {
      id: 'python',
      label: 'Python Runtime',
      status: sys.pythonOk ? 'ok' : 'fail',
      detail: sys.pythonOk ? `Using ${sys.pythonCmd}` : 'Python 3 / .venv executable not found',
      fixHint: sys.pythonOk ? undefined : 'Install Python 3.10+ or create .venv in project root.',
    },
    {
      id: 'ffmpeg',
      label: 'FFmpeg & FFprobe',
      status: sys.ffmpegOk && sys.ffprobeOk ? 'ok' : 'fail',
      detail:
        sys.ffmpegOk && sys.ffprobeOk
          ? 'FFmpeg & FFprobe ready (libass + audio ducking enabled)'
          : 'Missing ffmpeg or ffprobe binary on PATH',
      fixHint: sys.ffmpegOk && sys.ffprobeOk ? undefined : 'Install FFmpeg and add bin/ to system PATH.',
    },
    {
      id: 'ytdlp',
      label: 'yt-dlp Stream Downloader',
      status: sys.ytdlpOk ? 'ok' : 'warn',
      detail: sys.ytdlpOk ? 'yt-dlp detected (Twitch/YouTube/Kick ready)' : 'yt-dlp unavailable (local files still work)',
      fixHint: sys.ytdlpOk ? undefined : 'Run pip install yt-dlp to enable URL clipping.',
    },
    {
      id: 'encoders',
      label: 'Video Encoders (GPU / CPU)',
      status: hwList.length > 0 ? 'ok' : sys.ffmpegOk ? 'warn' : 'fail',
      detail:
        hwList.length > 0
          ? `Hardware encoders: ${hwList.join(', ')}${sys.gpuName ? ` (${sys.gpuName})` : ''}`
          : 'Using CPU libx264 (no hardware NVENC/QSV/AMF/VideoToolbox verified)',
      fixHint:
        hwList.length > 0
          ? undefined
          : 'CPU libx264 works reliably; install latest GPU drivers for hardware encoding.',
    },
    {
      id: 'llm',
      label: 'LLM Scoring Engine',
      status: sys.llmConfigured ? 'ok' : 'warn',
      detail: sys.llmConfigured ? 'LLM endpoint / key configured' : 'No LLM API key or local Ollama endpoint detected',
      fixHint: sys.llmConfigured
        ? undefined
        : 'Set LLM_API_KEY / GEMINI_API_KEY / GROQ_API_KEY or LLM_BASE_URL=http://localhost:11434/v1 in .env.',
    },
    {
      id: 'stt',
      label: 'Whisper Transcription (STT)',
      status: sys.sttConfigured || fwCheck.ok ? 'ok' : 'warn',
      detail: sys.sttConfigured
        ? 'Hosted Whisper API ready' + (fwCheck.ok ? ' (+ local faster-whisper)' : '')
        : fwCheck.ok
          ? 'Local faster-whisper ready'
          : 'No Whisper API key or faster-whisper package found',
      fixHint:
        sys.sttConfigured || fwCheck.ok
          ? undefined
          : 'Set GROQ_API_KEY / OPENAI_API_KEY in .env or pip install faster-whisper.',
    },
    {
      id: 'facecam',
      label: 'Facecam Auto-Detection',
      status: cvCheck.ok ? 'ok' : 'warn',
      detail: cvCheck.ok
        ? `OpenCV ${cvCheck.stdout} ready`
        : 'OpenCV absent — using FFmpeg skin + border heuristic fallback',
      fixHint: cvCheck.ok ? undefined : 'Optional: pip install opencv-python-headless for Haar face lock.',
    },
    {
      id: 'music',
      label: 'Ducking Music Beds',
      status: 'ok',
      detail:
        customTracks > 0
          ? `${customTracks} custom track(s) in workspace/music/ + built-in synth beds`
          : 'Built-in harmonic beds ready (optional MP3/WAV tracks go in workspace/music/<mood>/)',
    },
  ];

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  return {
    summary: hasFail ? 'blocked' : hasWarn ? 'needs_attention' : 'ready',
    checkedAt: new Date().toISOString(),
    checks,
  };
}

const activeProcesses = new Map<string, ChildProcess>();
const sseClients = new Map<string, Set<Response>>();

function broadcastJobEvent(job: ClipJob, payload: Record<string, unknown>): void {
  const clients = sseClients.get(job.id);
  if (!clients || clients.size === 0) return;
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    res.write(line);
  }
}

function hydrateClipsFromDisk(outDir: string): ClipCandidate[] {
  const clipsPath = path.join(outDir, 'clips.json');
  const raw = readJsonSafe<ClipCandidate[]>(clipsPath, []);
  return raw.map((c, idx) => ({
    ...c,
    index: c.index || idx + 1,
    hook_style: c.hook_style || 'kinetic_banner',
    zoom_punch: c.zoom_punch || 'snap',
    hook_sfx: c.hook_sfx || 'impact_boom',
    layout: c.layout || 'blur',
    caption_template: c.caption_template || 'hormozi_pop',
    caption_position: c.caption_position || 'bottom',
    caption_accent: c.caption_accent || '#FFE600',
    words_per_line: c.words_per_line || 3,
    hook_duration: c.hook_duration || 2.8,
    zoom_intensity: c.zoom_intensity || 1.14,
    cam_crop: c.cam_crop || DEFAULT_CAM_CROP,
    game_crop: c.game_crop || DEFAULT_GAME_CROP,
    split_ratio: c.split_ratio || 0.38,
    file: c.file ? path.basename(c.file) : null,
    backup_file: c.backup_file ? path.basename(c.backup_file) : null,
  }));
}

function attachJobProcessHandlers(jobId: string, outDir: string, child: ChildProcess): void {
  activeProcesses.set(jobId, child);

  const logsFilePath = path.join(outDir, 'logs.txt');
  const appendLogFile = (lines: string[]) => {
    try {
      fs.mkdirSync(outDir, { recursive: true });
      fs.appendFileSync(logsFilePath, lines.join('\n') + '\n', 'utf-8');
    } catch {
      // ignore disk log append error
    }
  };

  const appendLine = (raw: string) => {
    const lines = raw.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
    if (lines.length === 0) return;
    appendLogFile(lines);
    const updated = jobStore.update(
      jobId,
      (target) => {
        const nextLogs = [...target.logs];
        let nextStage = target.stage;
        let nextPct = target.progressPct;
        for (const l of lines) {
          nextLogs.push(l);
          if (nextLogs.length > 300) nextLogs.shift();
          const nextProg = parseClipperStage(l, nextStage, nextPct);
          nextStage = nextProg.stage;
          nextPct = nextProg.progressPct;
        }
        return {
          ...target,
          logs: nextLogs,
          stage: nextStage,
          progressPct: nextPct,
        };
      },
      { immediate: false }
    );
    if (!updated) return;
    broadcastJobEvent(updated, {
      type: 'log',
      lines,
      stage: updated.stage,
      progressPct: updated.progressPct,
      status: updated.status,
    });
  };

  child.stdout?.on('data', (chunk: Buffer) => appendLine(chunk.toString('utf-8')));
  child.stderr?.on('data', (chunk: Buffer) => appendLine(chunk.toString('utf-8')));

  child.on('close', (code) => {
    activeProcesses.delete(jobId);
    const updated = jobStore.update(jobId, (target) => {
      if (target.status === 'cancelled') return target;
      const hydrated = hydrateClipsFromDisk(outDir);
      const nextClips = hydrated.length > 0 ? hydrated : target.clips;
      if (code === 0) {
        return {
          ...target,
          clips: nextClips,
          status: 'completed',
          stage: 'Completed',
          progressPct: 100,
          error: undefined,
          resumable: nextClips.some((c) => !c.file),
        };
      }
      return {
        ...target,
        clips: nextClips,
        status: 'failed',
        stage: 'Failed',
        error: target.logs[target.logs.length - 1] || `Exited with status ${code}`,
        resumable: fs.existsSync(path.join(outDir, 'clips.json')),
      };
    });
    if (updated) {
      broadcastJobEvent(updated, { type: 'done', job: updated });
    }
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(
    '/api/director',
    createDirectorRouter({
      rootDir: ROOT_DIR,
      resolvePythonCommand,
      buildPythonEnv,
    })
  );

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.mp4';
      const stem = path
        .basename(file.originalname, ext)
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 48) || 'vod';
      cb(null, `${Date.now()}_${stem}${ext}`);
    },
  });
  const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 * 1024 } });

  // Clean up any leftover "running" status from a crashed server restart
  const initialJobs = jobStore.list().map((j) =>
    j.status === 'running' ? { ...j, status: 'failed' as const, stage: 'Interrupted on restart' } : j
  );
  if (initialJobs.some((j, i) => j !== jobStore.list()[i])) {
    jobStore.replaceAll(initialJobs);
  }

  app.get('/api/system/check', async (_req: Request, res: Response) => {
    const status = await probeSystem();
    res.json(status);
  });

  app.get('/api/system/doctor', async (_req: Request, res: Response) => {
    const report = await runSystemDoctor();
    res.json(report);
  });

  app.get('/api/campaigns', (_req: Request, res: Response) => {
    res.json(loadCampaigns());
  });

  app.post('/api/campaigns', (req: Request, res: Response) => {
    const body = req.body as Partial<CampaignPreset>;
    if (!body?.name || !String(body.name).trim()) {
      res.status(400).json({ error: 'Campaign name is required.' });
      return;
    }
    const campaigns = loadCampaigns();
    const id =
      body.id?.trim() ||
      `camp_${Date.now()}_${String(body.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 24)}`;

    const validLayouts = new Set(['blur', 'crop', 'split_cam', 'headline', 'meme']);
    const nextPreset: CampaignPreset = {
      id,
      name: String(body.name).trim(),
      niche: body.niche || 'custom',
      guidance: String(body.guidance || '').trim(),
      extraHype: Array.isArray(body.extraHype)
        ? body.extraHype.map((w) => String(w).trim()).filter(Boolean)
        : [],
      minDur: Math.max(8, Number(body.minDur || 15)),
      maxDur: Math.min(180, Math.max(15, Number(body.maxDur || 65))),
      minScore: Math.min(10, Math.max(1, Number(body.minScore || 7))),
      layout: body.layout && validLayouts.has(body.layout) ? body.layout : 'blur',
      hookStyle: body.hookStyle || 'kinetic_banner',
      zoomPunch: body.zoomPunch || 'snap',
      hookSfx: body.hookSfx || 'impact_boom',
      captionTemplate: body.captionTemplate || 'hormozi_pop',
      captionPosition: body.captionPosition || 'bottom',
      captionAccent: body.captionAccent || '#FFE600',
      builtIn: Boolean(body.builtIn),
    };

    const existingIdx = campaigns.findIndex((c) => c.id === id);
    if (existingIdx >= 0) {
      campaigns[existingIdx] = nextPreset;
    } else {
      campaigns.unshift(nextPreset);
    }
    writeJsonSafe(CAMPAIGNS_FILE, campaigns);
    res.json(nextPreset);
  });

  app.delete('/api/campaigns/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const campaigns = loadCampaigns();
    const target = campaigns.find((c) => c.id === id);
    if (!target) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }
    if (target.builtIn) {
      res.status(400).json({ error: 'Built-in presets cannot be deleted.' });
      return;
    }
    const filtered = campaigns.filter((c) => c.id !== id);
    writeJsonSafe(CAMPAIGNS_FILE, filtered);
    res.json({ ok: true });
  });

  app.post('/api/upload', upload.single('file'), (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No video file uploaded.' });
      return;
    }
    res.json({
      path: req.file.path,
      filename: req.file.originalname,
      sizeBytes: req.file.size,
    });
  });

  function dirStats(dirPath: string): { bytes: number; files: number } {
    let bytes = 0;
    let files = 0;
    if (!fs.existsSync(dirPath)) return { bytes, files };
    const stack = [dirPath];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      try {
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            bytes += fs.statSync(full).size;
            files += 1;
          }
        }
      } catch {
        // ignore transient unreadable entry
      }
    }
    return { bytes, files };
  }

  function findVideoForJob(
    job: ClipJob,
    clipIndex?: number
  ): { videoPath: string | null; seekSec: number; baseSec: number } {
    if (job.sourceType !== 'url' && fs.existsSync(job.sourceRef) && fs.statSync(job.sourceRef).isFile()) {
      const clip = clipIndex ? job.clips.find((c) => c.index === clipIndex) : undefined;
      return { videoPath: job.sourceRef, seekSec: clip ? Math.max(0, clip.start + 3) : 5, baseSec: 0 };
    }
    const workDir = path.join(job.outDir, 'work');
    if (fs.existsSync(workDir)) {
      const clip = clipIndex ? job.clips.find((c) => c.index === clipIndex) : undefined;
      if (clipIndex) {
        const prefix = `sec${String(clipIndex).padStart(2, '0')}`;
        const secFile = fs
          .readdirSync(workDir)
          .find((f) => f.startsWith(prefix) && !f.endsWith('.part') && !f.endsWith('.ytdl'));
        if (secFile) {
          const m = secFile.match(/^sec\d+_(\d+)_(\d+)/);
          const baseSec = m ? Number(m[1]) : Math.max(0, Math.floor((clip?.start || 3) - 3));
          return { videoPath: path.join(workDir, secFile), seekSec: 3, baseSec };
        }
      }
      const sourceMp4 = path.join(workDir, 'source.mp4');
      if (fs.existsSync(sourceMp4)) {
        return { videoPath: sourceMp4, seekSec: clip ? Math.max(0, clip.start + 3) : 5, baseSec: 0 };
      }
      const anySec = fs
        .readdirSync(workDir)
        .find((f) => f.startsWith('sec') && /\.(mp4|mkv|webm|mov)$/i.test(f));
      if (anySec) {
        const m = anySec.match(/^sec\d+_(\d+)_(\d+)/);
        return { videoPath: path.join(workDir, anySec), seekSec: 3, baseSec: m ? Number(m[1]) : 0 };
      }
    }
    return { videoPath: null, seekSec: 3, baseSec: 0 };
  }

  function mapToFileSeek(requestedSec: number | undefined, defaultSeek: number, baseSec: number): number {
    if (requestedSec === undefined || !Number.isFinite(requestedSec)) return Math.max(0, defaultSeek);
    if (baseSec > 0 && requestedSec >= Math.max(0, baseSec - 10)) {
      return Math.max(0.5, requestedSec - baseSec);
    }
    return Math.max(0, requestedSec);
  }

  app.get('/api/preview-frame', async (req: Request, res: Response) => {
    const rawPath = String(req.query.path || '').trim();
    const jobId = String(req.query.jobId || '').trim();
    const clipIndex = Number(req.query.clipIndex || 0) || undefined;
    const rawUrl = String(req.query.url || '').trim();
    const secParam = req.query.t !== undefined ? Math.max(0, Number(req.query.t || 0)) : undefined;

    let filePath = rawPath && fs.existsSync(rawPath) && fs.statSync(rawPath).isFile() ? rawPath : '';
    let sec = secParam ?? 5;
    let fallbackUrl = rawUrl;

    if (!filePath && jobId) {
      const job = jobStore.get(jobId);
      if (job) {
        const found = findVideoForJob(job, clipIndex);
        if (found.videoPath) {
          filePath = found.videoPath;
          sec = mapToFileSeek(secParam, found.seekSec, found.baseSec);
        } else if (job.sourceType === 'url' && !fallbackUrl) {
          fallbackUrl = job.sourceRef;
        }
      }
    }

    if (filePath) {
      const tries = Array.from(new Set([Math.round(sec * 10) / 10, 3, 0.5]));
      for (const trySec of tries) {
        const frameOut = path.join(
          WORKSPACE_DIR,
          `preview_${Buffer.from(filePath).toString('base64url').slice(0, 24)}_${Math.round(trySec * 10)}.jpg`
        );
        try {
          if (!fs.existsSync(frameOut)) {
            await execFileAsync(
              'ffmpeg',
              ['-y', '-v', 'error', '-ss', String(trySec), '-i', filePath, '-frames:v', '1', '-q:v', '4', frameOut],
              { timeout: 15_000 }
            );
          }
          if (fs.existsSync(frameOut) && fs.statSync(frameOut).size > 512) {
            res.sendFile(frameOut);
            return;
          }
        } catch {
          // try fallback offset
        }
      }
    }

    if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl) && !fallbackUrl.includes('sample-variety-rage')) {
      const seekKey = Math.max(0, Math.round(sec));
      const directFrameOut = path.join(
        WORKSPACE_DIR,
        `urlframe_${Buffer.from(fallbackUrl).toString('base64url').slice(0, 24)}_${seekKey}.jpg`
      );
      if (fs.existsSync(directFrameOut) && fs.statSync(directFrameOut).size > 512) {
        res.sendFile(directFrameOut);
        return;
      }

      const py = await resolvePythonCommand();
      const ytdlp = await resolveYtDlpExec(py);
      if (ytdlp) {
        // 1) Try grabbing a live video frame at requested seek timestamp via direct stream URL
        try {
          const urlRes = await execFileAsync(
            ytdlp.cmd,
            [...ytdlp.prefixArgs, '-f', 'b[height<=720]/bv*[height<=720]/b', '-g', fallbackUrl],
            { env: py ? buildPythonEnv(py) : process.env, timeout: 15_000 }
          );
          const streamUrl = urlRes.stdout.trim().split(/\r?\n/).find((u) => /^https?:\/\//i.test(u.trim()))?.trim();
          if (streamUrl) {
            await execFileAsync(
              'ffmpeg',
              ['-y', '-v', 'error', '-ss', String(seekKey), '-i', streamUrl, '-frames:v', '1', '-q:v', '4', directFrameOut],
              { timeout: 15_000 }
            );
            if (fs.existsSync(directFrameOut) && fs.statSync(directFrameOut).size > 512) {
              res.sendFile(directFrameOut);
              return;
            }
          }
        } catch {
          // fall back to stream thumbnail
        }

        // 2) Fallback: stream thumbnail via yt-dlp --get-thumbnail
        const thumbOut = path.join(
          WORKSPACE_DIR,
          `thumb_${Buffer.from(fallbackUrl).toString('base64url').slice(0, 24)}.jpg`
        );
        try {
          if (!fs.existsSync(thumbOut)) {
            const thumbRes = await execFileAsync(
              ytdlp.cmd,
              [...ytdlp.prefixArgs, '--get-thumbnail', fallbackUrl],
              { env: py ? buildPythonEnv(py) : process.env, timeout: 12_000 }
            );
            const thumbUrl = thumbRes.stdout.trim().split(/\r?\n/)[0]?.trim();
            if (thumbUrl && /^https?:\/\//i.test(thumbUrl)) {
              const imgResp = await fetch(thumbUrl);
              if (imgResp.ok) {
                const buf = Buffer.from(await imgResp.arrayBuffer());
                fs.writeFileSync(thumbOut, buf);
              }
            }
          }
          if (fs.existsSync(thumbOut) && fs.statSync(thumbOut).size > 512) {
            res.sendFile(thumbOut);
            return;
          }
        } catch {
          // fall through
        }
      }
    }

    res.status(404).json({ error: 'Preview frame unavailable for this source.' });
  });

  app.post('/api/detect-person', async (req: Request, res: Response) => {
    const body = req.body as {
      path?: string;
      jobId?: string;
      clipIndex?: number;
      t?: number;
    };
    let filePath = String(body.path || '').trim();
    const rawT = body.t !== undefined ? Math.max(0, Number(body.t)) : undefined;
    let detectSec = rawT ?? 3;

    if ((!filePath || !fs.existsSync(filePath)) && body.jobId) {
      const job = jobStore.get(body.jobId);
      if (job) {
        const found = findVideoForJob(job, body.clipIndex);
        if (found.videoPath) {
          filePath = found.videoPath;
          detectSec = mapToFileSeek(rawT, found.seekSec, found.baseSec);
        }
      }
    }

    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.status(404).json({
        error: 'Drop a local video or run a clip first so Auto-Find Person can scan a 16:9 frame.',
      });
      return;
    }

    const pythonCmd = await resolvePythonCommand();
    if (!pythonCmd) {
      res.status(503).json({ error: 'Python runtime unavailable for facecam detection.' });
      return;
    }
    try {
      const { stdout } = await execFileAsync(
        pythonCmd,
        ['-u', CLIPPER_SCRIPT, filePath, '--detect-person', '--detect-time', String(detectSec)],
        { cwd: ROOT_DIR, env: buildPythonEnv(pythonCmd), timeout: 25_000 }
      );
      const parsed = JSON.parse(stdout.trim());
      res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Facecam detection failed';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/storage', (_req: Request, res: Response) => {
    const up = dirStats(UPLOADS_DIR);
    const runs = dirStats(RUNS_DIR);
    const jobs = jobStore.list();
    res.json({
      totalBytes: up.bytes + runs.bytes,
      uploadsBytes: up.bytes,
      runsBytes: runs.bytes,
      jobCount: jobs.length,
      uploadCount: up.files,
    });
  });

  app.delete('/api/jobs/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const proc = activeProcesses.get(id);
    if (proc) {
      proc.kill('SIGTERM');
      activeProcesses.delete(id);
    }
    const { removed: target, jobs: remaining } = jobStore.remove(id);
    if (!target) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    try {
      if (target.outDir && target.outDir.startsWith(RUNS_DIR) && fs.existsSync(target.outDir)) {
        fs.rmSync(target.outDir, { recursive: true, force: true });
      }
      if (
        target.sourceType === 'upload' &&
        target.sourceRef.startsWith(UPLOADS_DIR) &&
        fs.existsSync(target.sourceRef) &&
        !remaining.some((j) => j.sourceRef === target.sourceRef)
      ) {
        fs.rmSync(target.sourceRef, { force: true });
      }
    } catch {
      // ignore fs cleanup race
    }
    res.json({ ok: true, jobs: remaining });
  });

  app.post('/api/storage/clean', (req: Request, res: Response) => {
    const mode = (req.body as { mode?: 'cache_only' | 'all_old' })?.mode || 'cache_only';
    let freedRuns = 0;

    if (mode === 'all_old') {
      const { removed, kept } = jobStore.clean((j) => j.status === 'running');
      for (const j of removed) {
        try {
          if (j.outDir && j.outDir.startsWith(RUNS_DIR) && fs.existsSync(j.outDir)) {
            fs.rmSync(j.outDir, { recursive: true, force: true });
            freedRuns += 1;
          }
        } catch {
          // ignore
        }
      }
      try {
        for (const f of fs.readdirSync(UPLOADS_DIR)) {
          const full = path.join(UPLOADS_DIR, f);
          if (!kept.some((j) => j.sourceRef === full)) {
            fs.rmSync(full, { force: true });
          }
        }
        for (const f of fs.readdirSync(WORKSPACE_DIR)) {
          if (f.startsWith('preview_') || f.startsWith('thumb_')) {
            fs.rmSync(path.join(WORKSPACE_DIR, f), { force: true });
          }
        }
      } catch {
        // ignore
      }
    } else {
      const jobs = jobStore.list();
      // cache_only: purge heavy work/raw audio/section caches and unused uploads while keeping rendered MP4s
      for (const j of jobs) {
        if (j.status === 'running') continue;
        const workDir = path.join(j.outDir, 'work');
        try {
          if (fs.existsSync(workDir)) {
            for (const f of fs.readdirSync(workDir)) {
              if (!f.endsWith('.json')) {
                fs.rmSync(path.join(workDir, f), { recursive: true, force: true });
                freedRuns += 1;
              }
            }
          }
        } catch {
          // ignore
        }
      }
      try {
        for (const f of fs.readdirSync(UPLOADS_DIR)) {
          const full = path.join(UPLOADS_DIR, f);
          if (!jobs.some((j) => j.status === 'running' && j.sourceRef === full)) {
            fs.rmSync(full, { force: true });
          }
        }
      } catch {
        // ignore
      }
    }

    const up = dirStats(UPLOADS_DIR);
    const runs = dirStats(RUNS_DIR);
    const currentJobs = jobStore.list();
    res.json({
      ok: true,
      freedItems: freedRuns,
      jobs: currentJobs,
      storage: {
        totalBytes: up.bytes + runs.bytes,
        uploadsBytes: up.bytes,
        runsBytes: runs.bytes,
        jobCount: currentJobs.length,
        uploadCount: up.files,
      },
    });
  });

  app.get('/api/jobs', (_req: Request, res: Response) => {
    res.json(jobStore.list());
  });

  app.post('/api/jobs/sample', (_req: Request, res: Response) => {
    const existing = jobStore.list().find((j) => j.status === 'sample');
    if (existing && existing.clips.some((c) => Boolean(c.brain))) {
      res.json(existing);
      return;
    }
    if (existing) {
      jobStore.remove(existing.id);
    }
    const sampleJob: ClipJob = {
      id: jobStore.nextRunId('sample'),
      sourceType: 'url',
      sourceLabel: 'Sample Variety Gaming VOD (Preview)',
      sourceRef: 'https://www.twitch.tv/videos/sample-variety-rage',
      platform: 'twitch_vod',
      campaignId: 'variety_gaming_rage',
      campaignName: 'Variety Gaming & Funny Rage',
      options: {
        top: 8,
        minScore: 7,
        minDur: 15,
        maxDur: 65,
        language: 'en',
        whisperBackend: 'auto',
        whisperModel: 'small',
        device: 'auto',
        encoder: 'auto',
        fps: 30,
        layout: 'split_cam',
        camCrop: DEFAULT_CAM_CROP,
        gameCrop: DEFAULT_GAME_CROP,
        splitRatio: 0.38,
        hookStyle: 'kinetic_banner',
        hookDuration: 2.8,
        zoomPunch: 'snap',
        zoomIntensity: 1.14,
        hookSfx: 'impact_boom',
        captionTemplate: 'hormozi_pop',
        captionPosition: 'middle',
        captionAccent: '#FFE600',
        wordsPerLine: 3,
        audioNormalize: true,
        creatorTag: '',
        watermarkStyle: 'off',
        watermarkText: '',
        watermarkOpacity: 0.25,
        watermarkSize: 'medium',
        musicMood: 'none',
        musicDb: -22,
        launchMode: false,
        noChat: false,
        fullDownload: false,
      },
      status: 'sample',
      stage: 'Preview workspace ready',
      progressPct: 100,
      outDir: path.join(RUNS_DIR, 'sample_preview'),
      logs: [
        '[0] Loaded Variety Gaming & Funny Rage preview batch.',
        '[6] 3 sample clip candidates ready for 9:16 Hook Studio & Split-Cam editing.',
      ],
      clips: SAMPLE_VARIETY_CLIPS,
      createdAt: new Date().toISOString(),
    };
    jobStore.prepend(sampleJob);
    res.json(sampleJob);
  });

  app.post('/api/jobs', async (req: Request, res: Response) => {
    const body = req.body as {
      sourceType?: 'upload' | 'url' | 'local_path';
      sourceLabel?: string;
      sourceRef?: string;
      campaignId?: string;
      options?: Partial<JobOptions>;
    };

    const sourceRef = String(body.sourceRef || '').trim();
    if (!sourceRef) {
      res.status(400).json({ error: 'Drop a video file or enter a stream URL first.' });
      return;
    }

    const campaigns = loadCampaigns();
    const campaign =
      campaigns.find((c) => c.id === body.campaignId) || campaigns[0] || DEFAULT_CAMPAIGNS[0];

    const detected = detectPlatformClient(sourceRef);
    const id = jobStore.nextRunId('run');
    const outDir = path.join(RUNS_DIR, id);
    fs.mkdirSync(outDir, { recursive: true });

    const opts: JobOptions = {
      top: Math.min(20, Math.max(1, Number(body.options?.top || 8))),
      minScore: Math.min(10, Math.max(1, Number(body.options?.minScore || campaign.minScore))),
      minDur: Math.max(8, Number(body.options?.minDur || campaign.minDur || 15)),
      maxDur: Math.min(180, Math.max(15, Number(body.options?.maxDur || campaign.maxDur || 65))),
      language: String(body.options?.language ?? 'en'),
      whisperBackend: body.options?.whisperBackend || 'auto',
      whisperModel: body.options?.whisperModel || 'small',
      device: body.options?.device || 'auto',
      encoder: body.options?.encoder || 'auto',
      fps: body.options?.fps === 60 ? 60 : 30,
      layout: body.options?.layout || campaign.layout,
      camCrop: clampCropRect(body.options?.camCrop || DEFAULT_CAM_CROP),
      gameCrop: clampCropRect(body.options?.gameCrop || DEFAULT_GAME_CROP),
      splitRatio: Math.min(0.55, Math.max(0.25, Number(body.options?.splitRatio || 0.38))),
      hookStyle: body.options?.hookStyle || campaign.hookStyle,
      hookDuration: Math.min(6, Math.max(1.2, Number(body.options?.hookDuration || 2.8))),
      zoomPunch: body.options?.zoomPunch || campaign.zoomPunch,
      zoomIntensity: Math.min(1.3, Math.max(1.04, Number(body.options?.zoomIntensity || 1.14))),
      hookSfx: body.options?.hookSfx || campaign.hookSfx,
      captionTemplate: body.options?.captionTemplate || campaign.captionTemplate || 'hormozi_pop',
      captionPosition: body.options?.captionPosition || campaign.captionPosition || 'bottom',
      captionAccent: body.options?.captionAccent || campaign.captionAccent || '#FFE600',
      wordsPerLine: body.options?.wordsPerLine === 2 || body.options?.wordsPerLine === 4 ? body.options.wordsPerLine : 3,
      audioNormalize: Boolean(body.options?.audioNormalize),
      creatorTag: String(body.options?.creatorTag || '').trim().slice(0, 40),
      watermarkStyle: body.options?.watermarkStyle || 'off',
      watermarkText: String(body.options?.watermarkText || '').trim().slice(0, 40),
      watermarkOpacity: Math.min(0.6, Math.max(0.1, Number(body.options?.watermarkOpacity ?? 0.25))),
      watermarkSize: body.options?.watermarkSize || 'medium',
      musicMood: body.options?.musicMood || 'none',
      musicDb: Math.min(-8, Math.max(-36, Number(body.options?.musicDb ?? -22))),
      launchMode: Boolean(body.options?.launchMode),
      noChat: Boolean(body.options?.noChat),
      fullDownload: Boolean(body.options?.fullDownload),
    };

    const campaignJsonPath = path.join(outDir, 'campaign.json');
    writeJsonSafe(campaignJsonPath, {
      name: campaign.name,
      guidance: campaign.guidance,
      extra_hype: campaign.extraHype,
      min_dur: opts.minDur,
      max_dur: opts.maxDur,
      min_score: opts.minScore,
      hook_style: opts.hookStyle,
      zoom_punch: opts.zoomPunch,
      hook_sfx: opts.hookSfx,
    });

    const job: ClipJob = {
      id,
      sourceType: body.sourceType || (detected.platform === 'local_file' ? 'local_path' : 'url'),
      sourceLabel: String(body.sourceLabel || sourceRef),
      sourceRef,
      platform: body.sourceType === 'upload' ? 'local_file' : detected.platform,
      campaignId: campaign.id,
      campaignName: campaign.name,
      options: opts,
      status: 'running',
      stage: 'Starting clipper.py',
      progressPct: 2,
      outDir,
      logs: [`Launching clipper.py (${campaign.name})...`],
      clips: [],
      createdAt: new Date().toISOString(),
    };

    const pythonCmd = await resolvePythonCommand();
    if (!pythonCmd) {
      job.status = 'failed';
      job.stage = 'Python not found';
      job.error = 'Python (.venv or system python) was not found in this environment.';
      job.logs.push(job.error);
      jobStore.prepend(job);
      res.status(201).json(job);
      return;
    }

    jobStore.prepend(job);

    try {
      fs.writeFileSync(path.join(outDir, 'logs.txt'), `${job.logs.join('\n')}\n`, 'utf-8');
    } catch {
      // ignore
    }

    const args = buildClipperArgs({
      scriptPath: CLIPPER_SCRIPT,
      sourceRef,
      outDir,
      campaign,
      campaignJsonPath,
      options: opts,
    });

    const child = spawn(pythonCmd, args, {
      cwd: ROOT_DIR,
      env: buildPythonEnv(pythonCmd),
      shell: false,
    });
    attachJobProcessHandlers(job.id, outDir, child);

    res.status(201).json(job);
  });

  app.post('/api/jobs/:id/resume', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existingJob = jobStore.get(id);
    if (!existingJob) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (existingJob.status === 'running') {
      res.status(409).json({ error: 'Job is already running.' });
      return;
    }
    const pythonCmd = await resolvePythonCommand();
    if (!pythonCmd) {
      res.status(503).json({ error: 'Python runtime not available to resume.' });
      return;
    }
    const campaigns = loadCampaigns();
    const campaign = campaigns.find((c) => c.id === existingJob.campaignId) || DEFAULT_CAMPAIGNS[0];
    const campaignJsonPath = path.join(existingJob.outDir, 'campaign.json');

    const job = jobStore.update(id, (cur) => ({
      ...cur,
      status: 'running',
      stage: 'Resuming from cached clips & backups',
      progressPct: 55,
      error: undefined,
      logs: [...cur.logs, 'Resuming job from cached workspace...'].slice(-300),
    }));
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    const args = buildClipperArgs({
      scriptPath: CLIPPER_SCRIPT,
      sourceRef: job.sourceRef,
      outDir: job.outDir,
      campaign,
      campaignJsonPath: fs.existsSync(campaignJsonPath) ? campaignJsonPath : undefined,
      options: job.options,
      resumeRender: true,
    });
    const child = spawn(pythonCmd, args, {
      cwd: ROOT_DIR,
      env: buildPythonEnv(pythonCmd),
      shell: false,
    });
    attachJobProcessHandlers(job.id, job.outDir, child);
    res.json(job);
  });

  app.post('/api/jobs/:id/cancel', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const proc = activeProcesses.get(id);
    if (proc) {
      proc.kill('SIGTERM');
      activeProcesses.delete(id);
    }
    const target = jobStore.update(id, (cur) => ({
      ...cur,
      status: 'cancelled',
      stage: 'Cancelled by user',
      logs: [...cur.logs, 'Run cancelled by user.'].slice(-300),
    }));
    if (!target) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    broadcastJobEvent(target, { type: 'done', job: target });
    res.json(target);
  });

  app.get('/api/jobs/:id/events', (req: Request, res: Response) => {
    const id = String(req.params.id);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const set = sseClients.get(id) || new Set<Response>();
    set.add(res);
    sseClients.set(id, set);

    const job = jobStore.get(id);
    if (job) {
      res.write(`data: ${JSON.stringify({ type: 'init', job })}\n\n`);
    }

    req.on('close', () => {
      set.delete(res);
      if (set.size === 0) sseClients.delete(id);
    });
  });

  app.get('/api/jobs/:id/logs', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const safeStem = id.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const diskLogs = path.join(job.outDir, 'logs.txt');
    let bodyText = '';
    if (fs.existsSync(diskLogs)) {
      try {
        bodyText = fs.readFileSync(diskLogs, 'utf-8');
      } catch {
        bodyText = '';
      }
    }
    if (!bodyText.trim()) {
      bodyText = (job.logs || []).join('\n') + (job.error ? `\n\nERROR: ${job.error}\n` : '\n');
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="clipforge_${safeStem}_logs.txt"`);
    res.send(bodyText);
  });

  app.post('/api/jobs/:id/clips/:index/rerender', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const clipIndex = Number(req.params.index);
    const body = req.body as Partial<ClipCandidate>;

    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const clipPos = job.clips.findIndex((c) => c.index === clipIndex);
    if (clipPos < 0) {
      res.status(404).json({ error: 'Clip not found.' });
      return;
    }

    const prevClip = { ...job.clips[clipPos] };
    const updatedClip: ClipCandidate = {
      ...prevClip,
      start: body.start !== undefined ? Number(body.start) : prevClip.start,
      end: body.end !== undefined ? Number(body.end) : prevClip.end,
      hook_text: body.hook_text !== undefined ? String(body.hook_text) : prevClip.hook_text,
      headline: body.headline !== undefined ? String(body.headline) : (prevClip.headline || ''),
      payoff_text: body.payoff_text !== undefined ? String(body.payoff_text) : (prevClip.payoff_text || ''),
      hook_style: body.hook_style || prevClip.hook_style,
      zoom_punch: body.zoom_punch || prevClip.zoom_punch,
      hook_sfx: body.hook_sfx || prevClip.hook_sfx,
      layout: body.layout || prevClip.layout,
      caption_template: body.caption_template || prevClip.caption_template || 'hormozi_pop',
      caption_position: body.caption_position || prevClip.caption_position || 'bottom',
      caption_accent: body.caption_accent || prevClip.caption_accent || '#FFE600',
      words_per_line: body.words_per_line !== undefined ? Number(body.words_per_line) : (prevClip.words_per_line || 3),
      hook_duration: body.hook_duration !== undefined ? Number(body.hook_duration) : (prevClip.hook_duration || 2.8),
      zoom_intensity: body.zoom_intensity !== undefined ? Number(body.zoom_intensity) : (prevClip.zoom_intensity || 1.14),
      cam_crop: body.cam_crop ? clampCropRect(body.cam_crop) : (prevClip.cam_crop || DEFAULT_CAM_CROP),
      game_crop: body.game_crop ? clampCropRect(body.game_crop) : (prevClip.game_crop || DEFAULT_GAME_CROP),
      split_ratio: body.split_ratio !== undefined ? Number(body.split_ratio) : (prevClip.split_ratio || 0.38),
      audio_normalize: body.audio_normalize !== undefined ? Boolean(body.audio_normalize) : prevClip.audio_normalize,
      creator_tag: body.creator_tag !== undefined ? String(body.creator_tag) : (prevClip.creator_tag || ''),
      watermark_style: body.watermark_style || prevClip.watermark_style || 'off',
      watermark_text: body.watermark_text !== undefined ? String(body.watermark_text) : (prevClip.watermark_text || ''),
      watermark_opacity: body.watermark_opacity !== undefined ? Number(body.watermark_opacity) : (prevClip.watermark_opacity ?? 0.25),
      watermark_size: body.watermark_size || prevClip.watermark_size || 'medium',
      music_mood: body.music_mood || prevClip.music_mood || 'none',
      music_db: body.music_db !== undefined ? Number(body.music_db) : (prevClip.music_db ?? -22),
      payoff_t: body.payoff_t !== undefined ? Number(body.payoff_t) : prevClip.payoff_t,
    };

    if (job.status === 'sample') {
      fs.mkdirSync(job.outDir, { recursive: true });
      const bakFile = path.join(job.outDir, `sample_bak_${clipIndex}.json`);
      writeJsonSafe(bakFile, prevClip);
      updatedClip.backup_file = path.basename(bakFile);
      const updatedJob = jobStore.update(id, (cur) => ({
        ...cur,
        clips: cur.clips.map((c) => (c.index === clipIndex ? updatedClip : c)),
      }));
      res.json({
        job: updatedJob,
        clip: updatedClip,
        note: 'Preview updated & previous state cached in backup.',
      });
      return;
    }

    const pythonCmd = await resolvePythonCommand();
    if (!pythonCmd) {
      res.status(503).json({ error: 'Python runtime not available for re-render.' });
      return;
    }

    const overridesPath = path.join(job.outDir, `override_${clipIndex}.json`);
    writeJsonSafe(overridesPath, updatedClip);

    try {
      await execFileAsync(
        pythonCmd,
        [
          '-u',
          CLIPPER_SCRIPT,
          '--out',
          job.outDir,
          '--rerender-clip',
          String(clipIndex),
          '--clip-overrides',
          overridesPath,
          '--encoder',
          job.options.encoder,
        ],
        { cwd: ROOT_DIR, env: buildPythonEnv(pythonCmd), timeout: 180_000 }
      );
      const rev = Date.now();
      const hydrated = hydrateClipsFromDisk(job.outDir).map((c) =>
        c.index === clipIndex ? { ...c, render_rev: rev } : c
      );
      const updatedJob = jobStore.update(id, (cur) => ({
        ...cur,
        clips: hydrated.length > 0 ? hydrated : cur.clips.map((c) => (c.index === clipIndex ? updatedClip : c)),
      }));
      res.json({
        job: updatedJob,
        clip: updatedJob?.clips.find((c) => c.index === clipIndex) || updatedClip,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Re-render failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/jobs/:id/clips/:index/restore', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const clipIndex = Number(req.params.index);
    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const clipPos = job.clips.findIndex((c) => c.index === clipIndex);
    if (clipPos < 0) {
      res.status(404).json({ error: 'Clip not found.' });
      return;
    }

    if (job.status === 'sample') {
      const bakFile = path.join(job.outDir, `sample_bak_${clipIndex}.json`);
      if (!fs.existsSync(bakFile)) {
        res.status(404).json({ error: 'No cached backup state for this sample clip yet.' });
        return;
      }
      const prev = readJsonSafe<ClipCandidate | null>(bakFile, null);
      if (!prev) {
        res.status(500).json({ error: 'Sample backup unreadable.' });
        return;
      }
      const current = job.clips[clipPos];
      writeJsonSafe(bakFile, current);
      const restoredClip = { ...prev, backup_file: path.basename(bakFile) };
      const updatedJob = jobStore.update(id, (cur) => ({
        ...cur,
        clips: cur.clips.map((c) => (c.index === clipIndex ? restoredClip : c)),
      }));
      res.json({ job: updatedJob, clip: restoredClip, note: `Restored previous settings for clip #${clipIndex}.` });
      return;
    }

    const pythonCmd = await resolvePythonCommand();
    if (!pythonCmd) {
      res.status(503).json({ error: 'Python runtime not available to restore backup.' });
      return;
    }
    try {
      await execFileAsync(
        pythonCmd,
        ['-u', CLIPPER_SCRIPT, '--out', job.outDir, '--restore-backup', String(clipIndex)],
        { cwd: ROOT_DIR, env: buildPythonEnv(pythonCmd), timeout: 60_000 }
      );
      const rev = Date.now();
      const hydrated = hydrateClipsFromDisk(job.outDir).map((c) =>
        c.index === clipIndex ? { ...c, render_rev: rev } : c
      );
      const updatedJob = jobStore.update(id, (cur) => ({
        ...cur,
        clips: hydrated.length > 0 ? hydrated : cur.clips,
      }));
      res.json({
        job: updatedJob,
        clip: updatedJob?.clips.find((c) => c.index === clipIndex),
        note: `Restored prior rendered backup for clip #${clipIndex}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore backup failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/jobs/:id/clips/:index/review', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const clipIndex = Number(req.params.index);
    const rawStatus = String((req.body as { status?: string })?.status || '').toLowerCase();
    if (!['pending', 'approved', 'rejected'].includes(rawStatus)) {
      res.status(400).json({ error: 'Review status must be pending, approved, or rejected.' });
      return;
    }
    const status = rawStatus as ReviewStatus;
    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (!job.clips.some((c) => c.index === clipIndex)) {
      res.status(404).json({ error: 'Clip not found.' });
      return;
    }
    const updatedJob = jobStore.update(id, (cur) => ({
      ...cur,
      clips: cur.clips.map((c) => (c.index === clipIndex ? { ...c, review_status: status } : c)),
    }));
    const clipsPath = path.join(job.outDir, 'clips.json');
    if (fs.existsSync(clipsPath)) {
      const diskClips = readJsonSafe<ClipCandidate[]>(clipsPath, []);
      if (diskClips.length > 0) {
        writeJsonSafe(
          clipsPath,
          diskClips.map((c) => (c.index === clipIndex ? { ...c, review_status: status } : c))
        );
      }
    }
    res.json({
      job: updatedJob,
      clip: updatedJob?.clips.find((c) => c.index === clipIndex),
    });
  });

  app.get('/api/jobs/:id/clips/:index/caption.txt', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const clipIndex = Number(req.params.index);
    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const clip = job.clips.find((c) => c.index === clipIndex);
    if (!clip) {
      res.status(404).json({ error: 'Clip not found.' });
      return;
    }
    const pack = formatSocialCaptionPack(clip);
    const slug = (clip.title || `clip_${clipIndex}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || `clip_${clipIndex}`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="clip${String(clipIndex).padStart(2, '0')}_${slug}_seo.txt"`);
    res.send(pack.fullTxt);
  });

  app.get('/api/jobs/:id/media/:filename', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const safeName = path.basename(String(req.params.filename));
    const job = jobStore.get(id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const filePath = path.resolve(job.outDir, safeName);
    if (!filePath.startsWith(path.resolve(job.outDir)) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Rendered clip file not found.' });
      return;
    }
    if (req.query.download === '1') {
      res.download(filePath, safeName);
      return;
    }
    res.sendFile(filePath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClipForge local studio running on http://localhost:${PORT}`);
  });

  const flushAndExit = () => {
    jobStore.flushNow();
    process.exit(0);
  };
  process.once('SIGINT', flushAndExit);
  process.once('SIGTERM', flushAndExit);
}

startServer();
