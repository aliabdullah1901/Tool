import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClipperArgs,
  clampCropRect,
  DEFAULT_CAM_CROP,
  DEFAULT_CAMPAIGNS,
  DEFAULT_GAME_CROP,
  detectPlatformClient,
  formatSeconds,
  parseClipperStage,
} from './clipForge';

test('detectPlatformClient identifies Twitch VOD, YouTube, Kick, and local paths', () => {
  const twitchVod = detectPlatformClient('https://www.twitch.tv/videos/234567890');
  assert.equal(twitchVod.platform, 'twitch_vod');
  assert.equal(twitchVod.chatReplaySupported, true);
  assert.equal(twitchVod.valid, true);

  const twitchClip = detectPlatformClient('https://clips.twitch.tv/FunnyMoment');
  assert.equal(twitchClip.platform, 'twitch_clip');
  assert.equal(twitchClip.chatReplaySupported, false);

  const yt = detectPlatformClient('https://www.youtube.com/live/H-4PyJlhI9g');
  assert.equal(yt.platform, 'youtube');
  assert.equal(yt.chatReplaySupported, true);

  const kick = detectPlatformClient('https://kick.com/creator/videos/123');
  assert.equal(kick.platform, 'kick');
  assert.equal(kick.valid, true);

  const local = detectPlatformClient('C:\\VODs\\elden_ring.mkv');
  assert.equal(local.platform, 'local_file');
  assert.equal(local.valid, true);

  const empty = detectPlatformClient('   ');
  assert.equal(empty.valid, false);
});

test('parseClipperStage tracks stages and monotonic progress percentages', () => {
  let state = parseClipperStage('[0] Checking LLM...', 'Starting', 0);
  assert.equal(state.stage, 'Checking LLM connection');
  assert.equal(state.progressPct, 5);

  state = parseClipperStage('[2] Fetching Twitch chat replay for VOD 123...', state.stage, state.progressPct);
  assert.equal(state.stage, 'Fetching chat replay');
  assert.equal(state.progressPct, 28);

  state = parseClipperStage('API STT: 3/6 done | 2.1s elapsed', state.stage, state.progressPct);
  assert.equal(state.stage, 'Transcribing peaks (3/6)');
  assert.ok(state.progressPct >= 60);

  state = parseClipperStage('[5] Scoring highlights...', state.stage, state.progressPct);
  assert.equal(state.stage, 'Scoring & judging highlights');
  assert.equal(state.progressPct, 72);

  state = parseClipperStage('  [1-5/24] judging 5 peaks...', state.stage, state.progressPct);
  assert.equal(state.stage, 'Judging highlights (5/24)');
  assert.ok(state.progressPct >= 75);

  state = parseClipperStage('    [10/24] 00:40:15 kept: Boss Rage (llm 9, signal 8.4)', state.stage, state.progressPct);
  assert.equal(state.stage, 'Judging highlight 10/24');
  assert.ok(state.progressPct >= 78);

  state = parseClipperStage('[DONE] finished in 14.2s', state.stage, state.progressPct);
  assert.equal(state.stage, 'Completed');
  assert.equal(state.progressPct, 100);
});

test('buildClipperArgs passes Variety Gaming preset, split_cam crops, caption template, and resume flags', () => {
  const variety = DEFAULT_CAMPAIGNS[0];
  const args = buildClipperArgs({
    scriptPath: 'clipper.py',
    sourceRef: 'https://www.twitch.tv/videos/999',
    outDir: 'workspace/runs/run1',
    campaign: variety,
    campaignJsonPath: 'workspace/runs/run1/campaign.json',
    resumeRender: true,
    options: {
      top: 8,
      minScore: 7,
      minDur: 15,
      maxDur: 65,
      language: 'en',
      whisperBackend: 'auto',
      whisperModel: 'small',
      device: 'auto',
      encoder: 'auto',
      fps: 60,
      layout: 'split_cam',
      camCrop: DEFAULT_CAM_CROP,
      gameCrop: DEFAULT_GAME_CROP,
      splitRatio: 0.4,
      autoCam: true,
      hookStyle: 'kinetic_banner',
      hookDuration: 3.0,
      zoomPunch: 'snap',
      zoomIntensity: 1.18,
      hookSfx: 'impact_boom',
      captionTemplate: 'boxed_dark',
      captionPosition: 'middle',
      captionAccent: '#38BDF8',
      wordsPerLine: 2,
      audioNormalize: true,
      creatorTag: '@gamer',
      watermarkStyle: 'drift',
      watermarkText: '@gamer_wm',
      watermarkOpacity: 0.3,
      watermarkSize: 'large',
      musicMood: 'hype',
      musicDb: -20,
      launchMode: true,
      noChat: false,
      fullDownload: false,
    },
  });

  assert.equal(args[0], '-u');
  assert.equal(args[1], 'clipper.py');
  assert.equal(args[args.indexOf('--layout') + 1], 'split_cam');
  assert.equal(args[args.indexOf('--cam-crop') + 1], '0.02,0.62,0.24,0.34');
  assert.equal(args[args.indexOf('--caption-template') + 1], 'boxed_dark');
  assert.equal(args[args.indexOf('--caption-position') + 1], 'middle');
  assert.equal(args[args.indexOf('--words-per-line') + 1], '2');
  assert.equal(args[args.indexOf('--fps') + 1], '60');
  assert.equal(args[args.indexOf('--creator-tag') + 1], '@gamer');
  assert.equal(args[args.indexOf('--watermark-style') + 1], 'drift');
  assert.equal(args[args.indexOf('--watermark-text') + 1], '@gamer_wm');
  assert.equal(args[args.indexOf('--watermark-size') + 1], 'large');
  assert.equal(args[args.indexOf('--music-mood') + 1], 'hype');
  assert.equal(args[args.indexOf('--music-db') + 1], '-20');
  assert.ok(args.includes('--launch-mode'));
  assert.ok(args.includes('--auto-cam'));
  assert.ok(args.includes('--audio-normalize'));
  assert.ok(args.includes('--resume-render'));
});

test('clampCropRect bounds crop boxes within 0..1 frame safely', () => {
  const c = clampCropRect({ x: 0.9, y: -0.2, w: 0.3, h: 0.5 });
  assert.equal(c.x, 0.7);
  assert.equal(c.y, 0);
  assert.equal(c.w, 0.3);
  assert.equal(c.h, 0.5);
});

test('formatSeconds formats short and multi-hour timestamps stably', () => {
  assert.equal(formatSeconds(65), '01:05');
  assert.equal(formatSeconds(3661), '01:01:01');
});

test('DEFAULT_CAMPAIGNS includes built-in Facts, Figures & Q&A Reveals preset', () => {
  const factsPreset = DEFAULT_CAMPAIGNS.find((c) => c.id === 'facts_and_figures');
  assert.ok(factsPreset);
  assert.equal(factsPreset.niche, 'facts_and_figures');
  assert.equal(factsPreset.builtIn, true);
  assert.equal(factsPreset.zoomPunch, 'slow_push');
  assert.equal(factsPreset.hookSfx, 'whoosh_riser');
  assert.ok(factsPreset.extraHype.includes('percent'));
  assert.ok(factsPreset.extraHype.includes('billion'));
});
