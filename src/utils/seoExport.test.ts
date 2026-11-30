import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipCandidate } from '../shared/types';
import {
  BOT_IGNORE_USERS,
  computeBrainAverage,
  formatSocialCaptionPack,
  parseHighlightSegments,
  stripHighlightMarkers,
} from './seoExport';

const BASE_CLIP: ClipCandidate = {
  index: 1,
  title: '0HP Boss Rage Uninstall',
  category: 'funny rage',
  start: 100,
  end: 135,
  range: '00:01:40 - 00:02:15',
  llm_score: 9,
  signal: 9.2,
  final: 9.06,
  hook_line: 'No shot that hitbox counted!',
  hook_text: 'NO *SHOT* THAT HITBOX COUNTED',
  banger: true,
  sensitive: false,
  brain: {
    scroll_stop: 9,
    emotion: 10,
    surprise: 8,
    humor: 9,
    clarity: 9,
    payoff: 9,
    talkability: 8,
    shareability: 9,
    rewatch: 9,
  },
  social_caption: 'Wait for the controller slam at the end 💀',
  description: 'Boss had 1HP left and the hitbox did THAT.',
  hashtags: ['gaming', 'shorts', 'eldenring'],
  tags: ['elden ring', 'rage', 'boss fight', 'shorts'],
  hook_style: 'kinetic_banner',
  zoom_punch: 'snap',
  hook_sfx: 'impact_boom',
  layout: 'headline',
  why: 'Instant emotional spike and clear comedic payoff.',
  editing_tip: 'Cut right after the laugh.',
  file: null,
};

test('parseHighlightSegments splits *highlighted* tokens accurately', () => {
  const segs = parseHighlightSegments('NO *SHOT* THAT *HITBOX* COUNTED');
  assert.deepEqual(segs, [
    { text: 'NO ', highlight: false },
    { text: 'SHOT', highlight: true },
    { text: ' THAT ', highlight: false },
    { text: 'HITBOX', highlight: true },
    { text: ' COUNTED', highlight: false },
  ]);
  assert.equal(stripHighlightMarkers('NO *SHOT*'), 'NO SHOT');
});

test('computeBrainAverage calculates 9-dimension mean and ignores empty brain', () => {
  assert.equal(computeBrainAverage(BASE_CLIP.brain), 8.9);
  assert.equal(computeBrainAverage(undefined), null);
});

test('formatSocialCaptionPack builds YouTube Shorts & Instagram Reels metadata cleanly', () => {
  const pack = formatSocialCaptionPack(BASE_CLIP);
  assert.equal(pack.youtubeTitle, '0HP Boss Rage Uninstall');
  assert.ok(pack.youtubeDescription.includes('#gaming'));
  assert.ok(pack.youtubeDescription.includes('#shorts'));
  assert.ok(pack.youtubeTags.includes('elden ring'));
  assert.equal(pack.igCaption, 'Wait for the controller slam at the end 💀');
  assert.ok(pack.igHashtags.includes('#reels'));
  assert.ok(!pack.igHashtags.includes('#shorts'));
  assert.ok(pack.fullTxt.includes('--- YOUTUBE SHORTS ---'));
  assert.ok(pack.fullTxt.includes('--- INSTAGRAM REELS / TIKTOK ---'));
});

test('BOT_IGNORE_USERS covers standard Twitch/YouTube chat bots', () => {
  assert.ok(BOT_IGNORE_USERS.includes('nightbot'));
  assert.ok(BOT_IGNORE_USERS.includes('streamelements'));
  assert.ok(BOT_IGNORE_USERS.includes('sery_bot'));
});
