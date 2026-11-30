import React, { useEffect, useState } from 'react';
import { RotateCcw, User } from 'lucide-react';
import type { JobOptions } from '../shared/types';
import { CAPTION_TEMPLATE_META } from '../utils/clipForge';
import { parseHighlightSegments } from '../utils/seoExport';
import { CroppedFrameView } from './CroppedFrameView';

interface StyleSamplePreviewProps {
  options: JobOptions;
  previewImageUrl?: string | null;
  isQuestionPreset?: boolean;
}

const SAMPLE_WORDS_BY_COUNT: Record<2 | 3 | 4, string[]> = {
  2: ['NO', 'WAY'],
  3: ['WAIT', 'THAT', 'HIT'],
  4: ['BRO', 'NO', 'WAY', 'WHAT'],
};

const QA_WORDS_BY_COUNT: Record<2 | 3 | 4, string[]> = {
  2: ['ONLY', '3%'],
  3: ['COST', '$4.2', 'BILLION'],
  4: ['THE', 'ANSWER', 'WAS', '3%'],
};

export const StyleSamplePreview: React.FC<StyleSamplePreviewProps> = ({
  options,
  previewImageUrl,
  isQuestionPreset = false,
}) => {
  const [replayKey, setReplayKey] = useState(0);
  const [activeWordIdx, setActiveWordIdx] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  const wordMap = isQuestionPreset ? QA_WORDS_BY_COUNT : SAMPLE_WORDS_BY_COUNT;
  const words = wordMap[options.wordsPerLine] || wordMap[3];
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
  const hookBannerText = isQuestionPreset
    ? 'WHY DO *90%* MISS THIS?'
    : 'HE *LOST IT* IN 2 SEC';
  const hookSegments = parseHighlightSegments(hookBannerText);
  const hookBgClass = isQuestionPreset
    ? 'bg-[#B8FF00] text-[#080908]'
    : 'bg-[#FF3355] text-white';

  const wmText = (options.watermarkText || options.creatorTag || '@clipforge').trim();
  const wmSizeClass =
    options.watermarkSize === 'large'
      ? 'text-[11px]'
      : options.watermarkSize === 'small'
        ? 'text-[7px]'
        : 'text-[9px]';
  const wmPosClass =
    options.watermarkStyle === 'center'
      ? 'top-1/2 -translate-y-1/2 inset-x-0 text-center'
      : options.watermarkStyle === 'low'
        ? 'bottom-12 inset-x-0 text-center'
        : 'top-[42%] inset-x-0 text-center animate-wm-drift';

  const render16x9Frame = (label: string) => (
    <div className="relative w-full aspect-video border-y border-white/10 bg-gradient-to-r from-[#2D1819] via-[#312D19] to-[#1D2518] flex items-center justify-center overflow-hidden">
      {hasRealImg ? (
        <img
          src={previewImageUrl!}
          alt={label}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="text-[9px] font-mono-tabular text-zinc-300/80">{label}</span>
      )}
    </div>
  );

  return (
    <div className="bg-[#101210] border border-[#222622] rounded-lg p-3.5 flex flex-col items-center gap-3 h-full">
      <div className="w-full flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-400 font-semibold">
          Live 9:16 Preview
        </span>
        <button
          type="button"
          onClick={() => setReplayKey((k) => k + 1)}
          aria-label="Replay sample hook animation"
          className="p-1.5 rounded border border-[#222622] bg-[#161916] text-zinc-300 hover:border-[#B8FF00] hover:text-[#B8FF00] transition-colors"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
        </button>
      </div>

      {/* 9:16 Live Preview Frame */}
      <div
        data-testid="live-style-sample"
        className="w-[172px] aspect-[9/16] rounded-md overflow-hidden border border-[#282C28] bg-[#070807] relative shadow-lg shadow-black/50"
      >
        <div key={replayKey} className={`w-full h-full relative ${zoomClass}`}>
          {options.layout === 'split_cam' ? (
            <div className="w-full h-full flex flex-col">
              <div
                style={{ height: `${splitTopPct}%` }}
                className="relative w-full overflow-hidden border-b border-white/15 bg-gradient-to-b from-[#1A1D18] to-[#111310] flex items-center justify-center"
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
                    <User className="w-5 h-5 text-[#B8FF00]/80" aria-hidden="true" />
                    <span className="text-[9px] font-mono-tabular uppercase tracking-wider text-zinc-400">
                      Facecam ({splitTopPct}%)
                    </span>
                  </div>
                )}
              </div>
              <div className="relative flex-1 w-full overflow-hidden bg-gradient-to-b from-[#171A10] via-[#121010] to-[#080908] flex items-center justify-center">
                {hasRealImg ? (
                  <CroppedFrameView
                    src={previewImageUrl!}
                    crop={options.gameCrop}
                    alt="Gameplay preview crop"
                    onError={() => setImgFailed(true)}
                  />
                ) : (
                  <span className="text-[9px] font-mono-tabular uppercase tracking-wider text-zinc-400">
                    Gameplay Frame
                  </span>
                )}
              </div>
            </div>
          ) : options.layout === 'crop' ? (
            <div className="w-full h-full bg-gradient-to-br from-[#1C2113] via-[#171316] to-[#080908] flex items-center justify-center relative">
              {hasRealImg ? (
                <img
                  src={previewImageUrl!}
                  alt="Center crop preview"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-[9px] font-mono-tabular text-zinc-400">9:16 CENTER CROP</span>
              )}
            </div>
          ) : options.layout === 'headline' ? (
            <div className="w-full h-full bg-[#060706] flex flex-col justify-center gap-2 relative">
              <div className="px-2.5 text-center">
                <p className="font-display text-[11px] leading-tight uppercase text-white tracking-wide">
                  {hookSegments.map((seg, i) => (
                    <span
                      key={i}
                      style={seg.highlight ? { color: options.captionAccent || '#FF3355' } : undefined}
                    >
                      {seg.text}
                    </span>
                  ))}
                </p>
              </div>
              {render16x9Frame('16:9 HEADLINE FIT')}
            </div>
          ) : options.layout === 'meme' ? (
            <div className="w-full h-full bg-[#060706] flex flex-col justify-center relative">
              <div className="mx-2 mb-1.5 rounded bg-[#F4F4F5] px-2.5 py-2 text-center shadow">
                <p className="text-[10px] font-bold leading-tight text-zinc-900">
                  {hookSegments.map((seg, i) => (
                    <span
                      key={i}
                      style={seg.highlight ? { color: '#DC2626' } : undefined}
                    >
                      {seg.text}
                    </span>
                  ))}
                </p>
              </div>
              {render16x9Frame('16:9 MEME CARD')}
            </div>
          ) : (
            <div className="w-full h-full bg-[#0A0B0A] flex items-center justify-center relative">
              {hasRealImg && (
                <img
                  src={previewImageUrl!}
                  alt=""
                  aria-hidden="true"
                  onError={() => setImgFailed(true)}
                  className="absolute inset-0 w-full h-full object-cover blur-md opacity-45 scale-110"
                />
              )}
              {render16x9Frame('16:9 BLUR FIT')}
            </div>
          )}

          {/* Creator Tag */}
          {options.creatorTag.trim() && (
            <div className="absolute top-1.5 right-2 text-[8px] font-mono-tabular text-white/70 pointer-events-none drop-shadow">
              {options.creatorTag.trim()}
            </div>
          )}

          {/* Dynamic Safe-Band Watermark */}
          {options.watermarkStyle !== 'off' && wmText && (
            <div
              style={{ opacity: Math.min(0.6, Math.max(0.1, options.watermarkOpacity || 0.25)) }}
              className={`absolute pointer-events-none font-mono-tabular font-semibold tracking-wider text-white drop-shadow ${wmSizeClass} ${wmPosClass}`}
            >
              {wmText}
            </div>
          )}

          {/* 0-3s Opening Hook Plate (hidden for headline/meme since top card is the hook) */}
          {options.hookStyle !== 'none' &&
            options.layout !== 'headline' &&
            options.layout !== 'meme' && (
              <div
                className={`absolute inset-x-2 top-3 text-center pointer-events-none ${
                  options.hookStyle === 'kinetic_banner' ? 'animate-hook-pop' : ''
                }`}
              >
                <span
                  className={`inline-block px-2 py-1 rounded font-display font-bold uppercase tracking-wide leading-tight ${
                    options.hookStyle === 'minimal'
                      ? 'text-[9px] text-white bg-black/60'
                      : `text-[10px] shadow-md ${hookBgClass}`
                  }`}
                >
                  {hookSegments.map((seg, i) => (
                    <span
                      key={i}
                      className={seg.highlight && !isQuestionPreset ? 'text-[#FFE600]' : ''}
                    >
                      {seg.text}
                    </span>
                  ))}
                </span>
              </div>
            )}

          {/* Active Speaker Word-by-Word Highlight Caption Sample */}
          <div className={`absolute inset-x-1.5 text-center pointer-events-none ${captionPosClass}`}>
            <div
              className={`inline-flex flex-wrap items-center justify-center gap-1 px-2 py-0.5 rounded ${
                options.captionTemplate === 'boxed_dark'
                  ? 'bg-[#080908]/90 border border-white/10'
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
                      color: isActive ? options.captionAccent || '#B8FF00' : '#F5F7F5',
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
        <div className="text-[11px] font-medium text-zinc-200 truncate">{tplMeta.label}</div>
        <div className="text-[10px] text-zinc-500 font-mono-tabular truncate">
          {options.fps}fps · {options.zoomPunch === 'off' ? 'no zoom' : options.zoomPunch} ·{' '}
          {options.hookSfx === 'none' ? 'no sfx' : options.hookSfx.replace('_', ' ')}
        </div>
      </div>
    </div>
  );
};
