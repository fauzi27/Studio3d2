/**
 * Centralized master timeline clock.
 * Phase 1 drives active clip playback deterministically through one clock.
 * Designed to schedule camera/character/audio scene script events in Phases 3-4.
 */

export interface TimelineSnapshot {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  loop: boolean;
}

export class MasterTimeline {
  private _isPlaying = false;
  private _currentTime = 0;
  private _duration = 0;
  private _speed = 1;
  private _loop = true;
  private _lastTickLooped = false;

  public get isPlaying(): boolean {
    return this._isPlaying;
  }

  public get currentTime(): number {
    return this._currentTime;
  }

  public get duration(): number {
    return this._duration;
  }

  public get speed(): number {
    return this._speed;
  }

  public get loop(): boolean {
    return this._loop;
  }

  public get lastTickLooped(): boolean {
    return this._lastTickLooped;
  }

  public setDuration(duration: number): void {
    this._duration = Math.max(0, Number.isFinite(duration) ? duration : 0);
    if (this._currentTime > this._duration) {
      this._currentTime = this._duration;
    }
  }

  public setSpeed(speed: number): void {
    this._speed = Math.min(4, Math.max(0.1, Number.isFinite(speed) ? speed : 1));
  }

  public setLoop(loop: boolean): void {
    this._loop = loop;
  }

  public play(): void {
    if (this._duration <= 0) return;
    if (!this._loop && this._currentTime >= this._duration) {
      this._currentTime = 0;
    }
    this._lastTickLooped = false;
    this._isPlaying = true;
  }

  public pause(): void {
    this._isPlaying = false;
    this._lastTickLooped = false;
  }

  public stop(): void {
    this._isPlaying = false;
    this._currentTime = 0;
    this._lastTickLooped = false;
  }

  public restart(): void {
    this._currentTime = 0;
    this._lastTickLooped = false;
    this._isPlaying = this._duration > 0;
  }

  public seek(time: number): void {
    this._lastTickLooped = false;
    if (this._duration <= 0) {
      this._currentTime = 0;
      return;
    }
    const clamped = Math.max(0, Math.min(this._duration, Number.isFinite(time) ? time : 0));
    this._currentTime = clamped;
  }

  /**
   * Advances master time by deltaSeconds * speed.
   * Returns true if playback state or time changed.
   */
  public tick(deltaSeconds: number): boolean {
    this._lastTickLooped = false;
    if (!this._isPlaying || this._duration <= 0 || deltaSeconds <= 0) {
      return false;
    }
    const clampedDelta = Math.min(deltaSeconds, 0.25);
    let next = this._currentTime + clampedDelta * this._speed;
    if (next >= this._duration) {
      if (this._loop) {
        next = next % this._duration;
        this._lastTickLooped = true;
      } else {
        next = this._duration;
        this._isPlaying = false;
      }
    }
    this._currentTime = next;
    return true;
  }

  public getSnapshot(): TimelineSnapshot {
    return {
      isPlaying: this._isPlaying,
      currentTime: this._currentTime,
      duration: this._duration,
      speed: this._speed,
      loop: this._loop,
    };
  }
}
