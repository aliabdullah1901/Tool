import test from 'node:test';
import assert from 'node:assert/strict';
import type { DirectorPreset, DirectorTimeline } from '../shared/directorTypes';
import {
  buildPresetOneCommand,
  computeTrackSpanPct,
  formatTimecodeShort,
  summarizeDirectorTimeline,
} from './directorTimeline';

test('summarizeDirectorTimeline extracts GPU state, chromakey count, and dead-air savings', () => {
  const tl: DirectorTimeline = {
    project_id: 'proj_1',
    project_dir: '/tmp/proj_1',
    created_at: '2026-11-30T00:00:00Z',
    prompt: 'Make it crisp',
    source_video: '/tmp/raw.mp4',
    source_filename: 'raw.mp4',
    fps: 60,
    resolution: { width: 1080, height: 1920 },
    gpu_policy: 'prefer_gpu',
    stats: {
      stt_method: 'faster_whisper',
      source_duration_s: 18.0,
      edited_duration_s: 14.2,
      dead_air_removed_s: 3.8,
      bad_takes_removed: 2,
      cut_count: 3,
    },
    hook: { title: 'WAIT FOR THIS', duration_s: 3.0, style: 'kinetic_banner' },
    cuts: [{ start: 0, end: 5 }, { start: 6, end: 11 }, { start: 12, end: 16 }],
    reframe: {
      method: 'opencv_face_track',
      source_width: 1920,
      source_height: 1080,
      target_width: 1080,
      target_height: 1920,
      subject_center: { x: 0.5, y: 0.42 },
      keyframes: [],
    },
    zoom_punches: [{ t: 0, duration: 0.45, scale: 1.14, reason: 'intro_hook' }],
    camera_shakes: [],
    color_grade: { preset: 'crisp', contrast: 1.08, saturation: 1.16, brightness: 0.02, gamma: 1.0 },
    captions: {
      font: 'Impact',
      size: 76,
      primary_color: '#FFFFFF',
      accent_color: '#00F0FF',
      outline_color: '#000000',
      position: 'bottom',
      words_per_line: 3,
      animation: 'pop_karaoke',
      hook_duration_s: 3.0,
      words: [],
    },
    overlays: [
      {
        id: 'ov_1',
        asset_id: 'shock',
        filename: 'shock_gs.png',
        path: '/tmp/shock_gs.png',
        kind: 'image',
        start: 4.0,
        end: 6.2,
        x: 660,
        y: 240,
        w: 360,
        zone: 'top-right',
        chromakey: true,
        chromakey_color: '0x00ff00',
        chromakey_similarity: 0.28,
        chromakey_blend: 0.12,
      },
    ],
    audio: {
      vocal_lufs: -14,
      music_db: -22,
      duck_threshold_db: -24,
      duck_ratio: 5.5,
      sfx_gain_db: -3,
      music_mood: 'chill',
      sfx_cues: [{ id: 'sfx_1', asset_id: 'boom', filename: 'boom.wav', path: '/tmp/boom.wav', t: 4.0, gain_db: -3 }],
    },
    preview_frames: [],
    rendered_mp4: '/tmp/final.mp4',
    render_encoder: 'gpu:h264_nvenc',
    revisions: [],
  };

  const sum = summarizeDirectorTimeline(tl);
  assert.equal(sum.editedDurationSec, 14.2);
  assert.equal(sum.deadAirRemovedSec, 3.8);
  assert.equal(sum.badTakesRemoved, 2);
  assert.equal(sum.chromakeyCount, 1);
  assert.equal(sum.encoderLabel, 'GPU h264_nvenc');
});

test('computeTrackSpanPct and formatTimecodeShort clamp cleanly', () => {
  assert.equal(formatTimecodeShort(65.4), '01:05.4');
  const span = computeTrackSpanPct(2, 6, 10);
  assert.equal(span.leftPct, 20);
  assert.equal(span.widthPct, 40);

  const preset: DirectorPreset = {
    id: 'fast_creator',
    name: 'Fast Creator',
    created_at: '2026-11-30T00:00:00Z',
    fps: 60,
    gpu_policy: 'prefer_gpu',
    prompt: 'Fast cuts',
    cli_command: '',
  };
  assert.equal(
    buildPresetOneCommand(preset, 'vlog_take1.mp4'),
    'python director.py auto --raw "raw/vlog_take1.mp4" --preset "presets/fast_creator.json"'
  );
});
