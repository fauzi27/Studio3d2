import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCompositionTarget, interpolateCameraKeyframes } from './cameraKeyframes';
import type { CameraKeyframe } from '../types/studio';

test('interpolateCameraKeyframes smoothly interpolates position, rotation, FOV, and character look-at', () => {
  const kfs: CameraKeyframe[] = [
    {
      id: 'kf-1',
      time: 0,
      position: { x: 0, y: 2, z: 6 },
      target: { x: 0, y: 1, z: 0 },
      rotation: { x: 0, y: 170, z: 0 },
      fov: 35,
      transition: 'smooth',
      lookAtTarget: 'customer',
    },
    {
      id: 'kf-2',
      time: 4,
      position: { x: 4, y: 2, z: 2 },
      target: { x: 2, y: 1, z: 0 },
      rotation: { x: 0, y: -170, z: 0 },
      fov: 55,
      transition: 'smooth',
      lookAtTarget: 'shopkeeper',
    },
  ];

  const actorPositions: Record<string, { x: number; y: number; z: number }> = {
    customer: { x: -1, y: 1, z: 0 },
    shopkeeper: { x: 3, y: 1, z: 0 },
  };

  const mid = interpolateCameraKeyframes(kfs, 2, (id) => actorPositions[id] ?? null);
  assert.ok(mid);
  assert.ok(Math.abs(mid.position.x - 2) < 0.01);
  assert.ok(Math.abs(mid.position.z - 4) < 0.01);
  assert.ok(Math.abs(mid.fov - 45) < 0.01);
  // Look-at midpoint between customer (-1) and shopkeeper (+3) is +1
  assert.ok(Math.abs(mid.target.x - 1) < 0.01);
  // Shortest-angle yaw between 170 and -170 wraps across 180 / -180
  assert.ok(mid.rotation);
  assert.ok(Math.abs(Math.abs(mid.rotation.y) - 180) < 0.5);
});

test('interpolateCameraKeyframes holds previous keyframe before a hard cut', () => {
  const kfs: CameraKeyframe[] = [
    {
      id: 'kf-a',
      time: 0,
      position: { x: 0, y: 2, z: 5 },
      target: { x: 0, y: 1, z: 0 },
      fov: 38,
      transition: 'smooth',
    },
    {
      id: 'kf-b',
      time: 3,
      position: { x: 6, y: 3, z: -2 },
      target: { x: 1, y: 1, z: 0 },
      fov: 50,
      transition: 'cut',
    },
  ];

  const beforeCut = interpolateCameraKeyframes(kfs, 2.5);
  assert.ok(beforeCut);
  assert.equal(beforeCut.position.x, 0);
  assert.equal(beforeCut.fov, 38);

  const atCut = interpolateCameraKeyframes(kfs, 3);
  assert.ok(atCut);
  assert.equal(atCut.position.x, 6);
  assert.equal(atCut.fov, 50);
});

test('computeCompositionTarget applies horizontal rule-of-thirds offset relative to view axis', () => {
  const shifted = computeCompositionTarget(
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 1, z: 5 },
    { x: 0.5, y: 0.2, z: 0 }
  );
  assert.ok(Math.abs(shifted.x - 0.5) < 0.01);
  assert.ok(Math.abs(shifted.y - 1.2) < 0.01);
});
