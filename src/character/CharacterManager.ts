import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type {
  CharacterInteractionMode,
  CharacterTransform,
  ManagedCharacterSnapshot,
  Vector3Tuple,
} from '../types/studio';
import { disposeObject3D } from '../utils/disposal';
import { CharacterController } from './CharacterController';
import {
  computeDefaultSpawnPosition,
  generateUniqueCharacterId,
  resolveCharacterInteraction,
} from './characterMath';

export interface CharacterEntry {
  id: string;
  name: string;
  assetId: string;
  ownsObject: boolean;
  objectRef: THREE.Object3D;
  controller: CharacterController;
}

const _tempBox = new THREE.Box3();
const _unionBox = new THREE.Box3();

/**
 * Manages multiple independent 3D characters inside a single Three.js scene.
 * Every character owns its own CharacterController, AnimationController,
 * AnimationMixer, locomotion state, transform, visibility, speed, and
 * character-to-character interaction target.
 */
export class CharacterManager {
  private readonly scene: THREE.Scene;
  private readonly entries = new Map<string, CharacterEntry>();
  private selectedId: string | null = null;
  private paused = false;
  private globalSpeed = 1;
  private loop = true;
  private frameCounter = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnCharacter(opts: {
    id?: string;
    name: string;
    assetId: string;
    model: THREE.Group;
    clips: THREE.AnimationClip[];
    cloneModel?: boolean;
    position?: Vector3Tuple;
    rotationYDeg?: number;
    scale?: number;
    visible?: boolean;
    playbackSpeed?: number;
    select?: boolean;
  }): CharacterEntry {
    const id = generateUniqueCharacterId(opts.id ?? opts.name, this.entries.keys());
    const modelInstance = opts.cloneModel
      ? (cloneSkinned(opts.model) as THREE.Group)
      : opts.model;
    const ownsObject = Boolean(opts.cloneModel);

    const controller = new CharacterController(this.scene);
    controller.setCharacter(modelInstance, opts.clips, { resetTransform: true });
    controller.root.name = `CharacterRoot_${id}`;

    const spawnPos = opts.position ?? computeDefaultSpawnPosition(this.entries.size);
    controller.setTransform({
      position: { ...spawnPos },
      rotationYDeg: opts.rotationYDeg ?? 0,
      scale: opts.scale ?? 1,
    });
    controller.setVisible(opts.visible ?? true);
    controller.animations.setLoop(this.loop);
    controller.animations.setSpeed(this.globalSpeed);
    if (opts.playbackSpeed !== undefined) {
      controller.setPlaybackSpeed(opts.playbackSpeed);
    }
    controller.setPaused(this.paused);

    const entry: CharacterEntry = {
      id,
      name: opts.name.trim() || id,
      assetId: opts.assetId,
      ownsObject,
      objectRef: modelInstance,
      controller,
    };

    this.entries.set(id, entry);

    if (opts.select || this.selectedId === null) {
      this.selectCharacter(id);
    }
    return entry;
  }

  public getEntry(id: string | null | undefined): CharacterEntry | null {
    if (!id) return null;
    // Allow case-insensitive lookup for JSON script authoring convenience
    if (this.entries.has(id)) return this.entries.get(id) ?? null;
    const lower = id.toLowerCase();
    for (const entry of this.entries.values()) {
      if (entry.id.toLowerCase() === lower || entry.name.toLowerCase() === lower) {
        return entry;
      }
    }
    return null;
  }

  public getIds(): string[] {
    return Array.from(this.entries.keys());
  }

  public getCount(): number {
    return this.entries.size;
  }

  public getSelectedEntry(): CharacterEntry | null {
    return this.getEntry(this.selectedId) ?? this.entries.values().next().value ?? null;
  }

  public getSelectedId(): string | null {
    return this.selectedId;
  }

  public selectCharacter(id: string | null): boolean {
    if (id === null) {
      this.selectedId = null;
      for (const e of this.entries.values()) e.controller.setSelected(false);
      return true;
    }
    const target = this.getEntry(id);
    if (!target) return false;
    this.selectedId = target.id;
    for (const e of this.entries.values()) {
      e.controller.setSelected(e.id === target.id);
    }
    return true;
  }

  public removeCharacter(id: string): boolean {
    const entry = this.getEntry(id);
    if (!entry) return false;

    // Clear interactions referencing removed character
    for (const other of this.entries.values()) {
      if (other.controller.getInteraction().targetId === entry.id) {
        other.controller.setInteraction(null, 'none');
      }
    }

    entry.controller.dispose();
    if (entry.ownsObject) {
      disposeObject3D(entry.objectRef);
    }
    this.entries.delete(entry.id);

    if (this.selectedId === entry.id) {
      const next = this.entries.keys().next().value ?? null;
      this.selectCharacter(next);
    }
    return true;
  }

  public removeCharactersByAssetId(assetId: string): string[] {
    const removed: string[] = [];
    for (const entry of Array.from(this.entries.values())) {
      if (entry.assetId === assetId) {
        this.removeCharacter(entry.id);
        removed.push(entry.id);
      }
    }
    return removed;
  }

  public setCharacterVisible(id: string, visible: boolean): boolean {
    const entry = this.getEntry(id);
    if (!entry) return false;
    entry.controller.setVisible(visible);
    if (entry.id === this.selectedId) {
      entry.controller.setSelected(true);
    }
    return true;
  }

  public setCharacterSpeed(id: string, speed: number): boolean {
    const entry = this.getEntry(id);
    if (!entry) return false;
    entry.controller.setPlaybackSpeed(speed);
    return true;
  }

  public setCharacterTransform(id: string, next: Partial<CharacterTransform>): boolean {
    const entry = this.getEntry(id);
    if (!entry) return false;
    entry.controller.setTransform(next);
    return true;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    for (const entry of this.entries.values()) {
      entry.controller.setPaused(paused);
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public setGlobalSpeed(speed: number): void {
    this.globalSpeed = speed;
    for (const entry of this.entries.values()) {
      entry.controller.animations.setSpeed(speed);
    }
  }

  public setLoop(loop: boolean): void {
    this.loop = loop;
    for (const entry of this.entries.values()) {
      entry.controller.animations.setLoop(loop);
    }
  }

  public setClickToMoveEnabled(enabled: boolean): void {
    for (const entry of this.entries.values()) {
      entry.controller.setClickToMoveEnabled(enabled);
    }
  }

  public stopAllMovement(blendToIdle = true): void {
    for (const entry of this.entries.values()) {
      entry.controller.stopMovement(blendToIdle);
    }
  }

  public clearAllInteractions(): void {
    for (const entry of this.entries.values()) {
      entry.controller.setInteraction(null, 'none');
    }
  }

  /**
   * Triggers a character-to-character interaction (lookAt / talk).
   * Faces the actor toward targetId and plays a talk/wave/idle clip when mapped.
   */
  public triggerInteraction(
    actorId: string,
    targetId: string,
    mode: CharacterInteractionMode
  ): boolean {
    const actor = this.getEntry(actorId);
    const target = this.getEntry(targetId);
    if (!actor || !target || actor.id === target.id) return false;

    actor.controller.setInteraction(target.id, mode);
    const actorPos = actor.controller.getTransform().position;
    const targetPos = target.controller.getTransform().position;
    const res = resolveCharacterInteraction(actorPos, targetPos, mode);
    if (res.shouldTurn) {
      actor.controller.stopMovement(false);
      actor.controller.setTransform({ rotationYDeg: res.facingYawDeg });
    }
    if (mode === 'talk') {
      const talkClip = actor.controller.findClipMatching(['talk', 'speak', 'wave', 'gesture', 'idle']);
      if (talkClip) {
        actor.controller.animations.selectClip(talkClip, { crossFade: true, fadeDuration: 0.25 });
      }
    }
    return true;
  }

  /**
   * Advances locomotion, interaction facing, and animation mixers across all characters.
   * Respects pause state and optionally throttles hidden/offscreen actors for mobile.
   */
  public updateAll(
    deltaSec: number,
    opts?: { advanceAnimations?: boolean; throttleHidden?: boolean }
  ): boolean {
    if (this.paused) return false;

    this.frameCounter += 1;
    let anyActive = false;
    const scaledDt = deltaSec * this.globalSpeed;

    for (const entry of this.entries.values()) {
      const ctrl = entry.controller;
      if (!ctrl.isVisible() && opts?.throttleHidden) {
        continue;
      }

      const moved = ctrl.updateLocomotion(scaledDt);
      if (moved || ctrl.isMoving()) {
        anyActive = true;
      }

      // Maintain dynamic facing during character-to-character interactions
      const inter = ctrl.getInteraction();
      if (inter.targetId && inter.mode !== 'none' && !ctrl.isMoving()) {
        const target = this.getEntry(inter.targetId);
        if (target) {
          ctrl.facePosition(target.controller.getTransform().position);
        }
      }

      if (opts?.advanceAnimations !== false) {
        ctrl.animations.advance(deltaSec);
        if (ctrl.animations.isBlending()) {
          anyActive = true;
        }
      }
    }

    return anyActive;
  }

  public syncAllTimes(timeSeconds: number): void {
    for (const entry of this.entries.values()) {
      entry.controller.animations.syncTime(timeSeconds);
    }
  }

  public getTargetBounds(characterId?: string | null, out = _tempBox): THREE.Box3 {
    const entry = this.getEntry(characterId) ?? this.getSelectedEntry();
    if (!entry) {
      return out.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1.8, 0.5));
    }
    return entry.controller.getWorldBoundingBox(out);
  }

  public getTargetCenter(characterId?: string | null): Vector3Tuple | null {
    const entry = this.getEntry(characterId);
    if (!entry) return null;
    entry.controller.getWorldBoundingBox(_tempBox);
    const c = new THREE.Vector3();
    _tempBox.getCenter(c);
    return { x: c.x, y: c.y, z: c.z };
  }

  public getAllBounds(out = _unionBox): THREE.Box3 {
    let hasAny = false;
    out.makeEmpty();
    for (const entry of this.entries.values()) {
      if (!entry.controller.isVisible()) continue;
      entry.controller.getWorldBoundingBox(_tempBox);
      out.union(_tempBox);
      hasAny = true;
    }
    if (!hasAny) {
      out.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1.8, 0.5));
    }
    return out;
  }

  public getSnapshots(): ManagedCharacterSnapshot[] {
    const out: ManagedCharacterSnapshot[] = [];
    for (const entry of this.entries.values()) {
      const inter = entry.controller.getInteraction();
      out.push({
        id: entry.id,
        name: entry.name,
        assetId: entry.assetId,
        visible: entry.controller.isVisible(),
        selected: entry.id === this.selectedId,
        transform: entry.controller.getTransform(),
        locomotion: entry.controller.getLocomotionSnapshot(),
        activeClipName: entry.controller.animations.getActiveClipName(),
        clips: entry.controller.getClipMetadata(),
        playbackSpeed: entry.controller.getPlaybackSpeed(),
        interactionTargetId: inter.targetId,
        interactionMode: inter.mode,
        showSkeleton: entry.controller.isSkeletonVisible(),
      });
    }
    return out;
  }

  public dispose(): void {
    for (const entry of this.entries.values()) {
      entry.controller.dispose();
      if (entry.ownsObject) {
        disposeObject3D(entry.objectRef);
      }
    }
    this.entries.clear();
    this.selectedId = null;
  }
}
