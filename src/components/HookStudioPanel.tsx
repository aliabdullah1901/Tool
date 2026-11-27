import React, { useEffect, useState } from 'react';
import {
  Download,
  RotateCcw,
  RefreshCw,
  Volume2,
  Undo2,
  ScanFace,
  X,
} from 'lucide-react';
import type {
  CaptionPosition,
  CaptionTemplate,
  ClipCandidate,
  CropRect,
  HookSfx,
  HookStyle,
  LayoutMode,
  ZoomPunch,
} from '../shared/types';
import {
  CAPTION_TEMPLATE_META,
  DEFAULT_CAM_CROP,
  DEFAULT_GAME_CROP,
  formatSeconds,
} from '../utils/clipForge';
import { playHookSfxPreview } from '../utils/sfxPreview';
import { CroppedFrameView } from './CroppedFrameView';
import { SplitAreaSelector } from './SplitAreaSelector';

interface HookStudioPanelProps {
  jobId: string | null;
  sourcePath?: string | null;
  clip: ClipCandidate | null;
  onRerender: (clipIndex: number, updates: Partial<ClipCandidate>) => Promise<void>;
  onRestoreBackup: (clipIndex: number) => Promise<void>;
  isRerendering: boolean;
  rerenderNotice: string | null;
}

const STUDIO_SAMPLE_WORDS = ['WAIT', 'THAT', 'HIT'];

export const HookStudioPanel: React.FC<HookStudioPanelProps> = ({
  jobId,
  sourcePath,
  clip,
  onRerender,
  onRestoreBackup,
  isRerendering,
  rerenderNotice,
}) => {
  const [hookText, setHookText] = useState('');
  const [hookStyle, setHookStyle] = useState<HookStyle>('kinetic_banner');
  const [zoomPunch, setZoomPunch] = useState<ZoomPunch>('snap');
  const [hookSfx, setHookSfx] = useState<HookSfx>('impact_boom');
  const [layout, setLayout] = useState<LayoutMode>('blur');
  const [captionTemplate, setCaptionTemplate] = useState<CaptionTemplate>('hormozi_pop');
  const [captionPosition, setCaptionPosition] = useState<CaptionPosition>('bottom');
  const [captionAccent, setCaptionAccent] = useState('#FFE600');
  const [camCrop, setCamCrop] = useState<CropRect>(DEFAULT_CAM_CROP);
  const [gameCrop, setGameCrop] = useState<CropRect>(DEFAULT_GAME_CROP);
  const [splitRatio, setSplitRatio] = useState(0.38);
  const [creatorTag, setCreatorTag] = useState('');
  const [showAreaModal, setShowAreaModal] = useState(false);

  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(0);
  const [frameDeltaSec, setFrameDeltaSec] = useState(3);
  const [replayKey, setReplayKey] = useState(0);
  const [showOpeningHook, setShowOpeningHook] = useState(true);
  const [activeWordIdx, setActiveWordIdx] = useState(0);

  const [detectingPerson, setDetectingPerson] = useState(false);
  const [detectNote, setDetectNote] = useState<string | null>(null);
  const [previewImgFailed, setPreviewImgFailed] = useState(false);

  useEffect(() => {
    if (!clip) return;
    setHookText(clip.hook_text || '');
    setHookStyle(clip.hook_style || 'kinetic_banner');
    setZoomPunch(clip.zoom_punch || 'snap');
    setHookSfx(clip.hook_sfx || 'impact_boom');
    setLayout(clip.layout || 'blur');
    setCaptionTemplate(clip.caption_template || 'hormozi_pop');
    setCaptionPosition(clip.caption_position || 'bottom');
    setCaptionAccent(clip.caption_accent || '#FFE600');
    setCamCrop(clip.cam_crop || DEFAULT_CAM_CROP);
    setGameCrop(clip.game_crop || DEFAULT_GAME_CROP);
    setSplitRatio(clip.split_ratio || 0.38);
    setCreatorTag(clip.creator_tag || '');
    setStartSec(Number(clip.start.toFixed(1)));
    setEndSec(Number(clip.end.toFixed(1)));
    setFrameDeltaSec(3);
    setShowOpeningHook(true);
    setDetectNote(null);
    setPreviewImgFailed(false);
    setReplayKey((k) => k + 1);
  }, [
    clip?.index,
    jobId,
    clip?.hook_text,
    clip?.layout,
    clip?.caption_template,
    clip?.backup_file,
    clip?.render_rev,
  ]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setActiveWordIdx((prev) => (prev + 1) % STUDIO_SAMPLE_WORDS.length);
    }, 520);
    return () => window.clearInterval(id);
  }, []);

  const triggerHookPreview = () => {
    setShowOpeningHook(true);
    setReplayKey((k) => k + 1);
    playHookSfxPreview(hookSfx);
  };

  if (!clip || !jobId) {
    return (
      <aside
        aria-label="9:16 Hook Studio"
        className="bg-[#11131B] border border-[#232738] rounded-lg p-6 flex flex-col items-center justify-center text-center min-h-[420px]"
      >
        <p className="text-sm font-medium text-zinc-300">9:16 Hook Studio</p>
        <p className="text-xs text-zinc-500 mt-1 max-w-xs">
          Pick any clip candidate on the left to preview its 0–3s scroll-stopper hook, select split-cam regions, pick caption templates, and re-render.
        </p>
      </aside>
    );
  }

  const cacheRev = clip.render_rev || clip.backup_file || '1';
  const videoUrl =
    clip.file && jobId
      ? `/api/jobs/${encodeURIComponent(jobId)}/media/${encodeURIComponent(clip.file)}?v=${encodeURIComponent(String(cacheRev))}`
      : null;

  const zoomClass =
    zoomPunch === 'snap'
      ? 'animate-zoom-snap'
      : zoomPunch === 'slow_push'
        ? 'animate-zoom-push'
        : '';

  const isSampleJob = Boolean(jobId?.startsWith('sample_'));
  const previewOffsetSec = Math.max(0, Math.round(startSec + frameDeltaSec));
  const previewFrameUrl =
    jobId && !isSampleJob
      ? `/api/preview-frame?jobId=${encodeURIComponent(jobId)}&clipIndex=${clip.index}&t=${previewOffsetSec}${
          sourcePath ? `&path=${encodeURIComponent(sourcePath)}` : ''
        }`
      : sourcePath
        ? `/api/preview-frame?path=${encodeURIComponent(sourcePath)}&t=${previewOffsetSec}`
        : null;

  const handleAutoDetectPerson = async () => {
    setDetectingPerson(true);
    setDetectNote(null);
    try {
      const res = await fetch('/api/detect-person', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId,
          clipIndex: clip.index,
          path: sourcePath || undefined,
          t: previewOffsetSec,
        }),
      });
      const data = (await res.json()) as {
        cam_crop?: CropRect;
        game_crop?: CropRect;
        confidence?: number;
        method?: string;
        error?: string;
      };
      if (!res.ok) {
        setDetectNote(data.error || 'Could not locate facecam in this frame.');
        return;
      }
      if (data.cam_crop) {
        setCamCrop(data.cam_crop);
        if (data.game_crop) setGameCrop(data.game_crop);
        setDetectNote(
          `Found person (${Math.round((data.confidence || 0) * 100)}% via ${data.method || 'scan'})`
        );
      }
    } catch {
      setDetectNote('Facecam detection request failed.');
    } finally {
      setDetectingPerson(false);
    }
  };

  const captionAlignClass =
    captionPosition === 'top'
      ? 'top-16'
      : captionPosition === 'middle'
        ? 'top-1/2 -translate-y-1/2'
        : 'bottom-6';

  return (
    <aside
      aria-label="9:16 Hook Studio"
      className="bg-[#11131B] border border-[#232738] rounded-lg p-4 flex flex-col gap-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-zinc-100 truncate">
            #{String(clip.index).padStart(2, '0')} {clip.title}
          </h2>
          <p className="text-[11px] text-zinc-400 font-mono-tabular">
            {formatSeconds(startSec)} – {formatSeconds(endSec)} · {Math.max(1, Math.round(endSec - startSec))}s
          </p>
        </div>

        <button
          type="button"
          onClick={triggerHookPreview}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border border-[#2C3147] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3 h-3 text-[#818CF8]" aria-hidden="true" />
          <span>Replay 0–3s</span>
        </button>
      </div>

      {/* 9:16 Vertical Preview Stage */}
      <div className="mx-auto w-full max-w-[220px] aspect-[9/16] rounded-md overflow-hidden border border-[#2C3147] bg-[#06070B] relative flex items-center justify-center shadow-lg shadow-black/40">
        <div
          key={`${replayKey}_${cacheRev}`}
          className={`w-full h-full relative flex items-center justify-center ${zoomClass}`}
        >
          {videoUrl ? (
            <video
              key={videoUrl}
              src={videoUrl}
              controls
              playsInline
              className="w-full h-full object-cover"
            />
          ) : layout === 'split_cam' ? (
            <div className="w-full h-full flex flex-col">
              <div
                style={{ height: `${Math.round(splitRatio * 100)}%` }}
                className="relative w-full bg-gradient-to-b from-[#1C1E2D] to-[#11131C] border-b border-white/15 flex flex-col items-center justify-center overflow-hidden text-center"
              >
                {previewFrameUrl && !previewImgFailed ? (
                  <CroppedFrameView
                    src={previewFrameUrl}
                    crop={camCrop}
                    alt="Facecam preview crop"
                    onError={() => setPreviewImgFailed(true)}
                  />
                ) : (
                  <span className="text-[10px] font-mono-tabular text-amber-300 px-2">
                    FACECAM TOP ({Math.round(splitRatio * 100)}%)
                  </span>
                )}
              </div>
              <div className="relative flex-1 w-full bg-gradient-to-b from-[#0E1525] to-[#07090E] flex flex-col items-center justify-end overflow-hidden text-center">
                {previewFrameUrl && !previewImgFailed ? (
                  <CroppedFrameView
                    src={previewFrameUrl}
                    crop={gameCrop}
                    alt="Gameplay preview crop"
                    onError={() => setPreviewImgFailed(true)}
                  />
                ) : (
                  <p className="text-[10px] text-zinc-400 italic line-clamp-2 p-3 pb-14">
                    &ldquo;{clip.hook_line}&rdquo;
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex flex-col justify-end gap-4 p-3.5 bg-gradient-to-b from-[#161B2E] via-[#0E1220] to-[#07080D]">
              <div className="px-2.5 py-3 rounded border border-white/10 bg-black/40 text-center">
                <p className="text-[10px] text-zinc-400 mb-1">Opening Audio Hook</p>
                <p className="text-[11px] text-zinc-200 italic leading-relaxed">
                  &ldquo;{clip.hook_line}&rdquo;
                </p>
              </div>
              <div className="h-10" aria-hidden="true" />
            </div>
          )}

          {/* Live Caption Template Preview for sample/unrendered clips */}
          {!videoUrl && (
            <div className={`absolute inset-x-2 text-center pointer-events-none ${captionAlignClass}`}>
              <div
                className={`inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded ${
                  captionTemplate === 'boxed_dark'
                    ? 'bg-[#090B10]/88 border border-white/10'
                    : ''
                }`}
              >
                {STUDIO_SAMPLE_WORDS.map((word, idx) => {
                  const isActive = idx === activeWordIdx;
                  return (
                    <span
                      key={`${word}_${idx}`}
                      style={{
                        color: isActive ? captionAccent : '#F4F4F5',
                        transform: isActive && captionTemplate !== 'minimal_lower' ? 'scale(1.12)' : 'scale(1)',
                      }}
                      className={`inline-block transition-transform duration-75 ${
                        captionTemplate === 'minimal_lower'
                          ? 'text-[11px] font-medium lowercase drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                          : 'font-display font-extrabold text-xs uppercase drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]'
                      }`}
                    >
                      {word}
                    </span>
                  );
                })}
              </div>
              <p className="text-[9px] font-mono-tabular text-zinc-500 mt-1">
                {layout === 'split_cam'
                  ? 'Split Cam + Game'
                  : layout === 'crop'
                    ? '9:16 Center Crop'
                    : '9:16 Blur Fit'}
              </p>
            </div>
          )}

          {!videoUrl && creatorTag.trim() && (
            <div className="absolute top-2 right-2 text-[9px] font-mono-tabular text-white/65 pointer-events-none">
              {creatorTag.trim()}
            </div>
          )}

          {!videoUrl && showOpeningHook && hookStyle !== 'none' && hookText.trim() && (
            <div
              className={`absolute inset-x-2.5 top-4 pointer-events-none text-center ${
                hookStyle === 'kinetic_banner' ? 'animate-hook-pop' : ''
              }`}
            >
              <span
                style={{ color: captionAccent || '#FFE600' }}
                className={`inline-block px-2 py-1 rounded font-display font-bold uppercase leading-tight tracking-wide drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                  hookStyle === 'minimal'
                    ? 'text-[11px] text-white bg-black/55'
                    : 'text-xs bg-[#090B10]/90 border border-white/10'
                }`}
              >
                {hookText}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Scroll-Stopper, Caption Template & Trim Controls */}
      <div className="space-y-2.5 border-t border-[#232738] pt-3">
        <div>
          <label htmlFor="studio-hook-text" className="block text-[11px] text-zinc-400 mb-1">
            0–3s On-Screen Hook Text
          </label>
          <input
            id="studio-hook-text"
            type="text"
            value={hookText}
            maxLength={60}
            onChange={(e) => setHookText(e.target.value)}
            placeholder="MAX 6 WORDS FOR FAST READ"
            className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100 focus:outline-none focus:border-[#6366F1]"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="studio-hook-style" className="block text-[11px] text-zinc-400 mb-1">
              Hook Animation
            </label>
            <select
              id="studio-hook-style"
              value={hookStyle}
              onChange={(e) => setHookStyle(e.target.value as HookStyle)}
              className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
            >
              <option value="kinetic_banner">Kinetic Pop</option>
              <option value="clean_top">Clean Top</option>
              <option value="minimal">Minimal</option>
              <option value="none">None</option>
            </select>
          </div>

          <div>
            <label htmlFor="studio-zoom-punch" className="block text-[11px] text-zinc-400 mb-1">
              Zoom Punch
            </label>
            <select
              id="studio-zoom-punch"
              value={zoomPunch}
              onChange={(e) => setZoomPunch(e.target.value as ZoomPunch)}
              className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
            >
              <option value="snap">Snap Punch</option>
              <option value="slow_push">Slow Push</option>
              <option value="off">Off</option>
            </select>
          </div>

          <div>
            <label htmlFor="studio-hook-sfx" className="block text-[11px] text-zinc-400 mb-1">
              Opening SFX
            </label>
            <div className="flex items-center gap-1">
              <select
                id="studio-hook-sfx"
                value={hookSfx}
                onChange={(e) => setHookSfx(e.target.value as HookSfx)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="impact_boom">Impact Boom</option>
                <option value="whoosh_riser">Whoosh Riser</option>
                <option value="glitch_pop">Glitch Pop</option>
                <option value="none">None</option>
              </select>
              <button
                type="button"
                aria-label="Test SFX sound"
                onClick={() => playHookSfxPreview(hookSfx)}
                className="p-1.5 rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-300 hover:text-white shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="studio-layout" className="block text-[11px] text-zinc-400 mb-1">
              Framing
            </label>
            <select
              id="studio-layout"
              value={layout}
              onChange={(e) => setLayout(e.target.value as LayoutMode)}
              className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
            >
              <option value="blur">Blur Fit</option>
              <option value="crop">Center Crop</option>
              <option value="split_cam">Split Cam + Game</option>
            </select>
          </div>

          <div>
            <label htmlFor="studio-caption-tpl" className="block text-[11px] text-zinc-400 mb-1">
              Caption Template
            </label>
            <select
              id="studio-caption-tpl"
              value={captionTemplate}
              onChange={(e) => {
                const tpl = e.target.value as CaptionTemplate;
                setCaptionTemplate(tpl);
                setCaptionAccent(CAPTION_TEMPLATE_META[tpl].defaultAccent);
              }}
              className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
            >
              {Object.entries(CAPTION_TEMPLATE_META).map(([k, meta]) => (
                <option key={k} value={k}>
                  {meta.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="studio-caption-pos" className="block text-[11px] text-zinc-400 mb-1">
              Caption Pos
            </label>
            <select
              id="studio-caption-pos"
              value={captionPosition}
              onChange={(e) => setCaptionPosition(e.target.value as CaptionPosition)}
              className="w-full px-2 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
            >
              <option value="bottom">Bottom</option>
              <option value="middle">Middle Seam</option>
              <option value="top">Top</option>
            </select>
          </div>
        </div>

        {layout === 'split_cam' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowAreaModal(true)}
              className="px-2.5 py-1.5 text-[11px] font-medium rounded border border-[#6366F1]/50 bg-[#6366F1]/15 text-[#A5B4FC] hover:bg-[#6366F1]/25 transition-colors"
            >
              Edit Facecam &amp; Gameplay Areas
            </button>
            <button
              type="button"
              disabled={detectingPerson}
              onClick={() => void handleAutoDetectPerson()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border border-[#2C3147] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] disabled:opacity-50 transition-colors"
            >
              <ScanFace className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
              <span>{detectingPerson ? 'Finding...' : 'Auto-Find Person'}</span>
            </button>
          </div>
        )}

        {detectNote && layout === 'split_cam' && !showAreaModal && (
          <div className="text-[11px] text-[#A5B4FC] bg-[#6366F1]/10 border border-[#6366F1]/30 rounded px-2.5 py-1.5">
            {detectNote}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="studio-start" className="block text-[11px] text-zinc-400 mb-1">
              Start (sec)
            </label>
            <input
              id="studio-start"
              type="number"
              step="0.5"
              min={0}
              value={startSec}
              onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
            />
          </div>
          <div>
            <label htmlFor="studio-end" className="block text-[11px] text-zinc-400 mb-1">
              End (sec)
            </label>
            <input
              id="studio-end"
              type="number"
              step="0.5"
              min={startSec + 3}
              value={endSec}
              onChange={(e) => setEndSec(Math.max(startSec + 3, Number(e.target.value) || startSec + 3))}
              className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
            />
          </div>
        </div>

        <div className="text-[11px] text-zinc-400 leading-relaxed bg-[#0B0D14] border border-[#232738] rounded px-2.5 py-2">
          <span className="text-zinc-200 font-medium">Editing note:</span> {clip.editing_tip || clip.why}
        </div>

        {rerenderNotice && (
          <div className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded px-2.5 py-1.5">
            {rerenderNotice}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={isRerendering}
            onClick={() =>
              void onRerender(clip.index, {
                start: startSec,
                end: endSec,
                hook_text: hookText,
                hook_style: hookStyle,
                zoom_punch: zoomPunch,
                hook_sfx: hookSfx,
                layout,
                caption_template: captionTemplate,
                caption_position: captionPosition,
                caption_accent: captionAccent,
                cam_crop: camCrop,
                game_crop: gameCrop,
                split_ratio: splitRatio,
                creator_tag: creatorTag,
              })
            }
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRerendering ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isRerendering ? 'Rendering...' : 'Re-render Clip'}</span>
          </button>

          {clip.backup_file && (
            <button
              type="button"
              disabled={isRerendering}
              onClick={() => void onRestoreBackup(clip.index)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-[#2C3147] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] disabled:opacity-50 whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
              <span>Restore Backup</span>
            </button>
          )}

          {videoUrl && (
            <a
              href={`${videoUrl}&download=1`}
              download={clip.file || `clip_${clip.index}.mp4`}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2C3147] bg-[#0B0D14] text-zinc-200 hover:border-zinc-400 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>MP4</span>
            </a>
          )}
        </div>
      </div>

      {/* Spacious Centered Split-Cam Modal */}
      {showAreaModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Facecam and Gameplay Areas"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-4xl bg-[#11131B] border border-[#2C3147] rounded-xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-100">
                  Edit Facecam &amp; Gameplay Regions
                </h2>
                <p className="text-xs text-zinc-400">
                  Clip #{String(clip.index).padStart(2, '0')} · Click Auto-Find Person or drag boxes manually, then apply
                </p>
              </div>
              <button
                type="button"
                aria-label="Close region editor"
                onClick={() => setShowAreaModal(false)}
                className="p-1.5 rounded-md border border-[#262B3D] text-zinc-400 hover:text-white hover:bg-[#171A26]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <SplitAreaSelector
              camCrop={camCrop}
              gameCrop={gameCrop}
              splitRatio={splitRatio}
              previewImageUrl={previewFrameUrl}
              frameOffsetSec={previewOffsetSec}
              onStepFrame={(delta) =>
                setFrameDeltaSec((prev) => Math.max(-Math.floor(startSec), prev + delta))
              }
              onSetFrameOffset={(sec) =>
                setFrameDeltaSec(Math.round(Math.max(0, sec) - startSec))
              }
              onChangeCamCrop={setCamCrop}
              onChangeGameCrop={setGameCrop}
              onChangeSplitRatio={setSplitRatio}
              onAutoDetectPerson={handleAutoDetectPerson}
              detectingPerson={detectingPerson}
              detectNote={detectNote}
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAreaModal(false)}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-zinc-100 hover:bg-white text-zinc-950 transition-colors"
              >
                Apply Regions
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
