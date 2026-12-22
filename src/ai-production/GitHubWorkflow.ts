import { strToU8 } from 'fflate';
import type {
  GitHubRepoConfig,
  GitHubSyncFileEntry,
} from '../types/studio';
import type { BuiltProductionPackageFiles } from './ProductionPackage';

const GITHUB_REPO_CONFIG_KEY = 'cinematic-studio:github-config-v1';

export const DEFAULT_GITHUB_CONFIG: GitHubRepoConfig = {
  repoUrl: '',
  owner: '',
  repo: '',
  branch: 'production/studio-update',
  baseDirectory: 'production-workspace',
  prTitle: 'Update Cinematic Studio production script',
};

/**
 * Parses and validates a GitHub repository URL or "owner/repo" shorthand.
 * Never accepts arbitrary hosts or non-HTTPS schemes.
 */
export function parseGitHubRepoInput(input: string): {
  valid: boolean;
  owner: string;
  repo: string;
  repoUrl: string;
  error?: string;
} {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      valid: false,
      owner: '',
      repo: '',
      repoUrl: '',
      error: 'Enter a GitHub repository (owner/repo or https://github.com/owner/repo).',
    };
  }

  let owner = '';
  let repo = '';

  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    [owner, repo] = trimmed.split('/');
  } else {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {
        valid: false,
        owner: '',
        repo: '',
        repoUrl: '',
        error: 'Invalid URL. Use https://github.com/owner/repo or owner/repo.',
      };
    }
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        owner: '',
        repo: '',
        repoUrl: '',
        error: 'Only https:// GitHub URLs are permitted.',
      };
    }
    if (parsed.hostname.toLowerCase() !== 'github.com') {
      return {
        valid: false,
        owner: '',
        repo: '',
        repoUrl: '',
        error: 'Repository host must be github.com.',
      };
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      return {
        valid: false,
        owner: '',
        repo: '',
        repoUrl: '',
        error: 'GitHub URL must include both owner and repository name.',
      };
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  }

  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return {
      valid: false,
      owner: '',
      repo: '',
      repoUrl: '',
      error: 'Repository owner or name contains unsupported characters.',
    };
  }

  return {
    valid: true,
    owner,
    repo,
    repoUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function validateGitBranchName(branch: string): {
  valid: boolean;
  isProtectedDefault: boolean;
  warning?: string;
  error?: string;
} {
  const trimmed = branch.trim();
  if (!trimmed) {
    return { valid: false, isProtectedDefault: false, error: 'Branch name is required.' };
  }
  if (
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    /[\s~^:?*[\]\\]/.test(trimmed)
  ) {
    return {
      valid: false,
      isProtectedDefault: false,
      error: 'Branch name contains invalid Git ref characters.',
    };
  }
  const lower = trimmed.toLowerCase();
  const isProtectedDefault = lower === 'main' || lower === 'master';
  if (isProtectedDefault) {
    return {
      valid: true,
      isProtectedDefault: true,
      warning:
        'Using main/master is discouraged. Create a dedicated feature branch (e.g. production/studio-update) so application source code stays protected.',
    };
  }
  return { valid: true, isProtectedDefault: false };
}

export function sanitizeBaseDirectory(dir: string): string {
  const cleaned = dir
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^\w.\-]/g, '_'))
    .join('/');
  return cleaned || 'production-workspace';
}

/**
 * Loads non-secret GitHub repo preferences only. Tokens are NEVER persisted.
 */
export function loadGitHubRepoConfig(): GitHubRepoConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_GITHUB_CONFIG };
  try {
    const raw = window.localStorage.getItem(GITHUB_REPO_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_GITHUB_CONFIG };
    const parsed = JSON.parse(raw) as Partial<GitHubRepoConfig>;
    return {
      repoUrl: typeof parsed.repoUrl === 'string' ? parsed.repoUrl : '',
      owner: typeof parsed.owner === 'string' ? parsed.owner : '',
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      branch:
        typeof parsed.branch === 'string' && parsed.branch.trim()
          ? parsed.branch.trim()
          : DEFAULT_GITHUB_CONFIG.branch,
      baseDirectory: sanitizeBaseDirectory(parsed.baseDirectory ?? DEFAULT_GITHUB_CONFIG.baseDirectory),
      prTitle:
        typeof parsed.prTitle === 'string' && parsed.prTitle.trim()
          ? parsed.prTitle.trim()
          : DEFAULT_GITHUB_CONFIG.prTitle,
    };
  } catch {
    return { ...DEFAULT_GITHUB_CONFIG };
  }
}

export function saveGitHubRepoConfig(config: GitHubRepoConfig): void {
  if (typeof window === 'undefined') return;
  // Explicitly whitelist non-secret fields only
  const safe: GitHubRepoConfig = {
    repoUrl: config.repoUrl,
    owner: config.owner,
    repo: config.repo,
    branch: config.branch.trim() || DEFAULT_GITHUB_CONFIG.branch,
    baseDirectory: sanitizeBaseDirectory(config.baseDirectory),
    prTitle: config.prTitle.trim() || DEFAULT_GITHUB_CONFIG.prTitle,
  };
  try {
    window.localStorage.setItem(GITHUB_REPO_CONFIG_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Builds the repository-ready text bundle separated cleanly from app source code.
 */
export function buildGitHubSyncBundle(
  pkg: BuiltProductionPackageFiles,
  baseDirectory: string
): GitHubSyncFileEntry[] {
  const safeDir = sanitizeBaseDirectory(baseDirectory);
  const out: GitHubSyncFileEntry[] = [];

  for (const [zipPath, content] of Object.entries(pkg.textFiles)) {
    const rel = zipPath.replace(/^CinematicStudioProject\//, '');
    const category: GitHubSyncFileEntry['category'] = rel.startsWith('production/')
      ? 'production'
      : rel.startsWith('metadata/')
        ? 'metadata'
        : rel.startsWith('schemas/')
          ? 'schema'
          : rel.startsWith('reports/')
            ? 'report'
            : 'doc';

    out.push({
      path: `${safeDir}/${rel}`,
      content,
      sizeBytes: strToU8(content).byteLength,
      category,
    });
  }

  return out;
}

export function buildManualGitCommands(config: GitHubRepoConfig): string {
  const dir = sanitizeBaseDirectory(config.baseDirectory);
  const branch = config.branch.trim() || 'production/studio-update';
  const repoUrl = config.repoUrl || 'https://github.com/<owner>/<production-repo>.git';
  return [
    `# 1. Clone your dedicated production repo (separate from app source)`,
    `git clone ${repoUrl}`,
    `cd ${config.repo || '<production-repo>'}`,
    ``,
    `# 2. Switch to a feature branch (never overwrite main directly)`,
    `git checkout -B ${branch}`,
    ``,
    `# 3. Extract the exported lightweight ZIP into ${dir}/`,
    `#    Then ask Gemini or Claude to update ${dir}/production/production-script.json`,
    ``,
    `# 4. Commit and open a Pull Request`,
    `git add ${dir}`,
    `git commit -m "${config.prTitle || 'Update production script'}"`,
    `git push -u origin ${branch}`,
  ].join('\n');
}

/**
 * Optional read-only fetch of a production script directly from GitHub's REST API.
 * Uses an in-memory-only optional token (never persisted or logged).
 */
export async function fetchGitHubProductionScript(opts: {
  config: GitHubRepoConfig;
  scriptPath?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; json?: string; path?: string; error?: string }> {
  const repoParsed = parseGitHubRepoInput(opts.config.repoUrl || `${opts.config.owner}/${opts.config.repo}`);
  if (!repoParsed.valid) {
    return { ok: false, error: repoParsed.error };
  }
  const branchCheck = validateGitBranchName(opts.config.branch);
  if (!branchCheck.valid) {
    return { ok: false, error: branchCheck.error };
  }

  const dir = sanitizeBaseDirectory(opts.config.baseDirectory);
  const targetPath = opts.scriptPath
    ? sanitizeBaseDirectory(opts.scriptPath)
    : `${dir}/production/production-script.json`;
  const url = `https://api.github.com/repos/${encodeURIComponent(repoParsed.owner)}/${encodeURIComponent(repoParsed.repo)}/contents/${targetPath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}?ref=${encodeURIComponent(opts.config.branch.trim())}`;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.raw+json',
  };
  if (opts.token && opts.token.trim()) {
    headers.Authorization = `Bearer ${opts.token.trim()}`;
  }

  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(url, { headers });
    if (!res.ok) {
      if (res.status === 404) {
        return {
          ok: false,
          error: `File "${targetPath}" not found on branch "${opts.config.branch}". Check repository, branch, and path.`,
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          error: 'GitHub denied access (401/403). For private repos, provide a read-only fine-grained token in memory or use the manual workflow.',
        };
      }
      return {
        ok: false,
        error: `GitHub API returned status ${res.status}.`,
      };
    }
    const text = await res.text();
    if (text.length > 10 * 1024 * 1024) {
      return { ok: false, error: 'Fetched production script exceeds 10 MB safety limit.' };
    }
    return { ok: true, json: text, path: targetPath };
  } catch (err) {
    return {
      ok: false,
      error: `Network error contacting GitHub: ${err instanceof Error ? err.message : 'request failed'}. Use the manual repository workflow instead.`,
    };
  }
}
