import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GITHUB_CONFIG,
  buildManualGitCommands,
  fetchGitHubProductionScript,
  parseGitHubRepoInput,
  sanitizeBaseDirectory,
  validateGitBranchName,
} from './GitHubWorkflow';

describe('Phase 9 GitHubWorkflow', () => {
  it('validates GitHub repo URLs and owner/repo shorthand safely', () => {
    const ok1 = parseGitHubRepoInput('fauzi27/my-studio-productions');
    assert.equal(ok1.valid, true);
    assert.equal(ok1.owner, 'fauzi27');
    assert.equal(ok1.repo, 'my-studio-productions');

    const ok2 = parseGitHubRepoInput('https://github.com/fauzi27/Studio-3d-Data.git');
    assert.equal(ok2.valid, true);
    assert.equal(ok2.repoUrl, 'https://github.com/fauzi27/Studio-3d-Data');

    assert.equal(parseGitHubRepoInput('http://github.com/a/b').valid, false);
    assert.equal(parseGitHubRepoInput('https://evil.example.com/a/b').valid, false);
    assert.equal(parseGitHubRepoInput('javascript:alert(1)').valid, false);
  });

  it('warns on main/master branches and rejects invalid ref names', () => {
    const main = validateGitBranchName('main');
    assert.equal(main.valid, true);
    assert.equal(main.isProtectedDefault, true);
    assert.ok(main.warning?.includes('feature branch'));

    const feat = validateGitBranchName('production/ep-01');
    assert.equal(feat.valid, true);
    assert.equal(feat.isProtectedDefault, false);

    assert.equal(validateGitBranchName('bad..branch').valid, false);
    assert.equal(validateGitBranchName('bad branch').valid, false);
  });

  it('sanitizes base directory against traversal and builds manual git commands', () => {
    assert.equal(sanitizeBaseDirectory('../secret/dir'), 'secret/dir');
    const cmds = buildManualGitCommands({
      ...DEFAULT_GITHUB_CONFIG,
      owner: 'fauzi27',
      repo: 'my-prod',
      repoUrl: 'https://github.com/fauzi27/my-prod',
      branch: 'production/ep-01',
    });
    assert.ok(cmds.includes('git checkout -B production/ep-01'));
    assert.ok(cmds.includes('production-workspace'));
    assert.ok(!cmds.includes('ghp_'));
  });

  it('handles GitHub API errors gracefully (404, 401, network failure, and success)', async () => {
    const cfg = {
      ...DEFAULT_GITHUB_CONFIG,
      repoUrl: 'https://github.com/fauzi27/my-prod',
      owner: 'fauzi27',
      repo: 'my-prod',
      branch: 'production/ep-01',
    };

    const r404 = await fetchGitHubProductionScript({
      config: cfg,
      fetchImpl: async () => new Response('not found', { status: 404 }),
    });
    assert.equal(r404.ok, false);
    assert.ok(r404.error?.includes('not found'));

    const r401 = await fetchGitHubProductionScript({
      config: cfg,
      fetchImpl: async () => new Response('denied', { status: 401 }),
    });
    assert.equal(r401.ok, false);
    assert.ok(r401.error?.includes('401/403'));

    const rNet = await fetchGitHubProductionScript({
      config: cfg,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(rNet.ok, false);
    assert.ok(rNet.error?.includes('manual repository workflow'));

    const rOk = await fetchGitHubProductionScript({
      config: cfg,
      fetchImpl: async () => new Response('{"version":2,"scenes":[]}', { status: 200 }),
    });
    assert.equal(rOk.ok, true);
    assert.equal(rOk.json, '{"version":2,"scenes":[]}');
  });
});
