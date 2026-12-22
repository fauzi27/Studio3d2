import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CharacterPerformanceManager } from './CharacterPerformanceManager';

function makeActorRig(name: string, withMorphs = false): THREE.Group {
  const root = new THREE.Group();
  root.name = name;
  const chest = new THREE.Group();
  chest.name = 'Chest';
  const head = new THREE.Group();
  head.name = 'Head';
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
  jaw.name = 'Jaw';
  const rShoulder = new THREE.Group();
  rShoulder.name = 'RightShoulder';
  const lShoulder = new THREE.Group();
  lShoulder.name = 'LeftShoulder';

  if (withMorphs) {
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial());
    face.name = 'FaceMesh';
    face.morphTargetDictionary = { mouthSmile: 0, viseme_aa: 1, viseme_O: 2 };
    face.morphTargetInfluences = [0, 0, 0];
    head.add(face);
  }

  head.add(jaw);
  chest.add(head, rShoulder, lShoulder);
  root.add(chest);
  return root;
}

describe('CharacterPerformanceManager', () => {
  it('manages multiple characters performing simultaneously with independent state', () => {
    const mgr = new CharacterPerformanceManager();
    const rigA = makeActorRig('Hero', true);
    const rigB = makeActorRig('Guest', false);

    mgr.registerCharacter('hero', 'Hero', rigA, ['Idle', 'Walk']);
    mgr.registerCharacter('guest', 'Guest', rigB, ['Idle', 'Wave']);

    mgr.setExpression('hero', 'happy', 0.85, 0.2, true);
    mgr.setExpression('guest', 'surprised', 0.9, 0.2, true);

    mgr.startDialogue('hero', {
      text: 'Hello guest!',
      duration: 2.5,
      lipSync: true,
      visemes: [{ time: 0, viseme: 'AI', weight: 1.0 }],
    });
    mgr.startDialogue('guest', {
      text: 'Great to be here.',
      duration: 3.0,
      lipSync: true,
      visemes: [{ time: 0, viseme: 'O', weight: 0.8 }],
    });
    mgr.setGesture('guest', 'waving', { duration: 2.4 });

    mgr.updateAll(0.05);

    const snap = mgr.getSnapshot(['MP3', 'WAV']);
    assert.equal(snap.characters.hero.targetExpression, 'happy');
    assert.equal(snap.characters.hero.activeViseme, 'AI');
    assert.equal(snap.characters.hero.isSpeaking, true);

    assert.equal(snap.characters.guest.targetExpression, 'surprised');
    assert.equal(snap.characters.guest.activeViseme, 'O');
    assert.equal(snap.characters.guest.activeGesture, 'waving');
    assert.equal(snap.characters.guest.activeGestureClip, 'Wave');
    assert.deepEqual(snap.supportedAudioFormats, ['MP3', 'WAV']);

    // Verify morph target mesh updated on Hero with lip-sync + expression simultaneously
    const face = rigA.getObjectByName('FaceMesh') as THREE.Mesh;
    assert.equal(face.morphTargetInfluences?.[0], 0.85);
    assert.ok((face.morphTargetInfluences?.[1] ?? 0) > 0.8);

    mgr.dispose();
  });

  it('freezes expression blending, gestures, and lip-sync timers when paused', () => {
    const mgr = new CharacterPerformanceManager();
    const rig = makeActorRig('Actor', false);
    mgr.registerCharacter('a1', 'Actor', rig, ['Idle']);

    mgr.setExpression('a1', 'sad', 1.0, 0.5, false);
    mgr.setGesture('a1', 'explaining', { duration: 2.0 });
    mgr.startDialogue('a1', { text: 'Testing pause freeze.', duration: 2.5 });

    mgr.updateAll(0.1);
    const before = mgr.getSnapshot().characters.a1;

    mgr.setPaused(true);
    mgr.updateAll(0.5);
    mgr.updateAll(0.5);
    const during = mgr.getSnapshot().characters.a1;

    assert.equal(during.expressionWeights.sad, before.expressionWeights.sad);
    assert.equal(during.gestureElapsed, before.gestureElapsed);
    assert.equal(during.activeViseme, before.activeViseme);

    mgr.setPaused(false);
    mgr.updateAll(0.2);
    const after = mgr.getSnapshot().characters.a1;
    assert.ok(after.gestureElapsed > before.gestureElapsed);
    assert.ok((after.expressionWeights.sad ?? 0) > (before.expressionWeights.sad ?? 0));

    mgr.dispose();
  });

  it('reverses additive bone deltas cleanly before each frame so rotations never drift', () => {
    const mgr = new CharacterPerformanceManager();
    const rig = makeActorRig('Actor', false);
    const head = rig.getObjectByName('Head')!;
    const baseQuat = head.quaternion.clone();

    mgr.registerCharacter('a1', 'Actor', rig, ['Idle']);
    mgr.setExpression('a1', 'surprised', 1.0, 0.1, true);
    mgr.setGesture('a1', 'nodding', { duration: 3.0 });

    for (let i = 0; i < 60; i += 1) {
      mgr.beginAllFrames();
      // Right after beginAllFrames(), base orientation must match original exactly
      assert.ok(head.quaternion.angleTo(baseQuat) < 1e-4);
      mgr.updateAll(0.05);
    }

    mgr.unregisterCharacter('a1');
    assert.ok(head.quaternion.angleTo(baseQuat) < 1e-4);
    assert.deepEqual(mgr.getIds(), []);
  });

  it('supports expression preset CRUD and clean disposal', () => {
    const mgr = new CharacterPerformanceManager();
    const initialCount = mgr.getSnapshot().expressionPresets.length;
    const saved = mgr.saveExpressionPreset({
      name: 'Focused',
      expression: 'thinking',
      intensity: 0.75,
      transitionDuration: 0.4,
    });
    assert.equal(mgr.getSnapshot().expressionPresets.length, initialCount + 1);
    mgr.removeExpressionPreset(saved.id);
    assert.equal(mgr.getSnapshot().expressionPresets.length, initialCount);

    mgr.registerCharacter('x', 'X', makeActorRig('X', true), []);
    mgr.dispose();
    assert.equal(mgr.getIds().length, 0);
  });
});
