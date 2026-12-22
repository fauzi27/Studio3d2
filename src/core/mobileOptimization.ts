import type { QualityPresetId } from '../types/studio';

export interface MobileOptimizationProfile {
  pixelRatioCap: number;
  shadowsAllowed: boolean;
  shadowMapSize: 512 | 1024 | 2048;
  maxTextureAnisotropy: number;
  throttleHiddenAnimations: boolean;
  recommendedExportFps: 24 | 30 | 60;
  recommendedExportBitrateMbps: 4 | 8 | 12;
  maxRecommendedCharacters: number;
}

/**
 * Computes rendering, shadow, texture, animation, and recording budgets tuned
 * for multi-character scenes on Android Chrome mobile GPUs vs desktop GPUs.
 */
export function computeMobileOptimizationProfile(
  preset: QualityPresetId,
  opts: { isSoftwareGl: boolean; isCoarsePointer: boolean; devicePixelRatio: number }
): MobileOptimizationProfile {
  const dpr = Math.max(1, Number.isFinite(opts.devicePixelRatio) ? opts.devicePixelRatio : 1);

  if (opts.isSoftwareGl) {
    return {
      pixelRatioCap: 1,
      shadowsAllowed: false,
      shadowMapSize: 512,
      maxTextureAnisotropy: 1,
      throttleHiddenAnimations: true,
      recommendedExportFps: 24,
      recommendedExportBitrateMbps: 4,
      maxRecommendedCharacters: 4,
    };
  }

  if (preset === 'performance') {
    return {
      pixelRatioCap: 1,
      shadowsAllowed: false,
      shadowMapSize: 512,
      maxTextureAnisotropy: 1,
      throttleHiddenAnimations: true,
      recommendedExportFps: 24,
      recommendedExportBitrateMbps: 4,
      maxRecommendedCharacters: 4,
    };
  }

  if (preset === 'balanced') {
    return {
      pixelRatioCap: Math.min(dpr, 1.5),
      shadowsAllowed: true,
      shadowMapSize: opts.isCoarsePointer ? 512 : 1024,
      maxTextureAnisotropy: opts.isCoarsePointer ? 2 : 4,
      throttleHiddenAnimations: true,
      recommendedExportFps: 30,
      recommendedExportBitrateMbps: 8,
      maxRecommendedCharacters: 6,
    };
  }

  if (preset === 'high') {
    return {
      pixelRatioCap: Math.min(dpr, 2),
      shadowsAllowed: true,
      shadowMapSize: 2048,
      maxTextureAnisotropy: 8,
      throttleHiddenAnimations: false,
      recommendedExportFps: 60,
      recommendedExportBitrateMbps: 12,
      maxRecommendedCharacters: 12,
    };
  }

  // Auto: conservative defaults for touch/mobile devices (Android Chrome)
  if (opts.isCoarsePointer) {
    return {
      pixelRatioCap: Math.min(dpr, 1.35),
      shadowsAllowed: true,
      shadowMapSize: 512,
      maxTextureAnisotropy: 2,
      throttleHiddenAnimations: true,
      recommendedExportFps: 24,
      recommendedExportBitrateMbps: 4,
      maxRecommendedCharacters: 4,
    };
  }

  return {
    pixelRatioCap: Math.min(dpr, 2),
    shadowsAllowed: true,
    shadowMapSize: 1024,
    maxTextureAnisotropy: 8,
    throttleHiddenAnimations: true,
    recommendedExportFps: 30,
    recommendedExportBitrateMbps: 8,
    maxRecommendedCharacters: 10,
  };
}
