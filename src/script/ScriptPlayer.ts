import { stepLocomotion, DEFAULT_LOCOMOTION_CONFIG } from '../character/locomotionMath';
import { computeFacingAngleDeg } from '../character/characterMath';
import type { AudioCueOverride } from '../audio/audioSync';
import type {
  ActiveDialogueCaption,
  CameraKeyframe,
  CharacterInteractionMode,
  FacialExpressionType,
  GestureType,
  LocomotionConfig,
  LocomotionState,
  SceneCameraEvent,
  SceneEvent,
  SceneLightingEvent,
  SceneScript,
  ScriptDiagnostic,
  ScriptSnapshot,
  Vector3Tuple,
  VisemeKeyframe,
} from '../types/studio';
import {
  DEFAULT_SCENE_SCRIPTS,
  formatScenesJson,
  getSceneStartTime,
  parseAndValidateScript,
  resolveSceneAtTime,
} from './ScriptParser';

export interface ScriptExecutionCallbacks {
  onExecuteEvent: (event: SceneEvent, sceneIndex: number, isSeekCatchup: boolean) => void;
  onSceneChange?: (sceneIndex: number, scene: SceneScript) => void;
}

export interface DeterministicCharacterState {
  position: Vector3Tuple;
  rotationYDeg: number;
  moveTarget: Vector3Tuple | null;
  locomotionMode: LocomotionState;
  currentSpeed: number;
  remainingDistance: number;
  isMoving: boolean;
  clipName: string | null;
  clipTime: number;
  visible: boolean;
  speed: number;
  interactionTargetId: string | null;
  interactionMode: CharacterInteractionMode;
  expression: FacialExpressionType;
  expressionIntensity: number;
  expressionTransitionDuration: number;
  gesture: GestureType | null;
  gestureClip: string | null;
  gestureIntensity: number;
  gestureSpeed: number;
  gestureDuration: number;
  gestureElapsed: number;
  lipSyncEnabled: boolean;
  lipSyncIntensity: number;
  activeDialogueText: string | null;
  activeAudioId: string | null;
  dialogueDuration: number;
  dialogueElapsed: number;
  dialogueVisemes?: VisemeKeyframe[];
  hasExplicitTransform?: boolean;
}

export interface DeterministicScriptState {
  sceneIndex: number;
  localTime: number;
  fadeAlpha: number;
  environmentId: string | null;
  lightingEvent: SceneLightingEvent | null;
  cameraEvent: SceneCameraEvent | null;
  cameraElapsedSec: number;
  cameraKeyframes: CameraKeyframe[];
  activeCameraTargetCharacterId: string | null;
  activeDialogue: ActiveDialogueCaption | null;
  character: DeterministicCharacterState;
  characters: Record<string, DeterministicCharacterState>;
  audioCues: Map<string, AudioCueOverride>;
  lastEventLabel: string | null;
}

function createInitialCharacterState(): DeterministicCharacterState {
  return {
    position: { x: 0, y: 0, z: 0 },
    rotationYDeg: 0,
    moveTarget: null,
    locomotionMode: 'idle',
    currentSpeed: 0,
    remainingDistance: 0,
    isMoving: false,
    clipName: null,
    clipTime: 0,
    visible: true,
    speed: 1,
    interactionTargetId: null,
    interactionMode: 'none',
    expression: 'neutral',
    expressionIntensity: 0,
    expressionTransitionDuration: 0.35,
    gesture: null,
    gestureClip: null,
    gestureIntensity: 0.85,
    gestureSpeed: 1,
    gestureDuration: 0,
    gestureElapsed: 0,
    lipSyncEnabled: true,
    lipSyncIntensity: 0.9,
    activeDialogueText: null,
    activeAudioId: null,
    dialogueDuration: 0,
    dialogueElapsed: 0,
    hasExplicitTransform: false,
  };
}

function describeScriptEvent(event: SceneEvent): string {
  if (event.type === 'camera') {
    return event.targetCharacterId
      ? `Camera · ${event.action} (${event.targetCharacterId})`
      : `Camera · ${event.action}`;
  }
  if (event.type === 'character') {
    const who = event.characterId ? `${event.characterId} · ` : 'Character · ';
    return event.animation ? `${who}${event.animation}` : `${who}${event.action}`;
  }
  if (event.type === 'lighting') return `Lighting · ${event.action}`;
  if (event.type === 'dialogue') return `Dialogue · ${event.speaker ?? event.characterId ?? 'Actor'}`;
  if (event.type === 'expression') return `Expression · ${event.expression} (${event.characterId ?? 'actor'})`;
  if (event.type === 'gesture') return `Gesture · ${event.gesture} (${event.characterId ?? 'actor'})`;
  if (event.type === 'lipSync') return `Lip-Sync · ${event.enabled ? 'On' : 'Off'}`;
  if (event.type === 'performance') return `Performance · ${event.characterId ?? 'actor'}`;
  if (event.type === 'clearExpression') return `Clear Expression · ${event.characterId ?? 'actor'}`;
  if (event.type === 'clearGesture') return `Clear Gesture · ${event.characterId ?? 'actor'}`;
  if (event.type === 'transition') return `Transition · ${event.action}`;
  return `Audio · ${event.action} (${event.trackId})`;
}

const DEFAULT_CHAR_KEY = '__default__';

/**
 * Deterministically reconstructs lighting, camera, multi-character locomotion,
 * animation clip time, interactions, active dialogue, and audio cues at any
 * globalTime by replaying all script events chronologically from t = 0.
 */
export function resolveDeterministicScriptState(
  scenes: SceneScript[],
  globalTime: number,
  locomotionConfig: LocomotionConfig = DEFAULT_LOCOMOTION_CONFIG
): DeterministicScriptState | null {
  const res = resolveSceneAtTime(scenes, globalTime);
  if (!res) return null;

  const clampedGlobal = Math.max(0, globalTime);

  const events: Array<{ globalEventTime: number; event: SceneEvent; sceneIndex: number; order: number }> = [];
  let cursor = 0;
  let order = 0;
  for (let si = 0; si < scenes.length; si += 1) {
    const scene = scenes[si];
    for (const event of scene.events) {
      if (event.time > scene.duration) continue;
      const tGlobal = cursor + event.time;
      if (tGlobal <= clampedGlobal + 1e-6) {
        events.push({ globalEventTime: tGlobal, event, sceneIndex: si, order: order++ });
      }
    }
    cursor += scene.duration;
  }

  events.sort((a, b) => a.globalEventTime - b.globalEventTime || a.order - b.order);

  let lightingEvent: SceneLightingEvent | null = null;
  let cameraEvent: SceneCameraEvent | null = null;
  let cameraEventTime = 0;
  let cameraKeyframes: CameraKeyframe[] = res.scene.cameraSetup?.keyframes
    ? [...res.scene.cameraSetup.keyframes]
    : [];
  let activeCameraTargetCharacterId: string | null = res.scene.cameraSetup?.targetCharacterId ?? null;
  let activeDialogue: ActiveDialogueCaption | null = null;
  let activeDialogueEnd = -1;
  let lastEventLabel: string | null = null;
  const audioCues = new Map<string, AudioCueOverride>();
  const firedIds = new Set<string>();

  const charStates = new Map<string, DeterministicCharacterState>();
  const clipStartTimes = new Map<string, number>();
  const gestureStartTimes = new Map<string, number>();
  const dialogueStartTimes = new Map<string, number>();
  const expressionEndTimes = new Map<string, number>();

  const getChar = (rawId?: string): { key: string; state: DeterministicCharacterState } => {
    const key = rawId ? rawId.trim() : DEFAULT_CHAR_KEY;
    let st = charStates.get(key);
    if (!st) {
      st = createInitialCharacterState();
      charStates.set(key, st);
      clipStartTimes.set(key, 0);
    }
    return { key, state: st };
  };

  // Seed default character plus any scene initialPositions up to active scene
  getChar(undefined);
  if (res.scene.initialPositions) {
    for (const [cid, init] of Object.entries(res.scene.initialPositions)) {
      const { state } = getChar(cid);
      state.position = { x: init.position[0], y: init.position[1], z: init.position[2] };
      if (init.rotationYDeg !== undefined) state.rotationYDeg = init.rotationYDeg;
      state.hasExplicitTransform = true;
      if (init.visible !== undefined) state.visible = init.visible;
      if (init.speed !== undefined) state.speed = init.speed;
    }
  }

  let simTime = 0;
  const advanceAllCharactersTo = (targetTime: number) => {
    let t = simTime;
    const stepSize = 1 / 30;
    while (t < targetTime - 1e-6) {
      const anyActive = Array.from(charStates.values()).some(
        (c) => c.moveTarget || c.currentSpeed > 0
      );
      if (!anyActive) break;
      const dt = Math.min(stepSize, targetTime - t);
      for (const [key, st] of charStates.entries()) {
        if (!st.moveTarget && st.currentSpeed <= 0) continue;
        const step = stepLocomotion(
          {
            position: st.position,
            rotationYDeg: st.rotationYDeg,
            target: st.moveTarget,
            mode: st.locomotionMode,
            currentSpeed: st.currentSpeed,
            config: locomotionConfig,
          },
          dt * st.speed
        );
        st.position = step.position;
        st.rotationYDeg = step.rotationYDeg;
        st.currentSpeed = step.currentSpeed;
        st.remainingDistance = step.remainingDistance;
        st.isMoving = step.isMoving;
        if (step.arrived) {
          st.moveTarget = null;
          st.locomotionMode = 'idle';
          st.clipName = null;
          clipStartTimes.set(key, t + dt);
        }
      }
      t += dt;
    }
    simTime = targetTime;
  };

  for (const { globalEventTime, event } of events) {
    if (event.dependsOn && !firedIds.has(event.dependsOn)) {
      continue;
    }
    advanceAllCharactersTo(globalEventTime);
    if (event.id) firedIds.add(event.id);
    lastEventLabel = describeScriptEvent(event);

    if (event.type === 'lighting') {
      lightingEvent = event;
    } else if (event.type === 'camera') {
      cameraEvent = event;
      cameraEventTime = globalEventTime;
      if (event.action === 'keyframes' && event.keyframes) {
        cameraKeyframes = [...event.keyframes];
      } else {
        cameraKeyframes = [];
      }
      if (event.targetCharacterId) {
        activeCameraTargetCharacterId = event.targetCharacterId;
      } else if (event.target === 'character') {
        activeCameraTargetCharacterId = null;
      }
    } else if (event.type === 'audio') {
      audioCues.set(event.trackId, {
        action: event.action,
        triggeredAt: globalEventTime,
        offset: event.offset ?? 0,
        volume: event.volume,
      });
    } else if (event.type === 'dialogue') {
      const { key: dKey, state: dState } = getChar(event.characterId);
      const dur = event.duration ?? 3;
      const audioRef = event.audioId ?? event.audioTrackId;
      dState.activeDialogueText = event.text;
      dState.activeAudioId = audioRef ?? null;
      dState.dialogueDuration = dur;
      dState.dialogueVisemes = event.visemes;
      dialogueStartTimes.set(dKey, globalEventTime);
      if (event.lipSync !== undefined) {
        dState.lipSyncEnabled = event.lipSync;
      }
      if (event.emotion) {
        dState.expression = event.emotion;
        dState.expressionIntensity = event.emotionIntensity ?? 0.8;
        dState.expressionTransitionDuration = 0.35;
        expressionEndTimes.set(dKey, globalEventTime + dur);
      }
      if (event.gesture) {
        dState.gesture = event.gesture;
        dState.gestureDuration = dur;
        dState.gestureIntensity = 0.85;
        dState.gestureSpeed = 1;
        gestureStartTimes.set(dKey, globalEventTime);
      }
      if (globalEventTime + dur >= clampedGlobal - 1e-6) {
        activeDialogue = {
          characterId: event.characterId,
          speaker: event.speaker ?? event.characterId ?? 'Character',
          text: event.text,
        };
        activeDialogueEnd = globalEventTime + dur;
      }
      if (audioRef) {
        audioCues.set(audioRef, {
          action: 'play',
          triggeredAt: globalEventTime,
          offset: 0,
          volume: event.volume,
        });
      }
    } else if (event.type === 'expression') {
      const { key: eKey, state: eState } = getChar(event.characterId);
      eState.expression = event.expression;
      eState.expressionIntensity = event.intensity ?? 0.85;
      eState.expressionTransitionDuration = event.transitionDuration ?? 0.35;
      if (event.duration !== undefined && event.duration > 0) {
        expressionEndTimes.set(eKey, globalEventTime + event.duration);
      } else {
        expressionEndTimes.delete(eKey);
      }
    } else if (event.type === 'clearExpression') {
      const { key: eKey, state: eState } = getChar(event.characterId);
      eState.expression = 'neutral';
      eState.expressionIntensity = 0;
      eState.expressionTransitionDuration = event.transitionDuration ?? 0.3;
      expressionEndTimes.delete(eKey);
    } else if (event.type === 'gesture') {
      const { key: gKey, state: gState } = getChar(event.characterId);
      gState.gesture = event.gesture;
      gState.gestureClip = event.clipName ?? null;
      gState.gestureIntensity = event.intensity ?? 0.85;
      gState.gestureSpeed = event.speed ?? 1;
      gState.gestureDuration = event.duration ?? 3;
      gestureStartTimes.set(gKey, globalEventTime);
    } else if (event.type === 'clearGesture') {
      const { key: gKey, state: gState } = getChar(event.characterId);
      gState.gesture = null;
      gState.gestureClip = null;
      gState.gestureDuration = 0;
      gestureStartTimes.delete(gKey);
    } else if (event.type === 'lipSync') {
      const { key: lKey, state: lState } = getChar(event.characterId);
      lState.lipSyncEnabled = event.enabled;
      if (event.intensity !== undefined) lState.lipSyncIntensity = event.intensity;
      if (event.audioId) lState.activeAudioId = event.audioId;
      if (event.text) {
        lState.activeDialogueText = event.text;
        lState.dialogueDuration = event.duration ?? 3;
        lState.dialogueVisemes = event.visemes;
        dialogueStartTimes.set(lKey, globalEventTime);
      }
    } else if (event.type === 'performance') {
      const { key: pKey, state: pState } = getChar(event.characterId);
      if (event.emotion) {
        pState.expression = event.emotion.type;
        pState.expressionIntensity = event.emotion.intensity;
        pState.expressionTransitionDuration = event.emotion.transitionDuration ?? 0.35;
        if (event.duration) expressionEndTimes.set(pKey, globalEventTime + event.duration);
      }
      if (event.gesture) {
        pState.gesture = event.gesture.type;
        pState.gestureClip = event.gesture.clipName ?? null;
        pState.gestureIntensity = event.gesture.intensity;
        pState.gestureSpeed = event.gesture.speed ?? 1;
        pState.gestureDuration = event.gesture.duration ?? event.duration ?? 3;
        gestureStartTimes.set(pKey, globalEventTime);
      }
      if (event.dialogue) {
        const dur = event.dialogue.duration ?? event.duration ?? 3;
        pState.activeDialogueText = event.dialogue.text;
        pState.activeAudioId = event.dialogue.audioId ?? null;
        pState.lipSyncEnabled = event.dialogue.lipSync;
        pState.dialogueDuration = dur;
        pState.dialogueVisemes = event.dialogue.visemes;
        dialogueStartTimes.set(pKey, globalEventTime);
        if (globalEventTime + dur >= clampedGlobal - 1e-6) {
          activeDialogue = {
            characterId: event.characterId,
            speaker: event.characterId ?? 'Character',
            text: event.dialogue.text,
          };
          activeDialogueEnd = globalEventTime + dur;
        }
        if (event.dialogue.audioId) {
          audioCues.set(event.dialogue.audioId, {
            action: 'play',
            triggeredAt: globalEventTime,
            offset: 0,
          });
        }
      }
    } else if (event.type === 'character') {
      const { key, state: st } = getChar(event.characterId);
      if (event.action === 'moveTo' && event.target) {
        const modeHint: 'walk' | 'run' = event.animation?.toLowerCase().includes('run')
          ? 'run'
          : 'walk';
        st.moveTarget = {
          x: Math.max(-9, Math.min(9, event.target[0])),
          y: st.position.y,
          z: Math.max(-9, Math.min(9, event.target[2])),
        };
        st.hasExplicitTransform = true;
        st.locomotionMode = modeHint;
        st.clipName = null;
        clipStartTimes.set(key, globalEventTime);
        st.isMoving = true;
        st.remainingDistance = Math.hypot(
          st.moveTarget.x - st.position.x,
          st.moveTarget.z - st.position.z
        );
      } else if (event.action === 'play' && event.animation) {
        st.moveTarget = null;
        st.currentSpeed = 0;
        st.remainingDistance = 0;
        st.isMoving = false;
        st.locomotionMode = 'idle';
        st.clipName = event.animation;
        clipStartTimes.set(key, globalEventTime);
      } else if (event.action === 'idle' || event.action === 'stop') {
        st.moveTarget = null;
        st.currentSpeed = 0;
        st.remainingDistance = 0;
        st.isMoving = false;
        st.locomotionMode = 'idle';
        st.clipName = null;
        clipStartTimes.set(key, globalEventTime);
      } else if (event.action === 'walk' || event.action === 'run') {
        st.moveTarget = null;
        st.currentSpeed = 0;
        st.remainingDistance = 0;
        st.isMoving = false;
        st.locomotionMode = event.action;
        st.clipName = null;
        clipStartTimes.set(key, globalEventTime);
      } else if (event.action === 'rotate' && event.rotationY !== undefined) {
        st.rotationYDeg = event.rotationY;
        st.hasExplicitTransform = true;
      } else if (event.action === 'show') {
        st.visible = true;
      } else if (event.action === 'hide') {
        st.visible = false;
      } else if (event.action === 'speed' && event.speed !== undefined) {
        st.speed = event.speed;
      } else if (event.action === 'talk' || event.action === 'interact' || event.action === 'lookAt') {
        st.moveTarget = null;
        st.currentSpeed = 0;
        st.isMoving = false;
        st.interactionTargetId = event.targetCharacter ?? null;
        st.interactionMode = event.action === 'lookAt' ? 'lookAt' : 'talk';
        if (event.targetCharacter) {
          const targetEntry = charStates.get(event.targetCharacter);
          if (targetEntry) {
            st.rotationYDeg = computeFacingAngleDeg(st.position, targetEntry.position);
            st.hasExplicitTransform = true;
          }
        }
        if (event.animation) {
          st.clipName = event.animation;
          clipStartTimes.set(key, globalEventTime);
        }
      } else if (event.action === 'reset') {
        const fresh = createInitialCharacterState();
        fresh.hasExplicitTransform = true;
        charStates.set(key, fresh);
        clipStartTimes.set(key, globalEventTime);
      }
    }
  }

  advanceAllCharactersTo(clampedGlobal);

  if (activeDialogue && clampedGlobal > activeDialogueEnd + 1e-6) {
    activeDialogue = null;
  }

  const charactersRecord: Record<string, DeterministicCharacterState> = {};
  for (const [key, st] of charStates.entries()) {
    const startT = clipStartTimes.get(key) ?? 0;
    const exprEnd = expressionEndTimes.get(key);
    const exprExpired = exprEnd !== undefined && clampedGlobal > exprEnd + 1e-6;
    const gStart = gestureStartTimes.get(key);
    const gElapsed = gStart !== undefined ? Math.max(0, clampedGlobal - gStart) : 0;
    const gExpired = st.gesture !== null && st.gestureDuration > 0 && gElapsed > st.gestureDuration + 1e-6;
    const dStart = dialogueStartTimes.get(key);
    const dElapsed = dStart !== undefined ? Math.max(0, clampedGlobal - dStart) : 0;
    const dExpired =
      st.activeDialogueText !== null && st.dialogueDuration > 0 && dElapsed > st.dialogueDuration + 1e-6;

    const finalized: DeterministicCharacterState = {
      ...st,
      position: { ...st.position },
      moveTarget: st.moveTarget ? { ...st.moveTarget } : null,
      clipTime: Math.max(0, clampedGlobal - startT),
      expression: exprExpired ? 'neutral' : st.expression,
      expressionIntensity: exprExpired ? 0 : st.expressionIntensity,
      gesture: gExpired ? null : st.gesture,
      gestureClip: gExpired ? null : st.gestureClip,
      gestureElapsed: gExpired ? 0 : gElapsed,
      activeDialogueText: dExpired ? null : st.activeDialogueText,
      activeAudioId: dExpired ? null : st.activeAudioId,
      dialogueElapsed: dExpired ? 0 : dElapsed,
    };
    if (key !== DEFAULT_CHAR_KEY) {
      charactersRecord[key] = finalized;
    } else {
      charactersRecord[DEFAULT_CHAR_KEY] = finalized;
    }
  }

  const primaryChar = charactersRecord[DEFAULT_CHAR_KEY] ?? createInitialCharacterState();

  return {
    sceneIndex: res.sceneIndex,
    localTime: res.localTime,
    fadeAlpha: res.fadeAlpha,
    environmentId: res.scene.environmentId ?? null,
    lightingEvent,
    cameraEvent,
    cameraElapsedSec: Math.max(0, clampedGlobal - cameraEventTime),
    cameraKeyframes,
    activeCameraTargetCharacterId,
    activeDialogue,
    character: primaryChar,
    characters: charactersRecord,
    audioCues,
    lastEventLabel,
  };
}

/**
 * Deterministic timeline-driven scene script executor.
 * Never maintains its own timer — strictly consumes MasterTimeline globalTime.
 */
export class ScriptPlayer {
  private scenes: SceneScript[] = DEFAULT_SCENE_SCRIPTS.map((s) => ({
    ...s,
    events: s.events.map((e) => ({ ...e })),
  }));
  private rawJson = formatScenesJson(this.scenes);
  private diagnostics: ScriptDiagnostic[] = [];
  private appliedAt = Date.now();

  private activeSceneIndex = 0;
  private sceneLocalTime = 0;
  private fadeAlpha = 0;
  private activeEventLabel: string | null = null;
  private activeDialogue: ActiveDialogueCaption | null = null;
  private activeDialogueEndGlobal = -1;
  private lastGlobalTime = -1;
  private firedKeys = new Set<string>();
  private firedIds = new Set<string>();

  public getScenes(): SceneScript[] {
    return this.scenes;
  }

  public getTotalDuration(): number {
    return this.scenes.reduce((sum, s) => sum + s.duration, 0);
  }

  public getSceneStart(sceneIndex: number): number {
    return getSceneStartTime(this.scenes, sceneIndex);
  }

  public applyJson(
    jsonText: string,
    opts?: { knownCharacterIds?: string[] }
  ): { ok: boolean; diagnostics: ScriptDiagnostic[] } {
    this.rawJson = jsonText;
    const result = parseAndValidateScript(jsonText, opts);
    this.diagnostics = result.diagnostics;
    if (result.ok) {
      this.scenes = result.scenes;
      this.appliedAt = Date.now();
      this.resetCursor();
    }
    return { ok: result.ok, diagnostics: result.diagnostics };
  }

  public resetToDefault(): void {
    this.scenes = DEFAULT_SCENE_SCRIPTS.map((s) => ({
      ...s,
      events: s.events.map((e) => ({ ...e })),
    }));
    this.rawJson = formatScenesJson(this.scenes);
    this.diagnostics = [];
    this.appliedAt = Date.now();
    this.resetCursor();
  }

  public setScenes(scenes: SceneScript[]): void {
    if (scenes.length === 0) return;
    this.scenes = scenes.map((s) => ({ ...s, events: s.events.map((e) => ({ ...e })) }));
    this.rawJson = formatScenesJson(this.scenes);
    this.diagnostics = [];
    this.appliedAt = Date.now();
    this.resetCursor();
  }

  public resetCursor(): void {
    this.lastGlobalTime = -1;
    this.firedKeys.clear();
    this.firedIds.clear();
    this.activeSceneIndex = 0;
    this.sceneLocalTime = 0;
    this.fadeAlpha = 0;
    this.activeEventLabel = null;
    this.activeDialogue = null;
    this.activeDialogueEndGlobal = -1;
  }

  /**
   * Computes deterministic state at globalTime and marks all events up to
   * globalTime as fired so forward playback resumes cleanly without re-firing.
   */
  public prepareSeekState(
    globalTime: number,
    locomotionConfig: LocomotionConfig = DEFAULT_LOCOMOTION_CONFIG
  ): DeterministicScriptState | null {
    const state = resolveDeterministicScriptState(this.scenes, globalTime, locomotionConfig);
    if (!state) return null;

    this.firedKeys.clear();
    this.firedIds.clear();
    let cursor = 0;
    for (let si = 0; si < this.scenes.length; si += 1) {
      const scene = this.scenes[si];
      scene.events.forEach((event, idx) => {
        if (event.time > scene.duration) return;
        if (cursor + event.time <= globalTime + 1e-6) {
          this.firedKeys.add(`${si}:${idx}`);
          if (event.id) this.firedIds.add(event.id);
        }
      });
      cursor += scene.duration;
    }

    this.activeSceneIndex = state.sceneIndex;
    this.sceneLocalTime = state.localTime;
    this.fadeAlpha = state.fadeAlpha;
    this.activeEventLabel = state.lastEventLabel;
    this.activeDialogue = state.activeDialogue;
    this.activeDialogueEndGlobal = state.activeDialogue ? globalTime + 3 : -1;
    this.lastGlobalTime = globalTime;
    return state;
  }

  public syncToTime(
    globalTime: number,
    callbacks: ScriptExecutionCallbacks,
    isSeek = false
  ): void {
    const res = resolveSceneAtTime(this.scenes, globalTime);
    if (!res) return;

    const jumpedBackward = this.lastGlobalTime >= 0 && globalTime < this.lastGlobalTime - 0.05;
    const switchedScene = res.sceneIndex !== this.activeSceneIndex || this.lastGlobalTime < 0;

    if (isSeek || jumpedBackward) {
      this.firedKeys.clear();
      this.firedIds.clear();
      this.activeDialogue = null;
      this.activeDialogueEndGlobal = -1;
    }

    this.activeSceneIndex = res.sceneIndex;
    this.sceneLocalTime = res.localTime;
    this.fadeAlpha = res.fadeAlpha;
    this.lastGlobalTime = globalTime;

    if (this.activeDialogue && globalTime > this.activeDialogueEndGlobal) {
      this.activeDialogue = null;
    }

    if (switchedScene) {
      callbacks.onSceneChange?.(res.sceneIndex, res.scene);
    }

    if (isSeek || jumpedBackward) {
      const latestByType = new Map<string, { event: SceneEvent; index: number }>();
      res.scene.events.forEach((event, idx) => {
        if (event.time <= res.localTime && event.time <= res.scene.duration) {
          this.firedKeys.add(`${res.sceneIndex}:${idx}`);
          if (event.id) this.firedIds.add(event.id);
          latestByType.set(event.type, { event, index: idx });
        }
      });
      for (const entry of latestByType.values()) {
        this.activeEventLabel = describeScriptEvent(entry.event);
        callbacks.onExecuteEvent(entry.event, res.sceneIndex, true);
      }
      return;
    }

    // Normal forward playback: trigger each newly crossed event once (respecting dependsOn)
    res.scene.events.forEach((event, idx) => {
      if (event.time > res.scene.duration) return;
      const key = `${res.sceneIndex}:${idx}`;
      if (this.firedKeys.has(key) || res.localTime < event.time) return;
      if (event.dependsOn && !this.firedIds.has(event.dependsOn)) return;

      this.firedKeys.add(key);
      if (event.id) this.firedIds.add(event.id);
      this.activeEventLabel = describeScriptEvent(event);
      if (event.type === 'dialogue') {
        this.activeDialogue = {
          characterId: event.characterId,
          speaker: event.speaker ?? event.characterId ?? 'Character',
          text: event.text,
        };
        this.activeDialogueEndGlobal = globalTime + (event.duration ?? 3);
      }
      callbacks.onExecuteEvent(event, res.sceneIndex, false);
    });
  }

  public getSnapshot(enabled: boolean): ScriptSnapshot {
    const activeScene = this.scenes[this.activeSceneIndex] ?? this.scenes[0];
    return {
      enabled,
      scenes: this.scenes,
      totalDuration: this.getTotalDuration(),
      activeSceneIndex: this.activeSceneIndex,
      activeSceneName: activeScene?.name ?? 'Untitled Scene',
      sceneLocalTime: this.sceneLocalTime,
      activeEventLabel: this.activeEventLabel,
      activeDialogue: this.activeDialogue,
      fadeAlpha: this.fadeAlpha,
      diagnostics: this.diagnostics,
      rawJson: this.rawJson,
      appliedAt: this.appliedAt,
    };
  }
}
