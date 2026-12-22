import type { CharacterInteractionMode, Vector3Tuple } from '../types/studio';

export function slugifyCharacterId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'actor';
}

export function generateUniqueCharacterId(
  preferred: string | undefined,
  existingIds: Iterable<string>
): string {
  const taken = new Set<string>();
  for (const id of existingIds) {
    taken.add(id.toLowerCase());
  }
  const base = slugifyCharacterId(preferred ?? 'actor');
  if (!taken.has(base)) {
    return base;
  }
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

/**
 * Computes Y-axis yaw angle in degrees so a Three.js Y-up character whose forward
 * vector is +Z at rotationY = 0 faces directly toward targetPos.
 */
export function computeFacingAngleDeg(fromPos: Vector3Tuple, toPos: Vector3Tuple): number {
  const dx = toPos.x - fromPos.x;
  const dz = toPos.z - fromPos.z;
  if (Math.hypot(dx, dz) < 1e-4) {
    return 0;
  }
  return (Math.atan2(dx, dz) * 180) / Math.PI;
}

export function computeHorizontalDistance(a: Vector3Tuple, b: Vector3Tuple): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/**
 * Suggests a non-overlapping ground spawn position arranged neatly around the center mark.
 */
export function computeDefaultSpawnPosition(existingCount: number): Vector3Tuple {
  if (existingCount <= 0) return { x: 0, y: 0, z: 0 };
  const offsets: Vector3Tuple[] = [
    { x: 1.05, y: 0, z: -0.35 },
    { x: -1.05, y: 0, z: -0.35 },
    { x: 0.9, y: 0, z: -1.5 },
    { x: -0.9, y: 0, z: -1.6 },
    { x: 2.6, y: 0, z: 0.6 },
    { x: -2.6, y: 0, z: 0.6 },
  ];
  const idx = existingCount - 1;
  if (idx < offsets.length) return { ...offsets[idx] };
  const ring = Math.floor(idx / 6) + 1;
  const angle = (idx * Math.PI) / 3;
  return {
    x: Math.round(Math.cos(angle) * (2.2 + ring * 0.9) * 100) / 100,
    y: 0,
    z: Math.round(Math.sin(angle) * (2.2 + ring * 0.9) * 100) / 100,
  };
}

export interface CharacterInteractionResolution {
  facingYawDeg: number;
  distance: number;
  shouldTurn: boolean;
  preferredClipRole: 'talk' | 'idle';
}

export function resolveCharacterInteraction(
  actorPos: Vector3Tuple,
  targetPos: Vector3Tuple,
  mode: CharacterInteractionMode
): CharacterInteractionResolution {
  const distance = computeHorizontalDistance(actorPos, targetPos);
  const facingYawDeg = computeFacingAngleDeg(actorPos, targetPos);
  return {
    facingYawDeg,
    distance,
    shouldTurn: mode !== 'none' && distance > 0.01,
    preferredClipRole: mode === 'talk' ? 'talk' : 'idle',
  };
}
