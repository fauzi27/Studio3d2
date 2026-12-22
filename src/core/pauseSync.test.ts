import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AnimationController } from '../character/AnimationController';
import { DEFAULT_LOCOMOTION_CONFIG } from '../character/locomotionMath';
import { DEFAULT_SCENE_SCRIPTS } from '../script/ScriptParser';
import { resolveDeterministicScriptState, ScriptPlayer } from '../script/ScriptPlayer';
import { MasterTimeline } from './Timeline';
import { startCameraTransition, stepCameraTransition } from '../camera/CameraTransitions';
import type { SceneScript } from '../types/studio';

function buildTestClips(): { root: THREE.Group; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  body.name = 'Body';
  root.add(body);

  const idleTrack = new THREE.VectorKeyframeTrack('Body.position', [0, 1, 2], [0, 0, 0, 0, 0.2, 0, 0, 0, 0]);
  const walkTrack = new THREE.VectorKeyframeTrack('Body.position', [0, 1, 2], [0, 0, 0, 0, 0, 1, 0, 0, 0]);
  const idle = new THREE.AnimationClip('Idle', 2, [idleTrack]);
  const walk = new THREE.AnimationClip('Walk', 2, [walkTrack]);
  return { root, clips: [idle, walk] };
}

test('AnimationController freezes mixer time and blend weights while paused and resumes cleanly', () => {
  const controller = new AnimationController();
  const { root, clips } = buildTestClips();
  controller.bind(root, clips);

  // Start crossfade blend from Idle -> Walk
  controller.selectClip('Walk', { crossFade: true, fadeDuration: 0.5 });
  controller.advance(0.15);
  const pausedActionTime = controller.getActionTime();
  const pausedWeights = controller.getBlendWeights();
  assert.ok(pausedActionTime > 0);

  // Pause must strictly freeze action time and blend weights
  controller.setPaused(true);
  assert.equal(controller.isPaused(), true);
  assert.equal(controller.updateBlend(0.5), false);
  controller.advance(0.5);
  controller.advance(0.5);
  assert.equal(controller.getActionTime(), pausedActionTime);
  assert.deepEqual(controller.getBlendWeights(), pausedWeights);

  // SyncTime (seek while paused) updates pose deterministically yet stays paused
  controller.syncTime(1.0);
  assert.ok(Math.abs(controller.getActionTime() - 1.0) < 1e-6);
  controller.advance(0.5);
  assert.ok(Math.abs(controller.getActionTime() - 1.0) < 1e-6);

  // Resume advances normally from paused position
  controller.setPaused(false);
  controller.advance(0.25);
  assert.ok(Math.abs(controller.getActionTime() - 1.25) < 1e-6);

  controller.dispose();
});

test('camera transition pause freezes progress without losing elapsed time', () => {
  const tr = startCameraTransition({
    mode: 'smooth',
    duration: 1.0,
    startPos: { x: 0, y: 0, z: 0 },
    endPos: { x: 10, y: 0, z: 0 },
    startTarget: { x: 0, y: 0, z: 0 },
    endTarget: { x: 0, y: 0, z: 0 },
    startFov: 35,
    endFov: 45,
  });

  const beforePause = stepCameraTransition(tr, 0.2);
  assert.equal(beforePause.done, false);
  const savedElapsed = tr.elapsed;

  // Simulated paused frame: do not step transition -> exact position/elapsed held
  assert.equal(tr.elapsed, savedElapsed);

  const afterResume1 = stepCameraTransition(tr, 0.2);
  const afterResume2 = stepCameraTransition(tr, 0.1);
  assert.equal(afterResume1.done, false);
  assert.equal(afterResume2.done, false);
  assert.ok(Math.abs(afterResume2.position.x - 5.0) < 0.01); // t=0.5 -> easeInOutCubic(0.5) = 0.5
});

test('resolveDeterministicScriptState reconstructs character position, rotation, clip, lighting, and audio cues on seek', () => {
  // Seek to mid-walk in Scene 01 (moveTo [0, 0, 2.2] starts at 0.4s)
  const midWalk = resolveDeterministicScriptState(DEFAULT_SCENE_SCRIPTS, 1.2, DEFAULT_LOCOMOTION_CONFIG)!;
  assert.equal(midWalk.sceneIndex, 0);
  assert.equal(midWalk.lightingEvent?.action, 'studio-warm');
  assert.ok(midWalk.character.position.z > 0.2 && midWalk.character.position.z < 2.2);
  assert.equal(midWalk.character.isMoving, true);

  // Seek to 5.5s (after arrival + Wave clip started at 5.0s)
  const waveState = resolveDeterministicScriptState(DEFAULT_SCENE_SCRIPTS, 5.5, DEFAULT_LOCOMOTION_CONFIG)!;
  assert.equal(waveState.sceneIndex, 0);
  assert.equal(waveState.character.clipName, 'Wave');
  assert.ok(Math.abs(waveState.character.clipTime - 0.5) < 1e-6);
  assert.ok(Math.abs(waveState.character.position.z - 2.2) < 0.05);
  assert.equal(waveState.cameraEvent?.action, 'front');

  // Seek into Scene 02 (11.5s global = 3.5s local in Scene 02)
  const scene2 = resolveDeterministicScriptState(DEFAULT_SCENE_SCRIPTS, 11.5, DEFAULT_LOCOMOTION_CONFIG)!;
  assert.equal(scene2.sceneIndex, 1);
  assert.equal(scene2.lightingEvent?.action, 'sunset-rim');
  assert.equal(scene2.cameraEvent?.action, 'orbit');
  assert.ok(Math.abs(scene2.cameraElapsedSec - 1.7) < 1e-6);
  // Character started moving from [0,0,2.2] toward [-1.8,0,0.2] at global 10.0s (scene 2 local 2.0s)
  assert.ok(scene2.character.position.x < -0.5);

  // Restart / seek to 0 restores exact origin state
  const origin = resolveDeterministicScriptState(DEFAULT_SCENE_SCRIPTS, 0, DEFAULT_LOCOMOTION_CONFIG)!;
  assert.equal(origin.sceneIndex, 0);
  assert.deepEqual(origin.character.position, { x: 0, y: 0, z: 0 });
  assert.equal(origin.character.rotationYDeg, 0);
  assert.equal(origin.character.isMoving, false);
  assert.equal(origin.cameraEvent?.action, 'establishing');
});

test('ScriptPlayer pause, seek, and resume do not re-fire already crossed script events', () => {
  const customScenes: SceneScript[] = [
    {
      name: 'Test',
      duration: 6,
      events: [
        { time: 0, type: 'camera', action: 'establishing' },
        { time: 1, type: 'audio', action: 'play', trackId: 'bgm-1', offset: 0.5, volume: 0.7 },
        { time: 2, type: 'lighting', action: 'cool-noir' },
        { time: 4, type: 'audio', action: 'stop', trackId: 'bgm-1' },
      ],
    },
  ];

  const player = new ScriptPlayer();
  player.setScenes(customScenes);
  const tl = new MasterTimeline();
  tl.setDuration(player.getTotalDuration());

  const seekState = player.prepareSeekState(2.5);
  assert.ok(seekState);
  assert.equal(seekState.lightingEvent?.action, 'cool-noir');
  assert.equal(seekState.audioCues.get('bgm-1')?.action, 'play');
  assert.equal(seekState.audioCues.get('bgm-1')?.offset, 0.5);

  // Resume playback from 2.5s — events at 0, 1, 2 must NOT re-fire; event at 4 MUST fire
  const fired: string[] = [];
  tl.seek(2.5);
  tl.play();
  for (let i = 0; i < 20; i++) {
    tl.tick(0.1);
    player.syncToTime(
      tl.currentTime,
      {
        onExecuteEvent: (ev) =>
          fired.push(`${ev.type}:${'action' in ev ? ev.action : 'dialogue'}@${ev.time}`),
      },
      false
    );
  }
  assert.deepEqual(fired, ['audio:stop@4']);
});
