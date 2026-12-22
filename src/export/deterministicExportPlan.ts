/**
 * Architectural investigation note for future deterministic offline frame rendering:
 *
 * Current production export uses real-time MediaRecorder + HTMLCanvasElement.captureStream()
 * paired with a Web Audio API MediaStreamAudioDestinationNode. This guarantees native mobile
 * support and real-time audio-video muxing without large WASM downloads.
 *
 * Future deterministic offline rendering option (not yet wired into the live UI):
 * 1. Step MasterTimeline by fixed dt = 1 / fps without requestAnimationFrame jitter.
 * 2. Call resolveDeterministicScriptState() + CharacterManager.updateAll(dt) +
 *    CameraDirector.applyKeyframesAt() + StudioRenderer.render().
 * 3. Capture each frame as a VideoFrame (WebCodecs VideoEncoder) or raw RGBA buffer
 *    and mux alongside an OfflineAudioContext-rendered Opus/AAC track using a lightweight
 *    WebM/MP4 muxer (e.g., webm-muxer / mp4-muxer).
 *
 * Benefits: zero dropped frames on low-end Android devices or software WebGL, exact
 * frame-accurate audio-video sync, and arbitrary resolution exports (e.g. 1080p/4K).
 * Trade-off: requires WebCodecs support + OfflineAudioContext mixing + muxer bundle.
 */

export interface DeterministicFrameJob {
  totalDurationSec: number;
  fps: number;
  width: number;
  height: number;
}

export function computeDeterministicFrameCount(job: DeterministicFrameJob): number {
  const safeFps = Math.max(1, Math.min(120, Math.round(job.fps)));
  const safeDur = Math.max(0, Number.isFinite(job.totalDurationSec) ? job.totalDurationSec : 0);
  return Math.max(1, Math.ceil(safeDur * safeFps));
}
