import type {
  CampaignPreset,
  CaptionTemplate,
  ClipCandidate,
  CropRect,
  JobOptions,
  PlatformKind,
} from '../shared/types';

export interface PlatformDetection {
  platform: PlatformKind;
  label: string;
  chatReplaySupported: boolean;
  valid: boolean;
}

export const DEFAULT_CAM_CROP: CropRect = { x: 0.02, y: 0.62, w: 0.24, h: 0.34 };
export const DEFAULT_GAME_CROP: CropRect = { x: 0.14, y: 0.0, w: 0.72, h: 1.0 };

export const CAM_POSITION_PRESETS: Array<{ id: string; label: string; rect: CropRect }> = [
  { id: 'bl', label: 'Bottom-Left Cam', rect: { x: 0.02, y: 0.62, w: 0.24, h: 0.34 } },
  { id: 'br', label: 'Bottom-Right Cam', rect: { x: 0.74, y: 0.62, w: 0.24, h: 0.34 } },
  { id: 'tr', label: 'Top-Right Cam', rect: { x: 0.74, y: 0.04, w: 0.24, h: 0.34 } },
  { id: 'tl', label: 'Top-Left Cam', rect: { x: 0.02, y: 0.04, w: 0.24, h: 0.34 } },
];

export const CAPTION_TEMPLATE_META: Record<
  CaptionTemplate,
  { label: string; description: string; defaultAccent: string }
> = {
  hormozi_pop: {
    label: 'Hormozi Bold',
    description: 'Punchy bold caps + heavy stroke',
    defaultAccent: '#FFE600',
  },
  clean_bold: {
    label: 'Clean Sans',
    description: 'Crisp white subtitles + soft shadow',
    defaultAccent: '#FFFFFF',
  },
  boxed_dark: {
    label: 'Dark Boxed',
    description: 'High-legibility dark plate behind words',
    defaultAccent: '#FFE600',
  },
  neon_cyan: {
    label: 'Esports Cyan',
    description: 'Bright cyan highlight + crisp outline',
    defaultAccent: '#38BDF8',
  },
  minimal_lower: {
    label: 'Minimal Lower',
    description: 'Clean compact captions for IRL/talk',
    defaultAccent: '#E2E8F0',
  },
};

export const DEFAULT_CAMPAIGNS: CampaignPreset[] = [
  {
    id: 'variety_gaming_rage',
    name: 'Variety Gaming & Funny Rage',
    niche: 'variety_gaming_rage',
    guidance:
      'Focus on unscripted screams, jump scares, absurd deaths, co-op betrayal, and desk-slam rage with immediate 2.5s hook payoff.',
    extraHype: [
      'rage',
      'uninstall',
      'rigged',
      'clip that',
      'scared',
      'respawn',
      'controller',
      'scream',
    ],
    minDur: 15,
    maxDur: 65,
    minScore: 7,
    layout: 'blur',
    hookStyle: 'kinetic_banner',
    zoomPunch: 'snap',
    hookSfx: 'impact_boom',
    captionTemplate: 'hormozi_pop',
    captionPosition: 'bottom',
    captionAccent: '#FFE600',
    builtIn: true,
  },
  {
    id: 'competitive_fps',
    name: 'Competitive FPS & Clutches',
    niche: 'competitive_fps',
    guidance:
      'Focus on 1vX clutch plays, insane flicks, team comms erupting, and fast 2-4s setup before the round-winning shot.',
    extraHype: ['clutch', 'one tap', 'ace', 'diff', 'planted', 'defuse', 'flick'],
    minDur: 15,
    maxDur: 60,
    minScore: 7,
    layout: 'split_cam',
    hookStyle: 'kinetic_banner',
    zoomPunch: 'snap',
    hookSfx: 'glitch_pop',
    captionTemplate: 'neon_cyan',
    captionPosition: 'middle',
    captionAccent: '#38BDF8',
    builtIn: true,
  },
  {
    id: 'irl_commentary',
    name: 'IRL, Podcasts & Reactions',
    niche: 'irl_commentary',
    guidance:
      'Focus on bold opening hooks, hilarious story twists, heated debates, and clean standalone comedic reactions.',
    extraHype: ['wait', 'actually', 'honestly', 'listen', 'cap', 'crazy', 'story'],
    minDur: 18,
    maxDur: 75,
    minScore: 7,
    layout: 'crop',
    hookStyle: 'clean_top',
    zoomPunch: 'slow_push',
    hookSfx: 'whoosh_riser',
    captionTemplate: 'boxed_dark',
    captionPosition: 'bottom',
    captionAccent: '#FFE600',
    builtIn: true,
  },
  {
    id: 'facts_and_figures',
    name: 'Facts, Figures & Q&A Reveals',
    niche: 'facts_and_figures',
    guidance:
      'Open with an intriguing question or surprising number in the first 3s, keep curiosity tension high, and deliver the exact factual answer or figure right at the end.',
    extraHype: [
      'did you know',
      'percent',
      'billion',
      'million',
      'actually',
      'turns out',
      'reason',
      'answer',
      'fact',
      'number',
      'why',
      'secret',
    ],
    minDur: 18,
    maxDur: 65,
    minScore: 7,
    layout: 'blur',
    hookStyle: 'kinetic_banner',
    zoomPunch: 'slow_push',
    hookSfx: 'whoosh_riser',
    captionTemplate: 'boxed_dark',
    captionPosition: 'bottom',
    captionAccent: '#B8FF00',
    builtIn: true,
  },
];

export const SAMPLE_VARIETY_CLIPS: ClipCandidate[] = [
  {
    index: 1,
    title: '0HP Boss Rage Uninstall',
    category: 'funny rage',
    start: 1420.5,
    end: 1456.0,
    range: '00:23:40 - 00:24:16',
    llm_score: 9,
    signal: 9.4,
    final: 9.12,
    hook_line: 'No shot that hitbox actually counted—WAIT WHAT?!',
    hook_text: 'NO *WAY* THAT HITBOX COUNTED',
    headline: 'HE LOST A 40-MIN *NO-HIT* RUN AT 0HP',
    premise: 'A single pixel hitbox turns a flawless boss run into an instant controller slam.',
    mood: 'hype',
    theme: 'boss_rage',
    banger: true,
    sensitive: false,
    payoff_t: 14.5,
    reactions: [
      { t: 5.2, text: 'ZERO HP?!' },
      { t: 14.5, text: 'UNINSTALLED' },
    ],
    brain: {
      scroll_stop: 9,
      emotion: 10,
      surprise: 9,
      humor: 9,
      clarity: 9,
      payoff: 10,
      talkability: 8,
      shareability: 9,
      rewatch: 9,
    },
    social_caption: '0HP hitbox robbed a 40-min run 😭 Wait for the controller drop.',
    description:
      'Forty minutes of patience erased by one invisible boss hitbox. Would you keep playing or alt+F4?\n\n#gaming #bossfight #shorts #rage',
    hashtags: ['gaming', 'bossfight', 'rage', 'shorts'],
    tags: ['boss rage', 'gaming fails', 'hitbox', 'twitch highlights', 'shorts'],
    review_status: 'approved',
    hook_style: 'kinetic_banner',
    zoom_punch: 'snap',
    hook_sfx: 'impact_boom',
    layout: 'split_cam',
    caption_template: 'hormozi_pop',
    caption_position: 'middle',
    caption_accent: '#FFE600',
    words_per_line: 3,
    hook_duration: 2.8,
    zoom_intensity: 1.14,
    cam_crop: DEFAULT_CAM_CROP,
    game_crop: DEFAULT_GAME_CROP,
    split_ratio: 0.38,
    audio_normalize: true,
    creator_tag: '',
    watermark_style: 'off',
    watermark_text: '',
    watermark_opacity: 0.25,
    watermark_size: 'medium',
    music_mood: 'none',
    music_db: -22,
    why: 'Instant controller disbelief followed by mic-peaking laughter and chat spam.',
    editing_tip: 'Hit snap zoom on the first scream and keep upper hook plate clear of boss HP bar.',
    file: null,
    backup_file: null,
  },
  {
    index: 2,
    title: 'Co-Op Friendly Fire Betrayal',
    category: 'co-op chaos',
    start: 3890.0,
    end: 3924.2,
    range: '01:04:50 - 01:05:24',
    llm_score: 8,
    signal: 8.7,
    final: 8.21,
    hook_line: 'Bro do NOT press that red button right now.',
    hook_text: 'HE *PRESSED* THE BUTTON',
    headline: 'ONE BUTTON WIPED THE *ENTIRE* SQUAD',
    premise: 'Ignored a 3-second warning and triggered an instant squad wipe.',
    mood: 'funny',
    theme: 'coop_betrayal',
    banger: false,
    sensitive: true,
    sensitive_reason: 'Loud mic-peaking expletives at 11s',
    payoff_t: 11.0,
    reactions: [
      { t: 4.0, text: 'DON’T DO IT' },
      { t: 11.2, text: 'SQUAD WIPED' },
    ],
    brain: {
      scroll_stop: 8,
      emotion: 8,
      surprise: 9,
      humor: 9,
      clarity: 8,
      payoff: 8,
      talkability: 8,
      shareability: 8,
      rewatch: 8,
    },
    social_caption: 'Every friend group has THAT one player who still presses it 💀',
    description:
      'Three teammates screamed no. One teammate pressed yes.\n\n#coop #gamingclips #funny #shorts',
    hashtags: ['coop', 'gamingclips', 'funny', 'shorts'],
    tags: ['coop fails', 'friendly fire', 'gaming comedy', 'twitch', 'shorts'],
    review_status: 'pending',
    hook_style: 'kinetic_banner',
    zoom_punch: 'snap',
    hook_sfx: 'glitch_pop',
    layout: 'headline',
    caption_template: 'boxed_dark',
    caption_position: 'bottom',
    caption_accent: '#FFE600',
    words_per_line: 3,
    hook_duration: 2.8,
    zoom_intensity: 1.14,
    cam_crop: DEFAULT_CAM_CROP,
    game_crop: DEFAULT_GAME_CROP,
    split_ratio: 0.38,
    audio_normalize: true,
    creator_tag: '',
    watermark_style: 'drift',
    watermark_text: '@clipforge',
    watermark_opacity: 0.28,
    watermark_size: 'medium',
    music_mood: 'none',
    music_db: -22,
    why: 'Clear 2-second tension setup with an immediate squad-wipe comedic payoff.',
    editing_tip: 'Keep the 1-second silence right after the explosion before cutting.',
    file: null,
    backup_file: null,
  },
  {
    index: 3,
    title: 'Horror Jump Scare Chair Flip',
    category: 'jump scare',
    start: 6142.0,
    end: 6171.5,
    range: '01:42:22 - 01:42:51',
    llm_score: 8,
    signal: 9.1,
    final: 8.33,
    hook_line: 'Chat why is this hallway completely silent?',
    hook_text: 'WAIT FOR THE *DOOR*',
    headline: 'THE *SILENCE* BEFORE THE CHAIR FLIPPED',
    premise: 'Total hallway silence leads into an unexpected doorway jump scare.',
    mood: 'scary',
    theme: 'horror_scare',
    banger: false,
    sensitive: false,
    payoff_t: 16.4,
    reactions: [{ t: 16.4, text: 'CHAIR GONE' }],
    brain: {
      scroll_stop: 8,
      emotion: 9,
      surprise: 9,
      humor: 8,
      clarity: 8,
      payoff: 9,
      talkability: 7,
      shareability: 8,
      rewatch: 8,
    },
    social_caption: 'Audio silence in horror games NEVER ends well 👀',
    description:
      'When the background music stops, you know it is already too late.\n\n#horrorgaming #jumpscare #clips #shorts',
    hashtags: ['horrorgaming', 'jumpscare', 'clips', 'shorts'],
    tags: ['jump scare', 'horror game', 'streamer reaction', 'twitch clips', 'shorts'],
    review_status: 'pending',
    hook_style: 'clean_top',
    zoom_punch: 'slow_push',
    hook_sfx: 'whoosh_riser',
    layout: 'meme',
    caption_template: 'clean_bold',
    caption_position: 'bottom',
    caption_accent: '#FFFFFF',
    words_per_line: 3,
    hook_duration: 2.6,
    zoom_intensity: 1.12,
    cam_crop: DEFAULT_CAM_CROP,
    game_crop: DEFAULT_GAME_CROP,
    split_ratio: 0.38,
    audio_normalize: true,
    creator_tag: '',
    watermark_style: 'off',
    watermark_text: '',
    watermark_opacity: 0.25,
    watermark_size: 'medium',
    music_mood: 'none',
    music_db: -22,
    why: 'Escalating whisper tension directly into a genuine chair-flipping scare.',
    editing_tip: 'Slow push during the hallway walk pulls eyes right into the doorway.',
    file: null,
    backup_file: null,
  },
];

export function clampCropRect(r: CropRect): CropRect {
  const w = Math.min(1, Math.max(0.08, Number(r.w) || 0.25));
  const h = Math.min(1, Math.max(0.08, Number(r.h) || 0.25));
  const x = Math.min(1 - w, Math.max(0, Number(r.x) || 0));
  const y = Math.min(1 - h, Math.max(0, Number(r.y) || 0));
  return {
    x: Number(x.toFixed(3)),
    y: Number(y.toFixed(3)),
    w: Number(w.toFixed(3)),
    h: Number(h.toFixed(3)),
  };
}

export function formatCropArg(r: CropRect): string {
  const c = clampCropRect(r);
  return `${c.x},${c.y},${c.w},${c.h}`;
}

export function detectPlatformClient(rawInput: string): PlatformDetection {
  const val = rawInput.trim();
  if (!val) {
    return {
      platform: 'url',
      label: 'Enter a stream URL or drop a video',
      chatReplaySupported: false,
      valid: false,
    };
  }
  const low = val.toLowerCase();
  if (/^https?:\/\//i.test(val)) {
    if (low.includes('twitch.tv')) {
      if (low.includes('/videos/')) {
        return {
          platform: 'twitch_vod',
          label: 'Twitch VOD',
          chatReplaySupported: true,
          valid: true,
        };
      }
      if (low.includes('/clip/') || low.includes('clips.twitch.tv')) {
        return {
          platform: 'twitch_clip',
          label: 'Twitch Clip',
          chatReplaySupported: false,
          valid: true,
        };
      }
      return {
        platform: 'twitch_vod',
        label: 'Twitch Stream',
        chatReplaySupported: false,
        valid: true,
      };
    }
    if (low.includes('youtube.com') || low.includes('youtu.be')) {
      return {
        platform: 'youtube',
        label: 'YouTube Stream / VOD',
        chatReplaySupported: true,
        valid: true,
      };
    }
    if (low.includes('kick.com')) {
      return {
        platform: 'kick',
        label: 'Kick VOD',
        chatReplaySupported: false,
        valid: true,
      };
    }
    return {
      platform: 'url',
      label: 'Stream URL',
      chatReplaySupported: false,
      valid: true,
    };
  }
  return {
    platform: 'local_file',
    label: 'Local Video Path',
    chatReplaySupported: false,
    valid: true,
  };
}

export function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseClipperStage(
  line: string,
  currentStage: string,
  currentPct: number
): { stage: string; progressPct: number } {
  const t = line.trim();
  if (t.startsWith('[0]')) {
    return { stage: 'Checking LLM connection', progressPct: Math.max(currentPct, 5) };
  }
  if (t.startsWith('[1]')) {
    return { stage: 'Preparing media source', progressPct: Math.max(currentPct, 15) };
  }
  if (t.startsWith('[2]')) {
    return { stage: 'Fetching chat replay', progressPct: Math.max(currentPct, 28) };
  }
  if (t.startsWith('[3]')) {
    return { stage: 'Scanning audio loudness', progressPct: Math.max(currentPct, 42) };
  }
  if (t.startsWith('[4]')) {
    return { stage: 'Transcribing peak windows', progressPct: Math.max(currentPct, 55) };
  }
  const sttMatch = t.match(/API STT:\s*(\d+)\/(\d+)/);
  if (sttMatch) {
    const done = Number(sttMatch[1]);
    const total = Math.max(1, Number(sttMatch[2]));
    return {
      stage: `Transcribing peaks (${done}/${total})`,
      progressPct: Math.max(currentPct, 55 + Math.round((done / total) * 15)),
    };
  }
  if (t.startsWith('[5]')) {
    return { stage: 'Scoring & judging highlights', progressPct: Math.max(currentPct, 72) };
  }
  const batchPeakMatch = t.match(/^\[(\d+)-(\d+)\/(\d+)\]\s+judging/);
  if (batchPeakMatch) {
    const end = Number(batchPeakMatch[2]);
    const total = Math.max(1, Number(batchPeakMatch[3]));
    return {
      stage: `Judging highlights (${end}/${total})`,
      progressPct: Math.max(currentPct, 72 + Math.round((end / total) * 14)),
    };
  }
  const peakMatch = t.match(/^\[(\d+)\/(\d+)\]\s+(?:peak at|\d{2}:)/);
  if (peakMatch) {
    const i = Number(peakMatch[1]);
    const total = Math.max(1, Number(peakMatch[2]));
    return {
      stage: `Judging highlight ${i}/${total}`,
      progressPct: Math.max(currentPct, 72 + Math.round((i / total) * 14)),
    };
  }
  if (t.startsWith('[6]')) {
    return { stage: 'Rendering 9:16 scroll-stoppers', progressPct: Math.max(currentPct, 88) };
  }
  const clipMatch = t.match(/^clip\s+(\d+)\/(\d+):/);
  if (clipMatch) {
    const i = Number(clipMatch[1]);
    const total = Math.max(1, Number(clipMatch[2]));
    return {
      stage: `Rendering clip ${i}/${total}`,
      progressPct: Math.max(currentPct, 88 + Math.round((i / total) * 10)),
    };
  }
  if (t.startsWith('[DONE]')) {
    return { stage: 'Completed', progressPct: 100 };
  }
  return { stage: currentStage, progressPct: currentPct };
}

export function buildClipperArgs(params: {
  scriptPath: string;
  sourceRef: string;
  outDir: string;
  campaign: CampaignPreset;
  campaignJsonPath?: string;
  options: JobOptions;
  resumeRender?: boolean;
}): string[] {
  const { scriptPath, sourceRef, outDir, campaign, campaignJsonPath, options, resumeRender } = params;
  const args: string[] = [
    '-u',
    scriptPath,
    sourceRef,
    '--out',
    outDir,
    '--top',
    String(options.top),
    '--min-score',
    String(options.minScore),
    '--whisper-backend',
    options.whisperBackend,
    '--whisper-model',
    options.whisperModel,
    '--device',
    options.device,
    '--encoder',
    options.encoder,
    '--fps',
    String(options.fps || 30),
    '--layout',
    options.layout,
    '--cam-crop',
    formatCropArg(options.camCrop || DEFAULT_CAM_CROP),
    '--game-crop',
    formatCropArg(options.gameCrop || DEFAULT_GAME_CROP),
    '--split-ratio',
    String(options.splitRatio || 0.38),
    '--niche',
    campaign.niche,
    '--hook-style',
    options.hookStyle,
    '--hook-duration',
    String(options.hookDuration || 2.8),
    '--zoom-punch',
    options.zoomPunch,
    '--zoom-intensity',
    String(options.zoomIntensity || 1.14),
    '--hook-sfx',
    options.hookSfx,
    '--caption-template',
    options.captionTemplate || 'hormozi_pop',
    '--caption-position',
    options.captionPosition || 'bottom',
    '--caption-accent',
    options.captionAccent || '#FFE600',
    '--words-per-line',
    String(options.wordsPerLine || 3),
  ];
  if (options.language.trim()) {
    args.push('--language', options.language.trim());
  }
  if (campaignJsonPath) {
    args.push('--campaign-json', campaignJsonPath);
  }
  if (options.layout === 'split_cam' && options.autoCam) {
    args.push('--auto-cam');
  }
  if (options.audioNormalize) {
    args.push('--audio-normalize');
  }
  if (options.creatorTag.trim()) {
    args.push('--creator-tag', options.creatorTag.trim());
  }
  if (options.watermarkStyle && options.watermarkStyle !== 'off') {
    args.push('--watermark-style', options.watermarkStyle);
    args.push('--watermark-opacity', String(options.watermarkOpacity ?? 0.25));
    args.push('--watermark-size', options.watermarkSize || 'medium');
    if (options.watermarkText?.trim()) {
      args.push('--watermark-text', options.watermarkText.trim());
    }
  }
  if (options.musicMood && options.musicMood !== 'none') {
    args.push('--music-mood', options.musicMood);
    args.push('--music-db', String(options.musicDb ?? -22));
  }
  if (options.launchMode) {
    args.push('--launch-mode');
  }
  if (options.noChat) {
    args.push('--no-chat');
  }
  if (options.fullDownload) {
    args.push('--full');
  }
  if (resumeRender) {
    args.push('--resume-render');
  }
  return args;
}
