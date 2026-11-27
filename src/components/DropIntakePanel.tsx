import React, { useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  Link2,
  Play,
  Layers,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  CampaignPreset,
  CaptionPosition,
  CaptionTemplate,
  CropRect,
  EncoderMode,
  HookSfx,
  HookStyle,
  JobOptions,
  LayoutMode,
  WhisperBackend,
  ZoomPunch,
} from '../shared/types';
import { CAPTION_TEMPLATE_META, detectPlatformClient } from '../utils/clipForge';
import { SplitAreaSelector } from './SplitAreaSelector';
import { StyleSamplePreview } from './StyleSamplePreview';

interface DropIntakePanelProps {
  campaign: CampaignPreset;
  options: JobOptions;
  onChangeOptions: (next: JobOptions) => void;
  sourceInput: string;
  onChangeSourceInput: (val: string) => void;
  uploadedSource: { path: string; filename: string; sizeBytes: number } | null;
  onClearUploadedSource: () => void;
  onFileSelected: (file: File) => void;
  uploadProgress: number | null;
  onLaunch: () => void;
  onLoadSample: () => void;
  isLaunching: boolean;
  validationError: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
}

const ACCENT_SWATCHES = ['#FFE600', '#FFFFFF', '#38BDF8', '#4ADE80', '#A78BFA'];

export const DropIntakePanel: React.FC<DropIntakePanelProps> = ({
  campaign,
  options,
  onChangeOptions,
  sourceInput,
  onChangeSourceInput,
  uploadedSource,
  onClearUploadedSource,
  onFileSelected,
  uploadProgress,
  onLaunch,
  onLoadSample,
  isLaunching,
  validationError,
  fileInputRef,
}) => {
  const [dragging, setDragging] = useState(false);
  const [showCustom, setShowCustom] = useState(options.layout === 'split_cam');
  const [previewOffsetSec, setPreviewOffsetSec] = useState(5);
  const [detectingPerson, setDetectingPerson] = useState(false);
  const [detectNote, setDetectNote] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const detection = detectPlatformClient(sourceInput);

  useEffect(() => {
    if (options.layout === 'split_cam') {
      setShowCustom(true);
    }
  }, [options.layout]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
  };

  const localPath =
    uploadedSource?.path || (detection.platform === 'local_file' ? sourceInput.trim() : '');

  const previewFrameUrl = localPath
    ? `/api/preview-frame?path=${encodeURIComponent(localPath)}&t=${previewOffsetSec}`
    : detection.valid && detection.platform !== 'local_file'
      ? `/api/preview-frame?url=${encodeURIComponent(sourceInput.trim())}&t=${previewOffsetSec}`
      : null;

  const handleAutoDetectPerson = async () => {
    if (!localPath) {
      setDetectNote('Upload or specify a local video path first (or enable Auto-find on run).');
      return;
    }
    setDetectingPerson(true);
    setDetectNote(null);
    try {
      const res = await fetch('/api/detect-person', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: localPath, t: previewOffsetSec }),
      });
      const data = (await res.json()) as {
        cam_crop?: CropRect;
        game_crop?: CropRect;
        confidence?: number;
        method?: string;
        error?: string;
      };
      if (!res.ok) {
        setDetectNote(data.error || 'Could not detect webcam in frame.');
        return;
      }
      if (data.cam_crop) {
        onChangeOptions({
          ...options,
          camCrop: data.cam_crop,
          gameCrop: data.game_crop || options.gameCrop,
        });
        setDetectNote(
          `Found person (${Math.round((data.confidence || 0) * 100)}% via ${data.method || 'scan'})`
        );
      }
    } catch {
      setDetectNote('Detection request failed.');
    } finally {
      setDetectingPerson(false);
    }
  };

  return (
    <section
      aria-label="Drop and Launch Stream"
      className="bg-[#11131B] border border-[#232738] rounded-lg p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-zinc-100">
            Drop VOD or Paste Stream Link
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Active preset: <span className="text-zinc-200 font-medium">{campaign.name}</span> · Supports Twitch VODs/Clips, YouTube, Kick, and local recordings
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2C3147] text-zinc-200 hover:bg-[#171A26] hover:border-[#6366F1]/70 transition-colors whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
            <span>Load Sample Batch</span>
          </button>
          <button
            type="button"
            onClick={onLaunch}
            disabled={isLaunching || uploadProgress !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>{isLaunching ? 'Starting...' : 'Run Clipper'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Dropzone */}
        <div className="xl:col-span-3 flex flex-col">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex-1 rounded-md border border-dashed p-4 flex flex-col justify-center items-center text-center transition-colors ${
              dragging
                ? 'border-[#6366F1] bg-[#6366F1]/10'
                : 'border-[#2C3147] bg-[#0B0D14] hover:border-zinc-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,.mp4,.mkv,.mov,.webm"
              className="sr-only"
              id="vod-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onFileSelected(file);
              }}
            />
            <UploadCloud className="w-6 h-6 text-[#818CF8] mb-2" aria-hidden="true" />
            {uploadProgress !== null ? (
              <div className="w-full max-w-xs">
                <div className="text-xs font-medium text-zinc-200 mb-1.5 font-mono-tabular">
                  Uploading VOD... {uploadProgress}%
                </div>
                <div className="h-1.5 w-full bg-[#1B1F2E] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#6366F1] transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            ) : uploadedSource ? (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-emerald-400 truncate max-w-[230px]">
                  {uploadedSource.filename}
                </div>
                <div className="text-[11px] text-zinc-400 font-mono-tabular">
                  {formatBytes(uploadedSource.sizeBytes)} · Uploaded locally
                </div>
                <button
                  type="button"
                  onClick={onClearUploadedSource}
                  className="text-[11px] text-zinc-300 underline hover:text-white mt-1"
                >
                  Clear file
                </button>
              </div>
            ) : (
              <div>
                <p className="text-xs font-medium text-zinc-200">
                  Drag &amp; drop MP4 / MKV / MOV here
                </p>
                <label
                  htmlFor="vod-file-input"
                  className="inline-block mt-1.5 text-xs text-[#818CF8] hover:underline cursor-pointer font-medium"
                >
                  or browse local video file
                </label>
              </div>
            )}
          </div>
        </div>

        {/* URL + Campaign Options */}
        <div className="xl:col-span-6 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="stream-url-input" className="text-xs font-medium text-zinc-300">
                Stream URL or Local Disk Path
              </label>
              <span className="text-[11px] text-zinc-400 font-mono-tabular">
                {uploadedSource
                  ? 'Local Upload · Ready'
                  : `${detection.label}${detection.chatReplaySupported ? ' · Chat Replay Supported' : ''}`}
              </span>
            </div>
            <div className="relative flex items-center">
              <Link2
                className="w-4 h-4 text-zinc-500 absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={urlInputRef}
                id="stream-url-input"
                type="text"
                value={sourceInput}
                disabled={Boolean(uploadedSource)}
                onChange={(e) => onChangeSourceInput(e.target.value)}
                placeholder="https://www.twitch.tv/videos/... or https://youtube.com/live/... or C:\VODs\stream.mp4"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-md bg-[#0B0D14] border border-[#262B3D] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#6366F1] disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="opt-hook-style" className="block text-[11px] text-zinc-400 mb-1">
                0–3s Hook Text
              </label>
              <select
                id="opt-hook-style"
                value={options.hookStyle}
                onChange={(e) =>
                  onChangeOptions({ ...options, hookStyle: e.target.value as HookStyle })
                }
                className="w-full px-2 py-1.5 text-xs rounded-md bg-[#0B0D14] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
              >
                <option value="kinetic_banner">Kinetic Pop Banner</option>
                <option value="clean_top">Clean Top Plate</option>
                <option value="minimal">Minimal Fade</option>
                <option value="none">Off</option>
              </select>
            </div>

            <div>
              <label htmlFor="opt-zoom-punch" className="block text-[11px] text-zinc-400 mb-1">
                Zoom Punch
              </label>
              <select
                id="opt-zoom-punch"
                value={options.zoomPunch}
                onChange={(e) =>
                  onChangeOptions({ ...options, zoomPunch: e.target.value as ZoomPunch })
                }
                className="w-full px-2 py-1.5 text-xs rounded-md bg-[#0B0D14] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
              >
                <option value="snap">Snap Punch</option>
                <option value="slow_push">Slow Push</option>
                <option value="off">Off</option>
              </select>
            </div>

            <div>
              <label htmlFor="opt-hook-sfx" className="block text-[11px] text-zinc-400 mb-1">
                Opening SFX
              </label>
              <select
                id="opt-hook-sfx"
                value={options.hookSfx}
                onChange={(e) =>
                  onChangeOptions({ ...options, hookSfx: e.target.value as HookSfx })
                }
                className="w-full px-2 py-1.5 text-xs rounded-md bg-[#0B0D14] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
              >
                <option value="impact_boom">Impact Boom</option>
                <option value="whoosh_riser">Whoosh Riser</option>
                <option value="glitch_pop">Glitch Pop</option>
                <option value="none">Off</option>
              </select>
            </div>

            <div>
              <label htmlFor="opt-layout" className="block text-[11px] text-zinc-400 mb-1">
                9:16 Framing
              </label>
              <select
                id="opt-layout"
                value={options.layout}
                onChange={(e) =>
                  onChangeOptions({ ...options, layout: e.target.value as LayoutMode })
                }
                className="w-full px-2 py-1.5 text-xs rounded-md bg-[#0B0D14] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
              >
                <option value="blur">Blurred Fullscreen</option>
                <option value="crop">Center 9:16 Crop</option>
                <option value="split_cam">Split Cam + Game</option>
              </select>
            </div>
          </div>

          {/* Always-Visible Caption Bar */}
          <div className="rounded-md border border-[#232738] bg-[#0B0D14]/80 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-zinc-300">Caption Bar</span>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-zinc-500">Accent:</span>
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Select accent color ${hex}`}
                    onClick={() => onChangeOptions({ ...options, captionAccent: hex })}
                    style={{ backgroundColor: hex }}
                    className={`w-3.5 h-3.5 rounded-sm border transition-transform ${
                      options.captionAccent === hex ? 'border-white scale-115' : 'border-zinc-700'
                    }`}
                  />
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="opt-caption-tpl" className="block text-[10px] text-zinc-400 mb-1">
                  Caption Style
                </label>
                <select
                  id="opt-caption-tpl"
                  value={options.captionTemplate}
                  onChange={(e) => {
                    const tpl = e.target.value as CaptionTemplate;
                    onChangeOptions({
                      ...options,
                      captionTemplate: tpl,
                      captionAccent: CAPTION_TEMPLATE_META[tpl].defaultAccent,
                    });
                  }}
                  className="w-full px-2 py-1.5 text-xs rounded bg-[#11131B] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
                >
                  {Object.entries(CAPTION_TEMPLATE_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="opt-caption-pos" className="block text-[10px] text-zinc-400 mb-1">
                  Position
                </label>
                <select
                  id="opt-caption-pos"
                  value={options.captionPosition}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      captionPosition: e.target.value as CaptionPosition,
                    })
                  }
                  className="w-full px-2 py-1.5 text-xs rounded bg-[#11131B] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
                >
                  <option value="bottom">Bottom Safe</option>
                  <option value="middle">Middle Seam</option>
                  <option value="top">Upper Third</option>
                </select>
              </div>

              <div>
                <label htmlFor="opt-words-line" className="block text-[10px] text-zinc-400 mb-1">
                  Words / Cue
                </label>
                <select
                  id="opt-words-line"
                  value={options.wordsPerLine}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      wordsPerLine: Number(e.target.value) as 2 | 3 | 4,
                    })
                  }
                  className="w-full px-2 py-1.5 text-xs rounded bg-[#11131B] border border-[#262B3D] text-zinc-200 focus:outline-none focus:border-[#6366F1]"
                >
                  <option value={2}>2 words</option>
                  <option value={3}>3 words</option>
                  <option value={4}>4 words</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-1.5 text-zinc-300">
                <span className="text-zinc-400">Clips:</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={options.top}
                  onChange={(e) =>
                    onChangeOptions({ ...options, top: Math.max(1, Number(e.target.value) || 8) })
                  }
                  className="w-11 px-1.5 py-1 rounded bg-[#0B0D14] border border-[#262B3D] font-mono-tabular text-center text-zinc-100"
                />
              </label>

              <label className="flex items-center gap-1.5 text-zinc-300">
                <span className="text-zinc-400">STT:</span>
                <select
                  value={options.whisperBackend}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      whisperBackend: e.target.value as WhisperBackend,
                    })
                  }
                  className="px-2 py-1 rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
                >
                  <option value="auto">Auto</option>
                  <option value="api">Whisper API</option>
                  <option value="local">Local GPU/CPU</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-zinc-300">
                <span className="text-zinc-400">Encoder:</span>
                <select
                  value={options.encoder}
                  onChange={(e) =>
                    onChangeOptions({ ...options, encoder: e.target.value as EncoderMode })
                  }
                  className="px-2 py-1 rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
                >
                  <option value="auto">Auto</option>
                  <option value="nvenc">NVENC GPU</option>
                  <option value="cpu">CPU libx264</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2.5">
              <label className="inline-flex items-center gap-1.5 text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.noChat}
                  onChange={(e) => onChangeOptions({ ...options, noChat: e.target.checked })}
                  className="rounded border-[#262B3D] bg-[#0B0D14] accent-[#6366F1]"
                />
                <span>No chat</span>
              </label>

              <button
                type="button"
                aria-expanded={showCustom}
                onClick={() => setShowCustom((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#2C3147] bg-[#0B0D14] text-zinc-300 hover:text-white hover:border-[#6366F1] transition-colors whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3 h-3 text-[#818CF8]" aria-hidden="true" />
                <span>Customize</span>
                {showCustom ? (
                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Live 9:16 Style Sample Card */}
        <div className="xl:col-span-3">
          <StyleSamplePreview options={options} previewImageUrl={previewFrameUrl} />
        </div>
      </div>

      {/* Expanded Timing, Tag & Split-Cam Area Selector */}
      {showCustom && (
        <div className="mt-4 pt-4 border-t border-[#232738] space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="opt-hook-dur" className="block text-[11px] text-zinc-400 mb-1">
                Hook Duration (s)
              </label>
              <input
                id="opt-hook-dur"
                type="number"
                step="0.2"
                min={1.5}
                max={5.0}
                value={options.hookDuration}
                onChange={(e) =>
                  onChangeOptions({
                    ...options,
                    hookDuration: Math.min(5, Math.max(1.5, Number(e.target.value) || 2.8)),
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
              />
            </div>

            <div>
              <label htmlFor="opt-fps" className="block text-[11px] text-zinc-400 mb-1">
                Output FPS
              </label>
              <select
                id="opt-fps"
                value={options.fps}
                onChange={(e) =>
                  onChangeOptions({ ...options, fps: Number(e.target.value) === 60 ? 60 : 30 })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value={30}>30 fps (fast)</option>
                <option value={60}>60 fps (smooth)</option>
              </select>
            </div>

            <div>
              <label htmlFor="opt-creator-tag" className="block text-[11px] text-zinc-400 mb-1">
                Creator Tag
              </label>
              <input
                id="opt-creator-tag"
                type="text"
                maxLength={32}
                value={options.creatorTag}
                onChange={(e) => onChangeOptions({ ...options, creatorTag: e.target.value })}
                placeholder="@channel"
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100 placeholder:text-zinc-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5 text-zinc-300">
                <span className="text-[11px] text-zinc-400">Clip Range:</span>
                <input
                  type="number"
                  min={8}
                  max={60}
                  value={options.minDur}
                  onChange={(e) =>
                    onChangeOptions({ ...options, minDur: Math.max(8, Number(e.target.value) || 15) })
                  }
                  aria-label="Min clip duration"
                  className="w-12 px-1.5 py-1 rounded bg-[#0B0D14] border border-[#262B3D] font-mono-tabular text-center text-zinc-100"
                />
                <span className="text-zinc-500">–</span>
                <input
                  type="number"
                  min={15}
                  max={180}
                  value={options.maxDur}
                  onChange={(e) =>
                    onChangeOptions({ ...options, maxDur: Math.max(15, Number(e.target.value) || 65) })
                  }
                  aria-label="Max clip duration"
                  className="w-12 px-1.5 py-1 rounded bg-[#0B0D14] border border-[#262B3D] font-mono-tabular text-center text-zinc-100"
                />
                <span className="text-[11px] text-zinc-500">sec</span>
              </label>

              <label className="flex items-center gap-1.5 text-zinc-300">
                <span className="text-[11px] text-zinc-400">Zoom Scale:</span>
                <input
                  type="number"
                  step="0.02"
                  min={1.04}
                  max={1.28}
                  value={options.zoomIntensity}
                  onChange={(e) =>
                    onChangeOptions({
                      ...options,
                      zoomIntensity: Math.min(1.28, Math.max(1.04, Number(e.target.value) || 1.14)),
                    })
                  }
                  className="w-14 px-1.5 py-1 rounded bg-[#0B0D14] border border-[#262B3D] font-mono-tabular text-center text-zinc-100"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {options.layout === 'split_cam' && (
                <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(options.autoCam)}
                    onChange={(e) => onChangeOptions({ ...options, autoCam: e.target.checked })}
                    className="rounded border-[#262B3D] bg-[#0B0D14] accent-[#6366F1]"
                  />
                  <span className="text-[11px]">Auto-find person in clip</span>
                </label>
              )}

              <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.audioNormalize}
                  onChange={(e) => onChangeOptions({ ...options, audioNormalize: e.target.checked })}
                  className="rounded border-[#262B3D] bg-[#0B0D14] accent-[#6366F1]"
                />
                <span className="text-[11px]">Normalize loudness (EBU R128)</span>
              </label>
            </div>
          </div>

          {options.layout === 'split_cam' && (
            <SplitAreaSelector
              camCrop={options.camCrop}
              gameCrop={options.gameCrop}
              splitRatio={options.splitRatio}
              previewImageUrl={previewFrameUrl}
              frameOffsetSec={previewOffsetSec}
              onStepFrame={(delta) => setPreviewOffsetSec((prev) => Math.max(0, prev + delta))}
              onSetFrameOffset={(sec) => setPreviewOffsetSec(Math.max(0, sec))}
              onChangeCamCrop={(camCrop) => onChangeOptions({ ...options, camCrop })}
              onChangeGameCrop={(gameCrop) => onChangeOptions({ ...options, gameCrop })}
              onChangeSplitRatio={(splitRatio) => onChangeOptions({ ...options, splitRatio })}
              onAutoDetectPerson={handleAutoDetectPerson}
              detectingPerson={detectingPerson}
              detectNote={detectNote}
            />
          )}
        </div>
      )}

      {validationError && (
        <div
          role="alert"
          className="mt-3 px-3 py-2 rounded-md border border-rose-500/40 bg-rose-950/30 text-xs text-rose-300"
        >
          {validationError}
        </div>
      )}
    </section>
  );
};
