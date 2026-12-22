import type { LipSyncMode, VisemeKeyframe, VisemeType } from '../types/studio';

export const VISEME_TYPES: VisemeType[] = [
  'Rest',
  'AI',
  'E',
  'O',
  'U',
  'FV',
  'MBP',
  'L',
  'WQ',
  'TH',
];

/**
 * Relative jaw openness (0..1) for each standardized viseme category.
 * Used for jaw bone / procedural mouth articulation when morph targets are absent.
 */
export const VISEME_OPENNESS: Record<VisemeType, number> = {
  Rest: 0.0,
  AI: 0.95,
  E: 0.55,
  O: 0.78,
  U: 0.35,
  FV: 0.22,
  MBP: 0.05,
  L: 0.48,
  WQ: 0.42,
  TH: 0.32,
};

/**
 * Extensible interface for future AI-generated speech / phoneme timing engines
 * (e.g. forced alignment, TTS viseme streams, Rhubarb Lip Sync, Azure/ElevenLabs).
 */
export interface PhonemeTimingProvider {
  readonly id: string;
  readonly label: string;
  generateVisemes(input: {
    text: string;
    durationSec: number;
    audioBuffer?: ArrayBuffer;
  }): Promise<VisemeKeyframe[]>;
}

export interface VisemeSampleResult {
  viseme: VisemeType;
  weight: number;
  openness: number;
  weights: Partial<Record<VisemeType, number>>;
  mode: LipSyncMode;
}

export function normalizeVisemeType(raw: string | undefined): VisemeType {
  if (!raw) return 'Rest';
  const k = raw.trim().toUpperCase();
  if (VISEME_TYPES.includes(raw as VisemeType)) return raw as VisemeType;
  const aliases: Record<string, VisemeType> = {
    REST: 'Rest',
    SIL: 'Rest',
    SILENCE: 'Rest',
    AA: 'AI',
    A: 'AI',
    AI: 'AI',
    AH: 'AI',
    E: 'E',
    EE: 'E',
    I: 'E',
    IH: 'E',
    O: 'O',
    OH: 'O',
    U: 'U',
    OO: 'U',
    OU: 'U',
    F: 'FV',
    V: 'FV',
    FV: 'FV',
    M: 'MBP',
    B: 'MBP',
    P: 'MBP',
    MBP: 'MBP',
    L: 'L',
    N: 'L',
    W: 'WQ',
    Q: 'WQ',
    WQ: 'WQ',
    TH: 'TH',
    S: 'TH',
    Z: 'TH',
  };
  return aliases[k] ?? 'Rest';
}

function charPairToViseme(pair: string, ch: string): VisemeType {
  if (pair === 'th' || pair === 'dh' || pair === 'sh' || pair === 'ch') return 'TH';
  if (pair === 'qu' || pair === 'wh') return 'WQ';
  if (pair === 'oo' || pair === 'ou') return 'U';
  if (pair === 'ai' || pair === 'ay' || pair === 'aa') return 'AI';
  if (pair === 'ee' || pair === 'ea' || pair === 'ie') return 'E';

  if (ch === 'a') return 'AI';
  if (ch === 'e' || ch === 'i' || ch === 'y') return 'E';
  if (ch === 'o') return 'O';
  if (ch === 'u') return 'U';
  if (ch === 'f' || ch === 'v') return 'FV';
  if (ch === 'm' || ch === 'b' || ch === 'p') return 'MBP';
  if (ch === 'l' || ch === 'n' || ch === 'r' || ch === 'd' || ch === 't') return 'L';
  if (ch === 'w' || ch === 'q') return 'WQ';
  if (ch === 's' || ch === 'z' || ch === 'c') return 'TH';
  return 'Rest';
}

/**
 * Generates an approximate timing sequence from dialogue text when no authored
 * viseme/phoneme timestamps are supplied.
 *
 * NOTE: This is a lightweight character-based heuristic — NOT true phoneme recognition.
 */
export function generateHeuristicVisemeTimeline(
  text: string,
  durationSec: number
): VisemeKeyframe[] {
  const cleaned = text.trim().toLowerCase();
  const dur = Math.max(0.2, Number.isFinite(durationSec) ? durationSec : 2.5);
  if (!cleaned) {
    return [{ time: 0, viseme: 'Rest', weight: 0 }];
  }

  const tokens: VisemeType[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === ' ' || ch === ',' || ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === ':') {
      if (tokens[tokens.length - 1] !== 'Rest') {
        tokens.push('Rest');
      }
      continue;
    }
    if (!/[a-z]/.test(ch)) continue;
    const pair = cleaned.slice(i, i + 2);
    const v = charPairToViseme(pair, ch);
    if (pair === 'th' || pair === 'dh' || pair === 'sh' || pair === 'ch' || pair === 'qu' || pair === 'oo' || pair === 'ee') {
      i += 1;
    }
    if (tokens[tokens.length - 1] !== v || v === 'AI' || v === 'O') {
      tokens.push(v);
    }
  }

  if (tokens.length === 0) {
    return [{ time: 0, viseme: 'Rest', weight: 0 }];
  }

  // Leave a short settle period at the tail so the mouth closes naturally
  const activeSpan = dur * 0.94;
  const step = activeSpan / tokens.length;
  const keyframes: VisemeKeyframe[] = tokens.map((viseme, idx) => ({
    time: Math.round(idx * step * 1000) / 1000,
    viseme,
    weight: viseme === 'Rest' ? 0.05 : 0.85,
  }));
  keyframes.push({ time: Math.round(dur * 1000) / 1000, viseme: 'Rest', weight: 0 });
  return keyframes;
}

/**
 * Deterministically samples authored or heuristic viseme keyframes at any seekable time.
 */
export function sampleVisemeAtTime(
  keyframes: VisemeKeyframe[],
  localTime: number,
  intensity = 1,
  mode: LipSyncMode = 'viseme-keyframes'
): VisemeSampleResult {
  const amp = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 1));
  if (amp <= 0.001 || mode === 'off' || keyframes.length === 0) {
    return {
      viseme: 'Rest',
      weight: 0,
      openness: 0,
      weights: {},
      mode: mode === 'off' ? 'off' : mode,
    };
  }

  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  const t = Math.max(0, localTime);

  if (t <= sorted[0].time) {
    const v = sorted[0].viseme;
    const w = (sorted[0].weight ?? (v === 'Rest' ? 0 : 1)) * amp;
    return {
      viseme: v,
      weight: w,
      openness: VISEME_OPENNESS[v] * w,
      weights: w > 0.001 ? { [v]: w } : {},
      mode,
    };
  }

  const last = sorted[sorted.length - 1];
  if (t >= last.time) {
    const v = last.viseme;
    const w = (last.weight ?? (v === 'Rest' ? 0 : 1)) * amp;
    return {
      viseme: v,
      weight: w,
      openness: VISEME_OPENNESS[v] * w,
      weights: w > 0.001 ? { [v]: w } : {},
      mode,
    };
  }

  // Locate surrounding pair and smoothly crossfade
  let prev = sorted[0];
  let next = sorted[1];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (t >= sorted[i].time && t <= sorted[i + 1].time) {
      prev = sorted[i];
      next = sorted[i + 1];
      break;
    }
  }

  const span = Math.max(1e-4, next.time - prev.time);
  const u = Math.max(0, Math.min(1, (t - prev.time) / span));
  const smooth = u * u * (3 - 2 * u);

  const pw = (prev.weight ?? (prev.viseme === 'Rest' ? 0 : 1)) * (1 - smooth) * amp;
  const nw = (next.weight ?? (next.viseme === 'Rest' ? 0 : 1)) * smooth * amp;
  const weights: Partial<Record<VisemeType, number>> = {};
  if (pw > 0.005) weights[prev.viseme] = (weights[prev.viseme] ?? 0) + pw;
  if (nw > 0.005) weights[next.viseme] = (weights[next.viseme] ?? 0) + nw;

  const dominant = nw >= pw ? next.viseme : prev.viseme;
  const dominantWeight = Math.min(1, Math.max(pw, nw));
  const openness = Math.min(
    1,
    VISEME_OPENNESS[prev.viseme] * pw + VISEME_OPENNESS[next.viseme] * nw
  );

  return {
    viseme: dominant,
    weight: Math.round(dominantWeight * 1000) / 1000,
    openness: Math.round(openness * 1000) / 1000,
    weights,
    mode,
  };
}

/**
 * Web Audio RMS amplitude fallback. Explicitly labeled `amplitude-fallback`:
 * it drives jaw/mouth opening from loudness only — NOT phoneme recognition.
 */
export function computeAmplitudeViseme(
  rmsAmplitude: number,
  timeSec: number,
  intensity = 1
): VisemeSampleResult {
  const amp = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 1));
  const level = Math.max(0, Math.min(1, (rmsAmplitude - 0.025) * 4.5)) * amp;
  if (level <= 0.03) {
    return {
      viseme: 'Rest',
      weight: 0,
      openness: 0,
      weights: {},
      mode: 'amplitude-fallback',
    };
  }

  let viseme: VisemeType = 'E';
  if (level > 0.65) viseme = 'AI';
  else if (level > 0.42) viseme = Math.sin(timeSec * 12) > 0 ? 'O' : 'AI';
  else if (level > 0.22) viseme = Math.sin(timeSec * 15) > 0 ? 'E' : 'L';
  else viseme = 'FV';

  const rounded = Math.round(level * 1000) / 1000;
  return {
    viseme,
    weight: rounded,
    openness: Math.round(Math.min(1, level * 1.15) * 1000) / 1000,
    weights: { [viseme]: rounded },
    mode: 'amplitude-fallback',
  };
}
