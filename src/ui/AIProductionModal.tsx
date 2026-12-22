import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  GitBranch,
  Info,
  Package,
  ScanSearch,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_GITHUB_CONFIG,
  buildManualGitCommands,
  fetchGitHubProductionScript,
  loadGitHubRepoConfig,
  parseGitHubRepoInput,
  saveGitHubRepoConfig,
  validateGitBranchName,
} from '../ai-production/GitHubWorkflow';
import { computeProductionDiff } from '../ai-production/ZipResultImporter';
import type { BuiltProductionPackageFiles } from '../ai-production/ProductionPackage';
import type {
  AssetInspectionReport,
  GitHubRepoConfig,
  ProductionChangeDiff,
  ProductionPackagePreview,
  ProductionStory,
  ProductionValidationResult,
  SceneScript,
  ZipImportPreview,
} from '../types/studio';
import { formatBytes } from '../utils/format';

type AITab = 'assets' | 'package' | 'instructions' | 'import' | 'github';

interface AIProductionModalProps {
  open: boolean;
  onClose: () => void;
  currentScenes: SceneScript[];
  onGetInspectionReport: () => AssetInspectionReport;
  onEstimatePackage: (
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ) => { estimatedBytes: number; mediaCount: number; externalRefCount: number };
  onPreparePackageFiles: (
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ) => Promise<BuiltProductionPackageFiles>;
  onExportPackageZip: (
    mode: 'complete' | 'lightweight',
    story: ProductionStory
  ) => Promise<{ filename: string; bytes: Uint8Array; preview: ProductionPackagePreview }>;
  onPreviewImportZip: (file: File) => Promise<ZipImportPreview>;
  onValidateScriptJson: (jsonText: string) => ProductionValidationResult;
  onApplyScriptJson: (jsonText: string) => { ok: boolean };
}

const DEFAULT_STORY: ProductionStory = {
  title: 'Cinematic Studio Production',
  logline: '',
  synopsis: '',
  tone: 'Cinematic',
  targetDurationSec: 30,
  notes: '',
};

function downloadBlob(bytes: Uint8Array | string, filename: string, mime: string): void {
  const part =
    typeof bytes === 'string'
      ? bytes
      : new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const blob = new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TABS: Array<{ id: AITab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'assets', label: 'Assets', icon: ScanSearch },
  { id: 'package', label: 'Package', icon: Package },
  { id: 'instructions', label: 'Instructions', icon: FileCode2 },
  { id: 'import', label: 'Import', icon: Upload },
  { id: 'github', label: 'GitHub', icon: GitBranch },
];

export const AIProductionModal: React.FC<AIProductionModalProps> = ({
  open,
  onClose,
  currentScenes,
  onGetInspectionReport,
  onEstimatePackage,
  onPreparePackageFiles,
  onExportPackageZip,
  onPreviewImportZip,
  onValidateScriptJson,
  onApplyScriptJson,
}) => {
  const [activeTab, setActiveTab] = useState<AITab>('assets');
  const [story, setStory] = useState<ProductionStory>(DEFAULT_STORY);
  const [packageMode, setPackageMode] = useState<'complete' | 'lightweight'>('complete');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [report, setReport] = useState<AssetInspectionReport | null>(null);
  const [preparedPkg, setPreparedPkg] = useState<BuiltProductionPackageFiles | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Import state
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ZipImportPreview | null>(null);
  const [manualScriptText, setManualScriptText] = useState('');
  const [manualValidation, setManualValidation] = useState<ProductionValidationResult | null>(null);
  const [manualDiff, setManualDiff] = useState<ProductionChangeDiff | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);

  // GitHub state (tokens are NEVER persisted or logged)
  const [ghConfig, setGhConfig] = useState<GitHubRepoConfig>(() => loadGitHubRepoConfig());
  const [ghRepoInput, setGhRepoInput] = useState(() => loadGitHubRepoConfig().repoUrl);
  const [ghSessionToken, setGhSessionToken] = useState('');
  const [ghFetchResult, setGhFetchResult] = useState<{
    json: string;
    path: string;
    validation: ProductionValidationResult;
    diff: ProductionChangeDiff;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setConfirmApply(false);
    const nextReport = onGetInspectionReport();
    setReport(nextReport);
    void onPreparePackageFiles(packageMode, story).then((pkg) => setPreparedPkg(pkg));
  }, [open, packageMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const sizeEstimate = useMemo(() => {
    if (!open) return { estimatedBytes: 0, mediaCount: 0, externalRefCount: 0 };
    return onEstimatePackage(packageMode, story);
  }, [open, packageMode, story, onEstimatePackage]);

  const repoValidation = useMemo(
    () => (ghRepoInput.trim() ? parseGitHubRepoInput(ghRepoInput) : null),
    [ghRepoInput]
  );
  const branchValidation = useMemo(
    () => validateGitBranchName(ghConfig.branch || DEFAULT_GITHUB_CONFIG.branch),
    [ghConfig.branch]
  );
  const manualGitCommands = useMemo(
    () =>
      buildManualGitCommands({
        ...ghConfig,
        repoUrl: repoValidation?.valid ? repoValidation.repoUrl : ghConfig.repoUrl,
        owner: repoValidation?.valid ? repoValidation.owner : ghConfig.owner,
        repo: repoValidation?.valid ? repoValidation.repo : ghConfig.repo,
      }),
    [ghConfig, repoValidation]
  );

  if (!open) return null;

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setErrorMsg('Clipboard unavailable in this browser context. Select and copy manually.');
    }
  };

  const handleRefreshReport = () => {
    setErrorMsg(null);
    const next = onGetInspectionReport();
    setReport(next);
    void onPreparePackageFiles(packageMode, story).then((pkg) => setPreparedPkg(pkg));
    setStatusMsg('Asset inspection refreshed.');
  };

  const handleExportZip = async (mode: 'complete' | 'lightweight') => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onExportPackageZip(mode, story);
      downloadBlob(res.bytes, res.filename, 'application/zip');
      setStatusMsg(
        `Exported ${res.filename} (${formatBytes(res.bytes.byteLength)}) · ${res.preview.embeddedMediaCount} media embedded, ${res.preview.externalRefCount} external ref(s).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build ZIP package.');
    } finally {
      setBusy(false);
    }
  };

  const handleZipSelected = async (file: File) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setConfirmApply(false);
    setManualValidation(null);
    setManualDiff(null);
    try {
      const preview = await onPreviewImportZip(file);
      setImportPreview(preview);
      if (preview.ok) {
        setStatusMsg(`Archive inspected: ${preview.parsedScenes.length} scene(s) ready to review.`);
      } else {
        setErrorMsg(preview.error ?? 'Archive validation reported errors.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect ZIP archive.');
    } finally {
      setBusy(false);
    }
  };

  const handleValidateManualJson = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setConfirmApply(false);
    setImportPreview(null);
    const res = onValidateScriptJson(manualScriptText);
    setManualValidation(res);
    if (res.status !== 'invalid') {
      try {
        const parsed = JSON.parse(manualScriptText) as { scenes?: SceneScript[] };
        const incoming = Array.isArray(parsed.scenes) ? parsed.scenes : [];
        const assetIds = new Set<string>([
          ...(report?.characters.map((c) => c.assetId.toLowerCase()) ?? []),
          ...(report?.environments.map((e) => e.assetId.toLowerCase()) ?? []),
          ...(report?.props.map((p) => p.assetId.toLowerCase()) ?? []),
          ...(report?.audio.map((a) => a.assetId.toLowerCase()) ?? []),
        ]);
        setManualDiff(computeProductionDiff(currentScenes, incoming, assetIds, new Set()));
      } catch {
        setManualDiff(null);
      }
    } else {
      setManualDiff(null);
    }
  };

  const handleApplyValidatedScript = (jsonText: string, label: string) => {
    const result = onApplyScriptJson(jsonText);
    if (result.ok) {
      setStatusMsg(`${label} applied to Cinematic Studio. Switch to Script or click Run Script to execute.`);
      setConfirmApply(false);
    } else {
      setErrorMsg('Script could not be applied to the engine.');
    }
  };

  const handleSaveGitHubConfig = () => {
    const parsed = parseGitHubRepoInput(ghRepoInput);
    if (!parsed.valid) {
      setErrorMsg(parsed.error ?? 'Invalid repository.');
      return;
    }
    const brCheck = validateGitBranchName(ghConfig.branch);
    if (!brCheck.valid) {
      setErrorMsg(brCheck.error ?? 'Invalid branch name.');
      return;
    }
    const next: GitHubRepoConfig = {
      ...ghConfig,
      repoUrl: parsed.repoUrl,
      owner: parsed.owner,
      repo: parsed.repo,
    };
    setGhConfig(next);
    saveGitHubRepoConfig(next);
    setErrorMsg(null);
    setStatusMsg('Repository settings saved locally (tokens are never stored).');
  };

  const handleFetchFromGitHub = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setGhFetchResult(null);
    try {
      const parsed = parseGitHubRepoInput(ghRepoInput || `${ghConfig.owner}/${ghConfig.repo}`);
      if (!parsed.valid) {
        setErrorMsg(parsed.error ?? 'Invalid GitHub repository.');
        return;
      }
      const cfg: GitHubRepoConfig = {
        ...ghConfig,
        repoUrl: parsed.repoUrl,
        owner: parsed.owner,
        repo: parsed.repo,
      };
      const res = await fetchGitHubProductionScript({
        config: cfg,
        token: ghSessionToken || undefined,
      });
      if (!res.ok || !res.json || !res.path) {
        setErrorMsg(res.error ?? 'Could not fetch script from GitHub.');
        return;
      }
      const validation = onValidateScriptJson(res.json);
      let incoming: SceneScript[] = [];
      try {
        const obj = JSON.parse(res.json) as { scenes?: SceneScript[] };
        if (Array.isArray(obj.scenes)) incoming = obj.scenes;
      } catch {
        // validation reports parse error
      }
      const assetIds = new Set<string>([
        ...(report?.characters.map((c) => c.assetId.toLowerCase()) ?? []),
        ...(report?.environments.map((e) => e.assetId.toLowerCase()) ?? []),
      ]);
      const diff = computeProductionDiff(currentScenes, incoming, assetIds, new Set());
      setGhFetchResult({ json: res.json, path: res.path, validation, diff });
      setStatusMsg(`Fetched ${res.path} from ${cfg.branch}. Review before applying.`);
    } finally {
      setBusy(false);
    }
  };

  const renderValidationBlock = (validation: ProductionValidationResult) => {
    const isValid = validation.status === 'valid';
    return (
      <div
        className={`rounded-md border p-3 space-y-2 ${
          isValid
            ? 'border-emerald-500/35 bg-emerald-500/10'
            : 'border-rose-500/35 bg-rose-500/10'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
            {isValid ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
            )}
            <span className={isValid ? 'text-emerald-200' : 'text-rose-200'}>
              Status: {validation.status.toUpperCase()}
            </span>
          </div>
          <span className="font-mono text-[10px] text-zinc-300 tabular-nums">
            {validation.checkedAssets} assets · {validation.checkedScenes} scenes · {validation.checkedEvents} events
          </span>
        </div>

        <p className="text-[10px] text-zinc-300">
          Checks run: {validation.checksRun.join(', ')}
          {validation.skippedChecks.length > 0
            ? ` · Skipped: ${validation.skippedChecks.join(', ')}`
            : ''}
        </p>

        {validation.errors.length > 0 && (
          <ul className="space-y-1 text-[11px] text-rose-200">
            {validation.errors.map((err, i) => (
              <li key={`${err.code}-${i}`} className="leading-snug">
                <span className="font-mono text-[10px] text-rose-300">[{err.code}]</span> {err.message}
              </li>
            ))}
          </ul>
        )}

        {validation.warnings.length > 0 && (
          <ul className="space-y-1 text-[11px] text-amber-200">
            {validation.warnings.map((w, i) => (
              <li key={`${w.code}-${i}`} className="leading-snug">
                <span className="font-mono text-[10px] text-amber-300">[{w.code}]</span> {w.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const renderDiffBlock = (diff: ProductionChangeDiff) => (
    <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-zinc-200">Change Review</span>
        <span className="font-mono text-[10px] tabular-nums text-zinc-400">
          +{diff.added} added · ~{diff.modified} modified · -{diff.deleted} deleted · {diff.unchanged} unchanged
        </span>
      </div>
      {diff.entries.length === 0 ? (
        <p className="text-[11px] text-zinc-500">No differences detected.</p>
      ) : (
        <ul className="max-h-36 overflow-y-auto space-y-1 studio-scroll text-[11px]">
          {diff.entries.map((entry, idx) => (
            <li
              key={`${entry.scope}-${entry.id}-${idx}`}
              className="flex items-center justify-between gap-2 rounded bg-white/[0.03] px-2 py-1"
            >
              <div className="min-w-0 truncate">
                <span
                  className={`mr-1.5 font-mono text-[10px] uppercase ${
                    entry.kind === 'added'
                      ? 'text-emerald-400'
                      : entry.kind === 'modified'
                        ? 'text-amber-400'
                        : entry.kind === 'deleted'
                          ? 'text-rose-400'
                          : 'text-zinc-500'
                  }`}
                >
                  {entry.kind}
                </span>
                <span className="text-zinc-200">{entry.label}</span>
              </div>
              {entry.detail && (
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">{entry.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="AI Production Workflow & Asset Intelligence"
    >
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#12151c] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0f1218] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-zinc-100">
              AI Production Workspace
            </h2>
            <p className="truncate text-[11px] text-zinc-400">
              Offline package &amp; GitHub workflow for Gemini and Claude — no API key required
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Production dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 text-zinc-400 hover:bg-white/5 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          className="grid shrink-0 grid-cols-5 gap-1 border-b border-white/[0.08] bg-[#101318] p-1.5"
          role="tablist"
          aria-label="AI Production sections"
        >
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(id);
                  setErrorMsg(null);
                  setStatusMsg(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-1.5 py-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#232018] text-[#f5b324] border border-[#e5a00d]/50'
                    : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Status / Error banners */}
        {(statusMsg || errorMsg) && (
          <div className="shrink-0 space-y-1.5 border-b border-white/[0.06] bg-[#0c0e12] px-4 py-2">
            {statusMsg && (
              <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{statusMsg}</span>
              </p>
            )}
            {errorMsg && (
              <p className="flex items-center gap-1.5 text-[11px] text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </p>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 studio-scroll space-y-4">
          {/* A. ASSET INTELLIGENCE */}
          {activeTab === 'assets' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-zinc-100">Asset Intelligence</h3>
                  <p className="text-[11px] text-zinc-400">
                    Inspected metadata clearly separates detected facts from geometric inferences.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshReport}
                  className="rounded-md border border-white/10 bg-[#181c23] px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-[#e5a00d]/50 hover:text-white"
                >
                  Re-inspect All
                </button>
              </div>

              {/* Characters */}
              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Characters ({report?.characters.length ?? 0})
                </h4>
                {report?.characters.map((ch) => (
                  <div
                    key={ch.assetId}
                    className="rounded-lg border border-white/[0.08] bg-[#161920] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-zinc-100">{ch.displayName}</span>
                        <span className="ml-2 font-mono text-[10px] text-zinc-400">id: {ch.assetId}</span>
                      </div>
                      <span className="rounded border border-white/10 bg-[#0c0e12] px-2 py-0.5 font-mono text-[10px] text-[#f5b324]">
                        {ch.facialRig.mode}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                      <div>
                        <span className="text-zinc-500 block">Rig / Bones</span>
                        <span className="font-mono text-zinc-200">
                          {ch.hasSkeleton ? `${ch.boneNames.length} bones` : 'Rigid hierarchy'}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Morph Targets</span>
                        <span className="font-mono text-zinc-200">{ch.morphTargetNames.length}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Clone Strategy</span>
                        <span className="font-mono text-zinc-200">{ch.cloneStrategy}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Dimensions</span>
                        <span className="font-mono text-zinc-200">
                          {ch.dimensions
                            ? `${ch.dimensions.x}×${ch.dimensions.y}×${ch.dimensions.z} m`
                            : 'unknown'}
                        </span>
                      </div>
                    </div>
                    <div className="space-y-1 text-[10px]">
                      <span className="text-zinc-500">Animation Clips ({ch.animations.length}): </span>
                      <span className="font-mono text-zinc-300">
                        {ch.animations.length > 0
                          ? ch.animations.map((a) => `${a.name} (${a.duration}s)`).join(', ')
                          : 'None'}
                      </span>
                    </div>
                    {ch.morphTargetNames.length > 0 && (
                      <div className="text-[10px]">
                        <span className="text-zinc-500">Morphs: </span>
                        <span className="font-mono text-zinc-300">
                          {ch.morphTargetNames.slice(0, 24).join(', ')}
                          {ch.morphTargetNames.length > 24 ? '…' : ''}
                        </span>
                      </div>
                    )}
                    <p className="text-[10px] text-zinc-400">{ch.facialRig.lipSyncNote}</p>
                  </div>
                ))}
              </div>

              {/* Environments & Props */}
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Environments ({report?.environments.length ?? 0})
                  </h4>
                  {(report?.environments.length ?? 0) === 0 ? (
                    <p className="rounded-md border border-white/[0.06] bg-[#161920] p-3 text-[11px] text-zinc-400">
                      No custom environment GLB loaded. Default soundstage is active.
                    </p>
                  ) : (
                    report?.environments.map((env) => (
                      <div
                        key={env.assetId}
                        className="rounded-lg border border-white/[0.08] bg-[#161920] p-3 space-y-1 text-[10px]"
                      >
                        <div className="text-xs font-semibold text-zinc-100">{env.displayName}</div>
                        <div className="font-mono text-zinc-400">id: {env.assetId}</div>
                        <div className="text-zinc-300">
                          Ground Y (inferred):{' '}
                          <span className="font-mono">{env.suggestedGroundLevelY ?? 'unknown'}</span>
                        </div>
                        <div className="text-zinc-300">
                          Objects: <span className="font-mono">{env.objectNames.length}</span> · Meshes:{' '}
                          <span className="font-mono">{env.meshNames.length}</span>
                        </div>
                        <p className="text-zinc-500">{env.semanticNote}</p>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Props ({report?.props.length ?? 0}) · Audio ({report?.audio.length ?? 0})
                  </h4>
                  {(report?.props.length ?? 0) === 0 && (report?.audio.length ?? 0) === 0 ? (
                    <p className="rounded-md border border-white/[0.06] bg-[#161920] p-3 text-[11px] text-zinc-400">
                      Import prop GLBs (Assets → Prop) or audio tracks (Script → Import Audio) to inspect them here.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {report?.props.map((p) => (
                        <div
                          key={p.assetId}
                          className="rounded-md border border-white/[0.08] bg-[#161920] p-2.5 text-[10px]"
                        >
                          <div className="font-semibold text-zinc-100">{p.displayName} (Prop)</div>
                          <div className="font-mono text-zinc-400">
                            id: {p.assetId} · {p.meshNames.length} meshes · {p.triangleCount} tris
                          </div>
                        </div>
                      ))}
                      {report?.audio.map((a) => (
                        <div
                          key={a.assetId}
                          className="rounded-md border border-white/[0.08] bg-[#161920] p-2.5 text-[10px]"
                        >
                          <div className="font-semibold text-zinc-100">
                            {a.displayName} ({a.category})
                          </div>
                          <div className="font-mono text-zinc-400">
                            {a.format ?? 'unknown'} · {a.duration ?? 'unknown'}s ·{' '}
                            {a.sampleRate ? `${a.sampleRate} Hz` : 'rate unknown'} · status: {a.decodingStatus}
                          </div>
                          {a.error && <div className="text-rose-300 mt-0.5">{a.error}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* B. PRODUCTION PACKAGE */}
          {activeTab === 'package' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-[11px]">
                  <span className="text-zinc-300">Project / Story Title</span>
                  <input
                    type="text"
                    value={story.title}
                    onChange={(e) => setStory((s) => ({ ...s, title: e.target.value }))}
                    className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[11px]">
                    <span className="text-zinc-300">Tone</span>
                    <input
                      type="text"
                      value={story.tone}
                      onChange={(e) => setStory((s) => ({ ...s, tone: e.target.value }))}
                      className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 text-[11px]">
                    <span className="text-zinc-300">Target Sec</span>
                    <input
                      type="number"
                      min={5}
                      max={600}
                      value={story.targetDurationSec}
                      onChange={(e) =>
                        setStory((s) => ({
                          ...s,
                          targetDurationSec: Number(e.target.value) || 30,
                        }))
                      }
                      className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              <label className="block space-y-1 text-[11px]">
                <span className="text-zinc-300">Story Idea / Prompt Brief (for Gemini or Claude)</span>
                <textarea
                  rows={3}
                  value={story.synopsis}
                  onChange={(e) => setStory((s) => ({ ...s, synopsis: e.target.value }))}
                  placeholder="Describe the story beats, characters speaking, mood, and camera style..."
                  className="w-full resize-none rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
                />
              </label>

              {/* Mode Selection */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPackageMode('complete')}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    packageMode === 'complete'
                      ? 'border-[#e5a00d]/70 bg-[#232018]'
                      : 'border-white/[0.08] bg-[#161920] hover:border-white/20'
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-100">Complete Package</div>
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    Includes metadata, schemas, instructions, scripts, and uploaded GLB/audio bytes.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setPackageMode('lightweight')}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    packageMode === 'lightweight'
                      ? 'border-[#e5a00d]/70 bg-[#232018]'
                      : 'border-white/[0.08] bg-[#161920] hover:border-white/20'
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-100">Lightweight Package</div>
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    Metadata, schemas, instructions, and scripts only — documented external asset refs.
                  </p>
                </button>
              </div>

              {/* Size estimate + Export buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0c0e12] px-3.5 py-3">
                <div className="space-y-0.5 text-[11px]">
                  <div className="font-mono text-zinc-200 tabular-nums">
                    Estimated size: ~{formatBytes(sizeEstimate.estimatedBytes)}
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    {sizeEstimate.mediaCount} embedded media · {sizeEstimate.externalRefCount} external ref(s)
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExportZip('lightweight')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181c23] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#222732] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Export Lightweight
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExportZip('complete')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#e5a00d] px-3.5 py-2 text-xs font-semibold text-[#0c0e12] hover:bg-[#f5b324] disabled:opacity-50"
                  >
                    <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                    Export Complete ZIP
                  </button>
                </div>
              </div>

              {/* Contents preview */}
              {preparedPkg && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Package Contents ({preparedPkg.preview.entries.length} files)
                  </h4>
                  <ul className="max-h-44 overflow-y-auto rounded-md border border-white/[0.08] bg-[#0c0e12] p-2 studio-scroll font-mono text-[10px] space-y-0.5">
                    {preparedPkg.preview.entries.map((e) => (
                      <li key={e.path} className="flex items-center justify-between gap-2 text-zinc-300">
                        <span className="truncate">{e.path}</span>
                        <span className="shrink-0 text-zinc-500 tabular-nums">{formatBytes(e.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* C. AI INSTRUCTIONS */}
          {activeTab === 'instructions' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-zinc-400">
                  Generated live from your workspace catalogs for both Google Gemini and Anthropic Claude.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      preparedPkg && void copyText(preparedPkg.aiInstructions, 'ai-instructions')
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#181c23] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-[#e5a00d]/50"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {copiedId === 'ai-instructions' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      preparedPkg &&
                      downloadBlob(preparedPkg.aiInstructions, 'AI_INSTRUCTIONS.md', 'text/markdown')
                    }
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#e5a00d] px-3 py-1.5 text-xs font-semibold text-[#0c0e12] hover:bg-[#f5b324]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download .md
                  </button>
                </div>
              </div>
              <pre className="max-h-[420px] overflow-auto rounded-lg border border-white/[0.08] bg-[#0c0e12] p-3.5 font-mono text-[10.5px] leading-relaxed text-zinc-200 whitespace-pre-wrap studio-scroll">
                {preparedPkg?.aiInstructions ?? 'Preparing AI_INSTRUCTIONS.md...'}
              </pre>
            </div>
          )}

          {/* D. ZIP RESULT IMPORTER */}
          {activeTab === 'import' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 p-2.5 text-[11px] text-sky-200">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-sky-300" aria-hidden="true" />
                <span>
                  Imported archives are treated as untrusted data. Only JSON, Markdown, text, GLB/GLTF, and audio files are inspected; executable scripts and path traversal entries are blocked.
                </span>
              </div>

              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                aria-label="Upload AI production result ZIP"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleZipSelected(file);
                }}
              />

              <button
                type="button"
                disabled={busy}
                onClick={() => zipInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/20 bg-[#161920] px-4 py-4 text-xs font-medium text-zinc-100 hover:border-[#e5a00d]/70 hover:bg-[#1a1e26] disabled:opacity-50"
              >
                <Upload className="h-4 w-4 text-[#e5a00d]" aria-hidden="true" />
                Upload AI-Generated Production Result (.zip)
              </button>

              {/* Paste JSON Script alternative */}
              <div className="space-y-1.5">
                <label className="block text-[11px] text-zinc-300">
                  Or paste returned <code className="font-mono text-zinc-200">production-script.json</code>
                </label>
                <textarea
                  rows={4}
                  value={manualScriptText}
                  onChange={(e) => setManualScriptText(e.target.value)}
                  placeholder='{"version":2,"scenes":[...]}'
                  className="w-full rounded-md border border-white/10 bg-[#0c0e12] p-2.5 font-mono text-[10.5px] text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleValidateManualJson}
                  disabled={!manualScriptText.trim()}
                  className="rounded-md border border-white/15 bg-[#181c23] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-[#e5a00d]/60 disabled:opacity-40"
                >
                  Validate &amp; Preview Diff
                </button>
              </div>

              {/* ZIP Preview */}
              {importPreview && (
                <div className="space-y-3">
                  <div className="text-[11px] text-zinc-300">
                    Archive: <span className="font-mono text-zinc-100">{importPreview.archiveName}</span> ({formatBytes(importPreview.archiveSizeBytes)}) · {importPreview.entries.length} accepted · {importPreview.rejectedFiles.length} rejected
                  </div>

                  {renderValidationBlock(importPreview.validation)}
                  {renderDiffBlock(importPreview.diff)}

                  {importPreview.missingAssets.length > 0 && (
                    <div className="rounded-md border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                      Missing assets in current workspace: <span className="font-mono">{importPreview.missingAssets.join(', ')}</span>
                    </div>
                  )}

                  {importPreview.ok && importPreview.scriptJson && (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {!confirmApply ? (
                        <button
                          type="button"
                          onClick={() => setConfirmApply(true)}
                          className="rounded-md bg-[#e5a00d] px-4 py-2 text-xs font-semibold text-[#0c0e12] hover:bg-[#f5b324]"
                        >
                          Review &amp; Apply Production
                        </button>
                      ) : (
                        <>
                          <span className="text-[11px] text-amber-300">Replace active scene script?</span>
                          <button
                            type="button"
                            onClick={() => setConfirmApply(false)}
                            className="rounded-md border border-white/10 px-3 py-1.5 text-xs text-zinc-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleApplyValidatedScript(importPreview.scriptJson!, importPreview.archiveName)
                            }
                            className="rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#0c0e12] hover:bg-emerald-400"
                          >
                            Confirm Apply
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Manual JSON Preview */}
              {manualValidation && (
                <div className="space-y-3">
                  {renderValidationBlock(manualValidation)}
                  {manualDiff && renderDiffBlock(manualDiff)}
                  {manualValidation.status !== 'invalid' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleApplyValidatedScript(manualScriptText, 'Pasted script')}
                        className="rounded-md bg-[#e5a00d] px-4 py-2 text-xs font-semibold text-[#0c0e12] hover:bg-[#f5b324]"
                      >
                        Apply Validated Script
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* E. GITHUB WORKFLOW */}
          {activeTab === 'github' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2 rounded-md border border-white/[0.08] bg-[#161920] p-2.5 text-[11px] text-zinc-300">
                <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#e5a00d]" aria-hidden="true" />
                <span>
                  Keep your <strong>production repository</strong> separate from the Cinematic Studio source code. Access tokens are never stored in browser storage, ZIP packages, or logs.
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-[11px]">
                  <span className="text-zinc-300">Production Repository</span>
                  <input
                    type="text"
                    value={ghRepoInput}
                    onChange={(e) => setGhRepoInput(e.target.value)}
                    placeholder="owner/my-studio-productions"
                    className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
                  />
                  {repoValidation && !repoValidation.valid && (
                    <span className="text-[10px] text-rose-300">{repoValidation.error}</span>
                  )}
                </label>

                <label className="space-y-1 text-[11px]">
                  <span className="text-zinc-300">Feature Branch</span>
                  <input
                    type="text"
                    value={ghConfig.branch}
                    onChange={(e) => setGhConfig((c) => ({ ...c, branch: e.target.value }))}
                    placeholder="production/studio-update"
                    className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
                  />
                  {branchValidation.warning && (
                    <span className="text-[10px] text-amber-300">{branchValidation.warning}</span>
                  )}
                  {!branchValidation.valid && (
                    <span className="text-[10px] text-rose-300">{branchValidation.error}</span>
                  )}
                </label>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-[11px]">
                  <span className="text-zinc-300">Project Directory</span>
                  <input
                    type="text"
                    value={ghConfig.baseDirectory}
                    onChange={(e) => setGhConfig((c) => ({ ...c, baseDirectory: e.target.value }))}
                    className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-[#e5a00d] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-[11px]">
                  <span className="text-zinc-300">Optional Session Token (memory-only, private repos)</span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={ghSessionToken}
                    onChange={(e) => setGhSessionToken(e.target.value)}
                    placeholder="Never saved or exported"
                    className="w-full rounded-md border border-white/10 bg-[#0c0e12] px-2.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#e5a00d] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSaveGitHubConfig}
                  className="rounded-md border border-white/15 bg-[#181c23] px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-[#e5a00d]/60"
                >
                  Save Repo Config
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleExportZip('lightweight')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#181c23] px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-[#222732]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Workspace ZIP
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFetchFromGitHub()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#e5a00d] px-3 py-1.5 text-xs font-semibold text-[#0c0e12] hover:bg-[#f5b324] disabled:opacity-50"
                >
                  <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                  Import Script from Branch
                </button>
              </div>

              {ghFetchResult && (
                <div className="space-y-3">
                  {renderValidationBlock(ghFetchResult.validation)}
                  {renderDiffBlock(ghFetchResult.diff)}
                  {ghFetchResult.validation.status !== 'invalid' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          handleApplyValidatedScript(ghFetchResult.json, ghFetchResult.path)
                        }
                        className="rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#0c0e12] hover:bg-emerald-400"
                      >
                        Apply Imported Branch Script
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Manual Repository Workflow */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Manual Repository Workflow
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(manualGitCommands, 'git-cmds')}
                    className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-0.5 text-[10px] text-zinc-300 hover:text-white"
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    {copiedId === 'git-cmds' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-md border border-white/[0.08] bg-[#0c0e12] p-3 font-mono text-[10px] leading-relaxed text-zinc-300 studio-scroll">
                  {manualGitCommands}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
