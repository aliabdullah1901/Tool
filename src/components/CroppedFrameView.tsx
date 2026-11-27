import React, { useEffect, useRef, useState } from 'react';
import type { CropRect } from '../shared/types';

interface CroppedFrameViewProps {
  src: string;
  crop: CropRect;
  alt: string;
  className?: string;
  onError?: () => void;
}

/**
 * Renders a normalized 0..1 sub-rectangle of a 16:9 source frame scaled to cover
 * its container cleanly — matching FFmpeg's `crop -> scale=increase -> crop` math.
 */
export const CroppedFrameView: React.FC<CroppedFrameViewProps> = ({
  src,
  crop,
  alt,
  className = '',
  onError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize({ w: rect.width, h: rect.height });
      }
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cw = Math.max(0.05, Math.min(1, crop.w));
  const ch = Math.max(0.05, Math.min(1, crop.h));
  const cx = Math.max(0, Math.min(1 - cw, crop.x)) + cw / 2;
  const cy = Math.max(0, Math.min(1 - ch, crop.y)) + ch / 2;

  let imgStyle: React.CSSProperties;
  if (boxSize.w > 0 && boxSize.h > 0) {
    const imgW = naturalSize.w || 1280;
    const imgH = naturalSize.h || 720;
    const scale = Math.max(boxSize.w / (cw * imgW), boxSize.h / (ch * imgH));
    const drawnW = imgW * scale;
    const drawnH = imgH * scale;
    const minLeft = boxSize.w - drawnW;
    const minTop = boxSize.h - drawnH;
    const left = Math.min(0, Math.max(minLeft, boxSize.w / 2 - cx * drawnW));
    const top = Math.min(0, Math.max(minTop, boxSize.h / 2 - cy * drawnH));

    imgStyle = {
      position: 'absolute',
      width: `${drawnW}px`,
      height: `${drawnH}px`,
      maxWidth: 'none',
      left: `${left}px`,
      top: `${top}px`,
    };
  } else {
    // Immediate percentage approximation prior to first ResizeObserver measurement
    const pctW = 100 / cw;
    const pctH = 100 / ch;
    imgStyle = {
      position: 'absolute',
      width: `${pctW}%`,
      height: `${pctH}%`,
      maxWidth: 'none',
      left: `${-(Math.max(0, Math.min(1 - cw, crop.x)) / cw) * 100}%`,
      top: `${-(Math.max(0, Math.min(1 - ch, crop.y)) / ch) * 100}%`,
    };
  }

  return (
    <div ref={containerRef} className={`relative w-full h-full overflow-hidden ${className}`}>
      <img
        src={src}
        alt={alt}
        draggable={false}
        onLoad={(e) => {
          const nw = e.currentTarget.naturalWidth;
          const nh = e.currentTarget.naturalHeight;
          if (nw > 0 && nh > 0) {
            setNaturalSize({ w: nw, h: nh });
          }
        }}
        onError={onError}
        style={imgStyle}
        className="pointer-events-none select-none"
      />
    </div>
  );
};
