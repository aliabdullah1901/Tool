import fs from 'node:fs';
import path from 'node:path';
import type { ClipJob } from '../shared/types';

export interface JobStoreOptions {
  filePath: string;
  backupPath?: string;
  maxJobs?: number;
  flushDelayMs?: number;
}

function readJsonArraySafe(filePath: string): { ok: boolean; data: ClipJob[] } {
  try {
    if (!fs.existsSync(filePath)) return { ok: false, data: [] };
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) return { ok: false, data: [] };
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return { ok: false, data: [] };
    return { ok: true, data: parsed as ClipJob[] };
  } catch {
    return { ok: false, data: [] };
  }
}

function writeAtomicJson(filePath: string, data: unknown, backupPath?: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

  try {
    fs.writeFileSync(tmpPath, payload, 'utf-8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows / OneDrive may transiently lock destination during rename; fall back cleanly
      fs.writeFileSync(filePath, payload, 'utf-8');
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    }
    if (backupPath) {
      try {
        fs.writeFileSync(backupPath, payload, 'utf-8');
      } catch {
        // best-effort backup
      }
    }
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

export class JobStore {
  private readonly filePath: string;
  private readonly backupPath: string;
  private readonly maxJobs: number;
  private readonly flushDelayMs: number;
  private jobs: ClipJob[];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(options: JobStoreOptions) {
    this.filePath = options.filePath;
    this.backupPath = options.backupPath || `${options.filePath}.bak`;
    this.maxJobs = options.maxJobs ?? 100;
    this.flushDelayMs = options.flushDelayMs ?? 120;
    this.jobs = this.loadInitial();
  }

  private loadInitial(): ClipJob[] {
    const primary = readJsonArraySafe(this.filePath);
    if (primary.ok) {
      return primary.data.slice(0, this.maxJobs);
    }
    const backup = readJsonArraySafe(this.backupPath);
    if (backup.ok && backup.data.length > 0) {
      const recovered = backup.data.slice(0, this.maxJobs);
      writeAtomicJson(this.filePath, recovered);
      return recovered;
    }
    return [];
  }

  public nextRunId(prefix = 'run'): string {
    this.seq += 1;
    return `${prefix}_${Date.now()}_${this.seq}`;
  }

  public list(): ClipJob[] {
    return [...this.jobs];
  }

  public get(id: string): ClipJob | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  public flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    writeAtomicJson(this.filePath, this.jobs, this.backupPath);
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      writeAtomicJson(this.filePath, this.jobs, this.backupPath);
    }, this.flushDelayMs);
  }

  public replaceAll(nextJobs: ClipJob[]): ClipJob[] {
    this.jobs = nextJobs.slice(0, this.maxJobs);
    this.flushNow();
    return this.list();
  }

  public prepend(job: ClipJob): ClipJob[] {
    const withoutDup = this.jobs.filter((j) => j.id !== job.id);
    this.jobs = [job, ...withoutDup].slice(0, this.maxJobs);
    this.flushNow();
    return this.list();
  }

  public update(
    id: string,
    updater: (job: ClipJob) => ClipJob | void,
    options: { immediate?: boolean } = { immediate: true }
  ): ClipJob | undefined {
    const idx = this.jobs.findIndex((j) => j.id === id);
    if (idx < 0) return undefined;
    const current = this.jobs[idx];
    const result = updater(current);
    const updated = result ? result : current;
    this.jobs[idx] = updated;
    if (options.immediate === false) {
      this.scheduleFlush();
    } else {
      this.flushNow();
    }
    return updated;
  }

  public remove(id: string): { removed?: ClipJob; jobs: ClipJob[] } {
    const removed = this.jobs.find((j) => j.id === id);
    if (!removed) return { jobs: this.list() };
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.flushNow();
    return { removed, jobs: this.list() };
  }

  public clean(keepPredicate: (job: ClipJob) => boolean): {
    removed: ClipJob[];
    kept: ClipJob[];
  } {
    const kept: ClipJob[] = [];
    const removed: ClipJob[] = [];
    for (const j of this.jobs) {
      if (keepPredicate(j)) kept.push(j);
      else removed.push(j);
    }
    this.jobs = kept;
    this.flushNow();
    return { removed, kept: this.list() };
  }
}
