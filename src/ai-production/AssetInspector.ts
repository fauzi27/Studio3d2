import * as THREE from 'three';
import {
  EXPRESSION_LABELS,
  FACIAL_EXPRESSIONS,
  detectFacialRig,
} from '../performance/facialExpressions';
import { GESTURE_LIBRARY, resolveGestureClip } from '../performance/gestureLibrary';
import { VISEME_TYPES } from '../performance/lipSyncEngine';
import type {
  AssetInspectionReport,
  BoundingBoxSummary,
  CameraPositionSuggestion,
  GestureType,
  InspectedAudioMetadata,
  InspectedCharacterMetadata,
  InspectedEnvironmentMetadata,
  InspectedPropMetadata,
  MetadataSource,
  PlacementAreaSuggestion,
  ProductionAssetCatalog,
  ProductionCatalogAudio,
  ProductionCatalogCharacter,
  ProductionCatalogEnvironment,
  ProductionCatalogProp,
  SceneHierarchyNode,
  Vector3Tuple,
} from '../types/studio';
import type { StoredAssetEntry } from '../assets/AssetManager';
import type { AudioAssetEntry } from '../audio/AudioManager';

export const STUDIO_VERSION = '1.9.0-phase9';

const SUPPORTED_AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'webm', 'aac', 'flac']);
const MAX_HIERARCHY_NODES = 120;

function round3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

function toTuple3(v: THREE.Vector3): Vector3Tuple {
  return { x: round3(v.x), y: round3(v.y), z: round3(v.z) };
}

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').trim();
  return cleaned || 'asset.bin';
}

function collectSceneGraphDetails(root: THREE.Object3D): {
  hierarchy: SceneHierarchyNode[];
  objectNames: string[];
  meshNames: string[];
  materialNames: string[];
  textureReferences: string[];
  boneNames: string[];
  morphTargetNames: string[];
  skinnedMeshCount: number;
  triangleCount: number;
  boundingBox: BoundingBoxSummary | null;
  dimensions: Vector3Tuple | null;
} {
  const hierarchy: SceneHierarchyNode[] = [];
  const objectNames = new Set<string>();
  const meshNames = new Set<string>();
  const materialNames = new Set<string>();
  const textureRefs = new Set<string>();
  const boneNames = new Set<string>();
  const morphNames = new Set<string>();

  let skinnedMeshCount = 0;
  let triangleCount = 0;

  root.updateMatrixWorld(true);

  const walk = (obj: THREE.Object3D, depth: number) => {
    const cleanName = obj.name?.trim() || `${obj.type}_${hierarchy.length}`;
    if (obj.name?.trim()) {
      objectNames.add(obj.name.trim());
    }
    if (hierarchy.length < MAX_HIERARCHY_NODES) {
      hierarchy.push({
        name: cleanName,
        type: obj.type,
        depth,
        childCount: obj.children.length,
      });
    }

    if (obj instanceof THREE.Bone) {
      boneNames.add(obj.name?.trim() || `Bone_${boneNames.size}`);
    }

    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      meshNames.add(mesh.name?.trim() || `Mesh_${meshNames.size}`);
      const geo = mesh.geometry;
      if (geo) {
        if (geo.index) {
          triangleCount += Math.floor(geo.index.count / 3);
        } else if (geo.attributes.position) {
          triangleCount += Math.floor(geo.attributes.position.count / 3);
        }
      }
      if (mesh.morphTargetDictionary) {
        for (const name of Object.keys(mesh.morphTargetDictionary)) {
          morphNames.add(name);
        }
      }
      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : mesh.material
          ? [mesh.material]
          : [];
      for (const mat of mats) {
        materialNames.add(mat.name?.trim() || mat.type || `Material_${materialNames.size}`);
        const rec = mat as unknown as Record<string, unknown>;
        for (const [slot, value] of Object.entries(rec)) {
          if (value instanceof THREE.Texture) {
            const texName = value.name?.trim() || `${slot}_texture`;
            textureRefs.add(texName);
          }
        }
      }
    }

    const skinned = obj as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      skinnedMeshCount += 1;
      if (skinned.skeleton) {
        for (const bone of skinned.skeleton.bones) {
          boneNames.add(bone.name?.trim() || `Bone_${boneNames.size}`);
        }
      }
    }

    for (const child of obj.children) {
      walk(child, depth + 1);
    }
  };

  walk(root, 0);

  let boundingBox: BoundingBoxSummary | null = null;
  let dimensions: Vector3Tuple | null = null;
  try {
    const box = new THREE.Box3().setFromObject(root);
    if (!box.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      boundingBox = {
        min: toTuple3(box.min),
        max: toTuple3(box.max),
        size: toTuple3(size),
        center: toTuple3(center),
      };
      dimensions = boundingBox.size;
    }
  } catch {
    boundingBox = null;
    dimensions = null;
  }

  return {
    hierarchy,
    objectNames: Array.from(objectNames).sort(),
    meshNames: Array.from(meshNames).sort(),
    materialNames: Array.from(materialNames).sort(),
    textureReferences: Array.from(textureRefs).sort(),
    boneNames: Array.from(boneNames).sort(),
    morphTargetNames: Array.from(morphNames).sort(),
    skinnedMeshCount,
    triangleCount,
    boundingBox,
    dimensions,
  };
}

export function inspectCharacterObject(entry: StoredAssetEntry): InspectedCharacterMetadata {
  const details = collectSceneGraphDetails(entry.object);
  const rig = detectFacialRig(entry.object);
  const clipDetails = entry.animations.map((clip, i) => ({
    name: clip.name?.trim() || `Clip ${i + 1}`,
    duration: round3(Number.isFinite(clip.duration) ? clip.duration : 0),
    trackCount: clip.tracks.length,
  }));
  const clipNames = clipDetails.map((c) => c.name);

  const supportedExpressions = (
    rig.mode === 'morph-targets'
      ? (Object.keys(rig.expressionMap) as Array<keyof typeof EXPRESSION_LABELS>)
      : [...FACIAL_EXPRESSIONS]
  ).filter((expr, idx, arr) => arr.indexOf(expr) === idx);

  const supportedVisemes =
    rig.mode === 'morph-targets'
      ? (Object.keys(rig.visemeMap) as typeof VISEME_TYPES)
      : [...VISEME_TYPES];

  const supportedGestures = GESTURE_LIBRARY.map((def) => {
    const resolved = resolveGestureClip(def.type, clipNames, {});
    return {
      type: def.type,
      mode: resolved.clipName
        ? ('clip' as const)
        : def.supportsProceduralFallback
          ? ('procedural' as const)
          : ('unavailable' as const),
      clipName: resolved.clipName,
    };
  });

  const hasSkeleton = details.skinnedMeshCount > 0 || details.boneNames.length > 0;
  const cloneStrategy: 'skeleton-utils' | 'object-clone' | 'unknown' =
    details.skinnedMeshCount > 0
      ? 'skeleton-utils'
      : details.meshNames.length > 0
        ? 'object-clone'
        : 'unknown';

  const rot = entry.object.rotation;
  const radToDeg = 180 / Math.PI;

  const infoSources: Record<string, MetadataSource> = {
    meshNames: 'detected',
    materialNames: 'detected',
    textureReferences: details.textureReferences.length > 0 ? 'detected' : 'unknown',
    boneNames: hasSkeleton ? 'detected' : 'unknown',
    animations: clipDetails.length > 0 ? 'detected' : 'unknown',
    morphTargetNames: details.morphTargetNames.length > 0 ? 'detected' : 'unknown',
    facialRig: rig.mode === 'morph-targets' || rig.mode === 'facial-bones' ? 'detected' : 'inferred',
    boundingBox: details.boundingBox ? 'detected' : 'unknown',
    canCloneSafely: cloneStrategy === 'unknown' ? 'unknown' : 'inferred',
  };

  return {
    assetId: entry.record.id,
    filename: entry.originalFilename ? sanitizeFilename(entry.originalFilename) : null,
    displayName: entry.record.name,
    source: entry.record.source,
    sourceUrl: entry.record.sourceUrl ?? null,
    fileSizeBytes: entry.record.fileSizeBytes ?? (entry.rawBuffer ? entry.rawBuffer.byteLength : null),
    hierarchy: details.hierarchy,
    meshNames: details.meshNames,
    materialNames: details.materialNames,
    textureReferences: details.textureReferences,
    boneNames: details.boneNames,
    hasSkeleton,
    skinnedMeshCount: details.skinnedMeshCount,
    triangleCount: details.triangleCount,
    animations: clipDetails,
    morphTargetNames: details.morphTargetNames,
    facialRig: {
      mode: rig.mode,
      hasMorphTargets: rig.mode === 'morph-targets',
      hasJawBone: rig.hasJawBone,
      hasHeadBone: rig.hasHeadBone,
      facialBoneNames: rig.facialBoneNames,
      supportedExpressions,
      supportedVisemes,
      lipSyncSupported: rig.mode !== 'none',
      lipSyncNote:
        rig.mode === 'morph-targets'
          ? 'Mouth morph targets detected. Supports authored viseme keyframes, audio amplitude fallback, or text heuristic.'
          : rig.mode === 'facial-bones'
            ? 'No mouth morph targets detected. Uses jaw/head bone fallback (plus visor accent on demo stand-ins) with amplitude or text heuristic.'
            : 'No facial morph targets or facial bones detected. Dialogue captions still run without facial motion.',
    },
    supportedGestures,
    boundingBox: details.boundingBox,
    dimensions: details.dimensions,
    rootPosition: toTuple3(entry.object.position),
    rootRotationEulerDeg: {
      x: round3(rot.x * radToDeg),
      y: round3(rot.y * radToDeg),
      z: round3(rot.z * radToDeg),
    },
    canCloneSafely: cloneStrategy !== 'unknown',
    cloneStrategy,
    cloneNote:
      cloneStrategy === 'skeleton-utils'
        ? 'Contains SkinnedMesh nodes. Clone via Three.js SkeletonUtils.clone() so skeletons remain independent.'
        : cloneStrategy === 'object-clone'
          ? 'Rigid mesh hierarchy (no SkinnedMesh). Safe to clone via Object3D.clone(true).'
          : 'No mesh geometry detected; cloning safety unknown.',
    generator: entry.record.metadata.generator ?? null,
    informationSources: infoSources,
  };
}

export function inspectEnvironmentObject(entry: StoredAssetEntry): InspectedEnvironmentMetadata {
  const details = collectSceneGraphDetails(entry.object);
  const box = details.boundingBox;

  const suggestedGroundLevelY = box ? round3(box.min.y) : null;
  const suggestedGroundSource: MetadataSource = box ? 'inferred' : 'unknown';

  const suggestedCameraPositions: CameraPositionSuggestion[] = [];
  const potentialPlacementAreas: PlacementAreaSuggestion[] = [];

  if (box && details.dimensions) {
    const span = Math.max(details.dimensions.x, details.dimensions.z, 2);
    const height = Math.max(details.dimensions.y, 1.8);
    const groundY = box.min.y;
    const cx = box.center.x;
    const cz = box.center.z;

    suggestedCameraPositions.push(
      {
        label: 'Establishing Wide',
        position: {
          x: round3(cx + span * 0.55),
          y: round3(groundY + Math.min(height * 0.6, 4.5)),
          z: round3(cz + span * 0.75),
        },
        target: { x: round3(cx), y: round3(groundY + Math.min(height * 0.35, 1.4)), z: round3(cz) },
        fov: 45,
        source: 'inferred',
      },
      {
        label: 'Center Eye-Level',
        position: {
          x: round3(cx),
          y: round3(groundY + 1.5),
          z: round3(cz + Math.min(span * 0.45, 5.0)),
        },
        target: { x: round3(cx), y: round3(groundY + 1.2), z: round3(cz) },
        fov: 42,
        source: 'inferred',
      }
    );

    potentialPlacementAreas.push({
      label: 'Bounding Box Center',
      center: { x: round3(cx), y: round3(groundY), z: round3(cz) },
      radius: round3(Math.max(0.8, Math.min(span * 0.25, 3.5))),
      source: 'inferred',
      note: 'Derived purely from geometry bounds. Verify manually that the center is not blocked by props or walls.',
    });
  }

  return {
    assetId: entry.record.id,
    filename: entry.originalFilename ? sanitizeFilename(entry.originalFilename) : null,
    displayName: entry.record.name,
    source: entry.record.source,
    sourceUrl: entry.record.sourceUrl ?? null,
    fileSizeBytes: entry.record.fileSizeBytes ?? (entry.rawBuffer ? entry.rawBuffer.byteLength : null),
    hierarchy: details.hierarchy,
    objectNames: details.objectNames,
    meshNames: details.meshNames,
    materialNames: details.materialNames,
    textureReferences: details.textureReferences,
    boundingBox: box,
    dimensions: details.dimensions,
    suggestedGroundLevelY,
    suggestedGroundSource,
    suggestedCameraPositions,
    potentialPlacementAreas,
    semanticUnderstandingAvailable: false,
    semanticNote:
      'Only geometric structure and raw object/mesh names are inspected. No semantic labeling (e.g., chair vs table vs wall) is inferred.',
    generator: entry.record.metadata.generator ?? null,
    informationSources: {
      objectNames: details.objectNames.length > 0 ? 'detected' : 'unknown',
      meshNames: 'detected',
      materialNames: 'detected',
      boundingBox: box ? 'detected' : 'unknown',
      suggestedGroundLevelY: suggestedGroundSource,
      suggestedCameraPositions: suggestedCameraPositions.length > 0 ? 'inferred' : 'unknown',
      potentialPlacementAreas: potentialPlacementAreas.length > 0 ? 'inferred' : 'unknown',
    },
  };
}

export function inspectPropObject(entry: StoredAssetEntry): InspectedPropMetadata {
  const details = collectSceneGraphDetails(entry.object);
  return {
    assetId: entry.record.id,
    filename: entry.originalFilename ? sanitizeFilename(entry.originalFilename) : null,
    displayName: entry.record.name,
    source: entry.record.source,
    sourceUrl: entry.record.sourceUrl ?? null,
    fileSizeBytes: entry.record.fileSizeBytes ?? (entry.rawBuffer ? entry.rawBuffer.byteLength : null),
    hierarchy: details.hierarchy,
    meshNames: details.meshNames,
    materialNames: details.materialNames,
    textureReferences: details.textureReferences,
    boundingBox: details.boundingBox,
    dimensions: details.dimensions,
    triangleCount: details.triangleCount,
    generator: entry.record.metadata.generator ?? null,
    informationSources: {
      meshNames: 'detected',
      materialNames: 'detected',
      boundingBox: details.boundingBox ? 'detected' : 'unknown',
    },
  };
}

export function inspectAudioEntry(entry: AudioAssetEntry): InspectedAudioMetadata {
  const rawName = entry.originalFilename ?? entry.record.name;
  const ext = rawName.includes('.') ? rawName.split('.').pop()?.toLowerCase() ?? null : null;
  const supported = ext ? SUPPORTED_AUDIO_EXTS.has(ext) : entry.format ? SUPPORTED_AUDIO_EXTS.has(entry.format.toLowerCase()) : null;

  let decodingStatus = entry.decodingStatus;
  let error = entry.decodeError;
  if (supported === false) {
    decodingStatus = 'error';
    error = `Unsupported audio file format ".${ext}". Use MP3, WAV, OGG, M4A, or WebM.`;
  }

  return {
    assetId: entry.record.id,
    filename: entry.originalFilename ? sanitizeFilename(entry.originalFilename) : null,
    displayName: entry.record.name,
    category: entry.record.category,
    format: entry.format ?? (ext ? ext.toUpperCase() : null),
    mimeType: entry.mimeType,
    fileSizeBytes: entry.rawFile ? entry.rawFile.size : null,
    duration: entry.record.duration > 0 ? round3(entry.record.duration) : null,
    sampleRate: entry.sampleRate,
    channelCount: entry.channelCount,
    decodingStatus,
    error,
    startTime: round3(entry.record.startTime),
    loop: entry.record.loop,
  };
}

export function validateAudioFileDescriptor(filename: string, mimeType?: string): {
  valid: boolean;
  error?: string;
} {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (!ext || !SUPPORTED_AUDIO_EXTS.has(ext)) {
    return {
      valid: false,
      error: `Unsupported audio file "${filename}". Supported formats: MP3, WAV, OGG, M4A, WebM, AAC, FLAC.`,
    };
  }
  if (mimeType && !mimeType.startsWith('audio/') && !mimeType.startsWith('video/webm')) {
    return {
      valid: false,
      error: `File "${filename}" does not report an audio MIME type (${mimeType}).`,
    };
  }
  return { valid: true };
}

export function buildInspectionReport(
  assetEntries: StoredAssetEntry[],
  audioEntries: AudioAssetEntry[]
): AssetInspectionReport {
  const characters: InspectedCharacterMetadata[] = [];
  const environments: InspectedEnvironmentMetadata[] = [];
  const props: InspectedPropMetadata[] = [];
  const warnings: string[] = [];

  for (const entry of assetEntries) {
    if (entry.record.role === 'character') {
      const inspected = inspectCharacterObject(entry);
      characters.push(inspected);
      if (inspected.animations.length === 0) {
        warnings.push(`Character "${inspected.displayName}" (${inspected.assetId}) has no embedded animation clips.`);
      }
      if (!inspected.facialRig.hasMorphTargets) {
        warnings.push(
          `Character "${inspected.displayName}" (${inspected.assetId}) has no facial morph targets; facial animation uses ${inspected.facialRig.mode}.`
        );
      }
    } else if (entry.record.role === 'environment') {
      environments.push(inspectEnvironmentObject(entry));
    } else {
      props.push(inspectPropObject(entry));
    }
  }

  const audio = audioEntries.map((entry) => {
    const inspected = inspectAudioEntry(entry);
    if (inspected.decodingStatus === 'error') {
      warnings.push(`Audio "${inspected.displayName}" (${inspected.assetId}): ${inspected.error ?? 'Decode error.'}`);
    }
    return inspected;
  });

  return {
    generatedAt: new Date().toISOString(),
    studioVersion: STUDIO_VERSION,
    characters,
    environments,
    props,
    audio,
    warnings,
  };
}

export function buildAssetCatalog(
  report: AssetInspectionReport,
  packageMode: 'complete' | 'lightweight'
): ProductionAssetCatalog {
  const characters: ProductionCatalogCharacter[] = report.characters.map((c) => {
    const relPath =
      packageMode === 'complete' && c.filename
        ? `assets/characters/${c.filename}`
        : null;
    const lipSyncModes: Array<'viseme-keyframes' | 'amplitude-fallback' | 'text-heuristic'> =
      c.facialRig.hasMorphTargets
        ? ['viseme-keyframes', 'amplitude-fallback', 'text-heuristic']
        : ['amplitude-fallback', 'text-heuristic'];
    return {
      id: c.assetId,
      name: c.displayName,
      asset: relPath,
      externalReference: relPath ? null : c.sourceUrl ?? (c.filename ? `external:${c.filename}` : null),
      capabilities: {
        rigged: c.hasSkeleton,
        animations: c.animations.map((a) => a.name),
        animationDetails: c.animations,
        facialMorphTargets: c.facialRig.hasMorphTargets,
        morphTargetNames: c.morphTargetNames,
        facialRigMode: c.facialRig.mode,
        supportedExpressions: c.facialRig.supportedExpressions,
        lipSync: c.facialRig.lipSyncSupported,
        lipSyncModes,
        gestures: c.supportedGestures.some((g) => g.mode !== 'unavailable'),
        availableGestures: c.supportedGestures,
        canCloneSafely: c.canCloneSafely,
        cloneStrategy: c.cloneStrategy,
      },
      dimensions: c.dimensions,
      suitableRoles: null, // Do not invent semantic roles
    };
  });

  const environments: ProductionCatalogEnvironment[] = report.environments.map((e) => {
    const relPath =
      packageMode === 'complete' && e.filename
        ? `assets/environments/${e.filename}`
        : null;
    return {
      id: e.assetId,
      name: e.displayName,
      asset: relPath,
      externalReference: relPath ? null : e.sourceUrl ?? (e.filename ? `external:${e.filename}` : null),
      dimensions: e.dimensions,
      suggestedGroundLevelY: e.suggestedGroundLevelY,
      suggestedCameraPositions: e.suggestedCameraPositions,
      potentialPlacementAreas: e.potentialPlacementAreas,
      objectNames: e.objectNames,
    };
  });

  const props: ProductionCatalogProp[] = report.props.map((p) => {
    const relPath =
      packageMode === 'complete' && p.filename ? `assets/props/${p.filename}` : null;
    return {
      id: p.assetId,
      name: p.displayName,
      asset: relPath,
      externalReference: relPath ? null : p.sourceUrl ?? (p.filename ? `external:${p.filename}` : null),
      dimensions: p.dimensions,
      meshNames: p.meshNames,
    };
  });

  const audio: ProductionCatalogAudio[] = report.audio.map((a) => {
    const relPath =
      packageMode === 'complete' && a.filename ? `assets/audio/${a.filename}` : null;
    return {
      id: a.assetId,
      name: a.displayName,
      category: a.category,
      asset: relPath,
      format: a.format,
      duration: a.duration,
      sampleRate: a.sampleRate,
      channelCount: a.channelCount,
      decodingStatus: a.decodingStatus,
    };
  });

  return {
    generatedAt: report.generatedAt,
    characters,
    environments,
    props,
    audio,
  };
}
