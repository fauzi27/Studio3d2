import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDefaultSpawnPosition,
  computeFacingAngleDeg,
  generateUniqueCharacterId,
  resolveCharacterInteraction,
  slugifyCharacterId,
} from './characterMath';

test('generateUniqueCharacterId deduplicates case-insensitively and slugifies names', () => {
  assert.equal(slugifyCharacterId('Shop Keeper #1'), 'shop-keeper-1');
  assert.equal(generateUniqueCharacterId('Customer', []), 'customer');
  assert.equal(generateUniqueCharacterId('Customer', ['customer']), 'customer-2');
  assert.equal(
    generateUniqueCharacterId('Customer', ['CUSTOMER', 'customer-2']),
    'customer-3'
  );
});

test('computeFacingAngleDeg points +Z forward vector cleanly toward target', () => {
  assert.equal(Math.round(computeFacingAngleDeg({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 })), 0);
  assert.equal(Math.round(computeFacingAngleDeg({ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 })), 90);
  assert.equal(Math.round(computeFacingAngleDeg({ x: 0, y: 0, z: 0 }, { x: -5, y: 0, z: 0 })), -90);
  assert.equal(
    Math.round(Math.abs(computeFacingAngleDeg({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -5 }))),
    180
  );
});

test('computeDefaultSpawnPosition spaces multiple actors apart cleanly', () => {
  const p0 = computeDefaultSpawnPosition(0);
  const p1 = computeDefaultSpawnPosition(1);
  const p2 = computeDefaultSpawnPosition(2);
  assert.deepEqual(p0, { x: 0, y: 0, z: 0 });
  assert.notDeepEqual(p1, p0);
  assert.notDeepEqual(p2, p1);
});

test('resolveCharacterInteraction computes facing angle and talk role', () => {
  const res = resolveCharacterInteraction(
    { x: -1, y: 0, z: 0 },
    { x: 1, y: 0, z: 0 },
    'talk'
  );
  assert.equal(res.shouldTurn, true);
  assert.equal(Math.round(res.facingYawDeg), 90);
  assert.equal(res.distance, 2);
  assert.equal(res.preferredClipRole, 'talk');

  const none = resolveCharacterInteraction({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, 'none');
  assert.equal(none.shouldTurn, false);
});
