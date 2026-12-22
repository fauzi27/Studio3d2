import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildAssetCatalog,
  buildInspectionReport,
  inspectAudioEntry,
  inspectCharacterObject,
  inspectEnvironmentObject,
  validateAudioFileDescriptor,
} from './AssetInspector';
import type { StoredAssetEntry } from '../assets/AssetManager';
import type { AudioAssetEntry } from '../audio/AudioManager';

function makeMockCharacterEntry(opts: {
  id: string;
  name: string;
  withMorphs?: boolean;
  withSkeleton?: boolean;
  clips?: THREE.AnimationClip[];
  filename?: string;
}): StoredAssetEntry {
  const group = new THREE.Group();
  group.name = opts.name;

  const geo = new THREE.BoxGeometry(0.5, 1.8, 0.3);
  if (opts.withMorphs) {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    geo.morphAttributes.position = [pos.clone(), pos.clone(), pos.clone()];
  }
  const mat = new THREE.MeshStandardMaterial({ name: 'BodyMat' });

  if (opts.withSkeleton) {
    const rootBone = new THREE.Bone();
    rootBone.name = 'Hips';
    const headBone = new THREE.Bone();
    headBone.name = 'Head';
    const jawBone = new THREE.Bone();
    jawBone.name = 'Jaw';
    headBone.add(jawBone);
    rootBone.add(headBone);
    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.name = 'AvatarBody';
    const skeleton = new THREE.Skeleton([rootBone, headBone, jawBone]);
    skinned.add(rootBone);
    skinned.bind(skeleton);
    if (opts.withMorphs) {
      skinned.morphTargetDictionary = { mouthSmileLeft: 0, mouthSmileRight: 1, viseme_aa: 2 };
      skinned.morphTargetInfluences = [0, 0, 0];
    }
    group.add(skinned);
  } else {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'BodyMesh';
    if (opts.withMorphs) {
      mesh.morphTargetDictionary = { mouthSmileLeft: 0, jawOpen: 1, viseme_O: 2 };
      mesh.morphTargetInfluences = [0, 0, 0];
    }
    group.add(mesh);
  }

  const clips = opts.clips ?? [];
  return {
    record: {
      id: opts.id,
      name: opts.name,
      role: 'character',
      source: 'file',
      originalFilename: opts.filename ?? `${opts.id}.glb`,
      fileSizeBytes: 2048,
      loadedAt: 1000,
      isActive: true,
      metadata: {
        meshCount: 1,
        skinnedMeshCount: opts.withSkeleton ? 1 : 0,
        boneCount: opts.withSkeleton ? 3 : 0,
        triangleCount: 12,
        materialCount: 1,
        textureCount: 0,
        hasSkeleton: Boolean(opts.withSkeleton),
        hasMorphTargets: Boolean(opts.withMorphs),
        dimensions: { x: 0.5, y: 1.8, z: 0.3 },
        animations: clips.map((c, index) => ({
          name: c.name,
          duration: c.duration,
          trackCount: c.tracks.length,
          index,
        })),
      },
    },
    object: group,
    animations: clips,
    originalFilename: opts.filename ?? `${opts.id}.glb`,
    rawBuffer: new ArrayBuffer(128),
  };
}

describe('Phase 9 AssetInspector', () => {
  it('extracts character clips, morph targets, facial rig, and SkeletonUtils clone strategy', () => {
    const idleClip = new THREE.AnimationClip('Idle', 2.5, [
      new THREE.NumberKeyframeTrack('Head.position[y]', [0, 2.5], [0, 0.02]),
    ]);
    const walkClip = new THREE.AnimationClip('Walking', 1.2, []);

    const entry = makeMockCharacterEntry({
      id: 'owner_01',
      name: 'Warung Owner',
      withMorphs: true,
      withSkeleton: true,
      clips: [idleClip, walkClip],
      filename: 'owner.glb',
    });

    const inspected = inspectCharacterObject(entry);
    assert.equal(inspected.assetId, 'owner_01');
    assert.equal(inspected.filename, 'owner.glb');
    assert.equal(inspected.hasSkeleton, true);
    assert.equal(inspected.cloneStrategy, 'skeleton-utils');
    assert.equal(inspected.canCloneSafely, true);
    assert.deepEqual(
      inspected.animations.map((a) => a.name),
      ['Idle', 'Walking']
    );
    assert.equal(inspected.facialRig.hasMorphTargets, true);
    assert.ok(inspected.morphTargetNames.includes('viseme_aa'));
    assert.equal(inspected.informationSources.meshNames, 'detected');
    assert.equal(inspected.informationSources.canCloneSafely, 'inferred');
  });

  it('inspects environments honestly without claiming semantic understanding', () => {
    const envGroup = new THREE.Group();
    envGroup.name = 'WarungScene';
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.2, 8),
      new THREE.MeshStandardMaterial({ name: 'Concrete' })
    );
    floor.name = 'FloorMesh';
    floor.position.set(0, -0.1, 0);
    envGroup.add(floor);

    const entry: StoredAssetEntry = {
      record: {
        id: 'warung_01',
        name: 'Warung Stage',
        role: 'environment',
        source: 'file',
        originalFilename: 'warung.glb',
        fileSizeBytes: 4096,
        loadedAt: 2000,
        isActive: true,
        metadata: {
          meshCount: 1,
          skinnedMeshCount: 0,
          boneCount: 0,
          triangleCount: 12,
          materialCount: 1,
          textureCount: 0,
          hasSkeleton: false,
          hasMorphTargets: false,
          dimensions: { x: 10, y: 0.2, z: 8 },
          animations: [],
        },
      },
      object: envGroup,
      animations: [],
      originalFilename: 'warung.glb',
    };

    const env = inspectEnvironmentObject(entry);
    assert.equal(env.assetId, 'warung_01');
    assert.equal(env.semanticUnderstandingAvailable, false);
    assert.equal(env.suggestedGroundSource, 'inferred');
    assert.ok(env.suggestedGroundLevelY !== null && Math.abs(env.suggestedGroundLevelY - -0.2) < 0.01);
    assert.ok(env.suggestedCameraPositions.length >= 1);
    assert.equal(env.suggestedCameraPositions[0].source, 'inferred');
  });

  it('inspects audio metadata and rejects unsupported formats with clear errors', () => {
    const valid = validateAudioFileDescriptor('dialogue_01.wav', 'audio/wav');
    assert.equal(valid.valid, true);

    const invalid = validateAudioFileDescriptor('script.exe', 'application/octet-stream');
    assert.equal(invalid.valid, false);
    assert.ok(invalid.error?.includes('Unsupported'));

    const audioEntry: AudioAssetEntry = {
      record: {
        id: 'dlg_01',
        name: 'Owner Greeting',
        category: 'dialogue',
        source: 'file',
        duration: 3.4,
        startTime: 0.5,
        volume: 0.9,
        muted: false,
        loop: false,
      },
      originalFilename: 'owner_greeting.mp3',
      mimeType: 'audio/mpeg',
      format: 'MP3',
      sampleRate: 44100,
      channelCount: 2,
      decodingStatus: 'decoded',
      decodeError: null,
    };

    const inspected = inspectAudioEntry(audioEntry);
    assert.equal(inspected.format, 'MP3');
    assert.equal(inspected.sampleRate, 44100);
    assert.equal(inspected.decodingStatus, 'decoded');
    assert.equal(inspected.error, null);
  });

  it('builds AI-ready asset catalog without inventing suitableRoles or missing paths', () => {
    const charEntry = makeMockCharacterEntry({
      id: 'hero_01',
      name: 'Hero',
      withMorphs: false,
      withSkeleton: false,
      clips: [new THREE.AnimationClip('Idle', 2, [])],
    });
    const report = buildInspectionReport([charEntry], []);
    const lightCatalog = buildAssetCatalog(report, 'lightweight');
    assert.equal(lightCatalog.characters[0].asset, null);
    assert.equal(lightCatalog.characters[0].suitableRoles, null);
    assert.equal(lightCatalog.characters[0].capabilities.facialMorphTargets, false);
    assert.ok(report.warnings.some((w) => w.includes('no facial morph targets')));
  });
});
