import { FACIAL_EXPRESSIONS } from '../performance/facialExpressions';
import { GESTURE_LIBRARY } from '../performance/gestureLibrary';
import { VISEME_TYPES } from '../performance/lipSyncEngine';
import type {
  ProductionAssetCatalog,
  ProductionManifest,
  ProductionValidationIssue,
  ProductionValidationResult,
  SceneScript,
} from '../types/studio';

const VALID_EVENT_TYPES = new Set([
  'camera',
  'character',
  'lighting',
  'audio',
  'dialogue',
  'transition',
  'expression',
  'gesture',
  'lipSync',
  'performance',
  'clearExpression',
  'clearGesture',
]);

const VALID_EXPRESSIONS = new Set<string>(FACIAL_EXPRESSIONS);
const VALID_GESTURES = new Set<string>(GESTURE_LIBRARY.map((g) => g.type));
const VALID_VISEMES = new Set<string>(VISEME_TYPES);

export interface ProductionValidationInput {
  rawScript?: unknown;
  scenes?: SceneScript[];
  catalog: ProductionAssetCatalog;
  manifest?: ProductionManifest | null;
  spawnedCharacters?: Array<{ characterId: string; name: string; assetId: string }>;
  allowEmptyScenes?: boolean;
}

function buildCharLookup(
  catalog: ProductionAssetCatalog,
  spawned?: Array<{ characterId: string; name: string; assetId: string }>
): {
  validIds: Set<string>;
  clipsByCharKey: Map<string, Set<string>>;
  unavailableGesturesByCharKey: Map<string, Set<string>>;
} {
  const validIds = new Set<string>();
  const clipsByCharKey = new Map<string, Set<string>>();
  const unavailableGesturesByCharKey = new Map<string, Set<string>>();

  const register = (key: string, assetId: string | null) => {
    const low = key.trim().toLowerCase();
    if (!low) return;
    validIds.add(low);
    const cat = assetId
      ? catalog.characters.find((c) => c.id.toLowerCase() === assetId.toLowerCase())
      : undefined;
    if (cat) {
      clipsByCharKey.set(
        low,
        new Set(cat.capabilities.animations.map((a) => a.trim().toLowerCase()))
      );
      unavailableGesturesByCharKey.set(
        low,
        new Set(
          cat.capabilities.availableGestures
            .filter((g) => g.mode === 'unavailable')
            .map((g) => g.type.toLowerCase())
        )
      );
    }
  };

  for (const c of catalog.characters) {
    register(c.id, c.id);
    register(c.name, c.id);
  }
  if (spawned) {
    for (const s of spawned) {
      register(s.characterId, s.assetId);
      register(s.name, s.assetId);
    }
  }
  return { validIds, clipsByCharKey, unavailableGesturesByCharKey };
}

/**
 * UI-independent validator for Cinematic Studio Phase 9 production packages
 * and AI-generated scripts. Never marks a result "valid" when required checks
 * were skipped or failed.
 */
export function validateProduction(input: ProductionValidationInput): ProductionValidationResult {
  const errors: ProductionValidationIssue[] = [];
  const warnings: ProductionValidationIssue[] = [];
  const checksRun: string[] = [];
  const skippedChecks: string[] = [];

  const { catalog, manifest, spawnedCharacters } = input;
  const charLookup = buildCharLookup(catalog, spawnedCharacters);
  const envIds = new Set<string>();
  for (const env of catalog.environments) {
    envIds.add(env.id.toLowerCase());
    envIds.add(env.name.toLowerCase());
  }
  const propIds = new Set<string>();
  for (const prop of catalog.props) {
    propIds.add(prop.id.toLowerCase());
    propIds.add(prop.name.toLowerCase());
  }
  const audioIds = new Set<string>();
  for (const audio of catalog.audio) {
    audioIds.add(audio.id.toLowerCase());
    audioIds.add(audio.name.toLowerCase());
  }

  let checkedAssets =
    catalog.characters.length +
    catalog.environments.length +
    catalog.props.length +
    catalog.audio.length;
  let checkedScenes = 0;
  let checkedEvents = 0;

  // 1. Check manifest/script version
  checksRun.push('script-version');
  if (input.rawScript && typeof input.rawScript === 'object' && !Array.isArray(input.rawScript)) {
    const rec = input.rawScript as Record<string, unknown>;
    if (rec.version !== undefined && rec.version !== 1 && rec.version !== 2) {
      errors.push({
        severity: 'error',
        code: 'UNSUPPORTED_SCRIPT_VERSION',
        message: `Unsupported script version "${String(rec.version)}". Supported versions: 1, 2.`,
        path: 'version',
      });
    }
    if (rec.assets && typeof rec.assets === 'object' && !Array.isArray(rec.assets)) {
      checksRun.push('script-asset-references');
      const assetsRec = rec.assets as Record<string, unknown>;
      if (Array.isArray(assetsRec.characters)) {
        for (const rawId of assetsRec.characters) {
          if (typeof rawId === 'string' && !charLookup.validIds.has(rawId.toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'MISSING_CHARACTER_ASSET',
              message: `Referenced character "${rawId}" does not exist in this workspace.`,
              path: 'assets.characters',
            });
          }
        }
      }
      if (typeof assetsRec.environment === 'string' && assetsRec.environment.trim()) {
        if (!envIds.has(assetsRec.environment.toLowerCase())) {
          errors.push({
            severity: 'error',
            code: 'MISSING_ENVIRONMENT_ASSET',
            message: `Referenced environment "${assetsRec.environment}" does not exist in this workspace.`,
            path: 'assets.environment',
          });
        }
      }
      if (Array.isArray(assetsRec.props)) {
        for (const rawId of assetsRec.props) {
          if (typeof rawId === 'string' && !propIds.has(rawId.toLowerCase())) {
            warnings.push({
              severity: 'warning',
              code: 'MISSING_PROP_ASSET',
              message: `Referenced prop "${rawId}" is not loaded in this workspace.`,
              path: 'assets.props',
            });
          }
        }
      }
      if (Array.isArray(assetsRec.audio)) {
        for (const rawId of assetsRec.audio) {
          if (typeof rawId === 'string' && !audioIds.has(rawId.toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'MISSING_AUDIO_ASSET',
              message: `Referenced audio "${rawId}" does not exist in this workspace.`,
              path: 'assets.audio',
            });
          }
        }
      }
    }
  } else if (input.rawScript !== undefined) {
    errors.push({
      severity: 'error',
      code: 'INVALID_SCRIPT_ROOT',
      message: 'Production script root must be a JSON object.',
      path: '$',
    });
  }

  // 2. Check manifest integrity if present
  if (manifest) {
    checksRun.push('manifest-integrity');
    if (manifest.format !== 'cinematic-studio-production') {
      errors.push({
        severity: 'error',
        code: 'INVALID_MANIFEST_FORMAT',
        message: `Unexpected manifest format "${String(manifest.format)}". Expected "cinematic-studio-production".`,
        path: 'manifest.format',
      });
    }
    const mv = manifest.schemaVersion as number;
    if (mv !== 1 && mv !== 2) {
      errors.push({
        severity: 'error',
        code: 'UNSUPPORTED_MANIFEST_VERSION',
        message: `Unsupported manifest schemaVersion "${String(manifest.schemaVersion)}".`,
        path: 'manifest.schemaVersion',
      });
    }
    checkedAssets =
      checkedAssets ||
      manifest.assets.characters.length +
        manifest.assets.environments.length +
        manifest.assets.props.length +
        manifest.assets.audio.length;
  } else {
    skippedChecks.push('manifest-integrity');
  }

  // 3. Extract scenes array from either parsed `scenes` or `rawScript`
  let scenesToCheck: Array<Record<string, unknown>> = [];
  if (input.scenes) {
    scenesToCheck = input.scenes as unknown as Array<Record<string, unknown>>;
  } else if (
    input.rawScript &&
    typeof input.rawScript === 'object' &&
    Array.isArray((input.rawScript as Record<string, unknown>).scenes)
  ) {
    scenesToCheck = (input.rawScript as Record<string, unknown>).scenes as Array<
      Record<string, unknown>
    >;
  } else if (!input.allowEmptyScenes) {
    errors.push({
      severity: 'error',
      code: 'MISSING_SCENES',
      message: 'Production script is missing a "scenes" array.',
      path: 'scenes',
    });
    return {
      status: 'invalid',
      errors,
      warnings,
      checkedAssets,
      checkedScenes: 0,
      checkedEvents: 0,
      checksRun,
      skippedChecks: [...skippedChecks, 'scene-validation', 'event-validation'],
    };
  }

  if (scenesToCheck.length === 0 && !input.allowEmptyScenes) {
    errors.push({
      severity: 'error',
      code: 'EMPTY_SCENES',
      message: 'Production script must contain at least one scene.',
      path: 'scenes',
    });
  }

  checksRun.push('scene-uniqueness', 'event-validation', 'asset-cross-references');

  const seenSceneIds = new Set<string>();

  for (let sIdx = 0; sIdx < scenesToCheck.length; sIdx += 1) {
    const scene = scenesToCheck[sIdx];
    const scenePath = `scenes[${sIdx}]`;
    checkedScenes += 1;

    if (!scene || typeof scene !== 'object') {
      errors.push({
        severity: 'error',
        code: 'INVALID_SCENE',
        message: `Scene at index ${sIdx} must be an object.`,
        path: scenePath,
      });
      continue;
    }

    const sceneIdRaw =
      typeof scene.sceneId === 'string'
        ? scene.sceneId
        : typeof scene.id === 'string'
          ? scene.id
          : '';
    if (!sceneIdRaw.trim()) {
      errors.push({
        severity: 'error',
        code: 'MISSING_SCENE_ID',
        message: `Scene at index ${sIdx} is missing a sceneId/id.`,
        path: `${scenePath}.sceneId`,
      });
    } else if (seenSceneIds.has(sceneIdRaw.toLowerCase())) {
      errors.push({
        severity: 'error',
        code: 'DUPLICATE_SCENE_ID',
        message: `Duplicate sceneId "${sceneIdRaw}". Scene IDs must be unique.`,
        path: `${scenePath}.sceneId`,
      });
    } else {
      seenSceneIds.add(sceneIdRaw.toLowerCase());
    }

    const duration = typeof scene.duration === 'number' ? scene.duration : NaN;
    if (!Number.isFinite(duration) || duration <= 0) {
      errors.push({
        severity: 'error',
        code: 'INVALID_SCENE_DURATION',
        message: `Scene "${sceneIdRaw || sIdx}" must have a positive numeric duration.`,
        path: `${scenePath}.duration`,
      });
    }

    if (typeof scene.environment === 'string' && scene.environment.trim()) {
      if (!envIds.has(scene.environment.toLowerCase())) {
        errors.push({
          severity: 'error',
          code: 'MISSING_ENVIRONMENT_REF',
          message: `Scene "${sceneIdRaw || sIdx}" references unknown environment "${scene.environment}".`,
          path: `${scenePath}.environment`,
        });
      }
    }

    const events = Array.isArray(scene.events) ? scene.events : null;
    if (!events) {
      errors.push({
        severity: 'error',
        code: 'MISSING_EVENTS_ARRAY',
        message: `Scene "${sceneIdRaw || sIdx}" is missing an "events" array.`,
        path: `${scenePath}.events`,
      });
      continue;
    }

    // First pass: collect event IDs for dependency validation
    const sceneEventIds = new Set<string>();
    for (let eIdx = 0; eIdx < events.length; eIdx += 1) {
      const ev = events[eIdx] as Record<string, unknown> | undefined;
      if (ev && typeof ev.id === 'string') {
        const trimmed = ev.id.trim();
        if (!trimmed) {
          errors.push({
            severity: 'error',
            code: 'EMPTY_EVENT_ID',
            message: `Event at ${scenePath}.events[${eIdx}] has an empty id.`,
            path: `${scenePath}.events[${eIdx}].id`,
          });
        } else if (sceneEventIds.has(trimmed)) {
          errors.push({
            severity: 'error',
            code: 'DUPLICATE_EVENT_ID',
            message: `Duplicate event id "${trimmed}" in scene "${sceneIdRaw || sIdx}".`,
            path: `${scenePath}.events[${eIdx}].id`,
          });
        } else {
          sceneEventIds.add(trimmed);
        }
      }
    }

    // Second pass: validate each event
    for (let eIdx = 0; eIdx < events.length; eIdx += 1) {
      const ev = events[eIdx] as Record<string, unknown> | undefined;
      const evPath = `${scenePath}.events[${eIdx}]`;
      checkedEvents += 1;

      if (!ev || typeof ev !== 'object') {
        errors.push({
          severity: 'error',
          code: 'INVALID_EVENT',
          message: `Event at ${evPath} must be an object.`,
          path: evPath,
        });
        continue;
      }

      const evType = typeof ev.type === 'string' ? ev.type : '';
      if (!VALID_EVENT_TYPES.has(evType)) {
        errors.push({
          severity: 'error',
          code: 'INVALID_EVENT_TYPE',
          message: `Unsupported event type "${evType}" at ${evPath}.`,
          path: `${evPath}.type`,
        });
      }

      const evTime = typeof ev.time === 'number' ? ev.time : NaN;
      if (!Number.isFinite(evTime) || evTime < 0) {
        errors.push({
          severity: 'error',
          code: 'INVALID_EVENT_TIME',
          message: `Event time must be a number >= 0 at ${evPath}.`,
          path: `${evPath}.time`,
        });
      } else if (Number.isFinite(duration) && duration > 0 && evTime > duration) {
        errors.push({
          severity: 'error',
          code: 'EVENT_OUT_OF_BOUNDS',
          message: `Event time ${evTime}s exceeds scene duration ${duration}s at ${evPath}.`,
          path: `${evPath}.time`,
        });
      }

      if (typeof ev.dependsOn === 'string' && ev.dependsOn.trim()) {
        if (!sceneEventIds.has(ev.dependsOn.trim())) {
          errors.push({
            severity: 'error',
            code: 'MISSING_DEPENDENCY',
            message: `Event dependsOn "${ev.dependsOn}" does not match any event id in scene "${sceneIdRaw || sIdx}".`,
            path: `${evPath}.dependsOn`,
          });
        } else if (typeof ev.id === 'string' && ev.dependsOn.trim() === ev.id.trim()) {
          errors.push({
            severity: 'error',
            code: 'SELF_DEPENDENCY',
            message: `Event "${ev.id}" cannot depend on itself.`,
            path: `${evPath}.dependsOn`,
          });
        }
      }

      const charId = typeof ev.characterId === 'string' ? ev.characterId.trim() : '';
      if (charId && !charLookup.validIds.has(charId.toLowerCase())) {
        errors.push({
          severity: 'error',
          code: 'UNKNOWN_CHARACTER_ID',
          message: `Event references unknown characterId "${charId}".`,
          path: `${evPath}.characterId`,
        });
      }

      if (
        (evType === 'expression' ||
          evType === 'gesture' ||
          evType === 'lipSync' ||
          evType === 'performance' ||
          evType === 'clearExpression' ||
          evType === 'clearGesture') &&
        !charId &&
        charLookup.validIds.size === 0
      ) {
        warnings.push({
          severity: 'warning',
          code: 'NO_CHARACTER_FOR_PERFORMANCE',
          message: `Performance event "${evType}" has no characterId and no characters are loaded.`,
          path: evPath,
        });
      }

      if (evType === 'character') {
        if (typeof ev.animation === 'string' && ev.animation.trim()) {
          const lookupKey = (charId || Array.from(charLookup.clipsByCharKey.keys())[0] || '').toLowerCase();
          const clips = charLookup.clipsByCharKey.get(lookupKey);
          if (clips && !clips.has(ev.animation.trim().toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'UNKNOWN_ANIMATION_CLIP',
              message: `Animation clip "${ev.animation}" does not exist on character "${charId || lookupKey}".`,
              path: `${evPath}.animation`,
            });
          }
        }
        if (typeof ev.targetCharacter === 'string' && ev.targetCharacter.trim()) {
          if (!charLookup.validIds.has(ev.targetCharacter.trim().toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'UNKNOWN_TARGET_CHARACTER',
              message: `targetCharacter "${ev.targetCharacter}" does not exist.`,
              path: `${evPath}.targetCharacter`,
            });
          }
        }
      }

      if (evType === 'camera') {
        if (typeof ev.target === 'string' && ev.target.trim()) {
          if (!charLookup.validIds.has(ev.target.trim().toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'UNKNOWN_CAMERA_TARGET',
              message: `Camera target "${ev.target}" does not match any loaded character.`,
              path: `${evPath}.target`,
            });
          }
        }
        if (typeof ev.targetCharacterId === 'string' && ev.targetCharacterId.trim()) {
          if (!charLookup.validIds.has(ev.targetCharacterId.trim().toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'UNKNOWN_CAMERA_TARGET',
              message: `Camera targetCharacterId "${ev.targetCharacterId}" does not match any loaded character.`,
              path: `${evPath}.targetCharacterId`,
            });
          }
        }
      }

      if (evType === 'audio') {
        const trackRef =
          typeof ev.trackId === 'string'
            ? ev.trackId
            : typeof ev.audioId === 'string'
              ? ev.audioId
              : '';
        if (trackRef.trim() && !audioIds.has(trackRef.trim().toLowerCase())) {
          errors.push({
            severity: 'error',
            code: 'UNKNOWN_AUDIO_TRACK',
            message: `Audio event references missing audio track "${trackRef}".`,
            path: `${evPath}.trackId`,
          });
        }
      }

      if (evType === 'dialogue') {
        if (typeof ev.audioId === 'string' && ev.audioId.trim()) {
          if (!audioIds.has(ev.audioId.trim().toLowerCase())) {
            errors.push({
              severity: 'error',
              code: 'UNKNOWN_DIALOGUE_AUDIO',
              message: `Dialogue event references missing audioId "${ev.audioId}".`,
              path: `${evPath}.audioId`,
            });
          }
        }
        if (Array.isArray(ev.visemes)) {
          for (let vIdx = 0; vIdx < ev.visemes.length; vIdx += 1) {
            const vk = ev.visemes[vIdx] as Record<string, unknown> | undefined;
            if (vk && typeof vk.viseme === 'string' && !VALID_VISEMES.has(vk.viseme)) {
              errors.push({
                severity: 'error',
                code: 'INVALID_VISEME',
                message: `Unsupported viseme "${vk.viseme}" at ${evPath}.visemes[${vIdx}].`,
                path: `${evPath}.visemes[${vIdx}].viseme`,
              });
            }
          }
        }
      }

      if (evType === 'expression' && typeof ev.expression === 'string') {
        if (!VALID_EXPRESSIONS.has(ev.expression)) {
          errors.push({
            severity: 'error',
            code: 'INVALID_EXPRESSION',
            message: `Unsupported expression "${ev.expression}" at ${evPath}.expression.`,
            path: `${evPath}.expression`,
          });
        }
      }

      if (evType === 'gesture' && typeof ev.gesture === 'string') {
        if (!VALID_GESTURES.has(ev.gesture)) {
          errors.push({
            severity: 'error',
            code: 'INVALID_GESTURE',
            message: `Unsupported gesture "${ev.gesture}" at ${evPath}.gesture.`,
            path: `${evPath}.gesture`,
          });
        } else if (charId) {
          const unavail = charLookup.unavailableGesturesByCharKey.get(charId.toLowerCase());
          if (unavail?.has(ev.gesture.toLowerCase())) {
            warnings.push({
              severity: 'warning',
              code: 'GESTURE_UNAVAILABLE_ON_MODEL',
              message: `Gesture "${ev.gesture}" has no clip or procedural fallback on "${charId}".`,
              path: `${evPath}.gesture`,
            });
          }
        }
      }
    }
  }

  const requiredChecksMissing =
    !checksRun.includes('script-version') ||
    !checksRun.includes('scene-uniqueness') ||
    !checksRun.includes('event-validation');

  const status: ProductionValidationResult['status'] =
    errors.length > 0 ? 'invalid' : requiredChecksMissing ? 'incomplete' : 'valid';

  return {
    status,
    errors,
    warnings,
    checkedAssets,
    checkedScenes,
    checkedEvents,
    checksRun,
    skippedChecks,
  };
}
