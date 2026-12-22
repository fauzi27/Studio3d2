import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VISEME_TYPES,
  computeAmplitudeViseme,
  generateHeuristicVisemeTimeline,
  normalizeVisemeType,
  sampleVisemeAtTime,
} from './lipSyncEngine';

describe('lipSyncEngine', () => {
  it('supports all 10 standardized viseme categories and normalizes aliases', () => {
    assert.equal(VISEME_TYPES.length, 10);
    assert.equal(normalizeVisemeType('aa'), 'AI');
    assert.equal(normalizeVisemeType('sil'), 'Rest');
    assert.equal(normalizeVisemeType('P'), 'MBP');
    assert.equal(normalizeVisemeType('oo'), 'U');
    assert.equal(normalizeVisemeType('shrug'), 'Rest');
  });

  it('generates deterministic heuristic viseme timeline ending in Rest', () => {
    const kf1 = generateHeuristicVisemeTimeline('Hello world!', 3.0);
    const kf2 = generateHeuristicVisemeTimeline('Hello world!', 3.0);
    assert.deepEqual(kf1, kf2);
    assert.ok(kf1.length >= 4);
    assert.equal(kf1[kf1.length - 1].viseme, 'Rest');
    assert.equal(kf1[kf1.length - 1].time, 3.0);
  });

  it('samples authored viseme keyframes deterministically when seeking', () => {
    const kf = [
      { time: 0.0, viseme: 'Rest' as const, weight: 0 },
      { time: 0.5, viseme: 'AI' as const, weight: 1.0 },
      { time: 1.0, viseme: 'O' as const, weight: 0.8 },
      { time: 1.5, viseme: 'Rest' as const, weight: 0 },
    ];
    const sStart = sampleVisemeAtTime(kf, 0.0, 1.0, 'viseme-keyframes');
    assert.equal(sStart.viseme, 'Rest');
    assert.equal(sStart.mode, 'viseme-keyframes');

    const sPeak = sampleVisemeAtTime(kf, 0.5, 1.0, 'viseme-keyframes');
    assert.equal(sPeak.viseme, 'AI');
    assert.ok(sPeak.openness > 0.8);

    // Seeking backwards reproduces identical state
    const sRepeat = sampleVisemeAtTime(kf, 0.5, 0.5, 'viseme-keyframes');
    assert.equal(sRepeat.viseme, 'AI');
    assert.ok(Math.abs(sRepeat.weight - sPeak.weight * 0.5) < 0.01);

    const sOff = sampleVisemeAtTime(kf, 0.5, 1.0, 'off');
    assert.equal(sOff.viseme, 'Rest');
    assert.equal(sOff.weight, 0);
  });

  it('explicitly labels Web Audio amplitude fallback and ignores noise floor', () => {
    const quiet = computeAmplitudeViseme(0.01, 0.2, 1.0);
    assert.equal(quiet.mode, 'amplitude-fallback');
    assert.equal(quiet.viseme, 'Rest');
    assert.equal(quiet.weight, 0);

    const loud = computeAmplitudeViseme(0.25, 0.2, 1.0);
    assert.equal(loud.mode, 'amplitude-fallback');
    assert.notEqual(loud.viseme, 'Rest');
    assert.ok(loud.openness > 0.5);
  });
});
