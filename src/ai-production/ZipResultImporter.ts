import { strFromU8, unzipSync } from 'fflate';
import { parseAndValidateScript } from '../script/ScriptParser';
import type {
  ProductionAssetCatalog,
  ProductionChangeDiff,
  ProductionDiffEntry,
  ProductionManifest,
  ProductionStory,
  SceneScript,
  ZipImportEntryInfo,
  ZipImportPreview,
  ZipImportRejectedFile,
} from '../types/studio';
import { validateProduction } from './ProductionValidator';

export const ZIP_LIMITS = {
  maxEntries: 200,
  maxJsonBytes: 10 * 1024 * 1024, // 10 MB per text/JSON file
  maxMediaBytes: 120 * 1024 * 1024, // 120 MB per media file
  maxTotalUncompressedBytes: 250 * 1024 * 1024, // 250 MB total
  maxArchiveBytes: 260 * 1024 * 1024, // 260 MB archive
  maxCompressionRatio: 100, // Zip-bomb guard for entries > 1 MB
};

const ALLOWED_TEXT_EXTS = new Set(['json', 'md', 'txt']);
const ALLOWED_MEDIA_EXTS = new Set(['glb', 'gltf', 'mp3', 'wav', 'ogg', 'm4a', 'webm']);
const BLOCKED_EXECUTABLE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'html', 'htm', 'svg',
  'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'exe', 'dll', 'so',
  'dylib', 'wasm', 'php', 'py', 'rb', 'pl', 'jar', 'apk', 'dmg',
]);

export function validateArchiveEntryPath(rawPath: string): {
  safe: boolean;
  normalized: string;
  reason?: string;
} {
  if (!rawPath || typeof rawPath !== 'string') {
    return { safe: false, normalized: '', reason: 'Empty archive entry path.' };
  }
  if (/[\0-\x1f\x7f]/.test(rawPath)) {
    return { safe: false, normalized: '', reason: 'Control characters are not allowed in entry paths.' };
  }
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (rawPath.startsWith('/') || rawPath.startsWith('\\') || /^[a-zA-Z]:/.test(rawPath)) {
    return { safe: false, normalized, reason: 'Absolute paths are forbidden (path traversal guard).' };
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    return { safe: false, normalized, reason: 'Parent directory traversal ("..") is forbidden.' };
  }
  return { safe: true, normalized };
}

function getExtension(path: string): string {
  const filename = path.split('/').pop() ?? '';
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return '';
  return filename.slice(dot + 1).toLowerCase();
}

function categorizeEntry(path: string): ZipImportEntryInfo['category'] {
  const lower = path.toLowerCase();
  if (lower.endsWith('manifest.json')) return 'manifest';
  if (lower.includes('/schemas/')) return 'schema';
  if (lower.includes('/reports/')) return 'report';
  if (lower.includes('/metadata/')) return 'metadata';
  if (lower.includes('/production/') || lower.endsWith('script.json')) return 'script';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'doc';
  const ext = getExtension(lower);
  if (ALLOWED_MEDIA_EXTS.has(ext)) return 'media';
  return 'other';
}

export function computeProductionDiff(
  currentScenes: SceneScript[],
  incomingScenes: SceneScript[],
  currentAssetIds: Set<string>,
  incomingAssetIds: Set<string>
): ProductionChangeDiff {
  const entries: ProductionDiffEntry[] = [];
  const currentById = new Map(currentScenes.map((s, i) => [s.sceneId || s.name || `scene-${i}`, s]));
  const incomingById = new Map(incomingScenes.map((s, i) => [s.sceneId || s.name || `scene-${i}`, s]));

  for (const [id, inc] of incomingById.entries()) {
    const cur = currentById.get(id);
    if (!cur) {
      entries.push({
        kind: 'added',
        scope: 'scene',
        id,
        label: inc.name || id,
        detail: `${inc.duration}s · ${inc.events.length} events`,
      });
    } else if (JSON.stringify(cur) !== JSON.stringify(inc)) {
      entries.push({
        kind: 'modified',
        scope: 'scene',
        id,
        label: inc.name || id,
        detail: `${cur.events.length} → ${inc.events.length} events · ${cur.duration}s → ${inc.duration}s`,
      });
    } else {
      entries.push({
        kind: 'unchanged',
        scope: 'scene',
        id,
        label: inc.name || id,
      });
    }
  }

  for (const [id, cur] of currentById.entries()) {
    if (!incomingById.has(id)) {
      entries.push({
        kind: 'deleted',
        scope: 'scene',
        id,
        label: cur.name || id,
        detail: `${cur.duration}s · removed from incoming production`,
      });
    }
  }

  for (const aid of incomingAssetIds) {
    if (!currentAssetIds.has(aid.toLowerCase())) {
      entries.push({
        kind: 'added',
        scope: 'asset',
        id: aid,
        label: aid,
        detail: 'Referenced in incoming package but not currently loaded',
      });
    }
  }

  const added = entries.filter((e) => e.kind === 'added').length;
  const modified = entries.filter((e) => e.kind === 'modified').length;
  const deleted = entries.filter((e) => e.kind === 'deleted').length;
  const unchanged = entries.filter((e) => e.kind === 'unchanged').length;

  return { added, modified, deleted, unchanged, entries };
}

function emptyPreview(
  archiveName: string,
  archiveSizeBytes: number,
  error: string,
  rejectedFiles: ZipImportRejectedFile[] = []
): ZipImportPreview {
  return {
    ok: false,
    archiveName,
    archiveSizeBytes,
    totalUncompressedBytes: 0,
    entries: [],
    rejectedFiles,
    manifest: null,
    story: null,
    scriptJson: null,
    parsedScenes: [],
    validation: {
      status: 'invalid',
      errors: [{ severity: 'error', code: 'ARCHIVE_REJECTED', message: error }],
      warnings: [],
      checkedAssets: 0,
      checkedScenes: 0,
      checkedEvents: 0,
      checksRun: ['archive-security-check'],
      skippedChecks: ['manifest-integrity', 'scene-validation', 'event-validation'],
    },
    diff: { added: 0, modified: 0, deleted: 0, unchanged: 0, entries: [] },
    missingAssets: [],
    incompatibleAssets: [],
    mediaFiles: [],
    error,
  };
}

export interface ImportZipContext {
  currentScenes: SceneScript[];
  catalog: ProductionAssetCatalog;
  spawnedCharacters: Array<{ characterId: string; name: string; assetId: string }>;
}

/**
 * Safely inspects and validates an untrusted AI-generated production ZIP archive.
 * Never executes scripts or extracts executable/traversal entries.
 */
export function inspectAndValidateProductionZip(
  zipBytes: Uint8Array,
  archiveName: string,
  context: ImportZipContext
): ZipImportPreview {
  if (zipBytes.byteLength > ZIP_LIMITS.maxArchiveBytes) {
    return emptyPreview(
      archiveName,
      zipBytes.byteLength,
      `Archive exceeds the maximum allowed size of ${Math.round(ZIP_LIMITS.maxArchiveBytes / (1024 * 1024))} MB.`
    );
  }

  let entryCount = 0;
  let totalUncompressed = 0;
  const rejectedFiles: ZipImportRejectedFile[] = [];
  const entriesInfo: ZipImportEntryInfo[] = [];
  const safeFiles = new Map<string, Uint8Array>();

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(zipBytes, {
      filter: (file) => {
        // Ignore directory placeholders
        if (file.name.endsWith('/')) return false;

        entryCount += 1;
        if (entryCount > ZIP_LIMITS.maxEntries) {
          rejectedFiles.push({ path: file.name, reason: `Exceeded max archive entry limit (${ZIP_LIMITS.maxEntries}).` });
          return false;
        }

        const pathCheck = validateArchiveEntryPath(file.name);
        if (!pathCheck.safe) {
          rejectedFiles.push({ path: file.name, reason: pathCheck.reason ?? 'Unsafe path.' });
          return false;
        }

        const ext = getExtension(pathCheck.normalized);
        if (BLOCKED_EXECUTABLE_EXTS.has(ext)) {
          rejectedFiles.push({
            path: pathCheck.normalized,
            reason: `Unsafe or executable file type ".${ext}" is blocked.`,
          });
          return false;
        }
        if (!ALLOWED_TEXT_EXTS.has(ext) && !ALLOWED_MEDIA_EXTS.has(ext)) {
          rejectedFiles.push({
            path: pathCheck.normalized,
            reason: `Unsupported file type ".${ext || 'none'}". Only JSON, Markdown, text, GLB/GLTF, and audio files are accepted.`,
          });
          return false;
        }

        const uncomp = file.originalSize || 0;
        const comp = file.size || 1;
        const maxForFile = ALLOWED_MEDIA_EXTS.has(ext)
          ? ZIP_LIMITS.maxMediaBytes
          : ZIP_LIMITS.maxJsonBytes;

        if (uncomp > maxForFile) {
          rejectedFiles.push({
            path: pathCheck.normalized,
            reason: `File exceeds max allowed uncompressed size (${Math.round(maxForFile / (1024 * 1024))} MB).`,
          });
          return false;
        }
        if (uncomp > 1024 * 1024 && uncomp / Math.max(1, comp) > ZIP_LIMITS.maxCompressionRatio) {
          rejectedFiles.push({
            path: pathCheck.normalized,
            reason: 'Suspicious compression ratio rejected (zip-bomb guard).',
          });
          return false;
        }
        if (totalUncompressed + uncomp > ZIP_LIMITS.maxTotalUncompressedBytes) {
          rejectedFiles.push({
            path: pathCheck.normalized,
            reason: 'Archive exceeds total uncompressed size limit.',
          });
          return false;
        }

        totalUncompressed += uncomp;
        entriesInfo.push({
          path: pathCheck.normalized,
          sizeBytes: uncomp,
          compressedBytes: comp,
          category: categorizeEntry(pathCheck.normalized),
        });
        return true;
      },
    });
  } catch (err) {
    return emptyPreview(
      archiveName,
      zipBytes.byteLength,
      err instanceof Error ? `Invalid ZIP archive: ${err.message}` : 'Unable to read ZIP archive.',
      rejectedFiles
    );
  }

  // Re-index safely with normalized paths
  for (const [rawName, data] of Object.entries(unzipped)) {
    const check = validateArchiveEntryPath(rawName);
    if (!check.safe) continue;
    safeFiles.set(check.normalized, data);
  }

  const findBySuffix = (suffix: string): { path: string; data: Uint8Array } | null => {
    const low = suffix.toLowerCase();
    for (const [path, data] of safeFiles.entries()) {
      if (path.toLowerCase() === low || path.toLowerCase().endsWith(`/${low}`)) {
        return { path, data };
      }
    }
    return null;
  };

  // Read manifest if present
  let manifest: ProductionManifest | null = null;
  const manifestEntry = findBySuffix('manifest.json');
  if (manifestEntry) {
    try {
      manifest = JSON.parse(strFromU8(manifestEntry.data)) as ProductionManifest;
    } catch {
      return emptyPreview(
        archiveName,
        zipBytes.byteLength,
        'manifest.json contains invalid JSON.',
        rejectedFiles
      );
    }
  }

  // Read story if present
  let story: ProductionStory | null = null;
  const storyEntry = findBySuffix('production/story.json') ?? findBySuffix('story.json');
  if (storyEntry) {
    try {
      story = JSON.parse(strFromU8(storyEntry.data)) as ProductionStory;
    } catch {
      // Non-fatal; story is optional
    }
  }

  // Locate production script JSON
  const scriptEntry =
    findBySuffix('production/production-script.json') ??
    findBySuffix('production-script.json') ??
    findBySuffix('production/scenes.json') ??
    findBySuffix('scenes.json') ??
    findBySuffix('script.json');

  if (!scriptEntry) {
    return emptyPreview(
      archiveName,
      zipBytes.byteLength,
      'No production script found. Expected production/production-script.json or production/scenes.json.',
      rejectedFiles
    );
  }

  let scriptJson: string;
  let rawScript: unknown;
  try {
    scriptJson = strFromU8(scriptEntry.data);
    rawScript = JSON.parse(scriptJson);
  } catch (err) {
    return emptyPreview(
      archiveName,
      zipBytes.byteLength,
      `Production script JSON could not be parsed: ${err instanceof Error ? err.message : 'invalid JSON'}`,
      rejectedFiles
    );
  }

  const parsed = parseAndValidateScript(scriptJson, {
    knownCharacterIds: [
      ...context.catalog.characters.flatMap((c) => [c.id, c.name]),
      ...context.spawnedCharacters.flatMap((s) => [s.characterId, s.name]),
    ],
  });

  const validation = validateProduction({
    rawScript,
    scenes: parsed.ok ? parsed.scenes : undefined,
    catalog: context.catalog,
    manifest,
    spawnedCharacters: context.spawnedCharacters,
  });

  // Merge ScriptParser errors if parser caught anything extra
  if (!parsed.ok && validation.errors.length === 0) {
    for (const diag of parsed.diagnostics) {
      if (diag.level === 'error') {
        validation.errors.push({
          severity: 'error',
          code: 'SCRIPT_PARSER_ERROR',
          message: diag.message,
        });
      }
    }
    validation.status = 'invalid';
  }

  const currentAssetIds = new Set<string>([
    ...context.catalog.characters.map((c) => c.id.toLowerCase()),
    ...context.catalog.environments.map((e) => e.id.toLowerCase()),
    ...context.catalog.props.map((p) => p.id.toLowerCase()),
    ...context.catalog.audio.map((a) => a.id.toLowerCase()),
  ]);

  const incomingAssetIds = new Set<string>();
  const missingAssets: string[] = [];
  const incompatibleAssets: string[] = [];

  if (manifest?.assets) {
    const groups = [
      ...manifest.assets.characters,
      ...manifest.assets.environments,
      ...manifest.assets.props,
      ...manifest.assets.audio,
    ];
    for (const item of groups) {
      incomingAssetIds.add(item.id);
      if (!currentAssetIds.has(item.id.toLowerCase())) {
        missingAssets.push(item.id);
      }
    }
  }

  const mediaFiles: Array<{ path: string; bytes: number; extension: string }> = [];
  for (const [path, data] of safeFiles.entries()) {
    const ext = getExtension(path);
    if (ALLOWED_MEDIA_EXTS.has(ext)) {
      mediaFiles.push({ path, bytes: data.byteLength, extension: ext });
    }
  }

  const diff = computeProductionDiff(
    context.currentScenes,
    parsed.ok ? parsed.scenes : [],
    currentAssetIds,
    incomingAssetIds
  );

  // Flag any unsafe rejected files clearly as warnings
  for (const rej of rejectedFiles) {
    validation.warnings.push({
      severity: 'warning',
      code: 'REJECTED_ARCHIVE_FILE',
      message: `Skipped "${rej.path}": ${rej.reason}`,
      path: rej.path,
    });
  }

  return {
    ok: validation.status !== 'invalid' && parsed.ok,
    archiveName,
    archiveSizeBytes: zipBytes.byteLength,
    totalUncompressedBytes: totalUncompressed,
    entries: entriesInfo,
    rejectedFiles,
    manifest,
    story,
    scriptJson,
    parsedScenes: parsed.ok ? parsed.scenes : [],
    validation,
    diff,
    missingAssets,
    incompatibleAssets,
    mediaFiles,
    error: validation.status === 'invalid' ? validation.errors[0]?.message : undefined,
  };
}
