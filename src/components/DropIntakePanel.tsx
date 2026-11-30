import React, { useEffect, useRef, useState } from 'react';
import {
  Link2,
  Upload,
  Play,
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
  MusicMood,
  WatermarkSize,
  WatermarkStyle,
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

const ACCENT_SWATCHES = ['#FF3355', '#FFFFFF', '#B8FF00', '#38BDF8', '#E879F9'];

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
    <section aria-label="Drop and Launch Stream" className="space-y-4">
      {/* Hero Intake Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-lg border p-4 sm:p-5 transition-colors ${
          dragging
            ? 'border-[#B8FF00] bg-[#141A10]'
            : 'border-[#202420] bg-[#0E100E]'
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

        <div className="flex flex-wrap items-center gap-3 mb-3">
          <h1 className="font-display text-3xl sm:text-4xl tracking-tight text-zinc-100 leading-none uppercase">
            DROP THE <span className="text-[#B8FF00]">VOD.</span>
          </h1>
          <span className="px-2.5 py-0.5 rounded border border-[#B8FF00]/35 bg-[#B8FF00]/10 text-[#B8FF00] text-[11px] font-medium whitespace-nowrap">
            {campaign.name}
          </span>
          <span className="ml-auto hidden sm:inline text-[11px] font-mono-tabular text-zinc-500">
            {uploadedSource
              ? `${uploadedSource.filename} (${formatBytes(uploadedSource.sizeBytes)})`
              : detection.valid
                ? `${detection.label}${detection.chatReplaySupported ? ' · Chat Replay' : ''}`
                : 'Twitch · YouTube · Kick · Local MP4/MKV'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 flex items-center">
            <Link2
              className="w-4 h-4 text-zinc-500 absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={urlInputRef}
              id="stream-url-input"
              type="text"
              aria-label="Stream URL or Local Disk Path"
              value={sourceInput}
              disabled={Boolean(uploadedSource)}
              onChange={(e) => onChangeSourceInput(e.target.value)}
              placeholder="Paste a Twitch, YouTube or Kick link — or drop an MP4 / MKV / MOV..."
              className="w-full h-11 pl-9 pr-20 text-xs rounded-md bg-[#080908] border border-[#242824] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#B8FF00] disabled:opacity-60"
            />
            <div className="absolute right-2 flex items-center gap-1.5">
              {uploadedSource && (
                <button
                  type="button"
                  onClick={onClearUploadedSource}
                  className="px-2 py-1 text-[10px] font-mono-tabular rounded bg-[#181B18] border border-[#2C322C] text-zinc-300 hover:text-white"
                >
                  Clear
                </button>
              )}
              <label
                htmlFor="vod-file-input"
                title="Browse local video file"
                className="p-1.5 rounded hover:bg-[#1A1D1A] text-zinc-400 hover:text-[#B8FF00] cursor-pointer transition-colors"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span className="sr-only">or browse local video file</span>
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={onLaunch}
            disabled={isLaunching || uploadProgress !== null}
            className="h-11 px-5 inline-flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wide rounded-md bg-[#B8FF00] hover:bg-[#CCFF33] disabled:opacity-50 text-[#080908] transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>{isLaunching ? 'Starting...' : 'Run Clipper'}</span>
          </button>
        </div>

        {uploadProgress !== null && (
          <div className="mt-2.5 flex items-center gap-3">
            <div className="h-1.5 flex-1 bg-[#1A1D1A] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#B8FF00] transition-all"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <span className="text-[11px] font-mono-tabular text-[#B8FF00]">
              Uploading {uploadProgress}%
            </span>
          </div>
        )}

        {/* Compact Control Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-zinc-400">
              <span>Clips:</span>
              <input
                type="number"
                aria-label="Clips:"
                min={1}
                max={20}
                value={options.top}
                onChange={(e) =>
                  onChangeOptions({ ...options, top: Math.max(1, Number(e.target.value) || 8) })
                }
                className="w-11 px-1.5 py-1 rounded bg-[#141714] border border-[#242824] font-mono-tabular text-center text-zinc-100"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-zinc-400">
              <span>STT:</span>
              <select
                aria-label="STT:"
                value={options.whisperBackend}
                onChange={(e) =>
                  onChangeOptions({
                    ...options,
                    whisperBackend: e.target.value as WhisperBackend,
                  })
                }
                className="px-2 py-1 rounded bg-[#141714] border border-[#242824] text-zinc-200"
              >
                <option value="auto">Auto</option>
                <option value="api">Whisper API</option>
                <option value="local">Local GPU/CPU</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-zinc-400">
              <span>Encoder:</span>
              <select
                aria-label="Encoder:"
                value={options.encoder}
                onChange={(e) =>
                  onChangeOptions({ ...options, encoder: e.target.value as EncoderMode })
                }
                className="px-2 py-1 rounded bg-[#141714] border border-[#242824] text-zinc-200"
              >
                <option value="auto">Auto</option>
                <option value="nvenc">NVENC GPU</option>
                <option value="qsv">Intel QSV</option>
                <option value="amf">AMD AMF</option>
                <option value="videotoolbox">Apple VideoToolbox</option>
                <option value="cpu">CPU libx264</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2 text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={options.noChat}
                onChange={(e) => onChangeOptions({ ...options, noChat: e.target.checked })}
                className="rounded border-[#2A2F2A] bg-[#141714] accent-[#B8FF00]"
              />
              <span>No chat</span>
            </label>
          </div>

          <button
            type="button"
            onClick={onLoadSample}
            className="text-xs text-zinc-400 hover:text-[#B8FF00] transition-colors whitespace-nowrap"
          >
            Load sample batch
          </button>
        </div>

        {validationError && (
          <div
            role="alert"
            className="mt-3 px-3 py-2 rounded-md border border-[#FF3355]/40 bg-[#FF3355]/10 text-xs text-rose-200"
          >
            {validationError}
          </div>
        )}
      </div>

      {/* Clip Style & Live 9:16 Preview Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-8 bg-[#101210] border border-[#202420] rounded-lg p-4 space-y-4">
          <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-400 font-semibold">
            Clip Style
          </div>

          {/* HOOK (0-3S) */}
          <div className="space-y-2">
            <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
              Hook (0–3s)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="opt-hook-style" className="block text-[11px] text-zinc-400 mb-1">
                  Hook text
                </label>
                <select
                  id="opt-hook-style"
                  value={options.hookStyle}
                  onChange={(e) =>
                    onChangeOptions({ ...options, hookStyle: e.target.value as HookStyle })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value="kinetic_banner">Kinetic Pop Banner</option>
                  <option value="clean_top">Clean Top Plate</option>
                  <option value="minimal">Minimal Fade</option>
                  <option value="none">Off</option>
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
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value="impact_boom">Impact Boom</option>
                  <option value="whoosh_riser">Whoosh Riser</option>
                  <option value="glitch_pop">Glitch Pop</option>
                  <option value="none">Off</option>
                </select>
              </div>
            </div>
          </div>

          {/* MOTION & FRAMING */}
          <div className="space-y-2 pt-2 border-t border-[#1B1E1B]">
            <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
              Motion &amp; Framing
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="opt-zoom-punch" className="block text-[11px] text-zinc-400 mb-1">
                  Zoom punch
                </label>
                <select
                  id="opt-zoom-punch"
                  value={options.zoomPunch}
                  onChange={(e) =>
                    onChangeOptions({ ...options, zoomPunch: e.target.value as ZoomPunch })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value="snap">Snap Punch</option>
                  <option value="slow_push">Slow Push</option>
                  <option value="off">Off</option>
                </select>
              </div>
              <div>
                <label htmlFor="opt-layout" className="block text-[11px] text-zinc-400 mb-1">
                  9:16 framing
                </label>
                <select
                  id="opt-layout"
                  value={options.layout}
                  onChange={(e) =>
                    onChangeOptions({ ...options, layout: e.target.value as LayoutMode })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value="blur">Blurred Fullscreen</option>
                  <option value="crop">Center 9:16 Crop</option>
                  <option value="split_cam">Split Cam + Game</option>
                  <option value="headline">Headline Above 16:9</option>
                  <option value="meme">Meme Box Above 16:9</option>
                </select>
              </div>
            </div>
          </div>

          {/* CAPTIONS */}
          <div className="space-y-2.5 pt-2 border-t border-[#1B1E1B]">
            <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
              Captions
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="opt-caption-tpl" className="block text-[11px] text-zinc-400 mb-1">
                  Style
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
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  {Object.entries(CAPTION_TEMPLATE_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="opt-caption-pos" className="block text-[11px] text-zinc-400 mb-1">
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
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value="bottom">Bottom Safe</option>
                  <option value="middle">Middle Seam</option>
                  <option value="top">Upper Third</option>
                </select>
              </div>

              <div>
                <label htmlFor="opt-words-line" className="block text-[11px] text-zinc-400 mb-1">
                  Words / cue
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
                  className="w-full px-2.5 py-2 text-xs rounded-md bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
                >
                  <option value={2}>2 words</option>
                  <option value={3}>3 words</option>
                  <option value={4}>4 words</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-400">Accent</span>
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Select accent color ${hex}`}
                    onClick={() => onChangeOptions({ ...options, captionAccent: hex })}
                    style={{ backgroundColor: hex }}
                    className={`w-4 h-4 rounded-[3px] border transition-transform ${
                      options.captionAccent === hex ? 'border-white scale-115' : 'border-[#2E332E]'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Advanced Options Accordion */}
          <div className="pt-1">
            <button
              type="button"
              aria-expanded={showCustom}
              onClick={() => setShowCustom((v) => !v)}
              className="w-full px-3 py-2 rounded-md border border-[#202420] bg-[#0B0D0B] flex items-center justify-between text-xs text-zinc-300 hover:border-[#B8FF00]/50 hover:text-white transition-colors"
            >
              <span>Advanced options</span>
              {showCustom ? (
                <ChevronUp className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
              )}
            </button>

            {showCustom && (
              <div className="mt-3 pt-3 border-t border-[#1E221E] space-y-3.5">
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
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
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
                      className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200"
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
                      className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 placeholder:text-zinc-500"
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
                        className="w-12 px-1.5 py-1 rounded bg-[#0A0B0A] border border-[#242824] font-mono-tabular text-center text-zinc-100"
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
                        className="w-12 px-1.5 py-1 rounded bg-[#0A0B0A] border border-[#242824] font-mono-tabular text-center text-zinc-100"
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
                        className="w-14 px-1.5 py-1 rounded bg-[#0A0B0A] border border-[#242824] font-mono-tabular text-center text-zinc-100"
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
                          className="rounded border-[#2A2F2A] bg-[#0A0B0A] accent-[#B8FF00]"
                        />
                        <span className="text-[11px]">Auto-find person in clip</span>
                      </label>
                    )}

                    <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={options.audioNormalize}
                        onChange={(e) =>
                          onChangeOptions({ ...options, audioNormalize: e.target.checked })
                        }
                        className="rounded border-[#2A2F2A] bg-[#0A0B0A] accent-[#B8FF00]"
                      />
                      <span className="text-[11px]">Normalize loudness (EBU R128)</span>
                    </label>

                    <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={options.launchMode}
                        onChange={(e) =>
                          onChangeOptions({ ...options, launchMode: e.target.checked })
                        }
                        className="rounded border-[#2A2F2A] bg-[#0A0B0A] accent-[#B8FF00]"
                      />
                      <span className="text-[11px]">First-Look Launch Mode</span>
                    </label>
                  </div>
                </div>

                {/* Safe-band Watermark & Ducked Music Bed */}
                <div className="pt-3 border-t border-[#1B1E1B] grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
                      Dynamic Watermark
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="opt-wm-style" className="block text-[11px] text-zinc-400 mb-1">
                          Placement
                        </label>
                        <select
                          id="opt-wm-style"
                          value={options.watermarkStyle}
                          onChange={(e) =>
                            onChangeOptions({
                              ...options,
                              watermarkStyle: e.target.value as WatermarkStyle,
                            })
                          }
                          className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
                        >
                          <option value="off">Off</option>
                          <option value="drift">Drift</option>
                          <option value="center">Center</option>
                          <option value="low">Lower Band</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="opt-wm-size" className="block text-[11px] text-zinc-400 mb-1">
                          Size
                        </label>
                        <select
                          id="opt-wm-size"
                          value={options.watermarkSize}
                          onChange={(e) =>
                            onChangeOptions({
                              ...options,
                              watermarkSize: e.target.value as WatermarkSize,
                            })
                          }
                          className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
                        >
                          <option value="small">Small</option>
                          <option value="medium">Medium</option>
                          <option value="large">Large</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="opt-wm-text" className="block text-[11px] text-zinc-400 mb-1">
                          Watermark Text
                        </label>
                        <input
                          id="opt-wm-text"
                          type="text"
                          maxLength={32}
                          value={options.watermarkText}
                          onChange={(e) =>
                            onChangeOptions({ ...options, watermarkText: e.target.value })
                          }
                          placeholder={options.creatorTag || '@channel'}
                          className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 placeholder:text-zinc-500"
                        />
                      </div>
                      <div>
                        <label htmlFor="opt-wm-opacity" className="block text-[11px] text-zinc-400 mb-1">
                          Opacity ({Math.round(options.watermarkOpacity * 100)}%)
                        </label>
                        <input
                          id="opt-wm-opacity"
                          type="range"
                          min={0.1}
                          max={0.6}
                          step={0.05}
                          value={options.watermarkOpacity}
                          onChange={(e) =>
                            onChangeOptions({
                              ...options,
                              watermarkOpacity: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#B8FF00] mt-1.5"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-500">
                      Background Music Bed
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="opt-music-mood" className="block text-[11px] text-zinc-400 mb-1">
                          Music Mood
                        </label>
                        <select
                          id="opt-music-mood"
                          value={options.musicMood}
                          onChange={(e) =>
                            onChangeOptions({
                              ...options,
                              musicMood: e.target.value as MusicMood,
                            })
                          }
                          className="w-full px-2 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
                        >
                          <option value="none">Off</option>
                          <option value="hype">Hype Pulse</option>
                          <option value="emotional">Emotional Pad</option>
                          <option value="chill">Chill Lo-Fi</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="opt-music-db" className="block text-[11px] text-zinc-400 mb-1">
                          Bed Level ({options.musicDb} dB)
                        </label>
                        <input
                          id="opt-music-db"
                          type="range"
                          min={-32}
                          max={-10}
                          step={2}
                          value={options.musicDb}
                          onChange={(e) =>
                            onChangeOptions({
                              ...options,
                              musicDb: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#B8FF00] mt-1.5"
                        />
                      </div>
                    </div>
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
          </div>
        </div>

        {/* Live 9:16 Style Sample Card */}
        <div className="xl:col-span-4">
          <StyleSamplePreview
            options={options}
            previewImageUrl={previewFrameUrl}
            isQuestionPreset={campaign.niche === 'facts_and_figures'}
          />
        </div>
      </div>
    </section>
  );
};
