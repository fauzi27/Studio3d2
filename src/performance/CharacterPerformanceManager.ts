import type * as THREE from 'three';
import type {
  CharacterPerformanceSnapshot,
  CustomGestureDefinition,
  ExpressionPreset,
  FacialExpressionType,
  GestureType,
  PerformanceStudioSnapshot,
  UnifiedPerformanceConfig,
  VisemeKeyframe,
} from '../types/studio';
import { CharacterPerformanceController } from './CharacterPerformanceController';
import { DEFAULT_EXPRESSION_PRESETS } from './facialExpressions';

export class CharacterPerformanceManager {
  private readonly controllers = new Map<string, CharacterPerformanceController>();
  private expressionPresets: ExpressionPreset[] = [...DEFAULT_EXPRESSION_PRESETS];
  private customGestures: CustomGestureDefinition[] = [];
  private paused = false;

  public registerCharacter(
    characterId: string,
    characterName: string,
    modelRoot: THREE.Object3D,
    clipNames: string[]
  ): CharacterPerformanceController {
    this.unregisterCharacter(characterId);
    const ctrl = new CharacterPerformanceController(
      characterId,
      characterName,
      modelRoot,
      clipNames
    );
    ctrl.setPaused(this.paused);
    this.controllers.set(characterId, ctrl);
    return ctrl;
  }

  public unregisterCharacter(characterId: string): void {
    const existing = this.controllers.get(characterId);
    if (!existing) return;
    existing.dispose();
    this.controllers.delete(characterId);
  }

  public getController(characterId: string | null | undefined): CharacterPerformanceController | null {
    if (!characterId) return null;
    if (this.controllers.has(characterId)) {
      return this.controllers.get(characterId) ?? null;
    }
    const lower = characterId.toLowerCase();
    for (const [id, ctrl] of this.controllers.entries()) {
      if (id.toLowerCase() === lower || ctrl.characterName.toLowerCase() === lower) {
        return ctrl;
      }
    }
    return null;
  }

  public getIds(): string[] {
    return Array.from(this.controllers.keys());
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    for (const ctrl of this.controllers.values()) {
      ctrl.setPaused(paused);
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public setExpression(
    characterId: string,
    expression: FacialExpressionType,
    intensity = 0.85,
    transitionDuration = 0.35,
    immediate = false
  ): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.setExpression(expression, intensity, transitionDuration, immediate);
    return true;
  }

  public clearExpression(characterId: string, transitionDuration = 0.3, immediate = false): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.clearExpression(transitionDuration, immediate);
    return true;
  }

  public setGesture(
    characterId: string,
    gesture: GestureType,
    opts?: {
      intensity?: number;
      speed?: number;
      duration?: number;
      clipName?: string;
    }
  ) {
    const ctrl = this.getController(characterId);
    if (!ctrl) return null;
    return ctrl.setGesture(gesture, {
      ...opts,
      customDefinitions: this.customGestures,
    });
  }

  public clearGesture(characterId: string): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.clearGesture();
    return true;
  }

  public startDialogue(
    characterId: string,
    opts: {
      text: string;
      audioId?: string;
      duration?: number;
      lipSync?: boolean;
      visemes?: VisemeKeyframe[];
      elapsedOffset?: number;
    }
  ): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.startDialogue(opts);
    return true;
  }

  public stopDialogue(characterId: string): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.stopDialogue();
    return true;
  }

  public setLipSyncEnabled(characterId: string, enabled: boolean): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.setLipSyncEnabled(enabled);
    return true;
  }

  public setLipSyncIntensity(characterId: string, intensity: number): boolean {
    const ctrl = this.getController(characterId);
    if (!ctrl) return false;
    ctrl.setLipSyncIntensity(intensity);
    return true;
  }

  public applyUnifiedPerformance(config: UnifiedPerformanceConfig): boolean {
    const ctrl = this.getController(config.characterId);
    if (!ctrl) return false;
    ctrl.applyUnifiedPerformance(config, this.customGestures);
    return true;
  }

  public stopAll(): void {
    for (const ctrl of this.controllers.values()) {
      ctrl.stopAll();
    }
  }

  public beginAllFrames(): void {
    for (const ctrl of this.controllers.values()) {
      ctrl.beginFrame();
    }
  }

  public updateAll(
    deltaSec: number,
    getAudioAmplitude?: (audioId: string) => number
  ): void {
    for (const ctrl of this.controllers.values()) {
      const audioId = ctrl.getActiveAudioId();
      const amp = audioId && getAudioAmplitude ? getAudioAmplitude(audioId) : 0;
      ctrl.update(deltaSec, amp);
    }
  }

  // ---- Expression Presets & Custom Gestures ----

  public saveExpressionPreset(preset: Omit<ExpressionPreset, 'id'>): ExpressionPreset {
    const saved: ExpressionPreset = {
      id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: preset.name.trim() || preset.expression,
      expression: preset.expression,
      intensity: Math.max(0, Math.min(1, preset.intensity)),
      transitionDuration: Math.max(0.05, preset.transitionDuration),
    };
    this.expressionPresets = [saved, ...this.expressionPresets];
    return saved;
  }

  public removeExpressionPreset(id: string): void {
    this.expressionPresets = this.expressionPresets.filter((p) => p.id !== id);
  }

  public addCustomGesture(def: Omit<CustomGestureDefinition, 'id'>): CustomGestureDefinition {
    const created: CustomGestureDefinition = {
      ...def,
      id: `cgest-${Date.now().toString(36)}`,
    };
    this.customGestures = [created, ...this.customGestures];
    return created;
  }

  public removeCustomGesture(id: string): void {
    this.customGestures = this.customGestures.filter((g) => g.id !== id);
  }

  public getSnapshot(supportedAudioFormats: string[] = []): PerformanceStudioSnapshot {
    const characters: Record<string, CharacterPerformanceSnapshot> = {};
    for (const [id, ctrl] of this.controllers.entries()) {
      characters[id] = ctrl.getSnapshot();
    }
    return {
      characters,
      expressionPresets: [...this.expressionPresets],
      customGestures: [...this.customGestures],
      supportedAudioFormats,
    };
  }

  public dispose(): void {
    for (const ctrl of this.controllers.values()) {
      ctrl.dispose();
    }
    this.controllers.clear();
  }
}
