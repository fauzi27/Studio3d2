import type {
  CustomGestureDefinition,
  GestureDefinition,
  GestureType,
} from '../types/studio';

export const GESTURE_LIBRARY: GestureDefinition[] = [
  {
    type: 'idle',
    label: 'Idle',
    description: 'Relaxed breathing posture',
    clipKeywords: ['idle', 'breath', 'stand'],
    defaultDuration: 3.0,
    supportsProceduralFallback: true,
    blendWithLocomotion: false,
    upperBodyOnly: false,
  },
  {
    type: 'talking',
    label: 'Talking',
    description: 'Natural conversational head and torso cadence',
    clipKeywords: ['talk', 'speak', 'converse', 'dialogue', 'chat'],
    defaultDuration: 3.5,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'explaining',
    label: 'Explaining',
    description: 'Open-hand explanatory motion while speaking',
    clipKeywords: ['explain', 'present', 'talk', 'gesture', 'wave'],
    defaultDuration: 3.2,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'pointing',
    label: 'Pointing',
    description: 'Directional arm point toward target or stage',
    clipKeywords: ['point', 'direct', 'reach'],
    defaultDuration: 2.2,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'waving',
    label: 'Waving',
    description: 'Friendly raised-hand wave',
    clipKeywords: ['wave', 'greet', 'hello', 'hi'],
    defaultDuration: 2.4,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'nodding',
    label: 'Nodding',
    description: 'Affirmative head nod',
    clipKeywords: ['nod', 'agree', 'yes'],
    defaultDuration: 1.8,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'shaking-head',
    label: 'Shaking Head',
    description: 'Negative side-to-side head shake',
    clipKeywords: ['shake', 'no', 'disagree', 'refuse'],
    defaultDuration: 1.8,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'thinking',
    label: 'Thinking',
    description: 'Subtle tilted head and reflective stance',
    clipKeywords: ['think', 'ponder', 'wonder'],
    defaultDuration: 3.0,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'laughing',
    label: 'Laughing',
    description: 'Rhythmic shoulder and torso laugh bounce',
    clipKeywords: ['laugh', 'chuckle', 'giggle'],
    defaultDuration: 2.5,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'clapping',
    label: 'Clapping',
    description: 'Applauding hands in front of chest',
    clipKeywords: ['clap', 'applaud', 'cheer'],
    defaultDuration: 2.6,
    supportsProceduralFallback: false,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'greeting',
    label: 'Greeting',
    description: 'Courteous bow/wave welcome motion',
    clipKeywords: ['greet', 'bow', 'wave', 'welcome'],
    defaultDuration: 2.4,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
  {
    type: 'walking-while-talking',
    label: 'Walk & Talk',
    description: 'Conversational upper-body motion layered over walk locomotion',
    clipKeywords: ['walk_talk', 'walktalk', 'talk', 'walk'],
    defaultDuration: 4.0,
    supportsProceduralFallback: true,
    blendWithLocomotion: true,
    upperBodyOnly: true,
  },
];

export const GESTURE_MAP: Record<GestureType, GestureDefinition> = GESTURE_LIBRARY.reduce(
  (acc, def) => {
    acc[def.type] = def;
    return acc;
  },
  {} as Record<GestureType, GestureDefinition>
);

export function normalizeGestureType(raw: string | undefined): GestureType | null {
  if (!raw) return null;
  const k = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const map: Record<string, GestureType> = {
    idle: 'idle',
    talk: 'talking',
    talking: 'talking',
    speak: 'talking',
    speaking: 'talking',
    explain: 'explaining',
    explaining: 'explaining',
    present: 'explaining',
    point: 'pointing',
    pointing: 'pointing',
    wave: 'waving',
    waving: 'waving',
    nod: 'nodding',
    nodding: 'nodding',
    'shake-head': 'shaking-head',
    shakinghead: 'shaking-head',
    'shaking-head': 'shaking-head',
    shakehead: 'shaking-head',
    think: 'thinking',
    thinking: 'thinking',
    laugh: 'laughing',
    laughing: 'laughing',
    clap: 'clapping',
    clapping: 'clapping',
    greet: 'greeting',
    greeting: 'greeting',
    'walking-while-talking': 'walking-while-talking',
    'walk-while-talking': 'walking-while-talking',
    'walk-and-talk': 'walking-while-talking',
    walktalk: 'walking-while-talking',
  };
  return map[k] ?? null;
}

export interface GestureResolution {
  gesture: GestureType;
  available: boolean;
  clipName: string | null;
  fallbackActive: boolean;
  statusMessage: string | null;
}

/**
 * Resolves a requested gesture against loaded GLB clip names and custom definitions.
 * Never throws when a required clip is missing — reports a clear unavailable state
 * or procedural fallback status.
 */
export function resolveGestureClip(
  gesture: GestureType,
  availableClipNames: string[],
  opts?: { explicitClipName?: string; customDefinitions?: CustomGestureDefinition[] }
): GestureResolution {
  const def = GESTURE_MAP[gesture];

  // 1. Explicit override clip requested by script or user
  if (opts?.explicitClipName) {
    const targetLow = opts.explicitClipName.toLowerCase();
    const match = availableClipNames.find((c) => c.toLowerCase() === targetLow);
    if (match) {
      return {
        gesture,
        available: true,
        clipName: match,
        fallbackActive: false,
        statusMessage: `Playing clip "${match}"`,
      };
    }
    return {
      gesture,
      available: false,
      clipName: null,
      fallbackActive: def.supportsProceduralFallback,
      statusMessage: def.supportsProceduralFallback
        ? `Clip "${opts.explicitClipName}" not found; using procedural motion fallback.`
        : `Unavailable: clip "${opts.explicitClipName}" not found on this model.`,
    };
  }

  // 2. Custom user-authored gesture mapping
  const custom = opts?.customDefinitions?.find((c) => c.gestureType === gesture);
  if (custom) {
    const match = availableClipNames.find(
      (c) => c.toLowerCase() === custom.clipName.toLowerCase()
    );
    if (match) {
      return {
        gesture,
        available: true,
        clipName: match,
        fallbackActive: false,
        statusMessage: `Custom gesture clip "${match}"`,
      };
    }
  }

  // 3. Keyword search against loaded GLB clip names
  for (const kw of def.clipKeywords) {
    const match = availableClipNames.find((c) => c.toLowerCase().includes(kw));
    if (match) {
      return {
        gesture,
        available: true,
        clipName: match,
        fallbackActive: false,
        statusMessage: `Mapped to clip "${match}"`,
      };
    }
  }

  // 4. Graceful fallback or explicit unavailable message
  if (def.supportsProceduralFallback) {
    return {
      gesture,
      available: false,
      clipName: null,
      fallbackActive: true,
      statusMessage: `No "${def.label}" clip on model; using subtle procedural fallback.`,
    };
  }

  return {
    gesture,
    available: false,
    clipName: null,
    fallbackActive: false,
    statusMessage: `Unavailable: no "${def.label}" animation clip found on this model.`,
  };
}

export interface ProceduralGesturePose {
  headPitchRad: number;
  headYawRad: number;
  headRollRad: number;
  chestPitchRad: number;
  chestYawRad: number;
  rightShoulderX: number;
  rightShoulderZ: number;
  leftShoulderX: number;
  leftShoulderZ: number;
}

export function computeGestureProceduralPose(
  gesture: GestureType | null,
  localTime: number,
  speed = 1,
  weight = 1
): ProceduralGesturePose {
  const zero: ProceduralGesturePose = {
    headPitchRad: 0,
    headYawRad: 0,
    headRollRad: 0,
    chestPitchRad: 0,
    chestYawRad: 0,
    rightShoulderX: 0,
    rightShoulderZ: 0,
    leftShoulderX: 0,
    leftShoulderZ: 0,
  };
  if (!gesture || weight <= 0.001) return zero;
  const w = Math.max(0, Math.min(1, weight));
  const t = localTime * Math.max(0.25, speed);

  switch (gesture) {
    case 'talking':
    case 'walking-while-talking':
      return {
        headPitchRad: Math.sin(t * 4.2) * 0.06 * w,
        headYawRad: Math.sin(t * 2.1) * 0.08 * w,
        headRollRad: Math.sin(t * 1.7) * 0.04 * w,
        chestPitchRad: Math.sin(t * 2.6) * 0.025 * w,
        chestYawRad: Math.sin(t * 1.3) * 0.04 * w,
        rightShoulderX: (-0.35 + Math.sin(t * 3.8) * 0.14) * w,
        rightShoulderZ: -0.18 * w,
        leftShoulderX: (-0.28 + Math.cos(t * 3.1) * 0.12) * w,
        leftShoulderZ: 0.15 * w,
      };
    case 'explaining':
      return {
        headPitchRad: Math.sin(t * 3.0) * 0.06 * w,
        headYawRad: Math.sin(t * 1.5) * 0.1 * w,
        headRollRad: Math.sin(t * 2.0) * 0.05 * w,
        chestPitchRad: 0.04 * w,
        chestYawRad: Math.sin(t * 1.6) * 0.08 * w,
        rightShoulderX: (-0.75 + Math.sin(t * 3.4) * 0.22) * w,
        rightShoulderZ: -0.28 * w,
        leftShoulderX: (-0.65 + Math.cos(t * 2.9) * 0.2) * w,
        leftShoulderZ: 0.28 * w,
      };
    case 'pointing':
      return {
        headPitchRad: -0.02 * w,
        headYawRad: -0.08 * w,
        headRollRad: 0,
        chestPitchRad: 0.04 * w,
        chestYawRad: -0.1 * w,
        rightShoulderX: -1.35 * w,
        rightShoulderZ: -0.15 * w,
        leftShoulderX: 0,
        leftShoulderZ: 0,
      };
    case 'waving':
      return {
        headPitchRad: -0.04 * w,
        headYawRad: 0.05 * w,
        headRollRad: 0.05 * w,
        chestPitchRad: 0,
        chestYawRad: 0,
        rightShoulderX: -2.2 * w,
        rightShoulderZ: (-0.4 + Math.sin(t * 8.5) * 0.3) * w,
        leftShoulderX: 0,
        leftShoulderZ: 0,
      };
    case 'nodding':
      return {
        headPitchRad: Math.sin(t * 6.5) * 0.18 * w,
        headYawRad: 0,
        headRollRad: 0,
        chestPitchRad: Math.sin(t * 6.5) * 0.03 * w,
        chestYawRad: 0,
        rightShoulderX: 0,
        rightShoulderZ: 0,
        leftShoulderX: 0,
        leftShoulderZ: 0,
      };
    case 'shaking-head':
      return {
        headPitchRad: 0,
        headYawRad: Math.sin(t * 7.2) * 0.24 * w,
        headRollRad: 0,
        chestPitchRad: 0,
        chestYawRad: Math.sin(t * 7.2) * 0.03 * w,
        rightShoulderX: 0,
        rightShoulderZ: 0,
        leftShoulderX: 0,
        leftShoulderZ: 0,
      };
    case 'thinking':
      return {
        headPitchRad: -0.06 * w,
        headYawRad: -0.1 * w,
        headRollRad: 0.1 * w,
        chestPitchRad: 0.04 * w,
        chestYawRad: 0,
        rightShoulderX: -1.1 * w,
        rightShoulderZ: 0.22 * w,
        leftShoulderX: -0.25 * w,
        leftShoulderZ: 0.1 * w,
      };
    case 'laughing':
      return {
        headPitchRad: (-0.08 + Math.sin(t * 14) * 0.09) * w,
        headYawRad: 0,
        headRollRad: Math.sin(t * 7) * 0.05 * w,
        chestPitchRad: Math.sin(t * 14) * 0.06 * w,
        chestYawRad: 0,
        rightShoulderX: Math.sin(t * 14) * 0.08 * w,
        rightShoulderZ: -0.12 * w,
        leftShoulderX: Math.sin(t * 14) * 0.08 * w,
        leftShoulderZ: 0.12 * w,
      };
    case 'greeting':
      return {
        headPitchRad: Math.sin(Math.min(Math.PI, t * 2.2)) * 0.16 * w,
        headYawRad: 0,
        headRollRad: 0,
        chestPitchRad: Math.sin(Math.min(Math.PI, t * 2.2)) * 0.18 * w,
        chestYawRad: 0,
        rightShoulderX: (-1.4 + Math.sin(t * 6) * 0.2) * w,
        rightShoulderZ: -0.2 * w,
        leftShoulderX: 0,
        leftShoulderZ: 0,
      };
    default:
      return zero;
  }
}

/**
 * Defines strict layer priority rules so base locomotion, body gestures,
 * facial expressions, and lip-sync never accidentally stomp each other.
 */
export const ANIMATION_LAYER_PRIORITY = {
  baseLocomotion: 10,
  gestureOverlay: 20,
  facialExpression: 30,
  lipSync: 40,
} as const;
