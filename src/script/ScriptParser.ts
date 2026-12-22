import { normalizeExpressionType } from '../performance/facialExpressions';
import { normalizeGestureType } from '../performance/gestureLibrary';
import { normalizeVisemeType } from '../performance/lipSyncEngine';
import type {
  CameraKeyframe,
  CameraPresetId,
  CameraTransitionMode,
  LightingPresetId,
  SceneAudioEvent,
  SceneCameraEvent,
  SceneCameraSetup,
  SceneCharacterEvent,
  SceneCharacterInitialState,
  SceneClearExpressionEvent,
  SceneClearGestureEvent,
  SceneDialogueEvent,
  SceneEvent,
  SceneExpressionEvent,
  SceneGestureEvent,
  SceneLightingEvent,
  SceneLipSyncEvent,
  ScenePerformanceEvent,
  SceneScript,
  SceneTransitionEvent,
  ScriptDiagnostic,
  VisemeKeyframe,
} from '../types/studio';

const VALID_CAMERA_PRESETS = new Set<CameraPresetId>([
  'establishing',
  'wide',
  'medium',
  'closeup',
  'extreme-closeup',
  'front',
  'side',
  'back-tracking',
  'front-tracking',
  'orbit',
  'low',
  'high',
]);

const CAMERA_ALIASES: Record<string, CameraPresetId> = {
  est: 'establishing',
  'wide-shot': 'wide',
  'medium-shot': 'medium',
  med: 'medium',
  'close-up': 'closeup',
  cu: 'closeup',
  'extreme-close-up': 'extreme-closeup',
  ecu: 'extreme-closeup',
  'front-shot': 'front',
  'side-shot': 'side',
  tracking: 'back-tracking',
  'back-track': 'back-tracking',
  backtrack: 'back-tracking',
  'front-track': 'front-tracking',
  fronttrack: 'front-tracking',
  'orbit-shot': 'orbit',
  'low-angle': 'low',
  'high-angle': 'high',
};

const VALID_LIGHTING_PRESETS = new Set<LightingPresetId>([
  'studio-warm',
  'cool-noir',
  'high-key',
  'sunset-rim',
]);

const VALID_CHARACTER_ACTIONS = new Set([
  'moveto',
  'idle',
  'walk',
  'run',
  'stop',
  'play',
  'rotate',
  'reset',
  'talk',
  'interact',
  'lookat',
  'show',
  'hide',
  'speed',
]);

const VALID_TRANSITION_TYPES = new Set(['cut', 'fade', 'dissolve']);

export const DEFAULT_SCENE_SCRIPTS: SceneScript[] = [
  {
    sceneId: 'scene-01',
    name: 'Scene 01 — Soundstage Arrival',
    duration: 8,
    transitionDuration: 0.45,
    transitionType: 'fade',
    events: [
      { time: 0, type: 'lighting', action: 'studio-warm' },
      { time: 0, type: 'camera', action: 'establishing', transition: 'cut' },
      { time: 0.4, type: 'character', action: 'moveTo', target: [0, 0, 2.2], animation: 'Walk', duration: 3.2 },
      { time: 1.6, type: 'camera', action: 'back-tracking', transition: 'smooth', duration: 0.8 },
      { time: 4.0, type: 'character', action: 'idle' },
      { time: 4.3, type: 'camera', action: 'front', transition: 'smooth', duration: 0.7 },
      { time: 5.0, type: 'character', action: 'play', animation: 'Wave', duration: 2.2 },
    ],
  },
  {
    sceneId: 'scene-02',
    name: 'Scene 02 — Close Inspection',
    duration: 6,
    transitionDuration: 0.45,
    transitionType: 'fade',
    events: [
      { time: 0, type: 'lighting', action: 'sunset-rim' },
      { time: 0, type: 'camera', action: 'closeup', transition: 'cut' },
      { time: 1.8, type: 'camera', action: 'orbit', transition: 'smooth', duration: 0.9 },
      { time: 2.0, type: 'character', action: 'moveTo', target: [-1.8, 0, 0.2], animation: 'Walk', duration: 2.8 },
      { time: 4.8, type: 'character', action: 'idle' },
      { time: 4.9, type: 'camera', action: 'low', transition: 'smooth', duration: 0.6 },
    ],
  },
];

export function formatScenesJson(scenes: SceneScript[]): string {
  return JSON.stringify({ scenes }, null, 2);
}

export function normalizeCameraAction(raw: string): CameraPresetId | 'moveTo' | 'keyframes' | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, '-');
  if (key === 'moveto' || key === 'move-to') return 'moveTo';
  if (key === 'keyframes' || key === 'keyframe') return 'keyframes';
  if (VALID_CAMERA_PRESETS.has(key as CameraPresetId)) return key as CameraPresetId;
  return CAMERA_ALIASES[key] ?? null;
}

function isVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function parseVec3Obj(value: unknown): { x: number; y: number; z: number } | null {
  if (isVec3(value)) {
    return { x: value[0], y: value[1], z: value[2] };
  }
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as Record<string, unknown>).x === 'number' &&
    typeof (value as Record<string, unknown>).y === 'number' &&
    typeof (value as Record<string, unknown>).z === 'number'
  ) {
    const v = value as { x: number; y: number; z: number };
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
      return { x: v.x, y: v.y, z: v.z };
    }
  }
  return null;
}

function parseCameraKeyframes(raw: unknown): CameraKeyframe[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CameraKeyframe[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const time = typeof obj.time === 'number' && Number.isFinite(obj.time) && obj.time >= 0 ? obj.time : null;
    const position = parseVec3Obj(obj.position);
    const target = parseVec3Obj(obj.target) ?? { x: 0, y: 0.92, z: 0 };
    if (time === null || !position) return;
    const rotation = parseVec3Obj(obj.rotation) ?? undefined;
    const compositionOffset = parseVec3Obj(obj.compositionOffset) ?? undefined;
    const lookAtTarget =
      typeof obj.lookAtTarget === 'string' && obj.lookAtTarget.trim()
        ? obj.lookAtTarget.trim()
        : parseVec3Obj(obj.lookAtTarget) ?? undefined;
    out.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `kf-${idx + 1}`,
      time,
      duration:
        typeof obj.duration === 'number' && Number.isFinite(obj.duration) && obj.duration >= 0
          ? obj.duration
          : undefined,
      position,
      target,
      rotation,
      compositionOffset,
      lookAtTarget,
      fov:
        typeof obj.fov === 'number' && Number.isFinite(obj.fov)
          ? Math.max(18, Math.min(90, obj.fov))
          : 38,
      transition: obj.transition === 'cut' ? 'cut' : 'smooth',
    });
  });
  return out.length > 0 ? out : undefined;
}

function parseVisemeKeyframes(raw: unknown): VisemeKeyframe[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: VisemeKeyframe[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const time =
      typeof obj.time === 'number' && Number.isFinite(obj.time) && obj.time >= 0 ? obj.time : null;
    const viseme = normalizeVisemeType(typeof obj.viseme === 'string' ? obj.viseme : undefined);
    if (time === null || !viseme) continue;
    const weight =
      typeof obj.weight === 'number' && Number.isFinite(obj.weight)
        ? Math.max(0, Math.min(1, obj.weight))
        : undefined;
    out.push({ time, viseme, weight });
  }
  out.sort((a, b) => a.time - b.time);
  return out.length > 0 ? out : undefined;
}

export interface ParsedScriptResult {
  ok: boolean;
  scenes: SceneScript[];
  totalDuration: number;
  diagnostics: ScriptDiagnostic[];
}

export interface ParseScriptOptions {
  knownCharacterIds?: string[];
}

export function parseAndValidateScript(
  jsonText: string,
  opts?: ParseScriptOptions
): ParsedScriptResult {
  const diagnostics: ScriptDiagnostic[] = [];
  const knownCharSet =
    opts?.knownCharacterIds && opts.knownCharacterIds.length > 0
      ? new Set(opts.knownCharacterIds.map((c) => c.trim().toLowerCase()))
      : null;
  let parsed: unknown;

  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      scenes: [],
      totalDuration: 0,
      diagnostics: [
        {
          level: 'error',
          message: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.',
        },
      ],
    };
  }

  let rawScenes: unknown[];
  if (Array.isArray(parsed)) {
    rawScenes = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { scenes?: unknown }).scenes)) {
    rawScenes = (parsed as { scenes: unknown[] }).scenes;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { events?: unknown }).events)) {
    rawScenes = [parsed];
  } else {
    return {
      ok: false,
      scenes: [],
      totalDuration: 0,
      diagnostics: [
        {
          level: 'error',
          message: 'Root JSON must be a scene object ({ sceneId?, name, duration, events }), an array of scenes, or { scenes: [...] }.',
        },
      ],
    };
  }

  if (rawScenes.length === 0) {
    return {
      ok: false,
      scenes: [],
      totalDuration: 0,
      diagnostics: [{ level: 'error', message: 'At least one scene is required.' }],
    };
  }

  const scenes: SceneScript[] = [];

  rawScenes.forEach((rawScene, sceneIndex) => {
    if (!rawScene || typeof rawScene !== 'object') {
      diagnostics.push({
        level: 'error',
        sceneIndex,
        message: `Scene ${sceneIndex + 1} must be an object.`,
      });
      return;
    }

    const s = rawScene as Record<string, unknown>;
    const sceneId =
      typeof s.sceneId === 'string' && s.sceneId.trim().length > 0
        ? s.sceneId.trim()
        : `scene-${String(sceneIndex + 1).padStart(2, '0')}`;
    const name =
      typeof s.name === 'string' && s.name.trim().length > 0
        ? s.name.trim()
        : typeof s.sceneId === 'string' && s.sceneId.trim().length > 0
          ? s.sceneId.trim()
          : `Scene ${String(sceneIndex + 1).padStart(2, '0')}`;

    const rawDuration =
      typeof s.duration === 'number' && Number.isFinite(s.duration) ? s.duration : 0;
    let duration = rawDuration;
    if (duration <= 0 && Array.isArray(s.events) && s.events.length > 0 && s.version === 2) {
      let maxEnd = 4;
      for (const rawEv of s.events) {
        if (!rawEv || typeof rawEv !== 'object') continue;
        const r = rawEv as Record<string, unknown>;
        const t = typeof r.time === 'number' && Number.isFinite(r.time) ? r.time : 0;
        const d = typeof r.duration === 'number' && Number.isFinite(r.duration) ? r.duration : 3;
        maxEnd = Math.max(maxEnd, t + d);
      }
      duration = Math.ceil(maxEnd + 1);
    }
    if (duration <= 0) {
      diagnostics.push({
        level: 'error',
        sceneIndex,
        message: `${name}: duration must be a positive number (seconds).`,
      });
      return;
    }

    const transitionDuration =
      typeof s.transitionDuration === 'number' && Number.isFinite(s.transitionDuration)
        ? Math.max(0, Math.min(2, s.transitionDuration))
        : 0.4;
    const transitionType =
      typeof s.transitionType === 'string' && VALID_TRANSITION_TYPES.has(s.transitionType)
        ? (s.transitionType as 'cut' | 'fade' | 'dissolve')
        : undefined;

    if (!Array.isArray(s.events)) {
      diagnostics.push({
        level: 'error',
        sceneIndex,
        message: `${name}: events must be an array.`,
      });
      return;
    }

    const validEvents: Array<{ event: SceneEvent; order: number }> = [];

    s.events.forEach((rawEvt, eventIndex) => {
      if (!rawEvt || typeof rawEvt !== 'object') {
        diagnostics.push({
          level: 'error',
          sceneIndex,
          eventIndex,
          message: `${name} event #${eventIndex + 1}: must be an object.`,
        });
        return;
      }

      const ev = rawEvt as Record<string, unknown>;
      const time = typeof ev.time === 'number' && Number.isFinite(ev.time) ? ev.time : NaN;
      if (!Number.isFinite(time) || time < 0) {
        diagnostics.push({
          level: 'error',
          sceneIndex,
          eventIndex,
          message: `${name} event #${eventIndex + 1}: time must be a number >= 0.`,
        });
        return;
      }

      if (time > duration) {
        diagnostics.push({
          level: 'warning',
          sceneIndex,
          eventIndex,
          message: `${name} event #${eventIndex + 1}: time (${time}s) exceeds scene duration (${duration}s) and will not trigger.`,
        });
      }

      const id = typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim() : undefined;
      const dependsOn = typeof ev.dependsOn === 'string' && ev.dependsOn.trim() ? ev.dependsOn.trim() : undefined;
      const evDuration =
        typeof ev.duration === 'number' && Number.isFinite(ev.duration) && ev.duration >= 0
          ? ev.duration
          : undefined;

      if (ev.type === 'camera') {
        const actionRaw = typeof ev.action === 'string' ? ev.action : '';
        const normalized = normalizeCameraAction(actionRaw);
        if (!normalized) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: unknown camera action "${actionRaw}".`,
          });
          return;
        }
        const transition: CameraTransitionMode | undefined =
          ev.transition === 'cut' || ev.transition === 'smooth' ? ev.transition : undefined;
        const camEvent: SceneCameraEvent = {
          id,
          dependsOn,
          time,
          type: 'camera',
          action: normalized,
          duration: evDuration,
          transition,
          fov: typeof ev.fov === 'number' && Number.isFinite(ev.fov) ? Math.max(18, Math.min(90, ev.fov)) : undefined,
          targetCharacterId:
            typeof ev.targetCharacterId === 'string' && ev.targetCharacterId.trim()
              ? ev.targetCharacterId.trim()
              : undefined,
          keyframes: parseCameraKeyframes(ev.keyframes),
        };
        if (isVec3(ev.rotation)) {
          camEvent.rotation = ev.rotation;
        }
        if (isVec3(ev.compositionOffset)) {
          camEvent.compositionOffset = ev.compositionOffset;
        }
        if (isVec3(ev.target)) {
          camEvent.target = ev.target;
        } else if (typeof ev.target === 'string' && ev.target.trim()) {
          camEvent.target = ev.target.trim();
          if (ev.target.trim() !== 'character' && !camEvent.targetCharacterId) {
            camEvent.targetCharacterId = ev.target.trim();
          }
        }
        if (isVec3(ev.position)) {
          camEvent.position = ev.position;
        } else if (normalized === 'moveTo') {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: camera moveTo requires position: [x, y, z].`,
          });
          return;
        }
        if (normalized === 'keyframes' && (!camEvent.keyframes || camEvent.keyframes.length === 0)) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: camera keyframes requires a non-empty keyframes array.`,
          });
          return;
        }
        validEvents.push({ event: camEvent, order: eventIndex });
      } else if (ev.type === 'character') {
        const actionRaw = typeof ev.action === 'string' ? ev.action.trim() : '';
        const actionLower = actionRaw.toLowerCase();
        if (!VALID_CHARACTER_ACTIONS.has(actionLower)) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: unknown character action "${actionRaw}".`,
          });
          return;
        }
        const canonicalAction =
          actionLower === 'moveto'
            ? 'moveTo'
            : actionLower === 'lookat'
              ? 'lookAt'
              : actionLower;
        const charEvent: SceneCharacterEvent = {
          id,
          dependsOn,
          time,
          type: 'character',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          targetCharacter:
            typeof ev.targetCharacter === 'string' && ev.targetCharacter.trim()
              ? ev.targetCharacter.trim()
              : undefined,
          action: canonicalAction,
          duration: evDuration,
          animation: typeof ev.animation === 'string' ? ev.animation.trim() : undefined,
          rotationY:
            typeof ev.rotationY === 'number' && Number.isFinite(ev.rotationY)
              ? ev.rotationY
              : undefined,
          speed:
            typeof ev.speed === 'number' && Number.isFinite(ev.speed)
              ? Math.max(0.1, Math.min(4, ev.speed))
              : undefined,
          visible: typeof ev.visible === 'boolean' ? ev.visible : undefined,
        };
        if (isVec3(ev.target)) {
          charEvent.target = ev.target;
        } else if (charEvent.action === 'moveTo') {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: character moveTo requires target: [x, y, z].`,
          });
          return;
        }
        validEvents.push({ event: charEvent, order: eventIndex });
      } else if (ev.type === 'lighting') {
        const preset = typeof ev.action === 'string' ? (ev.action.trim() as LightingPresetId) : null;
        if (!preset || !VALID_LIGHTING_PRESETS.has(preset)) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: lighting action must be one of studio-warm, cool-noir, high-key, sunset-rim.`,
          });
          return;
        }
        const lightEvent: SceneLightingEvent = {
          id,
          dependsOn,
          time,
          type: 'lighting',
          action: preset,
          duration: evDuration,
          exposure:
            typeof ev.exposure === 'number' && Number.isFinite(ev.exposure)
              ? Math.max(0.4, Math.min(2.2, ev.exposure))
              : undefined,
          keyIntensity:
            typeof ev.keyIntensity === 'number' && Number.isFinite(ev.keyIntensity)
              ? Math.max(0, Math.min(6, ev.keyIntensity))
              : undefined,
        };
        validEvents.push({ event: lightEvent, order: eventIndex });
      } else if (ev.type === 'audio') {
        const action = ev.action === 'stop' ? 'stop' : ev.action === 'play' ? 'play' : null;
        const trackId = typeof ev.trackId === 'string' ? ev.trackId.trim() : '';
        if (!action || !trackId) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: audio event requires action ("play" | "stop") and trackId.`,
          });
          return;
        }
        const audioEvent: SceneAudioEvent = {
          id,
          dependsOn,
          time,
          type: 'audio',
          action,
          trackId,
          duration: evDuration,
          volume:
            typeof ev.volume === 'number' && Number.isFinite(ev.volume)
              ? Math.max(0, Math.min(1, ev.volume))
              : undefined,
          offset:
            typeof ev.offset === 'number' && Number.isFinite(ev.offset) && ev.offset >= 0
              ? ev.offset
              : undefined,
        };
        validEvents.push({ event: audioEvent, order: eventIndex });
      } else if (ev.type === 'dialogue') {
        const text = typeof ev.text === 'string' ? ev.text.trim() : '';
        if (!text) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: dialogue event requires non-empty text.`,
          });
          return;
        }
        const audioIdRaw =
          typeof ev.audioId === 'string' && ev.audioId.trim()
            ? ev.audioId.trim()
            : typeof ev.audioTrackId === 'string' && ev.audioTrackId.trim()
              ? ev.audioTrackId.trim()
              : undefined;
        const emotion =
          typeof ev.emotion === 'string' ? normalizeExpressionType(ev.emotion) ?? undefined : undefined;
        const gesture =
          typeof ev.gesture === 'string' ? normalizeGestureType(ev.gesture) ?? undefined : undefined;
        const dlgEvent: SceneDialogueEvent = {
          id,
          dependsOn,
          time,
          type: 'dialogue',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          speaker:
            typeof ev.speaker === 'string' && ev.speaker.trim()
              ? ev.speaker.trim()
              : undefined,
          text,
          duration: evDuration ?? 3,
          audioTrackId: audioIdRaw,
          audioId: audioIdRaw,
          volume:
            typeof ev.volume === 'number' && Number.isFinite(ev.volume)
              ? Math.max(0, Math.min(1, ev.volume))
              : undefined,
          lipSync: typeof ev.lipSync === 'boolean' ? ev.lipSync : true,
          emotion,
          emotionIntensity:
            typeof ev.emotionIntensity === 'number' && Number.isFinite(ev.emotionIntensity)
              ? Math.max(0, Math.min(1, ev.emotionIntensity))
              : undefined,
          gesture,
          visemes: parseVisemeKeyframes(ev.visemes),
        };
        validEvents.push({ event: dlgEvent, order: eventIndex });
      } else if (ev.type === 'expression') {
        const expr = normalizeExpressionType(
          typeof ev.expression === 'string' ? ev.expression : undefined
        );
        if (!expr) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: unknown expression "${String(ev.expression ?? '')}".`,
          });
          return;
        }
        const exprEvent: SceneExpressionEvent = {
          id,
          dependsOn,
          time,
          type: 'expression',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          expression: expr,
          intensity:
            typeof ev.intensity === 'number' && Number.isFinite(ev.intensity)
              ? Math.max(0, Math.min(1, ev.intensity))
              : 0.85,
          duration: evDuration,
          transitionDuration:
            typeof ev.transitionDuration === 'number' && Number.isFinite(ev.transitionDuration)
              ? Math.max(0.05, Math.min(3, ev.transitionDuration))
              : undefined,
        };
        validEvents.push({ event: exprEvent, order: eventIndex });
      } else if (ev.type === 'gesture') {
        const gesture = normalizeGestureType(
          typeof ev.gesture === 'string' ? ev.gesture : undefined
        );
        if (!gesture) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: unknown gesture "${String(ev.gesture ?? '')}".`,
          });
          return;
        }
        const gEvent: SceneGestureEvent = {
          id,
          dependsOn,
          time,
          type: 'gesture',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          gesture,
          duration: evDuration,
          intensity:
            typeof ev.intensity === 'number' && Number.isFinite(ev.intensity)
              ? Math.max(0, Math.min(1, ev.intensity))
              : 0.85,
          speed:
            typeof ev.speed === 'number' && Number.isFinite(ev.speed)
              ? Math.max(0.25, Math.min(2.5, ev.speed))
              : 1,
          clipName:
            typeof ev.clipName === 'string' && ev.clipName.trim()
              ? ev.clipName.trim()
              : undefined,
        };
        validEvents.push({ event: gEvent, order: eventIndex });
      } else if (ev.type === 'lipSync') {
        const lsEvent: SceneLipSyncEvent = {
          id,
          dependsOn,
          time,
          type: 'lipSync',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          enabled: typeof ev.enabled === 'boolean' ? ev.enabled : true,
          intensity:
            typeof ev.intensity === 'number' && Number.isFinite(ev.intensity)
              ? Math.max(0, Math.min(1, ev.intensity))
              : undefined,
          duration: evDuration,
          audioId:
            typeof ev.audioId === 'string' && ev.audioId.trim() ? ev.audioId.trim() : undefined,
          text: typeof ev.text === 'string' && ev.text.trim() ? ev.text.trim() : undefined,
          visemes: parseVisemeKeyframes(ev.visemes),
        };
        validEvents.push({ event: lsEvent, order: eventIndex });
      } else if (ev.type === 'performance') {
        const emoObj =
          ev.emotion && typeof ev.emotion === 'object'
            ? (ev.emotion as Record<string, unknown>)
            : null;
        const emoType = emoObj
          ? normalizeExpressionType(typeof emoObj.type === 'string' ? emoObj.type : undefined)
          : null;
        const gestObj =
          ev.gesture && typeof ev.gesture === 'object'
            ? (ev.gesture as Record<string, unknown>)
            : null;
        const gestType = gestObj
          ? normalizeGestureType(typeof gestObj.type === 'string' ? gestObj.type : undefined)
          : null;
        const dlgObj =
          ev.dialogue && typeof ev.dialogue === 'object'
            ? (ev.dialogue as Record<string, unknown>)
            : null;

        const perfEvent: ScenePerformanceEvent = {
          id,
          dependsOn,
          time,
          type: 'performance',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          duration: evDuration,
          emotion: emoType
            ? {
                type: emoType,
                intensity:
                  typeof emoObj?.intensity === 'number' && Number.isFinite(emoObj.intensity)
                    ? Math.max(0, Math.min(1, emoObj.intensity))
                    : 0.8,
                transitionDuration:
                  typeof emoObj?.transitionDuration === 'number' &&
                  Number.isFinite(emoObj.transitionDuration)
                    ? Math.max(0.05, emoObj.transitionDuration)
                    : undefined,
              }
            : undefined,
          gesture: gestType
            ? {
                type: gestType,
                intensity:
                  typeof gestObj?.intensity === 'number' && Number.isFinite(gestObj.intensity)
                    ? Math.max(0, Math.min(1, gestObj.intensity))
                    : 0.8,
                speed:
                  typeof gestObj?.speed === 'number' && Number.isFinite(gestObj.speed)
                    ? Math.max(0.25, Math.min(2.5, gestObj.speed))
                    : undefined,
                duration:
                  typeof gestObj?.duration === 'number' && Number.isFinite(gestObj.duration)
                    ? Math.max(0.1, gestObj.duration)
                    : evDuration,
                clipName:
                  typeof gestObj?.clipName === 'string' && gestObj.clipName.trim()
                    ? gestObj.clipName.trim()
                    : undefined,
              }
            : undefined,
          dialogue:
            dlgObj && typeof dlgObj.text === 'string' && dlgObj.text.trim()
              ? {
                  text: dlgObj.text.trim(),
                  audioId:
                    typeof dlgObj.audioId === 'string' && dlgObj.audioId.trim()
                      ? dlgObj.audioId.trim()
                      : undefined,
                  lipSync: typeof dlgObj.lipSync === 'boolean' ? dlgObj.lipSync : true,
                  duration:
                    typeof dlgObj.duration === 'number' && Number.isFinite(dlgObj.duration)
                      ? Math.max(0.2, dlgObj.duration)
                      : evDuration,
                  visemes: parseVisemeKeyframes(dlgObj.visemes),
                }
              : undefined,
        };
        validEvents.push({ event: perfEvent, order: eventIndex });
      } else if (ev.type === 'clearExpression') {
        const ceEvent: SceneClearExpressionEvent = {
          id,
          dependsOn,
          time,
          type: 'clearExpression',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
          transitionDuration:
            typeof ev.transitionDuration === 'number' && Number.isFinite(ev.transitionDuration)
              ? Math.max(0.05, Math.min(3, ev.transitionDuration))
              : undefined,
        };
        validEvents.push({ event: ceEvent, order: eventIndex });
      } else if (ev.type === 'clearGesture') {
        const cgEvent: SceneClearGestureEvent = {
          id,
          dependsOn,
          time,
          type: 'clearGesture',
          characterId:
            typeof ev.characterId === 'string' && ev.characterId.trim()
              ? ev.characterId.trim()
              : undefined,
        };
        validEvents.push({ event: cgEvent, order: eventIndex });
      } else if (ev.type === 'transition') {
        const actionRaw = typeof ev.action === 'string' ? ev.action.trim().toLowerCase() : '';
        if (!VALID_TRANSITION_TYPES.has(actionRaw)) {
          diagnostics.push({
            level: 'error',
            sceneIndex,
            eventIndex,
            message: `${name} event #${eventIndex + 1}: transition action must be cut, fade, or dissolve.`,
          });
          return;
        }
        const trEvent: SceneTransitionEvent = {
          id,
          dependsOn,
          time,
          type: 'transition',
          action: actionRaw as 'cut' | 'fade' | 'dissolve',
          duration: evDuration ?? 0.45,
        };
        validEvents.push({ event: trEvent, order: eventIndex });
      } else {
        diagnostics.push({
          level: 'error',
          sceneIndex,
          eventIndex,
          message: `${name} event #${eventIndex + 1}: unsupported type "${String(ev.type)}".`,
        });
      }
    });

    // Deterministic chronological sort (stable by original order)
    validEvents.sort((a, b) => a.event.time - b.event.time || a.order - b.order);

    // Check dependsOn references and optional knownCharacterIds
    const knownEventIds = new Set(
      validEvents.map(({ event }) => event.id).filter((id): id is string => Boolean(id))
    );
    for (const { event } of validEvents) {
      if (event.dependsOn && !knownEventIds.has(event.dependsOn)) {
        diagnostics.push({
          level: 'warning',
          sceneIndex,
          message: `${name}: event dependency "${event.dependsOn}" does not match any event id in this scene.`,
        });
      }
      if (knownCharSet && 'characterId' in event && typeof event.characterId === 'string') {
        const cid = event.characterId.trim();
        if (cid && !knownCharSet.has(cid.toLowerCase())) {
          diagnostics.push({
            level: 'warning',
            sceneIndex,
            message: `${name}: event references characterId "${cid}" which is not currently spawned in the scene.`,
          });
        }
      }
    }

    // Conflict detection: simultaneous camera cuts, and overlapping moveTo PER characterId
    let lastCameraTime: number | null = null;
    const lastMoveEndByChar = new Map<string, number>();
    const resolvedEvents: SceneEvent[] = [];

    for (const { event } of validEvents) {
      if (event.type === 'camera') {
        if (lastCameraTime !== null && Math.abs(event.time - lastCameraTime) < 0.05) {
          diagnostics.push({
            level: 'warning',
            sceneIndex,
            message: `${name}: multiple camera events at ${event.time.toFixed(1)}s — later event takes priority.`,
          });
          resolvedEvents.pop();
        }
        lastCameraTime = event.time;
      } else if (event.type === 'character' && event.action === 'moveTo') {
        const charKey = (event.characterId ?? '__default__').toLowerCase();
        const prevEnd = lastMoveEndByChar.get(charKey) ?? -1;
        if (event.time < prevEnd - 0.05) {
          diagnostics.push({
            level: 'warning',
            sceneIndex,
            message: `${name}: character ${event.characterId ?? 'default'} moveTo at ${event.time.toFixed(1)}s overrides an earlier move ending at ${prevEnd.toFixed(1)}s.`,
          });
        }
        lastMoveEndByChar.set(charKey, event.time + (event.duration ?? 2.5));
      }
      resolvedEvents.push(event);
    }

    let initialPositions: Record<string, SceneCharacterInitialState> | undefined;
    if (s.initialPositions && typeof s.initialPositions === 'object') {
      initialPositions = {};
      for (const [cid, val] of Object.entries(s.initialPositions as Record<string, unknown>)) {
        if (!val || typeof val !== 'object') continue;
        const iv = val as Record<string, unknown>;
        if (!isVec3(iv.position)) continue;
        initialPositions[cid] = {
          position: iv.position,
          rotationYDeg: typeof iv.rotationYDeg === 'number' && Number.isFinite(iv.rotationYDeg) ? iv.rotationYDeg : undefined,
          scale: typeof iv.scale === 'number' && Number.isFinite(iv.scale) ? iv.scale : undefined,
          visible: typeof iv.visible === 'boolean' ? iv.visible : undefined,
          speed: typeof iv.speed === 'number' && Number.isFinite(iv.speed) ? iv.speed : undefined,
        };
      }
    }

    let cameraSetup: SceneCameraSetup | undefined;
    if (s.cameraSetup && typeof s.cameraSetup === 'object') {
      const cs = s.cameraSetup as Record<string, unknown>;
      const preset =
        typeof cs.preset === 'string' && VALID_CAMERA_PRESETS.has(cs.preset as CameraPresetId)
          ? (cs.preset as CameraPresetId)
          : undefined;
      cameraSetup = {
        preset,
        position: isVec3(cs.position) ? cs.position : undefined,
        target: isVec3(cs.target) || typeof cs.target === 'string' ? cs.target : undefined,
        targetCharacterId: typeof cs.targetCharacterId === 'string' ? cs.targetCharacterId : undefined,
        fov: typeof cs.fov === 'number' && Number.isFinite(cs.fov) ? cs.fov : undefined,
        keyframes: parseCameraKeyframes(cs.keyframes),
      };
    }

    scenes.push({
      sceneId,
      name,
      duration,
      transitionDuration,
      transitionType,
      environmentId: typeof s.environmentId === 'string' ? s.environmentId : null,
      characterIds: Array.isArray(s.characterIds)
        ? s.characterIds.filter((c): c is string => typeof c === 'string')
        : undefined,
      initialPositions,
      cameraSetup,
      audioRefs: Array.isArray(s.audioRefs)
        ? s.audioRefs.filter((r): r is string => typeof r === 'string')
        : undefined,
      events: resolvedEvents,
    });
  });

  const hasErrors = diagnostics.some((d) => d.level === 'error');
  const totalDuration = scenes.reduce((sum, s) => sum + s.duration, 0);

  return {
    ok: !hasErrors && scenes.length > 0,
    scenes: hasErrors ? [] : scenes,
    totalDuration: hasErrors ? 0 : totalDuration,
    diagnostics,
  };
}

export interface SceneTimeResolution {
  sceneIndex: number;
  scene: SceneScript;
  sceneStartTime: number;
  localTime: number;
  fadeAlpha: number;
}

export function resolveSceneAtTime(
  scenes: SceneScript[],
  globalTime: number
): SceneTimeResolution | null {
  if (scenes.length === 0) return null;
  const total = scenes.reduce((sum, s) => sum + s.duration, 0);
  const clamped = Math.max(0, Math.min(total, globalTime));

  let cursor = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    const sceneEnd = cursor + scene.duration;
    const isLast = i === scenes.length - 1;
    if (clamped < sceneEnd || isLast) {
      const localTime = Math.max(0, Math.min(scene.duration, clamped - cursor));
      const trType = scene.transitionType ?? 'fade';
      const fadeDur =
        trType === 'cut' ? 0 : Math.min(scene.duration * 0.25, scene.transitionDuration ?? 0.4);
      let fadeAlpha = 0;
      if (fadeDur > 0.05) {
        if (i > 0 && localTime < fadeDur) {
          fadeAlpha = 1 - localTime / fadeDur;
        } else if (!isLast && scene.duration - localTime < fadeDur) {
          fadeAlpha = 1 - (scene.duration - localTime) / fadeDur;
        }
      }
      return {
        sceneIndex: i,
        scene,
        sceneStartTime: cursor,
        localTime,
        fadeAlpha: Math.max(0, Math.min(1, fadeAlpha)),
      };
    }
    cursor = sceneEnd;
  }

  return null;
}

export function getSceneStartTime(scenes: SceneScript[], index: number): number {
  let cursor = 0;
  for (let i = 0; i < Math.min(index, scenes.length); i += 1) {
    cursor += scenes[i].duration;
  }
  return cursor;
}
