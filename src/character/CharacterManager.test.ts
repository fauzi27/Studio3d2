import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { CharacterManager } from './CharacterManager';

function makeTestActorGroup(name: string): { group: THREE.Group; clips: THREE.AnimationClip[] } {
  const group = new THREE.Group();
  group.name = name;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 1.8, 0.3),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  mesh.position.y = 0.9;
  group.add(mesh);

  const idleTrack = new THREE.VectorKeyframeTrack('.position', [0, 1, 2], [0, 0.9, 0, 0, 0.95, 0, 0, 0.9, 0]);
  const walkTrack = new THREE.VectorKeyframeTrack('.position', [0, 0.5, 1], [0, 0.9, 0, 0, 1.0, 0, 0, 0.9, 0]);
  const idleClip = new THREE.AnimationClip('Idle', 2, [idleTrack]);
  const walkClip = new THREE.AnimationClip('Walk', 1, [walkTrack]);
  return { group, clips: [idleClip, walkClip] };
}

test('CharacterManager manages multiple independent characters, speeds, visibility, and removal', () => {
  const scene = new THREE.Scene();
  const mgr = new CharacterManager(scene);

  const a1 = makeTestActorGroup('CustomerModel');
  const a2 = makeTestActorGroup('ShopkeeperModel');

  const c1 = mgr.spawnCharacter({
    id: 'customer',
    name: 'Customer',
    assetId: 'asset-a',
    model: a1.group,
    clips: a1.clips,
    position: { x: -2, y: 0, z: 0 },
    playbackSpeed: 1,
  });

  const c2 = mgr.spawnCharacter({
    id: 'shopkeeper',
    name: 'Shopkeeper',
    assetId: 'asset-b',
    model: a2.group,
    clips: a2.clips,
    position: { x: 2, y: 0, z: 0 },
    playbackSpeed: 2,
  });

  assert.equal(mgr.getCount(), 2);
  assert.notEqual(c1.id, c2.id);

  // Move both characters simultaneously to different targets
  c1.controller.moveTo(0, 4, 'walk');
  c2.controller.moveTo(0, -4, 'run');

  mgr.updateAll(0.5);

  const p1 = c1.controller.getTransform().position;
  const p2 = c2.controller.getTransform().position;
  assert.ok(p1.z > 0.1, `Expected customer to advance toward +Z, got ${p1.z}`);
  assert.ok(p2.z < -0.1, `Expected shopkeeper to advance toward -Z, got ${p2.z}`);

  // Independent animation playback speed
  const t1 = c1.controller.animations.getActionTime();
  const t2 = c2.controller.animations.getActionTime();
  assert.ok(t2 > t1, `Expected shopkeeper (2x speed) mixer time ${t2} > customer ${t1}`);

  // Pause freezes both characters completely
  mgr.setPaused(true);
  const frozen1 = c1.controller.getTransform().position;
  const frozen2 = c2.controller.getTransform().position;
  mgr.updateAll(1.0);
  assert.deepEqual(c1.controller.getTransform().position, frozen1);
  assert.deepEqual(c2.controller.getTransform().position, frozen2);
  mgr.setPaused(false);

  // Character-to-character interaction faces shopkeeper toward customer
  assert.equal(mgr.triggerInteraction('shopkeeper', 'customer', 'talk'), true);
  assert.equal(c2.controller.getInteraction().targetId, 'customer');
  assert.equal(c2.controller.getInteraction().mode, 'talk');

  // Visibility toggle preserves character in manager
  mgr.setCharacterVisible('customer', false);
  assert.equal(c1.controller.isVisible(), false);

  // Removal clears dependent interactions and disposes cleanly
  assert.equal(mgr.removeCharacter('customer'), true);
  assert.equal(mgr.getCount(), 1);
  assert.equal(c2.controller.getInteraction().targetId, null);

  mgr.dispose();
  assert.equal(mgr.getCount(), 0);
});
