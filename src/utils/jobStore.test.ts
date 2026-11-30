import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClipJob } from '../shared/types';
import { DEFAULT_CAM_CROP, DEFAULT_GAME_CROP } from './clipForge';
import { JobStore } from './jobStore';

function makeJob(id: string, label: string): ClipJob {
  return {
    id,
    sourceType: 'url',
    sourceLabel: label,
    sourceRef: `https://www.twitch.tv/videos/${id}`,
    platform: 'twitch_vod',
    campaignId: 'variety_gaming_rage',
    campaignName: 'Variety Gaming & Funny Rage',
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
      fps: 30,
      layout: 'blur',
      camCrop: DEFAULT_CAM_CROP,
      gameCrop: DEFAULT_GAME_CROP,
      splitRatio: 0.38,
      hookStyle: 'kinetic_banner',
      hookDuration: 2.8,
      zoomPunch: 'snap',
      zoomIntensity: 1.14,
      hookSfx: 'impact_boom',
      captionTemplate: 'hormozi_pop',
      captionPosition: 'bottom',
      captionAccent: '#FFE600',
      wordsPerLine: 3,
      audioNormalize: true,
      creatorTag: '',
      watermarkStyle: 'off',
      watermarkText: '',
      watermarkOpacity: 0.25,
      watermarkSize: 'medium',
      musicMood: 'none',
      musicDb: -22,
      launchMode: false,
      noChat: false,
      fullDownload: false,
    },
    status: 'completed',
    stage: 'Completed',
    progressPct: 100,
    outDir: `/tmp/${id}`,
    logs: [],
    clips: [],
    createdAt: new Date().toISOString(),
  };
}

test('JobStore never overwrites newly added drops during concurrent job updates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipforge-store-'));
  const filePath = path.join(dir, 'jobs.json');
  const store = new JobStore({ filePath, flushDelayMs: 10 });

  store.prepend(makeJob('run_1', 'Drop One'));
  // Simulate Drop 2 starting while Drop 1 is about to finish an async rerender
  store.prepend(makeJob('run_2', 'Drop Two'));

  // Updating Drop 1 after async work must preserve Drop 2 in Recent Drops
  const updated = store.update('run_1', (job) => ({
    ...job,
    stage: 'Clip #1 re-rendered',
  }));
  assert.ok(updated);
  assert.deepEqual(
    store.list().map((j) => j.id),
    ['run_2', 'run_1']
  );

  // Re-reading from disk confirms both drops persisted cleanly
  const reloaded = new JobStore({ filePath });
  assert.deepEqual(
    reloaded.list().map((j) => j.id),
    ['run_2', 'run_1']
  );
  assert.equal(reloaded.get('run_1')?.stage, 'Clip #1 re-rendered');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('JobStore recovers from backup if primary jobs.json is corrupted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipforge-bak-'));
  const filePath = path.join(dir, 'jobs.json');
  const store = new JobStore({ filePath });
  store.prepend(makeJob('run_a', 'VOD A'));
  store.prepend(makeJob('run_b', 'VOD B'));

  // Simulate partial/corrupt primary file write
  fs.writeFileSync(filePath, '{"broken_truncated', 'utf-8');

  const recovered = new JobStore({ filePath });
  assert.deepEqual(
    recovered.list().map((j) => j.id),
    ['run_b', 'run_a']
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('JobStore generates unique run IDs even within the same millisecond', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipforge-id-'));
  const store = new JobStore({ filePath: path.join(dir, 'jobs.json') });
  const ids = new Set([store.nextRunId(), store.nextRunId(), store.nextRunId()]);
  assert.equal(ids.size, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});
