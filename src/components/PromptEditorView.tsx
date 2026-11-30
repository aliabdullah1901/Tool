import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  FolderOpen,
  Layers,
  Play,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  DirectorTimeline,
  DirectorWorkspaceState,
} from '../shared/directorTypes';
import {
  buildPresetOneCommand,
  computeTrackSpanPct,
  formatTimecodeShort,
  QUICK_REVISION_PROMPTS,
  summarizeDirectorTimeline,
} from '../utils/directorTimeline';

export const PromptEditorView: React.FC = () => {
  const [workspace, setWorkspace] = useState<DirectorWorkspaceState | null>(null);
  const [selectedRaw, setSelectedRaw] = useState<string>('');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [refUrl, setRefUrl] = useState('');
  const [promptInput, setPromptInput] = useState(
    'Hook "WHY HE FROZE MID RUN", strip dead air over 0.4s, track speaker 9:16, punch-in zooms, cyan captions, add green-screen reaction meme'
  );
  const [revisionInput, setRevisionInput] = useState('');
  const [fps, setFps] = useState<60 | 30>(60);
  const [gpuPolicy, setGpuPolicy] = useState<'prefer_gpu' | 'require_gpu'>('prefer_gpu');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [presetNameInput, setPresetNameInput] = useState('');
  const [stageView, setStageView] = useState<'frames' | 'video' | 'json'>('frames');
  const [showStyleDrawer, setShowStyleDrawer] = useState(false);
  const [styleDraft, setStyleDraft] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState<number>(() => Date.now());

  const rawUploadRef = useRef<HTMLInputElement | null>(null);
  const memeUploadRef = useRef<HTMLInputElement | null>(null);
  const sfxUploadRef = useRef<HTMLInputElement | null>(null);

  const applyWorkspace = (data: DirectorWorkspaceState, focusProjectId?: string) => {
    setWorkspace(data);
    setStyleDraft(data.styleMarkdown || '');
    if (!selectedRaw && data.rawFiles.length > 0) {
      setSelectedRaw(data.rawFiles[0]);
    } else if (selectedRaw && !data.rawFiles.includes(selectedRaw)) {
      setSelectedRaw(data.rawFiles[0] || '');
    }
    if (focusProjectId) {
      setSelectedProjectId(focusProjectId);
    } else if (!selectedProjectId && data.projects.length > 0) {
      setSelectedProjectId(data.projects[0].project_id);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/director/workspace?probe=1');
        if (res.ok) {
          applyWorkspace((await res.json()) as DirectorWorkspaceState);
        }
      } catch {
        setErrorMsg('Could not load Prompt Editor workspace.');
      }
    })();
  }, []);

  const activeProject: DirectorTimeline | null = useMemo(() => {
    if (!workspace?.projects.length) return null;
    if (selectedProjectId) {
      const hit = workspace.projects.find((p) => p.project_id === selectedProjectId);
      if (hit) return hit;
    }
    return workspace.projects[0] || null;
  }, [workspace, selectedProjectId]);

  const summary = useMemo(() => summarizeDirectorTimeline(activeProject), [activeProject]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusyAction(label);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await fn();
      setCacheBust(Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `${label} failed.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedDemo = () =>
    void runAction('Seeding workspace...', async () => {
      const res = await fetch('/api/director/seed-demo', { method: 'POST' });
      const data = (await res.json()) as DirectorWorkspaceState & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Demo workspace creation failed');
      applyWorkspace(data);
      if (data.rawFiles.length > 0) setSelectedRaw(data.rawFiles[0]);
      setNoticeMsg('Sample raw clip, reference video, green-screen meme, SFX, STYLE.md, and manifest ready.');
    });

  const handleBucketUpload = (bucket: 'raw' | 'references' | 'memes' | 'sfx', file: File) =>
    void runAction(`Uploading ${file.name}...`, async () => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/director/upload/${bucket}`, { method: 'POST', body: form });
      const data = (await res.json()) as { uploaded?: string; state?: DirectorWorkspaceState; error?: string };
      if (!res.ok || !data.state) throw new Error(data.error || 'Upload failed');
      applyWorkspace(data.state);
      if (bucket === 'raw' && data.uploaded) setSelectedRaw(data.uploaded);
      setNoticeMsg(`Uploaded ${file.name} to ${bucket}/. Index refreshed.`);
    });

  const handleAnalyzeReferences = () =>
    void runAction('Analyzing references...', async () => {
      const res = await fetch('/api/director/analyze-references', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: refUrl.trim() }),
      });
      const data = (await res.json()) as DirectorWorkspaceState & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Reference analysis failed');
      applyWorkspace(data);
      setRefUrl('');
      setNoticeMsg('Updated STYLE.md from references/.');
    });

  const handleSaveStyleMd = () =>
    void runAction('Saving STYLE.md...', async () => {
      const res = await fetch('/api/director/style', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: styleDraft }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save STYLE.md');
      setWorkspace((prev) => (prev ? { ...prev, styleMarkdown: styleDraft } : prev));
      setNoticeMsg('Saved edits to STYLE.md.');
    });

  const handleScanAssets = () =>
    void runAction('Scanning memes & sfx...', async () => {
      const res = await fetch('/api/director/scan-assets', { method: 'POST' });
      const data = (await res.json()) as DirectorWorkspaceState & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Asset scan failed');
      applyWorkspace(data);
      setNoticeMsg(`Scanned ${data.manifest.memes.length} memes and ${data.manifest.sfx.length} SFX.`);
    });

  const handleBuildTimeline = () => {
    if (!selectedRaw) {
      setErrorMsg('Select or upload a video in raw/ first (or click Seed Demo Workspace).');
      return;
    }
    void runAction('Building timeline + preview frames...', async () => {
      const res = await fetch('/api/director/timeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawFilename: selectedRaw,
          prompt: promptInput,
          fps,
          gpuPolicy,
          presetId: selectedPresetId || undefined,
        }),
      });
      const data = (await res.json()) as {
        timeline?: DirectorTimeline;
        state?: DirectorWorkspaceState;
        error?: string;
      };
      if (!res.ok || !data.timeline || !data.state) {
        throw new Error(data.error || 'Timeline build failed');
      }
      applyWorkspace(data.state, data.timeline.project_id);
      setStageView('frames');
      setNoticeMsg(
        `Built timeline.json (${data.timeline.stats.cut_count} cuts, -${data.timeline.stats.dead_air_removed_s}s dead air) & ${data.timeline.preview_frames.length} preview frames.`
      );
    });
  };

  const handleApplyRevision = (customPrompt?: string) => {
    if (!activeProject) {
      setErrorMsg('Build a timeline first before applying layer revisions.');
      return;
    }
    const text = (customPrompt ?? revisionInput).trim();
    if (!text) {
      setErrorMsg('Enter a revision prompt (e.g. "Make captions cyan, boost contrast, move meme to bottom-left").');
      return;
    }
    void runAction('Revising layers & preview frames...', async () => {
      const res = await fetch(`/api/director/projects/${encodeURIComponent(activeProject.project_id)}/revise`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text }),
      });
      const data = (await res.json()) as {
        timeline?: DirectorTimeline;
        state?: DirectorWorkspaceState;
        error?: string;
      };
      if (!res.ok || !data.timeline || !data.state) {
        throw new Error(data.error || 'Revision failed');
      }
      applyWorkspace(data.state, data.timeline.project_id);
      if (!customPrompt) setRevisionInput('');
      setStageView('frames');
      const latest = data.timeline.revisions[data.timeline.revisions.length - 1];
      setNoticeMsg(latest?.changes?.join(' · ') || 'Updated timeline & preview frames.');
    });
  };

  const handleRenderExport = () => {
    if (!activeProject) return;
    void runAction(`Rendering ${fps}fps MP4 (${gpuPolicy === 'require_gpu' ? 'GPU strict' : 'GPU first'})...`, async () => {
      const res = await fetch(`/api/director/projects/${encodeURIComponent(activeProject.project_id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fps, gpuPolicy }),
      });
      const data = (await res.json()) as {
        result?: { encoder: string; size_bytes: number; timeline: DirectorTimeline };
        state?: DirectorWorkspaceState;
        error?: string;
      };
      if (!res.ok || !data.result || !data.state) {
        throw new Error(data.error || 'Render failed');
      }
      applyWorkspace(data.state, data.result.timeline.project_id);
      setStageView('video');
      setNoticeMsg(
        `Exported ${fps}fps vertical MP4 (${Math.round(data.result.size_bytes / 1024)} KB) via ${data.result.encoder}.`
      );
    });
  };

  const handleSavePreset = () => {
    if (!activeProject) return;
    const name = presetNameInput.trim() || `${activeProject.source_filename.replace(/\.[^.]+$/, '')}_preset`;
    void runAction('Saving preset...', async () => {
      const res = await fetch(`/api/director/projects/${encodeURIComponent(activeProject.project_id)}/preset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as { state?: DirectorWorkspaceState; error?: string };
      if (!res.ok || !data.state) throw new Error(data.error || 'Could not save preset');
      applyWorkspace(data.state);
      setPresetNameInput('');
      setNoticeMsg(`Saved reusable preset "${name}" in presets/.`);
    });
  };

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const gpuProbe = workspace?.gpuProbe;
  const hasHardwareGpu = Boolean(gpuProbe?.available_gpu?.length);

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 bg-[#080908] text-zinc-100">
      {/* Left Workspace Explorer */}
      <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#1E221E] bg-[#0C0E0C] p-4 space-y-5 overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="font-display text-lg tracking-wide text-zinc-100 leading-tight">
              AI Prompt Director
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              raw/ · references/ · memes/ · sfx/ · exports/
            </p>
          </div>
          <button
            type="button"
            onClick={handleSeedDemo}
            disabled={Boolean(busyAction)}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#2C332C] bg-[#141714] hover:border-[#B8FF00]/60 text-zinc-100 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
          >
            Seed Demo Workspace
          </button>
        </div>

        {/* GPU Hardware Status */}
        <section className="border-t border-[#1A1E1A] pt-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-300">Render Acceleration</span>
            <span className={`font-mono-tabular text-[11px] ${hasHardwareGpu ? 'text-[#3CE87A]' : 'text-amber-300'}`}>
              {hasHardwareGpu ? `GPU ${gpuProbe?.preferred_codec}` : 'CPU fallback'}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {hasHardwareGpu
              ? `Hardware verified: ${gpuProbe?.available_gpu.map((g) => g.codec).join(', ')}${gpuProbe?.gpu_name ? ` (${gpuProbe.gpu_name})` : ''}.`
              : `No active GPU device in this host (compiled codecs: ${gpuProbe?.compiled_codecs?.join(', ') || 'none'}). On your Windows RTX GPU, NVENC encodes 60fps automatically.`}
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label htmlFor="dir-fps" className="block text-[11px] text-zinc-400 mb-1">
                Output FPS
              </label>
              <select
                id="dir-fps"
                value={fps}
                onChange={(e) => setFps(Number(e.target.value) === 30 ? 30 : 60)}
                className="w-full h-8 px-2 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100"
              >
                <option value={60}>60 fps</option>
                <option value={30}>30 fps</option>
              </select>
            </div>
            <div>
              <label htmlFor="dir-gpu-policy" className="block text-[11px] text-zinc-400 mb-1">
                GPU Policy
              </label>
              <select
                id="dir-gpu-policy"
                value={gpuPolicy}
                onChange={(e) => setGpuPolicy(e.target.value === 'require_gpu' ? 'require_gpu' : 'prefer_gpu')}
                className="w-full h-8 px-2 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100"
              >
                <option value="prefer_gpu">GPU first</option>
                <option value="require_gpu">Require GPU</option>
              </select>
            </div>
          </div>
        </section>

        {/* Raw Source Folder */}
        <section className="border-t border-[#1A1E1A] pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="dir-raw-select" className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-[#B8FF00]" aria-hidden="true" />
              Source Video (raw/)
            </label>
            <button
              type="button"
              onClick={() => rawUploadRef.current?.click()}
              className="text-[11px] text-[#B8FF00] hover:underline flex items-center gap-1 whitespace-nowrap"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              Upload
            </button>
            <input
              ref={rawUploadRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleBucketUpload('raw', f);
                e.currentTarget.value = '';
              }}
            />
          </div>
          <select
            id="dir-raw-select"
            value={selectedRaw}
            onChange={(e) => setSelectedRaw(e.target.value)}
            className="w-full h-9 px-2.5 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100"
          >
            {!workspace?.rawFiles.length ? (
              <option value="">No videos in raw/ yet</option>
            ) : (
              workspace.rawFiles.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))
            )}
          </select>
        </section>

        {/* References & STYLE.md */}
        <section className="border-t border-[#1A1E1A] pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              Style References ({workspace?.referenceFiles.length || 0})
            </span>
            <button
              type="button"
              onClick={() => setShowStyleDrawer((v) => !v)}
              className="text-[11px] text-zinc-300 hover:text-[#B8FF00] whitespace-nowrap"
            >
              {showStyleDrawer ? 'Hide STYLE.md' : 'Edit STYLE.md'}
            </button>
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label="Reference video URL for yt-dlp"
              value={refUrl}
              onChange={(e) => setRefUrl(e.target.value)}
              placeholder="Optional reference URL (yt-dlp)"
              className="flex-1 min-w-0 h-8 px-2 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100 placeholder:text-zinc-500"
            />
            <button
              type="button"
              onClick={handleAnalyzeReferences}
              disabled={Boolean(busyAction)}
              className="px-2.5 h-8 text-xs font-medium rounded border border-[#2C332C] bg-[#141714] hover:border-[#B8FF00]/60 text-zinc-100 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Extract Style
            </button>
          </div>
          {workspace?.styleProfile && (
            <p className="text-[11px] font-mono-tabular text-zinc-400">
              {workspace.styleProfile.pacing.avg_shot_s}s/cut · contrast {workspace.styleProfile.color_grade.contrast} · vocals {workspace.styleProfile.audio_mix.vocal_lufs} LUFS
            </p>
          )}
          {showStyleDrawer && (
            <div className="space-y-1.5 pt-1">
              <textarea
                aria-label="STYLE.md Markdown content"
                value={styleDraft}
                onChange={(e) => setStyleDraft(e.target.value)}
                rows={7}
                className="w-full p-2 text-[11px] font-mono-tabular rounded border border-[#252A25] bg-[#111311] text-zinc-200"
              />
              <button
                type="button"
                onClick={handleSaveStyleMd}
                className="w-full py-1.5 text-xs font-medium rounded border border-[#2C332C] bg-[#151915] hover:border-[#B8FF00]/60 text-zinc-100"
              >
                Save STYLE.md
              </button>
            </div>
          )}
        </section>

        {/* Memes & SFX Manifest */}
        <section className="border-t border-[#1A1E1A] pt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              Assets ({workspace?.manifest.memes.length || 0} memes · {workspace?.manifest.sfx.length || 0} sfx)
            </span>
            <button
              type="button"
              onClick={handleScanAssets}
              disabled={Boolean(busyAction)}
              className="text-[11px] text-[#B8FF00] hover:underline flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              Scan
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => memeUploadRef.current?.click()}
              className="flex-1 py-1 text-[11px] rounded border border-[#252A25] bg-[#111311] hover:border-zinc-500 text-zinc-300 whitespace-nowrap"
            >
              + Add Meme
            </button>
            <button
              type="button"
              onClick={() => sfxUploadRef.current?.click()}
              className="flex-1 py-1 text-[11px] rounded border border-[#252A25] bg-[#111311] hover:border-zinc-500 text-zinc-300 whitespace-nowrap"
            >
              + Add SFX
            </button>
            <input
              ref={memeUploadRef}
              type="file"
              accept="video/*,image/*,.gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleBucketUpload('memes', f);
                e.currentTarget.value = '';
              }}
            />
            <input
              ref={sfxUploadRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleBucketUpload('sfx', f);
                e.currentTarget.value = '';
              }}
            />
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-[#181C18] border border-[#1E221E] rounded bg-[#101210]">
            {!workspace?.manifest.memes.length && !workspace?.manifest.sfx.length ? (
              <p className="p-2.5 text-[11px] text-zinc-500">
                No indexed assets in assets_manifest.json yet.
              </p>
            ) : (
              <>
                {workspace.manifest.memes.map((m) => (
                  <div key={m.id} className="px-2.5 py-1.5 text-[11px]">
                    <div className="font-medium text-zinc-200 truncate">{m.filename}</div>
                    <div className="text-zinc-400 font-mono-tabular truncate">
                      {m.kind} · {m.chromakey ? `chromakey ${m.chromakey_color}` : 'opaque'} · {m.triggers.join(', ')}
                    </div>
                  </div>
                ))}
                {workspace.manifest.sfx.map((s) => (
                  <div key={s.id} className="px-2.5 py-1.5 text-[11px]">
                    <div className="font-medium text-zinc-200 truncate">{s.filename}</div>
                    <div className="text-zinc-400 font-mono-tabular truncate">
                      sfx · {s.duration.toFixed(1)}s · {s.triggers.join(', ')}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Saved One-Command Presets */}
        <section className="border-t border-[#1A1E1A] pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              Presets ({workspace?.presets.length || 0})
            </span>
          </div>
          {!workspace?.presets.length ? (
            <p className="text-[11px] text-zinc-500">
              Save a finished timeline as a one-command preset.
            </p>
          ) : (
            <div className="space-y-1.5">
              {workspace.presets.map((pr) => {
                const cmd = buildPresetOneCommand(pr, selectedRaw || undefined);
                const active = selectedPresetId === pr.id;
                return (
                  <div
                    key={pr.id}
                    className={`p-2 rounded border ${active ? 'border-[#B8FF00]/60 bg-[#141914]' : 'border-[#1E221E] bg-[#101210]'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPresetId(active ? '' : pr.id)}
                        className="text-xs font-medium text-zinc-100 hover:text-[#B8FF00] text-left truncate"
                      >
                        {pr.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`Copy command for ${pr.name}`}
                        onClick={() => void handleCopyCommand(pr.id, cmd)}
                        className="text-[11px] text-zinc-400 hover:text-zinc-100 flex items-center gap-1 shrink-0"
                      >
                        {copiedId === pr.id ? <Check className="w-3 h-3 text-[#3CE87A]" /> : <Copy className="w-3 h-3" />}
                        CLI
                      </button>
                    </div>
                    <p className="text-[10px] font-mono-tabular text-zinc-400 mt-1 truncate">
                      {pr.fps}fps · {pr.gpu_policy}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </aside>

      {/* Center Stage: Preview Frames, 60fps MP4 Player & Multi-Track Timeline */}
      <main className="lg:col-span-6 p-5 space-y-4 overflow-y-auto">
        {errorMsg && (
          <div role="alert" className="p-3 rounded border border-red-500/40 bg-red-950/30 text-xs text-red-200">
            {errorMsg}
          </div>
        )}
        {noticeMsg && (
          <div className="p-3 rounded border border-[#B8FF00]/30 bg-[#141A10] text-xs text-zinc-100">
            {noticeMsg}
          </div>
        )}

        {/* Top Project Telemetry & Stage Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E221E] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              {activeProject ? activeProject.hook.title : 'Ready to Build Autonomous Vertical Timeline'}
            </h2>
            <p className="text-xs font-mono-tabular text-zinc-400 mt-0.5">
              {activeProject
                ? `${summary.editedDurationSec.toFixed(1)}s out (${summary.sourceDurationSec.toFixed(1)}s raw) · -${summary.deadAirRemovedSec.toFixed(1)}s dead air · ${summary.cutCount} cuts · ${summary.overlayCount} meme (${summary.chromakeyCount} chroma) · ${summary.encoderLabel}`
                : 'Select a raw/ video or click Seed Demo Workspace, then build timeline.json & preview frames.'}
            </p>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded border border-[#222622] bg-[#101210]">
            {(['frames', 'video', 'json'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStageView(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-[4px] transition-colors whitespace-nowrap ${
                  stageView === tab ? 'bg-[#1D211D] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab === 'frames' ? 'Preview Frames' : tab === 'video' ? '60fps Export MP4' : 'timeline.json'}
              </button>
            ))}
          </div>
        </div>

        {/* Center Visual Stage */}
        {!activeProject ? (
          <div className="rounded border border-[#1E221E] bg-[#101210] p-10 text-center space-y-3">
            <Sparkles className="w-7 h-7 text-[#B8FF00] mx-auto" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-zinc-100">No Active Project Timeline Yet</h3>
            <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
              Click Seed Demo Workspace on the left to generate real sample footage, green-screen memes, and SFX, or pick a file from raw/ and run Build Timeline + Frames.
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={Boolean(busyAction)}
                className="px-4 py-2 text-xs font-medium rounded border border-[#2C332C] bg-[#141714] hover:border-[#B8FF00]/60 text-zinc-100"
              >
                Seed Demo Workspace
              </button>
              <button
                type="button"
                onClick={handleBuildTimeline}
                disabled={!selectedRaw || Boolean(busyAction)}
                className="px-4 py-2 text-xs font-semibold rounded bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908] disabled:opacity-40"
              >
                Build Timeline + Frames
              </button>
            </div>
          </div>
        ) : (
          <>
            {stageView === 'frames' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {activeProject.preview_frames.map((frame) => (
                  <figure
                    key={frame.index}
                    className="rounded border border-[#1E221E] bg-[#101210] overflow-hidden"
                  >
                    <div className="aspect-[9/16] bg-black">
                      <img
                        src={`/api/director/media/project/${encodeURIComponent(activeProject.project_id)}/frame/${encodeURIComponent(frame.filename)}?v=${cacheBust}`}
                        alt={`Preview frame at ${frame.t}s: ${frame.label}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <figcaption className="px-2.5 py-2 text-[11px] border-t border-[#1A1E1A]">
                      <div className="font-medium text-zinc-200 truncate">{frame.label}</div>
                      <div className="text-zinc-400 font-mono-tabular">
                        t={formatTimecodeShort(frame.t)}
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}

            {stageView === 'video' && (
              <div className="rounded border border-[#1E221E] bg-[#101210] p-4 flex flex-col items-center gap-3">
                {activeProject.rendered_mp4 ? (
                  <>
                    <div className="w-full max-w-[300px] aspect-[9/16] rounded overflow-hidden border border-[#252A25] bg-black">
                      <video
                        key={`${activeProject.project_id}-${cacheBust}`}
                        src={`/api/director/media/project/${encodeURIComponent(activeProject.project_id)}/export?v=${cacheBust}`}
                        poster={
                          activeProject.preview_frames[0]
                            ? `/api/director/media/project/${encodeURIComponent(activeProject.project_id)}/frame/${encodeURIComponent(activeProject.preview_frames[0].filename)}?v=${cacheBust}`
                            : undefined
                        }
                        controls
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex items-center gap-4 text-xs font-mono-tabular text-zinc-300">
                      <span>{activeProject.fps}fps · 1080×1920</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeProject.render_encoder}</span>
                      <a
                        href={`/api/director/media/project/${encodeURIComponent(activeProject.project_id)}/export?download=1`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#B8FF00] text-[#080908] font-semibold hover:bg-[#CCFF33]"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Download MP4
                      </a>
                    </div>
                  </>
                ) : (
                  <div className="py-12 text-center space-y-3">
                    <Play className="w-7 h-7 text-zinc-500 mx-auto" aria-hidden="true" />
                    <p className="text-xs text-zinc-400">
                      Preview frames look ready. Click Render 60fps GPU MP4 when you want the final export in exports/.
                    </p>
                    <button
                      type="button"
                      onClick={handleRenderExport}
                      disabled={Boolean(busyAction)}
                      className="px-4 py-2 text-xs font-semibold rounded bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908]"
                    >
                      Render {fps}fps GPU MP4
                    </button>
                  </div>
                )}
              </div>
            )}

            {stageView === 'json' && (
              <pre className="p-3 rounded border border-[#1E221E] bg-[#0D0F0D] text-[11px] font-mono-tabular text-zinc-300 max-h-[420px] overflow-auto">
                {JSON.stringify(activeProject, null, 2)}
              </pre>
            )}

            {/* Structured Multi-Track Timeline Strip */}
            <section className="rounded border border-[#1E221E] bg-[#101210] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-semibold text-zinc-200">Structured Timeline Tracks</h3>
                <span className="font-mono-tabular text-zinc-400">
                  {activeProject.reframe.method} · grade contrast {activeProject.color_grade.contrast} / sat {activeProject.color_grade.saturation}
                </span>
              </div>

              {/* Track 1: Keep Cuts */}
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Speech Cuts ({activeProject.cuts.length} kept · -{activeProject.stats.dead_air_removed_s}s dead air)
                </div>
                <div className="relative h-6 rounded bg-[#0A0B0A] border border-[#1C201C] overflow-hidden">
                  {activeProject.cuts.map((c, idx) => {
                    const span = computeTrackSpanPct(
                      c.out_start ?? 0,
                      c.out_end ?? activeProject.stats.edited_duration_s,
                      activeProject.stats.edited_duration_s
                    );
                    return (
                      <div
                        key={idx}
                        style={{ left: `${span.leftPct}%`, width: `${span.widthPct}%` }}
                        className="absolute top-0.5 bottom-0.5 rounded-[2px] bg-[#243024] border border-[#3E583E] px-1.5 flex items-center text-[10px] font-mono-tabular text-zinc-200 truncate"
                      >
                        Cut {idx + 1}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Track 2: Hook + Captions + Punch Zooms */}
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Hook ({activeProject.hook.duration_s}s) + Word Captions ({activeProject.captions.position} · {activeProject.captions.accent_color})
                </div>
                <div className="relative h-6 rounded bg-[#0A0B0A] border border-[#1C201C] overflow-hidden">
                  {(() => {
                    const hookSpan = computeTrackSpanPct(0, activeProject.hook.duration_s, activeProject.stats.edited_duration_s);
                    return (
                      <div
                        style={{ left: `${hookSpan.leftPct}%`, width: `${hookSpan.widthPct}%` }}
                        className="absolute top-0.5 bottom-0.5 rounded-[2px] bg-[#2B3314] border border-[#B8FF00]/60 px-1.5 flex items-center text-[10px] font-mono-tabular text-[#D9FF7A] truncate"
                      >
                        HOOK: {activeProject.hook.title}
                      </div>
                    );
                  })()}
                  {activeProject.zoom_punches.map((zp, i) => {
                    const zSpan = computeTrackSpanPct(zp.t, zp.t + zp.duration, activeProject.stats.edited_duration_s);
                    return (
                      <div
                        key={i}
                        title={`Zoom ${zp.scale}x @ ${zp.t}s`}
                        style={{ left: `${zSpan.leftPct}%`, width: `${Math.max(4, zSpan.widthPct)}%` }}
                        className="absolute bottom-0.5 h-1.5 rounded-sm bg-sky-400/80"
                      />
                    );
                  })}
                </div>
              </div>

              {/* Track 3: Meme Overlays */}
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Memes &amp; Green-Screen Overlays ({activeProject.overlays.length})
                </div>
                <div className="relative h-6 rounded bg-[#0A0B0A] border border-[#1C201C] overflow-hidden">
                  {activeProject.overlays.map((ov) => {
                    const span = computeTrackSpanPct(ov.start, ov.end, activeProject.stats.edited_duration_s);
                    return (
                      <div
                        key={ov.id}
                        style={{ left: `${span.leftPct}%`, width: `${span.widthPct}%` }}
                        className="absolute top-0.5 bottom-0.5 rounded-[2px] bg-[#152B22] border border-[#3CE87A]/60 px-1.5 flex items-center text-[10px] font-mono-tabular text-emerald-200 truncate"
                      >
                        {ov.filename} · {ov.zone}{ov.chromakey ? ' · chroma' : ''}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Track 4: Audio Vocals + SFX + Ducking */}
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Audio Mix (Vocals {activeProject.audio.vocal_lufs} LUFS · Ducking Music {activeProject.audio.music_db} dB · {activeProject.audio.sfx_cues.length} SFX)
                </div>
                <div className="relative h-6 rounded bg-[#0A0B0A] border border-[#1C201C] overflow-hidden">
                  {activeProject.audio.sfx_cues.map((cue) => {
                    const span = computeTrackSpanPct(cue.t, cue.t + 0.6, activeProject.stats.edited_duration_s);
                    return (
                      <div
                        key={cue.id}
                        style={{ left: `${span.leftPct}%`, width: `${Math.max(6, span.widthPct)}%` }}
                        className="absolute top-0.5 bottom-0.5 rounded-[2px] bg-[#2D2114] border border-amber-400/60 px-1.5 flex items-center text-[10px] font-mono-tabular text-amber-200 truncate"
                      >
                        {cue.filename}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Right AI Prompt Console & Layer Revisions */}
      <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l border-[#1E221E] bg-[#0C0E0C] p-4 flex flex-col gap-4 overflow-y-auto">
        <div>
          <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
            <Wand2 className="w-3.5 h-3.5 text-[#B8FF00]" aria-hidden="true" />
            Prompt Console
          </h2>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            Build initial timeline.json + preview frames, revise any layer, then export 60fps MP4.
          </p>
        </div>

        {/* Step 1: Initial Autonomous Edit */}
        <div className="space-y-2 border-t border-[#1A1E1A] pt-3">
          <label htmlFor="dir-initial-prompt" className="block text-xs font-medium text-zinc-200">
            01. Autonomous Edit Prompt
          </label>
          <textarea
            id="dir-initial-prompt"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            rows={3}
            className="w-full p-2.5 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100 placeholder:text-zinc-500"
            placeholder="Describe pacing, hook title, captions, memes, and grade..."
          />
          <button
            type="button"
            onClick={handleBuildTimeline}
            disabled={!selectedRaw || Boolean(busyAction)}
            className="w-full py-2 px-3 text-xs font-semibold rounded border border-[#2E362E] bg-[#171C17] hover:border-[#B8FF00]/70 text-zinc-100 transition-colors disabled:opacity-40"
          >
            {busyAction && busyAction.includes('timeline') ? busyAction : 'Build Timeline + Frames'}
          </button>
        </div>

        {/* Step 2: Layer-Specific Revisions */}
        <div className="space-y-2 border-t border-[#1A1E1A] pt-3">
          <label htmlFor="dir-revise-prompt" className="block text-xs font-medium text-zinc-200">
            02. Revise Specific Layers
          </label>
          <textarea
            id="dir-revise-prompt"
            value={revisionInput}
            onChange={(e) => setRevisionInput(e.target.value)}
            rows={2}
            disabled={!activeProject || Boolean(busyAction)}
            placeholder='e.g. "Make captions cyan, boost contrast, move meme to bottom-left"'
            className="w-full p-2.5 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100 placeholder:text-zinc-500 disabled:opacity-50"
          />
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_REVISION_PROMPTS.map((q) => (
              <button
                key={q.label}
                type="button"
                disabled={!activeProject || Boolean(busyAction)}
                onClick={() => handleApplyRevision(q.prompt)}
                className="px-2 py-1.5 text-[11px] text-left rounded border border-[#222722] bg-[#111311] hover:border-[#B8FF00]/50 text-zinc-300 truncate disabled:opacity-40"
                title={q.prompt}
              >
                {q.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => handleApplyRevision()}
            disabled={!activeProject || !revisionInput.trim() || Boolean(busyAction)}
            className="w-full py-2 px-3 text-xs font-medium rounded border border-[#2E362E] bg-[#141714] hover:border-[#B8FF00]/70 text-zinc-100 disabled:opacity-40"
          >
            Apply Revision
          </button>
        </div>

        {/* Step 3: Final 60fps GPU Render + Preset */}
        <div className="space-y-2.5 border-t border-[#1A1E1A] pt-3">
          <button
            type="button"
            onClick={handleRenderExport}
            disabled={!activeProject || Boolean(busyAction)}
            className="w-full py-2.5 px-4 text-xs font-semibold rounded bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908] transition-colors disabled:opacity-40"
          >
            {busyAction && busyAction.includes('Rendering') ? busyAction : `Render ${fps}fps GPU MP4`}
          </button>

          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label="Reusable preset name"
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              placeholder="Preset name (e.g. Fast Creator)"
              disabled={!activeProject || Boolean(busyAction)}
              className="flex-1 min-w-0 h-8 px-2 text-xs rounded border border-[#252A25] bg-[#111311] text-zinc-100 placeholder:text-zinc-500 disabled:opacity-50"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              disabled={!activeProject || Boolean(busyAction)}
              className="px-2.5 h-8 text-xs font-medium rounded border border-[#2C332C] bg-[#141714] hover:border-[#B8FF00]/60 text-zinc-100 flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              Save Preset
            </button>
          </div>
        </div>

        {/* Revision Log */}
        {activeProject && (
          <div className="border-t border-[#1A1E1A] pt-3 space-y-2">
            <div className="text-xs font-medium text-zinc-300">Revision Changelog</div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {[...(activeProject.revisions || [])].reverse().map((rev) => (
                <div key={rev.rev} className="p-2 rounded border border-[#1E221E] bg-[#101210] text-[11px] space-y-1">
                  <div className="flex items-center justify-between text-zinc-400 font-mono-tabular">
                    <span>Rev #{rev.rev}</span>
                    <span>{rev.at.slice(11, 19)}</span>
                  </div>
                  <div className="text-zinc-200">{rev.prompt}</div>
                  <div className="text-zinc-400">{rev.changes.join(' · ')}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
