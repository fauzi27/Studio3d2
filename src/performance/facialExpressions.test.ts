import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  FACIAL_EXPRESSIONS,
  autoMapExpressions,
  autoMapVisemes,
  computeFacialBoneOffsets,
  computeMorphInfluences,
  detectFacialRig,
  normalizeExpressionType,
  stepExpressionBlend,
} from './facialExpressions';

function makeMorphMesh(targetNames: string[]): THREE.Mesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  const dict: Record<string, number> = {};
  const infl: number[] = [];
  targetNames.forEach((n, i) => {
    dict[n] = i;
    infl.push(0);
  });
  mesh.morphTargetDictionary = dict;
  mesh.morphTargetInfluences = infl;
  return mesh;
}

describe('facialExpressions', () => {
  it('supports all 10 standardized facial expressions and normalizes aliases', () => {
    assert.equal(FACIAL_EXPRESSIONS.length, 10);
    assert.equal(normalizeExpressionType('smile'), 'happy');
    assert.equal(normalizeExpressionType('SHOCK'), 'surprised');
    assert.equal(normalizeExpressionType('thoughtful'), 'thinking');
    assert.equal(normalizeExpressionType('unknown-emotion'), null);
  });

  it('auto-maps ARKit and ReadyPlayerMe morph targets for expressions and visemes', () => {
    const names = [
      'mouthSmileLeft',
      'mouthSmileRight',
      'browDownLeft',
      'eyeWideLeft',
      'jawOpen',
      'viseme_aa',
      'viseme_E',
      'viseme_O',
      'viseme_PP',
    ];
    const exprMap = autoMapExpressions(names);
    assert.ok(exprMap.happy && exprMap.happy.length >= 2);
    assert.ok(exprMap.angry && exprMap.angry.length >= 1);
    assert.ok(exprMap.surprised && exprMap.surprised.length >= 1);

    const visMap = autoMapVisemes(names);
    assert.ok(visMap.AI && visMap.AI.length >= 1);
    assert.ok(visMap.E && visMap.E.length >= 1);
    assert.ok(visMap.O && visMap.O.length >= 1);
    assert.ok(visMap.MBP && visMap.MBP.length >= 1);
  });

  it('detects morph-targets, facial-bones, procedural-fallback, and static none rigs cleanly', () => {
    const morphRoot = new THREE.Group();
    morphRoot.add(makeMorphMesh(['mouthSmile', 'jawOpen', 'viseme_aa']));
    const morphRig = detectFacialRig(morphRoot);
    assert.equal(morphRig.mode, 'morph-targets');
    assert.equal(morphRig.morphTargetNames.length, 3);

    const boneRoot = new THREE.Group();
    const head = new THREE.Group();
    head.name = 'Head';
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    jaw.name = 'Jaw';
    head.add(jaw);
    boneRoot.add(head);
    const boneRig = detectFacialRig(boneRoot);
    assert.equal(boneRig.mode, 'facial-bones');
    assert.equal(boneRig.hasJawBone, true);

    const visorOnlyRoot = new THREE.Group();
    const h2 = new THREE.Group();
    h2.name = 'Head';
    visorOnlyRoot.add(h2);
    assert.equal(detectFacialRig(visorOnlyRoot).mode, 'procedural-fallback');

    const staticRoot = new THREE.Group();
    staticRoot.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const staticRig = detectFacialRig(staticRoot);
    assert.equal(staticRig.mode, 'none');
    assert.equal(staticRig.morphTargetNames.length, 0);
  });

  it('blends expressions smoothly across frames and snaps cleanly at target', () => {
    let w = stepExpressionBlend({}, 'happy', 0.8, 0.1, 0.4);
    assert.ok((w.happy ?? 0) > 0 && (w.happy ?? 0) < 0.8);

    // Advance enough frames to converge
    for (let i = 0; i < 40; i += 1) {
      w = stepExpressionBlend(w, 'happy', 0.8, 0.05, 0.4);
    }
    assert.equal(w.happy, 0.8);

    // Transition to sad fades happy down
    const cross = stepExpressionBlend(w, 'sad', 0.9, 0.2, 0.4);
    assert.ok((cross.sad ?? 0) > 0);
    assert.ok((cross.happy ?? 0) < 0.8);
  });

  it('gives lip-sync visemes higher priority than expression without erasing expression morphs', () => {
    const root = new THREE.Group();
    root.add(makeMorphMesh(['mouthSmile', 'jawOpen', 'viseme_aa']));
    const rig = detectFacialRig(root);
    const influences = computeMorphInfluences(rig, { happy: 0.7 }, { AI: 0.9 });
    assert.equal(influences.mouthSmile, 0.7);
    assert.equal(influences.viseme_aa, 0.9);
  });

  it('computes additive jaw/head bone offsets for non-morph rigs', () => {
    const offset = computeFacialBoneOffsets({ surprised: 1 }, 0.5, 0.8);
    assert.ok(offset.jawOpenRad > 0.2);
    assert.ok(offset.headPitchRad < 0);
    assert.ok(offset.visorPulseScaleY > 1.5);
  });
});
