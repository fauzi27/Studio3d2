import type { CameraKeyframe, Vector3Tuple } from '../types/studio';
import { easeInOutCubic } from './CameraTransitions';

export interface SampledCameraKeyframe {
  position: Vector3Tuple;
  target: Vector3Tuple;
  rotation: Vector3Tuple | null;
  fov: number;
  lookAtTargetId: string | null;
}

export function sortCameraKeyframes(keyframes: CameraKeyframe[]): CameraKeyframe[] {
  return [...keyframes].sort((a, b) => a.time - b.time);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const delta = ((((b - a) % 360) + 540) % 360) - 180;
  return a + delta * t;
}

function lerpVec3(a: Vector3Tuple, b: Vector3Tuple, t: number): Vector3Tuple {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

/**
 * Applies camera composition framing offset (x = right/left rule-of-thirds,
 * y = vertical headroom shift, z = forward/back depth offset) relative to the
 * horizontal camera-to-target basis.
 */
export function computeCompositionTarget(
  baseTarget: Vector3Tuple,
  cameraPos: Vector3Tuple,
  offset?: Vector3Tuple
): Vector3Tuple {
  if (!offset || (offset.x === 0 && offset.y === 0 && offset.z === 0)) {
    return { ...baseTarget };
  }
  const fx = baseTarget.x - cameraPos.x;
  const fz = baseTarget.z - cameraPos.z;
  const horizLen = Math.hypot(fx, fz);
  const fwdX = horizLen > 1e-4 ? fx / horizLen : 0;
  const fwdZ = horizLen > 1e-4 ? fz / horizLen : -1;
  // Right vector = normalize(forward x up) with up = (0, 1, 0)
  const rightX = -fwdZ;
  const rightZ = fwdX;
  return {
    x: baseTarget.x + rightX * offset.x + fwdX * offset.z,
    y: baseTarget.y + offset.y,
    z: baseTarget.z + rightZ * offset.x + fwdZ * offset.z,
  };
}

/**
 * Interpolates position, rotation, look-at target, composition offset, and FOV
 * cleanly across sorted camera keyframes at a given time in seconds.
 */
export function interpolateCameraKeyframes(
  keyframes: CameraKeyframe[],
  timeSeconds: number,
  resolveLookAt?: (targetId: string) => Vector3Tuple | null
): SampledCameraKeyframe | null {
  if (keyframes.length === 0) return null;
  const sorted = sortCameraKeyframes(keyframes);

  const resolveTarget = (kf: CameraKeyframe): { target: Vector3Tuple; targetId: string | null } => {
    if (typeof kf.lookAtTarget === 'string' && kf.lookAtTarget.trim().length > 0) {
      const id = kf.lookAtTarget.trim();
      const dynamic = resolveLookAt?.(id);
      return {
        target: dynamic ? { ...dynamic } : { ...kf.target },
        targetId: id,
      };
    }
    if (kf.lookAtTarget && typeof kf.lookAtTarget === 'object') {
      return { target: { ...kf.lookAtTarget }, targetId: null };
    }
    return { target: { ...kf.target }, targetId: null };
  };

  if (sorted.length === 1 || timeSeconds <= sorted[0].time) {
    const first = sorted[0];
    const { target, targetId } = resolveTarget(first);
    return {
      position: { ...first.position },
      target: computeCompositionTarget(target, first.position, first.compositionOffset),
      rotation: first.rotation ? { ...first.rotation } : null,
      fov: first.fov,
      lookAtTargetId: targetId,
    };
  }

  const last = sorted[sorted.length - 1];
  if (timeSeconds >= last.time) {
    const { target, targetId } = resolveTarget(last);
    return {
      position: { ...last.position },
      target: computeCompositionTarget(target, last.position, last.compositionOffset),
      rotation: last.rotation ? { ...last.rotation } : null,
      fov: last.fov,
      lookAtTargetId: targetId,
    };
  }

  let prev = sorted[0];
  let next = sorted[1];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (timeSeconds >= sorted[i].time && timeSeconds <= sorted[i + 1].time) {
      prev = sorted[i];
      next = sorted[i + 1];
      break;
    }
  }

  if (next.transition === 'cut') {
    const { target, targetId } = resolveTarget(prev);
    return {
      position: { ...prev.position },
      target: computeCompositionTarget(target, prev.position, prev.compositionOffset),
      rotation: prev.rotation ? { ...prev.rotation } : null,
      fov: prev.fov,
      lookAtTargetId: targetId,
    };
  }

  const span = Math.max(1e-5, next.time - prev.time);
  const rawT = Math.max(0, Math.min(1, (timeSeconds - prev.time) / span));
  const eased = easeInOutCubic(rawT);

  const position = lerpVec3(prev.position, next.position, eased);
  const prevTargetRes = resolveTarget(prev);
  const nextTargetRes = resolveTarget(next);
  const baseTarget = lerpVec3(prevTargetRes.target, nextTargetRes.target, eased);

  const prevOffset = prev.compositionOffset ?? { x: 0, y: 0, z: 0 };
  const nextOffset = next.compositionOffset ?? { x: 0, y: 0, z: 0 };
  const offset = lerpVec3(prevOffset, nextOffset, eased);

  let rotation: Vector3Tuple | null = null;
  if (prev.rotation && next.rotation) {
    rotation = {
      x: lerpAngleDeg(prev.rotation.x, next.rotation.x, eased),
      y: lerpAngleDeg(prev.rotation.y, next.rotation.y, eased),
      z: lerpAngleDeg(prev.rotation.z, next.rotation.z, eased),
    };
  } else if (prev.rotation) {
    rotation = { ...prev.rotation };
  } else if (next.rotation) {
    rotation = { ...next.rotation };
  }

  return {
    position,
    target: computeCompositionTarget(baseTarget, position, offset),
    rotation,
    fov: lerp(prev.fov, next.fov, eased),
    lookAtTargetId: nextTargetRes.targetId ?? prevTargetRes.targetId,
  };
}
