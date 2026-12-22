import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANIMATION_LAYER_PRIORITY,
  GESTURE_LIBRARY,
  computeGestureProceduralPose,
  normalizeGestureType,
  resolveGestureClip,
} from './gestureLibrary';

describe('gestureLibrary', () => {
  it('defines all 12 standardized body gestures and enforces strict layer priority', () => {
    assert.equal(GESTURE_LIBRARY.length, 12);
    assert.ok(ANIMATION_LAYER_PRIORITY.baseLocomotion < ANIMATION_LAYER_PRIORITY.gestureOverlay);
    assert.ok(ANIMATION_LAYER_PRIORITY.gestureOverlay < ANIMATION_LAYER_PRIORITY.facialExpression);
    assert.ok(ANIMATION_LAYER_PRIORITY.facialExpression < ANIMATION_LAYER_PRIORITY.lipSync);

    assert.equal(normalizeGestureType('walk and talk'), 'walking-while-talking');
    assert.equal(normalizeGestureType('shake head'), 'shaking-head');
    assert.equal(normalizeGestureType('clap'), 'clapping');
    assert.equal(normalizeGestureType('backflip'), null);
  });

  it('matches GLB clip keywords and respects custom gesture overrides', () => {
    const clips = ['Idle', 'Walk', 'Run', 'Wave', 'CustomCheer'];
    const wave = resolveGestureClip('waving', clips);
    assert.equal(wave.available, true);
    assert.equal(wave.clipName, 'Wave');
    assert.equal(wave.fallbackActive, false);

    const custom = resolveGestureClip('clapping', clips, {
      customDefinitions: [
        {
          id: 'c1',
          label: 'Cheer Clap',
          gestureType: 'clapping',
          clipName: 'CustomCheer',
          defaultDuration: 2.5,
          defaultWeight: 0.9,
          defaultSpeed: 1.0,
        },
      ],
    });
    assert.equal(custom.available, true);
    assert.equal(custom.clipName, 'CustomCheer');
  });

  it('uses procedural fallback for missing explaining clip and reports unavailable for missing clapping clip', () => {
    const clips = ['Idle', 'Walk', 'Run'];
    const explain = resolveGestureClip('explaining', clips);
    assert.equal(explain.available, false);
    assert.equal(explain.fallbackActive, true);
    assert.equal(explain.clipName, null);

    const clap = resolveGestureClip('clapping', clips);
    assert.equal(clap.available, false);
    assert.equal(clap.fallbackActive, false);
    assert.ok(clap.statusMessage?.toLowerCase().includes('unavailable'));
  });

  it('produces scaled procedural bone angles and zeroes when weight is 0', () => {
    const pose = computeGestureProceduralPose('explaining', 0.4, 1.0, 0.8);
    assert.notEqual(pose.rightShoulderX, 0);
    assert.notEqual(pose.leftShoulderX, 0);

    const zero = computeGestureProceduralPose('explaining', 0.4, 1.0, 0);
    assert.equal(zero.rightShoulderX, 0);
    assert.equal(zero.headPitchRad, 0);
  });
});
