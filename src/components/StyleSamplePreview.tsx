import React, { useEffect, useState } from 'react';
import { RotateCcw, Sparkles, User } from 'lucide-react';
import type { JobOptions } from '../shared/types';
import { CAPTION_TEMPLATE_META } from '../utils/clipForge';
import { CroppedFrameView } from './CroppedFrameView';

interface StyleSamplePreviewProps {
  options: JobOptions;
  previewImageUrl?: string | null;
}

const SAMPLE_WORDS_BY_COUNT: Record<2 | 3 | 4, string[]> = {
  2: ['NO', 'WAY'],
  3: ['WAIT', 'THAT', 'HIT'],
  4: ['BRO', 'NO', 'WAY', 'WHAT'],
};

export const StyleSamplePreview: React.FC<StyleSamplePreviewProps> = ({
  options,
  previewImageUrl,
}) => {
  const [replayKey, setReplayKey] = useState(0);
  const [activeWordIdx, setActiveWordIdx] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  const words = SAMPLE_WORDS_BY_COUNT[options.wordsPerLine] || SAMPLE_WORDS_BY_COUNT[3];
  const tplMeta = CAPTION_TEMPLATE_META[options.captionTemplate];

  useEffect(() => {
    setImgFailed(false);
  }, [previewImageUrl]);

  useEffect(() => {
    setActiveWordIdx(0);
    const id = window.setInterval(() => {
      setActiveWordIdx((prev) => (prev + 1) % words.length);
    }, 520);
    return () => window.clearInterval(id);
  }, [words.length, options.captionTemplate, options.wordsPerLine]);

  const zoomClass =
    options.zoomPunch === 'snap'
      ? 'animate-zoom-snap'
      : options.zoomPunch === 'slow_push'
        ? 'animate-zoom-push'
        : '';

  const captionPosClass =
    options.captionPosition === 'top'
      ? 'top-14'
      : options.captionPosition === 'middle'
        ? 'top-1/2 -translate-y-1/2'
        : 'bottom-6';

  const splitTopPct = Math.round((options.splitRatio || 0.38) * 100);
  const hasRealImg = Boolean(previewImageUrl && !imgFailed);

  return (
    <div className="bg-[#0B0D14] border border-[#232738] rounded-lg p-3 flex flex-col items-center gap-2.5 h-full">
      <div className="w-full flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-200">
          <Sparkles className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
          <span>Live 9:16 Sample</span>
        </div>
        <button
          type="button"
          onClick={() => setReplayKey((k) => k + 1)}
          aria-label="Replay sample hook animation"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] rounded border border-[#232738] bg-[#11131B] text-zinc-300 hover:border-[#6366F1] hover:text-white transition-colors"
        >
          <RotateCcw className="w-2.5 h-2.5 text-[#818CF8]" aria-hidden="true" />
          <span>Replay</span>
        </button>
      </div>

      {/* 9:16 Live Preview Frame */}
      <div
        data-testid="live-style-sample"
        className="w-[172px] aspect-[9/16] rounded-md overflow-hidden border border-[#2C3147] bg-[#06070B] relative shadow-lg shadow-black/50"
      >
        <div key={replayKey} className={`w-full h-full relative ${zoomClass}`}>
          {options.layout === 'split_cam' ? (
            <div className="w-full h-full flex flex-col">
              <div
                style={{ height: `${splitTopPct}%` }}
                className="relative w-full overflow-hidden border-b border-white/15 bg-gradient-to-b from-[#1A1D2B] to-[#11131C] flex items-center justify-center"
              >
                {hasRealImg ? (
                  <CroppedFrameView
                    src={previewImageUrl!}
                    crop={options.camCrop}
                    alt="Facecam preview crop"
                    onError={() => setImgFailed(true)}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-zinc-400">
                    <User className="w-5 h-5 text-amber-400/80" aria-hidden="true" />
                    <span className="text-[9px] font-mono-tabular uppercase tracking-wider text-zinc-400">
                      Facecam ({splitTopPct}%)
                    </span>
                  </div>
                )}
              </div>
              <div className="relative flex-1 w-full overflow-hidden bg-gradient-to-b from-[#0F172A] via-[#0B101E] to-[#070910] flex items-center justify-center">
                {hasRealImg ? (
                  <CroppedFrameView
                    src={previewImageUrl!}
                    crop={options.gameCrop}
                    alt="Gameplay preview crop"
                    onError={() => setImgFailed(true)}
                  />
                ) : (
                  <span className="text-[9px] font-mono-tabular uppercase tracking-wider text-sky-400/70">
                    Gameplay Frame
                  </span>
                )}
              </div>
            </div>
          ) : options.layout === 'crop' ? (
            <div className="w-full h-full bg-gradient-to-br from-[#141A2E] via-[#0D111E] to-[#07080D] flex items-center justify-center relative">
              {hasRealImg ? (
                <img
                  src={previewImageUrl!}
                  alt="Center crop preview"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-[9px] font-mono-tabular text-zinc-500">9:16 CENTER CROP</span>
              )}
            </div>
          ) : (
            <div className="w-full h-full bg-[#090B12] flex items-center justify-center relative">
              {hasRealImg && (
                <img
                  src={previewImageUrl!}
                  alt=""
                  aria-hidden="true"
                  onError={() => setImgFailed(true)}
                  className="absolute inset-0 w-full h-full object-cover blur-md opacity-45 scale-110"
                />
              )}
              <div className="relative w-full aspect-video border-y border-white/15 bg-gradient-to-r from-[#161B2E] via-[#1C243D] to-[#131829] flex items-center justify-center overflow-hidden">
                {hasRealImg ? (
                  <img
                    src={previewImageUrl!}
                    alt="Blurred fit preview"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[9px] font-mono-tabular text-zinc-400">16:9 BLUR FIT</span>
                )}
              </div>
            </div>
          )}

          {/* Creator Tag */}
          {options.creatorTag.trim() && (
            <div className="absolute top-1.5 right-2 text-[8px] font-mono-tabular text-white/65 pointer-events-none drop-shadow">
              {options.creatorTag.trim()}
            </div>
          )}

          {/* 0-3s Hook Plate matching BorderStyle=3 dark plate */}
          {options.hookStyle !== 'none' && (
            <div
              className={`absolute inset-x-2 top-3 text-center pointer-events-none ${
                options.hookStyle === 'kinetic_banner' ? 'animate-hook-pop' : ''
              }`}
            >
              <span
                style={{ color: options.captionAccent || '#FFE600' }}
                className={`inline-block px-2 py-1 rounded font-display font-bold uppercase tracking-wide leading-tight ${
                  options.hookStyle === 'minimal'
                    ? 'text-[9px] text-white bg-black/55'
                    : 'text-[10px] bg-[#090B10]/90 border border-white/10 shadow-md'
                }`}
              >
                HE LOST IT IN 2 SEC
              </span>
            </div>
          )}

          {/* Active Speaker Word-by-Word Highlight Caption Sample */}
          <div className={`absolute inset-x-1.5 text-center pointer-events-none ${captionPosClass}`}>
            <div
              className={`inline-flex flex-wrap items-center justify-center gap-1 px-2 py-0.5 rounded ${
                options.captionTemplate === 'boxed_dark'
                  ? 'bg-[#090B10]/88 border border-white/10'
                  : ''
              }`}
            >
              {words.map((word, idx) => {
                const isActive = idx === activeWordIdx;
                const displayWord =
                  options.captionTemplate === 'minimal_lower' ? word.toLowerCase() : word;
                return (
                  <span
                    key={`${word}_${idx}`}
                    style={{
                      color: isActive ? options.captionAccent || '#FFE600' : '#F4F4F5',
                      transform:
                        isActive &&
                        (options.captionTemplate === 'hormozi_pop' ||
                          options.captionTemplate === 'boxed_dark' ||
                          options.captionTemplate === 'neon_cyan')
                          ? 'scale(1.12)'
                          : 'scale(1)',
                    }}
                    className={`inline-block transition-transform duration-75 leading-tight ${
                      options.captionTemplate === 'minimal_lower'
                        ? 'text-[10px] font-medium drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                        : 'font-display font-extrabold text-[11px] drop-shadow-[0_2px_3px_rgba(0,0,0,0.95)]'
                    }`}
                  >
                    {displayWord}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="w-full text-center space-y-0.5">
        <div className="text-[11px] font-medium text-zinc-300 truncate">{tplMeta.label}</div>
        <div className="text-[10px] text-zinc-500 font-mono-tabular truncate">
          {options.fps}fps · {options.zoomPunch === 'off' ? 'no zoom' : options.zoomPunch} ·{' '}
          {options.hookSfx === 'none' ? 'no sfx' : options.hookSfx.replace('_', ' ')}
        </div>
      </div>
    </div>
  );
};
