import * as THREE from 'three';
import type {
  CharacterPerformanceDialogueConfig,
  CharacterPerformanceSnapshot,
  CustomGestureDefinition,
  FacialExpressionType,
  FacialRigInfo,
  GestureType,
  LipSyncMode,
  UnifiedPerformanceConfig,
  VisemeKeyframe,
  VisemeType,
} from '../types/studio';
import {
  computeFacialBoneOffsets,
  computeMorphInfluences,
  detectFacialRig,
  stepExpressionBlend,
} from './facialExpressions';
import {
  computeGestureProceduralPose,
  GESTURE_MAP,
  resolveGestureClip,
} from './gestureLibrary';
import {
  computeAmplitudeViseme,
  generateHeuristicVisemeTimeline,
  sampleVisemeAtTime,
} from './lipSyncEngine';

const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _deltaQuat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();

interface AppliedBoneDelta {
  node: THREE.Object3D;
  delta: THREE.Quaternion;
}

interface MorphMeshRef {
  mesh: THREE.Mesh;
  dictionary: Record<string, number>;
  influences: number[];
}

export class CharacterPerformanceController {
  public readonly characterId: string;
  public readonly characterName: string;
  private readonly modelRoot: THREE.Object3D;
  private readonly availableClips: string[];
  private readonly rigInfo: FacialRigInfo;
  private readonly morphMeshes: MorphMeshRef[] = [];
  private readonly lastMorphKeys = new Set<string>();

  private headNode: THREE.Object3D | null = null;
  private jawNode: THREE.Object3D | null = null;
  private chestNode: THREE.Object3D | null = null;
  private rightShoulderNode: THREE.Object3D | null = null;
  private leftShoulderNode: THREE.Object3D | null = null;
  private visorStripNode: THREE.Mesh | null = null;
  private baseVisorScaleY = 1;
  private baseVisorHex: number | null = null;

  private appliedDeltas: AppliedBoneDelta[] = [];
  private paused = false;
  private localClock = 0;

  // Facial Expression State
  private targetExpression: FacialExpressionType = 'neutral';
  private expressionIntensity = 0.8;
  private expressionTransitionDuration = 0.35;
  private expressionWeights: Partial<Record<FacialExpressionType, number>> = {};

  // Gesture State
  private activeGesture: GestureType | null = null;
  private activeGestureClip: string | null = null;
  private gestureAvailable = false;
  private gestureFallbackActive = false;
  private gestureStatusMessage: string | null = null;
  private gestureWeight = 0.85;
  private gestureSpeed = 1.0;
  private gestureDuration = 0;
  private gestureElapsed = 0;

  // Lip-Sync & Dialogue State
  private lipSyncEnabled = true;
  private lipSyncMode: LipSyncMode = 'off';
  private lipSyncIntensity = 0.9;
  private activeViseme: VisemeType = 'Rest';
  private activeVisemeWeight = 0;
  private activeVisemeWeights: Partial<Record<VisemeType, number>> = {};
  private activeDialogueText: string | null = null;
  private activeAudioId: string | null = null;
  private activeDialogueDuration = 0;
  private activeDialogueElapsed = 0;
  private visemeKeyframes: VisemeKeyframe[] = [];
  private isSpeaking = false;

  constructor(
    characterId: string,
    characterName: string,
    modelRoot: THREE.Object3D,
    availableClips: string[]
  ) {
    this.characterId = characterId;
    this.characterName = characterName;
    this.modelRoot = modelRoot;
    this.availableClips = [...availableClips];
    this.rigInfo = detectFacialRig(modelRoot);

    this.indexRigNodes();
  }

  private indexRigNodes(): void {
    this.modelRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh & {
        morphTargetDictionary?: Record<string, number>;
        morphTargetInfluences?: number[];
      };
      if (mesh.isMesh && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        this.morphMeshes.push({
          mesh,
          dictionary: mesh.morphTargetDictionary,
          influences: mesh.morphTargetInfluences,
        });
      }

      const name = obj.name?.trim() ?? '';
      if (!name) return;
      if (!this.headNode && /^head$/i.test(name)) this.headNode = obj;
      else if (!this.headNode && /head/i.test(name) && !/shake|gear|set/i.test(name)) {
        this.headNode = obj;
      }
      if (!this.jawNode && /jaw|chin/i.test(name)) this.jawNode = obj;
      if (!this.chestNode && /^(chest|spine2|upperchest|torso)$/i.test(name)) {
        this.chestNode = obj;
      }
      if (!this.rightShoulderNode && /^(rightshoulder|shoulder_r|r_shoulder|rightarm)$/i.test(name)) {
        this.rightShoulderNode = obj;
      }
      if (!this.leftShoulderNode && /^(leftshoulder|shoulder_l|l_shoulder|leftarm)$/i.test(name)) {
        this.leftShoulderNode = obj;
      }
      if (!this.visorStripNode && name === 'VisorStrip' && (obj as THREE.Mesh).isMesh) {
        const vm = obj as THREE.Mesh;
        this.visorStripNode = vm;
        this.baseVisorScaleY = vm.scale.y || 1;
        const mat = vm.material as THREE.MeshStandardMaterial | undefined;
        if (mat?.emissive) {
          this.baseVisorHex = mat.emissive.getHex();
        }
      }
    });
  }

  public getRigInfo(): FacialRigInfo {
    return {
      ...this.rigInfo,
      morphTargetNames: [...this.rigInfo.morphTargetNames],
      facialBoneNames: [...this.rigInfo.facialBoneNames],
    };
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public setExpression(
    expression: FacialExpressionType,
    intensity = 0.85,
    transitionDuration = 0.35,
    immediate = false
  ): void {
    this.targetExpression = expression;
    this.expressionIntensity = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 0.85));
    this.expressionTransitionDuration = Math.max(0.05, Math.min(3, transitionDuration));
    if (immediate) {
      this.expressionWeights =
        expression === 'neutral' || this.expressionIntensity <= 0.001
          ? {}
          : { [expression]: this.expressionIntensity };
      this.applyVisualState(0);
    }
  }

  public clearExpression(transitionDuration = 0.3, immediate = false): void {
    this.setExpression('neutral', 0, transitionDuration, immediate);
  }

  public setGesture(
    gesture: GestureType,
    opts?: {
      intensity?: number;
      speed?: number;
      duration?: number;
      clipName?: string;
      customDefinitions?: CustomGestureDefinition[];
    }
  ): { clipName: string | null; available: boolean; fallbackActive: boolean; statusMessage: string | null } {
    const def = GESTURE_MAP[gesture];
    const resolution = resolveGestureClip(gesture, this.availableClips, {
      explicitClipName: opts?.clipName,
      customDefinitions: opts?.customDefinitions,
    });

    this.activeGesture = gesture;
    this.activeGestureClip = resolution.clipName;
    this.gestureAvailable = resolution.available;
    this.gestureFallbackActive = resolution.fallbackActive;
    this.gestureStatusMessage = resolution.statusMessage;
    this.gestureWeight = Math.max(0, Math.min(1, opts?.intensity ?? 0.85));
    this.gestureSpeed = Math.max(0.25, Math.min(2.5, opts?.speed ?? 1));
    this.gestureDuration = Math.max(0, opts?.duration ?? def.defaultDuration);
    this.gestureElapsed = 0;

    return {
      clipName: resolution.clipName,
      available: resolution.available,
      fallbackActive: resolution.fallbackActive,
      statusMessage: resolution.statusMessage,
    };
  }

  public clearGesture(): void {
    this.activeGesture = null;
    this.activeGestureClip = null;
    this.gestureAvailable = false;
    this.gestureFallbackActive = false;
    this.gestureStatusMessage = null;
    this.gestureDuration = 0;
    this.gestureElapsed = 0;
  }

  public setLipSyncEnabled(enabled: boolean): void {
    this.lipSyncEnabled = enabled;
    if (!enabled) {
      this.lipSyncMode = 'off';
      this.activeViseme = 'Rest';
      this.activeVisemeWeight = 0;
      this.activeVisemeWeights = {};
    }
  }

  public setLipSyncIntensity(intensity: number): void {
    this.lipSyncIntensity = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 0.9));
  }

  public startDialogue(opts: {
    text: string;
    audioId?: string;
    duration?: number;
    lipSync?: boolean;
    visemes?: VisemeKeyframe[];
    elapsedOffset?: number;
  }): void {
    const dur = Math.max(0.2, opts.duration ?? Math.max(1.8, opts.text.trim().length * 0.065));
    this.activeDialogueText = opts.text;
    this.activeAudioId = opts.audioId ?? null;
    this.activeDialogueDuration = dur;
    this.activeDialogueElapsed = Math.max(0, opts.elapsedOffset ?? 0);
    this.isSpeaking = this.activeDialogueElapsed <= dur;

    if (opts.lipSync !== undefined) {
      this.lipSyncEnabled = opts.lipSync;
    }

    if (!this.lipSyncEnabled) {
      this.visemeKeyframes = [];
      this.lipSyncMode = 'off';
      return;
    }

    if (opts.visemes && opts.visemes.length > 0) {
      this.visemeKeyframes = [...opts.visemes].sort((a, b) => a.time - b.time);
      this.lipSyncMode = 'viseme-keyframes';
    } else {
      this.visemeKeyframes = generateHeuristicVisemeTimeline(opts.text, dur);
      this.lipSyncMode = opts.audioId ? 'amplitude-fallback' : 'text-heuristic';
    }
  }

  public stopDialogue(): void {
    this.isSpeaking = false;
    this.activeDialogueText = null;
    this.activeAudioId = null;
    this.activeDialogueDuration = 0;
    this.activeDialogueElapsed = 0;
    this.visemeKeyframes = [];
    this.activeViseme = 'Rest';
    this.activeVisemeWeight = 0;
    this.activeVisemeWeights = {};
    this.lipSyncMode = this.lipSyncEnabled ? 'text-heuristic' : 'off';
  }

  public applyUnifiedPerformance(
    config: UnifiedPerformanceConfig,
    customDefinitions?: CustomGestureDefinition[]
  ): void {
    if (config.emotion) {
      this.setExpression(
        config.emotion.type,
        config.emotion.intensity,
        config.emotion.transitionDuration ?? 0.35
      );
    }
    if (config.gesture) {
      this.setGesture(config.gesture.type, {
        intensity: config.gesture.intensity,
        speed: config.gesture.speed,
        duration: config.gesture.duration,
        clipName: config.gesture.clipName,
        customDefinitions,
      });
    }
    if (config.dialogue) {
      this.startDialogue({
        text: config.dialogue.text,
        audioId: config.dialogue.audioId,
        duration: config.dialogue.duration,
        lipSync: config.dialogue.lipSync,
        visemes: config.dialogue.visemes,
      });
    }
  }

  public stopAll(): void {
    this.clearExpression(0.2, true);
    this.clearGesture();
    this.stopDialogue();
    this.restoreAdditiveDeltas();
    this.restoreMorphTargets();
    this.restoreVisor();
  }

  /**
   * Restores previously applied additive bone deltas BEFORE the AnimationMixer
   * updates the next frame, guaranteeing base clips are never permanently mutated.
   */
  public beginFrame(): void {
    this.restoreAdditiveDeltas();
  }

  /**
   * Advances performance timers, expression blending, lip-sync, and applies
   * reversible additive deltas AFTER the AnimationMixer update.
   */
  public update(deltaSec: number, audioAmplitude = 0): void {
    if (!this.paused) {
      const dt = Math.max(0, Math.min(0.2, deltaSec));
      this.localClock += dt;

      // Smooth facial expression blending
      this.expressionWeights = stepExpressionBlend(
        this.expressionWeights,
        this.targetExpression,
        this.targetExpression === 'neutral' ? 0 : this.expressionIntensity,
        dt,
        this.expressionTransitionDuration
      );

      // Gesture duration tracking
      if (this.activeGesture) {
        this.gestureElapsed += dt;
        if (this.gestureDuration > 0 && this.gestureElapsed >= this.gestureDuration) {
          this.clearGesture();
        }
      }

      // Dialogue & lip-sync tracking
      if (this.isSpeaking) {
        this.activeDialogueElapsed += dt;
        if (this.activeDialogueDuration > 0 && this.activeDialogueElapsed >= this.activeDialogueDuration) {
          this.stopDialogue();
        } else if (this.lipSyncEnabled) {
          this.evaluateLipSync(audioAmplitude);
        }
      } else {
        this.activeViseme = 'Rest';
        this.activeVisemeWeight = 0;
        this.activeVisemeWeights = {};
      }
    }

    this.applyVisualState(this.activeVisemeWeight > 0 ? this.computeCurrentOpenness() : 0);
  }

  public seekDialogueAndEvaluate(
    elapsedSec: number,
    audioAmplitude = 0
  ): void {
    if (this.isSpeaking) {
      this.activeDialogueElapsed = Math.max(0, elapsedSec);
      if (this.activeDialogueDuration > 0 && this.activeDialogueElapsed > this.activeDialogueDuration) {
        this.stopDialogue();
      } else if (this.lipSyncEnabled) {
        this.evaluateLipSync(audioAmplitude);
      }
    }
    this.applyVisualState(this.computeCurrentOpenness());
  }

  public setLocalGestureElapsed(elapsedSec: number): void {
    this.gestureElapsed = Math.max(0, elapsedSec);
  }

  private evaluateLipSync(audioAmplitude: number): void {
    if (this.lipSyncMode === 'viseme-keyframes' && this.visemeKeyframes.length > 0) {
      const sample = sampleVisemeAtTime(
        this.visemeKeyframes,
        this.activeDialogueElapsed,
        this.lipSyncIntensity,
        'viseme-keyframes'
      );
      this.activeViseme = sample.viseme;
      this.activeVisemeWeight = sample.weight;
      this.activeVisemeWeights = sample.weights;
      return;
    }

    if (this.activeAudioId && audioAmplitude > 0.005) {
      const sample = computeAmplitudeViseme(
        audioAmplitude,
        this.activeDialogueElapsed,
        this.lipSyncIntensity
      );
      this.lipSyncMode = 'amplitude-fallback';
      this.activeViseme = sample.viseme;
      this.activeVisemeWeight = sample.weight;
      this.activeVisemeWeights = sample.weights;
      return;
    }

    // Text-heuristic fallback when no authored visemes or live audio amplitude are present
    const sample = sampleVisemeAtTime(
      this.visemeKeyframes,
      this.activeDialogueElapsed,
      this.lipSyncIntensity,
      'text-heuristic'
    );
    this.lipSyncMode = 'text-heuristic';
    this.activeViseme = sample.viseme;
    this.activeVisemeWeight = sample.weight;
    this.activeVisemeWeights = sample.weights;
  }

  private computeCurrentOpenness(): number {
    if (!this.lipSyncEnabled || !this.isSpeaking) return 0;
    const sample =
      this.lipSyncMode === 'amplitude-fallback'
        ? null
        : sampleVisemeAtTime(
            this.visemeKeyframes,
            this.activeDialogueElapsed,
            this.lipSyncIntensity,
            this.lipSyncMode
          );
    if (sample) return sample.openness;
    return this.activeVisemeWeight * 0.9;
  }

  private applyVisualState(visemeOpenness: number): void {
    // 1. Apply morph target influences (expression + higher-priority lip-sync)
    if (this.morphMeshes.length > 0) {
      const influences = computeMorphInfluences(
        this.rigInfo,
        this.expressionWeights,
        this.activeVisemeWeights
      );

      // Clear morph targets touched previously that are no longer active
      for (const prevKey of this.lastMorphKeys) {
        if (influences[prevKey] === undefined) {
          this.writeMorphTarget(prevKey, 0);
        }
      }
      this.lastMorphKeys.clear();

      for (const [key, val] of Object.entries(influences)) {
        this.writeMorphTarget(key, val);
        this.lastMorphKeys.add(key);
      }
    }

    // 2. Apply reversible additive bone / procedural gesture & facial offsets
    this.restoreAdditiveDeltas();
    const faceOffset = computeFacialBoneOffsets(
      this.expressionWeights,
      this.localClock,
      visemeOpenness
    );

    // Subtle fade-in / fade-out envelope for procedural gestures
    let gestureEnv = 0;
    if (this.activeGesture && this.gestureFallbackActive) {
      const fadeIn = Math.min(1, this.gestureElapsed / 0.25);
      const fadeOut =
        this.gestureDuration > 0
          ? Math.min(1, Math.max(0, (this.gestureDuration - this.gestureElapsed) / 0.3))
          : 1;
      gestureEnv = this.gestureWeight * fadeIn * fadeOut;
    }

    const gesturePose = computeGestureProceduralPose(
      this.activeGesture && this.gestureFallbackActive ? this.activeGesture : null,
      this.gestureElapsed,
      this.gestureSpeed,
      gestureEnv
    );

    this.applyBoneDelta(
      this.headNode,
      faceOffset.headPitchRad + gesturePose.headPitchRad,
      faceOffset.headYawRad + gesturePose.headYawRad,
      faceOffset.headRollRad + gesturePose.headRollRad
    );
    this.applyBoneDelta(this.jawNode, faceOffset.jawOpenRad, 0, 0);
    this.applyBoneDelta(this.chestNode, gesturePose.chestPitchRad, gesturePose.chestYawRad, 0);
    this.applyBoneDelta(
      this.rightShoulderNode,
      gesturePose.rightShoulderX,
      0,
      gesturePose.rightShoulderZ
    );
    this.applyBoneDelta(
      this.leftShoulderNode,
      gesturePose.leftShoulderX,
      0,
      gesturePose.leftShoulderZ
    );

    // 3. VisorStrip accent visual feedback for rig-less stand-in actors
    if (this.visorStripNode) {
      const hasExpr = Object.keys(this.expressionWeights).length > 0;
      const mat = this.visorStripNode.material as THREE.MeshStandardMaterial | undefined;
      if (hasExpr || visemeOpenness > 0.02) {
        this.visorStripNode.scale.y = this.baseVisorScaleY * faceOffset.visorPulseScaleY;
        if (mat?.emissive) {
          mat.emissive.setHex(
            faceOffset.visorColorHex ?? this.baseVisorHex ?? 0xe5a00d
          );
        }
      } else {
        this.restoreVisor();
      }
    }
  }

  private writeMorphTarget(name: string, value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    for (const ref of this.morphMeshes) {
      const idx = ref.dictionary[name];
      if (idx !== undefined && idx >= 0 && idx < ref.influences.length) {
        ref.influences[idx] = clamped;
      }
    }
  }

  private applyBoneDelta(node: THREE.Object3D | null, rx: number, ry: number, rz: number): void {
    if (!node) return;
    if (Math.abs(rx) < 1e-4 && Math.abs(ry) < 1e-4 && Math.abs(rz) < 1e-4) return;
    _euler.set(rx, ry, rz, 'XYZ');
    _deltaQuat.setFromEuler(_euler);
    node.quaternion.multiply(_deltaQuat);
    this.appliedDeltas.push({ node, delta: _deltaQuat.clone() });
  }

  private restoreAdditiveDeltas(): void {
    for (let i = this.appliedDeltas.length - 1; i >= 0; i -= 1) {
      const entry = this.appliedDeltas[i];
      _invQuat.copy(entry.delta).invert();
      entry.node.quaternion.multiply(_invQuat);
    }
    this.appliedDeltas = [];
  }

  private restoreMorphTargets(): void {
    for (const key of this.lastMorphKeys) {
      this.writeMorphTarget(key, 0);
    }
    this.lastMorphKeys.clear();
  }

  private restoreVisor(): void {
    if (!this.visorStripNode) return;
    this.visorStripNode.scale.y = this.baseVisorScaleY;
    const mat = this.visorStripNode.material as THREE.MeshStandardMaterial | undefined;
    if (mat?.emissive && this.baseVisorHex !== null) {
      mat.emissive.setHex(this.baseVisorHex);
    }
  }

  public getSnapshot(): CharacterPerformanceSnapshot {
    let dominant: FacialExpressionType = this.targetExpression;
    let maxW = 0;
    for (const [k, v] of Object.entries(this.expressionWeights)) {
      if (v && v > maxW) {
        maxW = v;
        dominant = k as FacialExpressionType;
      }
    }
    return {
      characterId: this.characterId,
      characterName: this.characterName,
      rigInfo: this.getRigInfo(),
      activeExpression: dominant,
      targetExpression: this.targetExpression,
      expressionIntensity: this.expressionIntensity,
      expressionTransitionDuration: this.expressionTransitionDuration,
      expressionWeights: { ...this.expressionWeights },
      activeGesture: this.activeGesture,
      activeGestureClip: this.activeGestureClip,
      gestureAvailable: this.gestureAvailable,
      gestureFallbackActive: this.gestureFallbackActive,
      gestureStatusMessage: this.gestureStatusMessage,
      gestureWeight: this.gestureWeight,
      gestureSpeed: this.gestureSpeed,
      gestureDuration: this.gestureDuration,
      gestureElapsed: this.gestureElapsed,
      lipSyncEnabled: this.lipSyncEnabled,
      lipSyncMode: this.lipSyncMode,
      lipSyncIntensity: this.lipSyncIntensity,
      activeViseme: this.activeViseme,
      activeVisemeWeight: this.activeVisemeWeight,
      activeDialogueText: this.activeDialogueText,
      activeAudioId: this.activeAudioId,
      isSpeaking: this.isSpeaking,
    };
  }

  public getActiveAudioId(): string | null {
    return this.isSpeaking ? this.activeAudioId : null;
  }

  public dispose(): void {
    this.restoreAdditiveDeltas();
    this.restoreMorphTargets();
    this.restoreVisor();
    this.morphMeshes.length = 0;
  }
}
