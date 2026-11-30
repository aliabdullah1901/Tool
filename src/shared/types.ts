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
export type LayoutMode = 'blur' | 'crop' | 'split_cam' | 'headline' | 'meme';
export type CaptionTemplate =
  | 'hormozi_pop'
  | 'clean_bold'
  | 'boxed_dark'
  | 'neon_cyan'
  | 'minimal_lower';
export type CaptionPosition = 'bottom' | 'middle' | 'top';
export type WhisperBackend = 'auto' | 'api' | 'local';
export type EncoderMode = 'auto' | 'nvenc' | 'qsv' | 'amf' | 'videotoolbox' | 'cpu';
export type DeviceMode = 'auto' | 'cuda' | 'cpu';

export type WatermarkStyle = 'off' | 'drift' | 'center' | 'low';
export type WatermarkSize = 'small' | 'medium' | 'large';
export type MusicMood = 'none' | 'hype' | 'emotional' | 'chill';
export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export type ClipMood = 'funny' | 'hype' | 'emotional' | 'scary' | 'chill';

export interface BrainScores {
  scroll_stop: number;
  emotion: number;
  surprise: number;
  humor: number;
  clarity: number;
  payoff: number;
  talkability: number;
  shareability: number;
  rewatch: number;
}

export interface BeatReaction {
  t: number;
  text: string;
}

export interface CropRect {
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  w: number; // 0.05..1 normalized width
  h: number; // 0.05..1 normalized height
}

export interface CampaignPreset {
  id: string;
  name: string;
  niche:
    | 'variety_gaming_rage'
    | 'competitive_fps'
    | 'irl_commentary'
    | 'facts_and_figures'
    | 'custom';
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
  payoff_text?: string;
  headline?: string;
  premise?: string;
  mood?: ClipMood;
  theme?: string;
  banger?: boolean;
  sensitive?: boolean;
  sensitive_reason?: string;
  brain?: BrainScores;
  payoff_t?: number;
  reactions?: BeatReaction[];
  social_caption?: string;
  description?: string;
  tags?: string[];
  hashtags?: string[];
  review_status?: ReviewStatus;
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
  watermark_style?: WatermarkStyle;
  watermark_text?: string;
  watermark_opacity?: number;
  watermark_size?: WatermarkSize;
  music_mood?: MusicMood;
  music_db?: number;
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
  watermarkStyle: WatermarkStyle;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkSize: WatermarkSize;
  musicMood: MusicMood;
  musicDb: number;
  launchMode: boolean;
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

export interface DoctorCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  fixHint?: string;
}

export interface SystemDoctorReport {
  summary: 'ready' | 'needs_attention' | 'blocked';
  checkedAt: string;
  checks: DoctorCheck[];
}

export interface StorageSummary {
  totalBytes: number;
  uploadsBytes: number;
  runsBytes: number;
  jobCount: number;
  uploadCount: number;
}
