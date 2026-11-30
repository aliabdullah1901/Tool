import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  RotateCcw,
  RefreshCw,
  Volume2,
  Undo2,
  ScanFace,
  SlidersHorizontal,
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
  MusicMood,
  ReviewStatus,
  WatermarkSize,
  WatermarkStyle,
  ZoomPunch,
} from '../shared/types';
import {
  CAPTION_TEMPLATE_META,
  DEFAULT_CAM_CROP,
  DEFAULT_GAME_CROP,
  formatSeconds,
} from '../utils/clipForge';
import {
  BRAIN_DIMENSIONS,
  computeBrainAverage,
  formatSocialCaptionPack,
  parseHighlightSegments,
} from '../utils/seoExport';
import { playHookSfxPreview } from '../utils/sfxPreview';
import { CroppedFrameView } from './CroppedFrameView';
import { SplitAreaSelector } from './SplitAreaSelector';

interface HookStudioPanelProps {
  jobId: string | null;
  sourcePath?: string | null;
  clip: ClipCandidate | null;
  onRerender: (clipIndex: number, updates: Partial<ClipCandidate>) => Promise<void>;
  onRestoreBackup: (clipIndex: number) => Promise<void>;
  onReview?: (clipIndex: number, status: ReviewStatus) => Promise<void>;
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
  onReview,
  isRerendering,
  rerenderNotice,
}) => {
  const [hookText, setHookText] = useState('');
  const [headlineText, setHeadlineText] = useState('');
  const [payoffText, setPayoffText] = useState('');
  const [payoffT, setPayoffT] = useState<string>('');
  const [hookStyle, setHookStyle] = useState<HookStyle>('kinetic_banner');
  const [zoomPunch, setZoomPunch] = useState<ZoomPunch>('snap');
  const [hookSfx, setHookSfx] = useState<HookSfx>('impact_boom');
  const [layout, setLayout] = useState<LayoutMode>('blur');
  const [captionTemplate, setCaptionTemplate] = useState<CaptionTemplate>('hormozi_pop');
  const [captionPosition, setCaptionPosition] = useState<CaptionPosition>('bottom');
  const [captionAccent, setCaptionAccent] = useState('#B8FF00');
  const [camCrop, setCamCrop] = useState<CropRect>(DEFAULT_CAM_CROP);
  const [gameCrop, setGameCrop] = useState<CropRect>(DEFAULT_GAME_CROP);
  const [splitRatio, setSplitRatio] = useState(0.38);
  const [creatorTag, setCreatorTag] = useState('');
  const [watermarkStyle, setWatermarkStyle] = useState<WatermarkStyle>('off');
  const [watermarkText, setWatermarkText] = useState('');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.25);
  const [watermarkSize, setWatermarkSize] = useState<WatermarkSize>('medium');
  const [musicMood, setMusicMood] = useState<MusicMood>('none');
  const [musicDb, setMusicDb] = useState(-22);
  const [showAreaModal, setShowAreaModal] = useState(false);
  const [showExtraControls, setShowExtraControls] = useState(false);
  const [showBrain, setShowBrain] = useState(false);
  const [showSeo, setShowSeo] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'yt' | 'ig' | null>(null);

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
    setHeadlineText(clip.headline || '');
    setPayoffText(clip.payoff_text || '');
    setPayoffT(clip.payoff_t !== undefined ? String(clip.payoff_t) : '');
    setHookStyle(clip.hook_style || 'kinetic_banner');
    setZoomPunch(clip.zoom_punch || 'snap');
    setHookSfx(clip.hook_sfx || 'impact_boom');
    setLayout(clip.layout || 'blur');
    setCaptionTemplate(clip.caption_template || 'hormozi_pop');
    setCaptionPosition(clip.caption_position || 'bottom');
    setCaptionAccent(clip.caption_accent || '#B8FF00');
    setCamCrop(clip.cam_crop || DEFAULT_CAM_CROP);
    setGameCrop(clip.game_crop || DEFAULT_GAME_CROP);
    setSplitRatio(clip.split_ratio || 0.38);
    setCreatorTag(clip.creator_tag || '');
    setWatermarkStyle(clip.watermark_style || 'off');
    setWatermarkText(clip.watermark_text || '');
    setWatermarkOpacity(clip.watermark_opacity ?? 0.25);
    setWatermarkSize(clip.watermark_size || 'medium');
    setMusicMood(clip.music_mood || 'none');
    setMusicDb(clip.music_db ?? -22);
    setStartSec(Number(clip.start.toFixed(1)));
    setEndSec(Number(clip.end.toFixed(1)));
    setFrameDeltaSec(3);
    setShowOpeningHook(true);
    setDetectNote(null);
    setPreviewImgFailed(false);
    setCopiedTarget(null);
    setReplayKey((k) => k + 1);
  }, [
    clip?.index,
    jobId,
    clip?.hook_text,
    clip?.headline,
    clip?.payoff_text,
    clip?.layout,
    clip?.caption_template,
    clip?.watermark_style,
    clip?.music_mood,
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

  const brainAvg = useMemo(() => computeBrainAverage(clip?.brain), [clip?.brain]);
  const seoPack = useMemo(
    () => (clip ? formatSocialCaptionPack(clip) : null),
    [clip]
  );

  if (!clip || !jobId || !seoPack) {
    return (
      <aside
        aria-label="9:16 Hook Studio"
        className="bg-[#101210] border border-[#202420] rounded-lg p-6 flex flex-col items-center justify-center text-center min-h-[380px]"
      >
        <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-300 font-semibold">
          9:16 Hook Studio
        </p>
        <p className="text-xs text-zinc-500 mt-1.5 max-w-xs">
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

  const cardHeadlineRaw = (headlineText || hookText || clip.title || '').trim();
  const cardHeadlineSegs = parseHighlightSegments(cardHeadlineRaw);
  const hookSegs = parseHighlightSegments(hookText);
  const wmPreviewText = (watermarkText || creatorTag || '@clipforge').trim();
  const wmSizeClass =
    watermarkSize === 'large'
      ? 'text-[11px]'
      : watermarkSize === 'small'
        ? 'text-[7px]'
        : 'text-[9px]';
  const wmPosClass =
    watermarkStyle === 'center'
      ? 'top-1/2 -translate-y-1/2 inset-x-0 text-center'
      : watermarkStyle === 'low'
        ? 'bottom-12 inset-x-0 text-center'
        : 'top-[42%] inset-x-0 text-center animate-wm-drift';

  const handleCopy = async (kind: 'yt' | 'ig') => {
    const text =
      kind === 'yt'
        ? `${seoPack.youtubeTitle}\n\n${seoPack.youtubeDescription}\n\nTags: ${seoPack.youtubeTags.join(', ')}`
        : `${seoPack.igCaption}\n\n${seoPack.igHashtags.join(' ')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(kind);
      window.setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <aside
      aria-label="9:16 Hook Studio"
      className="bg-[#101210] border border-[#202420] rounded-lg p-4 flex flex-col gap-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h2 className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-300 font-semibold">
              9:16 Hook Studio
            </h2>
            {clip.banger && (
              <span className="px-1.5 py-0.5 rounded bg-[#B8FF00]/15 border border-[#B8FF00]/40 text-[#B8FF00] text-[9px] font-mono-tabular font-bold uppercase">
                BANGER
              </span>
            )}
            {clip.mood && (
              <span className="px-1.5 py-0.5 rounded bg-[#181B18] border border-[#282C28] text-zinc-300 text-[9px] font-mono-tabular uppercase">
                {clip.mood}
              </span>
            )}
            {clip.sensitive && (
              <span
                title={clip.sensitive_reason || 'Flagged for creator review before posting'}
                className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[9px] font-mono-tabular font-semibold"
              >
                Sensitive{clip.sensitive_reason ? `: ${clip.sensitive_reason}` : ''}
              </span>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 truncate font-mono-tabular">
            Clip {clip.index} · {formatSeconds(startSec)}–{formatSeconds(endSec)}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onReview && (
            <>
              <button
                type="button"
                aria-label="Approve clip"
                onClick={() =>
                  void onReview(
                    clip.index,
                    clip.review_status === 'approved' ? 'pending' : 'approved'
                  )
                }
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                  clip.review_status === 'approved'
                    ? 'border-[#3CE87A] bg-[#3CE87A]/20 text-[#3CE87A]'
                    : 'border-[#242824] bg-[#151815] text-zinc-300 hover:border-[#3CE87A]/70 hover:text-[#3CE87A]'
                }`}
              >
                <Check className="w-3 h-3" aria-hidden="true" />
                <span>{clip.review_status === 'approved' ? 'Approved' : 'Approve'}</span>
              </button>
              <button
                type="button"
                aria-label="Reject clip"
                onClick={() =>
                  void onReview(
                    clip.index,
                    clip.review_status === 'rejected' ? 'pending' : 'rejected'
                  )
                }
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                  clip.review_status === 'rejected'
                    ? 'border-[#FF3355] bg-[#FF3355]/20 text-[#FF5C77]'
                    : 'border-[#242824] bg-[#151815] text-zinc-400 hover:border-[#FF3355]/70 hover:text-[#FF5C77]'
                }`}
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={triggerHookPreview}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-[#242824] bg-[#151815] text-zinc-300 hover:border-[#B8FF00] hover:text-[#B8FF00] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Replay</span>
          </button>
        </div>
      </div>

      {/* PDF Page-1 Side-by-Side 9:16 Preview + Quick Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-start">
        <div className="sm:col-span-5 flex justify-center">
          <div className="w-full max-w-[180px] aspect-[9/16] rounded-md overflow-hidden border border-[#282C28] bg-[#070807] relative flex items-center justify-center shadow-lg shadow-black/40">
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
                    className="relative w-full bg-gradient-to-b from-[#1C1E18] to-[#111310] border-b border-white/15 flex flex-col items-center justify-center overflow-hidden text-center"
                  >
                    {previewFrameUrl && !previewImgFailed ? (
                      <CroppedFrameView
                        src={previewFrameUrl}
                        crop={camCrop}
                        alt="Facecam preview crop"
                        onError={() => setPreviewImgFailed(true)}
                      />
                    ) : (
                      <span className="text-[10px] font-mono-tabular text-[#B8FF00] px-2">
                        FACECAM TOP ({Math.round(splitRatio * 100)}%)
                      </span>
                    )}
                  </div>
                  <div className="relative flex-1 w-full bg-gradient-to-b from-[#161914] to-[#080908] flex flex-col items-center justify-end overflow-hidden text-center">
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
              ) : layout === 'headline' ? (
                <div className="w-full h-full bg-[#060706] flex flex-col justify-center gap-2 relative">
                  <div className="px-2.5 text-center">
                    <p className="font-display text-[11px] leading-tight uppercase text-white tracking-wide">
                      {cardHeadlineSegs.map((seg, i) => (
                        <span
                          key={i}
                          style={seg.highlight ? { color: captionAccent || '#FF3355' } : undefined}
                        >
                          {seg.text}
                        </span>
                      ))}
                    </p>
                  </div>
                  <div className="w-full aspect-video border-y border-white/10 bg-gradient-to-r from-[#2D1819] via-[#312D19] to-[#1D2518] flex items-center justify-center overflow-hidden">
                    {previewFrameUrl && !previewImgFailed ? (
                      <img
                        src={previewFrameUrl}
                        alt="Headline frame preview"
                        onError={() => setPreviewImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[9px] font-mono-tabular text-zinc-300/80">
                        16:9 HEADLINE FIT
                      </span>
                    )}
                  </div>
                </div>
              ) : layout === 'meme' ? (
                <div className="w-full h-full bg-[#060706] flex flex-col justify-center relative">
                  <div className="mx-2 mb-1.5 rounded bg-[#F4F4F5] px-2.5 py-2 text-center shadow">
                    <p className="text-[10px] font-bold leading-tight text-zinc-900">
                      {cardHeadlineSegs.map((seg, i) => (
                        <span
                          key={i}
                          style={seg.highlight ? { color: '#DC2626' } : undefined}
                        >
                          {seg.text}
                        </span>
                      ))}
                    </p>
                  </div>
                  <div className="w-full aspect-video border-y border-white/10 bg-gradient-to-r from-[#2D1819] via-[#312D19] to-[#1D2518] flex items-center justify-center overflow-hidden">
                    {previewFrameUrl && !previewImgFailed ? (
                      <img
                        src={previewFrameUrl}
                        alt="Meme card preview"
                        onError={() => setPreviewImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[9px] font-mono-tabular text-zinc-300/80">
                        16:9 MEME CARD
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="w-full h-full bg-[#0A0B0A] flex items-center justify-center relative">
                  <div className="w-full aspect-video border-y border-white/10 bg-gradient-to-r from-[#2D1819] via-[#312D19] to-[#1D2518] flex items-center justify-center px-2 text-center">
                    <span className="text-[9px] font-mono-tabular text-zinc-300/80">
                      {layout === 'crop' ? '9:16 CROP' : '16:9 BLUR FIT'}
                    </span>
                  </div>
                </div>
              )}

              {!videoUrl && (
                <div className={`absolute inset-x-2 text-center pointer-events-none ${captionAlignClass}`}>
                  <div
                    className={`inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded ${
                      captionTemplate === 'boxed_dark'
                        ? 'bg-[#080908]/90 border border-white/10'
                        : ''
                    }`}
                  >
                    {STUDIO_SAMPLE_WORDS.map((word, idx) => {
                      const isActive = idx === activeWordIdx;
                      return (
                        <span
                          key={`${word}_${idx}`}
                          style={{
                            color: isActive ? captionAccent : '#F5F7F5',
                            transform:
                              isActive && captionTemplate !== 'minimal_lower'
                                ? 'scale(1.12)'
                                : 'scale(1)',
                          }}
                          className={`inline-block transition-transform duration-75 ${
                            captionTemplate === 'minimal_lower'
                              ? 'text-[10px] font-medium lowercase drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                              : 'font-display font-extrabold text-[11px] uppercase drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]'
                          }`}
                        >
                          {word}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {!videoUrl && creatorTag.trim() && (
                <div className="absolute top-2 right-2 text-[9px] font-mono-tabular text-white/65 pointer-events-none">
                  {creatorTag.trim()}
                </div>
              )}

              {!videoUrl && watermarkStyle !== 'off' && wmPreviewText && (
                <div
                  style={{ opacity: Math.min(0.6, Math.max(0.1, watermarkOpacity)) }}
                  className={`absolute pointer-events-none font-mono-tabular font-semibold tracking-wider text-white drop-shadow ${wmSizeClass} ${wmPosClass}`}
                >
                  {wmPreviewText}
                </div>
              )}

              {!videoUrl &&
                showOpeningHook &&
                hookStyle !== 'none' &&
                layout !== 'headline' &&
                layout !== 'meme' &&
                hookText.trim() && (
                  <div
                    className={`absolute inset-x-2 top-3 pointer-events-none text-center ${
                      hookStyle === 'kinetic_banner' ? 'animate-hook-pop' : ''
                    }`}
                  >
                    <span
                      className={`inline-block px-2 py-1 rounded font-display font-bold uppercase leading-tight tracking-wide shadow-md ${
                        hookStyle === 'minimal'
                          ? 'text-[10px] text-white bg-black/60'
                          : 'text-[10px] bg-[#FF3355] text-white'
                      }`}
                    >
                      {hookSegs.map((seg, i) => (
                        <span key={i} className={seg.highlight ? 'text-[#FFE600]' : ''}>
                          {seg.text}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
            </div>
          </div>
        </div>

        <div className="sm:col-span-7 space-y-2.5">
          <div>
            <label htmlFor="studio-hook-text" className="block text-[11px] text-zinc-400 mb-1">
              Hook text
            </label>
            <input
              id="studio-hook-text"
              type="text"
              value={hookText}
              maxLength={60}
              onChange={(e) => setHookText(e.target.value)}
              placeholder="MAX 6 WORDS FOR FAST READ"
              className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            />
          </div>

          <div>
            <label htmlFor="studio-caption-tpl" className="block text-[11px] text-zinc-400 mb-1">
              Caption template
            </label>
            <select
              id="studio-caption-tpl"
              value={captionTemplate}
              onChange={(e) => {
                const tpl = e.target.value as CaptionTemplate;
                setCaptionTemplate(tpl);
                setCaptionAccent(CAPTION_TEMPLATE_META[tpl].defaultAccent);
              }}
              className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            >
              {Object.entries(CAPTION_TEMPLATE_META).map(([k, meta]) => (
                <option key={k} value={k}>
                  {meta.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="studio-layout" className="block text-[11px] text-zinc-400 mb-1">
              Split-cam region / Framing
            </label>
            <select
              id="studio-layout"
              value={layout}
              onChange={(e) => setLayout(e.target.value as LayoutMode)}
              className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            >
              <option value="blur">Blurred Fullscreen</option>
              <option value="crop">Center 9:16 Crop</option>
              <option value="split_cam">Facecam top · gameplay bottom</option>
              <option value="headline">Headline Above 16:9</option>
              <option value="meme">Meme Box Above 16:9</option>
            </select>
          </div>

          {(layout === 'headline' || layout === 'meme') && (
            <div>
              <label htmlFor="studio-headline" className="block text-[11px] text-zinc-400 mb-1">
                {layout === 'meme' ? 'Meme box copy (*highlight*)' : 'Top headline (*highlight*)'}
              </label>
              <input
                id="studio-headline"
                type="text"
                value={headlineText}
                maxLength={90}
                onChange={(e) => setHeadlineText(e.target.value)}
                placeholder="HE *LOST IT* BEFORE THE TIMER HIT ZERO"
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
              />
            </div>
          )}

          {layout === 'split_cam' && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setShowAreaModal(true)}
                className="px-2 py-1.5 text-[11px] font-medium rounded border border-[#B8FF00]/50 bg-[#B8FF00]/10 text-[#B8FF00] hover:bg-[#B8FF00]/20 transition-colors"
              >
                Edit Facecam &amp; Gameplay Areas
              </button>
              <button
                type="button"
                disabled={detectingPerson}
                onClick={() => void handleAutoDetectPerson()}
                className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded border border-[#242824] bg-[#151815] text-zinc-200 hover:border-[#B8FF00] disabled:opacity-50 transition-colors"
              >
                <ScanFace className="w-3.5 h-3.5 text-[#B8FF00]" aria-hidden="true" />
                <span>{detectingPerson ? 'Finding...' : 'Auto-Find'}</span>
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={isRerendering}
            onClick={() => {
              const parsedPayoff = payoffT.trim() ? Number(payoffT) : undefined;
              void onRerender(clip.index, {
                start: startSec,
                end: endSec,
                hook_text: hookText,
                headline: headlineText,
                payoff_text: payoffText,
                payoff_t:
                  parsedPayoff !== undefined && Number.isFinite(parsedPayoff)
                    ? parsedPayoff
                    : undefined,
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
                watermark_style: watermarkStyle,
                watermark_text: watermarkText,
                watermark_opacity: watermarkOpacity,
                watermark_size: watermarkSize,
                music_mood: musicMood,
                music_db: musicDb,
              });
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-md bg-[#B8FF00] hover:bg-[#CCFF33] disabled:opacity-50 text-[#080908] transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRerendering ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isRerendering ? 'Rendering...' : 'Re-render clip'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowExtraControls((v) => !v)}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] rounded border border-[#242824] bg-[#0A0B0A] text-zinc-300 hover:border-zinc-500"
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>{showExtraControls ? 'Fewer controls' : 'Trim, SFX & Q&A'}</span>
            </button>

            {clip.backup_file && (
              <button
                type="button"
                disabled={isRerendering}
                onClick={() => void onRestoreBackup(clip.index)}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] rounded border border-[#242824] bg-[#0A0B0A] text-zinc-200 hover:border-[#B8FF00]"
              >
                <Undo2 className="w-3 h-3 text-[#B8FF00]" aria-hidden="true" />
                <span>Restore</span>
              </button>
            )}

            {videoUrl && (
              <a
                href={`${videoUrl}&download=1`}
                download={clip.file || `clip_${clip.index}.mp4`}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded border border-[#242824] bg-[#0A0B0A] text-zinc-200 hover:border-zinc-400"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>MP4</span>
              </a>
            )}
          </div>
        </div>
      </div>

      {detectNote && layout === 'split_cam' && !showAreaModal && (
        <div className="text-[11px] text-[#B8FF00] bg-[#B8FF00]/10 border border-[#B8FF00]/30 rounded px-2.5 py-1.5">
          {detectNote}
        </div>
      )}

      {showExtraControls && (
        <div className="pt-3 border-t border-[#1E221E] space-y-2.5">
          <div>
            <label htmlFor="studio-payoff-text" className="block text-[11px] text-zinc-400 mb-1">
              Ending Answer / Payoff (final 2.6s, optional for Facts &amp; Q&amp;A)
            </label>
            <input
              id="studio-payoff-text"
              type="text"
              value={payoffText}
              maxLength={60}
              onChange={(e) => setPayoffText(e.target.value)}
              placeholder="e.g. ANSWER: $4.2 BILLION"
              className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label htmlFor="studio-hook-style" className="block text-[10px] text-zinc-400 mb-1">
                Hook Anim
              </label>
              <select
                id="studio-hook-style"
                value={hookStyle}
                onChange={(e) => setHookStyle(e.target.value as HookStyle)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
              >
                <option value="kinetic_banner">Kinetic Pop</option>
                <option value="clean_top">Clean Top</option>
                <option value="minimal">Minimal</option>
                <option value="none">None</option>
              </select>
            </div>
            <div>
              <label htmlFor="studio-zoom-punch" className="block text-[10px] text-zinc-400 mb-1">
                Zoom Punch
              </label>
              <select
                id="studio-zoom-punch"
                value={zoomPunch}
                onChange={(e) => setZoomPunch(e.target.value as ZoomPunch)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
              >
                <option value="snap">Snap</option>
                <option value="slow_push">Slow Push</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div>
              <label htmlFor="studio-hook-sfx" className="block text-[10px] text-zinc-400 mb-1">
                SFX
              </label>
              <div className="flex items-center gap-1">
                <select
                  id="studio-hook-sfx"
                  value={hookSfx}
                  onChange={(e) => setHookSfx(e.target.value as HookSfx)}
                  className="w-full px-1.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
                >
                  <option value="impact_boom">Boom</option>
                  <option value="whoosh_riser">Whoosh</option>
                  <option value="glitch_pop">Glitch</option>
                  <option value="none">Off</option>
                </select>
                <button
                  type="button"
                  aria-label="Test SFX sound"
                  onClick={() => playHookSfxPreview(hookSfx)}
                  className="p-1.5 rounded bg-[#0A0B0A] border border-[#242824] text-zinc-300 hover:text-white shrink-0"
                >
                  <Volume2 className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="studio-caption-pos" className="block text-[10px] text-zinc-400 mb-1">
                Caption Pos
              </label>
              <select
                id="studio-caption-pos"
                value={captionPosition}
                onChange={(e) => setCaptionPosition(e.target.value as CaptionPosition)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
              >
                <option value="bottom">Bottom</option>
                <option value="middle">Middle</option>
                <option value="top">Top</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="studio-start" className="block text-[10px] text-zinc-400 mb-1">
                Start (sec)
              </label>
              <input
                id="studio-start"
                type="number"
                step="0.5"
                min={0}
                value={startSec}
                onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              />
            </div>
            <div>
              <label htmlFor="studio-end" className="block text-[10px] text-zinc-400 mb-1">
                End (sec)
              </label>
              <input
                id="studio-end"
                type="number"
                step="0.5"
                min={startSec + 3}
                value={endSec}
                onChange={(e) =>
                  setEndSec(Math.max(startSec + 3, Number(e.target.value) || startSec + 3))
                }
                className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              />
            </div>
            <div>
              <label htmlFor="studio-payoff-t" className="block text-[10px] text-zinc-400 mb-1">
                Payoff Zoom (s)
              </label>
              <input
                id="studio-payoff-t"
                type="number"
                step="0.5"
                min={0}
                value={payoffT}
                onChange={(e) => setPayoffT(e.target.value)}
                placeholder="auto"
                className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 placeholder:text-zinc-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="studio-wm-style" className="block text-[10px] text-zinc-400 mb-1">
                Watermark
              </label>
              <select
                id="studio-wm-style"
                value={watermarkStyle}
                onChange={(e) => setWatermarkStyle(e.target.value as WatermarkStyle)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
              >
                <option value="off">Off</option>
                <option value="drift">Drift</option>
                <option value="center">Center</option>
                <option value="low">Lower Band</option>
              </select>
            </div>
            <div>
              <label htmlFor="studio-wm-text" className="block text-[10px] text-zinc-400 mb-1">
                WM Text
              </label>
              <input
                id="studio-wm-text"
                type="text"
                maxLength={32}
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder={creatorTag || '@channel'}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 placeholder:text-zinc-600"
              />
            </div>
            <div>
              <label htmlFor="studio-music-mood" className="block text-[10px] text-zinc-400 mb-1">
                Music Bed
              </label>
              <select
                id="studio-music-mood"
                value={musicMood}
                onChange={(e) => setMusicMood(e.target.value as MusicMood)}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
              >
                <option value="none">Off</option>
                <option value="hype">Hype</option>
                <option value="emotional">Emotional</option>
                <option value="chill">Chill</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible 9-Dim Viral Brain Scorecard */}
      {clip.brain && (
        <div className="border-t border-[#1E221E] pt-2.5">
          <button
            type="button"
            aria-expanded={showBrain}
            onClick={() => setShowBrain((v) => !v)}
            className="w-full flex items-center justify-between text-xs text-zinc-300 hover:text-white py-1"
          >
            <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
              Viral Brain (9-Dim){brainAvg !== null ? ` · ${brainAvg}/10` : ''}
            </span>
            {showBrain ? (
              <ChevronUp className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            )}
          </button>

          {showBrain && (
            <div className="mt-2 space-y-1.5 bg-[#0A0B0A] border border-[#1E221E] rounded-md p-2.5">
              {BRAIN_DIMENSIONS.map(({ key, label }) => {
                const val = Number(clip.brain?.[key] || 0);
                const pct = Math.min(100, Math.max(0, Math.round((val / 10) * 100)));
                return (
                  <div key={key} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                    <span className="col-span-4 text-zinc-400 truncate">{label}</span>
                    <div className="col-span-6 h-1.5 rounded-full bg-[#171B17] overflow-hidden">
                      <div
                        className="h-full bg-[#B8FF00] rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right font-mono-tabular text-zinc-200">
                      {val.toFixed(1)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Social SEO & Export Pack */}
      <div className="border-t border-[#1E221E] pt-2.5">
        <button
          type="button"
          aria-expanded={showSeo}
          onClick={() => setShowSeo((v) => !v)}
          className="w-full flex items-center justify-between text-xs text-zinc-300 hover:text-white py-1"
        >
          <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
            Social SEO &amp; Export
          </span>
          {showSeo ? (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
          )}
        </button>

        {showSeo && (
          <div className="mt-2 space-y-2.5 bg-[#0A0B0A] border border-[#1E221E] rounded-md p-3 text-xs">
            <div className="space-y-1">
              <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">
                YouTube Shorts
              </div>
              <div className="text-xs font-semibold text-zinc-100">{seoPack.youtubeTitle}</div>
              <p className="text-[11px] text-zinc-400 whitespace-pre-line leading-relaxed">
                {seoPack.youtubeDescription}
              </p>
              <div className="text-[10px] font-mono-tabular text-zinc-500">
                Tags: {seoPack.youtubeTags.join(', ')}
              </div>
            </div>

            <div className="pt-2 border-t border-[#1A1E1A] space-y-1">
              <div className="text-[10px] font-mono-tabular uppercase text-zinc-500">
                Instagram Reels / TikTok
              </div>
              <div className="text-xs text-zinc-200">{seoPack.igCaption}</div>
              <div className="text-[11px] font-mono-tabular text-[#B8FF00]/90">
                {seoPack.igHashtags.join(' ')}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => void handleCopy('yt')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-[#242824] bg-[#141714] text-zinc-200 hover:border-[#B8FF00]"
              >
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>{copiedTarget === 'yt' ? 'Copied YT!' : 'Copy YT'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopy('ig')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-[#242824] bg-[#141714] text-zinc-200 hover:border-[#B8FF00]"
              >
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>{copiedTarget === 'ig' ? 'Copied IG!' : 'Copy IG/TikTok'}</span>
              </button>
              <a
                href={`/api/jobs/${encodeURIComponent(jobId)}/clips/${clip.index}/caption.txt`}
                download={`clip_${String(clip.index).padStart(2, '0')}_seo.txt`}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border border-[#242824] bg-[#141714] text-zinc-200 hover:border-[#B8FF00] ml-auto"
              >
                <FileText className="w-3 h-3" aria-hidden="true" />
                <span>Download .txt</span>
              </a>
            </div>
          </div>
        )}
      </div>

      {rerenderNotice && (
        <div className="text-[11px] text-[#3CE87A] bg-[#3CE87A]/10 border border-[#3CE87A]/30 rounded px-2.5 py-1.5">
          {rerenderNotice}
        </div>
      )}

      {/* Spacious Centered Split-Cam Modal */}
      {showAreaModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Facecam and Gameplay Areas"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-4xl bg-[#101210] border border-[#262B26] rounded-xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg text-zinc-100 tracking-wide">
                  EDIT FACECAM &amp; GAMEPLAY REGIONS
                </h2>
                <p className="text-xs text-zinc-400">
                  Clip #{String(clip.index).padStart(2, '0')} · Click Auto-Find Person or drag boxes manually, then apply
                </p>
              </div>
              <button
                type="button"
                aria-label="Close region editor"
                onClick={() => setShowAreaModal(false)}
                className="p-1.5 rounded-md border border-[#262B26] text-zinc-400 hover:text-white hover:bg-[#191D19]"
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
                className="px-4 py-2 text-xs font-bold rounded-md bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908] transition-colors"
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
