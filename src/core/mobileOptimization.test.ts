import assert from 'node:assert/strict';
import test from 'node:test';
import { computeMobileOptimizationProfile } from './mobileOptimization';

test('computeMobileOptimizationProfile scales budgets safely across mobile, performance, and desktop', () => {
  const mobileAuto = computeMobileOptimizationProfile('auto', {
    isSoftwareGl: false,
    isCoarsePointer: true,
    devicePixelRatio: 3,
  });
  assert.ok(mobileAuto.pixelRatioCap <= 1.35);
  assert.equal(mobileAuto.shadowMapSize, 512);
  assert.equal(mobileAuto.throttleHiddenAnimations, true);
  assert.equal(mobileAuto.recommendedExportBitrateMbps, 4);

  const perf = computeMobileOptimizationProfile('performance', {
    isSoftwareGl: false,
    isCoarsePointer: false,
    devicePixelRatio: 2,
  });
  assert.equal(perf.shadowsAllowed, false);
  assert.equal(perf.pixelRatioCap, 1);

  const high = computeMobileOptimizationProfile('high', {
    isSoftwareGl: false,
    isCoarsePointer: false,
    devicePixelRatio: 2.5,
  });
  assert.equal(high.shadowMapSize, 2048);
  assert.equal(high.pixelRatioCap, 2);
  assert.equal(high.throttleHiddenAnimations, false);
});
