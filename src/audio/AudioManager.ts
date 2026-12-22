import type {
  AudioCategory,
  AudioContextStateLabel,
  AudioSnapshot,
  AudioTrackRecord,
} from '../types/studio';
import {
  computeAudioTrackSyncState,
  computeEffectiveTrackGain,
  type AudioCueOverride,
} from './audioSync';

interface InternalTrack {
  record: AudioTrackRecord;
  element: HTMLAudioElement;
  objectUrl?: string;
  sourceNode: MediaElementAudioSourceNode | null;
  gainNode: GainNode | null;
  analyserNode: AnalyserNode | null;
  timeDomainBuf: Float32Array<ArrayBuffer> | null;
  rawFile?: File;
  originalFilename?: string;
  mimeType?: string | null;
  format?: string | null;
  sampleRate?: number | null;
  channelCount?: number | null;
  decodingStatus: 'decoded' | 'metadata-only' | 'error' | 'unknown';
  decodeError?: string | null;
}

export interface AudioAssetEntry {
  record: AudioTrackRecord;
  rawFile?: File;
  originalFilename: string | null;
  mimeType: string | null;
  format: string | null;
  sampleRate: number | null;
  channelCount: number | null;
  decodingStatus: 'decoded' | 'metadata-only' | 'error' | 'unknown';
  decodeError: string | null;
}

export interface RecordingAudioStreamResult {
  stream: MediaStream | null;
  warning: string | null;
  cleanup: () => void;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Browser-native audio track manager backed by a Web Audio API mixer graph
 * synchronized deterministically to MasterTimeline.
 *
 * Routing when AudioContext is active:
 *   HTMLAudioElement -> MediaElementAudioSourceNode -> trackGain
 *     -> categoryGain (bgm | sfx | dialogue) -> masterGain
 *     -> audioCtx.destination (always connected for normal playback)
 *     -> recordingDest (MediaStreamAudioDestinationNode, connected only during recording)
 *
 * Falls back cleanly to native HTMLAudioElement volume/mute before user gesture
 * or when Web Audio API is unavailable so normal playback is never broken.
 */
export class AudioManager {
  private readonly tracks = new Map<string, InternalTrack>();
  private readonly cueOverrides = new Map<string, AudioCueOverride>();
  private masterVolume = 0.85;
  private muted = false;
  private playbackRate = 1;
  private lastGlobalTime = 0;

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private categoryGains: Record<AudioCategory, GainNode> | null = null;
  private activeRecordingDest: MediaStreamAudioDestinationNode | null = null;
  private webAudioFailed = false;

  public isAudioCaptureSupported(): boolean {
    const Ctor = getAudioContextConstructor();
    if (!Ctor || this.webAudioFailed) return false;
    return typeof Ctor.prototype.createMediaStreamDestination === 'function';
  }

  public getAudioContextState(): AudioContextStateLabel {
    if (this.webAudioFailed || !getAudioContextConstructor()) return 'unsupported';
    if (!this.audioCtx) return 'uninitialized';
    const s = this.audioCtx.state as AudioContextStateLabel;
    return s;
  }

  public getSupportedAudioFormats(): string[] {
    if (typeof document === 'undefined') return [];
    const probe = document.createElement('audio');
    if (typeof probe.canPlayType !== 'function') return [];
    const formats: Array<[string, string]> = [
      ['MP3', 'audio/mpeg'],
      ['WAV', 'audio/wav'],
      ['OGG', 'audio/ogg; codecs="vorbis"'],
    ];
    return formats
      .filter(([, mime]) => probe.canPlayType(mime) !== '')
      .map(([label]) => label);
  }

  /**
   * Returns live RMS amplitude (0..1) for a loaded track when Web Audio
   * AnalyserNode is attached. Returns 0 when unavailable or paused.
   */
  public getTrackAmplitude(trackIdOrName: string): number {
    const entry = this.findTrackByIdOrName(trackIdOrName);
    if (!entry || entry.element.paused || !entry.analyserNode || !entry.timeDomainBuf) {
      return 0;
    }
    try {
      entry.analyserNode.getFloatTimeDomainData(entry.timeDomainBuf);
      let sumSq = 0;
      const buf = entry.timeDomainBuf;
      for (let i = 0; i < buf.length; i += 1) {
        sumSq += buf[i] * buf[i];
      }
      return Math.min(1, Math.sqrt(sumSq / buf.length));
    } catch {
      return 0;
    }
  }

  public hasTrack(trackIdOrName: string): boolean {
    return Boolean(this.findTrackByIdOrName(trackIdOrName));
  }

  /**
   * Must be invoked inside a user gesture handler (e.g. Play / Record click)
   * to satisfy Android Chrome and iOS autoplay / AudioContext resume rules.
   */
  public unlockAudio(): AudioContext | null {
    const ctx = this.ensureAudioGraph();
    if (!ctx) return null;
    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      void ctx.resume().catch(() => {
        // Browser may still block resume outside a direct gesture
      });
    }
    this.connectAllTracksToGraph();
    this.applyVolumes();
    return ctx;
  }

  /**
   * Creates a mixed MediaStream combining BGM, SFX, and Dialogue tracks for
   * MediaRecorder capture without interrupting normal speaker output.
   */
  public createRecordingAudioStream(): RecordingAudioStreamResult {
    this.releaseRecordingAudioStream();

    if (this.tracks.size === 0) {
      return {
        stream: null,
        warning: null,
        cleanup: () => {},
      };
    }

    const ctx = this.unlockAudio();
    if (!ctx || !this.masterGain || typeof ctx.createMediaStreamDestination !== 'function') {
      return {
        stream: null,
        warning: 'Web Audio capture is unavailable in this browser; recording video only.',
        cleanup: () => {},
      };
    }

    try {
      const dest = ctx.createMediaStreamDestination();
      this.masterGain.connect(dest);
      this.activeRecordingDest = dest;
      const audioTracks = dest.stream.getAudioTracks();
      if (audioTracks.length === 0) {
        this.releaseRecordingAudioStream();
        return {
          stream: null,
          warning: 'No audio track could be captured; recording video only.',
          cleanup: () => {},
        };
      }
      return {
        stream: dest.stream,
        warning:
          ctx.state !== 'running'
            ? 'AudioContext is waiting for a user gesture; audio may be silent until resumed.'
            : null,
        cleanup: () => {
          this.releaseRecordingAudioStream();
        },
      };
    } catch {
      this.releaseRecordingAudioStream();
      return {
        stream: null,
        warning: 'Unable to mix audio stream; recording video only.',
        cleanup: () => {},
      };
    }
  }

  public releaseRecordingAudioStream(): void {
    const dest = this.activeRecordingDest;
    if (!dest) return;
    this.activeRecordingDest = null;
    try {
      this.masterGain?.disconnect(dest);
    } catch {
      // Ignore if already disconnected
    }
    try {
      for (const track of dest.stream.getTracks()) {
        track.stop();
      }
    } catch {
      // Ignore already stopped tracks
    }
  }

  public async addTrackFromFile(file: File, category: AudioCategory): Promise<AudioTrackRecord> {
    const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const objectUrl = URL.createObjectURL(file);
    const el = new Audio();
    el.preload = 'metadata';
    el.crossOrigin = 'anonymous';
    el.src = objectUrl;

    const duration = await this.probeDuration(el);
    const name = file.name.replace(/\.[^/.]+$/, '');
    const ext = file.name.split('.').pop()?.toLowerCase() ?? null;
    const record: AudioTrackRecord = {
      id,
      name,
      category,
      source: 'file',
      duration,
      startTime: 0,
      volume: category === 'bgm' ? 0.55 : 0.9,
      muted: false,
      loop: category === 'bgm',
    };
    el.loop = record.loop;
    el.playbackRate = this.playbackRate;

    const entry: InternalTrack = {
      record,
      element: el,
      objectUrl,
      sourceNode: null,
      gainNode: null,
      analyserNode: null,
      timeDomainBuf: null,
      rawFile: file,
      originalFilename: file.name,
      mimeType: file.type || null,
      format: ext ? ext.toUpperCase() : null,
      sampleRate: null,
      channelCount: null,
      decodingStatus: duration > 0 ? 'metadata-only' : 'unknown',
      decodeError: null,
    };
    this.tracks.set(id, entry);

    // Non-blocking decode probe for sample rate & channel count
    void this.probeAudioFileDetails(file, entry);

    if (this.audioCtx && this.categoryGains) {
      this.connectTrackToGraph(entry);
    }
    this.applyVolumes();
    return { ...record };
  }

  public getAssetEntries(): AudioAssetEntry[] {
    return Array.from(this.tracks.values()).map((entry) => ({
      record: { ...entry.record },
      rawFile: entry.rawFile,
      originalFilename: entry.originalFilename ?? null,
      mimeType: entry.mimeType ?? null,
      format: entry.format ?? null,
      sampleRate: entry.sampleRate ?? null,
      channelCount: entry.channelCount ?? null,
      decodingStatus: entry.decodingStatus,
      decodeError: entry.decodeError ?? null,
    }));
  }

  private async probeAudioFileDetails(file: File, entry: InternalTrack): Promise<void> {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return;
    try {
      const ctx = this.audioCtx ?? new Ctor();
      const buf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      entry.sampleRate = decoded.sampleRate || null;
      entry.channelCount = decoded.numberOfChannels || null;
      entry.decodingStatus = 'decoded';
      if (decoded.duration > 0 && (!entry.record.duration || entry.record.duration <= 0)) {
        entry.record.duration = decoded.duration;
      }
      if (!this.audioCtx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    } catch (err) {
      if (entry.record.duration > 0) {
        entry.decodingStatus = 'metadata-only';
      } else {
        entry.decodingStatus = 'error';
        entry.decodeError =
          err instanceof Error ? err.message : 'Unable to decode audio file in browser.';
      }
    }
  }

  public removeTrack(id: string): void {
    const entry = this.tracks.get(id);
    if (!entry) return;
    this.cueOverrides.delete(id);
    this.cueOverrides.delete(entry.record.name.toLowerCase());
    entry.element.pause();
    entry.element.src = '';
    if (entry.sourceNode) {
      try {
        entry.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      entry.sourceNode = null;
    }
    if (entry.gainNode) {
      try {
        entry.gainNode.disconnect();
      } catch {
        // Ignore
      }
      entry.gainNode = null;
    }
    if (entry.analyserNode) {
      try {
        entry.analyserNode.disconnect();
      } catch {
        // Ignore
      }
      entry.analyserNode = null;
      entry.timeDomainBuf = null;
    }
    if (entry.objectUrl) {
      URL.revokeObjectURL(entry.objectUrl);
    }
    this.tracks.delete(id);
  }

  public updateTrack(
    id: string,
    partial: Partial<Pick<AudioTrackRecord, 'volume' | 'muted' | 'startTime' | 'loop' | 'category'>>
  ): void {
    const entry = this.tracks.get(id);
    if (!entry) return;
    const prevCategory = entry.record.category;
    entry.record = { ...entry.record, ...partial };
    if (partial.loop !== undefined) {
      entry.element.loop = entry.record.loop;
    }
    if (partial.category && partial.category !== prevCategory && entry.gainNode && this.categoryGains) {
      try {
        entry.gainNode.disconnect();
      } catch {
        // Ignore
      }
      entry.gainNode.connect(this.categoryGains[entry.record.category]);
    }
    this.applyVolumes();
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.85));
    this.applyVolumes();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumes();
  }

  public setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.25, Math.min(4, Number.isFinite(rate) ? rate : 1));
    for (const entry of this.tracks.values()) {
      entry.element.playbackRate = this.playbackRate;
    }
  }

  public applyCueOverrides(cues: Map<string, AudioCueOverride>): void {
    this.cueOverrides.clear();
    for (const [key, value] of cues.entries()) {
      this.cueOverrides.set(key.toLowerCase(), { ...value });
    }
  }

  public clearCueOverrides(): void {
    this.cueOverrides.clear();
  }

  public triggerCue(
    trackId: string,
    action: 'play' | 'stop',
    volume?: number,
    offset = 0,
    triggeredAt = this.lastGlobalTime,
    isPlaying = true
  ): void {
    const normalizedKey = trackId.toLowerCase();
    const cue: AudioCueOverride = {
      action,
      triggeredAt,
      offset: Number.isFinite(offset) && offset >= 0 ? offset : 0,
      volume: volume !== undefined ? Math.max(0, Math.min(1, volume)) : undefined,
    };
    this.cueOverrides.set(normalizedKey, cue);

    const entry = this.findTrackByIdOrName(trackId);
    if (!entry) return;
    if (volume !== undefined) {
      entry.record.volume = cue.volume!;
      this.applyVolumes();
    }
    if (action === 'stop') {
      entry.element.pause();
      return;
    }
    try {
      if (cue.offset >= 0) {
        entry.element.currentTime = cue.offset;
      }
      if (isPlaying && !this.muted && !entry.record.muted) {
        this.unlockAudio();
        void entry.element.play().catch(() => {
          // Ignore browser autoplay rejection before user gesture
        });
      }
    } catch {
      // Ignore seek errors on unready media
    }
  }

  public syncTimeline(globalTime: number, isPlaying: boolean, forceSeek = false): void {
    this.lastGlobalTime = globalTime;
    const seekThreshold = forceSeek ? 0.05 : 0.35;

    for (const entry of this.tracks.values()) {
      const { record, element } = entry;
      const cue =
        this.cueOverrides.get(record.id.toLowerCase()) ??
        this.cueOverrides.get(record.name.toLowerCase());

      const sync = computeAudioTrackSyncState({
        track: record,
        globalTime,
        isPlaying,
        masterVolume: this.masterVolume,
        masterMuted: this.muted,
        playbackRate: this.playbackRate,
        cue,
      });

      this.applyTrackGain(entry, sync.effectiveVolume, sync.isMuted);

      if (!isPlaying) {
        if (!element.paused) element.pause();
        if (forceSeek && Math.abs(element.currentTime - sync.targetTime) > seekThreshold) {
          try {
            element.currentTime = sync.targetTime;
          } catch {
            // Ignore seek errors before metadata is loaded
          }
        }
        continue;
      }

      if (!sync.shouldPlay) {
        if (!element.paused) element.pause();
        if (forceSeek && Math.abs(element.currentTime - sync.targetTime) > seekThreshold) {
          try {
            element.currentTime = sync.targetTime;
          } catch {
            // Ignore
          }
        }
        continue;
      }

      if (Math.abs(element.currentTime - sync.targetTime) > seekThreshold) {
        try {
          element.currentTime = sync.targetTime;
        } catch {
          // Ignore seek errors before metadata is loaded
        }
      }
      if (element.paused) {
        void element.play().catch(() => {
          // Ignore browser autoplay restriction until user interacts
        });
      }
    }
  }

  public pauseAll(): void {
    for (const entry of this.tracks.values()) {
      if (!entry.element.paused) {
        entry.element.pause();
      }
    }
  }

  public stopAll(): void {
    this.lastGlobalTime = 0;
    this.cueOverrides.clear();
    for (const entry of this.tracks.values()) {
      entry.element.pause();
      try {
        entry.element.currentTime = 0;
      } catch {
        // Ignore
      }
    }
  }

  public handleVisibilityChange(hidden: boolean): void {
    if (hidden) {
      this.pauseAll();
      if (this.audioCtx && this.audioCtx.state === 'running') {
        void this.audioCtx.suspend().catch(() => {
          // Ignore
        });
      }
    }
  }

  public getSnapshot(): AudioSnapshot {
    return {
      tracks: Array.from(this.tracks.values()).map((t) => ({ ...t.record })),
      masterVolume: this.masterVolume,
      muted: this.muted,
      audioContextState: this.getAudioContextState(),
      captureSupported: this.isAudioCaptureSupported(),
    };
  }

  public dispose(): void {
    this.releaseRecordingAudioStream();
    for (const id of Array.from(this.tracks.keys())) {
      this.removeTrack(id);
    }
    this.cueOverrides.clear();
    if (this.categoryGains) {
      for (const node of Object.values(this.categoryGains)) {
        try {
          node.disconnect();
        } catch {
          // Ignore
        }
      }
      this.categoryGains = null;
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // Ignore
      }
      this.masterGain = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {
          // Ignore
        });
      }
    }
  }

  private ensureAudioGraph(): AudioContext | null {
    if (this.webAudioFailed) return null;
    if (this.audioCtx && this.audioCtx.state !== 'closed') return this.audioCtx;

    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      const bgmGain = ctx.createGain();
      const sfxGain = ctx.createGain();
      const dialogueGain = ctx.createGain();

      bgmGain.connect(masterGain);
      sfxGain.connect(masterGain);
      dialogueGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.audioCtx = ctx;
      this.masterGain = masterGain;
      this.categoryGains = {
        bgm: bgmGain,
        sfx: sfxGain,
        dialogue: dialogueGain,
      };
      this.applyVolumes();
      return ctx;
    } catch {
      this.webAudioFailed = true;
      return null;
    }
  }

  private connectAllTracksToGraph(): void {
    if (!this.audioCtx || !this.categoryGains) return;
    for (const entry of this.tracks.values()) {
      this.connectTrackToGraph(entry);
    }
  }

  private connectTrackToGraph(entry: InternalTrack): void {
    if (!this.audioCtx || !this.categoryGains || entry.sourceNode) return;
    try {
      const source = this.audioCtx.createMediaElementSource(entry.element);
      const gain = this.audioCtx.createGain();
      source.connect(gain);
      gain.connect(this.categoryGains[entry.record.category]);

      // Parallel analyser tap for optional lip-sync amplitude fallback (never alters output)
      if (typeof this.audioCtx.createAnalyser === 'function') {
        const analyser = this.audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.55;
        gain.connect(analyser);
        entry.analyserNode = analyser;
        entry.timeDomainBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      }

      entry.sourceNode = source;
      entry.gainNode = gain;
      // Web Audio nodes now control gain & mute exclusively.
      entry.element.volume = 1;
      entry.element.muted = false;
    } catch {
      // Keep native HTMLAudioElement volume fallback if element cannot be routed
      entry.sourceNode = null;
      entry.gainNode = null;
      entry.analyserNode = null;
      entry.timeDomainBuf = null;
    }
  }

  private findTrackByIdOrName(query: string): InternalTrack | undefined {
    const exact = this.tracks.get(query);
    if (exact) return exact;
    const lowered = query.toLowerCase();
    for (const entry of this.tracks.values()) {
      if (entry.record.name.toLowerCase() === lowered) {
        return entry;
      }
    }
    return undefined;
  }

  private applyTrackGain(entry: InternalTrack, effective: number, isMuted: boolean): void {
    if (entry.gainNode && this.masterGain && this.audioCtx) {
      // Track gain handles per-track volume & mute; masterGain handles master volume & mute
      const trackGain =
        entry.record.muted || this.muted
          ? 0
          : this.masterVolume > 0
            ? Math.max(0, Math.min(1, effective / this.masterVolume))
            : 0;
      entry.gainNode.gain.value = trackGain;
      entry.element.volume = 1;
      entry.element.muted = false;
    } else {
      entry.element.volume = Math.max(0, Math.min(1, effective));
      entry.element.muted = isMuted;
    }
  }

  private applyVolumes(): void {
    if (this.masterGain) {
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
    }
    for (const entry of this.tracks.values()) {
      const effective = computeEffectiveTrackGain(
        entry.record.volume,
        entry.record.muted,
        this.masterVolume,
        this.muted
      );
      this.applyTrackGain(entry, effective, this.muted || entry.record.muted);
    }
  }

  private probeDuration(el: HTMLAudioElement): Promise<number> {
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => resolve(0), 2500);
      const finish = (val: number) => {
        window.clearTimeout(timeout);
        resolve(Number.isFinite(val) && val > 0 ? val : 0);
      };
      el.addEventListener('loadedmetadata', () => finish(el.duration), { once: true });
      el.addEventListener('error', () => finish(0), { once: true });
    });
  }
}
