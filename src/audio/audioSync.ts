import type { AudioTrackRecord } from '../types/studio';

export interface AudioCueOverride {
  action: 'play' | 'stop';
  /** MasterTimeline time when the cue fired */
  triggeredAt: number;
  /** Offset into the audio track when the cue fired */
  offset: number;
  /** Optional volume override from the script event */
  volume?: number;
}

export interface ComputedAudioSync {
  shouldPlay: boolean;
  targetTime: number;
  effectiveVolume: number;
  isMuted: boolean;
}

/**
 * Pure gain calculation for master * track volume and mute flags.
 */
export function computeEffectiveTrackGain(
  trackVolume: number,
  trackMuted: boolean,
  masterVolume: number,
  masterMuted: boolean,
  cueVolumeOverride?: number
): number {
  if (masterMuted || trackMuted) return 0;
  const vol = cueVolumeOverride !== undefined ? cueVolumeOverride : trackVolume;
  const clampedVol = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0));
  const clampedMaster = Math.max(0, Math.min(1, Number.isFinite(masterVolume) ? masterVolume : 0));
  return clampedVol * clampedMaster;
}

/**
 * Pure deterministic calculation of whether an audio track should play,
 * at what media timestamp, and at what effective gain for a given MasterTimeline time.
 */
export function computeAudioTrackSyncState(opts: {
  track: Pick<AudioTrackRecord, 'duration' | 'startTime' | 'volume' | 'muted' | 'loop'>;
  globalTime: number;
  isPlaying: boolean;
  masterVolume: number;
  masterMuted: boolean;
  playbackRate?: number;
  cue?: AudioCueOverride;
}): ComputedAudioSync {
  const { track, globalTime, isPlaying, masterVolume, masterMuted, cue } = opts;
  const rate = Math.max(0.25, Math.min(4, Number.isFinite(opts.playbackRate) ? opts.playbackRate! : 1));
  const isMuted = masterMuted || track.muted;
  const effectiveVolume = computeEffectiveTrackGain(
    track.volume,
    track.muted,
    masterVolume,
    masterMuted,
    cue?.volume
  );

  // Explicit script stop cue overrides playback until another play cue or seek before it
  if (cue && cue.action === 'stop') {
    const rawTime = Math.max(0, cue.offset);
    return {
      shouldPlay: false,
      targetTime:
        track.duration > 0 && !track.loop ? Math.min(track.duration, rawTime) : rawTime,
      effectiveVolume,
      isMuted,
    };
  }

  let rawLocal: number;
  if (cue && cue.action === 'play') {
    const elapsedSinceCue = Math.max(0, globalTime - cue.triggeredAt);
    rawLocal = Math.max(0, cue.offset) + elapsedSinceCue * rate;
  } else {
    rawLocal = globalTime - track.startTime;
  }

  const withinWindow =
    rawLocal >= 0 && (track.loop || track.duration <= 0 || rawLocal < track.duration);

  const clampedTime =
    rawLocal < 0
      ? 0
      : track.loop && track.duration > 0
        ? rawLocal % track.duration
        : track.duration > 0
          ? Math.min(track.duration, rawLocal)
          : rawLocal;

  return {
    shouldPlay: isPlaying && withinWindow && !isMuted,
    targetTime: clampedTime,
    effectiveVolume,
    isMuted,
  };
}
