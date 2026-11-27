export type PlatformKind =
  | 'twitch_vod'
  | 'twitch_clip'
  | 'youtube'
  | 'kick'
  | 'local_file'
  | 'url';

export type HookStyle = 'kinetic_banner' | 'clean_top' | 'minimal' | 'none';
export type ZoomPunch = 'snap' | 'slow_push' | 'off';
export type HookSfx = 'impact_boom' | 'whoosh_riser' | 'glitch_pop' | 'none';
export type LayoutMode = 'blur' | 'crop' | 'split_cam';
export type CaptionTemplate =
  | 'hormozi_pop'
  | 'clean_bold'
  | 'boxed_dark'
  | 'neon_cyan'
  | 'minimal_lower';
export type CaptionPosition = 'bottom' | 'middle' | 'top';
export type WhisperBackend = 'auto' | 'api' | 'local';
export type EncoderMode = 'auto' | 'nvenc' | 'cpu';
export type DeviceMode = 'auto' | 'cuda' | 'cpu';

export interface CropRect {
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  w: number; // 0.05..1 normalized width
  h: number; // 0.05..1 normalized height
}

export interface CampaignPreset {
  id: string;
  name: string;
  niche: 'variety_gaming_rage' | 'competitive_fps' | 'irl_commentary' | 'custom';
  guidance: string;
  extraHype: string[];
  minDur: number;
  maxDur: number;
  minScore: number;
  layout: LayoutMode;
  hookStyle: HookStyle;
  zoomPunch: ZoomPunch;
  hookSfx: HookSfx;
  captionTemplate?: CaptionTemplate;
  captionPosition?: CaptionPosition;
  captionAccent?: string;
  builtIn?: boolean;
}

export interface ClipCandidate {
  index: number;
  title: string;
  category: string;
  start: number;
  end: number;
  range: string;
  llm_score: number;
  signal: number;
  final: number;
  hook_line: string;
  hook_text: string;
  hook_style: HookStyle;
  zoom_punch: ZoomPunch;
  hook_sfx: HookSfx;
  layout: LayoutMode;
  caption_template?: CaptionTemplate;
  caption_position?: CaptionPosition;
  caption_accent?: string;
  words_per_line?: number;
  hook_duration?: number;
  zoom_intensity?: number;
  cam_crop?: CropRect;
  game_crop?: CropRect;
  split_ratio?: number;
  audio_normalize?: boolean;
  creator_tag?: string;
  why: string;
  editing_tip: string;
  file: string | null;
  backup_file?: string | null;
  render_rev?: number;
}

export interface JobOptions {
  top: number;
  minScore: number;
  minDur: number;
  maxDur: number;
  language: string;
  whisperBackend: WhisperBackend;
  whisperModel: string;
  device: DeviceMode;
  encoder: EncoderMode;
  fps: 30 | 60;
  layout: LayoutMode;
  camCrop: CropRect;
  gameCrop: CropRect;
  splitRatio: number;
  autoCam?: boolean;
  hookStyle: HookStyle;
  hookDuration: number;
  zoomPunch: ZoomPunch;
  zoomIntensity: number;
  hookSfx: HookSfx;
  captionTemplate: CaptionTemplate;
  captionPosition: CaptionPosition;
  captionAccent: string;
  wordsPerLine: 2 | 3 | 4;
  audioNormalize: boolean;
  creatorTag: string;
  noChat: boolean;
  fullDownload: boolean;
}

export interface ClipJob {
  id: string;
  sourceType: 'upload' | 'url' | 'local_path';
  sourceLabel: string;
  sourceRef: string;
  platform: PlatformKind;
  campaignId: string;
  campaignName: string;
  options: JobOptions;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'sample';
  stage: string;
  progressPct: number;
  outDir: string;
  logs: string[];
  clips: ClipCandidate[];
  error?: string;
  resumable?: boolean;
  createdAt: string;
}

export interface SystemStatus {
  pythonCmd: string | null;
  pythonOk: boolean;
  ffmpegOk: boolean;
  ffprobeOk: boolean;
  ytdlpOk: boolean;
  gpuName: string | null;
  nvencOk: boolean;
  llmConfigured: boolean;
  sttConfigured: boolean;
  platformOs: string;
}

export interface StorageSummary {
  totalBytes: number;
  uploadsBytes: number;
  runsBytes: number;
  jobCount: number;
  uploadCount: number;
}
