import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecordingFilename,
  composeRecordingStream,
  detectSupportedRecordingMimeType,
  formatMimeLabel,
  resolveExportExtension,
  resolveOutputMimeType,
  type MinimalMediaStream,
  type MinimalMediaTrack,
} from './recordingUtils';

function createMockTrack(kind: 'video' | 'audio'): MinimalMediaTrack & { stopCount: number } {
  return {
    kind,
    stopCount: 0,
    readyState: 'live',
    stop() {
      this.stopCount += 1;
      this.readyState = 'ended';
    },
  };
}

function createMockStream(tracks: MinimalMediaTrack[]): MinimalMediaStream {
  return {
    getTracks: () => [...tracks],
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  };
}

test('detectSupportedRecordingMimeType prefers combined video+audio codec when audio is present', () => {
  const mimeWithAudio = detectSupportedRecordingMimeType(true, (m) =>
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'].includes(m)
  );
  assert.equal(mimeWithAudio, 'video/webm;codecs=vp9,opus');

  const mimeVideoOnly = detectSupportedRecordingMimeType(false, (m) =>
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'].includes(m)
  );
  assert.equal(mimeVideoOnly, 'video/webm;codecs=vp9');

  const mp4Fallback = detectSupportedRecordingMimeType(true, (m) => m === 'video/mp4;codecs=avc1,mp4a.40.2');
  assert.equal(mp4Fallback, 'video/mp4;codecs=avc1,mp4a.40.2');
});

test('never labels WebM output as MP4 even if MP4 was requested', () => {
  assert.equal(resolveExportExtension('video/webm;codecs=vp9,opus', 'video/mp4'), 'webm');
  assert.equal(resolveExportExtension('video/webm', 'video/mp4;codecs=avc1'), 'webm');
  assert.equal(resolveExportExtension('', 'video/webm;codecs=vp8'), 'webm');
  assert.equal(resolveExportExtension('', 'video/mp4;codecs=avc1'), 'mp4');
  assert.equal(resolveExportExtension('video/mp4;codecs=avc1,mp4a.40.2', 'video/webm'), 'mp4');
  assert.equal(resolveExportExtension('', ''), 'webm');

  assert.equal(resolveOutputMimeType('video/webm;codecs=vp8,opus', 'video/mp4'), 'video/webm;codecs=vp8,opus');
  assert.equal(buildRecordingFilename('My Shot!', 'video/webm;codecs=vp9,opus', 'video/mp4', 1234), 'my-shot-1234.webm');
  assert.equal(buildRecordingFilename('My Shot!', 'video/mp4', 'video/mp4', 1234), 'my-shot-1234.mp4');

  assert.equal(formatMimeLabel('video/webm;codecs=vp9,opus'), 'WebM (VP9 + Opus)');
  assert.equal(formatMimeLabel('video/webm;codecs=vp8,opus'), 'WebM (VP8 + Opus)');
  assert.equal(formatMimeLabel('video/webm;codecs=vp9'), 'WebM (VP9)');
  assert.equal(formatMimeLabel('video/mp4;codecs=avc1,mp4a.40.2'), 'MP4 (H.264 + AAC)');
  assert.equal(formatMimeLabel(null), 'Unsupported');
});

test('composeRecordingStream merges video and audio tracks and stops all tracks cleanly once', () => {
  const videoTrack = createMockTrack('video');
  const audioTrack = createMockTrack('audio');
  const videoStream = createMockStream([videoTrack]);
  const audioStream = createMockStream([audioTrack]);

  const composed = composeRecordingStream(videoStream, audioStream, (tracks) => createMockStream(tracks));
  assert.equal(composed.videoTrackCount, 1);
  assert.equal(composed.audioTrackCount, 1);
  assert.equal(composed.hasAudio, true);
  assert.equal(composed.stream.getTracks().length, 2);

  composed.stopAllTracks();
  composed.stopAllTracks(); // idempotent

  assert.equal(videoTrack.stopCount, 1);
  assert.equal(audioTrack.stopCount, 1);
  assert.equal(videoTrack.readyState, 'ended');
  assert.equal(audioTrack.readyState, 'ended');
});

test('composeRecordingStream handles missing audio stream gracefully (video-only)', () => {
  const videoTrack = createMockTrack('video');
  const videoStream = createMockStream([videoTrack]);

  const composed = composeRecordingStream(videoStream, null, (tracks) => createMockStream(tracks));
  assert.equal(composed.videoTrackCount, 1);
  assert.equal(composed.audioTrackCount, 0);
  assert.equal(composed.hasAudio, false);
  assert.equal(composed.stream.getTracks().length, 1);

  composed.stopAllTracks();
  assert.equal(videoTrack.stopCount, 1);
});
