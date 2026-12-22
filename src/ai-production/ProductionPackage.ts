import { strToU8, zipSync, type Zippable } from 'fflate';
import type { StoredAssetEntry } from '../assets/AssetManager';
import type { AudioAssetEntry } from '../audio/AudioManager';
import {
  STUDIO_VERSION,
  buildAssetCatalog,
  buildInspectionReport,
} from './AssetInspector';
import { validateProduction } from './ProductionValidator';
import {
  buildCharacterJsonSchema,
  buildExampleProductionScript,
  buildProductionJsonSchema,
  buildSceneJsonSchema,
  generateAiInstructionsMarkdown,
  generateReadmeMarkdown,
} from './productionSchemas';
import type {
  AssetInspectionReport,
  ProductionAssetCatalog,
  ProductionManifest,
  ProductionPackageEntryPreview,
  ProductionPackagePreview,
  ProductionStory,
  QualityPresetId,
  SceneScript,
} from '../types/studio';

export const PACKAGE_ROOT_DIR = 'CinematicStudioProject';

export interface ProductionPackageBuildInput {
  projectName: string;
  fps?: number;
  qualityPreset: QualityPresetId;
  activeEnvironmentId: string | null;
  spawnedCharacters: Array<{
    characterId: string;
    name: string;
    assetId: string;
    position: { x: number; y: number; z: number };
    rotationYDeg: number;
    visible: boolean;
    speed: number;
  }>;
  scenes: SceneScript[];
  story: ProductionStory;
  assetEntries: StoredAssetEntry[];
  audioEntries: AudioAssetEntry[];
  mode: 'complete' | 'lightweight';
}

export interface BuiltProductionPackageFiles {
  manifest: ProductionManifest;
  catalog: ProductionAssetCatalog;
  inspectionReport: AssetInspectionReport;
  aiInstructions: string;
  readme: string;
  textFiles: Record<string, string>;
  mediaFiles: Array<{
    zipPath: string;
    assetId: string;
    role: 'character' | 'environment' | 'prop' | 'audio';
    filename: string;
    bytes: Uint8Array | null;
    declaredSize: number | null;
    sourceUrl: string | null;
  }>;
  preview: ProductionPackagePreview;
}

function safeAssetFilename(raw: string | undefined | null, fallbackBase: string, ext: string): string {
  const base = raw ? raw.split(/[\\/]/).pop() ?? raw : `${fallbackBase}.${ext}`;
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `${fallbackBase}.${ext}`;
  }
  return cleaned;
}

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function buildProductionScriptObject(
  input: ProductionPackageBuildInput,
  catalog: ProductionAssetCatalog
): Record<string, unknown> {
  return {
    version: 2,
    project: {
      name: input.projectName,
      fps: input.fps ?? 30,
    },
    assets: {
      characters: catalog.characters.map((c) => c.id),
      environment: input.activeEnvironmentId ?? catalog.environments[0]?.id ?? null,
      props: catalog.props.map((p) => p.id),
      audio: catalog.audio.map((a) => a.id),
    },
    scenes: input.scenes,
  };
}

export function buildTimelineSummary(scenes: SceneScript[]): Record<string, unknown> {
  let cursor = 0;
  const segments = scenes.map((scene, index) => {
    const start = Math.round(cursor * 1000) / 1000;
    const end = Math.round((cursor + scene.duration) * 1000) / 1000;
    cursor = end;
    return {
      index,
      sceneId: scene.sceneId,
      name: scene.name,
      startTime: start,
      endTime: end,
      duration: scene.duration,
      eventCount: scene.events.length,
    };
  });
  return {
    totalDurationSec: Math.round(cursor * 1000) / 1000,
    sceneCount: scenes.length,
    segments,
  };
}

export async function prepareProductionPackage(
  input: ProductionPackageBuildInput
): Promise<BuiltProductionPackageFiles> {
  const inspectionReport = buildInspectionReport(input.assetEntries, input.audioEntries);
  const catalog = buildAssetCatalog(inspectionReport, input.mode);
  const includeMedia = input.mode === 'complete';

  const mediaFiles: BuiltProductionPackageFiles['mediaFiles'] = [];
  const missingRawBytesIds: string[] = [];

  for (const entry of input.assetEntries) {
    const role = entry.record.role;
    const folder =
      role === 'character' ? 'characters' : role === 'environment' ? 'environments' : 'props';
    const filename = safeAssetFilename(
      entry.originalFilename ?? entry.record.originalFilename,
      entry.record.id,
      'glb'
    );
    const hasBytes = Boolean(includeMedia && entry.rawBuffer && entry.rawBuffer.byteLength > 0);
    if (includeMedia && !hasBytes && entry.record.source !== 'builtin') {
      missingRawBytesIds.push(entry.record.id);
    }
    mediaFiles.push({
      zipPath: `${PACKAGE_ROOT_DIR}/assets/${folder}/${filename}`,
      assetId: entry.record.id,
      role,
      filename,
      bytes: hasBytes ? new Uint8Array(entry.rawBuffer!) : null,
      declaredSize: entry.record.fileSizeBytes ?? (entry.rawBuffer ? entry.rawBuffer.byteLength : null),
      sourceUrl: entry.record.sourceUrl ?? null,
    });
  }

  for (const audioEntry of input.audioEntries) {
    const ext = audioEntry.format?.toLowerCase() || 'mp3';
    const filename = safeAssetFilename(audioEntry.originalFilename, audioEntry.record.id, ext);
    let bytes: Uint8Array | null = null;
    if (includeMedia && audioEntry.rawFile) {
      try {
        bytes = new Uint8Array(await audioEntry.rawFile.arrayBuffer());
      } catch {
        bytes = null;
        missingRawBytesIds.push(audioEntry.record.id);
      }
    }
    mediaFiles.push({
      zipPath: `${PACKAGE_ROOT_DIR}/assets/audio/${filename}`,
      assetId: audioEntry.record.id,
      role: 'audio',
      filename,
      bytes,
      declaredSize: audioEntry.rawFile?.size ?? null,
      sourceUrl: null,
    });
  }

  const byRole = (role: 'character' | 'environment' | 'prop' | 'audio') =>
    mediaFiles
      .filter((m) => m.role === role)
      .map((m) => ({
        id: m.assetId,
        path: m.bytes ? m.zipPath.replace(`${PACKAGE_ROOT_DIR}/`, '') : null,
        filename: m.filename,
        bytes: m.bytes ? m.bytes.byteLength : m.declaredSize,
        embedded: Boolean(m.bytes),
        ...(role === 'audio' ? {} : { sourceUrl: m.sourceUrl }),
      }));

  const manifest: ProductionManifest = {
    format: 'cinematic-studio-production',
    schemaVersion: 2,
    studioVersion: STUDIO_VERSION,
    exportedAt: new Date().toISOString(),
    packageMode: input.mode,
    project: {
      name: input.projectName,
      fps: input.fps ?? 30,
      qualityPreset: input.qualityPreset,
    },
    activeEnvironmentId: input.activeEnvironmentId,
    spawnedCharacters: input.spawnedCharacters,
    assets: {
      characters: byRole('character') as ProductionManifest['assets']['characters'],
      environments: byRole('environment') as ProductionManifest['assets']['environments'],
      props: byRole('prop') as ProductionManifest['assets']['props'],
      audio: byRole('audio') as ProductionManifest['assets']['audio'],
    },
    entryPoints: {
      instructions: 'AI_INSTRUCTIONS.md',
      script: 'production/production-script.json',
      scenes: 'production/scenes.json',
      story: 'production/story.json',
      timeline: 'production/timeline.json',
      charactersCatalog: 'metadata/characters.json',
      environmentsCatalog: 'metadata/environments.json',
      propsCatalog: 'metadata/props.json',
      audioCatalog: 'metadata/audio.json',
      capabilities: 'metadata/asset-capabilities.json',
      inspectionReport: 'reports/asset-inspection.json',
      validationReport: 'reports/validation-report.json',
      exampleProduction: 'examples/example-production.json',
    },
    aiAgentNotes: [
      'Read AI_INSTRUCTIONS.md before editing any JSON file.',
      'Never invent asset IDs, animation clips, morph targets, or audio files.',
      'Do not include executable scripts (.js, .sh, .html) in returned archives.',
      'Keep application source code separate from production data.',
    ],
  };

  const productionScript = buildProductionScriptObject(input, catalog);
  const validationReport = validateProduction({
    rawScript: productionScript,
    catalog,
    manifest,
    spawnedCharacters: input.spawnedCharacters,
    allowEmptyScenes: input.scenes.length === 0,
  });

  const aiInstructions = generateAiInstructionsMarkdown(catalog, manifest, input.scenes);
  const readme = generateReadmeMarkdown(manifest);
  const exampleProduction = buildExampleProductionScript(catalog, manifest);

  const capabilitiesSummary = {
    generatedAt: catalog.generatedAt,
    characters: catalog.characters.map((c) => ({
      id: c.id,
      name: c.name,
      rigged: c.capabilities.rigged,
      animations: c.capabilities.animations,
      facialRigMode: c.capabilities.facialRigMode,
      facialMorphTargets: c.capabilities.facialMorphTargets,
      lipSync: c.capabilities.lipSync,
      lipSyncModes: c.capabilities.lipSyncModes,
      gestures: c.capabilities.gestures,
      canCloneSafely: c.capabilities.canCloneSafely,
    })),
    environments: catalog.environments.map((e) => ({
      id: e.id,
      name: e.name,
      dimensions: e.dimensions,
      suggestedGroundLevelY: e.suggestedGroundLevelY,
    })),
    audio: catalog.audio.map((a) => ({
      id: a.id,
      name: a.name,
      category: a.category,
      duration: a.duration,
      decodingStatus: a.decodingStatus,
    })),
  };

  const textFiles: Record<string, string> = {
    [`${PACKAGE_ROOT_DIR}/manifest.json`]: formatJson(manifest),
    [`${PACKAGE_ROOT_DIR}/AI_INSTRUCTIONS.md`]: aiInstructions,
    [`${PACKAGE_ROOT_DIR}/README.md`]: readme,
    [`${PACKAGE_ROOT_DIR}/metadata/characters.json`]: formatJson({ characters: catalog.characters }),
    [`${PACKAGE_ROOT_DIR}/metadata/environments.json`]: formatJson({ environments: catalog.environments }),
    [`${PACKAGE_ROOT_DIR}/metadata/props.json`]: formatJson({ props: catalog.props }),
    [`${PACKAGE_ROOT_DIR}/metadata/audio.json`]: formatJson({ audio: catalog.audio }),
    [`${PACKAGE_ROOT_DIR}/metadata/asset-capabilities.json`]: formatJson(capabilitiesSummary),
    [`${PACKAGE_ROOT_DIR}/production/story.json`]: formatJson(input.story),
    [`${PACKAGE_ROOT_DIR}/production/scenes.json`]: formatJson({ scenes: input.scenes }),
    [`${PACKAGE_ROOT_DIR}/production/timeline.json`]: formatJson(buildTimelineSummary(input.scenes)),
    [`${PACKAGE_ROOT_DIR}/production/production-script.json`]: formatJson(productionScript),
    [`${PACKAGE_ROOT_DIR}/schemas/production.schema.json`]: formatJson(buildProductionJsonSchema()),
    [`${PACKAGE_ROOT_DIR}/schemas/character.schema.json`]: formatJson(buildCharacterJsonSchema()),
    [`${PACKAGE_ROOT_DIR}/schemas/scene.schema.json`]: formatJson(buildSceneJsonSchema()),
    [`${PACKAGE_ROOT_DIR}/reports/asset-inspection.json`]: formatJson(inspectionReport),
    [`${PACKAGE_ROOT_DIR}/reports/validation-report.json`]: formatJson(validationReport),
    [`${PACKAGE_ROOT_DIR}/examples/example-production.json`]: formatJson(exampleProduction),
  };

  const entries: ProductionPackageEntryPreview[] = [];
  let estimatedBytes = 0;

  for (const [path, content] of Object.entries(textFiles)) {
    const size = strToU8(content).byteLength;
    estimatedBytes += size;
    entries.push({ path, bytes: size, embedded: true });
  }

  let embeddedMediaCount = 0;
  let externalRefCount = 0;
  for (const media of mediaFiles) {
    if (media.bytes) {
      embeddedMediaCount += 1;
      estimatedBytes += media.bytes.byteLength;
      entries.push({ path: media.zipPath, bytes: media.bytes.byteLength, embedded: true });
    } else {
      externalRefCount += 1;
    }
  }

  return {
    manifest,
    catalog,
    inspectionReport,
    aiInstructions,
    readme,
    textFiles,
    mediaFiles,
    preview: {
      mode: input.mode,
      estimatedBytes,
      embeddedMediaCount,
      externalRefCount,
      missingRawBytesIds,
      entries,
    },
  };
}

export function encodeProductionPackageZip(pkg: BuiltProductionPackageFiles): Uint8Array {
  const zipTree: Zippable = {};

  for (const [path, content] of Object.entries(pkg.textFiles)) {
    // Text/JSON/MD compresses very well
    zipTree[path] = [strToU8(content), { level: 6 }];
  }

  for (const media of pkg.mediaFiles) {
    if (media.bytes) {
      // Store already-compressed binary media without wasting CPU/memory
      zipTree[media.zipPath] = [media.bytes, { level: 0 }];
    }
  }

  return zipSync(zipTree);
}

export function estimatePackageSizeSummary(
  input: Omit<ProductionPackageBuildInput, 'mode'>,
  mode: 'complete' | 'lightweight'
): { estimatedBytes: number; mediaCount: number; externalRefCount: number } {
  // Fast synchronous estimate without reading audio File buffers
  let estimatedBytes = 42_000; // typical JSON + schema + instructions footprint
  estimatedBytes += JSON.stringify(input.scenes).length * 2;
  estimatedBytes += JSON.stringify(input.story).length;

  let mediaCount = 0;
  let externalRefCount = 0;

  for (const entry of input.assetEntries) {
    const size = entry.rawBuffer?.byteLength ?? entry.record.fileSizeBytes ?? 0;
    if (mode === 'complete' && entry.rawBuffer && entry.rawBuffer.byteLength > 0) {
      estimatedBytes += size;
      mediaCount += 1;
    } else {
      externalRefCount += 1;
    }
  }

  for (const audioEntry of input.audioEntries) {
    const size = audioEntry.rawFile?.size ?? 0;
    if (mode === 'complete' && audioEntry.rawFile && size > 0) {
      estimatedBytes += size;
      mediaCount += 1;
    } else {
      externalRefCount += 1;
    }
  }

  return { estimatedBytes, mediaCount, externalRefCount };
}

export function buildPackageZipFilename(projectName: string, mode: 'complete' | 'lightweight'): string {
  const slug = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'cinematic-studio';
  const suffix = mode === 'lightweight' ? 'light' : 'full';
  return `${slug}-ai-production-${suffix}.zip`;
}
