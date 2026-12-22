import type { ExportSnapshot } from '../types/studio';
import {
  buildRecordingFilename,
  composeRecordingStream,
  detectSupportedRecordingMimeType,
  formatMimeLabel,
  resolveOutputMimeType,
  type ComposedRecordingStream,
} from './recordingUtils';

export { detectSupportedVideoMimeType, formatMimeLabel } from './recordingUtils';

/**
 * Browser-native audio+video recorder combining HTMLCanvasElement.captureStream()
 * with an optional Web Audio MediaStreamAudioDestinationNode stream through a
 * single MediaRecorder instance with accurate MIME detection, pause/resume sync,
 * multi-scene progress tracking, re-download URL retention, and complete track disposal.
 */
export class VideoRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private composedStream: ComposedRecordingStream<MediaStream> | null = null;
  private chunks: BlobPart[] = [];
  private accumulatedElapsedMs = 0;
  private segmentStartedAt = 0;
  private isRecording = false;
  private isPaused = false;
  private fps = 30;
  private bitrateMbps = 8;
  private recordScriptMode = false;
  private hasAudio = false;
  private audioWarning: string | null = null;
  private progress = 0;
  private activeSceneIndex = 0;
  private activeSceneName: string | null = null;
  private sceneCount = 0;
  private lastExportSizeBytes: number | null = null;
  private lastExportName: string | null = null;
  private lastExportUrl: string | null = null;
  private lastExportHasAudio = false;
  private actualMimeType: string | null = null;
  private error: string | null = null;
  private readonly supportedMimeType: string | null;
  private onCompleteCb: ((blobSize: number, filename: string) => void) | null = null;
  private onReleaseAudioCb: (() => void) | null = null;

  constructor() {
    this.supportedMimeType = detectSupportedRecordingMimeType(true);
  }

  public isSupported(): boolean {
    if (typeof HTMLCanvasElement === 'undefined' || typeof MediaRecorder === 'undefined') {
      return false;
    }
    return (
      typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
      this.supportedMimeType !== null
    );
  }

  public updateSequenceProgress(opts: {
    progress: number;
    activeSceneIndex: number;
    activeSceneName: string | null;
    sceneCount: number;
  }): void {
    this.progress = Math.max(0, Math.min(1, Number.isFinite(opts.progress) ? opts.progress : 0));
    this.activeSceneIndex = opts.activeSceneIndex;
    this.activeSceneName = opts.activeSceneName;
    this.sceneCount = opts.sceneCount;
  }

  public start(
    canvas: HTMLCanvasElement,
    opts: {
      fps: number;
      bitrateMbps: number;
      recordScriptMode?: boolean;
      sceneCount?: number;
      filenameBase?: string;
      audioStream?: MediaStream | null;
      audioWarning?: string | null;
      onReleaseAudio?: () => void;
      onComplete?: (blobSize: number, filename: string) => void;
    }
  ): boolean {
    this.error = null;
    this.audioWarning = opts.audioWarning ?? null;
    this.actualMimeType = null;
    this.progress = 0;
    this.activeSceneIndex = 0;
    this.activeSceneName = null;
    this.sceneCount = opts.sceneCount ?? 0;

    if (this.isRecording) return false;
    if (!this.isSupported()) {
      this.error = 'Video recording is not supported in this browser.';
      opts.onReleaseAudio?.();
      return false;
    }

    this.fps = Math.max(15, Math.min(60, Math.round(opts.fps)));
    this.bitrateMbps = Math.max(1, Math.min(24, opts.bitrateMbps));
    this.recordScriptMode = Boolean(opts.recordScriptMode);
    this.onCompleteCb = opts.onComplete ?? null;
    this.onReleaseAudioCb = opts.onReleaseAudio ?? null;
    this.chunks = [];
    this.accumulatedElapsedMs = 0;

    try {
      const videoStream = canvas.captureStream(this.fps);
      const composed = composeRecordingStream<MediaStreamTrack, MediaStream>(
        videoStream,
        opts.audioStream ?? null,
        (tracks) => new MediaStream(tracks)
      );

      if (composed.videoTrackCount === 0) {
        composed.stopAllTracks();
        this.onReleaseAudioCb?.();
        this.onReleaseAudioCb = null;
        this.error = 'Unable to capture WebGL canvas video track.';
        return false;
      }

      this.composedStream = composed;
      this.hasAudio = composed.hasAudio;

      const selectedMime = detectSupportedRecordingMimeType(composed.hasAudio);
      const recorderOpts: MediaRecorderOptions = {
        videoBitsPerSecond: Math.round(this.bitrateMbps * 1_000_000),
      };
      if (composed.hasAudio) {
        recorderOpts.audioBitsPerSecond = 128_000;
      }
      if (selectedMime) {
        recorderOpts.mimeType = selectedMime;
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(composed.stream, recorderOpts);
      } catch {
        recorder = new MediaRecorder(composed.stream);
      }

      this.actualMimeType = recorder.mimeType || selectedMime || null;

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          this.chunks.push(ev.data);
        }
      };

      recorder.onpause = () => {
        if (this.isRecording && !this.isPaused) {
          this.accumulatedElapsedMs += Math.max(0, performance.now() - this.segmentStartedAt);
          this.isPaused = true;
        }
      };

      recorder.onresume = () => {
        if (this.isRecording && this.isPaused) {
          this.segmentStartedAt = performance.now();
          this.isPaused = false;
        }
      };

      recorder.onstop = () => {
        const finalMime = resolveOutputMimeType(recorder.mimeType, selectedMime);
        this.actualMimeType = finalMime;
        const filename = buildRecordingFilename(opts.filenameBase, recorder.mimeType, selectedMime);
        const blob = new Blob(this.chunks, { type: finalMime });

        this.chunks = [];
        this.isRecording = false;
        this.isPaused = false;
        this.recordScriptMode = false;
        this.accumulatedElapsedMs = 0;
        this.progress = blob.size > 0 ? 1 : 0;
        this.cleanupStreamsAndAudio();
        this.mediaRecorder = null;

        if (blob.size > 0) {
          this.revokeLastExportUrl();
          const downloadUrl = URL.createObjectURL(blob);
          this.lastExportUrl = downloadUrl;
          this.lastExportSizeBytes = blob.size;
          this.lastExportName = filename;
          this.lastExportHasAudio = this.hasAudio;
          this.triggerDownload(downloadUrl, filename);
          this.onCompleteCb?.(blob.size, filename);
        } else {
          this.error = 'Recording produced an empty file.';
          this.onCompleteCb?.(0, filename);
        }
        this.onCompleteCb = null;
      };

      recorder.onerror = () => {
        this.error = 'Recording encountered an encoder error.';
        this.stop();
      };

      this.mediaRecorder = recorder;
      this.segmentStartedAt = performance.now();
      this.isRecording = true;
      this.isPaused = false;
      recorder.start(250);
      return true;
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Unable to start audio-video recording.';
      this.cleanupStreamsAndAudio();
      this.isRecording = false;
      this.isPaused = false;
      this.recordScriptMode = false;
      this.hasAudio = false;
      this.mediaRecorder = null;
      return false;
    }
  }

  public pause(): void {
    if (!this.mediaRecorder || !this.isRecording || this.isPaused) return;
    try {
      if (this.mediaRecorder.state === 'recording' && typeof this.mediaRecorder.pause === 'function') {
        this.mediaRecorder.pause();
        this.accumulatedElapsedMs += Math.max(0, performance.now() - this.segmentStartedAt);
        this.isPaused = true;
      }
    } catch {
      // Ignore if browser codec does not support pause
    }
  }

  public resume(): void {
    if (!this.mediaRecorder || !this.isRecording || !this.isPaused) return;
    try {
      if (this.mediaRecorder.state === 'paused' && typeof this.mediaRecorder.resume === 'function') {
        this.mediaRecorder.resume();
        this.segmentStartedAt = performance.now();
        this.isPaused = false;
      }
    } catch {
      // Ignore if browser codec does not support resume
    }
  }

  public stop(): void {
    if (!this.mediaRecorder) {
      this.isRecording = false;
      this.isPaused = false;
      this.recordScriptMode = false;
      this.accumulatedElapsedMs = 0;
      this.cleanupStreamsAndAudio();
      return;
    }
    try {
      if (this.mediaRecorder.state !== 'inactive') {
        if (
          this.mediaRecorder.state === 'recording' &&
          typeof this.mediaRecorder.requestData === 'function'
        ) {
          try {
            this.mediaRecorder.requestData();
          } catch {
            // Ignore if browser rejects requestData immediately prior to stop
          }
        }
        this.mediaRecorder.stop();
      } else {
        this.isRecording = false;
        this.isPaused = false;
        this.recordScriptMode = false;
        this.cleanupStreamsAndAudio();
        this.mediaRecorder = null;
      }
    } catch {
      this.isRecording = false;
      this.isPaused = false;
      this.recordScriptMode = false;
      this.cleanupStreamsAndAudio();
      this.mediaRecorder = null;
    }
  }

  public isRecordingScript(): boolean {
    return this.isRecording && this.recordScriptMode;
  }

  public getSnapshot(): ExportSnapshot {
    const liveMs =
      this.isRecording && !this.isPaused
        ? Math.max(0, performance.now() - this.segmentStartedAt)
        : 0;
    const elapsedSec = this.isRecording ? (this.accumulatedElapsedMs + liveMs) / 1000 : 0;
    return {
      isRecording: this.isRecording,
      isPaused: this.isPaused,
      elapsedSec,
      progress: this.progress,
      activeSceneIndex: this.activeSceneIndex,
      activeSceneName: this.activeSceneName,
      sceneCount: this.sceneCount,
      fps: this.fps,
      bitrateMbps: this.bitrateMbps,
      supportedMimeType: this.supportedMimeType,
      actualMimeType: this.actualMimeType,
      isSupported: this.isSupported(),
      hasAudio: this.hasAudio,
      audioWarning: this.audioWarning,
      lastExportSizeBytes: this.lastExportSizeBytes,
      lastExportName: this.lastExportName,
      lastExportUrl: this.lastExportUrl,
      lastExportHasAudio: this.lastExportHasAudio,
      recordScriptMode: this.recordScriptMode,
      error: this.error,
    };
  }

  public getFormatLabel(): string {
    return formatMimeLabel(this.actualMimeType ?? this.supportedMimeType);
  }

  public dispose(): void {
    this.stop();
    this.cleanupStreamsAndAudio();
    this.revokeLastExportUrl();
    this.onCompleteCb = null;
  }

  private revokeLastExportUrl(): void {
    if (this.lastExportUrl) {
      URL.revokeObjectURL(this.lastExportUrl);
      this.lastExportUrl = null;
    }
  }

  private cleanupStreamsAndAudio(): void {
    if (this.composedStream) {
      this.composedStream.stopAllTracks();
      this.composedStream = null;
    }
    if (this.onReleaseAudioCb) {
      const release = this.onReleaseAudioCb;
      this.onReleaseAudioCb = null;
      try {
        release();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  private triggerDownload(url: string, filename: string): void {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}
