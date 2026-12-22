import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAudioTrackSyncState, computeEffectiveTrackGain } from './audioSync';

test('computeEffectiveTrackGain respects master/track mute and cue volume override', () => {
  assert.equal(computeEffectiveTrackGain(0.5, false, 0.8, false), 0.4);
  assert.equal(computeEffectiveTrackGain(0.5, true, 0.8, false), 0);
  assert.equal(computeEffectiveTrackGain(0.5, false, 0.8, true), 0);
  assert.equal(computeEffectiveTrackGain(0.5, false, 0.8, false, 1.0), 0.8);
  assert.equal(computeEffectiveTrackGain(2.0, false, 2.0, false), 1);
});

test('computeAudioTrackSyncState freezes playback on pause and tracks start offset and window', () => {
  const bgm = { duration: 10, startTime: 2, volume: 0.6, muted: false, loop: false };

  // Before startTime
  const before = computeAudioTrackSyncState({
    track: bgm,
    globalTime: 1.5,
    isPlaying: true,
    masterVolume: 1,
    masterMuted: false,
  });
  assert.equal(before.shouldPlay, false);
  assert.equal(before.targetTime, 0);

  // Mid-track playing
  const mid = computeAudioTrackSyncState({
    track: bgm,
    globalTime: 5.5,
    isPlaying: true,
    masterVolume: 0.5,
    masterMuted: false,
  });
  assert.equal(mid.shouldPlay, true);
  assert.equal(mid.targetTime, 3.5);
  assert.ok(Math.abs(mid.effectiveVolume - 0.3) < 1e-6);

  // Paused at same time
  const paused = computeAudioTrackSyncState({
    track: bgm,
    globalTime: 5.5,
    isPlaying: false,
    masterVolume: 0.5,
    masterMuted: false,
  });
  assert.equal(paused.shouldPlay, false);
  assert.equal(paused.targetTime, 3.5);

  // Past end of non-looping track
  const after = computeAudioTrackSyncState({
    track: bgm,
    globalTime: 14,
    isPlaying: true,
    masterVolume: 1,
    masterMuted: false,
  });
  assert.equal(after.shouldPlay, false);
  assert.equal(after.targetTime, 10);
});

test('computeAudioTrackSyncState wraps looping tracks and honors script play/stop cues', () => {
  const loopTrack = { duration: 4, startTime: 0, volume: 0.8, muted: false, loop: true };

  const wrapped = computeAudioTrackSyncState({
    track: loopTrack,
    globalTime: 9.5,
    isPlaying: true,
    masterVolume: 1,
    masterMuted: false,
  });
  assert.equal(wrapped.shouldPlay, true);
  assert.equal(wrapped.targetTime, 1.5);

  const playCue = computeAudioTrackSyncState({
    track: { duration: 20, startTime: 0, volume: 0.5, muted: false, loop: false },
    globalTime: 6,
    isPlaying: true,
    masterVolume: 1,
    masterMuted: false,
    playbackRate: 1.5,
    cue: { action: 'play', triggeredAt: 4, offset: 1, volume: 0.9 },
  });
  assert.equal(playCue.shouldPlay, true);
  assert.equal(playCue.targetTime, 4); // 1 + (6-4)*1.5
  assert.equal(playCue.effectiveVolume, 0.9);

  const stopCue = computeAudioTrackSyncState({
    track: loopTrack,
    globalTime: 7,
    isPlaying: true,
    masterVolume: 1,
    masterMuted: false,
    cue: { action: 'stop', triggeredAt: 5, offset: 2 },
  });
  assert.equal(stopCue.shouldPlay, false);
  assert.equal(stopCue.targetTime, 2);
});
