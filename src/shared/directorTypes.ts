export interface GpuEncoderFamily {
  family: 'nvenc' | 'qsv' | 'amf' | 'videotoolbox' | 'vaapi';
  codec: string;
}

export interface GpuProbeSummary {
  compiled_codecs: string[];
  available_gpu: GpuEncoderFamily[];
  preferred: string | null;
  preferred_codec: string;
  mode: 'gpu' | 'cpu';
  gpu_name: string | null;
}

export interface StyleProfile {
  name: string;
  pacing: {
    avg_shot_s: number;
    cuts_per_min: number;
    dead_air_threshold_s: number;
    punch_zoom_interval_s: number;
    zoom_intensity: number;
    camera_shake_intensity: number;
    transition: string;
  };
  captions: {
    font: string;
    size: number;
    primary_color: string;
    accent_color: string;
    outline_color: string;
    position: 'top' | 'middle' | 'bottom';
    words_per_line: number;
    animation: string;
    hook_duration_s: number;
  };
  color_grade: {
    preset: string;
    contrast: number;
    saturation: number;
    brightness: number;
    gamma: number;
  };
  audio_mix: {
    vocal_lufs: number;
    music_db: number;
    duck_threshold_db: number;
    duck_ratio: number;
    sfx_gain_db: number;
  };
  sources: string[];
}

export interface AssetMemeEntry {
  id: string;
  filename: string;
  path: string;
  kind: 'video' | 'gif' | 'image';
  width: number;
  height: number;
  duration: number;
  chromakey: boolean;
  chromakey_color: string | null;
  chromakey_similarity: number;
  chromakey_blend: number;
  green_ratio: number;
  triggers: string[];
  default_role: string;
}

export interface AssetSfxEntry {
  id: string;
  filename: string;
  path: string;
  kind: 'audio';
  duration: number;
  triggers: string[];
}

export interface AssetsManifest {
  generated_at: string;
  memes: AssetMemeEntry[];
  sfx: AssetSfxEntry[];
}

export interface TimelineCutSegment {
  start: number;
  end: number;
  out_start?: number;
  out_end?: number;
  reason?: string;
}

export interface TimelineOverlay {
  id: string;
  asset_id: string;
  filename: string;
  path: string;
  kind: 'video' | 'gif' | 'image';
  start: number;
  end: number;
  x: number;
  y: number;
  w: number;
  zone: string;
  chromakey: boolean;
  chromakey_color: string;
  chromakey_similarity: number;
  chromakey_blend: number;
}

export interface TimelineRevision {
  rev: number;
  at: string;
  prompt: string;
  changes: string[];
}

export interface TimelinePreviewFrame {
  index: number;
  t: number;
  filename: string;
  label: string;
}

export interface DirectorTimeline {
  project_id: string;
  project_dir: string;
  created_at: string;
  prompt: string;
  source_video: string;
  source_filename: string;
  fps: number;
  resolution: { width: number; height: number };
  gpu_policy: 'prefer_gpu' | 'require_gpu';
  gpu_probe?: GpuProbeSummary;
  style_source?: string;
  stats: {
    stt_method: string;
    source_duration_s: number;
    edited_duration_s: number;
    dead_air_removed_s: number;
    bad_takes_removed: number;
    cut_count: number;
  };
  hook: {
    title: string;
    duration_s: number;
    style: string;
  };
  cuts: TimelineCutSegment[];
  reframe: {
    method: string;
    source_width: number;
    source_height: number;
    target_width: number;
    target_height: number;
    subject_center: { x: number; y: number };
    keyframes: Array<{ t: number; x: number; y: number }>;
  };
  zoom_punches: Array<{ t: number; duration: number; scale: number; reason: string }>;
  camera_shakes: Array<{ t: number; duration: number; amplitude_px: number }>;
  color_grade: StyleProfile['color_grade'];
  captions: StyleProfile['captions'] & {
    words: Array<{ s: number; e: number; w: string }>;
  };
  overlays: TimelineOverlay[];
  audio: StyleProfile['audio_mix'] & {
    music_mood: string;
    sfx_cues: Array<{ id: string; asset_id: string; filename: string; path: string; t: number; gain_db: number }>;
  };
  preview_frames: TimelinePreviewFrame[];
  rendered_mp4: string | null;
  render_encoder: string | null;
  revisions: TimelineRevision[];
}

export interface DirectorPreset {
  id: string;
  name: string;
  created_at: string;
  fps: number;
  gpu_policy: 'prefer_gpu' | 'require_gpu';
  prompt: string;
  cli_command: string;
}

export interface DirectorWorkspaceState {
  rawFiles: string[];
  referenceFiles: string[];
  memeFiles: string[];
  sfxFiles: string[];
  styleMarkdown: string;
  styleProfile: StyleProfile | null;
  manifest: AssetsManifest;
  projects: DirectorTimeline[];
  presets: DirectorPreset[];
  gpuProbe: GpuProbeSummary | null;
}
