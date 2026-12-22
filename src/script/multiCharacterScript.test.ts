import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAndValidateScript } from './ScriptParser';
import { resolveDeterministicScriptState } from './ScriptPlayer';

test('extended multi-character script parses simultaneous movement without false overlap warnings', () => {
  const raw = JSON.stringify({
    sceneId: 'scene-01',
    duration: 20,
    events: [
      { id: 'ev1', time: 0, type: 'character', characterId: 'customer', action: 'moveTo', target: [0, 0, 5], duration: 4 },
      { id: 'ev2', time: 0, type: 'character', characterId: 'shopkeeper', action: 'moveTo', target: [2, 0, 1], duration: 4 },
      { time: 2, type: 'camera', action: 'tracking', target: 'customer' },
      { id: 'ev3', dependsOn: 'ev1', time: 8, type: 'character', characterId: 'shopkeeper', action: 'talk', targetCharacter: 'customer' },
      { time: 8.5, type: 'dialogue', characterId: 'shopkeeper', speaker: 'Shopkeeper', text: 'Welcome to the studio!', duration: 3 },
      { time: 12, type: 'transition', action: 'fade', duration: 0.6 },
    ],
  });

  const parsed = parseAndValidateScript(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.diagnostics.filter((d) => d.level === 'warning').length, 0);
  assert.equal(parsed.scenes[0].sceneId, 'scene-01');
  const camEv = parsed.scenes[0].events.find((e) => e.type === 'camera');
  assert.ok(camEv && camEv.type === 'camera');
  assert.equal(camEv.targetCharacterId, 'customer');
});

test('resolveDeterministicScriptState tracks independent character positions, dialogue, and interactions', () => {
  const parsed = parseAndValidateScript(
    JSON.stringify({
      sceneId: 'scene-multi',
      duration: 14,
      initialPositions: {
        customer: { position: [-2, 0, 0] },
        shopkeeper: { position: [2, 0, 0] },
      },
      events: [
        { time: 0, type: 'character', characterId: 'customer', action: 'moveTo', target: [-2, 0, 4] },
        { time: 0, type: 'character', characterId: 'shopkeeper', action: 'moveTo', target: [2, 0, -4] },
        { time: 4, type: 'character', characterId: 'shopkeeper', action: 'talk', targetCharacter: 'customer' },
        { time: 4.5, type: 'dialogue', characterId: 'shopkeeper', speaker: 'Shopkeeper', text: 'Hello!', duration: 3 },
      ],
    })
  );
  assert.equal(parsed.ok, true);

  const mid = resolveDeterministicScriptState(parsed.scenes, 2.0);
  assert.ok(mid);
  assert.ok(mid.characters.customer.position.z > 0.5);
  assert.ok(mid.characters.shopkeeper.position.z < -0.5);

  const duringTalk = resolveDeterministicScriptState(parsed.scenes, 5.0);
  assert.ok(duringTalk);
  assert.equal(duringTalk.characters.shopkeeper.interactionTargetId, 'customer');
  assert.equal(duringTalk.characters.shopkeeper.interactionMode, 'talk');
  assert.equal(duringTalk.activeDialogue?.text, 'Hello!');

  const afterDlg = resolveDeterministicScriptState(parsed.scenes, 9.0);
  assert.ok(afterDlg);
  assert.equal(afterDlg.activeDialogue, null);
});

test('ScriptParser warns on missing dependsOn event references', () => {
  const parsed = parseAndValidateScript(
    JSON.stringify({
      name: 'Dep Test',
      duration: 5,
      events: [{ time: 1, type: 'character', action: 'idle', dependsOn: 'missing-id' }],
    })
  );
  assert.equal(parsed.ok, true);
  assert.ok(parsed.diagnostics.some((d) => d.message.includes('missing-id')));
});
