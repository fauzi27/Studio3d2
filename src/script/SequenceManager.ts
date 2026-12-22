import type { SceneScript } from '../types/studio';
import { DEFAULT_SCENE_SCRIPTS, formatScenesJson, getSceneStartTime } from './ScriptParser';

function deepCloneScene(scene: SceneScript): SceneScript {
  return {
    ...scene,
    characterIds: scene.characterIds ? [...scene.characterIds] : undefined,
    audioRefs: scene.audioRefs ? [...scene.audioRefs] : undefined,
    initialPositions: scene.initialPositions
      ? Object.fromEntries(
          Object.entries(scene.initialPositions).map(([id, st]) => [
            id,
            { ...st, position: [...st.position] as [number, number, number] },
          ])
        )
      : undefined,
    cameraSetup: scene.cameraSetup
      ? {
          ...scene.cameraSetup,
          position: scene.cameraSetup.position
            ? ([...scene.cameraSetup.position] as [number, number, number])
            : undefined,
          target: Array.isArray(scene.cameraSetup.target)
            ? ([...scene.cameraSetup.target] as [number, number, number])
            : scene.cameraSetup.target,
          keyframes: scene.cameraSetup.keyframes?.map((kf) => ({
            ...kf,
            position: { ...kf.position },
            target: { ...kf.target },
            rotation: kf.rotation ? { ...kf.rotation } : undefined,
            compositionOffset: kf.compositionOffset ? { ...kf.compositionOffset } : undefined,
          })),
        }
      : undefined,
    events: scene.events.map((e) => ({ ...e })),
  };
}

function generateUniqueSceneId(preferred: string | undefined, scenes: SceneScript[]): string {
  const taken = new Set(scenes.map((s) => (s.sceneId ?? '').toLowerCase()).filter(Boolean));
  const base = (preferred ?? `scene-${String(scenes.length + 1).padStart(2, '0')}`)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'scene';
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}

/**
 * Manages ordered multi-scene story sequences with create, duplicate, reorder,
 * delete, preview, and full-sequence serialization compatible with ScriptParser.
 */
export class SequenceManager {
  private scenes: SceneScript[];

  constructor(initialScenes?: SceneScript[]) {
    const seed = initialScenes && initialScenes.length > 0 ? initialScenes : DEFAULT_SCENE_SCRIPTS;
    this.scenes = seed.map((s, idx) => ({
      ...deepCloneScene(s),
      sceneId: s.sceneId ?? `scene-${String(idx + 1).padStart(2, '0')}`,
    }));
  }

  public getScenes(): SceneScript[] {
    return this.scenes.map(deepCloneScene);
  }

  public setScenes(scenes: SceneScript[]): void {
    if (scenes.length === 0) return;
    const built: SceneScript[] = [];
    for (let i = 0; i < scenes.length; i += 1) {
      const cloned = deepCloneScene(scenes[i]);
      cloned.sceneId = generateUniqueSceneId(cloned.sceneId, built);
      built.push(cloned);
    }
    this.scenes = built;
  }

  public getScene(index: number): SceneScript | null {
    const s = this.scenes[index];
    return s ? deepCloneScene(s) : null;
  }

  public getSceneById(sceneId: string): { scene: SceneScript; index: number } | null {
    const lower = sceneId.toLowerCase();
    const idx = this.scenes.findIndex((s) => (s.sceneId ?? '').toLowerCase() === lower);
    if (idx < 0) return null;
    return { scene: deepCloneScene(this.scenes[idx]), index: idx };
  }

  public getCount(): number {
    return this.scenes.length;
  }

  public getTotalDuration(): number {
    return this.scenes.reduce((sum, s) => sum + s.duration, 0);
  }

  public previewSceneStart(index: number): number {
    const clamped = Math.max(0, Math.min(this.scenes.length - 1, index));
    return getSceneStartTime(this.scenes, clamped);
  }

  public createScene(partial?: Partial<SceneScript>): { scene: SceneScript; index: number } {
    const sceneId = generateUniqueSceneId(partial?.sceneId, this.scenes);
    const num = String(this.scenes.length + 1).padStart(2, '0');
    const newScene: SceneScript = {
      sceneId,
      name: partial?.name?.trim() || `Scene ${num} — New Shot`,
      duration: partial?.duration && partial.duration > 0 ? partial.duration : 6,
      transitionDuration: partial?.transitionDuration ?? 0.45,
      transitionType: partial?.transitionType ?? 'fade',
      environmentId: partial?.environmentId ?? null,
      characterIds: partial?.characterIds ? [...partial.characterIds] : undefined,
      initialPositions: partial?.initialPositions ? deepCloneScene({ name: '', duration: 1, events: [], initialPositions: partial.initialPositions }).initialPositions : undefined,
      cameraSetup: partial?.cameraSetup ?? { preset: 'establishing' },
      audioRefs: partial?.audioRefs ? [...partial.audioRefs] : undefined,
      events:
        partial?.events && partial.events.length > 0
          ? partial.events.map((e) => ({ ...e }))
          : [{ time: 0, type: 'camera', action: 'establishing', transition: 'cut' }],
    };
    this.scenes.push(newScene);
    return { scene: deepCloneScene(newScene), index: this.scenes.length - 1 };
  }

  public duplicateScene(index: number): { scene: SceneScript; index: number } | null {
    const source = this.scenes[index];
    if (!source) return null;
    const copy = deepCloneScene(source);
    copy.sceneId = generateUniqueSceneId(`${source.sceneId ?? 'scene'}-copy`, this.scenes);
    copy.name = `${source.name} (Copy)`;
    const insertIdx = index + 1;
    this.scenes.splice(insertIdx, 0, copy);
    return { scene: deepCloneScene(copy), index: insertIdx };
  }

  public reorderScene(fromIndex: number, toIndex: number): boolean {
    if (
      fromIndex < 0 ||
      fromIndex >= this.scenes.length ||
      toIndex < 0 ||
      toIndex >= this.scenes.length ||
      fromIndex === toIndex
    ) {
      return false;
    }
    const [moved] = this.scenes.splice(fromIndex, 1);
    this.scenes.splice(toIndex, 0, moved);
    return true;
  }

  public deleteScene(index: number): boolean {
    if (this.scenes.length <= 1) return false;
    if (index < 0 || index >= this.scenes.length) return false;
    this.scenes.splice(index, 1);
    return true;
  }

  public updateScene(index: number, partial: Partial<SceneScript>): boolean {
    const target = this.scenes[index];
    if (!target) return false;
    const nextDuration =
      partial.duration !== undefined && Number.isFinite(partial.duration) && partial.duration > 0
        ? partial.duration
        : target.duration;
    this.scenes[index] = {
      ...target,
      ...partial,
      sceneId: partial.sceneId ?? target.sceneId,
      name: partial.name !== undefined ? partial.name.trim() || target.name : target.name,
      duration: nextDuration,
      events: partial.events ? partial.events.map((e) => ({ ...e })) : target.events,
    };
    return true;
  }

  public toScriptJson(): string {
    return formatScenesJson(this.scenes);
  }
}
