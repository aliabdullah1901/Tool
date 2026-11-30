import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type {
  AssetsManifest,
  DirectorPreset,
  DirectorTimeline,
  DirectorWorkspaceState,
  GpuProbeSummary,
  StyleProfile,
} from '../shared/directorTypes';

const execFileAsync = promisify(execFile);

interface DirectorRouterDeps {
  rootDir: string;
  resolvePythonCommand: () => Promise<string | null>;
  buildPythonEnv: (pythonCmd: string) => NodeJS.ProcessEnv;
}

const VALID_BUCKETS = new Set(['raw', 'references', 'memes', 'sfx']);

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function listFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  return fs
    .readdirSync(dirPath)
    .filter((f) => !f.startsWith('.') && fs.statSync(path.join(dirPath, f)).isFile())
    .sort();
}

function parseStyleFromMarkdown(md: string): StyleProfile | null {
  const m = md.match(/<!--\s*STYLE_JSON_START\s*([\s\S]*?)\s*STYLE_JSON_END\s*-->/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as StyleProfile;
  } catch {
    return null;
  }
}

export function createDirectorRouter(deps: DirectorRouterDeps): Router {
  const router = Router();
  const dirs = {
    raw: path.join(deps.rootDir, 'raw'),
    references: path.join(deps.rootDir, 'references'),
    memes: path.join(deps.rootDir, 'memes'),
    sfx: path.join(deps.rootDir, 'sfx'),
    exports: path.join(deps.rootDir, 'exports'),
    presets: path.join(deps.rootDir, 'presets'),
  };
  for (const d of Object.values(dirs)) {
    fs.mkdirSync(d, { recursive: true });
  }

  const directorScript = path.join(deps.rootDir, 'director.py');

  async function runDirector(args: string[]): Promise<unknown> {
    const py = await deps.resolvePythonCommand();
    if (!py) {
      throw new Error('Python runtime not found on PATH or .venv.');
    }
    const { stdout } = await execFileAsync(py, [directorScript, ...args], {
      cwd: deps.rootDir,
      env: deps.buildPythonEnv(py),
      maxBuffer: 10 * 1024 * 1024,
      timeout: 240_000,
    });
    const lines = stdout
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim().startsWith('{'));
    const lastJson = lines[lines.length - 1] || stdout.trim();
    return JSON.parse(lastJson);
  }

  const uploadStorage = multer.diskStorage({
    destination: (req, _file, cb) => {
      const bucket = String(req.params.bucket || '');
      if (!VALID_BUCKETS.has(bucket)) {
        cb(new Error('Invalid folder bucket'), dirs.raw);
        return;
      }
      cb(null, dirs[bucket as keyof typeof dirs]);
    },
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]+/g, '_');
      cb(null, safe || `asset_${Date.now()}.bin`);
    },
  });
  const upload = multer({ storage: uploadStorage, limits: { fileSize: 2 * 1024 * 1024 * 1024 } });

  async function loadWorkspaceState(includeProbe = false): Promise<DirectorWorkspaceState> {
    const stylePath = path.join(deps.rootDir, 'STYLE.md');
    const styleMarkdown = fs.existsSync(stylePath) ? fs.readFileSync(stylePath, 'utf-8') : '';
    const styleProfile = styleMarkdown ? parseStyleFromMarkdown(styleMarkdown) : null;
    const manifest = readJson<AssetsManifest>(path.join(deps.rootDir, 'assets_manifest.json'), {
      generated_at: '',
      memes: [],
      sfx: [],
    });

    const projects: DirectorTimeline[] = [];
    if (fs.existsSync(dirs.exports)) {
      for (const entry of fs.readdirSync(dirs.exports)) {
        const tlPath = path.join(dirs.exports, entry, 'timeline.json');
        if (fs.existsSync(tlPath)) {
          const tl = readJson<DirectorTimeline | null>(tlPath, null);
          if (tl) projects.push(tl);
        }
      }
      projects.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    }

    const presets: DirectorPreset[] = [];
    if (fs.existsSync(dirs.presets)) {
      for (const entry of fs.readdirSync(dirs.presets)) {
        if (!entry.endsWith('.json')) continue;
        const p = readJson<DirectorPreset | null>(path.join(dirs.presets, entry), null);
        if (p) presets.push(p);
      }
      presets.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    }

    let gpuProbe: GpuProbeSummary | null = projects[0]?.gpu_probe || null;
    if (includeProbe || !gpuProbe) {
      try {
        gpuProbe = (await runDirector(['probe-gpu'])) as GpuProbeSummary;
      } catch {
        gpuProbe = null;
      }
    }

    return {
      rawFiles: listFiles(dirs.raw),
      referenceFiles: listFiles(dirs.references),
      memeFiles: listFiles(dirs.memes),
      sfxFiles: listFiles(dirs.sfx),
      styleMarkdown,
      styleProfile,
      manifest,
      projects,
      presets,
      gpuProbe,
    };
  }

  router.get('/workspace', async (req: Request, res: Response) => {
    try {
      const state = await loadWorkspaceState(req.query.probe === '1');
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workspace read failed' });
    }
  });

  router.post('/seed-demo', async (_req: Request, res: Response) => {
    try {
      await runDirector(['seed-demo']);
      const state = await loadWorkspaceState(true);
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Seed demo failed' });
    }
  });

  router.post('/upload/:bucket', upload.single('file'), async (req: Request, res: Response) => {
    const bucket = String(req.params.bucket || '');
    if (!VALID_BUCKETS.has(bucket) || !req.file) {
      res.status(400).json({ error: 'Invalid folder bucket or missing file.' });
      return;
    }
    try {
      if (bucket === 'memes' || bucket === 'sfx') {
        await runDirector(['scan-assets']);
      } else if (bucket === 'references') {
        await runDirector(['analyze-references']);
      }
      const state = await loadWorkspaceState(false);
      res.json({ uploaded: req.file.filename, bucket, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Upload indexing failed' });
    }
  });

  router.post('/analyze-references', async (req: Request, res: Response) => {
    try {
      const url = String((req.body as { url?: string })?.url || '').trim();
      const args = ['analyze-references'];
      if (url) args.push('--url', url);
      await runDirector(args);
      const state = await loadWorkspaceState(false);
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Reference analysis failed' });
    }
  });

  router.post('/style', (req: Request, res: Response) => {
    const markdown = String((req.body as { markdown?: string })?.markdown || '');
    if (!markdown.trim()) {
      res.status(400).json({ error: 'Style markdown cannot be empty.' });
      return;
    }
    fs.writeFileSync(path.join(deps.rootDir, 'STYLE.md'), markdown, 'utf-8');
    res.json({ ok: true, styleMarkdown: markdown, styleProfile: parseStyleFromMarkdown(markdown) });
  });

  router.post('/scan-assets', async (_req: Request, res: Response) => {
    try {
      await runDirector(['scan-assets']);
      const state = await loadWorkspaceState(false);
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Asset scan failed' });
    }
  });

  router.post('/timeline', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      rawFilename?: string;
      prompt?: string;
      fps?: number;
      gpuPolicy?: 'prefer_gpu' | 'require_gpu';
      presetId?: string;
    };
    const rawFile = path.basename(String(body.rawFilename || ''));
    if (!rawFile || !fs.existsSync(path.join(dirs.raw, rawFile))) {
      res.status(400).json({ error: 'Select a video inside raw/ first.' });
      return;
    }
    try {
      const args = [
        'timeline',
        '--raw',
        path.join(dirs.raw, rawFile),
        '--prompt',
        String(body.prompt || ''),
        '--fps',
        String(body.fps === 30 ? 30 : 60),
        '--gpu-policy',
        body.gpuPolicy === 'require_gpu' ? 'require_gpu' : 'prefer_gpu',
      ];
      if (body.presetId) {
        const pFile = path.join(dirs.presets, `${path.basename(body.presetId)}.json`);
        if (fs.existsSync(pFile)) args.push('--preset', pFile);
      }
      const timeline = (await runDirector(args)) as DirectorTimeline;
      const state = await loadWorkspaceState(false);
      res.json({ timeline, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Timeline generation failed' });
    }
  });

  router.post('/projects/:id/revise', async (req: Request, res: Response) => {
    const projId = path.basename(String(req.params.id || ''));
    const tlPath = path.join(dirs.exports, projId, 'timeline.json');
    if (!fs.existsSync(tlPath)) {
      res.status(404).json({ error: 'Project timeline not found.' });
      return;
    }
    const prompt = String((req.body as { prompt?: string })?.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Enter a revision instruction.' });
      return;
    }
    try {
      const timeline = (await runDirector(['revise', '--timeline', tlPath, '--prompt', prompt])) as DirectorTimeline;
      const state = await loadWorkspaceState(false);
      res.json({ timeline, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Timeline revision failed' });
    }
  });

  router.post('/projects/:id/render', async (req: Request, res: Response) => {
    const projId = path.basename(String(req.params.id || ''));
    const tlPath = path.join(dirs.exports, projId, 'timeline.json');
    if (!fs.existsSync(tlPath)) {
      res.status(404).json({ error: 'Project timeline not found.' });
      return;
    }
    const body = (req.body || {}) as { fps?: number; gpuPolicy?: 'prefer_gpu' | 'require_gpu' };
    try {
      const result = (await runDirector([
        'render',
        '--timeline',
        tlPath,
        '--fps',
        String(body.fps === 30 ? 30 : 60),
        '--gpu-policy',
        body.gpuPolicy === 'require_gpu' ? 'require_gpu' : 'prefer_gpu',
      ])) as { output_mp4: string; encoder: string; fps: number; size_bytes: number; timeline: DirectorTimeline };
      const state = await loadWorkspaceState(false);
      res.json({ result, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '60fps MP4 export failed' });
    }
  });

  router.post('/projects/:id/preset', async (req: Request, res: Response) => {
    const projId = path.basename(String(req.params.id || ''));
    const projDir = path.join(dirs.exports, projId);
    if (!fs.existsSync(path.join(projDir, 'timeline.json'))) {
      res.status(404).json({ error: 'Project timeline not found.' });
      return;
    }
    const name = String((req.body as { name?: string })?.name || '').trim() || `Preset_${projId.slice(-6)}`;
    try {
      const saved = await runDirector(['save-preset', '--project-dir', projDir, '--name', name]);
      const state = await loadWorkspaceState(false);
      res.json({ saved, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Preset save failed' });
    }
  });

  // Safe file serving for preview frames, memes, sfx, raw videos & final exports
  router.get('/media/project/:id/frame/:filename', (req: Request, res: Response) => {
    const projId = path.basename(String(req.params.id || ''));
    const safeName = path.basename(String(req.params.filename || ''));
    const p = path.resolve(dirs.exports, projId, 'frames', safeName);
    if (!p.startsWith(path.resolve(dirs.exports)) || !fs.existsSync(p)) {
      res.status(404).json({ error: 'Preview frame not found.' });
      return;
    }
    res.sendFile(p);
  });

  router.get('/media/project/:id/export', (req: Request, res: Response) => {
    const projId = path.basename(String(req.params.id || ''));
    const tlPath = path.join(dirs.exports, projId, 'timeline.json');
    const tl = readJson<DirectorTimeline | null>(tlPath, null);
    if (!tl?.rendered_mp4 || !fs.existsSync(tl.rendered_mp4)) {
      res.status(404).json({ error: 'Rendered export MP4 not found.' });
      return;
    }
    const resolved = path.resolve(tl.rendered_mp4);
    if (!resolved.startsWith(path.resolve(dirs.exports))) {
      res.status(403).json({ error: 'Invalid export path.' });
      return;
    }
    if (req.query.download === '1') {
      res.download(resolved, path.basename(resolved));
      return;
    }
    res.sendFile(resolved);
  });

  router.get('/media/bucket/:bucket/:filename', (req: Request, res: Response) => {
    const bucket = String(req.params.bucket || '');
    if (!VALID_BUCKETS.has(bucket)) {
      res.status(400).json({ error: 'Invalid asset bucket.' });
      return;
    }
    const safeName = path.basename(String(req.params.filename || ''));
    const targetDir = path.resolve(dirs[bucket as keyof typeof dirs]);
    const filePath = path.resolve(targetDir, safeName);
    if (!filePath.startsWith(targetDir) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.sendFile(filePath);
  });

  return router;
}
