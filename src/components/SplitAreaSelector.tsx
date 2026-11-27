import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, ScanFace } from 'lucide-react';
import type { CropRect } from '../shared/types';
import {
  CAM_POSITION_PRESETS,
  clampCropRect,
  DEFAULT_GAME_CROP,
} from '../utils/clipForge';
import { CroppedFrameView } from './CroppedFrameView';

interface SplitAreaSelectorProps {
  camCrop: CropRect;
  gameCrop: CropRect;
  splitRatio: number;
  previewImageUrl?: string | null;
  frameOffsetSec?: number;
  onStepFrame?: (deltaSec: number) => void;
  onSetFrameOffset?: (sec: number) => void;
  onChangeCamCrop: (next: CropRect) => void;
  onChangeGameCrop: (next: CropRect) => void;
  onChangeSplitRatio: (next: number) => void;
  onAutoDetectPerson?: () => Promise<void>;
  detectingPerson?: boolean;
  detectNote?: string | null;
}

type DragTarget = {
  which: 'cam' | 'game';
  mode: 'move' | 'resize-se' | 'resize-ne' | 'resize-sw';
  startClientX: number;
  startClientY: number;
  orig: CropRect;
};

export const SplitAreaSelector: React.FC<SplitAreaSelectorProps> = ({
  camCrop,
  gameCrop,
  splitRatio,
  previewImageUrl,
  frameOffsetSec,
  onStepFrame,
  onSetFrameOffset,
  onChangeCamCrop,
  onChangeGameCrop,
  onChangeSplitRatio,
  onAutoDetectPerson,
  detectingPerson = false,
  detectNote,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [activeLayer, setActiveLayer] = useState<'cam' | 'game'>('cam');
  const [dragState, setDragState] = useState<DragTarget | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoading, setImgLoading] = useState(Boolean(previewImageUrl));
  const [retryCount, setRetryCount] = useState(0);

  const effectiveImageUrl =
    previewImageUrl && retryCount > 0
      ? `${previewImageUrl}${previewImageUrl.includes('?') ? '&' : '?'}_r=${retryCount}`
      : previewImageUrl;

  useEffect(() => {
    setImgFailed(false);
    setImgLoading(Boolean(previewImageUrl));
  }, [previewImageUrl, retryCount]);

  const beginDrag = (
    e: React.PointerEvent,
    which: 'cam' | 'game',
    mode: DragTarget['mode']
  ) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setActiveLayer(which);
    setDragState({
      which,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: which === 'cam' ? { ...camCrop } : { ...gameCrop },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dx = (e.clientX - dragState.startClientX) / rect.width;
    const dy = (e.clientY - dragState.startClientY) / rect.height;
    const orig = dragState.orig;

    let next: CropRect;
    if (dragState.mode === 'move') {
      next = clampCropRect({
        x: Math.min(1 - orig.w, Math.max(0, orig.x + dx)),
        y: Math.min(1 - orig.h, Math.max(0, orig.y + dy)),
        w: orig.w,
        h: orig.h,
      });
    } else if (dragState.mode === 'resize-se') {
      const nw = Math.min(1 - orig.x, Math.max(0.1, orig.w + dx));
      const nh = Math.min(1 - orig.y, Math.max(0.1, orig.h + dy));
      next = clampCropRect({ x: orig.x, y: orig.y, w: nw, h: nh });
    } else if (dragState.mode === 'resize-ne') {
      const maxTop = orig.y + orig.h - 0.1;
      const ny = Math.max(0, Math.min(maxTop, orig.y + dy));
      const nh = orig.y + orig.h - ny;
      const nw = Math.min(1 - orig.x, Math.max(0.1, orig.w + dx));
      next = clampCropRect({ x: orig.x, y: ny, w: nw, h: nh });
    } else {
      const maxLeft = orig.x + orig.w - 0.1;
      const nx = Math.max(0, Math.min(maxLeft, orig.x + dx));
      const nw = orig.x + orig.w - nx;
      const nh = Math.min(1 - orig.y, Math.max(0.1, orig.h + dy));
      next = clampCropRect({ x: nx, y: orig.y, w: nw, h: nh });
    }

    if (dragState.which === 'cam') {
      onChangeCamCrop(next);
    } else {
      onChangeGameCrop(next);
    }
  };

  const endDrag = () => {
    setDragState(null);
  };

  const renderBox = (
    which: 'cam' | 'game',
    crop: CropRect,
    label: string,
    accentBorder: string,
    accentBg: string,
    badgeBg: string
  ) => {
    const isFocused = activeLayer === which;
    return (
      <div
        role="group"
        aria-label={`${label} selection box`}
        onPointerDown={(e) => beginDrag(e, which, 'move')}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
          zIndex: isFocused ? 20 : 10,
        }}
        className={`absolute border-2 cursor-move select-none touch-none transition-shadow shadow-md ${accentBorder} ${accentBg} ${
          isFocused ? 'ring-2 ring-white/50' : 'opacity-95'
        }`}
      >
        <div
          className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold text-zinc-950 leading-none ${badgeBg}`}
        >
          {label}
        </div>
        <button
          type="button"
          aria-label={`Resize top-right of ${label} area`}
          onPointerDown={(e) => beginDrag(e, which, 'resize-ne')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          className={`absolute top-0.5 right-0.5 w-3 h-3 rounded-sm border border-zinc-950 cursor-nesw-resize ${badgeBg}`}
        />
        <button
          type="button"
          aria-label={`Resize bottom-left of ${label} area`}
          onPointerDown={(e) => beginDrag(e, which, 'resize-sw')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          className={`absolute bottom-0.5 left-0.5 w-3 h-3 rounded-sm border border-zinc-950 cursor-nesw-resize ${badgeBg}`}
        />
        <button
          type="button"
          aria-label={`Resize ${label} area`}
          onPointerDown={(e) => beginDrag(e, which, 'resize-se')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          className={`absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-sm border border-zinc-950 cursor-nwse-resize ${badgeBg}`}
        />
      </div>
    );
  };

  return (
    <div className="bg-[#0B0D14] border border-[#232738] rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-zinc-100">
            Split-Cam Area Selector (Top Cam + Bottom Gameplay)
          </h3>
          <p className="text-[11px] text-zinc-400">
            Drag &amp; resize Facecam (top) and Gameplay (bottom) boxes over the 16:9 stream frame
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          {onAutoDetectPerson && (
            <button
              type="button"
              disabled={detectingPerson}
              onClick={() => void onAutoDetectPerson()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border border-[#6366F1]/60 bg-[#6366F1]/15 text-[#A5B4FC] hover:bg-[#6366F1]/25 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <ScanFace className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{detectingPerson ? 'Scanning...' : 'Auto-Find Person'}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <label htmlFor="split-ratio-range" className="text-zinc-400 whitespace-nowrap">
              Top Cam Height:
            </label>
            <input
              id="split-ratio-range"
              type="range"
              min={28}
              max={50}
              value={Math.round(splitRatio * 100)}
              onChange={(e) => onChangeSplitRatio(Number(e.target.value) / 100)}
              className="w-24 accent-[#6366F1]"
            />
            <span className="font-mono-tabular text-zinc-200 w-9 text-right">
              {Math.round(splitRatio * 100)}%
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* 16:9 Interactive Canvas */}
        <div className="lg:col-span-8 space-y-2">
          <div
            ref={stageRef}
            data-testid="split-area-stage"
            className="relative w-full aspect-video rounded-md border border-[#2C3147] bg-[#07090E] overflow-hidden"
          >
            {effectiveImageUrl && !imgFailed ? (
              <>
                <img
                  src={effectiveImageUrl}
                  alt="Source stream frame for crop selection"
                  onLoad={() => setImgLoading(false)}
                  onError={() => {
                    setImgLoading(false);
                    setImgFailed(true);
                  }}
                  className="w-full h-full object-fill pointer-events-none select-none"
                />
                {imgLoading && (
                  <div
                    aria-live="polite"
                    className="absolute inset-0 flex items-center justify-center bg-[#090B12]/80 pointer-events-none select-none"
                  >
                    <span className="px-2.5 py-1 rounded border border-[#2C3147] bg-[#11131B] text-[11px] font-mono-tabular text-zinc-300">
                      Extracting frame @ {frameOffsetSec ?? 0}s...
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div
                aria-hidden="true"
                className="w-full h-full pointer-events-none select-none flex flex-col justify-between p-3 bg-[radial-gradient(circle_at_60%_40%,rgba(99,102,241,0.16),transparent_60%),linear-gradient(135deg,#101420,#07080D)]"
              >
                <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-400">
                  <span>16:9 STREAM CANVAS</span>
                  <span>HUD / MINIMAP</span>
                </div>
                <div className="mx-auto max-w-sm px-3 py-2 rounded border border-[#262B3D] bg-[#0B0D14]/85 text-center space-y-1">
                  <div className="text-[11px] font-medium text-zinc-200">
                    {imgFailed
                      ? `No preview frame at ${frameOffsetSec ?? 0}s`
                      : 'Live video frame not attached yet'}
                  </div>
                  <div className="text-[10px] text-zinc-400 leading-relaxed">
                    {imgFailed
                      ? 'Use +2s / +5s below to step past black intro frames, or drag the Facecam & Gameplay boxes directly.'
                      : 'Drop a local video or run a URL job to view real frames. Drag the amber Facecam & sky Gameplay boxes or pick a preset.'}
                  </div>
                </div>
                <div className="flex justify-between text-[10px] font-mono-tabular text-zinc-400">
                  <span>WEBCAM ZONE</span>
                  <span>CHAT / ABILITIES</span>
                </div>
              </div>
            )}

            {renderBox(
              'game',
              gameCrop,
              'Gameplay (Bottom)',
              'border-sky-400',
              'bg-sky-500/18',
              'bg-sky-400'
            )}
            {renderBox(
              'cam',
              camCrop,
              'Facecam (Top)',
              'border-amber-400',
              'bg-amber-400/22',
              'bg-amber-400'
            )}
          </div>

          {/* Frame Stepper Toolbar */}
          {(onStepFrame || onSetFrameOffset || frameOffsetSec !== undefined) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#232738] bg-[#11131B] px-2.5 py-1.5 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span className="text-zinc-400">Preview Frame:</span>
                <span
                  data-testid="split-frame-offset"
                  className="font-mono-tabular font-semibold text-zinc-100 px-1.5 py-0.5 rounded bg-[#0B0D14] border border-[#262B3D]"
                >
                  {frameOffsetSec ?? 0}s
                </span>
                {onSetFrameOffset && (
                  <input
                    type="number"
                    min={0}
                    step={1}
                    aria-label="Preview timestamp in seconds"
                    value={frameOffsetSec ?? 0}
                    onChange={(e) => onSetFrameOffset(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    className="w-14 px-1.5 py-0.5 text-[11px] font-mono-tabular rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {onStepFrame && (
                  <>
                    <button
                      type="button"
                      onClick={() => onStepFrame(-5)}
                      className="inline-flex items-center px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-300 hover:border-[#6366F1] hover:text-white transition-colors"
                    >
                      <ChevronLeft className="w-3 h-3 mr-0.5" aria-hidden="true" />
                      5s
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepFrame(-2)}
                      className="px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-300 hover:border-[#6366F1] hover:text-white transition-colors"
                    >
                      -2s
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepFrame(2)}
                      className="px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] hover:text-white transition-colors"
                    >
                      +2s
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepFrame(5)}
                      className="px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] hover:text-white transition-colors"
                    >
                      +5s
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepFrame(15)}
                      className="inline-flex items-center px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-200 hover:border-[#6366F1] hover:text-white transition-colors"
                    >
                      +15s
                      <ChevronRight className="w-3 h-3 ml-0.5" aria-hidden="true" />
                    </button>
                  </>
                )}

                {previewImageUrl && (
                  <button
                    type="button"
                    aria-label="Reload preview frame"
                    onClick={() => setRetryCount((c) => c + 1)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#262B3D] bg-[#0B0D14] text-zinc-300 hover:border-[#6366F1] hover:text-white transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>Reload</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Presets, Live Output Preview & Manual Coordinates */}
        <div className="lg:col-span-4 space-y-2.5">
          {effectiveImageUrl && !imgFailed && (
            <div className="rounded-md border border-[#232738] bg-[#11131B] p-2 flex items-center gap-3">
              <div
                data-testid="split-output-mini"
                className="w-[74px] aspect-[9/16] shrink-0 rounded overflow-hidden border border-[#2C3147] bg-[#06070B] flex flex-col"
              >
                <div
                  style={{ height: `${Math.round(splitRatio * 100)}%` }}
                  className="w-full border-b border-amber-400/50 overflow-hidden"
                >
                  <CroppedFrameView src={effectiveImageUrl} crop={camCrop} alt="Cropped facecam" />
                </div>
                <div className="flex-1 w-full overflow-hidden">
                  <CroppedFrameView src={effectiveImageUrl} crop={gameCrop} alt="Cropped gameplay" />
                </div>
              </div>
              <div className="text-[10px] text-zinc-400 space-y-1 leading-snug">
                <div className="text-[11px] font-medium text-zinc-200">Live 9:16 Output</div>
                <p>Matches rendered top cam + bottom game crop.</p>
                <p className="text-zinc-500">
                  Tip: ~32–34% top height fits 16:9 webcams edge-to-edge.
                </p>
              </div>
            </div>
          )}

          <div className="text-[11px] text-zinc-400 font-medium">Quick Cam Presets</div>
          <div className="grid grid-cols-2 gap-1.5">
            {CAM_POSITION_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeCamCrop(p.rect)}
                className="px-2.5 py-1.5 text-[11px] rounded border border-[#262B3D] bg-[#11131B] text-zinc-300 hover:border-[#6366F1] hover:text-white text-left transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onChangeGameCrop(DEFAULT_GAME_CROP)}
            className="w-full px-2.5 py-1.5 text-[11px] rounded border border-[#262B3D] bg-[#11131B] text-zinc-300 hover:border-sky-400 text-center transition-colors"
          >
            Reset Gameplay Center (72% wide)
          </button>

          {detectNote && (
            <div className="text-[11px] text-[#A5B4FC] bg-[#6366F1]/10 border border-[#6366F1]/30 rounded px-2.5 py-1.5">
              {detectNote}
            </div>
          )}

          <div className="pt-1 text-[11px] font-mono-tabular text-zinc-400 space-y-1">
            <div>
              Cam: {Math.round(camCrop.x * 100)}%, {Math.round(camCrop.y * 100)}% ·{' '}
              {Math.round(camCrop.w * 100)}×{Math.round(camCrop.h * 100)}%
            </div>
            <div>
              Game: {Math.round(gameCrop.x * 100)}%, {Math.round(gameCrop.y * 100)}% ·{' '}
              {Math.round(gameCrop.w * 100)}×{Math.round(gameCrop.h * 100)}%
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
