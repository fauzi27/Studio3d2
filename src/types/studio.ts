export type AppMode = 'studio' | 'cinema';

export type AssetRole = 'character' | 'environment' | 'prop';

export type AssetSource = 'builtin' | 'file' | 'url';

export type LightingPresetId = 'studio-warm' | 'cool-noir' | 'high-key' | 'sunset-rim';

export type CameraPresetId =
  | 'establishing'
  | 'wide'
  | 'medium'
  | 'closeup'
  | 'extreme-closeup'
  | 'front'
  | 'side'
  | 'back-tracking'
  | 'front-tracking'
  | 'orbit'
  | 'low'
  | 'high';

export type CameraTransitionMode = 'smooth' | 'cut';

export type CameraTrackingMode = 'none' | 'follow' | 'back-tracking' | 'front-tracking' | 'orbit';

export interface CameraKeyframe {
  id: string;
  time: number;
  duration?: number;
  position: Vector3Tuple;
  target: Vector3Tuple;
  rotation?: Vector3Tuple;
  fov: number;
  transition: CameraTransitionMode;
  lookAtTarget?: string | Vector3Tuple;
  compositionOffset?: Vector3Tuple;
}

export interface CameraDirectorConfig {
  transitionMode: CameraTransitionMode;
  transitionDuration: number;
  trackingMode: CameraTrackingMode;
  lookAtCharacter: boolean;
  followDistance: number;
  cameraHeight: number;
  lookAtOffsetY: number;
  orbitSpeedDeg: number;
  targetCharacterId?: string | null;
  compositionOffset?: Vector3Tuple;
  shotDuration?: number;
}

export interface CameraSnapshot {
  activePreset: CameraPresetId | null;
  fov: number;
  focalLengthMm: number;
  isTransitioning: boolean;
  position: Vector3Tuple;
  target: Vector3Tuple;
  config: CameraDirectorConfig;
  targetCharacterId: string | null;
  keyframes: CameraKeyframe[];
}

export type MobileSheetTab = 'none' | 'assets' | 'inspector';

export type InspectorSection =
  | 'cast'
  | 'performance'
  | 'animation'
  | 'transform'
  | 'camera'
  | 'script'
  | 'lighting';

export type PlaybackMode = 'clip' | 'script';

export type ScriptEventType =
  | 'camera'
  | 'character'
  | 'lighting'
  | 'audio'
  | 'dialogue'
  | 'transition'
  | 'expression'
  | 'gesture'
  | 'lipSync'
  | 'performance'
  | 'clearExpression'
  | 'clearGesture';

export type FacialExpressionType =
  | 'neutral'
  | 'happy'
  | 'sad'
  | 'angry'
  | 'surprised'
  | 'fear'
  | 'confused'
  | 'thinking'
  | 'laughing'
  | 'crying';

export type VisemeType =
  | 'Rest'
  | 'AI'
  | 'E'
  | 'O'
  | 'U'
  | 'FV'
  | 'MBP'
  | 'L'
  | 'WQ'
  | 'TH';

export type GestureType =
  | 'idle'
  | 'talking'
  | 'explaining'
  | 'pointing'
  | 'waving'
  | 'nodding'
  | 'shaking-head'
  | 'thinking'
  | 'laughing'
  | 'clapping'
  | 'greeting'
  | 'walking-while-talking';

export type FacialRigMode =
  | 'morph-targets'
  | 'facial-bones'
  | 'procedural-fallback'
  | 'none';

export type LipSyncMode = 'viseme-keyframes' | 'text-heuristic' | 'amplitude-fallback' | 'off';

export interface VisemeKeyframe {
  time: number;
  viseme: VisemeType;
  weight?: number;
}

export interface ExpressionPreset {
  id: string;
  name: string;
  expression: FacialExpressionType;
  intensity: number;
  transitionDuration: number;
}

export interface ExpressionMappingEntry {
  targetName: string;
  weight: number;
}

export interface FacialRigInfo {
  mode: FacialRigMode;
  morphTargetNames: string[];
  facialBoneNames: string[];
  expressionMap: Partial<Record<FacialExpressionType, ExpressionMappingEntry[]>>;
  visemeMap: Partial<Record<VisemeType, ExpressionMappingEntry[]>>;
  hasJawBone: boolean;
  hasHeadBone: boolean;
  note: string;
}

export interface GestureDefinition {
  type: GestureType;
  label: string;
  description: string;
  clipKeywords: string[];
  defaultDuration: number;
  supportsProceduralFallback: boolean;
  blendWithLocomotion: boolean;
  upperBodyOnly: boolean;
}

export interface CustomGestureDefinition {
  id: string;
  label: string;
  gestureType: GestureType;
  clipName: string;
  defaultDuration: number;
  defaultWeight: number;
  defaultSpeed: number;
}

export interface CharacterPerformanceEmotionConfig {
  type: FacialExpressionType;
  intensity: number;
  transitionDuration?: number;
}

export interface CharacterPerformanceGestureConfig {
  type: GestureType;
  intensity: number;
  speed?: number;
  duration?: number;
  clipName?: string;
}

export interface CharacterPerformanceDialogueConfig {
  text: string;
  audioId?: string;
  lipSync: boolean;
  duration?: number;
  visemes?: VisemeKeyframe[];
  phonemeProvider?: string;
}

export interface UnifiedPerformanceConfig {
  characterId: string;
  emotion?: CharacterPerformanceEmotionConfig;
  gesture?: CharacterPerformanceGestureConfig;
  dialogue?: CharacterPerformanceDialogueConfig;
}

export interface CharacterPerformanceSnapshot {
  characterId: string;
  characterName: string;
  rigInfo: FacialRigInfo;
  activeExpression: FacialExpressionType;
  targetExpression: FacialExpressionType;
  expressionIntensity: number;
  expressionTransitionDuration: number;
  expressionWeights: Partial<Record<FacialExpressionType, number>>;
  activeGesture: GestureType | null;
  activeGestureClip: string | null;
  gestureAvailable: boolean;
  gestureFallbackActive: boolean;
  gestureStatusMessage: string | null;
  gestureWeight: number;
  gestureSpeed: number;
  gestureDuration: number;
  gestureElapsed: number;
  lipSyncEnabled: boolean;
  lipSyncMode: LipSyncMode;
  lipSyncIntensity: number;
  activeViseme: VisemeType;
  activeVisemeWeight: number;
  activeDialogueText: string | null;
  activeAudioId: string | null;
  isSpeaking: boolean;
}

export interface PerformanceStudioSnapshot {
  characters: Record<string, CharacterPerformanceSnapshot>;
  expressionPresets: ExpressionPreset[];
  customGestures: CustomGestureDefinition[];
  supportedAudioFormats: string[];
}

export interface SceneCameraEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'camera';
  action: string;
  duration?: number;
  transition?: CameraTransitionMode;
  target?: string | [number, number, number];
  targetCharacterId?: string;
  position?: [number, number, number];
  rotation?: [number, number, number];
  compositionOffset?: [number, number, number];
  fov?: number;
  keyframes?: CameraKeyframe[];
}

export interface SceneCharacterEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'character';
  characterId?: string;
  targetCharacter?: string;
  action: string;
  duration?: number;
  target?: [number, number, number];
  animation?: string;
  rotationY?: number;
  speed?: number;
  visible?: boolean;
}

export interface SceneLightingEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'lighting';
  action: LightingPresetId;
  duration?: number;
  exposure?: number;
  keyIntensity?: number;
}

export interface SceneAudioEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'audio';
  action: 'play' | 'stop';
  trackId: string;
  duration?: number;
  volume?: number;
  offset?: number;
}

export interface SceneDialogueEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'dialogue';
  characterId?: string;
  speaker?: string;
  text: string;
  duration?: number;
  audioTrackId?: string;
  audioId?: string;
  volume?: number;
  lipSync?: boolean;
  emotion?: FacialExpressionType;
  emotionIntensity?: number;
  gesture?: GestureType;
  visemes?: VisemeKeyframe[];
}

export interface SceneTransitionEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'transition';
  action: 'cut' | 'fade' | 'dissolve';
  duration?: number;
}

export interface SceneExpressionEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'expression';
  characterId?: string;
  expression: FacialExpressionType;
  intensity?: number;
  duration?: number;
  transitionDuration?: number;
}

export interface SceneGestureEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'gesture';
  characterId?: string;
  gesture: GestureType;
  duration?: number;
  intensity?: number;
  speed?: number;
  clipName?: string;
}

export interface SceneLipSyncEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'lipSync';
  characterId?: string;
  enabled: boolean;
  intensity?: number;
  duration?: number;
  audioId?: string;
  text?: string;
  visemes?: VisemeKeyframe[];
}

export interface ScenePerformanceEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'performance';
  characterId?: string;
  duration?: number;
  emotion?: CharacterPerformanceEmotionConfig;
  gesture?: CharacterPerformanceGestureConfig;
  dialogue?: CharacterPerformanceDialogueConfig;
}

export interface SceneClearExpressionEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'clearExpression';
  characterId?: string;
  transitionDuration?: number;
}

export interface SceneClearGestureEvent {
  id?: string;
  dependsOn?: string;
  time: number;
  type: 'clearGesture';
  characterId?: string;
}

export type SceneEvent =
  | SceneCameraEvent
  | SceneCharacterEvent
  | SceneLightingEvent
  | SceneAudioEvent
  | SceneDialogueEvent
  | SceneTransitionEvent
  | SceneExpressionEvent
  | SceneGestureEvent
  | SceneLipSyncEvent
  | ScenePerformanceEvent
  | SceneClearExpressionEvent
  | SceneClearGestureEvent;

export interface SceneCharacterInitialState {
  position: [number, number, number];
  rotationYDeg?: number;
  scale?: number;
  visible?: boolean;
  speed?: number;
}

export interface SceneCameraSetup {
  preset?: CameraPresetId;
  position?: [number, number, number];
  target?: string | [number, number, number];
  targetCharacterId?: string;
  fov?: number;
  keyframes?: CameraKeyframe[];
}

export interface SceneScript {
  sceneId?: string;
  name: string;
  duration: number;
  transitionDuration?: number;
  transitionType?: 'cut' | 'fade' | 'dissolve';
  environmentId?: string | null;
  characterIds?: string[];
  initialPositions?: Record<string, SceneCharacterInitialState>;
  cameraSetup?: SceneCameraSetup;
  audioRefs?: string[];
  events: SceneEvent[];
}

export interface ActiveDialogueCaption {
  characterId?: string;
  speaker: string;
  text: string;
}

export interface ScriptDiagnostic {
  level: 'error' | 'warning';
  sceneIndex?: number;
  eventIndex?: number;
  message: string;
}

export interface ScriptSnapshot {
  enabled: boolean;
  scenes: SceneScript[];
  totalDuration: number;
  activeSceneIndex: number;
  activeSceneName: string;
  sceneLocalTime: number;
  activeEventLabel: string | null;
  activeDialogue: ActiveDialogueCaption | null;
  fadeAlpha: number;
  diagnostics: ScriptDiagnostic[];
  rawJson: string;
  appliedAt: number;
}

export type AudioCategory = 'bgm' | 'sfx' | 'dialogue';

export interface AudioTrackRecord {
  id: string;
  name: string;
  category: AudioCategory;
  source: 'file' | 'url';
  duration: number;
  startTime: number;
  volume: number;
  muted: boolean;
  loop: boolean;
}

export type AudioContextStateLabel =
  | 'uninitialized'
  | 'running'
  | 'suspended'
  | 'interrupted'
  | 'closed'
  | 'unsupported';

export interface AudioSnapshot {
  tracks: AudioTrackRecord[];
  masterVolume: number;
  muted: boolean;
  audioContextState: AudioContextStateLabel;
  captureSupported: boolean;
}

export type QualityPresetId = 'auto' | 'performance' | 'balanced' | 'high';

export interface ExportSnapshot {
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  progress: number;
  activeSceneIndex: number;
  activeSceneName: string | null;
  sceneCount: number;
  fps: number;
  bitrateMbps: number;
  supportedMimeType: string | null;
  actualMimeType: string | null;
  isSupported: boolean;
  hasAudio: boolean;
  audioWarning: string | null;
  lastExportSizeBytes: number | null;
  lastExportName: string | null;
  lastExportUrl: string | null;
  lastExportHasAudio: boolean;
  recordScriptMode: boolean;
  error: string | null;
}

export interface StudioProjectData {
  version: 1;
  id: string;
  name: string;
  savedAt: number;
  lighting: LightingConfig;
  cameraConfig: CameraDirectorConfig;
  cameraFov: number;
  activeCameraPreset: CameraPresetId | null;
  transform: CharacterTransform;
  locomotionConfig: LocomotionConfig;
  roleMap: ClipRoleMapping;
  scriptRawJson: string;
  playbackSpeed: number;
  loop: boolean;
  qualityPreset: QualityPresetId;
}

export interface ProjectListItem {
  id: string;
  name: string;
  savedAt: number;
  sceneCount: number;
  durationSec: number;
}

export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface ClipMetadata {
  name: string;
  duration: number;
  trackCount: number;
  index: number;
}

export interface ModelMetadata {
  meshCount: number;
  skinnedMeshCount: number;
  boneCount: number;
  triangleCount: number;
  materialCount: number;
  textureCount: number;
  hasSkeleton: boolean;
  hasMorphTargets: boolean;
  dimensions: Vector3Tuple;
  animations: ClipMetadata[];
  generator?: string;
}

export interface LoadedAssetRecord {
  id: string;
  name: string;
  role: AssetRole;
  source: AssetSource;
  sourceUrl?: string;
  originalFilename?: string;
  fileSizeBytes?: number;
  loadedAt: number;
  isActive: boolean;
  metadata: ModelMetadata;
}

export interface CharacterTransform {
  position: Vector3Tuple;
  rotationYDeg: number;
  scale: number;
}

export type CharacterInteractionMode = 'none' | 'lookAt' | 'talk';

export interface ManagedCharacterSnapshot {
  id: string;
  name: string;
  assetId: string;
  visible: boolean;
  selected: boolean;
  transform: CharacterTransform;
  locomotion: LocomotionSnapshot;
  activeClipName: string | null;
  clips: ClipMetadata[];
  playbackSpeed: number;
  interactionTargetId: string | null;
  interactionMode: CharacterInteractionMode;
  showSkeleton: boolean;
}

export interface LightingConfig {
  presetId: LightingPresetId;
  keyIntensity: number;
  fillIntensity: number;
  exposure: number;
  shadowsEnabled: boolean;
  showStage: boolean;
  showGrid: boolean;
}

export interface PlaybackState {
  mode: PlaybackMode;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  loop: boolean;
  activeClipName: string | null;
}

export interface PerformanceStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  isSoftwareGl: boolean;
  rendererLabel: string;
}

export interface StudioError {
  message: string;
  detail?: string;
  timestamp: number;
}

export type LocomotionState = 'idle' | 'walk' | 'run';

export interface ClipRoleMapping {
  idle: string | null;
  walk: string | null;
  run: string | null;
}

export interface BlendWeightEntry {
  name: string;
  weight: number;
}

export interface LocomotionConfig {
  walkSpeed: number;
  runSpeed: number;
  blendDuration: number;
  turnSpeedDeg: number;
  autoRotate: boolean;
}

export interface LocomotionSnapshot {
  state: LocomotionState;
  isMoving: boolean;
  currentSpeed: number;
  targetPosition: Vector3Tuple | null;
  remainingDistance: number;
  clickToMoveEnabled: boolean;
  roleMap: ClipRoleMapping;
  config: LocomotionConfig;
  blendWeights: BlendWeightEntry[];
}

export interface StudioSnapshot {
  initialized: boolean;
  contextLost: boolean;
  loading: boolean;
  loadingMessage: string;
  loadingProgress: number | null;
  error: StudioError | null;
  assets: LoadedAssetRecord[];
  activeCharacterId: string | null;
  selectedCharacterId: string | null;
  characters: ManagedCharacterSnapshot[];
  activeEnvironmentId: string | null;
  transform: CharacterTransform;
  locomotion: LocomotionSnapshot;
  playback: PlaybackState;
  lighting: LightingConfig;
  camera: CameraSnapshot;
  script: ScriptSnapshot;
  audio: AudioSnapshot;
  qualityPreset: QualityPresetId;
  exportState: ExportSnapshot;
  savedProjects: ProjectListItem[];
  activeCameraPreset: CameraPresetId | null;
  cameraFov: number;
  showSkeleton: boolean;
  performance: PerformanceStudioSnapshot;
  stats: PerformanceStats;
}

// ============================================================================
// PHASE 9 — AI Production Workflow & Asset Intelligence
// ============================================================================

export type MetadataSource = 'detected' | 'inferred' | 'unknown';

export interface SceneHierarchyNode {
  name: string;
  type: string;
  depth: number;
  childCount: number;
}

export interface BoundingBoxSummary {
  min: Vector3Tuple;
  max: Vector3Tuple;
  size: Vector3Tuple;
  center: Vector3Tuple;
}

export interface InspectedCharacterMetadata {
  assetId: string;
  filename: string | null;
  displayName: string;
  source: AssetSource;
  sourceUrl: string | null;
  fileSizeBytes: number | null;
  hierarchy: SceneHierarchyNode[];
  meshNames: string[];
  materialNames: string[];
  textureReferences: string[];
  boneNames: string[];
  hasSkeleton: boolean;
  skinnedMeshCount: number;
  triangleCount: number;
  animations: Array<{ name: string; duration: number; trackCount: number }>;
  morphTargetNames: string[];
  facialRig: {
    mode: FacialRigMode;
    hasMorphTargets: boolean;
    hasJawBone: boolean;
    hasHeadBone: boolean;
    facialBoneNames: string[];
    supportedExpressions: FacialExpressionType[];
    supportedVisemes: VisemeType[];
    lipSyncSupported: boolean;
    lipSyncNote: string;
  };
  supportedGestures: Array<{
    type: GestureType;
    mode: 'clip' | 'procedural' | 'unavailable';
    clipName: string | null;
  }>;
  boundingBox: BoundingBoxSummary | null;
  dimensions: Vector3Tuple | null;
  rootPosition: Vector3Tuple;
  rootRotationEulerDeg: Vector3Tuple;
  canCloneSafely: boolean;
  cloneStrategy: 'skeleton-utils' | 'object-clone' | 'unknown';
  cloneNote: string;
  generator: string | null;
  informationSources: Record<string, MetadataSource>;
}

export interface PlacementAreaSuggestion {
  label: string;
  center: Vector3Tuple;
  radius: number;
  source: 'inferred';
  note: string;
}

export interface CameraPositionSuggestion {
  label: string;
  position: Vector3Tuple;
  target: Vector3Tuple;
  fov: number;
  source: 'inferred';
}

export interface InspectedEnvironmentMetadata {
  assetId: string;
  filename: string | null;
  displayName: string;
  source: AssetSource;
  sourceUrl: string | null;
  fileSizeBytes: number | null;
  hierarchy: SceneHierarchyNode[];
  objectNames: string[];
  meshNames: string[];
  materialNames: string[];
  textureReferences: string[];
  boundingBox: BoundingBoxSummary | null;
  dimensions: Vector3Tuple | null;
  suggestedGroundLevelY: number | null;
  suggestedGroundSource: MetadataSource;
  suggestedCameraPositions: CameraPositionSuggestion[];
  potentialPlacementAreas: PlacementAreaSuggestion[];
  semanticUnderstandingAvailable: false;
  semanticNote: string;
  generator: string | null;
  informationSources: Record<string, MetadataSource>;
}

export interface InspectedPropMetadata {
  assetId: string;
  filename: string | null;
  displayName: string;
  source: AssetSource;
  sourceUrl: string | null;
  fileSizeBytes: number | null;
  hierarchy: SceneHierarchyNode[];
  meshNames: string[];
  materialNames: string[];
  textureReferences: string[];
  boundingBox: BoundingBoxSummary | null;
  dimensions: Vector3Tuple | null;
  triangleCount: number;
  generator: string | null;
  informationSources: Record<string, MetadataSource>;
}

export type AudioDecodingStatus = 'decoded' | 'metadata-only' | 'error' | 'unknown';

export interface InspectedAudioMetadata {
  assetId: string;
  filename: string | null;
  displayName: string;
  category: AudioCategory;
  format: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  duration: number | null;
  sampleRate: number | null;
  channelCount: number | null;
  decodingStatus: AudioDecodingStatus;
  error: string | null;
  startTime: number;
  loop: boolean;
}

export interface AssetInspectionReport {
  generatedAt: string;
  studioVersion: string;
  characters: InspectedCharacterMetadata[];
  environments: InspectedEnvironmentMetadata[];
  props: InspectedPropMetadata[];
  audio: InspectedAudioMetadata[];
  warnings: string[];
}

export interface ProductionCatalogCharacter {
  id: string;
  name: string;
  asset: string | null;
  externalReference: string | null;
  capabilities: {
    rigged: boolean | null;
    animations: string[];
    animationDetails: Array<{ name: string; duration: number; trackCount: number }>;
    facialMorphTargets: boolean;
    morphTargetNames: string[];
    facialRigMode: FacialRigMode;
    supportedExpressions: FacialExpressionType[];
    lipSync: boolean;
    lipSyncModes: Array<'viseme-keyframes' | 'amplitude-fallback' | 'text-heuristic'>;
    gestures: boolean;
    availableGestures: Array<{
      type: GestureType;
      mode: 'clip' | 'procedural' | 'unavailable';
      clipName: string | null;
    }>;
    canCloneSafely: boolean;
    cloneStrategy: 'skeleton-utils' | 'object-clone' | 'unknown';
  };
  dimensions: Vector3Tuple | null;
  suitableRoles: string | null;
}

export interface ProductionCatalogEnvironment {
  id: string;
  name: string;
  asset: string | null;
  externalReference: string | null;
  dimensions: Vector3Tuple | null;
  suggestedGroundLevelY: number | null;
  suggestedCameraPositions: CameraPositionSuggestion[];
  potentialPlacementAreas: PlacementAreaSuggestion[];
  objectNames: string[];
}

export interface ProductionCatalogProp {
  id: string;
  name: string;
  asset: string | null;
  externalReference: string | null;
  dimensions: Vector3Tuple | null;
  meshNames: string[];
}

export interface ProductionCatalogAudio {
  id: string;
  name: string;
  category: AudioCategory;
  asset: string | null;
  format: string | null;
  duration: number | null;
  sampleRate: number | null;
  channelCount: number | null;
  decodingStatus: AudioDecodingStatus;
}

export interface ProductionAssetCatalog {
  generatedAt: string;
  characters: ProductionCatalogCharacter[];
  environments: ProductionCatalogEnvironment[];
  props: ProductionCatalogProp[];
  audio: ProductionCatalogAudio[];
}

export interface ProductionStory {
  title: string;
  logline: string;
  synopsis: string;
  tone: string;
  targetDurationSec: number;
  notes: string;
}

export interface ProductionManifest {
  format: 'cinematic-studio-production';
  schemaVersion: 2;
  studioVersion: string;
  exportedAt: string;
  packageMode: 'complete' | 'lightweight';
  project: {
    name: string;
    fps: number;
    qualityPreset: QualityPresetId;
  };
  activeEnvironmentId: string | null;
  spawnedCharacters: Array<{
    characterId: string;
    name: string;
    assetId: string;
    position: Vector3Tuple;
    rotationYDeg: number;
    visible: boolean;
    speed: number;
  }>;
  assets: {
    characters: Array<{ id: string; path: string | null; filename: string | null; bytes: number | null; embedded: boolean; sourceUrl: string | null }>;
    environments: Array<{ id: string; path: string | null; filename: string | null; bytes: number | null; embedded: boolean; sourceUrl: string | null }>;
    props: Array<{ id: string; path: string | null; filename: string | null; bytes: number | null; embedded: boolean; sourceUrl: string | null }>;
    audio: Array<{ id: string; path: string | null; filename: string | null; bytes: number | null; embedded: boolean }>;
  };
  entryPoints: {
    instructions: string;
    script: string;
    scenes: string;
    story: string;
    timeline: string;
    charactersCatalog: string;
    environmentsCatalog: string;
    propsCatalog: string;
    audioCatalog: string;
    capabilities: string;
    inspectionReport: string;
    validationReport: string;
    exampleProduction: string;
  };
  aiAgentNotes: string[];
}

export type ProductionValidationStatus = 'valid' | 'invalid' | 'incomplete';

export interface ProductionValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path?: string;
}

export interface ProductionValidationResult {
  status: ProductionValidationStatus;
  errors: ProductionValidationIssue[];
  warnings: ProductionValidationIssue[];
  checkedAssets: number;
  checkedScenes: number;
  checkedEvents: number;
  checksRun: string[];
  skippedChecks: string[];
}

export interface ZipImportEntryInfo {
  path: string;
  sizeBytes: number;
  compressedBytes: number;
  category: 'manifest' | 'script' | 'metadata' | 'schema' | 'report' | 'doc' | 'media' | 'other';
}

export interface ZipImportRejectedFile {
  path: string;
  reason: string;
}

export type ProductionDiffKind = 'added' | 'modified' | 'deleted' | 'unchanged';

export interface ProductionDiffEntry {
  kind: ProductionDiffKind;
  scope: 'scene' | 'file' | 'asset';
  id: string;
  label: string;
  detail?: string;
}

export interface ProductionChangeDiff {
  added: number;
  modified: number;
  deleted: number;
  unchanged: number;
  entries: ProductionDiffEntry[];
}

export interface ZipImportPreview {
  ok: boolean;
  archiveName: string;
  archiveSizeBytes: number;
  totalUncompressedBytes: number;
  entries: ZipImportEntryInfo[];
  rejectedFiles: ZipImportRejectedFile[];
  manifest: ProductionManifest | null;
  story: ProductionStory | null;
  scriptJson: string | null;
  parsedScenes: SceneScript[];
  validation: ProductionValidationResult;
  diff: ProductionChangeDiff;
  missingAssets: string[];
  incompatibleAssets: string[];
  mediaFiles: Array<{ path: string; bytes: number; extension: string }>;
  error?: string;
}

export interface GitHubRepoConfig {
  repoUrl: string;
  owner: string;
  repo: string;
  branch: string;
  baseDirectory: string;
  prTitle: string;
}

export interface GitHubSyncFileEntry {
  path: string;
  content: string;
  sizeBytes: number;
  category: 'production' | 'metadata' | 'doc' | 'schema' | 'report';
}

export interface ProductionPackageEntryPreview {
  path: string;
  bytes: number;
  embedded: boolean;
}

export interface ProductionPackagePreview {
  mode: 'complete' | 'lightweight';
  estimatedBytes: number;
  embeddedMediaCount: number;
  externalRefCount: number;
  missingRawBytesIds: string[];
  entries: ProductionPackageEntryPreview[];
}
