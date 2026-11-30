import type { DirectorPreset, DirectorTimeline } from '../shared/directorTypes';

export interface DirectorTimelineSummary {
  editedDurationSec: number;
  sourceDurationSec: number;
  deadAirRemovedSec: number;
  badTakesRemoved: number;
  cutCount: number;
  overlayCount: number;
  chromakeyCount: number;
  sfxCount: number;
  zoomCount: number;
  fps: number;
  encoderLabel: string;
}

export const QUICK_REVISION_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Cyan + contrast',
    prompt: 'Make captions cyan, boost contrast, boost saturation',
  },
  {
    label: 'Meme bottom-left',
    prompt: 'Move meme to bottom-left',
  },
  {
    label: 'Zoom 1.22 + -18dB',
    prompt: 'Set zoom to 1.22 and music -18db',
  },
  {
    label: 'Swap meme + mid',
    prompt: 'Swap meme and move captions to middle',
  },
];

export function summarizeDirectorTimeline(tl: DirectorTimeline | null): DirectorTimelineSummary {
  if (!tl) {
    return {
      editedDurationSec: 0,
      sourceDurationSec: 0,
      deadAirRemovedSec: 0,
      badTakesRemoved: 0,
      cutCount: 0,
      overlayCount: 0,
      chromakeyCount: 0,
      sfxCount: 0,
      zoomCount: 0,
      fps: 60,
      encoderLabel: 'Pending probe',
    };
  }
  const encoderLabel = tl.render_encoder
    ? tl.render_encoder.startsWith('gpu:')
      ? `GPU ${tl.render_encoder.slice(4)}`
      : `CPU ${tl.render_encoder.slice(4)}`
    : tl.gpu_probe?.mode === 'gpu'
      ? `GPU ready (${tl.gpu_probe.preferred_codec})`
      : 'CPU fallback (no local GPU)';

  return {
    editedDurationSec: Number(tl.stats?.edited_duration_s || 0),
    sourceDurationSec: Number(tl.stats?.source_duration_s || 0),
    deadAirRemovedSec: Number(tl.stats?.dead_air_removed_s || 0),
    badTakesRemoved: Number(tl.stats?.bad_takes_removed || 0),
    cutCount: Number(tl.stats?.cut_count || tl.cuts?.length || 0),
    overlayCount: tl.overlays?.length || 0,
    chromakeyCount: (tl.overlays || []).filter((o) => o.chromakey).length,
    sfxCount: tl.audio?.sfx_cues?.length || 0,
    zoomCount: tl.zoom_punches?.length || 0,
    fps: Number(tl.fps || 60),
    encoderLabel,
  };
}

export function formatTimecodeShort(sec: number): string {
  const clean = Math.max(0, Number(sec || 0));
  const mins = Math.floor(clean / 60);
  const rem = (clean % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

export function computeTrackSpanPct(start: number, end: number, totalDur: number): {
  leftPct: number;
  widthPct: number;
} {
  const total = Math.max(0.5, Number(totalDur || 1));
  const s = Math.max(0, Math.min(total, Number(start || 0)));
  const e = Math.max(s + 0.1, Math.min(total, Number(end || s + 0.5)));
  const leftPct = Math.round((s / total) * 1000) / 10;
  const widthPct = Math.max(4, Math.round(((e - s) / total) * 1000) / 10);
  return { leftPct, widthPct: Math.min(100 - leftPct, widthPct) };
}

export function buildPresetOneCommand(preset: DirectorPreset, rawFilename?: string): string {
  const target = rawFilename ? `raw/${rawFilename}` : 'raw/your_video.mp4';
  return `python director.py auto --raw "${target}" --preset "presets/${preset.id}.json"`;
}
