import test from 'node:test';
import assert from 'node:assert/strict';
import { MasterTimeline } from './Timeline';

test('MasterTimeline plays, loops, seeks, and respects playback speed', () => {
  const tl = new MasterTimeline();
  tl.setDuration(4);
  tl.setLoop(true);
  tl.setSpeed(2);

  tl.play();
  assert.equal(tl.isPlaying, true);

  tl.tick(0.25); // +0.5s at 2x speed
  assert.ok(Math.abs(tl.currentTime - 0.5) < 1e-6);

  tl.seek(3.8);
  tl.tick(0.2); // +0.4s -> wraps to 0.2s
  assert.ok(Math.abs(tl.currentTime - 0.2) < 1e-6);

  tl.stop();
  assert.equal(tl.isPlaying, false);
  assert.equal(tl.currentTime, 0);
});

test('MasterTimeline stops at end when loop is disabled', () => {
  const tl = new MasterTimeline();
  tl.setDuration(2);
  tl.setLoop(false);
  tl.play();

  tl.seek(1.9);
  tl.tick(0.2);
  assert.equal(tl.currentTime, 2);
  assert.equal(tl.isPlaying, false);
});

test('MasterTimeline pause freezes exact position and resume continues seamlessly', () => {
  const tl = new MasterTimeline();
  tl.setDuration(10);
  tl.setSpeed(1.5);
  tl.play();

  tl.tick(0.2); // +0.3s
  const pausedAt = tl.currentTime;
  assert.ok(Math.abs(pausedAt - 0.3) < 1e-6);

  tl.pause();
  assert.equal(tl.isPlaying, false);
  // Ticking while paused must not advance time
  assert.equal(tl.tick(0.5), false);
  assert.equal(tl.tick(0.25), false);
  assert.equal(tl.currentTime, pausedAt);

  // Resume continues from exact paused timestamp
  tl.play();
  assert.equal(tl.isPlaying, true);
  assert.equal(tl.tick(0.2), true);
  assert.ok(Math.abs(tl.currentTime - (pausedAt + 0.3)) < 1e-6);
});

test('MasterTimeline restart resets time to zero and guards zero duration', () => {
  const tl = new MasterTimeline();
  tl.setDuration(5);
  tl.play();
  tl.seek(3.4);
  tl.restart();
  assert.equal(tl.currentTime, 0);
  assert.equal(tl.isPlaying, true);

  tl.setDuration(0);
  tl.restart();
  assert.equal(tl.currentTime, 0);
  assert.equal(tl.isPlaying, false);
});

test('MasterTimeline flags loop wrap-around via lastTickLooped', () => {
  const tl = new MasterTimeline();
  tl.setDuration(2);
  tl.setLoop(true);
  tl.play();
  tl.seek(1.95);

  tl.tick(0.1);
  assert.equal(tl.lastTickLooped, true);
  assert.ok(tl.currentTime < 0.1);

  tl.tick(0.1);
  assert.equal(tl.lastTickLooped, false);
});
