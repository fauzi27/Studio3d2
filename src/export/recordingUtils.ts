/**
 * Pure recording MIME detection, container labeling, and MediaStream
 * composition/disposal utilities with zero hard browser dependencies so they
 * can be unit tested deterministically in Node.
 */

export const VIDEO_AUDIO_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm',
];

export const VIDEO_ONLY_MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm',
];

export function detectSupportedRecordingMimeType(
  hasAudio: boolean,
  isTypeSupported?: (mime: string) => boolean
): string | null {
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);

  if (!checker) {
    return typeof MediaRecorder === 'undefined' ? null : '';
  }

  const candidates = hasAudio ? VIDEO_AUDIO_MIME_CANDIDATES : VIDEO_ONLY_MIME_CANDIDATES;
  for (const mime of candidates) {
    if (checker(mime)) {
      return mime;
    }
  }
  return '';
}

export function detectSupportedVideoMimeType(): string | null {
  return detectSupportedRecordingMimeType(false);
}

/**
 * Resolves the actual file extension from MediaRecorder's reported mimeType
 * first, falling back to requestedMimeType only when actualMimeType is empty.
 * Never labels WebM output as MP4.
 */
export function resolveExportExtension(
  actualMimeType: string | null | undefined,
  requestedMimeType?: string | null
): 'mp4' | 'webm' {
  const candidate = (actualMimeType || requestedMimeType || '').trim().toLowerCase();
  if (candidate.includes('webm')) return 'webm';
  if (candidate.startsWith('video/mp4')) return 'mp4';
  return 'webm';
}

export function resolveOutputMimeType(
  actualMimeType: string | null | undefined,
  requestedMimeType?: string | null
): string {
  const actual = (actualMimeType || '').trim();
  if (actual) return actual;
  const requested = (requestedMimeType || '').trim();
  if (requested) return requested;
  return 'video/webm';
}

export function formatMimeLabel(mime: string | null | undefined): string {
  if (mime === null || mime === undefined) return 'Unsupported';
  const lower = mime.trim().toLowerCase();
  if (!lower) return 'WebM';
  if (lower.includes('webm')) {
    const hasOpus = lower.includes('opus');
    if (lower.includes('vp9')) return hasOpus ? 'WebM (VP9 + Opus)' : 'WebM (VP9)';
    if (lower.includes('vp8')) return hasOpus ? 'WebM (VP8 + Opus)' : 'WebM (VP8)';
    return hasOpus ? 'WebM (Opus)' : 'WebM';
  }
  if (lower.startsWith('video/mp4')) {
    const hasAac = lower.includes('mp4a') || lower.includes('aac');
    return hasAac ? 'MP4 (H.264 + AAC)' : 'MP4';
  }
  return 'WebM';
}

export interface MinimalMediaTrack {
  kind: string;
  stop(): void;
  readyState?: string;
}

export interface MinimalMediaStream<T extends MinimalMediaTrack = MinimalMediaTrack> {
  getTracks(): T[];
  getVideoTracks(): T[];
  getAudioTracks(): T[];
}

export interface ComposedRecordingStream<TStream> {
  stream: TStream;
  videoTrackCount: number;
  audioTrackCount: number;
  hasAudio: boolean;
  stopAllTracks: () => void;
}

/**
 * Combines a video MediaStream and an optional audio MediaStream into a single
 * MediaStream and returns a deduplicated cleanup function that stops every
 * attached video and audio track.
 */
export function composeRecordingStream<
  TTrack extends MinimalMediaTrack,
  TStream extends MinimalMediaStream<TTrack>,
>(
  videoStream: TStream,
  audioStream: TStream | null | undefined,
  createStream: (tracks: TTrack[]) => TStream
): ComposedRecordingStream<TStream> {
  const videoTracks = videoStream.getVideoTracks();
  const audioTracks = audioStream ? audioStream.getAudioTracks() : [];
  const combinedTracks: TTrack[] = [...videoTracks, ...audioTracks];
  const stream = createStream(combinedTracks);

  let cleanedUp = false;
  const stopAllTracks = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    const seen = new Set<TTrack>();
    const allSources: TTrack[] = [
      ...stream.getTracks(),
      ...videoStream.getTracks(),
      ...(audioStream ? audioStream.getTracks() : []),
    ];
    for (const track of allSources) {
      if (seen.has(track)) continue;
      seen.add(track);
      try {
        track.stop();
      } catch {
        // Ignore already-ended or browser-locked track stop errors
      }
    }
  };

  return {
    stream,
    videoTrackCount: videoTracks.length,
    audioTrackCount: audioTracks.length,
    hasAudio: audioTracks.length > 0,
    stopAllTracks,
  };
}

/**
 * Sanitizes recording filename base and attaches the verified container extension.
 */
export function buildRecordingFilename(
  filenameBase: string | undefined,
  actualMimeType: string | null | undefined,
  requestedMimeType: string | null | undefined,
  timestamp = Date.now()
): string {
  const base = (filenameBase || 'cinematic-studio')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const ext = resolveExportExtension(actualMimeType, requestedMimeType);
  return `${base || 'cinematic-studio'}-${timestamp}.${ext}`;
}
