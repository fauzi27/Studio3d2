import type * as THREE from 'three';
import type {
  ExpressionMappingEntry,
  ExpressionPreset,
  FacialExpressionType,
  FacialRigInfo,
  VisemeType,
} from '../types/studio';

export const FACIAL_EXPRESSIONS: FacialExpressionType[] = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'fear',
  'confused',
  'thinking',
  'laughing',
  'crying',
];

export const EXPRESSION_LABELS: Record<FacialExpressionType, string> = {
  neutral: 'Neutral',
  happy: 'Happy',
  sad: 'Sad',
  angry: 'Angry',
  surprised: 'Surprised',
  fear: 'Fear',
  confused: 'Confused',
  thinking: 'Thinking',
  laughing: 'Laughing',
  crying: 'Crying',
};

export const DEFAULT_EXPRESSION_PRESETS: ExpressionPreset[] = [
  { id: 'preset-warm-smile', name: 'Warm Smile', expression: 'happy', intensity: 0.7, transitionDuration: 0.35 },
  { id: 'preset-deep-thought', name: 'Deep Thought', expression: 'thinking', intensity: 0.8, transitionDuration: 0.45 },
  { id: 'preset-shock', name: 'Shocked', expression: 'surprised', intensity: 0.95, transitionDuration: 0.18 },
  { id: 'preset-belly-laugh', name: 'Big Laugh', expression: 'laughing', intensity: 0.9, transitionDuration: 0.25 },
  { id: 'preset-stern', name: 'Stern', expression: 'angry', intensity: 0.75, transitionDuration: 0.3 },
];

/**
 * Standardized keyword rules covering ARKit, Ready Player Me, VRM, Blender,
 * and common custom GLB morph target naming conventions.
 */
const EXPRESSION_KEYWORDS: Record<
  FacialExpressionType,
  Array<{ tokens: string[]; weight: number }>
> = {
  neutral: [],
  happy: [
    { tokens: ['mouthsmile', 'smile', 'happy', 'joy', 'grin', 'cheekSquint'], weight: 1.0 },
    { tokens: ['cheeksquint', 'eyesquint'], weight: 0.45 },
  ],
  sad: [
    { tokens: ['mouthfrown', 'frown', 'sad', 'sorrow', 'depressed'], weight: 1.0 },
    { tokens: ['browinnerup', 'sad_brow'], weight: 0.6 },
  ],
  angry: [
    { tokens: ['browdown', 'angry', 'anger', 'furious', 'mad'], weight: 1.0 },
    { tokens: ['nosesneer', 'mouthpress'], weight: 0.5 },
  ],
  surprised: [
    { tokens: ['eyewide', 'surprised', 'surprise', 'shock'], weight: 1.0 },
    { tokens: ['browouterup', 'browinnerup', 'jawopen'], weight: 0.65 },
  ],
  fear: [
    { tokens: ['fear', 'scared', 'afraid', 'worried'], weight: 1.0 },
    { tokens: ['eyewide', 'browinnerup', 'mouthstretch'], weight: 0.6 },
  ],
  confused: [
    { tokens: ['confused', 'browdownleft', 'browouterupright', 'mouthleft'], weight: 0.85 },
    { tokens: ['squint'], weight: 0.35 },
  ],
  thinking: [
    { tokens: ['thinking', 'mouthpucker', 'mouthroll', 'browdownleft'], weight: 0.65 },
    { tokens: ['eyelookup', 'mouthright'], weight: 0.5 },
  ],
  laughing: [
    { tokens: ['laugh', 'joy', 'happy', 'mouthsmile'], weight: 1.0 },
    { tokens: ['jawopen', 'cheeksquint', 'eyesquint'], weight: 0.75 },
  ],
  crying: [
    { tokens: ['cry', 'crying', 'sob', 'sad', 'sorrow', 'mouthfrown'], weight: 1.0 },
    { tokens: ['browinnerup', 'eyeblink', 'eyesquint'], weight: 0.7 },
  ],
};

const VISEME_MORPH_KEYWORDS: Record<VisemeType, string[]> = {
  Rest: ['viseme_sil', 'sil', 'mouthclose', 'neutral'],
  AI: ['viseme_aa', 'aa', 'jawopen', 'mouthopen', 'ah'],
  E: ['viseme_e', 'ee', 'ih', 'viseme_i', 'mouthstretch'],
  O: ['viseme_o', 'oh', 'viseme_oh', 'mouthfunnel'],
  U: ['viseme_u', 'ou', 'oo', 'mouthpucker'],
  FV: ['viseme_ff', 'ff', 'fv', 'mouthlowerdown', 'mouthrollup'],
  MBP: ['viseme_pp', 'pp', 'mbp', 'mouthclose', 'mouthpress'],
  L: ['viseme_nn', 'nn', 'll', 'tongueout', 'jawopen'],
  WQ: ['viseme_u', 'wq', 'mouthpucker', 'mouthfunnel'],
  TH: ['viseme_th', 'th', 'viseme_ss', 'mouthlowerdown'],
};

const FACIAL_BONE_PATTERN =
  /head|neck|jaw|chin|mouth|lip|tongue|eye|brow|eyebrow|cheek|nose|ear/i;

export function normalizeExpressionType(raw: string | undefined): FacialExpressionType | null {
  if (!raw) return null;
  const k = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  const map: Record<string, FacialExpressionType> = {
    neutral: 'neutral',
    none: 'neutral',
    default: 'neutral',
    happy: 'happy',
    smile: 'happy',
    joy: 'happy',
    sad: 'sad',
    sorrow: 'sad',
    angry: 'angry',
    anger: 'angry',
    mad: 'angry',
    surprised: 'surprised',
    surprise: 'surprised',
    shock: 'surprised',
    fear: 'fear',
    scared: 'fear',
    afraid: 'fear',
    confused: 'confused',
    thinking: 'thinking',
    thoughtful: 'thinking',
    laughing: 'laughing',
    laugh: 'laughing',
    crying: 'crying',
    cry: 'crying',
  };
  return map[k] ?? null;
}

export function autoMapExpressions(
  morphTargetNames: string[]
): Partial<Record<FacialExpressionType, ExpressionMappingEntry[]>> {
  const result: Partial<Record<FacialExpressionType, ExpressionMappingEntry[]>> = {};
  if (morphTargetNames.length === 0) return result;

  const lowerNames = morphTargetNames.map((n) => ({ raw: n, low: n.toLowerCase() }));

  for (const expr of FACIAL_EXPRESSIONS) {
    if (expr === 'neutral') continue;
    const entries: ExpressionMappingEntry[] = [];
    const seen = new Set<string>();
    const rules = EXPRESSION_KEYWORDS[expr];
    for (const rule of rules) {
      for (const token of rule.tokens) {
        const tok = token.toLowerCase();
        for (const item of lowerNames) {
          if (seen.has(item.raw)) continue;
          if (item.low.includes(tok)) {
            seen.add(item.raw);
            entries.push({ targetName: item.raw, weight: rule.weight });
          }
        }
      }
    }
    if (entries.length > 0) {
      result[expr] = entries;
    }
  }
  return result;
}

export function autoMapVisemes(
  morphTargetNames: string[]
): Partial<Record<VisemeType, ExpressionMappingEntry[]>> {
  const result: Partial<Record<VisemeType, ExpressionMappingEntry[]>> = {};
  if (morphTargetNames.length === 0) return result;

  const lowerNames = morphTargetNames.map((n) => ({ raw: n, low: n.toLowerCase() }));

  (Object.keys(VISEME_MORPH_KEYWORDS) as VisemeType[]).forEach((viseme) => {
    const keywords = VISEME_MORPH_KEYWORDS[viseme];
    const entries: ExpressionMappingEntry[] = [];
    const seen = new Set<string>();
    for (const kw of keywords) {
      for (const item of lowerNames) {
        if (seen.has(item.raw)) continue;
        if (item.low === kw || item.low.includes(kw)) {
          seen.add(item.raw);
          entries.push({ targetName: item.raw, weight: viseme === 'Rest' ? 0 : 1 });
          if (entries.length >= 2) break;
        }
      }
      if (entries.length >= 2) break;
    }
    if (entries.length > 0) {
      result[viseme] = entries;
    }
  });

  return result;
}

export function detectFacialRig(root: THREE.Object3D): FacialRigInfo {
  const morphSet = new Set<string>();
  const boneSet = new Set<string>();
  let hasJawBone = false;
  let hasHeadBone = false;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh & { morphTargetDictionary?: Record<string, number> };
    if (mesh.isMesh && mesh.morphTargetDictionary) {
      for (const key of Object.keys(mesh.morphTargetDictionary)) {
        if (key && key.trim()) {
          morphSet.add(key);
        }
      }
    }
    if (obj.name && FACIAL_BONE_PATTERN.test(obj.name)) {
      // Capture either genuine THREE.Bone nodes or articulated hierarchy groups (like Head/Jaw)
      const isBone = (obj as THREE.Bone).isBone === true;
      const isNamedHeadOrJaw = /^(head|jaw|neck|chin)/i.test(obj.name.trim());
      if (isBone || isNamedHeadOrJaw) {
        boneSet.add(obj.name);
        if (/jaw|chin/i.test(obj.name)) hasJawBone = true;
        if (/^head/i.test(obj.name)) hasHeadBone = true;
      }
    }
  });

  const morphTargetNames = Array.from(morphSet).sort();
  const facialBoneNames = Array.from(boneSet).sort();
  const expressionMap = autoMapExpressions(morphTargetNames);
  const visemeMap = autoMapVisemes(morphTargetNames);
  const hasMappedMorphs =
    Object.keys(expressionMap).length > 0 || Object.keys(visemeMap).length > 0;

  if (hasMappedMorphs) {
    return {
      mode: 'morph-targets',
      morphTargetNames,
      facialBoneNames,
      expressionMap,
      visemeMap,
      hasJawBone,
      hasHeadBone,
      note: `Detected ${morphTargetNames.length} morph targets (${Object.keys(expressionMap).length} expressions, ${Object.keys(visemeMap).length} visemes mapped).`,
    };
  }

  if (facialBoneNames.length > 0) {
    return {
      mode: hasJawBone ? 'facial-bones' : 'procedural-fallback',
      morphTargetNames,
      facialBoneNames,
      expressionMap,
      visemeMap,
      hasJawBone,
      hasHeadBone,
      note: hasJawBone
        ? `No facial morph targets detected. Using facial bone fallback (${facialBoneNames.join(', ')}).`
        : 'No facial morph targets or jaw bone detected. Using expressive head motion and emissive visor/accent fallback.',
    };
  }

  return {
    mode: 'none',
    morphTargetNames: [],
    facialBoneNames: [],
    expressionMap: {},
    visemeMap: {},
    hasJawBone: false,
    hasHeadBone: false,
    note: 'Static rig with no morph targets or facial bones detected. Facial expressions remain inactive without errors.',
  };
}

export function stepExpressionBlend(
  currentWeights: Partial<Record<FacialExpressionType, number>>,
  targetExpression: FacialExpressionType,
  targetIntensity: number,
  deltaSeconds: number,
  transitionDuration: number
): Partial<Record<FacialExpressionType, number>> {
  const clampedIntensity = Math.max(0, Math.min(1, Number.isFinite(targetIntensity) ? targetIntensity : 0));
  const dur = Math.max(0.05, Number.isFinite(transitionDuration) ? transitionDuration : 0.3);
  const alpha = Math.min(1, Math.max(0, deltaSeconds) / dur);
  const next: Partial<Record<FacialExpressionType, number>> = {};

  for (const expr of FACIAL_EXPRESSIONS) {
    const cur = currentWeights[expr] ?? 0;
    const target = expr === targetExpression ? clampedIntensity : 0;
    const blended = cur + (target - cur) * alpha;
    const snapped = Math.abs(target - blended) < 0.005 ? target : blended;
    if (snapped > 0.001) {
      next[expr] = Math.round(snapped * 1000) / 1000;
    }
  }
  return next;
}

export interface FacialBoneOffset {
  headPitchRad: number;
  headYawRad: number;
  headRollRad: number;
  jawOpenRad: number;
  visorPulseScaleY: number;
  visorColorHex: number | null;
}

/**
 * Generates expressive additive head/jaw offsets for models without facial morph targets.
 */
export function computeFacialBoneOffsets(
  weights: Partial<Record<FacialExpressionType, number>>,
  timeSec: number,
  visemeOpenness = 0
): FacialBoneOffset {
  let pitch = 0;
  let yaw = 0;
  let roll = 0;
  let jaw = 0;
  let scaleY = 1;
  let colorHex: number | null = null;
  let maxW = 0;

  const add = (
    expr: FacialExpressionType,
    p: number,
    y: number,
    r: number,
    j: number,
    sy: number,
    hex: number | null
  ) => {
    const w = weights[expr] ?? 0;
    if (w <= 0.001) return;
    pitch += p * w;
    yaw += y * w;
    roll += r * w;
    jaw += j * w;
    scaleY += (sy - 1) * w;
    if (w > maxW && hex !== null) {
      maxW = w;
      colorHex = hex;
    }
  };

  add('happy', -0.04, 0, 0.04, 0.04, 1.25, 0x34d399);
  add('sad', 0.14, 0, -0.05, 0.0, 0.65, 0x60a5fa);
  add('angry', 0.09, 0, 0, 0.02, 0.55, 0xf87171);
  add('surprised', -0.1, 0, 0, 0.24, 1.9, 0xfacc15);
  add('fear', -0.06, Math.sin(timeSec * 14) * 0.025, 0, 0.18, 1.65, 0xc084fc);
  add('confused', 0.02, 0.08, 0.14, 0.02, 0.9, 0xfb923c);
  add('thinking', -0.07, -0.14, 0.09, 0.0, 0.78, 0x38bdf8);
  add('laughing', -0.08 + Math.sin(timeSec * 14) * 0.06, 0, Math.sin(timeSec * 7) * 0.04, 0.22 + Math.abs(Math.sin(timeSec * 14)) * 0.1, 1.45, 0xfde047);
  add('crying', 0.18 + Math.sin(timeSec * 8) * 0.03, 0, Math.sin(timeSec * 4) * 0.05, 0.1, 0.52, 0x3b82f6);

  // Additive lip-sync jaw/visor response layered safely on top of expression
  const mouth = Math.max(0, Math.min(1, visemeOpenness));
  jaw += mouth * 0.26;
  scaleY = Math.max(0.4, Math.min(2.4, scaleY + mouth * 0.85));

  return {
    headPitchRad: pitch,
    headYawRad: yaw,
    headRollRad: roll,
    jawOpenRad: jaw,
    visorPulseScaleY: scaleY,
    visorColorHex: colorHex,
  };
}

export function computeMorphInfluences(
  rig: FacialRigInfo,
  expressionWeights: Partial<Record<FacialExpressionType, number>>,
  visemeWeights: Partial<Record<VisemeType, number>>
): Record<string, number> {
  const out: Record<string, number> = {};

  // Layer 1: Facial expression morph targets
  for (const [exprKey, exprWeight] of Object.entries(expressionWeights)) {
    if (!exprWeight || exprWeight <= 0.001) continue;
    const mappings = rig.expressionMap[exprKey as FacialExpressionType];
    if (!mappings) continue;
    for (const m of mappings) {
      out[m.targetName] = Math.min(1, (out[m.targetName] ?? 0) + exprWeight * m.weight);
    }
  }

  // Layer 2: Lip-sync viseme morph targets (higher priority for mouth shapes)
  for (const [visKey, visWeight] of Object.entries(visemeWeights)) {
    if (!visWeight || visWeight <= 0.001) continue;
    const mappings = rig.visemeMap[visKey as VisemeType];
    if (!mappings) continue;
    for (const m of mappings) {
      const val = Math.min(1, visWeight * m.weight);
      // Higher priority blend: take max so mouth articulation is never muted by expression
      out[m.targetName] = Math.max(out[m.targetName] ?? 0, val);
    }
  }

  return out;
}
