import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import {
  computeProductionDiff,
  inspectAndValidateProductionZip,
  validateArchiveEntryPath,
} from './ZipResultImporter';
import { validateProduction } from './ProductionValidator';
import type { ProductionAssetCatalog, SceneScript } from '../types/studio';

const SAMPLE_CATALOG: ProductionAssetCatalog = {
  generatedAt: '2026-12-22T00:00:00.000Z',
  characters: [
    {
      id: 'owner_01',
      name: 'Warung Owner',
      asset: 'assets/characters/owner.glb',
      externalReference: null,
      capabilities: {
        rigged: true,
        animations: ['Idle', 'Walk', 'Wave'],
        animationDetails: [
          { name: 'Idle', duration: 2, trackCount: 2 },
          { name: 'Walk', duration: 1.4, trackCount: 4 },
          { name: 'Wave', duration: 2.2, trackCount: 2 },
        ],
        facialMorphTargets: false,
        morphTargetNames: [],
        facialRigMode: 'facial-bones',
        supportedExpressions: ['neutral', 'happy', 'sad'],
        lipSync: true,
        lipSyncModes: ['amplitude-fallback', 'text-heuristic'],
        gestures: true,
        availableGestures: [
          { type: 'waving', mode: 'clip', clipName: 'Wave' },
          { type: 'clapping', mode: 'unavailable', clipName: null },
        ],
        canCloneSafely: true,
        cloneStrategy: 'skeleton-utils',
      },
      dimensions: { x: 0.6, y: 1.8, z: 0.3 },
      suitableRoles: null,
    },
  ],
  environments: [],
  props: [],
  audio: [
    {
      id: 'bgm_01',
      name: 'Morning Cafe',
      category: 'bgm',
      asset: 'assets/audio/bgm.mp3',
      format: 'MP3',
      duration: 30,
      sampleRate: 44100,
      channelCount: 2,
      decodingStatus: 'decoded',
    },
  ],
};

describe('Phase 9 ZipResultImporter & ProductionValidator', () => {
  it('blocks path traversal and unsafe executable files', () => {
    assert.equal(validateArchiveEntryPath('../evil.json').safe, false);
    assert.equal(validateArchiveEntryPath('/etc/passwd').safe, false);
    assert.equal(validateArchiveEntryPath('C:\\Windows\\cmd.exe').safe, false);
    assert.equal(validateArchiveEntryPath('CinematicStudioProject/manifest.json').safe, true);

    const maliciousZip = zipSync({
      'CinematicStudioProject/production/production-script.json': strToU8(
        JSON.stringify({
          version: 2,
          scenes: [
            {
              sceneId: 's1',
              name: 'Safe Scene',
              duration: 5,
              events: [{ time: 0, type: 'expression', characterId: 'owner_01', expression: 'happy' }],
            },
          ],
        })
      ),
      '../traversal.json': strToU8('{}'),
      'CinematicStudioProject/payload.js': strToU8('alert(1)'),
      'CinematicStudioProject/run.sh': strToU8('echo hi'),
      'CinematicStudioProject/page.html': strToU8('<script></script>'),
    });

    const preview = inspectAndValidateProductionZip(maliciousZip, 'test.zip', {
      currentScenes: [],
      catalog: SAMPLE_CATALOG,
      spawnedCharacters: [],
    });

    assert.equal(preview.ok, true);
    assert.equal(preview.rejectedFiles.length, 4);
    assert.ok(preview.rejectedFiles.some((f) => f.path.includes('payload.js')));
    assert.ok(preview.rejectedFiles.some((f) => f.path.includes('traversal')));
  });

  it('rejects invalid character IDs, missing animation clips, missing audio, and out-of-bounds times', () => {
    const res = validateProduction({
      rawScript: {
        version: 2,
        scenes: [
          {
            sceneId: 'bad_scene',
            name: 'Bad',
            duration: 5,
            events: [
              { id: 'e1', time: 1, type: 'character', characterId: 'ghost_99', animation: 'Backflip' },
              { id: 'e2', time: 2, type: 'character', characterId: 'owner_01', animation: 'DanceMacarena' },
              { id: 'e3', time: 9, type: 'dialogue', characterId: 'owner_01', text: 'Hi', audioId: 'missing_vo' },
              { id: 'e4', time: 3, type: 'gesture', characterId: 'owner_01', gesture: 'clapping' },
            ],
          },
        ],
      },
      catalog: SAMPLE_CATALOG,
    });

    assert.equal(res.status, 'invalid');
    const codes = res.errors.map((e) => e.code);
    assert.ok(codes.includes('UNKNOWN_CHARACTER_ID'));
    assert.ok(codes.includes('UNKNOWN_ANIMATION_CLIP'));
    assert.ok(codes.includes('EVENT_OUT_OF_BOUNDS'));
    assert.ok(codes.includes('UNKNOWN_DIALOGUE_AUDIO'));
    assert.ok(res.warnings.some((w) => w.code === 'GESTURE_UNAVAILABLE_ON_MODEL'));
  });

  it('rejects invalid manifest JSON cleanly', () => {
    const badManifestZip = zipSync({
      'CinematicStudioProject/manifest.json': strToU8('{not valid json'),
      'CinematicStudioProject/production/production-script.json': strToU8('{"scenes":[]}'),
    });
    const preview = inspectAndValidateProductionZip(badManifestZip, 'bad.zip', {
      currentScenes: [],
      catalog: SAMPLE_CATALOG,
      spawnedCharacters: [],
    });
    assert.equal(preview.ok, false);
    assert.ok(preview.error?.includes('manifest.json'));
  });

  it('computes added, modified, deleted, and unchanged scene diffs accurately', () => {
    const cur: SceneScript[] = [
      { sceneId: 'keep', name: 'Keep', duration: 4, events: [] },
      { sceneId: 'mod', name: 'Old', duration: 4, events: [] },
      { sceneId: 'del', name: 'Removed', duration: 3, events: [] },
    ];
    const inc: SceneScript[] = [
      { sceneId: 'keep', name: 'Keep', duration: 4, events: [] },
      { sceneId: 'mod', name: 'New', duration: 6, events: [] },
      { sceneId: 'add', name: 'Added', duration: 5, events: [] },
    ];
    const diff = computeProductionDiff(cur, inc, new Set(['owner_01']), new Set(['owner_01', 'new_prop']));
    assert.equal(diff.added, 2); // 1 scene + 1 missing asset
    assert.equal(diff.modified, 1);
    assert.equal(diff.deleted, 1);
    assert.equal(diff.unchanged, 1);
  });

  it('stays backward compatible with Phase 1-7 scripts omitting version', () => {
    const res = validateProduction({
      rawScript: {
        scenes: [
          {
            sceneId: 'legacy_01',
            name: 'Legacy',
            duration: 8,
            events: [
              { time: 0, type: 'camera', action: 'establishing', transition: 'cut' },
              { time: 1, type: 'character', action: 'play', animation: 'Idle' },
            ],
          },
        ],
      },
      catalog: SAMPLE_CATALOG,
    });
    assert.equal(res.status, 'valid');
  });
});
