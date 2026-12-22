import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import * as THREE from 'three';
import {
  buildPackageZipFilename,
  encodeProductionPackageZip,
  estimatePackageSizeSummary,
  prepareProductionPackage,
} from './ProductionPackage';
import type { StoredAssetEntry } from '../assets/AssetManager';

function makeSampleAsset(): StoredAssetEntry {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 1.7, 0.3),
    new THREE.MeshStandardMaterial({ name: 'Suit' })
  );
  mesh.name = 'Torso';
  group.add(mesh);
  return {
    record: {
      id: 'actor-asset-1',
      name: 'Director Demo',
      role: 'character',
      source: 'file',
      originalFilename: 'director_demo.glb',
      fileSizeBytes: 64,
      loadedAt: 100,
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
        dimensions: { x: 0.5, y: 1.7, z: 0.3 },
        animations: [{ name: 'Idle', duration: 2, trackCount: 1, index: 0 }],
      },
    },
    object: group,
    animations: [new THREE.AnimationClip('Idle', 2, [])],
    originalFilename: 'director_demo.glb',
    rawBuffer: new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0, 64, 0, 0, 0]).buffer,
  };
}

describe('Phase 9 ProductionPackage', () => {
  it('exports a complete ZIP with expected structure, embedded media, schemas, and AI_INSTRUCTIONS.md', async () => {
    const asset = makeSampleAsset();
    const pkg = await prepareProductionPackage({
      projectName: 'Warung Story',
      fps: 30,
      qualityPreset: 'high',
      activeEnvironmentId: null,
      spawnedCharacters: [
        {
          characterId: 'owner_01',
          name: 'Warung Owner',
          assetId: asset.record.id,
          position: { x: 0, y: 0, z: 0 },
          rotationYDeg: 0,
          visible: true,
          speed: 1,
        },
      ],
      scenes: [
        {
          sceneId: 'scene_01',
          name: 'Opening',
          duration: 6,
          events: [
            {
              id: 'ev_1',
              time: 0.5,
              type: 'dialogue',
              characterId: 'owner_01',
              text: 'Welcome!',
              duration: 2,
              lipSync: true,
            },
          ],
        },
      ],
      story: {
        title: 'Warung Story',
        logline: 'Morning opening.',
        synopsis: 'Owner greets customer.',
        tone: 'Warm',
        targetDurationSec: 20,
        notes: '',
      },
      assetEntries: [asset],
      audioEntries: [],
      mode: 'complete',
    });

    const zipBytes = encodeProductionPackageZip(pkg);
    assert.ok(zipBytes.byteLength > 500);

    const unzipped = unzipSync(zipBytes);
    assert.ok(unzipped['CinematicStudioProject/manifest.json']);
    assert.ok(unzipped['CinematicStudioProject/AI_INSTRUCTIONS.md']);
    assert.ok(unzipped['CinematicStudioProject/README.md']);
    assert.ok(unzipped['CinematicStudioProject/metadata/characters.json']);
    assert.ok(unzipped['CinematicStudioProject/metadata/environments.json']);
    assert.ok(unzipped['CinematicStudioProject/metadata/props.json']);
    assert.ok(unzipped['CinematicStudioProject/metadata/audio.json']);
    assert.ok(unzipped['CinematicStudioProject/metadata/asset-capabilities.json']);
    assert.ok(unzipped['CinematicStudioProject/production/production-script.json']);
    assert.ok(unzipped['CinematicStudioProject/schemas/production.schema.json']);
    assert.ok(unzipped['CinematicStudioProject/schemas/character.schema.json']);
    assert.ok(unzipped['CinematicStudioProject/schemas/scene.schema.json']);
    assert.ok(unzipped['CinematicStudioProject/reports/asset-inspection.json']);
    assert.ok(unzipped['CinematicStudioProject/reports/validation-report.json']);
    assert.ok(unzipped['CinematicStudioProject/examples/example-production.json']);
    assert.ok(unzipped['CinematicStudioProject/assets/characters/director_demo.glb']);

    const instructions = strFromU8(unzipped['CinematicStudioProject/AI_INSTRUCTIONS.md']);
    assert.ok(instructions.includes('Gemini'));
    assert.ok(instructions.includes('Claude'));
    assert.ok(instructions.includes('NEVER invent'));
    assert.ok(instructions.includes('owner_01'));

    const validation = JSON.parse(strFromU8(unzipped['CinematicStudioProject/reports/validation-report.json']));
    assert.equal(validation.status, 'valid');
  });

  it('exports a lightweight ZIP with external references and zero embedded binary media', async () => {
    const asset = makeSampleAsset();
    const baseInput = {
      projectName: 'Light Test',
      fps: 30,
      qualityPreset: 'balanced' as const,
      activeEnvironmentId: null,
      spawnedCharacters: [],
      scenes: [],
      story: {
        title: 'Light Test',
        logline: '',
        synopsis: '',
        tone: 'Neutral',
        targetDurationSec: 15,
        notes: '',
      },
      assetEntries: [asset],
      audioEntries: [],
    };

    const lightEst = estimatePackageSizeSummary(baseInput, 'lightweight');
    assert.equal(lightEst.mediaCount, 0);
    assert.equal(lightEst.externalRefCount, 1);

    const pkg = await prepareProductionPackage({ ...baseInput, mode: 'lightweight' });
    const zipBytes = encodeProductionPackageZip(pkg);
    const unzipped = unzipSync(zipBytes);
    assert.equal(unzipped['CinematicStudioProject/assets/characters/director_demo.glb'], undefined);

    const manifest = JSON.parse(strFromU8(unzipped['CinematicStudioProject/manifest.json']));
    assert.equal(manifest.packageMode, 'lightweight');
    assert.equal(manifest.assets.characters[0].embedded, false);
    assert.equal(buildPackageZipFilename('Warung Story!', 'lightweight'), 'warung-story-ai-production-light.zip');
  });
});
