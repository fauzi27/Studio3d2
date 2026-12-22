import assert from 'node:assert/strict';
import test from 'node:test';
import { SequenceManager } from './SequenceManager';
import { parseAndValidateScript } from './ScriptParser';

test('SequenceManager creates, duplicates, reorders, updates, previews, and deletes scenes cleanly', () => {
  const seq = new SequenceManager([
    {
      sceneId: 'scene-01',
      name: 'Arrival',
      duration: 8,
      transitionType: 'fade',
      transitionDuration: 0.5,
      events: [{ time: 0, type: 'camera', action: 'establishing' }],
    },
    {
      sceneId: 'scene-02',
      name: 'Dialogue',
      duration: 10,
      transitionType: 'cut',
      transitionDuration: 0,
      events: [{ time: 0, type: 'camera', action: 'medium' }],
    },
  ]);

  assert.equal(seq.getCount(), 2);
  assert.equal(seq.getTotalDuration(), 18);
  assert.equal(seq.previewSceneStart(1), 8);

  const created = seq.createScene({ name: 'Finale', duration: 6, transitionType: 'dissolve' });
  assert.equal(created.index, 2);
  assert.equal(created.scene.sceneId, 'scene-03');
  assert.equal(seq.getTotalDuration(), 24);

  const dup = seq.duplicateScene(0);
  assert.ok(dup);
  assert.equal(dup.index, 1);
  assert.notEqual(dup.scene.sceneId, 'scene-01');
  assert.equal(seq.getCount(), 4);

  assert.equal(seq.reorderScene(3, 0), true);
  assert.equal(seq.getScene(0)?.name, 'Finale');

  assert.equal(seq.updateScene(0, { duration: 12, transitionType: 'fade' }), true);
  assert.equal(seq.getScene(0)?.duration, 12);

  assert.equal(seq.deleteScene(1), true);
  assert.equal(seq.getCount(), 3);

  // Guard keeping at least one scene
  assert.equal(seq.deleteScene(0), true);
  assert.equal(seq.deleteScene(0), true);
  assert.equal(seq.deleteScene(0), false);
  assert.equal(seq.getCount(), 1);

  // Serialized JSON validates cleanly through ScriptParser
  const parsed = parseAndValidateScript(seq.toScriptJson());
  assert.equal(parsed.ok, true);
  assert.equal(parsed.scenes.length, 1);
});
