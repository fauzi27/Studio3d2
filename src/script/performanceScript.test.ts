import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAndValidateScript } from './ScriptParser';
import { resolveDeterministicScriptState } from './ScriptPlayer';

describe('Phase 8 performance scripts', () => {
  it('parses version 2 performance events and computes duration when omitted', () => {
    const json = JSON.stringify({
      version: 2,
      sceneId: 'perf-demo',
      events: [
        {
          id: 'e1',
          time: 0,
          type: 'expression',
          characterId: 'hero',
          expression: 'happy',
          intensity: 0.8,
          duration: 5,
        },
        {
          id: 'e2',
          dependsOn: 'e1',
          time: 0.5,
          type: 'dialogue',
          characterId: 'hero',
          text: 'Welcome to the stage!',
          duration: 3.0,
          emotion: 'surprised',
          gesture: 'explaining',
          audioId: 'line-01',
          lipSync: true,
          visemes: [
            { time: 0, viseme: 'WQ', weight: 0.8 },
            { time: 0.5, viseme: 'AI', weight: 1.0 },
          ],
        },
        {
          id: 'e3',
          time: 1.0,
          type: 'performance',
          characterId: 'guest',
          duration: 2.5,
          emotion: { type: 'laughing', intensity: 0.9 },
          gesture: { type: 'nodding', intensity: 0.7, speed: 1.2 },
          dialogue: { text: 'Happy to be here!', lipSync: true, duration: 2.0 },
        },
      ],
    });

    const parsed = parseAndValidateScript(json, { knownCharacterIds: ['hero'] });
    assert.equal(parsed.ok, true);
    assert.ok(parsed.totalDuration >= 6);
    // Should warn that "guest" is not currently spawned
    assert.ok(parsed.diagnostics.some((d) => d.level === 'warning' && d.message.includes('guest')));
  });

  it('warns on missing dependsOn event id without crashing', () => {
    const json = JSON.stringify({
      name: 'Dep test',
      duration: 6,
      events: [
        { time: 1, type: 'gesture', characterId: 'hero', gesture: 'waving', dependsOn: 'missing-id' },
      ],
    });
    const parsed = parseAndValidateScript(json);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.diagnostics.some((d) => d.level === 'warning' && d.message.includes('missing-id')));
  });

  it('deterministically replays and expires expressions, gestures, and simultaneous dialogue on seek', () => {
    const json = JSON.stringify({
      name: 'Simultaneous',
      duration: 10,
      events: [
        { time: 0, type: 'expression', characterId: 'hero', expression: 'happy', intensity: 0.9, duration: 3 },
        { time: 1, type: 'gesture', characterId: 'hero', gesture: 'explaining', duration: 2 },
        {
          time: 1,
          type: 'dialogue',
          characterId: 'hero',
          text: 'Line one',
          duration: 2,
          lipSync: true,
        },
        {
          time: 1.5,
          type: 'dialogue',
          characterId: 'guest',
          text: 'Line two',
          duration: 2,
          emotion: 'thinking',
          gesture: 'nodding',
          lipSync: true,
        },
        { time: 4, type: 'clearExpression', characterId: 'guest' },
        { time: 4, type: 'clearGesture', characterId: 'guest' },
      ],
    });
    const parsed = parseAndValidateScript(json);
    assert.equal(parsed.ok, true);

    const mid = resolveDeterministicScriptState(parsed.scenes, 2.0)!;
    assert.equal(mid.characters.hero.expression, 'happy');
    assert.equal(mid.characters.hero.gesture, 'explaining');
    assert.equal(mid.characters.hero.activeDialogueText, 'Line one');
    assert.equal(mid.characters.hero.dialogueElapsed, 1.0);

    assert.equal(mid.characters.guest.expression, 'thinking');
    assert.equal(mid.characters.guest.gesture, 'nodding');
    assert.equal(mid.characters.guest.activeDialogueText, 'Line two');
    assert.equal(mid.characters.guest.dialogueElapsed, 0.5);

    // After expiry and clear events
    const late = resolveDeterministicScriptState(parsed.scenes, 4.5)!;
    assert.equal(late.characters.hero.expression, 'neutral');
    assert.equal(late.characters.hero.gesture, null);
    assert.equal(late.characters.hero.activeDialogueText, null);
    assert.equal(late.characters.guest.expression, 'neutral');
    assert.equal(late.characters.guest.gesture, null);
    assert.equal(late.characters.guest.activeDialogueText, null);
  });

  it('remains 100% backward compatible with Phase 1-7 scripts', () => {
    const legacy = JSON.stringify({
      name: 'Legacy',
      duration: 8,
      events: [
        { time: 0, type: 'lighting', action: 'cool-noir' },
        { time: 0, type: 'camera', action: 'wide' },
        { time: 1, type: 'character', action: 'moveTo', target: [0, 0, 2] },
      ],
    });
    const parsed = parseAndValidateScript(legacy);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.scenes[0].events.length, 3);
  });
});
