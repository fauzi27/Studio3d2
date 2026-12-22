import * as THREE from 'three';
import { AudioManager } from '../audio/AudioManager';
import { AssetManager } from '../assets/AssetManager';
import { extractModelMetadata, StudioGLBLoader } from '../assets/GLBLoader';
import { CameraDirector } from '../camera/CameraDirector';
import { CharacterController } from '../character/CharacterController';
import { buildStudioStandInCharacter } from '../character/CharacterLoader';
import { CharacterManager } from '../character/CharacterManager';
import { VideoRecorder } from '../export/VideoRecorder';
import { CharacterPerformanceManager } from '../performance/CharacterPerformanceManager';
import { ScriptPlayer } from '../script/ScriptPlayer';
import { SequenceManager } from '../script/SequenceManager';
import { IndexedDBManager } from '../storage/IndexedDBManager';
import {
  parseProjectJson,
  serializeProject,
  slugifyProjectFilename,
} from '../storage/projectSerializer';
import {
  buildAssetCatalog,
  buildInspectionReport,
} from '../ai-production/AssetInspector';
import {
  buildPackageZipFilename,
  encodeProductionPackageZip,
  estimatePackageSizeSummary,
  prepareProductionPackage,
  type BuiltProductionPackageFiles,
  type ProductionPackageBuildInput,
} from '../ai-production/ProductionPackage';
import { validateProduction } from '../ai-production/ProductionValidator';
import { inspectAndValidateProductionZip } from '../ai-production/ZipResultImporter';
import { parseAndValidateScript } from '../script/ScriptParser';
import type {
  AssetInspectionReport,
  AssetRole,
  AudioCategory,
  AudioTrackRecord,
  ProductionAssetCatalog,
  ProductionPackagePreview,
  ProductionStory,
  ProductionValidationResult,
  ZipImportPreview,
  CameraDirectorConfig,
  CameraKeyframe,
  CameraPresetId,
  CameraTrackingMode,
  CameraTransitionMode,
  CharacterInteractionMode,
  CharacterTransform,
  ClipRoleMapping,
  CustomGestureDefinition,
  ExpressionPreset,
  FacialExpressionType,
  GestureType,
  LightingConfig,
  LightingPresetId,
  LocomotionConfig,
  LocomotionState,
  PlaybackMode,
  ProjectListItem,
  QualityPresetId,
  SceneEvent,
  SceneScript,
  StudioError,
  StudioProjectData,
  StudioSnapshot,
  UnifiedPerformanceConfig,
  Vector3Tuple,
  VisemeKeyframe,
} from '../types/studio';
import { stripFileExtension } from '../utils/format';
import { LIGHTING_PRESETS, SceneManager } from './SceneManager';
import { StudioRenderer } from './Renderer';
import { MasterTimeline } from './Timeline';

type SnapshotListener = (snapshot: StudioSnapshot) => void;

const _boundsBox = new THREE.Box3();
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();

const ACCENT_PALETTE = [0xe5a00d, 0x38bdf8, 0x34d399, 0xf472b6, 0xa78bfa, 0xfb923c];

function tintStandInAccent(group: THREE.Group, hex: number): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (mat && mat.emissive && mat.emissive.getHex() !== 0x000000 && mat.emissiveIntensity > 0.2) {
      mat.emissive.setHex(hex);
    }
  });
}

export class StudioEngine {
  private readonly studioRenderer: StudioRenderer;
  private readonly sceneManager: SceneManager;
  private readonly cameraDirector: CameraDirector;
  private readonly characterManager: CharacterManager;
  private readonly performanceManager: CharacterPerformanceManager;
  private readonly assetManager: AssetManager;
  private readonly glbLoader: StudioGLBLoader;
  private readonly timeline: MasterTimeline;
  private readonly scriptPlayer: ScriptPlayer;
  private readonly sequenceManager: SequenceManager;
  private readonly audioManager: AudioManager;
  private readonly recorder: VideoRecorder;
  private readonly db: IndexedDBManager;

  private readonly listeners = new Set<SnapshotListener>();
  private playbackMode: PlaybackMode = 'clip';
  private savedProjects: ProjectListItem[] = [];
  private restoreLoopAfterRecord: boolean | null = null;
  private standInCounter = 0;

  private frameId = 0;
  private disposed = false;
  private renderBusy = false;
  private renderDirty = false;
  private lastTickTime = 0;
  private lastUiEmitTime = 0;
  private fpsSamples = 0;
  private fpsAccumMs = 0;
  private measuredFps = 0;

  private activeCharacterId: string | null = null;
  private activeEnvironmentId: string | null = null;
  private contextLost = false;
  private loading = false;
  private loadingMessage = '';
  private loadingProgress: number | null = null;
  private error: StudioError | null = null;

  private lighting: LightingConfig = {
    presetId: 'studio-warm',
    keyIntensity: LIGHTING_PRESETS['studio-warm'].keyIntensity,
    fillIntensity: LIGHTING_PRESETS['studio-warm'].hemiIntensity,
    exposure: LIGHTING_PRESETS['studio-warm'].exposure,
    shadowsEnabled: true,
    showStage: true,
    showGrid: true,
  };

  constructor(container: HTMLElement) {
    this.studioRenderer = new StudioRenderer(container);
    const { width, height } = this.studioRenderer.getSize();
    const isSoftwareGl = this.studioRenderer.capabilities.isSoftwareGl;

    this.sceneManager = new SceneManager(this.studioRenderer.renderer);
    this.sceneManager.applyLighting(this.lighting);
    this.studioRenderer.setExposure(this.lighting.exposure);
    this.studioRenderer.setShadowsEnabled(this.lighting.shadowsEnabled);
    this.sceneManager.setShadowMapSize(this.studioRenderer.getOptimizationProfile().shadowMapSize);

    this.cameraDirector = new CameraDirector(
      this.studioRenderer.renderer.domElement,
      width / Math.max(1, height),
      isSoftwareGl
    );
    this.characterManager = new CharacterManager(this.sceneManager.scene);
    this.performanceManager = new CharacterPerformanceManager();
    this.assetManager = new AssetManager();
    this.glbLoader = new StudioGLBLoader();
    this.timeline = new MasterTimeline();
    this.scriptPlayer = new ScriptPlayer();
    this.sequenceManager = new SequenceManager(this.scriptPlayer.getScenes());
    this.audioManager = new AudioManager();
    this.recorder = new VideoRecorder();
    this.db = new IndexedDBManager();
    void this.refreshSavedProjects();

    this.studioRenderer.setCallbacks({
      onResize: (w, h) => {
        this.cameraDirector.setAspect(w, h);
        this.requestFrame();
      },
      onContextLost: () => {
        this.contextLost = true;
        this.pauseInternal();
        this.emitSnapshot(true);
      },
      onContextRestored: () => {
        this.contextLost = false;
        this.requestFrame();
        this.emitSnapshot(true);
      },
    });

    this.cameraDirector.setCallbacks({
      onChange: () => {
        this.requestFrame();
      },
      onManualOverride: () => {
        this.emitSnapshot(true);
      },
    });

    // Load built-in articulated Studio Stand-in with real AnimationClips
    this.loadBuiltinStandIn();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageHide);
    }

    if (!isSoftwareGl) {
      this.studioRenderer.renderer.compile(this.sceneManager.scene, this.cameraDirector.camera);
    }

    this.lastTickTime = performance.now();
    this.emitSnapshot(true);
    this.requestFrame();
  }

  /** Helper pointing to the currently selected character controller (if any). */
  private get character(): CharacterController | null {
    return this.characterManager.getSelectedEntry()?.controller ?? null;
  }

  private getTargetBounds(characterId?: string | null): THREE.Box3 {
    const id = characterId ?? this.cameraDirector.getTargetCharacterId() ?? this.characterManager.getSelectedId();
    return this.characterManager.getTargetBounds(id, _boundsBox);
  }

  private getTargetRotationY(characterId?: string | null): number {
    const id = characterId ?? this.cameraDirector.getTargetCharacterId() ?? this.characterManager.getSelectedId();
    return this.characterManager.getEntry(id)?.controller.getTransform().rotationYDeg ?? 0;
  }

  private handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.audioManager.handleVisibilityChange(true);
      if (this.timeline.isPlaying) {
        this.pauseInternal();
        this.emitSnapshot(true);
      } else if (this.recorder.getSnapshot().isRecording) {
        this.recorder.pause();
        this.emitSnapshot(true);
      }
    } else {
      this.lastTickTime = performance.now();
      this.requestFrame();
    }
  };

  private handlePageHide = (): void => {
    this.audioManager.handleVisibilityChange(true);
    if (this.timeline.isPlaying) {
      this.pauseInternal();
    }
  };

  private pauseInternal(): void {
    this.timeline.pause();
    this.characterManager.setPaused(true);
    this.performanceManager.setPaused(true);
    this.cameraDirector.setPaused(true);
    this.audioManager.pauseAll();
    if (this.recorder.getSnapshot().isRecording) {
      this.recorder.pause();
    }
  }

  private resumeInternal(): void {
    this.characterManager.setPaused(false);
    this.performanceManager.setPaused(false);
    this.cameraDirector.setPaused(false);
    this.audioManager.unlockAudio();
    if (this.recorder.getSnapshot().isRecording) {
      this.recorder.resume();
    }
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): StudioSnapshot {
    const info = this.studioRenderer.renderer.info;
    const tl = this.timeline.getSnapshot();
    const selectedEntry = this.characterManager.getSelectedEntry();
    const ctrl = selectedEntry?.controller ?? null;
    const activeCharAssetId = selectedEntry?.assetId ?? this.activeCharacterId;

    return {
      initialized: true,
      contextLost: this.contextLost,
      loading: this.loading,
      loadingMessage: this.loadingMessage,
      loadingProgress: this.loadingProgress,
      error: this.error,
      assets: this.assetManager.getRecords(),
      activeCharacterId: activeCharAssetId,
      selectedCharacterId: selectedEntry?.id ?? null,
      characters: this.characterManager.getSnapshots(),
      activeEnvironmentId: this.activeEnvironmentId,
      transform: ctrl?.getTransform() ?? { position: { x: 0, y: 0, z: 0 }, rotationYDeg: 0, scale: 1 },
      locomotion: ctrl?.getLocomotionSnapshot() ?? {
        state: 'idle',
        isMoving: false,
        currentSpeed: 0,
        targetPosition: null,
        remainingDistance: 0,
        clickToMoveEnabled: false,
        roleMap: { idle: null, walk: null, run: null },
        config: {
          walkSpeed: 1.5,
          runSpeed: 3.1,
          blendDuration: 0.28,
          turnSpeedDeg: 320,
          autoRotate: true,
        },
        blendWeights: [],
      },
      playback: {
        mode: this.playbackMode,
        isPlaying: tl.isPlaying,
        currentTime: tl.currentTime,
        duration: tl.duration,
        speed: tl.speed,
        loop: tl.loop,
        activeClipName: ctrl?.animations.getActiveClipName() ?? null,
      },
      lighting: { ...this.lighting },
      camera: this.cameraDirector.getSnapshot(),
      script: this.scriptPlayer.getSnapshot(this.playbackMode === 'script'),
      audio: this.audioManager.getSnapshot(),
      qualityPreset: this.studioRenderer.getQualityPreset(),
      exportState: this.recorder.getSnapshot(),
      savedProjects: this.savedProjects,
      activeCameraPreset: this.cameraDirector.getActivePreset(),
      cameraFov: Math.round(this.cameraDirector.getFov()),
      showSkeleton: ctrl?.isSkeletonVisible() ?? false,
      performance: this.performanceManager.getSnapshot(
        this.audioManager.getSupportedAudioFormats()
      ),
      stats: {
        fps: this.measuredFps,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        isSoftwareGl: this.studioRenderer.capabilities.isSoftwareGl,
        rendererLabel: this.studioRenderer.capabilities.rendererLabel,
      },
    };
  }

  private emitSnapshot(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastUiEmitTime < 100) {
      return;
    }
    this.lastUiEmitTime = now;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private loadBuiltinStandIn(): void {
    const { group, clips } = buildStudioStandInCharacter();
    const metadata = extractModelMetadata(group, clips, 'Cinematic Studio Procedural Stand-in');
    const entry = this.assetManager.addAsset({
      id: 'builtin-standin',
      name: 'Studio Stand-in (Demo)',
      role: 'character',
      source: 'builtin',
      object: group,
      animations: clips,
      metadata,
    });
    this.standInCounter = 1;
    this.spawnCharacterEntry(entry.record.id, {
      id: 'actor-1',
      name: 'Actor 1',
      cloneModel: false,
      autoPlay: true,
      immediateFrame: true,
      position: { x: 0, y: 0, z: 0 },
    });
  }

  private spawnCharacterEntry(
    assetId: string,
    opts?: {
      id?: string;
      name?: string;
      cloneModel?: boolean;
      autoPlay?: boolean;
      immediateFrame?: boolean;
      position?: Vector3Tuple;
      rotationYDeg?: number;
    }
  ): string | null {
    const entry = this.assetManager.getEntry(assetId);
    if (!entry) return null;

    const spawned = this.characterManager.spawnCharacter({
      id: opts?.id,
      name: opts?.name ?? entry.record.name,
      assetId: entry.record.id,
      model: entry.object,
      clips: entry.animations,
      cloneModel: opts?.cloneModel ?? false,
      position: opts?.position,
      rotationYDeg: opts?.rotationYDeg,
      select: true,
    });

    this.activeCharacterId = entry.record.id;
    this.assetManager.setActiveForRole('character', entry.record.id);

    const ctrl = spawned.controller;
    this.performanceManager.registerCharacter(
      spawned.id,
      spawned.name,
      spawned.objectRef,
      ctrl.animations.getClipNames()
    );
    const duration = ctrl.animations.getActiveDuration();
    if (this.playbackMode === 'clip') {
      this.timeline.setDuration(duration);
      this.timeline.seek(0);
      if ((opts?.autoPlay ?? true) && duration > 0) {
        this.timeline.play();
        this.characterManager.setPaused(false);
        this.performanceManager.setPaused(false);
        this.cameraDirector.setPaused(false);
      } else {
        this.timeline.pause();
        this.characterManager.setPaused(true);
        this.performanceManager.setPaused(true);
        this.cameraDirector.setPaused(true);
      }
    }

    if (this.characterManager.getCount() === 1) {
      const bounds = ctrl.getWorldBoundingBox(_boundsBox);
      this.cameraDirector.applyPreset(
        'establishing',
        bounds,
        ctrl.getTransform().rotationYDeg,
        opts?.immediateFrame ?? false
      );
    }

    this.requestFrame();
    this.emitSnapshot(true);
    return spawned.id;
  }

  // ---- Phase 7 Multi-Character Management API ----

  public spawnStandInCastMember(customName?: string, customId?: string): string | null {
    this.standInCounter += 1;
    const { group, clips } = buildStudioStandInCharacter();
    const accent = ACCENT_PALETTE[(this.standInCounter - 1) % ACCENT_PALETTE.length];
    tintStandInAccent(group, accent);
    const idBase = customId ?? `actor-${this.standInCounter}`;
    const name = customName?.trim() || `Actor ${this.standInCounter}`;
    const spawned = this.characterManager.spawnCharacter({
      id: idBase,
      name,
      assetId: 'builtin-standin',
      model: group,
      clips,
      cloneModel: false,
      select: true,
    });
    // Mark as owning the generated mesh so removal disposes GPU memory cleanly
    spawned.ownsObject = true;
    this.performanceManager.registerCharacter(
      spawned.id,
      spawned.name,
      spawned.objectRef,
      spawned.controller.animations.getClipNames()
    );
    this.activeCharacterId = spawned.assetId;
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
    return spawned.id;
  }

  public spawnCharacterFromAsset(assetId: string, name?: string, id?: string): string | null {
    return this.spawnCharacterEntry(assetId, {
      id,
      name,
      cloneModel: true,
      autoPlay: true,
      immediateFrame: false,
    });
  }

  public selectManagedCharacter(id: string): void {
    const ok = this.characterManager.selectCharacter(id);
    if (!ok) return;
    const entry = this.characterManager.getSelectedEntry();
    if (entry) {
      this.activeCharacterId = entry.assetId;
      this.assetManager.setActiveForRole('character', entry.assetId);
      if (this.playbackMode === 'clip') {
        const dur = entry.controller.animations.getActiveDuration();
        if (dur > 0) this.timeline.setDuration(dur);
      }
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public removeManagedCharacter(id: string): void {
    const entry = this.characterManager.getEntry(id);
    const resolvedId = entry?.id ?? id;
    const removed = this.characterManager.removeCharacter(id);
    if (!removed) return;
    this.performanceManager.unregisterCharacter(resolvedId);
    const sel = this.characterManager.getSelectedEntry();
    this.activeCharacterId = sel?.assetId ?? null;
    if (this.cameraDirector.getTargetCharacterId() === resolvedId) {
      this.cameraDirector.setTargetCharacterId(sel?.id ?? null);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setManagedCharacterVisible(id: string, visible: boolean): void {
    if (!this.characterManager.setCharacterVisible(id, visible)) return;
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setManagedCharacterSpeed(id: string, speed: number): void {
    if (!this.characterManager.setCharacterSpeed(id, speed)) return;
    this.emitSnapshot(true);
  }

  public triggerCharacterInteraction(
    actorId: string,
    targetId: string,
    mode: CharacterInteractionMode
  ): void {
    if (mode === 'none') {
      this.characterManager.getEntry(actorId)?.controller.setInteraction(null, 'none');
    } else {
      this.characterManager.triggerInteraction(actorId, targetId, mode);
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public moveManagedCharacterTo(
    characterId: string,
    x: number,
    z: number,
    mode: 'walk' | 'run' = 'walk'
  ): void {
    const entry = this.characterManager.getEntry(characterId);
    if (!entry) return;
    entry.controller.moveTo(x, z, mode);
    if (!this.timeline.isPlaying) {
      const dur = entry.controller.animations.getActiveDuration();
      if (dur > 0) this.timeline.setDuration(dur);
      this.resumeInternal();
      this.timeline.play();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  private activateEnvironment(assetId: string | null): void {
    if (!assetId) {
      this.activeEnvironmentId = null;
      this.assetManager.setActiveForRole('environment', null);
      this.sceneManager.setEnvironmentModel(null);
      this.requestFrame();
      this.emitSnapshot(true);
      return;
    }

    const entry = this.assetManager.getEntry(assetId);
    if (!entry) return;

    this.activeEnvironmentId = assetId;
    this.assetManager.setActiveForRole('environment', assetId);
    this.sceneManager.setEnvironmentModel(entry.object);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public async importFile(file: File, role: AssetRole): Promise<void> {
    this.error = null;
    this.loading = true;
    this.loadingMessage = `Loading ${file.name}...`;
    this.loadingProgress = null;
    this.emitSnapshot(true);

    try {
      const result = await this.glbLoader.loadFromFile(file, (progress, message) => {
        this.loadingProgress = progress;
        this.loadingMessage = message;
        this.emitSnapshot(true);
      });

      const assetName = stripFileExtension(file.name);
      const entry = this.assetManager.addAsset({
        name: assetName,
        role,
        source: 'file',
        originalFilename: file.name,
        fileSizeBytes: file.size,
        object: result.scene,
        animations: result.animations,
        metadata: result.metadata,
        rawBuffer: result.rawBuffer,
      });

      if (role === 'character') {
        this.spawnCharacterEntry(entry.record.id, {
          name: assetName,
          cloneModel: false,
          autoPlay: result.animations.length > 0,
          immediateFrame: false,
        });
      } else if (role === 'environment') {
        this.activateEnvironment(entry.record.id);
      } else {
        this.sceneManager.scene.add(entry.object);
      }

      if (result.warning) {
        this.error = { message: result.warning, timestamp: Date.now() };
      }

      void this.db.saveAssetHistory({
        id: entry.record.id,
        name: entry.record.name,
        role,
        source: 'file',
        fileSizeBytes: file.size,
        animationCount: result.metadata.animations.length,
        triangleCount: result.metadata.triangleCount,
        savedAt: Date.now(),
      });
    } catch (err) {
      this.error = {
        message: err instanceof Error ? err.message : 'Failed to import GLB file.',
        timestamp: Date.now(),
      };
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.loadingProgress = null;
      this.requestFrame();
      this.emitSnapshot(true);
    }
  }

  public async importFromUrl(url: string, role: AssetRole): Promise<void> {
    this.error = null;
    this.loading = true;
    this.loadingMessage = 'Fetching model URL...';
    this.loadingProgress = 0;
    this.emitSnapshot(true);

    try {
      const result = await this.glbLoader.loadFromUrl(url, (progress, message) => {
        this.loadingProgress = progress;
        this.loadingMessage = message;
        this.emitSnapshot(true);
      });

      const lastSeg = url.trim().split('?')[0].split('/').pop() || 'Remote Model';
      const assetName = stripFileExtension(decodeURIComponent(lastSeg));
      const entry = this.assetManager.addAsset({
        name: assetName,
        role,
        source: 'url',
        sourceUrl: url.trim(),
        object: result.scene,
        animations: result.animations,
        metadata: result.metadata,
      });

      if (role === 'character') {
        this.spawnCharacterEntry(entry.record.id, {
          name: assetName,
          cloneModel: false,
          autoPlay: result.animations.length > 0,
          immediateFrame: false,
        });
      } else if (role === 'environment') {
        this.activateEnvironment(entry.record.id);
      } else {
        this.sceneManager.scene.add(entry.object);
      }

      if (result.warning) {
        this.error = { message: result.warning, timestamp: Date.now() };
      }

      void this.db.saveAssetHistory({
        id: entry.record.id,
        name: entry.record.name,
        role,
        source: 'url',
        sourceUrl: url.trim(),
        animationCount: result.metadata.animations.length,
        triangleCount: result.metadata.triangleCount,
        savedAt: Date.now(),
      });
    } catch (err) {
      this.error = {
        message: err instanceof Error ? err.message : 'Failed to load model from URL.',
        detail:
          'Make sure the host allows cross-origin (CORS) requests and serves valid .glb/.gltf binary data.',
        timestamp: Date.now(),
      };
    } finally {
      this.loading = false;
      this.loadingMessage = '';
      this.loadingProgress = null;
      this.requestFrame();
      this.emitSnapshot(true);
    }
  }

  public selectAsset(assetId: string): void {
    const entry = this.assetManager.getEntry(assetId);
    if (!entry) return;
    if (entry.record.role === 'character') {
      // If already spawned in scene, select it; otherwise spawn it
      const existing = this.characterManager
        .getSnapshots()
        .find((c) => c.assetId === assetId);
      if (existing) {
        this.selectManagedCharacter(existing.id);
      } else {
        this.spawnCharacterEntry(assetId, { cloneModel: true, autoPlay: true });
      }
    } else if (entry.record.role === 'environment') {
      const next = this.activeEnvironmentId === assetId ? null : assetId;
      this.activateEnvironment(next);
    } else {
      entry.object.visible = !entry.object.visible;
      this.requestFrame();
      this.emitSnapshot(true);
    }
  }

  public removeAsset(assetId: string): void {
    const entry = this.assetManager.getEntry(assetId);
    if (!entry || entry.record.source === 'builtin') return;

    const wasRole = entry.record.role;
    if (wasRole === 'character') {
      const removedIds = this.characterManager.removeCharactersByAssetId(assetId);
      for (const rid of removedIds) {
        this.performanceManager.unregisterCharacter(rid);
      }
    } else if (this.activeEnvironmentId === assetId) {
      this.sceneManager.setEnvironmentModel(null);
      this.activeEnvironmentId = null;
    }

    this.assetManager.removeAsset(assetId);

    const sel = this.characterManager.getSelectedEntry();
    this.activeCharacterId = sel?.assetId ?? null;
    if (!sel && wasRole === 'character') {
      this.timeline.setDuration(0);
      this.timeline.stop();
    }

    this.requestFrame();
    this.emitSnapshot(true);
  }

  public clearError(): void {
    this.error = null;
    this.emitSnapshot(true);
  }

  public selectClip(clipName: string): void {
    const ctrl = this.character;
    if (!ctrl) return;
    if (ctrl.isMoving()) {
      ctrl.stopMovement(false);
    }
    const ok = ctrl.animations.selectClip(clipName, {
      crossFade: true,
      fadeDuration: ctrl.getLocomotionSnapshot().config.blendDuration,
    });
    if (!ok) return;
    const duration = ctrl.animations.getActiveDuration();
    this.timeline.setDuration(duration);
    this.timeline.seek(0);
    if (duration > 0) {
      this.resumeInternal();
      this.timeline.play();
    } else {
      this.pauseInternal();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  // ---- Phase 2 Character Locomotion & Blending API ----

  public moveCharacterTo(x: number, z: number, mode: 'walk' | 'run' = 'walk'): void {
    const ctrl = this.character;
    if (!ctrl) return;
    ctrl.moveTo(x, z, mode);
    const dur = ctrl.animations.getActiveDuration();
    if (dur > 0) {
      this.timeline.setDuration(dur);
    }
    if (this.timeline.isPlaying) {
      this.resumeInternal();
    } else if (dur > 0) {
      this.resumeInternal();
      this.timeline.play();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public stopCharacter(): void {
    const ctrl = this.character;
    if (!ctrl) return;
    ctrl.stopMovement(true);
    const dur = ctrl.animations.getActiveDuration();
    if (dur > 0) {
      this.timeline.setDuration(dur);
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCharacterLocomotionMode(mode: LocomotionState): void {
    const ctrl = this.character;
    if (!ctrl) return;
    ctrl.setLocomotionMode(mode);
    const dur = ctrl.animations.getActiveDuration();
    if (dur > 0) {
      this.timeline.setDuration(dur);
      this.resumeInternal();
      this.timeline.play();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setClipRoleMapping(partial: Partial<ClipRoleMapping>): void {
    this.character?.setClipRoleMapping(partial);
    this.emitSnapshot(true);
  }

  public updateLocomotionConfig(partial: Partial<LocomotionConfig>): void {
    this.character?.updateLocomotionConfig(partial);
    this.emitSnapshot(true);
  }

  public setClickToMoveEnabled(enabled: boolean): void {
    this.characterManager.setClickToMoveEnabled(enabled);
    this.emitSnapshot(true);
  }

  public handleStagePointerTap(
    clientX: number,
    clientY: number,
    mode: 'walk' | 'run' = 'walk'
  ): boolean {
    const ctrl = this.character;
    if (!ctrl || !ctrl.isClickToMoveEnabled()) return false;
    const canvas = this.studioRenderer.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_pointerNdc, this.cameraDirector.camera);

    const hits = _raycaster.intersectObject(this.sceneManager.floorMesh, false);
    if (hits.length === 0) return false;

    const pt = hits[0].point;
    this.moveCharacterTo(pt.x, pt.z, mode);
    return true;
  }

  public togglePlayPause(): void {
    if (this.timeline.isPlaying) {
      this.pauseInternal();
    } else {
      if (this.playbackMode === 'script') {
        this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
        if (this.timeline.currentTime === 0) {
          this.applyDeterministicScriptState(0);
        }
      }
      this.resumeInternal();
      this.timeline.play();
      this.audioManager.syncTimeline(this.timeline.currentTime, this.timeline.isPlaying, false);
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public stop(): void {
    this.characterManager.stopAllMovement(false);
    this.characterManager.clearAllInteractions();
    this.performanceManager.stopAll();
    this.timeline.stop();
    this.characterManager.setPaused(true);
    this.performanceManager.setPaused(true);
    this.cameraDirector.setPaused(true);
    this.audioManager.stopAll();
    if (this.playbackMode === 'script') {
      this.applyDeterministicScriptState(0);
    } else {
      this.characterManager.syncAllTimes(0);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public restart(): void {
    this.audioManager.stopAll();
    if (this.playbackMode === 'script') {
      this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
      this.timeline.restart();
      this.applyDeterministicScriptState(0);
    } else {
      this.characterManager.stopAllMovement(false);
      this.timeline.restart();
      this.characterManager.syncAllTimes(0);
    }
    if (this.timeline.isPlaying) {
      this.resumeInternal();
    } else {
      this.pauseInternal();
    }
    this.audioManager.syncTimeline(0, this.timeline.isPlaying, true);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public seek(timeSeconds: number): void {
    this.timeline.seek(timeSeconds);
    if (this.playbackMode === 'script') {
      this.applyDeterministicScriptState(this.timeline.currentTime);
      this.audioManager.syncTimeline(this.timeline.currentTime, this.timeline.isPlaying, true);
    } else {
      this.characterManager.syncAllTimes(this.timeline.currentTime);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setPlaybackSpeed(speed: number): void {
    this.timeline.setSpeed(speed);
    this.characterManager.setGlobalSpeed(speed);
    this.audioManager.setPlaybackRate(speed);
    this.emitSnapshot(true);
  }

  public setLoop(loop: boolean): void {
    this.timeline.setLoop(loop);
    this.characterManager.setLoop(loop);
    this.emitSnapshot(true);
  }

  // ---- Phase 4 & 7 Sequence Manager / Script Engine API ----

  public setPlaybackMode(mode: PlaybackMode): void {
    if (this.playbackMode === mode) return;
    this.playbackMode = mode;
    this.audioManager.stopAll();
    this.pauseInternal();
    if (mode === 'script') {
      this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
      this.timeline.seek(0);
      this.applyDeterministicScriptState(0);
    } else {
      this.characterManager.stopAllMovement(false);
      const dur = this.character?.animations.getActiveDuration() ?? 0;
      this.timeline.setDuration(dur);
      this.timeline.seek(0);
      this.characterManager.syncAllTimes(0);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public playScriptFromStart(): void {
    this.playbackMode = 'script';
    this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
    this.audioManager.stopAll();
    this.timeline.restart();
    this.applyDeterministicScriptState(0);
    this.resumeInternal();
    this.audioManager.syncTimeline(0, this.timeline.isPlaying, true);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public applyScriptJson(jsonText: string): { ok: boolean } {
    const result = this.scriptPlayer.applyJson(jsonText, {
      knownCharacterIds: this.characterManager.getSnapshots().flatMap((c) => [c.id, c.name]),
    });
    if (result.ok) {
      this.sequenceManager.setScenes(this.scriptPlayer.getScenes());
      if (this.playbackMode === 'script') {
        this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
        this.timeline.seek(0);
        this.applyDeterministicScriptState(0);
      }
    }
    this.requestFrame();
    this.emitSnapshot(true);
    return { ok: result.ok };
  }

  public resetScriptToDefault(): void {
    this.scriptPlayer.resetToDefault();
    this.sequenceManager.setScenes(this.scriptPlayer.getScenes());
    if (this.playbackMode === 'script') {
      this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
      this.timeline.seek(0);
      this.applyDeterministicScriptState(0);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  private commitSequenceChange(focusSceneIndex?: number): void {
    const scenes = this.sequenceManager.getScenes();
    this.scriptPlayer.setScenes(scenes);
    if (this.playbackMode === 'script') {
      this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
      const targetTime =
        focusSceneIndex !== undefined
          ? this.sequenceManager.previewSceneStart(focusSceneIndex)
          : Math.min(this.timeline.currentTime, this.scriptPlayer.getTotalDuration());
      this.timeline.seek(targetTime);
      this.applyDeterministicScriptState(targetTime);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public createSequenceScene(): void {
    const created = this.sequenceManager.createScene();
    this.commitSequenceChange(created.index);
  }

  public duplicateSequenceScene(index: number): void {
    const dup = this.sequenceManager.duplicateScene(index);
    if (dup) this.commitSequenceChange(dup.index);
  }

  public reorderSequenceScene(fromIndex: number, toIndex: number): void {
    if (this.sequenceManager.reorderScene(fromIndex, toIndex)) {
      this.commitSequenceChange(toIndex);
    }
  }

  public deleteSequenceScene(index: number): void {
    if (this.sequenceManager.deleteScene(index)) {
      this.commitSequenceChange(Math.max(0, index - 1));
    }
  }

  public updateSequenceScene(index: number, partial: Partial<SceneScript>): void {
    if (this.sequenceManager.updateScene(index, partial)) {
      this.commitSequenceChange();
    }
  }

  public jumpToScene(sceneIndex: number): void {
    const start = this.scriptPlayer.getSceneStart(sceneIndex);
    this.playbackMode = 'script';
    this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
    this.timeline.seek(start);
    this.applyDeterministicScriptState(start);
    this.audioManager.syncTimeline(start, this.timeline.isPlaying, true);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public async addAudioFile(file: File, category: AudioCategory): Promise<void> {
    this.error = null;
    try {
      await this.audioManager.addTrackFromFile(file, category);
      this.emitSnapshot(true);
    } catch (err) {
      this.error = {
        message: err instanceof Error ? err.message : 'Failed to load audio file.',
        timestamp: Date.now(),
      };
      this.emitSnapshot(true);
    }
  }

  public removeAudioTrack(id: string): void {
    this.audioManager.removeTrack(id);
    this.emitSnapshot(true);
  }

  public updateAudioTrack(
    id: string,
    partial: Partial<Pick<AudioTrackRecord, 'volume' | 'muted' | 'startTime' | 'loop' | 'category'>>
  ): void {
    this.audioManager.updateTrack(id, partial);
    this.emitSnapshot(true);
  }

  public setAudioMasterVolume(volume: number): void {
    this.audioManager.setMasterVolume(volume);
    this.emitSnapshot(true);
  }

  public setAudioMuted(muted: boolean): void {
    this.audioManager.setMuted(muted);
    this.emitSnapshot(true);
  }

  // ---- Phase 8 Character Performance & Facial Animation API ----

  public setCharacterExpression(
    characterId: string,
    expression: FacialExpressionType,
    intensity = 0.85,
    transitionDuration = 0.35
  ): void {
    const immediate = !this.timeline.isPlaying;
    this.performanceManager.setExpression(
      characterId,
      expression,
      intensity,
      transitionDuration,
      immediate
    );
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public clearCharacterExpression(characterId: string, transitionDuration = 0.3): void {
    this.performanceManager.clearExpression(
      characterId,
      transitionDuration,
      !this.timeline.isPlaying
    );
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public saveExpressionPreset(preset: Omit<ExpressionPreset, 'id'>): ExpressionPreset {
    const saved = this.performanceManager.saveExpressionPreset(preset);
    this.emitSnapshot(true);
    return saved;
  }

  public removeExpressionPreset(id: string): void {
    this.performanceManager.removeExpressionPreset(id);
    this.emitSnapshot(true);
  }

  public setCharacterGesture(
    characterId: string,
    gesture: GestureType,
    opts?: { intensity?: number; speed?: number; duration?: number; clipName?: string }
  ): void {
    const res = this.performanceManager.setGesture(characterId, gesture, opts);
    const entry = this.characterManager.getEntry(characterId);
    if (res?.clipName && entry) {
      entry.controller.stopMovement(false);
      entry.controller.animations.selectClip(res.clipName, {
        crossFade: true,
        fadeDuration: 0.22,
      });
    }
    if (!this.timeline.isPlaying && res?.available) {
      this.resumeInternal();
      this.timeline.play();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public clearCharacterGesture(characterId: string): void {
    this.performanceManager.clearGesture(characterId);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public addCustomGesture(def: Omit<CustomGestureDefinition, 'id'>): CustomGestureDefinition {
    const created = this.performanceManager.addCustomGesture(def);
    this.emitSnapshot(true);
    return created;
  }

  public removeCustomGesture(id: string): void {
    this.performanceManager.removeCustomGesture(id);
    this.emitSnapshot(true);
  }

  public setCharacterLipSyncEnabled(characterId: string, enabled: boolean): void {
    this.performanceManager.setLipSyncEnabled(characterId, enabled);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCharacterLipSyncIntensity(characterId: string, intensity: number): void {
    this.performanceManager.setLipSyncIntensity(characterId, intensity);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public previewCharacterDialogue(
    characterId: string,
    opts: {
      text: string;
      audioId?: string;
      duration?: number;
      lipSync?: boolean;
      visemes?: VisemeKeyframe[];
    }
  ): void {
    this.audioManager.unlockAudio();
    this.performanceManager.startDialogue(characterId, {
      ...opts,
      elapsedOffset: 0,
    });
    if (opts.audioId) {
      this.audioManager.triggerCue(
        opts.audioId,
        'play',
        undefined,
        0,
        this.timeline.currentTime,
        true
      );
    }
    if (!this.timeline.isPlaying) {
      const dur = Math.max(opts.duration ?? 3, this.timeline.duration);
      if (this.timeline.duration <= 0) this.timeline.setDuration(dur);
      this.resumeInternal();
      this.timeline.play();
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public stopCharacterDialogue(characterId: string): void {
    const ctrl = this.performanceManager.getController(characterId);
    const audioId = ctrl?.getActiveAudioId();
    this.performanceManager.stopDialogue(characterId);
    if (audioId) {
      this.audioManager.triggerCue(
        audioId,
        'stop',
        undefined,
        0,
        this.timeline.currentTime,
        this.timeline.isPlaying
      );
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public applyCharacterPerformance(config: UnifiedPerformanceConfig): void {
    this.performanceManager.applyUnifiedPerformance(config);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  // ---- Phase 5 & 7 Production Export, Project Save/Load & Mobile Quality API ----

  public setQualityPreset(preset: QualityPresetId): void {
    this.studioRenderer.setQualityPreset(preset);
    this.sceneManager.setShadowMapSize(this.studioRenderer.getOptimizationProfile().shadowMapSize);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public startRecording(opts: {
    fps: number;
    bitrateMbps: number;
    recordScript: boolean;
    filenameBase?: string;
  }): boolean {
    const canvas = this.studioRenderer.renderer.domElement;
    this.audioManager.unlockAudio();

    if (opts.recordScript) {
      this.restoreLoopAfterRecord = this.timeline.loop;
      this.timeline.setLoop(false);
      this.playScriptFromStart();
    }

    this.studioRenderer.render(this.sceneManager.scene, this.cameraDirector.camera);

    const audioCapture = this.audioManager.createRecordingAudioStream();
    const ok = this.recorder.start(canvas, {
      fps: opts.fps,
      bitrateMbps: opts.bitrateMbps,
      recordScriptMode: opts.recordScript,
      sceneCount: this.scriptPlayer.getScenes().length,
      filenameBase: opts.filenameBase,
      audioStream: audioCapture.stream,
      audioWarning: audioCapture.warning,
      onReleaseAudio: audioCapture.cleanup,
      onComplete: () => {
        if (this.restoreLoopAfterRecord !== null) {
          this.timeline.setLoop(this.restoreLoopAfterRecord);
          this.restoreLoopAfterRecord = null;
        }
        this.emitSnapshot(true);
      },
    });
    if (!ok) {
      audioCapture.cleanup();
      if (this.restoreLoopAfterRecord !== null) {
        this.timeline.setLoop(this.restoreLoopAfterRecord);
        this.restoreLoopAfterRecord = null;
      }
    }
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
    return ok;
  }

  public stopRecording(): void {
    this.recorder.stop();
    if (this.restoreLoopAfterRecord !== null) {
      this.timeline.setLoop(this.restoreLoopAfterRecord);
      this.restoreLoopAfterRecord = null;
    }
    this.emitSnapshot(true);
  }

  public buildProjectData(name: string, id?: string): StudioProjectData {
    const ctrl = this.character;
    const loc = ctrl?.getLocomotionSnapshot();
    return {
      version: 1,
      id: id || `proj-${Date.now()}`,
      name: name.trim() || 'Untitled Project',
      savedAt: Date.now(),
      lighting: { ...this.lighting },
      cameraConfig: this.cameraDirector.getConfig(),
      cameraFov: Math.round(this.cameraDirector.getFov()),
      activeCameraPreset: this.cameraDirector.getActivePreset(),
      transform: ctrl?.getTransform() ?? { position: { x: 0, y: 0, z: 0 }, rotationYDeg: 0, scale: 1 },
      locomotionConfig: loc
        ? { ...loc.config }
        : {
            walkSpeed: 1.5,
            runSpeed: 3.1,
            blendDuration: 0.28,
            turnSpeedDeg: 320,
            autoRotate: true,
          },
      roleMap: loc ? { ...loc.roleMap } : { idle: null, walk: null, run: null },
      scriptRawJson: this.scriptPlayer.getSnapshot(true).rawJson,
      playbackSpeed: this.timeline.speed,
      loop: this.timeline.loop,
      qualityPreset: this.studioRenderer.getQualityPreset(),
    };
  }

  public async saveProjectLocal(name: string): Promise<void> {
    const project = this.buildProjectData(name);
    await this.db.saveProject(project);
    await this.refreshSavedProjects();
    this.emitSnapshot(true);
  }

  public async loadProjectLocal(id: string): Promise<boolean> {
    const project = await this.db.loadProject(id);
    if (!project) return false;
    this.applyProjectData(project);
    return true;
  }

  public async deleteProjectLocal(id: string): Promise<void> {
    await this.db.deleteProject(id);
    await this.refreshSavedProjects();
    this.emitSnapshot(true);
  }

  public exportProjectJson(name: string): void {
    const project = this.buildProjectData(name);
    const json = serializeProject(project);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = slugifyProjectFilename(project.name);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  public async importProjectFile(file: File): Promise<{ ok: boolean; error: string | null }> {
    try {
      const text = await file.text();
      const parsed = parseProjectJson(text);
      if (!parsed.ok || !parsed.project) {
        this.error = { message: parsed.error ?? 'Invalid project file.', timestamp: Date.now() };
        this.emitSnapshot(true);
        return { ok: false, error: parsed.error };
      }
      this.applyProjectData(parsed.project);
      await this.db.saveProject(parsed.project);
      await this.refreshSavedProjects();
      this.emitSnapshot(true);
      return { ok: true, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read project file.';
      this.error = { message: msg, timestamp: Date.now() };
      this.emitSnapshot(true);
      return { ok: false, error: msg };
    }
  }

  private async refreshSavedProjects(): Promise<void> {
    this.savedProjects = await this.db.listProjects();
    this.emitSnapshot(true);
  }

  private applyProjectData(project: StudioProjectData): void {
    if (project.lighting) {
      this.lighting = { ...this.lighting, ...project.lighting };
      this.sceneManager.applyLighting(this.lighting);
      this.studioRenderer.setExposure(this.lighting.exposure);
      this.studioRenderer.setShadowsEnabled(this.lighting.shadowsEnabled);
    }
    if (project.qualityPreset) {
      this.setQualityPreset(project.qualityPreset);
    }
    const ctrl = this.character;
    if (ctrl && project.transform) {
      ctrl.setTransform(project.transform);
    }
    if (ctrl && project.locomotionConfig) {
      ctrl.updateLocomotionConfig(project.locomotionConfig);
    }
    if (ctrl && project.roleMap) {
      ctrl.setClipRoleMapping(project.roleMap);
    }
    if (project.scriptRawJson) {
      this.scriptPlayer.applyJson(project.scriptRawJson);
      this.sequenceManager.setScenes(this.scriptPlayer.getScenes());
    }
    const bounds = this.getTargetBounds();
    if (project.cameraConfig) {
      this.cameraDirector.updateConfig(project.cameraConfig, bounds);
    }
    if (project.activeCameraPreset) {
      this.cameraDirector.applyPreset(
        project.activeCameraPreset,
        bounds,
        this.getTargetRotationY(),
        true
      );
    }
    if (Number.isFinite(project.cameraFov)) {
      this.cameraDirector.setFov(project.cameraFov);
    }
    this.timeline.setSpeed(project.playbackSpeed || 1);
    this.characterManager.setGlobalSpeed(project.playbackSpeed || 1);
    this.audioManager.setPlaybackRate(project.playbackSpeed || 1);
    this.timeline.setLoop(Boolean(project.loop));
    this.characterManager.setLoop(Boolean(project.loop));
    this.playbackMode = 'script';
    this.pauseInternal();
    this.timeline.setDuration(this.scriptPlayer.getTotalDuration());
    this.timeline.seek(0);
    this.applyDeterministicScriptState(0);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  private resolveClipNameForController(
    ctrl: CharacterController,
    requested: string | null
  ): string | null {
    if (!requested) return null;
    const lower = requested.toLowerCase();
    const matched = ctrl.animations.getClipNames().find((n) => n.toLowerCase() === lower);
    return matched ?? null;
  }

  private applyDeterministicScriptState(globalTime: number): void {
    const locCfg = this.character?.getLocomotionConfig();
    const state = this.scriptPlayer.prepareSeekState(globalTime, locCfg);
    if (!state) return;

    // Optional scene environment switching
    if (state.environmentId !== null && state.environmentId !== this.activeEnvironmentId) {
      if (this.assetManager.getEntry(state.environmentId)) {
        this.activateEnvironment(state.environmentId);
      }
    }

    // Restore lighting
    if (state.lightingEvent) {
      const def = LIGHTING_PRESETS[state.lightingEvent.action];
      if (def) {
        this.lighting = {
          ...this.lighting,
          presetId: state.lightingEvent.action,
          keyIntensity: state.lightingEvent.keyIntensity ?? def.keyIntensity,
          fillIntensity: def.hemiIntensity,
          exposure: state.lightingEvent.exposure ?? def.exposure,
        };
        this.sceneManager.applyLighting(this.lighting);
        this.studioRenderer.setExposure(this.lighting.exposure);
      }
    }

    // Restore every referenced character (plus default) deterministically
    this.performanceManager.beginAllFrames();
    const entries = Object.entries(state.characters);
    for (const [charKey, charState] of entries) {
      const targetEntry =
        charKey === '__default__'
          ? this.characterManager.getSelectedEntry()
          : this.characterManager.getEntry(charKey);
      const targetCtrl = targetEntry?.controller ?? null;
      if (!targetCtrl || !targetEntry) continue;
      const resolvedClip = this.resolveClipNameForController(targetCtrl, charState.clipName);
      targetCtrl.setVisible(charState.visible);
      targetCtrl.setPlaybackSpeed(charState.speed);
      targetCtrl.setInteraction(charState.interactionTargetId, charState.interactionMode);
      const currentTransform = targetCtrl.getTransform();
      const useScriptTransform = charState.hasExplicitTransform !== false;
      targetCtrl.restoreDeterministicState({
        position: useScriptTransform ? charState.position : currentTransform.position,
        rotationYDeg: useScriptTransform
          ? charState.rotationYDeg
          : currentTransform.rotationYDeg,
        moveTarget: charState.moveTarget,
        locomotionMode: charState.locomotionMode,
        currentSpeed: charState.currentSpeed,
        remainingDistance: charState.remainingDistance,
        isMoving: charState.isMoving,
        clipName: resolvedClip,
        clipTime: charState.clipTime,
      });

      const perfCtrl = this.performanceManager.getController(targetEntry.id);
      if (perfCtrl) {
        perfCtrl.setExpression(
          charState.expression,
          charState.expressionIntensity,
          charState.expressionTransitionDuration,
          true
        );
        if (charState.gesture) {
          perfCtrl.setGesture(charState.gesture, {
            intensity: charState.gestureIntensity,
            speed: charState.gestureSpeed,
            duration: charState.gestureDuration,
            clipName: charState.gestureClip ?? undefined,
            customDefinitions: this.performanceManager.getSnapshot().customGestures,
          });
          perfCtrl.setLocalGestureElapsed(charState.gestureElapsed);
        } else {
          perfCtrl.clearGesture();
        }
        perfCtrl.setLipSyncEnabled(charState.lipSyncEnabled);
        perfCtrl.setLipSyncIntensity(charState.lipSyncIntensity);
        if (charState.activeDialogueText) {
          perfCtrl.startDialogue({
            text: charState.activeDialogueText,
            audioId: charState.activeAudioId ?? undefined,
            duration: charState.dialogueDuration,
            lipSync: charState.lipSyncEnabled,
            visemes: charState.dialogueVisemes,
            elapsedOffset: charState.dialogueElapsed,
          });
          const amp = charState.activeAudioId
            ? this.audioManager.getTrackAmplitude(charState.activeAudioId)
            : 0;
          perfCtrl.seekDialogueAndEvaluate(charState.dialogueElapsed, amp);
        } else {
          perfCtrl.stopDialogue();
        }
      }
    }

    // Restore camera targeting, keyframes, and pose
    this.cameraDirector.setTargetCharacterId(state.activeCameraTargetCharacterId);
    if (state.cameraKeyframes.length > 0) {
      this.cameraDirector.setKeyframes(state.cameraKeyframes);
      this.cameraDirector.applyKeyframesAt(state.localTime, (id) =>
        this.characterManager.getTargetCenter(id)
      );
    } else {
      this.cameraDirector.clearKeyframes();
      const targetId = state.activeCameraTargetCharacterId;
      const bounds = this.getTargetBounds(targetId);
      if (state.cameraEvent) {
        const ev = state.cameraEvent;
        if (ev.duration !== undefined && ev.duration > 0) {
          this.cameraDirector.updateConfig({ transitionDuration: ev.duration }, bounds);
        }
        if (ev.compositionOffset) {
          this.cameraDirector.setCompositionOffset({
            x: ev.compositionOffset[0],
            y: ev.compositionOffset[1],
            z: ev.compositionOffset[2],
          });
        }
        if (ev.action === 'moveTo' && ev.position) {
          const tgt = Array.isArray(ev.target)
            ? { x: ev.target[0], y: ev.target[1], z: ev.target[2] }
            : ev.targetCharacterId
              ? this.characterManager.getTargetCenter(ev.targetCharacterId) ?? undefined
              : undefined;
          this.cameraDirector.moveToCoordinates(
            { x: ev.position[0], y: ev.position[1], z: ev.position[2] },
            tgt,
            ev.fov,
            'cut'
          );
        } else if (ev.action !== 'keyframes') {
          this.cameraDirector.applyPreset(
            ev.action as CameraPresetId,
            bounds,
            this.getTargetRotationY(targetId),
            true
          );
          if (ev.fov !== undefined) {
            this.cameraDirector.setFov(ev.fov);
          }
          if (ev.action === 'orbit' && state.cameraElapsedSec > 0) {
            const cfg = this.cameraDirector.getConfig();
            this.cameraDirector.setOrbitAngleDeg(
              this.cameraDirector.getOrbitAngleDeg() + cfg.orbitSpeedDeg * state.cameraElapsedSec
            );
            this.cameraDirector.snapOrbitPose(bounds);
          }
        }
      }
    }

    this.audioManager.applyCueOverrides(state.audioCues);
  }

  private executeScriptSync(globalTime: number, isSeek: boolean): void {
    this.scriptPlayer.syncToTime(
      globalTime,
      {
        onSceneChange: (_idx, scene) => {
          if (scene.environmentId && this.assetManager.getEntry(scene.environmentId)) {
            this.activateEnvironment(scene.environmentId);
          }
          if (scene.cameraSetup?.keyframes && scene.cameraSetup.keyframes.length > 0) {
            this.cameraDirector.setKeyframes(scene.cameraSetup.keyframes);
          }
          if (scene.cameraSetup?.targetCharacterId) {
            this.cameraDirector.setTargetCharacterId(scene.cameraSetup.targetCharacterId);
          }
        },
        onExecuteEvent: (event) => {
          this.handleScriptEvent(event);
        },
      },
      isSeek
    );
  }

  private handleScriptEvent(event: SceneEvent): void {
    if (event.type === 'camera') {
      const targetId =
        event.targetCharacterId ??
        (typeof event.target === 'string' && event.target !== 'character'
          ? event.target
          : this.cameraDirector.getTargetCharacterId());
      this.cameraDirector.setTargetCharacterId(targetId ?? null);

      if (event.action === 'keyframes' && event.keyframes) {
        this.cameraDirector.setKeyframes(event.keyframes);
        return;
      }

      this.cameraDirector.clearKeyframes();
      const bounds = this.getTargetBounds(targetId);
      if (event.duration !== undefined && event.duration > 0) {
        this.cameraDirector.updateConfig({ transitionDuration: event.duration }, bounds);
      }
      if (event.compositionOffset) {
        this.cameraDirector.setCompositionOffset({
          x: event.compositionOffset[0],
          y: event.compositionOffset[1],
          z: event.compositionOffset[2],
        });
      }
      if (event.action === 'moveTo' && event.position) {
        const tgt = Array.isArray(event.target)
          ? { x: event.target[0], y: event.target[1], z: event.target[2] }
          : targetId
            ? this.characterManager.getTargetCenter(targetId) ?? undefined
            : undefined;
        this.cameraDirector.moveToCoordinates(
          { x: event.position[0], y: event.position[1], z: event.position[2] },
          tgt,
          event.fov,
          event.transition
        );
      } else {
        this.cameraDirector.applyPreset(
          event.action as CameraPresetId,
          bounds,
          this.getTargetRotationY(targetId),
          event.transition === 'cut'
        );
        if (event.fov !== undefined) {
          this.cameraDirector.setFov(event.fov);
        }
      }
      return;
    }

    if (event.type === 'character') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      const ctrl = actorEntry?.controller ?? null;
      if (!ctrl) return;

      if (event.action === 'moveTo' && event.target) {
        const modeHint = event.animation?.toLowerCase().includes('run') ? 'run' : 'walk';
        ctrl.moveTo(event.target[0], event.target[2], modeHint);
      } else if (event.action === 'play' && event.animation) {
        const matched = this.resolveClipNameForController(ctrl, event.animation);
        if (matched) {
          ctrl.stopMovement(false);
          ctrl.animations.selectClip(matched, { crossFade: true, fadeDuration: 0.25 });
        }
      } else if (event.action === 'idle' || event.action === 'walk' || event.action === 'run') {
        ctrl.setLocomotionMode(event.action);
      } else if (event.action === 'stop') {
        ctrl.stopMovement(true);
      } else if (event.action === 'rotate' && event.rotationY !== undefined) {
        ctrl.setTransform({ rotationYDeg: event.rotationY });
      } else if (event.action === 'show') {
        ctrl.setVisible(true);
      } else if (event.action === 'hide') {
        ctrl.setVisible(false);
      } else if (event.action === 'speed' && event.speed !== undefined) {
        ctrl.setPlaybackSpeed(event.speed);
      } else if (
        (event.action === 'talk' || event.action === 'interact' || event.action === 'lookAt') &&
        event.targetCharacter &&
        actorEntry
      ) {
        this.characterManager.triggerInteraction(
          actorEntry.id,
          event.targetCharacter,
          event.action === 'lookAt' ? 'lookAt' : 'talk'
        );
      } else if (event.action === 'reset') {
        ctrl.resetTransform();
      }
      return;
    }

    if (event.type === 'lighting') {
      const def = LIGHTING_PRESETS[event.action];
      if (!def) return;
      this.lighting = {
        ...this.lighting,
        presetId: event.action,
        keyIntensity: event.keyIntensity ?? def.keyIntensity,
        fillIntensity: def.hemiIntensity,
        exposure: event.exposure ?? def.exposure,
      };
      this.sceneManager.applyLighting(this.lighting);
      this.studioRenderer.setExposure(this.lighting.exposure);
      return;
    }

    if (event.type === 'dialogue') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      const audioRef = event.audioId ?? event.audioTrackId;
      if (actorEntry) {
        if (event.gesture) {
          const res = this.performanceManager.setGesture(actorEntry.id, event.gesture, {
            duration: event.duration,
          });
          if (res?.clipName) {
            actorEntry.controller.animations.selectClip(res.clipName, {
              crossFade: true,
              fadeDuration: 0.25,
            });
          }
        } else {
          const clip = actorEntry.controller.findClipMatching(['talk', 'speak', 'wave', 'gesture']);
          if (clip) {
            actorEntry.controller.animations.selectClip(clip, {
              crossFade: true,
              fadeDuration: 0.25,
            });
          }
        }
        if (event.emotion) {
          this.performanceManager.setExpression(
            actorEntry.id,
            event.emotion,
            event.emotionIntensity ?? 0.8,
            0.35
          );
        }
        this.performanceManager.startDialogue(actorEntry.id, {
          text: event.text,
          audioId: audioRef,
          duration: event.duration,
          lipSync: event.lipSync ?? true,
          visemes: event.visemes,
        });
      }
      if (audioRef) {
        this.audioManager.triggerCue(
          audioRef,
          'play',
          event.volume,
          0,
          this.timeline.currentTime,
          this.timeline.isPlaying
        );
      }
      return;
    }

    if (event.type === 'expression') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        this.performanceManager.setExpression(
          actorEntry.id,
          event.expression,
          event.intensity ?? 0.85,
          event.transitionDuration ?? 0.35
        );
      }
      return;
    }

    if (event.type === 'clearExpression') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        this.performanceManager.clearExpression(
          actorEntry.id,
          event.transitionDuration ?? 0.3
        );
      }
      return;
    }

    if (event.type === 'gesture') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        const res = this.performanceManager.setGesture(actorEntry.id, event.gesture, {
          intensity: event.intensity,
          speed: event.speed,
          duration: event.duration,
          clipName: event.clipName,
        });
        if (res?.clipName) {
          actorEntry.controller.animations.selectClip(res.clipName, {
            crossFade: true,
            fadeDuration: 0.25,
          });
        }
      }
      return;
    }

    if (event.type === 'clearGesture') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        this.performanceManager.clearGesture(actorEntry.id);
      }
      return;
    }

    if (event.type === 'lipSync') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        this.performanceManager.setLipSyncEnabled(actorEntry.id, event.enabled);
        if (event.intensity !== undefined) {
          this.performanceManager.setLipSyncIntensity(actorEntry.id, event.intensity);
        }
        if (event.text) {
          this.performanceManager.startDialogue(actorEntry.id, {
            text: event.text,
            audioId: event.audioId,
            duration: event.duration,
            lipSync: event.enabled,
            visemes: event.visemes,
          });
        }
      }
      return;
    }

    if (event.type === 'performance') {
      const actorEntry = event.characterId
        ? this.characterManager.getEntry(event.characterId)
        : this.characterManager.getSelectedEntry();
      if (actorEntry) {
        this.performanceManager.applyUnifiedPerformance({
          characterId: actorEntry.id,
          emotion: event.emotion,
          gesture: event.gesture,
          dialogue: event.dialogue,
        });
        if (event.dialogue?.audioId) {
          this.audioManager.triggerCue(
            event.dialogue.audioId,
            'play',
            undefined,
            0,
            this.timeline.currentTime,
            this.timeline.isPlaying
          );
        }
      }
      return;
    }

    if (event.type === 'audio') {
      this.audioManager.triggerCue(
        event.trackId,
        event.action,
        event.volume,
        event.offset ?? 0,
        this.timeline.currentTime,
        this.timeline.isPlaying
      );
    }
  }

  public setTransform(next: Partial<CharacterTransform>): void {
    this.character?.setTransform(next);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public resetTransform(): void {
    const ctrl = this.character;
    if (!ctrl) return;
    ctrl.resetTransform();
    const bounds = ctrl.getWorldBoundingBox(_boundsBox);
    this.cameraDirector.applyPreset('establishing', bounds, 0, false);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setShowSkeleton(visible: boolean): void {
    this.character?.setShowSkeleton(visible);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  // ---- Phase 3 & 7 Advanced Camera Director API ----

  public setCameraPreset(presetId: CameraPresetId): void {
    const bounds = this.getTargetBounds();
    this.cameraDirector.clearKeyframes();
    this.cameraDirector.applyPreset(
      presetId,
      bounds,
      this.getTargetRotationY(),
      !this.timeline.isPlaying
    );
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public resetCamera(): void {
    this.cameraDirector.clearKeyframes();
    const bounds = this.getTargetBounds();
    if (!this.timeline.isPlaying) {
      this.cameraDirector.applyPreset('establishing', bounds, this.getTargetRotationY(), true);
    } else {
      this.cameraDirector.resetView(bounds, this.getTargetRotationY());
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCameraFov(fov: number): void {
    this.cameraDirector.setFov(fov);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCameraFocalLength(mm: number): void {
    this.cameraDirector.setFocalLengthMm(mm);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCameraTransitionMode(mode: CameraTransitionMode): void {
    this.cameraDirector.setTransitionMode(mode);
    this.emitSnapshot(true);
  }

  public setCameraTrackingMode(mode: CameraTrackingMode): void {
    const bounds = this.getTargetBounds();
    this.cameraDirector.setTrackingMode(mode, bounds);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCameraTargetCharacter(characterId: string | null): void {
    this.cameraDirector.setTargetCharacterId(characterId);
    const bounds = this.getTargetBounds(characterId);
    if (this.cameraDirector.getConfig().trackingMode !== 'none') {
      this.cameraDirector.updateConfig({}, bounds);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public setCameraCompositionOffset(offset: Vector3Tuple): void {
    this.cameraDirector.setCompositionOffset(offset);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public captureCameraKeyframe(transition: CameraTransitionMode = 'smooth'): void {
    const camSnap = this.cameraDirector.getSnapshot();
    const kf: CameraKeyframe = {
      id: `kf-${Date.now().toString(36)}`,
      time: Math.round(this.timeline.currentTime * 100) / 100,
      position: { ...camSnap.position },
      target: { ...camSnap.target },
      fov: camSnap.fov,
      transition,
      lookAtTarget: camSnap.targetCharacterId ?? undefined,
      compositionOffset: camSnap.config.compositionOffset
        ? { ...camSnap.config.compositionOffset }
        : undefined,
    };
    this.cameraDirector.addKeyframe(kf);
    this.emitSnapshot(true);
  }

  public removeCameraKeyframe(id: string): void {
    this.cameraDirector.removeKeyframe(id);
    this.emitSnapshot(true);
  }

  public clearCameraKeyframes(): void {
    this.cameraDirector.clearKeyframes();
    this.emitSnapshot(true);
  }

  public updateCameraConfig(partial: Partial<CameraDirectorConfig>): void {
    const bounds = this.getTargetBounds();
    this.cameraDirector.updateConfig(partial, bounds);
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public moveCameraTo(
    pos: Vector3Tuple,
    target?: Vector3Tuple,
    fov?: number,
    overrideMode?: CameraTransitionMode
  ): void {
    this.cameraDirector.moveToCoordinates(
      pos,
      target,
      fov,
      !this.timeline.isPlaying ? 'cut' : overrideMode
    );
    this.lastTickTime = performance.now();
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public applyLightingPreset(presetId: LightingPresetId): void {
    const def = LIGHTING_PRESETS[presetId];
    this.lighting = {
      ...this.lighting,
      presetId,
      keyIntensity: def.keyIntensity,
      fillIntensity: def.hemiIntensity,
      exposure: def.exposure,
    };
    this.sceneManager.applyLighting(this.lighting);
    this.studioRenderer.setExposure(this.lighting.exposure);
    this.requestFrame();
    this.emitSnapshot(true);
  }

  public updateLighting(partial: Partial<LightingConfig>): void {
    this.lighting = { ...this.lighting, ...partial };
    this.sceneManager.applyLighting(this.lighting);
    if (partial.exposure !== undefined) {
      this.studioRenderer.setExposure(this.lighting.exposure);
    }
    if (partial.shadowsEnabled !== undefined) {
      this.studioRenderer.setShadowsEnabled(this.lighting.shadowsEnabled);
    }
    this.requestFrame();
    this.emitSnapshot(true);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.studioRenderer.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 90);
    }
  }

  public requestFrame(): void {
    if (this.disposed || this.contextLost) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) {
        this.renderBusy = false;
        return;
      }

      this.renderDirty = false;
      const now = performance.now();
      const deltaSec = Math.min(0.1, Math.max(0, (now - this.lastTickTime) / 1000));
      this.lastTickTime = now;

      let keepRunning = false;
      const optProfile = this.studioRenderer.getOptimizationProfile();

      // Strictly freeze character locomotion, animation, camera motion/orbit/keyframes,
      // audio playback, and script progression whenever MasterTimeline is paused.
      if (this.timeline.isPlaying) {
        this.performanceManager.beginAllFrames();
        const anyCharActive = this.characterManager.updateAll(deltaSec, {
          advanceAnimations: false,
          throttleHidden: optProfile.throttleHiddenAnimations,
        });

        const selectedCtrl = this.character;
        if (anyCharActive && this.playbackMode === 'clip' && selectedCtrl) {
          const activeDur = selectedCtrl.animations.getActiveDuration();
          if (activeDur > 0 && Math.abs(this.timeline.duration - activeDur) > 0.01) {
            this.timeline.setDuration(activeDur);
          }
        }

        const progressed = this.timeline.tick(deltaSec);
        if (progressed) {
          if (this.playbackMode === 'script') {
            if (this.timeline.lastTickLooped) {
              this.audioManager.clearCueOverrides();
              this.applyDeterministicScriptState(this.timeline.currentTime);
            } else {
              this.executeScriptSync(this.timeline.currentTime, false);
            }
            this.characterManager.updateAll(deltaSec, {
              advanceAnimations: true,
              throttleHidden: optProfile.throttleHiddenAnimations,
            });
            this.audioManager.syncTimeline(this.timeline.currentTime, this.timeline.isPlaying, false);

            // Evaluate camera keyframes against scene local time if present
            const scriptSnap = this.scriptPlayer.getSnapshot(true);
            if (this.cameraDirector.getKeyframes().length > 0) {
              this.cameraDirector.applyKeyframesAt(scriptSnap.sceneLocalTime, (id) =>
                this.characterManager.getTargetCenter(id)
              );
            }

            if (this.recorder.isRecordingScript()) {
              const total = Math.max(0.01, scriptSnap.totalDuration);
              this.recorder.updateSequenceProgress({
                progress: this.timeline.currentTime / total,
                activeSceneIndex: scriptSnap.activeSceneIndex,
                activeSceneName: scriptSnap.activeSceneName,
                sceneCount: scriptSnap.scenes.length,
              });
            }
          } else if (
            selectedCtrl &&
            (selectedCtrl.animations.isBlending() || selectedCtrl.isMoving() || anyCharActive)
          ) {
            this.characterManager.updateAll(deltaSec, {
              advanceAnimations: true,
              throttleHidden: optProfile.throttleHiddenAnimations,
            });
            const dur = selectedCtrl.animations.getActiveDuration();
            if (dur > 0) {
              this.timeline.setDuration(dur);
              this.timeline.seek(selectedCtrl.animations.getActionTime() % dur);
            }
          } else {
            this.characterManager.syncAllTimes(this.timeline.currentTime);
          }
          keepRunning = this.timeline.isPlaying;
        }

        // Apply layered performance state AFTER AnimationMixer updates
        this.performanceManager.updateAll(deltaSec, (audioId) =>
          this.audioManager.getTrackAmplitude(audioId)
        );

        if (!this.timeline.isPlaying) {
          this.pauseInternal();
          if (this.recorder.isRecordingScript()) {
            this.stopRecording();
          }
        } else {
          const targetId = this.cameraDirector.getTargetCharacterId();
          const subjectBounds = this.getTargetBounds(targetId);
          const subjectMoving = targetId
            ? this.characterManager.getEntry(targetId)?.controller.isMoving() ?? false
            : this.character?.isMoving() ?? false;
          const camActive =
            this.cameraDirector.getKeyframes().length === 0
              ? this.cameraDirector.update(
                  deltaSec,
                  subjectBounds,
                  this.getTargetRotationY(targetId),
                  subjectMoving
                )
              : true;

          if (
            anyCharActive ||
            camActive ||
            this.cameraDirector.isOrbiting() ||
            this.recorder.getSnapshot().isRecording
          ) {
            keepRunning = true;
          }
        }
      } else {
        // Re-apply frozen performance pose cleanly without advancing timers
        this.performanceManager.beginAllFrames();
        this.performanceManager.updateAll(0);
      }

      const recSnap = this.recorder.getSnapshot();
      if (recSnap.isRecording && !recSnap.isPaused) {
        keepRunning = true;
      }

      this.studioRenderer.render(this.sceneManager.scene, this.cameraDirector.camera);

      this.fpsSamples += 1;
      this.fpsAccumMs += deltaSec * 1000;
      let fpsUpdated = false;
      if (this.fpsAccumMs >= 500) {
        this.measuredFps = Math.round((this.fpsSamples * 1000) / this.fpsAccumMs);
        this.fpsSamples = 0;
        this.fpsAccumMs = 0;
        fpsUpdated = true;
      }

      if (keepRunning || fpsUpdated) {
        this.emitSnapshot(false);
      }

      const finish = () => {
        this.renderBusy = false;
        if (this.disposed) return;
        if (this.renderDirty || keepRunning) {
          this.requestFrame();
        }
      };

      if (this.studioRenderer.capabilities.isSoftwareGl) {
        this.afterDraw(finish);
      } else {
        finish();
      }
    });
  }

  // ---- Phase 9 AI Production Workflow & Asset Intelligence API ----

  private buildProductionInputBase(story: ProductionStory): Omit<ProductionPackageBuildInput, 'mode'> {
    const spawnedCharacters = this.characterManager.getSnapshots().map((c) => ({
      characterId: c.id,
      name: c.name,
      assetId: c.assetId,
      position: { ...c.transform.position },
      rotationYDeg: c.transform.rotationYDeg,
      visible: c.visible,
      speed: c.playbackSpeed,
    }));

    return {
      projectName: story.title.trim() || 'Cinematic Studio Production',
      fps: 30,
      qualityPreset: this.studioRenderer.getQualityPreset(),
      activeEnvironmentId: this.activeEnvironmentId,
      spawnedCharacters,
      scenes: this.scriptPlayer.getScenes(),
      story,
      assetEntries: this.assetManager.getEntries(),
      audioEntries: this.audioManager.getAssetEntries(),
    };
  }

  public getAssetInspectionReport(): AssetInspectionReport {
    return buildInspectionReport(
      this.assetManager.getEntries(),
      this.audioManager.getAssetEntries()
    );
  }

  public getProductionAssetCatalog(
    mode: 'complete' | 'lightweight' = 'complete'
  ): ProductionAssetCatalog {
    return buildAssetCatalog(this.getAssetInspectionReport(), mode);
  }

  public estimateProductionPackage(
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ): { estimatedBytes: number; mediaCount: number; externalRefCount: number } {
    return estimatePackageSizeSummary(this.buildProductionInputBase(story), mode);
  }

  public async prepareProductionPackageFiles(
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ): Promise<BuiltProductionPackageFiles> {
    return prepareProductionPackage({
      ...this.buildProductionInputBase(story),
      mode,
    });
  }

  public async exportProductionPackageZip(
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ): Promise<{ filename: string; bytes: Uint8Array; preview: ProductionPackagePreview }> {
    const pkg = await this.prepareProductionPackageFiles(mode, story);
    const bytes = encodeProductionPackageZip(pkg);
    const filename = buildPackageZipFilename(story.title || 'cinematic-studio', mode);
    return { filename, bytes, preview: pkg.preview };
  }

  public async previewImportedProductionZip(file: File): Promise<ZipImportPreview> {
    const buf = new Uint8Array(await file.arrayBuffer());
    const catalog = this.getProductionAssetCatalog('lightweight');
    const spawnedCharacters = this.characterManager.getSnapshots().map((c) => ({
      characterId: c.id,
      name: c.name,
      assetId: c.assetId,
    }));
    return inspectAndValidateProductionZip(buf, file.name, {
      currentScenes: this.scriptPlayer.getScenes(),
      catalog,
      spawnedCharacters,
    });
  }

  public validateProductionScriptJson(jsonText: string): ProductionValidationResult {
    const catalog = this.getProductionAssetCatalog('lightweight');
    const spawnedCharacters = this.characterManager.getSnapshots().map((c) => ({
      characterId: c.id,
      name: c.name,
      assetId: c.assetId,
    }));
    let rawScript: unknown;
    try {
      rawScript = JSON.parse(jsonText);
    } catch (err) {
      return {
        status: 'invalid',
        errors: [
          {
            severity: 'error',
            code: 'INVALID_JSON',
            message: err instanceof Error ? err.message : 'Invalid JSON syntax.',
          },
        ],
        warnings: [],
        checkedAssets: 0,
        checkedScenes: 0,
        checkedEvents: 0,
        checksRun: ['json-parse'],
        skippedChecks: ['script-version', 'scene-uniqueness', 'event-validation'],
      };
    }

    const parsed = parseAndValidateScript(jsonText, {
      knownCharacterIds: [
        ...catalog.characters.flatMap((c) => [c.id, c.name]),
        ...spawnedCharacters.flatMap((s) => [s.characterId, s.name]),
      ],
    });
    return validateProduction({
      rawScript,
      scenes: parsed.ok ? parsed.scenes : undefined,
      catalog,
      spawnedCharacters,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHide);
    }
    this.listeners.clear();
    this.recorder.dispose();
    this.audioManager.dispose();
    this.performanceManager.dispose();
    this.characterManager.dispose();
    this.assetManager.disposeAll();
    this.cameraDirector.dispose();
    this.sceneManager.dispose();
    this.studioRenderer.dispose();
  }
}
