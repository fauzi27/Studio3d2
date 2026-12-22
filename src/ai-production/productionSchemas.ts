import { FACIAL_EXPRESSIONS } from '../performance/facialExpressions';
import { GESTURE_LIBRARY } from '../performance/gestureLibrary';
import { VISEME_TYPES } from '../performance/lipSyncEngine';
import type {
  ProductionAssetCatalog,
  ProductionManifest,
  SceneScript,
} from '../types/studio';

export function buildProductionJsonSchema(): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://cinematic-studio.local/schemas/production.schema.json',
    title: 'Cinematic Studio Production Script (v2)',
    type: 'object',
    required: ['scenes'],
    properties: {
      version: { type: 'integer', enum: [1, 2], default: 2 },
      project: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1 },
          fps: { type: 'integer', minimum: 12, maximum: 60 },
        },
        additionalProperties: true,
      },
      assets: {
        type: 'object',
        properties: {
          characters: { type: 'array', items: { type: 'string' } },
          environment: { type: ['string', 'null'] },
          props: { type: 'array', items: { type: 'string' } },
          audio: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: true,
      },
      scenes: {
        type: 'array',
        minItems: 1,
        items: { $ref: './scene.schema.json' },
      },
    },
    additionalProperties: true,
  };
}

export function buildCharacterJsonSchema(): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://cinematic-studio.local/schemas/character.schema.json',
    title: 'Cinematic Studio Character Catalog Entry',
    type: 'object',
    required: ['id', 'name', 'capabilities'],
    properties: {
      id: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      asset: { type: ['string', 'null'] },
      externalReference: { type: ['string', 'null'] },
      capabilities: {
        type: 'object',
        required: [
          'rigged',
          'animations',
          'facialMorphTargets',
          'morphTargetNames',
          'facialRigMode',
          'lipSync',
          'gestures',
          'canCloneSafely',
        ],
        properties: {
          rigged: { type: ['boolean', 'null'] },
          animations: { type: 'array', items: { type: 'string' } },
          facialMorphTargets: { type: 'boolean' },
          morphTargetNames: { type: 'array', items: { type: 'string' } },
          facialRigMode: {
            type: 'string',
            enum: ['morph-targets', 'facial-bones', 'procedural-fallback', 'none'],
          },
          supportedExpressions: {
            type: 'array',
            items: { type: 'string', enum: [...FACIAL_EXPRESSIONS] },
          },
          lipSync: { type: 'boolean' },
          gestures: { type: 'boolean' },
          canCloneSafely: { type: 'boolean' },
          cloneStrategy: {
            type: 'string',
            enum: ['skeleton-utils', 'object-clone', 'unknown'],
          },
        },
        additionalProperties: true,
      },
    },
    additionalProperties: true,
  };
}

export function buildSceneJsonSchema(): Record<string, unknown> {
  const gestureKeys = GESTURE_LIBRARY.map((g) => g.type);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://cinematic-studio.local/schemas/scene.schema.json',
    title: 'Cinematic Studio Scene Definition',
    type: 'object',
    required: ['duration', 'events'],
    properties: {
      sceneId: { type: 'string', minLength: 1 },
      id: { type: 'string', minLength: 1 },
      name: { type: 'string' },
      environment: { type: 'string' },
      duration: { type: 'number', exclusiveMinimum: 0, maximum: 600 },
      transitionType: { type: 'string', enum: ['cut', 'fade', 'crossfade'] },
      transitionDuration: { type: 'number', minimum: 0, maximum: 5 },
      characterIds: { type: 'array', items: { type: 'string' } },
      initialPositions: {
        type: 'object',
        additionalProperties: {
          type: 'object',
          required: ['position'],
          properties: {
            position: {
              type: 'array',
              items: { type: 'number' },
              minItems: 3,
              maxItems: 3,
            },
            rotationYDeg: { type: 'number' },
            visible: { type: 'boolean' },
            speed: { type: 'number', minimum: 0.1, maximum: 4 },
          },
        },
      },
      events: {
        type: 'array',
        items: {
          type: 'object',
          required: ['time', 'type'],
          properties: {
            id: { type: 'string' },
            time: { type: 'number', minimum: 0 },
            duration: { type: 'number', minimum: 0 },
            dependsOn: { type: 'string' },
            type: {
              type: 'string',
              enum: [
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
              ],
            },
            characterId: { type: 'string' },
            expression: { type: 'string', enum: [...FACIAL_EXPRESSIONS] },
            gesture: { type: 'string', enum: gestureKeys },
            visemes: {
              type: 'array',
              items: {
                type: 'object',
                required: ['time', 'viseme'],
                properties: {
                  time: { type: 'number', minimum: 0 },
                  viseme: { type: 'string', enum: [...VISEME_TYPES] },
                  weight: { type: 'number', minimum: 0, maximum: 1 },
                },
              },
            },
          },
          additionalProperties: true,
        },
      },
    },
    additionalProperties: true,
  };
}

export function generateAiInstructionsMarkdown(
  catalog: ProductionAssetCatalog,
  manifest: ProductionManifest,
  scenes: SceneScript[]
): string {
  const charSummary =
    manifest.spawnedCharacters.length > 0
      ? manifest.spawnedCharacters
          .map((c) => {
            const asset = catalog.characters.find((a) => a.id === c.assetId);
            const clips = asset?.capabilities.animations.join(', ') || 'none';
            return `- \`${c.characterId}\` (name: "${c.name}", assetId: \`${c.assetId}\`, clips: [${clips}], facialRig: \`${asset?.capabilities.facialRigMode ?? 'unknown'}\`, morphs: ${asset?.capabilities.facialMorphTargets ? 'yes' : 'no'})`;
          })
          .join('\n')
      : catalog.characters.length > 0
        ? catalog.characters
            .map(
              (c) =>
                `- \`${c.id}\` (name: "${c.name}", clips: [${c.capabilities.animations.join(', ') || 'none'}], facialRig: \`${c.capabilities.facialRigMode}\`, morphs: ${c.capabilities.facialMorphTargets ? 'yes' : 'no'})`
            )
            .join('\n')
        : '- No characters loaded yet. Do not invent character IDs.';

  const envSummary =
    catalog.environments.length > 0
      ? catalog.environments
          .map(
            (e) =>
              `- \`${e.id}\` ("${e.name}", groundY: ${e.suggestedGroundLevelY ?? 'unknown'})`
          )
          .join('\n')
      : '- No custom environment GLB loaded (default studio stage is active).';

  const audioSummary =
    catalog.audio.length > 0
      ? catalog.audio
          .map(
            (a) =>
              `- \`${a.id}\` ("${a.name}", category: \`${a.category}\`, duration: ${a.duration ?? 'unknown'}s)`
          )
          .join('\n')
      : '- No audio tracks loaded. Dialogue events will display captions and run text-heuristic lip-sync preview.';

  const expressionsList = FACIAL_EXPRESSIONS.join(', ');
  const gesturesList = GESTURE_LIBRARY.map((g) => g.type).join(', ');
  const visemesList = VISEME_TYPES.join(', ');

  return `# AI Production Instructions — Cinematic Studio

This file is written for external AI agents — including **Google Gemini** and **Anthropic Claude** — working offline on a **Cinematic Studio Production Package** or dedicated production Git repository.

> **No Runtime Assumptions**: You do NOT have access to the user's computer, browser, or live Cinematic Studio runtime. Produce pure, validated JSON files that Cinematic Studio can import and execute deterministically.

---

## CRITICAL RULE — NEVER INVENT ASSETS OR CAPABILITIES

**NEVER invent an animation clip, character ID, morph target, environment object, or audio file.**
Use **only** the IDs, animation clips, morph targets, and audio tracks documented in \`metadata/*.json\` and listed below.
If the story requests an action, clip, prop, or sound that does not exist in the catalog, **explicitly report it as unsupported** in your reply instead of silently pretending it works.

---

## 1. What Cinematic Studio Is
Cinematic Studio is a browser-based 3D cinematic animation engine built on Three.js. It handles:
- Multi-character GLB scene staging and locomotion (\`moveTo\`, \`idle\`, \`walk\`, \`run\`, \`rotate\`, \`talk\`, \`lookAt\`)
- Per-character facial expressions, lip-sync, and body gesture layering (Phase 8)
- Multi-scene sequencing, camera presets, tracking shots, and camera keyframes
- Synchronized Web Audio playback (BGM, SFX, Dialogue) and video export (WebM/MP4 where supported)

**You are the production agent** (writer, director, scripter). Cinematic Studio is the **execution and rendering engine**. Do **not** modify application source code unless the user explicitly asks for code changes.

---

## 2. How to Inspect This Project
Read files in this order:
1. \`manifest.json\` — Project name, package mode (\`${manifest.packageMode}\`), active spawned characters, file entry points.
2. \`metadata/characters.json\` — Exact character IDs, animation clips, morph targets, facial rig modes, gesture availability.
3. \`metadata/environments.json\` — Environment bounds, suggested ground level, inferred camera positions & placement areas.
4. \`metadata/props.json\` — Loaded prop assets (if any).
5. \`metadata/audio.json\` — Loaded audio track IDs, categories, formats, durations.
6. \`production/story.json\` — Human user's story brief, tone, and target duration.
7. \`production/production-script.json\` — Current executable script (currently **${scenes.length}** scene(s)).
8. \`schemas/production.schema.json\` and \`schemas/scene.schema.json\` — Validation schemas.
9. \`examples/example-production.json\` — Valid reference script using this workspace's real IDs.

---

## 3. Available Assets in This Workspace

### Characters
${charSummary}

### Environments
${envSummary}

### Audio Tracks
${audioSummary}

---

## 4. How the Script Engine Works (Version 2)
The production script is a single JSON object executed deterministically by Cinematic Studio's \`ScriptParser\` and \`ScriptPlayer\`:
- Top-level keys: \`version: 2\`, optional \`project\`, optional \`assets\`, and required \`scenes: [...]\`.
- Every scene has \`sceneId\`, \`name\`, \`duration\` (seconds), optional \`transitionType\` (\`cut\` | \`fade\` | \`crossfade\`), optional \`transitionDuration\`, optional \`initialPositions\`, and \`events: [...]\`.
- Every event has \`time\` (seconds within \`0..scene.duration\`), \`type\`, optional unique \`id\`, optional \`duration\`, and optional \`dependsOn\` (referencing another event's \`id\`).
- Backward compatible with Phase 1–7 scripts (\`version: 1\` or omitted \`version\`).

---

## 5. Character Movement & Animation Clips
Use \`type: "character"\` with:
- \`action: "moveTo"\`, \`target: [x, y, z]\`, optional \`animation\` (must match an existing clip name!), \`duration\`
- \`action: "play"\`, \`animation\` (exact clip name from \`metadata/characters.json\`)
- \`action: "idle" | "walk" | "run" | "stop" | "show" | "hide" | "reset"\`
- \`action: "rotate"\`, \`rotationY\` (degrees)
- \`action: "talk" | "interact" | "lookAt"\`, \`targetCharacter\` (another character ID)

---

## 6. Dialogue, Facial Expressions, Lip-Sync & Gestures
- **Dialogue**: \`{ "time": 1.0, "type": "dialogue", "characterId": "<id>", "text": "Hello!", "audioId": "<optional-audio-id>", "duration": 2.8, "lipSync": true, "visemes": [...] }\`
  - Only include \`audioId\` if it exists in \`metadata/audio.json\`.
  - Valid visemes: \`${visemesList}\`.
  - Note: Without authored \`visemes\`, Cinematic Studio uses **amplitude-fallback** (if audio plays) or **text-heuristic** — NOT true phoneme recognition.
- **Expression**: \`{ "time": 0.5, "type": "expression", "characterId": "<id>", "expression": "happy", "intensity": 0.85, "transitionDuration": 0.35 }\`
  - Valid expressions: \`${expressionsList}\`.
  - Clear with \`type: "clearExpression"\`.
- **Gesture**: \`{ "time": 0.8, "type": "gesture", "characterId": "<id>", "gesture": "waving", "intensity": 0.85, "speed": 1.0, "duration": 3.0 }\`
  - Valid gestures: \`${gesturesList}\`.
  - Check \`capabilities.availableGestures\` in \`metadata/characters.json\` — gestures marked \`unavailable\` (e.g. \`clapping\` without a clip) must not be assumed to animate.
  - Clear with \`type: "clearGesture"\`.
- **Unified performance event**: \`type: "performance"\` combining \`emotion\`, \`gesture\`, and \`dialogue\` for one character.

---

## 7. Camera Directions & Keyframes
Use \`type: "camera"\`:
- Preset shot: \`action\`: \`establishing\` | \`wide\` | \`medium\` | \`closeup\` | \`extreme-closeup\` | \`front\` | \`side\` | \`back-tracking\` | \`front-tracking\` | \`orbit\` | \`low\` | \`high\`
- Tracking shot: \`action: "tracking"\`, \`target: "<characterId>"\`
- Custom move: \`action: "moveTo"\`, \`position: [x,y,z]\`, \`target: [x,y,z]\` or \`targetCharacterId\`
- Transition: \`"transition": "cut" | "smooth"\`, \`"duration": 0.8\`
- Multi-keyframe sequence: \`action: "keyframes"\` with \`keyframes: [{ id, time, position, target, fov, transition }]\`.

---

## 8. Multi-Scene Sequencing
Create multiple objects inside \`scenes[]\`. Each scene must have a **unique** \`sceneId\`.
Use \`transitionType: "fade"\` and \`transitionDuration: 0.45\` between story beats.
Use \`initialPositions\` on a scene when placing multiple actors in new marks so they do not overlap.

---

## 9. Preserving Asset IDs
- Never rename or fabricate \`id\` values in \`manifest.json\` or \`metadata/*.json\`.
- Always reference characters by their exact \`characterId\` (from \`manifest.json -> spawnedCharacters\`) or exact catalog \`id\` / \`name\`.

---

## 10. Validation Checklist Before Returning
Confirm:
- Valid JSON matching \`schemas/production.schema.json\`.
- Every \`sceneId\` is unique and \`duration > 0\`.
- Every event \`time\` satisfies \`0 <= time <= scene.duration\`.
- Every \`characterId\`, \`environment\`, \`audioId\`, and \`animation\` clip exists in this package's catalogs.
- Every \`dependsOn\` points to an existing event \`id\` in the same scene.
- Zero executable files (\`.js\`, \`.sh\`, \`.html\`, etc.) are added to the package.

---

## 11. How to Return the Completed Result
Return either:
1. A **ZIP archive** keeping the same structure with updated \`production/production-script.json\`, \`production/scenes.json\`, and optionally \`production/story.json\` and \`manifest.json\` (do NOT include JS/executables), **OR**
2. The updated \`production/production-script.json\` JSON file directly (for paste/import in Cinematic Studio's Script or AI Production dialog), **OR**
3. A feature branch / pull request in the dedicated production GitHub repository (never pushing directly to the app's main source branch).

Also include a short note listing any **unsupported actions or missing assets** the human should supply.
`;
}

export function generateReadmeMarkdown(manifest: ProductionManifest): string {
  return `# ${manifest.project.name} — Cinematic Studio Production Package

Exported at: ${manifest.exportedAt}
Format: \`${manifest.format}\` (schema v${manifest.schemaVersion})
Package mode: \`${manifest.packageMode}\`

## For Humans
1. Upload this ZIP (or point your repository) to **Google Gemini** or **Anthropic Claude**.
2. Ask the agent to read \`AI_INSTRUCTIONS.md\` first and generate updated scenes in \`production/production-script.json\`.
3. Import the returned ZIP or JSON using **AI Production → Import Result** inside Cinematic Studio.
4. Preview the validation report and scene diff, then click **Apply Production**.

## For AI Agents
Read **\`AI_INSTRUCTIONS.md\`** first. Never invent asset IDs, animation clips, morph targets, or audio files.

## Folder Structure
- \`manifest.json\` — Project manifest and asset index
- \`AI_INSTRUCTIONS.md\` — Full agent authoring rules for Gemini & Claude
- \`metadata/\` — Inspected character, environment, prop, audio, and capability catalogs
- \`production/\` — Story brief, scenes, timeline summary, and executable production script
- \`schemas/\` — Draft 2020-12 JSON Schemas
- \`reports/\` — Asset inspection & validation reports
- \`examples/\` — Valid example script using this workspace's real IDs
- \`assets/\` — Embedded media files (present in \`complete\` mode only)
`;
}

export function buildExampleProductionScript(
  catalog: ProductionAssetCatalog,
  manifest: ProductionManifest
): Record<string, unknown> {
  const firstSpawn = manifest.spawnedCharacters[0];
  const secondSpawn = manifest.spawnedCharacters[1];
  const firstCatChar = catalog.characters.find((c) => c.id === firstSpawn?.assetId) ?? catalog.characters[0];
  const firstCharId = firstSpawn?.characterId ?? firstCatChar?.id ?? 'actor-1';
  const secondCharId = secondSpawn?.characterId ?? null;
  const firstClip = firstCatChar?.capabilities.animations[0] ?? null;
  const firstAudio = catalog.audio[0] ?? null;
  const firstEnv = catalog.environments[0] ?? null;

  const events: Array<Record<string, unknown>> = [
    {
      id: 'ev-cam-open',
      time: 0,
      type: 'camera',
      action: 'establishing',
      transition: 'cut',
    },
    {
      id: 'ev-expr-open',
      time: 0.2,
      type: 'expression',
      characterId: firstCharId,
      expression: 'happy',
      intensity: 0.85,
      transitionDuration: 0.35,
    },
  ];

  if (firstClip) {
    events.push({
      id: 'ev-clip-1',
      time: 0.3,
      type: 'character',
      characterId: firstCharId,
      action: 'play',
      animation: firstClip,
      duration: 2.5,
    });
  }

  events.push({
    id: 'ev-dlg-1',
    time: 0.6,
    type: 'dialogue',
    characterId: firstCharId,
    text: 'Hello! Welcome to the studio stage.',
    ...(firstAudio ? { audioId: firstAudio.id } : {}),
    duration: firstAudio?.duration && firstAudio.duration > 0.5 ? Math.min(firstAudio.duration, 6) : 2.8,
    lipSync: true,
    dependsOn: 'ev-expr-open',
  });

  if (secondCharId) {
    events.push(
      {
        id: 'ev-expr-2',
        time: 3.6,
        type: 'expression',
        characterId: secondCharId,
        expression: 'surprised',
        intensity: 0.8,
      },
      {
        id: 'ev-dlg-2',
        time: 3.8,
        type: 'dialogue',
        characterId: secondCharId,
        text: 'Ready for the next camera angle.',
        duration: 2.6,
        lipSync: true,
        dependsOn: 'ev-dlg-1',
      }
    );
  }

  return {
    version: 2,
    project: {
      name: manifest.project.name,
      fps: manifest.project.fps,
    },
    assets: {
      characters: catalog.characters.map((c) => c.id),
      environment: firstEnv?.id ?? null,
      props: catalog.props.map((p) => p.id),
      audio: catalog.audio.map((a) => a.id),
    },
    scenes: [
      {
        sceneId: 'example_scene_01',
        name: 'Example Opening',
        ...(firstEnv ? { environment: firstEnv.id } : {}),
        duration: secondCharId ? 8 : 5,
        transitionType: 'fade',
        transitionDuration: 0.45,
        events,
      },
    ],
  };
}
