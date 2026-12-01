'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PROVIDER_PRESETS,
  CHANGELOG_SECTION_ORDER,
  detectBrowserLanguage,
  resolveOutputLanguage,
  parseGitHubRepoUrl,
  buildCompareApiUrl,
  loadSingleCommitComparison,
  completeCompareCommits,
  buildRefsApiUrls,
  resolveReleaseRange,
  buildWebRefsUrls,
  parseGitHubRefsPayload,
  loadRepoRefLists,
  initialRepoRange,
  reportMatchesRange,
  reportRangeWarning,
  isNoiseFile,
  buildChangelogPromptContext,
  normalizeSectionKey,
  extractJsonObjectText,
  parseAndValidateChangelog,
  extractStreamingChangelogPreview,
  compileCanonicalChangelog,
  extractReleaseNotes,
  normalizeEndpoint,
  buildAiRequest,
  parseAiResponseChunk,
  sanitizeSafeHttpUrl,
  parseMarkdownAst,
  buildCacheKey,
  isCacheEntryFresh,
  formatCacheAge,
  pruneCacheEntries,
  parseRateLimitHeaders,
  formatGitHubError,
  formatAiError,
  validateAiCompletion
} = require('./github-ai-changelog.user.js');

test('parseGitHubRepoUrl detects repo pages, compare refs, and excludes non-repo routes', () => {
  assert.deepEqual(parseGitHubRepoUrl('https://github.com/zhaobozhen/LibChecker'), {
    owner: 'zhaobozhen',
    repo: 'LibChecker',
    repoFullName: 'zhaobozhen/LibChecker',
    compareBase: '',
    compareHead: ''
  });

  assert.deepEqual(
    parseGitHubRepoUrl('https://github.com/owner/repo/compare/v1.0.0...v1.2.0?expand=1'),
    {
      owner: 'owner',
      repo: 'repo',
      repoFullName: 'owner/repo',
      compareBase: 'v1.0.0',
      compareHead: 'v1.2.0'
    }
  );

  assert.deepEqual(
    parseGitHubRepoUrl('https://github.com/owner/repo/compare/release/v1.0...feature%2Fai-notes'),
    {
      owner: 'owner',
      repo: 'repo',
      repoFullName: 'owner/repo',
      compareBase: 'release/v1.0',
      compareHead: 'feature/ai-notes'
    }
  );

  assert.deepEqual(
    parseGitHubRepoUrl('https://github.com/owner/repo/compare/abc1234..def5678'),
    {
      owner: 'owner',
      repo: 'repo',
      repoFullName: 'owner/repo',
      compareBase: 'abc1234',
      compareHead: 'def5678'
    }
  );

  assert.deepEqual(
    parseGitHubRepoUrl('https://github.com/owner/repo/compare/v2.0.0'),
    {
      owner: 'owner',
      repo: 'repo',
      repoFullName: 'owner/repo',
      compareBase: '',
      compareHead: 'v2.0.0'
    }
  );

  assert.equal(parseGitHubRepoUrl('https://github.com/zhaobozhen'), null);
  assert.equal(parseGitHubRepoUrl('https://github.com/settings/tokens'), null);
  assert.equal(parseGitHubRepoUrl('https://github.com/topics/android'), null);
  assert.equal(parseGitHubRepoUrl('https://github.com/orgs/openai'), null);
  assert.equal(parseGitHubRepoUrl('https://gitlab.com/owner/repo'), null);
  assert.equal(parseGitHubRepoUrl('https://github.com/owner/repo', { isNotFoundPage: true }), null);
});

test('only single-commit detail routes provide a commit SHA', () => {
  const root = 'https://github.com/acme/app/';
  const sha = 'abcdef1234'.repeat(4);
  for (const route of ['commit/' + sha, 'commit/' + sha.toUpperCase() + '?diff=split#files',
    'pull/123/commits/' + sha + '/', 'pull/123/changes/' + sha]) {
    assert.equal(parseGitHubRepoUrl(root + route).commitSha, sha);
  }
  assert.equal(parseGitHubRepoUrl(root + 'commit/abc1234').commitSha, 'abc1234');
  for (const route of ['commits/' + sha, 'commit/main', 'commit/abc123', 'commit/' + sha + '1',
    'commit/' + sha + '.diff', 'commit/' + sha + '.patch', 'commit/' + sha + '/checks',
    'pull/123/commits', 'pull/123/changes', 'pull/123/changes/' + sha + '..' + sha,
    'pull/main/commits/' + sha, 'compare/' + sha + '...' + sha]) {
    assert.equal(Object.hasOwn(parseGitHubRepoUrl(root + route), 'commitSha'), false, route);
  }
});

test('a single-commit report uses first-parent file changes and includes only the selected commit', async () => {
  const head = 'a'.repeat(40);
  const firstParent = { sha: 'b'.repeat(40) };
  const files = [{ filename: 'file.js', additions: 1, deletions: 0, patch: '+new' }];
  for (const parents of [[], [firstParent], [firstParent, { sha: 'c'.repeat(40) }]]) {
    const { base, head: resolved, compareData } = await loadSingleCommitComparison('acme', 'app', head.slice(0, 7), async url => {
      assert.equal(url, 'https://api.github.com/repos/acme/app/commits/aaaaaaa?per_page=100');
      return { status: 200, responseText: JSON.stringify({ sha: head, commit: { message: 'A change' }, parents, files }) };
    });
    assert.equal(resolved, head);
    assert.equal(base, parents.length ? firstParent.sha : '空树');
    assert.equal(compareData.parentCount, parents.length);
    assert.deepEqual(compareData.base_commit, parents[0]);
    assert.equal(compareData.singleCommit, true);
    assert.equal(compareData.filesTruncated, false);
    assert.equal(compareData.total_commits, 1);
    const context = buildChangelogPromptContext(compareData, { base, head });
    assert.deepEqual(context.stats.singleCommit, { base, head, parentCount: parents.length });
    assert.match(context.userPrompt, parents.length === 0 ? /empty tree/ : parents.length > 1 ? /first parent/ : /its parent/);
    assert.deepEqual(context.grounding.validShas, [head]);
    assert.match(context.userPrompt, /A change/);
    assert.match(context.userPrompt, /\+new/);
  }
});

test('single-commit file pagination pins requests, limits coverage, and rejects inconsistent pages', async () => {
  const head = 'd'.repeat(40);
  const entry = { sha: head, commit: { message: 'Many files' }, parents: [] };
  const next = 'Link: <https://example.invalid/foreign>; rel="next"';
  const read = request => loadSingleCommitComparison('acme', 'app', head.slice(0, 7), request);
  const pageResponse = (data, headers) => ({ status: 200, responseText: JSON.stringify(data), responseHeaders: headers });
  for (const total of [301, 3000]) {
    let offset = 0;
    const result = await read(async url => {
      const page = offset / 100 + 1;
      assert.equal(url, page === 1 ? 'https://api.github.com/repos/acme/app/commits/ddddddd?per_page=100'
        : `https://api.github.com/repos/acme/app/commits/${head}?per_page=100&page=${page}`);
      const size = Math.min(100, total - offset);
      const files = Array.from({ length: size }, (_, index) => ({ filename: String(offset + index) }));
      offset += size;
      return pageResponse({ ...entry, files }, offset < total || total === 3000 ? next : '');
    });
    assert.equal(result.compareData.files.length, total);
    assert.equal(result.compareData.filesTruncated, total === 3000);
    const context = buildChangelogPromptContext(result.compareData, { base: result.base, head, commitsOnly: true });
    assert.equal(context.stats.filesTruncated, total === 3000);
    assert.equal(context.userPrompt.includes('Files capped by API: 3000'), total === 3000);
  }
  const first = { ...entry, files: [{ filename: 'file' }] };
  for (const [second, reason] of [[{ ...first, sha: 'c'.repeat(40) }, /不匹配/], [first, /重复/], [{ ...first, files: null }, /清单/]]) {
    let attempt = 0;
    await assert.rejects(read(async () => ++attempt === 1 ? pageResponse(first, next) : pageResponse(second)), reason);
  }
  await assert.rejects(read(async () => pageResponse({ ...first, parents: null })), /父提交/);
  await assert.rejects(read(async () => ({ status: 404, responseText: '{}' })), /未找到/);
  const aborted = Object.assign(new Error('停止'), { isAbort: true });
  let calls = 0;
  await assert.rejects(read(async () => {
    if (++calls === 1) return pageResponse(first, next);
    throw aborted;
  }), error => error === aborted);
});

test('a single commit and a range with the same endpoints have separate cache and export state', () => {
  const base = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  const args = ['acme', 'app', base, head, 'test', 'en', false];
  const key = buildCacheKey(...args, { singleCommit: true });
  assert.notEqual(key, buildCacheKey(...args));
  assert.equal(key, buildCacheKey(...args, { singleCommit: true, allCommits: true }));
  const report = { repoFullName: 'acme/app', base, head, singleCommit: true };
  assert.equal(reportRangeWarning(report, report.repoFullName, base, head, true), '');
  assert.match(reportRangeWarning(report, report.repoFullName, base, head), /分析方式/);
});

test('buildCompareApiUrl and buildRefsApiUrls encode slash-containing refs safely', () => {
  assert.equal(
    buildCompareApiUrl('acme', 'app', 'release/v1.0', 'feat/ai#1'),
    'https://api.github.com/repos/acme/app/compare/release%2Fv1.0...feat%2Fai%231'
  );

  assert.deepEqual(buildRefsApiUrls('acme', 'app'), {
    tagsUrl: 'https://api.github.com/repos/acme/app/tags?per_page=100',
    branchesUrl: 'https://api.github.com/repos/acme/app/branches?per_page=40'
  });

  assert.deepEqual(buildWebRefsUrls('acme', 'app'), {
    tagsUrl: 'https://github.com/acme/app/refs?type=tag',
    branchesUrl: 'https://github.com/acme/app/refs?type=branch'
  });

  assert.deepEqual(parseGitHubRefsPayload('{"refs":["2.5.5.1","2.5.5"]}'), ['2.5.5.1', '2.5.5']);
  assert.deepEqual(parseGitHubRefsPayload('[{"name":"v1.0"}]'), ['v1.0']);
  assert.equal(parseGitHubRefsPayload('<html>not json</html>'), null);
});

test('completeCompareCommits rebuilds the range from pinned pages and preserves the original file coverage', async () => {
  const commits = Array.from({ length: 300 }, (_, index) => ({ sha: (index + 1000).toString(16).padStart(40, '0') }));
  const original = {
    base_commit: { sha: 'f'.repeat(40) },
    total_commits: commits.length,
    commits: commits.slice(-250),
    files: [{ filename: 'app.js', patch: '+new' }]
  };
  const pinnedUrl = buildCompareApiUrl('acme', 'app', original.base_commit.sha, commits.at(-1).sha);
  for (const overlap of [false, true]) {
    const paged = [...commits];
    if (overlap) paged.splice(100, 0, { sha: commits[99].sha.toUpperCase() });
    const progress = [];
    let calls = 0;
    const complete = await completeCompareCommits(original, pinnedUrl, async url => {
      const pageUrl = new URL(url);
      assert.equal(pageUrl.origin + pageUrl.pathname, pinnedUrl);
      assert.equal(pageUrl.searchParams.get('per_page'), '100');
      calls += 1;
      assert.equal(Number(pageUrl.searchParams.get('page')), calls);
      return { total_commits: 300, commits: paged.slice((calls - 1) * 100, calls * 100) };
    }, (count, total) => { assert.equal(total, 300); progress.push(count); });
    assert.equal(calls, overlap ? 4 : 3);
    assert.deepEqual(progress, overlap ? [100, 199, 299, 300] : [100, 200, 300]);
    assert.deepEqual(complete.commits.map(entry => entry.sha.toLowerCase()), commits.map(entry => entry.sha));
    assert.equal(complete.files, original.files);
    assert.equal(complete.base_commit, original.base_commit);
    assert.equal(original.commits.length, 250);
    assert.equal(await completeCompareCommits(complete, pinnedUrl, () => assert.fail('already complete')), complete);
  }
});

test('completeCompareCommits rejects missing commits, inconsistent pages and interrupted requests', async () => {
  const commit = { sha: 'a'.repeat(40) };
  const other = { sha: 'b'.repeat(40) };
  const original = { total_commits: 2, commits: [commit], files: [] };
  const pinnedUrl = buildCompareApiUrl('acme', 'app', 'e'.repeat(40), commit.sha);
  const read = (getPage) => completeCompareCommits(original, pinnedUrl, getPage);
  for (const [rows, message] of [
    [[], /0 \/ 2/],
    [[commit, commit], /1 \/ 2/],
    [[{ sha: 'bad' }, commit], /完整 SHA/],
    [[other, { sha: 'c'.repeat(40) }], /缺少原对比/],
    [[other, commit, { sha: 'c'.repeat(40) }], /3 \/ 2/]
  ]) {
    await assert.rejects(read(() => ({ total_commits: 2, commits: rows })), message);
  }
  await assert.rejects(read(() => ({ total_commits: 3, commits: [other, commit] })), /范围不一致/);
  for (const error of [new Error('GitHub 请求超出限额'), new Error('请求已取消')]) {
    await assert.rejects(read(() => { throw error; }), caught => caught === error);
  }
});

test('refs retain successful lists and retry failed categories, including stale cached lists', async () => {
  const calls = [];
  let rejectBranches = true;
  const load = async (kind) => {
    calls.push(kind);
    if (kind === 'branches' && rejectBranches) throw new Error('offline');
    return kind === 'tags' ? [] : ['trunk'];
  };
  const partial = await loadRepoRefLists(null, false, load);
  assert.deepEqual(calls.splice(0), ['tags', 'branches']);
  assert.deepEqual(partial, { tags: [], errors: { branches: 'offline' } });
  rejectBranches = false;
  const complete = await loadRepoRefLists(partial, true, load);
  assert.deepEqual(calls.splice(0), ['branches']);
  assert.deepEqual(complete, { tags: [], branches: ['trunk'], errors: {} });
  await loadRepoRefLists(complete, false, load);
  assert.deepEqual(calls.splice(0), []);
  rejectBranches = true;
  const stale = await loadRepoRefLists(complete, true, load);
  assert.deepEqual(calls, ['tags', 'branches']);
  assert.deepEqual(stale, { tags: [], branches: ['trunk'], errors: { branches: 'offline' } });
});

test('only the same repository and ordered ref pair match a completed report', () => {
  const report = { repoFullName: 'acme/app', base: 'v1', head: 'release/Next' };
  assert.equal(reportMatchesRange(report, 'Acme/App', ' v1', 'release/Next '), true);
  assert.equal(reportMatchesRange(report, 'acme/app', 'release/Next', 'v1'), false);
  assert.equal(reportMatchesRange(report, 'acme/app', 'v1', 'release/next'), false);
  assert.equal(reportMatchesRange(report, 'acme/other', 'v1', 'release/Next'), false);
  assert.equal(reportMatchesRange(report, null, 'v1', 'release/Next'), false);
  assert.equal(reportMatchesRange(null, 'acme/app', 'v1', 'release/Next'), false);
});

test('initial range prioritizes explicit compare URLs over saved successful ranges', () => {
  const saved = { base: 'v1', head: 'feature/next' };
  assert.deepEqual(initialRepoRange({}, saved), saved);
  assert.deepEqual(initialRepoRange({ compareBase: 'v2', compareHead: 'v3' }, saved), { base: 'v2', head: 'v3' });
  assert.deepEqual(initialRepoRange({ compareHead: 'override' }, saved), { base: '', head: 'override' });
  assert.deepEqual(initialRepoRange({}, { base: '', head: 'invalid' }), { base: '', head: '' });
});

test('Release export warns when either resolved ref moved and clears after a ref moves back', () => {
  const base = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  const next = 'c'.repeat(40);
  const report = { repoFullName: 'acme/app', base: 'v1', head: 'main', revision: base + '...' + head };
  const warning = latestRevision => reportRangeWarning({ ...report, latestRevision }, 'acme/app', 'v1', 'main');
  assert.equal(warning(''), '');
  assert.equal(warning(report.revision), '');
  assert.match(warning(base + '...' + next), /main.*bbbbbbb.*ccccccc/);
  assert.match(warning(next + '...' + head), /v1.*aaaaaaa.*ccccccc/);
  const colliding = head.slice(0, -1) + '3';
  assert.ok(warning(base + '...' + colliding).includes(colliding));
});

test('release shortcut uses release metadata and only falls back to tags on 404', async () => {
  const root = 'https://api.github.com/repos/acme/widget';
  const lookup = (releaseStatus, tags = []) => resolveReleaseRange('acme', 'widget', async (url) => {
    if (url === root) return { status: 200, responseText: '{"default_branch":"release/main"}' };
    if (url === root + '/releases/latest') {
      return { status: releaseStatus, responseText: '{"tag_name":"v2","target_commitish":"stable"}' };
    }
    assert.equal(releaseStatus, 404);
    assert.equal(url, root + '/tags?per_page=1');
    return { status: 200, responseText: JSON.stringify(tags) };
  });
  assert.deepEqual(await lookup(200), { base: 'v2', head: 'release/main', fallback: false });
  assert.deepEqual(await lookup(404, [{ name: 'nightly' }]), { base: 'nightly', head: 'release/main', fallback: true });
  await assert.rejects(lookup(404), /没有可用/);
  await assert.rejects(lookup(403), /403/);
});

test('isNoiseFile filters lockfiles, minified assets, and binaries without dropping source files', () => {
  assert.equal(isNoiseFile('package-lock.json'), true);
  assert.equal(isNoiseFile('frontend/pnpm-lock.yaml'), true);
  assert.equal(isNoiseFile('rust/Cargo.lock'), true);
  assert.equal(isNoiseFile('dist/bundle.min.js'), true);
  assert.equal(isNoiseFile('assets/logo.png'), true);
  assert.equal(isNoiseFile('src/changelog.ts'), false);
  assert.equal(isNoiseFile('app/src/main/kotlin/MainActivity.kt'), false);
  assert.equal(isNoiseFile('README.md'), false);
});

test('buildChangelogPromptContext protects small source diffs from large files and reports API truncation', () => {
  const hugePatch = `+${'x'.repeat(8000)}`;
  const smallPatch = '@@ -1,2 +1,3 @@\n+const enabled = true;';
  const files = [
    { filename: 'package-lock.json', status: 'modified', additions: 500, deletions: 400, patch: hugePatch },
    { filename: 'fixtures/big.json', status: 'modified', additions: 400, deletions: 0, patch: hugePatch },
    { filename: 'src/core.js', status: 'modified', additions: 1, deletions: 0, patch: smallPatch }
  ];
  for (let index = 0; index < 297; index += 1) {
    files.push({ filename: `src/file_${index}.js`, status: 'modified', additions: 1, deletions: 0 });
  }

  const context = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 280,
      commits: [
        {
          sha: '1234567890abcdef',
          commit: {
            message: 'feat: add cache layer\n\ndetails here',
            author: { name: 'Alice', date: '2026-11-10T10:00:00Z' }
          }
        }
      ],
      files
    },
    {
      owner: 'acme',
      repo: 'widget',
      base: 'v1.0.0',
      head: 'v1.1.0',
      language: 'zh-CN',
      maxPatchChars: 2400,
      customPrompt: '强调破坏性更新'
    }
  );

  assert.equal(context.stats.commitsTruncated, true);
  assert.equal(context.stats.filesTruncated, true);
  assert.equal(context.stats.filteredNoiseCount, 1);
  assert.equal(context.stats.includedPatchCount, 2);
  assert.match(context.userPrompt, /src\/core\.js/);
  assert.match(context.userPrompt, /const enabled = true;/);
  assert.match(context.userPrompt, /diff truncated/);
  assert.match(context.userPrompt, /250|280/);
  assert.match(context.systemPrompt, /强调破坏性更新/);
});

test('buildChangelogPromptContext commitsOnly mode omits patches and includes commit body previews', () => {
  const context = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 1,
      commits: [
        {
          sha: 'abcdef1234567',
          commit: {
            message: 'fix: handle empty tags\n\nPrevent crash when repository has zero tags.',
            author: { name: 'Bob', date: '2026-11-11T08:00:00Z' }
          }
        }
      ],
      files: [{ filename: 'src/app.js', status: 'modified', additions: 5, deletions: 1, patch: '+fix' }]
    },
    {
      owner: 'acme',
      repo: 'widget',
      base: 'v1.0.0',
      head: 'v1.1.0',
      language: 'en',
      commitsOnly: true
    }
  );

  assert.equal(context.stats.includedPatchCount, 0);
  assert.equal(context.stats.commitsOnly, true);
  assert.match(context.userPrompt, /Prevent crash when repository has zero tags/);
  assert.doesNotMatch(context.userPrompt, /Diffs \(/);
  assert.match(context.systemPrompt, /English/);
  assert.doesNotMatch(context.userPrompt, /Bob/);
});

test('buildChangelogPromptContext prioritizes source diffs over tests and trims duplicate file noise', () => {
  const largeTestPatch = `+${'t'.repeat(1600)}`;
  const sourcePatch = '@@ -1,2 +1,3 @@\n+export const fast = true;   \n \n \n \n';
  const context = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 1,
      commits: [
        {
          sha: '1234567890abcdef',
          commit: {
            message: 'feat: speed up compare\n\nSigned-off-by: Bot <bot@example.com>',
            author: { name: 'SampleAuthor', date: '2026-11-12T00:00:00Z' }
          }
        }
      ],
      files: [
        { filename: 'tests/heavy.test.js', status: 'modified', additions: 50, deletions: 0, patch: largeTestPatch },
        { filename: 'src/engine.js', status: 'modified', additions: 1, deletions: 0, patch: sourcePatch },
        { filename: 'package-lock.json', status: 'modified', additions: 99, deletions: 99, patch: '+lock' }
      ]
    },
    {
      owner: 'acme',
      repo: 'widget',
      base: 'v1',
      head: 'v2',
      language: 'zh-CN',
      maxPatchChars: 220
    }
  );

  assert.equal(context.stats.includedPatchCount, 1);
  assert.match(context.userPrompt, /src\/engine\.js/);
  assert.match(context.userPrompt, /Other Changed Files \(1\):\n- \[modified\] tests\/heavy\.test\.js/);
  assert.match(context.userPrompt, /Filtered noise: 1/);
  assert.doesNotMatch(context.userPrompt, /SampleAuthor/);
  assert.doesNotMatch(context.userPrompt, /Signed-off-by/);
  assert.doesNotMatch(context.userPrompt, /package-lock\.json/);
});

test('normalizeEndpoint and buildAiRequest support OpenAI-compatible, Anthropic, and keyless localhost', () => {
  assert.equal(normalizeEndpoint('openai', 'https://api.openai.com'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('openai', 'https://open.bigmodel.cn/api/paas/v4/'), 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  assert.equal(normalizeEndpoint('openai', 'https://api.deepseek.com/beta'), 'https://api.deepseek.com/beta/chat/completions');
  assert.equal(
    normalizeEndpoint('openai', 'https://generativelanguage.googleapis.com/v1beta/openai'),
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
  );
  assert.equal(normalizeEndpoint('anthropic', 'https://api.anthropic.com'), 'https://api.anthropic.com/v1/messages');

  const localReq = buildAiRequest(
    {
      name: 'Ollama',
      type: 'openai',
      endpoint: 'http://localhost:11434/v1',
      model: 'qwen2.5-coder',
      apiKey: ''
    },
    'sys',
    'usr'
  );
  assert.equal(localReq.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(localReq.headers.Authorization, undefined);
  assert.equal(JSON.parse(localReq.body).max_tokens, undefined);
  assert.equal(JSON.parse(localReq.body).temperature, undefined);

  const lanReq = buildAiRequest(
    {
      name: 'LAN vLLM',
      type: 'openai',
      endpoint: 'http://192.168.1.50:8000/v1',
      model: 'qwen2.5',
      apiKey: ''
    },
    'sys',
    'usr'
  );
  assert.equal(lanReq.url, 'http://192.168.1.50:8000/v1/chat/completions');

  assert.throws(
    () => buildAiRequest({ type: 'openai', endpoint: 'api.openai.com', model: 'gpt-4o-mini', apiKey: 'sample' }, 's', 'u'),
    /http:\/\//
  );

  const claudeReq = buildAiRequest(
    {
      name: 'Claude',
      type: 'anthropic',
      endpoint: 'https://api.anthropic.com',
      model: 'claude-sonnet-4-5',
      apiKey: 'test-token-value'
    },
    'sys prompt',
    'user prompt'
  );
  assert.equal(claudeReq.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(claudeReq.headers['x-api-key'], 'test-token-value');
  assert.equal(JSON.parse(claudeReq.body).system, 'sys prompt');

  assert.throws(
    () => buildAiRequest({ type: 'openai', endpoint: 'https://api.openai.com', model: 'gpt-4o-mini', apiKey: '' }, 's', 'u'),
    /API Key/
  );

  const remoteOpenAiReq = buildAiRequest(
    {
      name: 'OpenAI',
      type: 'openai',
      endpoint: 'https://api.openai.com',
      model: 'gpt-4o-mini',
      apiKey: 'Bearer sample-remote-bearer'
    },
    'sys msg',
    'usr msg'
  );
  assert.equal(remoteOpenAiReq.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(remoteOpenAiReq.headers.Authorization, 'Bearer sample-remote-bearer');
  assert.equal(JSON.parse(remoteOpenAiReq.body).messages.length, 2);
  assert.equal(JSON.parse(remoteOpenAiReq.body).chat_template_kwargs, undefined);

  const nvidiaV4Req = buildAiRequest(
    {
      name: 'NVIDIA',
      type: 'openai',
      endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'deepseek-ai/deepseek-v4.1-flash',
      apiKey: 'nvapi-sample'
    },
    'sys',
    'usr'
  );
  assert.deepEqual(JSON.parse(nvidiaV4Req.body).chat_template_kwargs, {
    enable_thinking: true,
    thinking: true
  });

  for (const [presetKey, preset] of Object.entries(PROVIDER_PRESETS)) {
    const sampleKey = presetKey === 'ollama' ? '' : 'sample-preset-token';
    const req = buildAiRequest({ ...preset, apiKey: sampleKey }, 'sys', 'usr');
    assert.equal(req.url, preset.endpoint);
    assert.equal(JSON.parse(req.body).model, preset.model);
  }
});

test('parseAiResponseChunk handles incremental OpenAI SSE, Anthropic SSE, and non-stream JSON', () => {
  const part1 = 'data: {"choices":[{"delta":{"reasoning_content":"plan"}}]}\n'
    + 'data: {"choices":[{"delta":{"content":"## 变更"}}]}\n'
    + 'data: {"choices":[{"delta":{"cont';
  const step1 = parseAiResponseChunk('openai', part1, 0, false);
  assert.equal(step1.textDelta, '## 变更');
  assert.equal(step1.reasoningDelta, 'plan');
  assert.equal(step1.done, false);

  const part2 = `${part1}ent":"日志"}}]}\n` + 'data: [DONE]\n';
  const step2 = parseAiResponseChunk('openai', part2, step1.cursor, false);
  assert.equal(step2.textDelta, '日志');
  assert.equal(step2.done, true);

  const anthropicStream = 'event: content_block_delta\n'
    + 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}\n\n'
    + 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"World"}}\n'
    + 'data: {"type":"message_stop"}\n';
  const claudeParsed = parseAiResponseChunk('anthropic', anthropicStream, 0, true);
  assert.equal(claudeParsed.textDelta, 'Hello World');
  assert.equal(claudeParsed.done, true);

  const nonStreamError = parseAiResponseChunk('openai', '{"error":{"message":"Invalid model"}}', 0, true);
  assert.equal(nonStreamError.errorMessage, 'Invalid model');
  assert.equal(nonStreamError.done, true);

  const nonStreamAnthropic = parseAiResponseChunk(
    'anthropic',
    '{"content":[{"type":"text","text":"Plain reply"}]}',
    0,
    true
  );
  assert.equal(nonStreamAnthropic.textDelta, 'Plain reply');
});

test('sanitizeSafeHttpUrl and parseMarkdownAst prevent unsafe links and parse blocks accurately', () => {
  assert.equal(sanitizeSafeHttpUrl('https://github.com/a/b'), 'https://github.com/a/b');
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>'), null);

  const ast = parseMarkdownAst([
    '## Highlights',
    '- Added `safeParser` and **bold** [link](https://example.com) and [xss](javascript:alert(1))',
    '```js',
    'const sum = 1 + 2;',
    '```'
  ].join('\n'));

  assert.equal(ast[0].type, 'heading');
  assert.equal(ast[0].level, 2);
  assert.equal(ast[1].type, 'ul');
  const listTokens = ast[1].items[0];
  assert.equal(listTokens.some((tok) => tok.type === 'code' && tok.text === 'safeParser'), true);
  assert.equal(listTokens.some((tok) => tok.type === 'link' && tok.href === 'https://example.com/'), true);
  assert.equal(listTokens.some((tok) => tok.type === 'link' && tok.href.startsWith('javascript:')), false);
  assert.equal(ast[2].type, 'codeblock');
  assert.equal(ast[2].text, 'const sum = 1 + 2;');
});

test('local Markdown preview recognizes matching backtick runs in inline code', () => {
  const path = String.raw`C:\data\cache`;
  const line = 'Use ```' + path + '``` or `` `CACHE_DIR` ``.';
  assert.deepEqual(parseMarkdownAst(line)[0].children, [
    { type: 'text', text: 'Use ' }, { type: 'code', text: path },
    { type: 'text', text: ' or ' }, { type: 'code', text: '`CACHE_DIR`' },
    { type: 'text', text: '.' }
  ]);
  assert.deepEqual(parseMarkdownAst('Use ``two` ticks')[0].children,
    [{ type: 'text', text: 'Use ``two` ticks' }]);
  const detail = 'Use ```command `name` here``` again.';
  const report = compileCanonicalChangelog(parseAndValidateChangelog(JSON.stringify({ sections: { fixes: [{ detail }] } })));
  assert.deepEqual(parseMarkdownAst(report).find(block => block.type === 'ul').items[0], [
    { type: 'text', text: 'Use ' }, { type: 'code', text: 'command `name` here' }, { type: 'text', text: ' again.' }
  ]);
});

test('pruneCacheEntries, parseRateLimitHeaders, and formatGitHubError behave as expected', () => {
  const baseKey = buildCacheKey('acme', 'app', 'v1', 'v2', 'p1', 'zh-CN', false, {
    provider: { endpoint: 'https://api.example.com/v1/chat/completions', model: 'model-a' },
    maxPatchChars: 36000,
    customPrompt: ''
  });
  assert.match(baseKey, /^v2::acme::app::v1::v2::p1::zh-CN::diff::/);
  assert.notEqual(
    baseKey,
    buildCacheKey('acme', 'app', 'v1', 'v2', 'p1', 'zh-CN', false, {
      provider: { endpoint: 'https://api.example.com/v1/chat/completions', model: 'model-a' },
      maxPatchChars: 20000,
      customPrompt: ''
    })
  );
  assert.notEqual(
    baseKey,
    buildCacheKey('acme', 'app', 'v1', 'v2', 'p1', 'zh-CN', false, {
      provider: { endpoint: 'https://api.example.com/v1/chat/completions', model: 'model-b' },
      maxPatchChars: 36000,
      customPrompt: ''
    })
  );
  assert.notEqual(
    baseKey,
    buildCacheKey('acme', 'app', 'v1', 'v2', 'p1', 'zh-CN', false, {
      provider: { endpoint: 'https://api.example.com/v1/chat/completions', model: 'model-a' },
      maxPatchChars: 36000,
      customPrompt: '突出兼容性影响'
    })
  );

  const now = 1700000000000;
  assert.equal(isCacheEntryFresh({ markdown: 'ok', updatedAt: now - 1000 }, now), true);
  assert.equal(isCacheEntryFresh({ markdown: 'ok', updatedAt: now - 7 * 60 * 60 * 1000 }, now), false);
  assert.equal(formatCacheAge(now - 90 * 1000, now), '1 分钟前');
  assert.equal(formatCacheAge(now - 3 * 60 * 60 * 1000, now), '3 小时前');

  const pruned = pruneCacheEntries(
    {
      oldest: { markdown: '1', updatedAt: 100 },
      middle: { markdown: '2', updatedAt: 200 },
      newest: { markdown: '3', updatedAt: 300 }
    },
    2
  );
  assert.deepEqual(Object.keys(pruned), ['newest', 'middle']);

  const headers = 'x-ratelimit-remaining: 0\r\nx-ratelimit-reset: 1700000000\r\n';
  assert.deepEqual(parseRateLimitHeaders(headers), { remaining: 0, resetEpochSeconds: 1700000000 });
  assert.match(formatGitHubError(403, '{"message":"rate limit"}', headers), /5000/);
  assert.match(formatGitHubError(404, '{"message":"Not Found"}', ''), /私有仓库/);
});

test('formatAiError maps common provider failures to actionable advice', () => {
  const provider = { name: 'DeepSeek', model: 'deepseek-chat' };
  assert.match(formatAiError(401, '{"error":{"message":"Invalid API key"}}', provider), /API Key/);
  assert.match(formatAiError(404, '{"error":{"message":"model not found"}}', provider), /模型|Endpoint/);
  assert.match(formatAiError(429, '{"error":{"message":"rate limit exceeded"}}', provider), /限流/);
  assert.match(
    formatAiError(400, '{"error":{"message":"This model\'s maximum context length is 8192 tokens"}}', provider),
    /上下文|Diff 字符预算/
  );
  assert.match(formatAiError(500, '{"error":{"message":"upstream unavailable"}}', provider), /服务端错误/);
  assert.match(formatAiError(502, '<!DOCTYPE html><html>bad gateway</html>', provider), /HTML/);
  assert.match(formatAiError(413, '{"error":{"message":"request entity too large"}}', provider), /Diff 字符预算/);
  assert.match(formatAiError(402, '{"error":{"message":"payment required"}}', provider), /付费|余额/);
  assert.match(formatAiError(200, '', provider, 'insufficient_quota'), /限流|额度/);
});

test('normalizeSectionKey and extractJsonObjectText handle aliases, fences, and embedded JSON', () => {
  assert.equal(normalizeSectionKey('feat'), 'features');
  assert.equal(normalizeSectionKey('Bug Fixes'), 'fixes');
  assert.equal(normalizeSectionKey('BREAKING CHANGE'), 'breaking');
  assert.equal(normalizeSectionKey('性能优化'), 'performance');
  assert.equal(normalizeSectionKey('Code Cleanup'), 'refactoring');
  assert.equal(normalizeSectionKey('unknown-bucket'), 'chore');

  const embedded = 'Here is the result:\n```json\n{"summary":"ok {braces}","sections":{"features":[]}}\n```\nThanks!';
  assert.equal(extractJsonObjectText(embedded), '{"summary":"ok {braces}","sections":{"features":[]}}');
});

test('parseAndValidateChangelog enforces grounding, strips trailing commas, and falls back cleanly', () => {
  const grounding = {
    owner: 'acme',
    repo: 'widget',
    base: 'v1.0.0',
    head: 'v1.1.0',
    language: 'zh-CN',
    validShas: ['1234567890abcdef1234567890abcdef12345678', 'abcdef1234567890abcdef1234567890abcdef12']
  };

  const fencedWithHallucination = [
    '```json',
    '{',
    '  "summary": "新增缓存支持并修复空标签崩溃。",',
    '  "sections": {',
    '    "chore": [{ "title": "更新依赖", "detail": "升级构建工具", "commits": ["abcdef12"], }],',
    '    "breaking": [{ "title": "移除旧 API", "detail": "删除 legacyInit", "commits": ["1234567", "deadbeef"], "modules": ["src/core.js", "src/core.js"] }],',
    '    "bugFixes": ["处理空列表边界"],',
    '  }',
    '}',
    '```'
  ].join('\n');

  const validated = parseAndValidateChangelog(fencedWithHallucination, grounding);
  assert.equal(validated.isStructured, true);
  assert.equal(validated.meta.droppedShasCount, 1);
  assert.deepEqual(validated.sections.breaking[0].commits, ['1234567']);
  assert.deepEqual(validated.sections.breaking[0].modules, ['src/core.js']);
  assert.deepEqual(validated.sections.chore[0].commits, ['abcdef1']);
  assert.equal(validated.sections.fixes[0].detail, '处理空列表边界');

  const compiled = compileCanonicalChangelog(validated, {
    grounding,
    stats: {
      totalCommits: 280,
      returnedCommits: 250,
      commitsTruncated: true,
      listedFiles: 12,
      filesTruncated: false,
      totalAdditions: 40,
      totalDeletions: 10,
      includedPatchCount: 8,
      omittedPatchCount: 1,
      partiallyTruncatedPatchCount: 2,
      commitsOnly: false
    }
  });

  // Fixed section ordering: breaking appears before fixes and chore regardless of input order
  const breakingPos = compiled.indexOf('## 破坏性变更（Breaking Changes）');
  const fixesPos = compiled.indexOf('## 问题修复（Bug Fixes）');
  const chorePos = compiled.indexOf('## 文档、构建与依赖（Docs & Chore）');
  assert.ok(breakingPos > 0 && fixesPos > breakingPos && chorePos > fixesPos);
  assert.equal(compiled.includes('deadbeef'), false);
  assert.equal(compiled.includes('src/core.js'), false);
  assert.match(compiled, /GitHub Compare API 单次返回 250 \/ 280 条提交/);
  assert.ok(CHANGELOG_SECTION_ORDER.length === 6);

  const ast = parseMarkdownAst(compiled);
  assert.equal(ast[0].type, 'heading');
  assert.equal(ast[0].level, 1);
  assert.ok(ast.some((block) => block.type === 'hr'));

  // Non-JSON plain prose fallback
  const fallbackParsed = parseAndValidateChangelog('## Release\n- Something changed', grounding);
  assert.equal(fallbackParsed.isStructured, false);
  const fallbackCompiled = compileCanonicalChangelog(fallbackParsed, {
    grounding: { ...grounding, language: 'en' },
    stats: { returnedCommits: 2, listedFiles: 3, totalAdditions: 5, totalDeletions: 1, includedPatchCount: 3 }
  });
  assert.match(fallbackCompiled, /# Changelog: acme\/widget \(v1\.0\.0 -> v1\.1\.0\)/);
  assert.match(fallbackCompiled, /Format Note: Model output did not match strict JSON/);
  assert.match(fallbackCompiled, /Something changed/);
});

test('rendered reports link only verified citations while raw Markdown and older cached reports stay readable', () => {
  const { compileChangelogReport, linkReportCommits } = require('./github-ai-changelog.user.js');
  const first = 'abc1234' + '1'.repeat(33);
  const second = 'abc1234' + '2'.repeat(33);
  const third = '1234567' + '3'.repeat(33);
  const forged = '1234567' + '0'.repeat(33);
  const payload = JSON.stringify({
    summary: 'Ordinary `1234567` in a summary.',
    sections: { features: [
      { detail: 'First occurrence of `1234567`', commits: ['abc1234', first.slice(0, 8), '1234567', forged] },
      { detail: 'An ordinary lookalike suffix （`1234567`）', commits: [] }
    ] }
  });
  for (const language of ['zh-CN', 'zh-TW', 'en']) {
    const grounding = { owner: 'org', repo: 'project', language, validShas: [first, second, third] };
    const validated = parseAndValidateChangelog(payload, grounding);
    assert.equal(validated.meta.droppedShasCount, 1);
    const { markdown, commitLinks } = compileChangelogReport(validated, { grounding });
    assert.deepEqual(commitLinks.map(({ sha }) => sha), [first, third]);
    assert.doesNotMatch(markdown, /github\.com/);
    assert.match(markdown, /`abc1234` · `abc12341` · `1234567`/);
    assert.equal(linkReportCommits(markdown, undefined, 'org/project'), markdown);
    assert.equal(linkReportCommits(markdown, commitLinks, undefined), markdown);
    const rendered = linkReportCommits(markdown, commitLinks, 'org/project');
    const [features] = parseMarkdownAst(rendered).filter((block) => block.type === 'ul');
    const links = features.items[0].filter((token) => token.type === 'link');
    assert.deepEqual(links.map((link) => link.href), [first, third].map((sha) => 'https://github.com/org/project/commit/' + sha));
    assert.match(rendered, /Ordinary `1234567` in a summary/);
    assert.match(rendered, /First occurrence of `1234567`/);
    assert.match(rendered, /lookalike suffix （`1234567`）/);
    assert.equal(linkReportCommits(markdown, commitLinks, 'https://example.invalid'), markdown);
  }
});

test('extractStreamingChangelogPreview converts partial JSON into formatted Markdown without raw braces', () => {
  const context = {
    grounding: {
      owner: 'acme',
      repo: 'widget',
      base: 'v1.0',
      head: 'v2.0',
      language: 'zh-CN',
      validShas: ['1234567890abcdef']
    },
    stats: {
      returnedCommits: 3,
      listedFiles: 4,
      totalAdditions: 18,
      totalDeletions: 5
    }
  };

  const partialJson = '{"summary":"本次升级包含新能力\\n以及关键修复","sections":{"features":[{"title":"支持导出","detail":"新增复制完整框架","commits":["1234567"]},{"title":"未闭合条目';
  const preview = extractStreamingChangelogPreview(partialJson, context);
  assert.match(preview, /# 变更日志：acme\/widget \(v1\.0 → v2\.0\)/);
  assert.match(preview, /本次升级包含新能力/);
  assert.match(preview, /## 新增功能（Features）/);
  assert.match(preview, /\*\*支持导出\*\*：新增复制完整框架（`1234567`）/);
  assert.equal(preview.includes('未闭合条目'), false);
  assert.equal(preview.includes('{"summary"'), false);
});

test('extractReleaseNotes removes the report title, range quote, format note, and scope footer', () => {
  const structured = compileCanonicalChangelog(
    {
      isStructured: true,
      summary: '本次更新改进了对比入口。',
      sections: {
        breaking: [],
        features: [{ title: '快捷范围', detail: '一键填入最新 Tag 到默认分支', commits: ['1234567'], modules: [] }],
        fixes: [],
        performance: [],
        refactoring: [],
        chore: []
      }
    },
    {
      grounding: { owner: 'acme', repo: 'widget', base: 'v1.0', head: 'main', language: 'zh-CN' },
      stats: { returnedCommits: 2, listedFiles: 3, totalAdditions: 5, totalDeletions: 1, includedPatchCount: 3 }
    }
  );
  const release = extractReleaseNotes(structured);
  assert.match(release, /^## 概览/m);
  assert.match(release, /## 新增功能/);
  assert.equal(release.includes('# 变更日志'), false);
  assert.equal(release.includes('对比范围'), false);
  assert.equal(release.includes('数据范围说明'), false);
  assert.equal(release.includes('---'), false);

  const fallback = compileCanonicalChangelog(
    { isStructured: false, summary: '', sections: {}, fallbackBody: '- Something changed' },
    {
      grounding: { owner: 'acme', repo: 'widget', base: 'v1.0', head: 'main', language: 'en' },
      stats: { returnedCommits: 2, listedFiles: 3, totalAdditions: 5, totalDeletions: 1, includedPatchCount: 3 }
    }
  );
  const englishRelease = extractReleaseNotes(fallback);
  assert.match(englishRelease, /Something changed/);
  assert.equal(englishRelease.includes('# Changelog'), false);
  assert.equal(englishRelease.includes('Format Note'), false);
  assert.equal(englishRelease.includes('Scope Note'), false);
});

test('resolveOutputLanguage follows browser locale when auto and preserves explicit overrides', () => {
  assert.equal(typeof detectBrowserLanguage(''), 'string');
  assert.equal(resolveOutputLanguage('auto', 'zh-CN').templateLocale, 'zh-CN');
  assert.equal(resolveOutputLanguage('auto', 'zh-TW').templateLocale, 'zh-TW');
  assert.equal(resolveOutputLanguage('auto', 'zh-HK').templateLocale, 'zh-TW');
  assert.equal(resolveOutputLanguage('auto', 'en-US').templateLocale, 'en');
  const japanese = resolveOutputLanguage('auto', 'ja-JP');
  assert.equal(japanese.templateLocale, 'en');
  assert.equal(japanese.aiLanguageName, 'ja-JP');
  assert.equal(resolveOutputLanguage('en', 'zh-CN').templateLocale, 'en');

  const jaContext = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 1,
      commits: [{ sha: '1234567', commit: { message: 'feat: init', author: { name: 'Dev', date: '2026-11-12T00:00:00Z' } } }],
      files: []
    },
    { owner: 'acme', repo: 'widget', base: 'v1', head: 'v2', language: 'auto', browserLanguage: 'ja-JP' }
  );
  assert.match(jaContext.systemPrompt, /strictly in ja-JP/);
  assert.match(jaContext.userPrompt, /strictly in ja-JP/);

  const zhContext = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 1,
      commits: [{ sha: '1234567', commit: { message: 'feat: init', author: { name: 'Dev', date: '2026-11-12T00:00:00Z' } } }],
      files: []
    },
    { owner: 'acme', repo: 'widget', base: 'v1', head: 'v2', language: 'auto', browserLanguage: 'zh-CN' }
  );
  assert.match(zhContext.systemPrompt, /用 2 到 3 句简体中文概括/);
  assert.match(zhContext.systemPrompt, /sections 严禁全部留空/);
  assert.match(zhContext.systemPrompt, /必须全部使用【简体中文】/);
  assert.match(zhContext.userPrompt, /必须全部使用简体中文/);

  const twContext = buildChangelogPromptContext(
    {
      status: 'ahead',
      total_commits: 1,
      commits: [{ sha: '1234567', commit: { message: 'feat: init', author: { name: 'Dev', date: '2026-11-12T00:00:00Z' } } }],
      files: []
    },
    { owner: 'acme', repo: 'widget', base: 'v1', head: 'v2', language: 'auto', browserLanguage: 'zh-TW' }
  );
  const twOutput = compileCanonicalChangelog(
    { isStructured: true, summary: '新增測試摘要', sections: { breaking: [], features: [{ title: '功能', detail: '詳情', commits: ['1234567'], modules: [] }], fixes: [], performance: [], refactoring: [], chore: [] } },
    twContext
  );
  assert.match(twOutput, /# 變更日誌：acme\/widget/);
  assert.match(twOutput, /## 概覽/);
  assert.match(twOutput, /## 新增功能（Features）/);
  assert.match(twOutput, /## 概覽[\s\S]*資料範圍說明/);
});

test('parseAndValidateChangelog handles array of categories, nested items, and bullet string values', () => {
  const grounding = {
    owner: 'tw93',
    repo: 'Pake',
    validShas: ['be35fa3']
  };

  // Variant 1: sections as array of category objects
  const variantArr = JSON.stringify({
    summary: 'Pake 项目版本更新',
    sections: [
      { category: 'features', items: [{ title: '窗口尺寸', detail: '记住全屏尺寸', commits: ['be35fa3'] }] },
      { category: 'fixes', items: [{ desc: '修复拖拽问题' }] }
    ]
  });
  const resArr = parseAndValidateChangelog(variantArr, grounding);
  assert.equal(resArr.isStructured, true);
  assert.equal(resArr.sections.features.length, 1);
  assert.equal(resArr.sections.fixes.length, 1);
  assert.equal(resArr.sections.fixes[0].detail, '修复拖拽问题');

  // Variant 2: sections as object with multiline string bullets
  const variantBullets = JSON.stringify({
    summary: 'Pake 项目版本更新',
    sections: {
      features: '- 支持全屏尺寸保持\n- 优化拖拽交互',
      fixes: '- 修复拖拽问题'
    }
  });
  const resBullets = parseAndValidateChangelog(variantBullets, grounding);
  assert.equal(resBullets.isStructured, true);
  assert.equal(resBullets.sections.features.length, 2);
  assert.equal(resBullets.sections.fixes.length, 1);

  // Variant 3: empty sections with summary compiles explanatory notice instead of empty whitespace
  const emptySectionsDoc = { isStructured: true, summary: '只有概览', sections: { breaking: [], features: [], fixes: [], performance: [], refactoring: [], chore: [] } };
  const emptyCompiled = compileCanonicalChangelog(emptySectionsDoc, { grounding: { owner: 'a', repo: 'b', language: 'zh-CN' } });
  assert.match(emptyCompiled, /未提炼出分类变更条目/);
});

test('AI completion requires an explicit stream end and preserves truncation errors', () => {
  const stream = (payload) => 'data: ' + JSON.stringify(payload) + '\n\n';
  const preview = stream({ choices: [{ delta: { content: '{"summary":"draft' } }] });
  const first = parseAiResponseChunk('openai', preview);
  const eof = parseAiResponseChunk('openai', preview, first.cursor, true);
  assert.equal(first.done || eof.done, false);
  for (const [type, reason, nonStream] of [
    ['openai', { choices: [{ finish_reason: 'length' }] }, { choices: [{ finish_reason: 'length', message: { content: 'draft' } }] }],
    ['anthropic', { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'draft' }] }]
  ]) {
    for (const source of [stream(reason) + 'data: [DONE]\n', JSON.stringify(nonStream)]) {
      assert.match(parseAiResponseChunk(type, source, 0, true).errorMessage, /输出达到长度上限/);
    }
  }
  const stop = stream({ choices: [{ finish_reason: 'stop' }] });
  assert.equal(parseAiResponseChunk('openai', preview + stop, first.cursor, true).done, true);
  assert.match(parseAiResponseChunk('openai', preview + 'data: {bad}\ndata: [DONE]\n', 0, true).errorMessage, /无法解析/);
});

test('billing guidance preserves the actual HTTP status and takes precedence over quota wording', () => {
  const exhausted = formatAiError(402, '{"error":{"code":"insufficient_quota"}}');
  assert.match(exhausted, /HTTP 402/);
  assert.match(exhausted, /账单/);
  assert.doesNotMatch(exhausted, /稍后重试/);
  assert.match(formatAiError(400, 'insufficient credit'), /HTTP 400/);
});

test('HTTP 429 keeps the provider error whether the SSE frame arrives during progress or at completion', () => {
  const provider = { type: 'openai', name: 'Test' };
  for (const [code, advice] of [
    ['insufficient_quota', /HTTP 429.*检查服务商账单与额度/],
    ['rate_limit_exceeded', /限流.*稍后重试/]
  ]) {
    const frame = 'data: ' + JSON.stringify({ error: { code, message: 'Request rejected' } }) + '\n\n';
    const response = { status: 429, responseText: frame };
    for (const progressText of [frame, '']) {
      const progress = parseAiResponseChunk(provider.type, progressText);
      const finalChunk = parseAiResponseChunk(provider.type, frame, progress.cursor, true);
      assert.throws(() => validateAiCompletion(response, provider, finalChunk, progress.errorMessage, progress.done), advice);
    }
  }
});

test('generated content cannot change the diagnosis of a failed stream', () => {
  const body = 'invalid token; insufficient_quota; context length; <html>';
  const frame = 'data: ' + JSON.stringify({ choices: [{ delta: { content: body } }] }) + '\n';
  const prefix = { name: 'Local' };
  for (const diagnosis of ['未收到完成标记', '模型输出达到长度上限', '部分响应数据无法解析']) {
    assert.equal(formatAiError(200, frame, prefix, diagnosis), '[Local] ' + diagnosis);
  }
  const failure = frame + 'data: {"error":{"code":"insufficient_quota","message":"Request rejected"}}\n';
  const parsed = parseAiResponseChunk('openai', failure, 0, true);
  assert.match(formatAiError(200, failure, prefix, parsed.errorMessage), /账单/);
  assert.match(formatAiError(403, '{"error":{"message":"Denied"},"echo":"invalid token"}'), /403/);
  assert.match(formatAiError(200, '<html>proxy login</html>', prefix, '未收到有效响应'), /HTML/);
});

test('provider key origins match the actual HTTP destination, including implicit preset endpoints', () => {
  const { providerEndpointOrigin } = require('./github-ai-changelog.user.js');
  const origin = providerEndpointOrigin('openai', 'https://Example.com:443/v1?region=us');
  assert.equal(origin, 'https://example.com');
  assert.equal(providerEndpointOrigin('anthropic', 'https://example.com/anthropic'), origin);
  for (const endpoint of ['http://example.com', 'https://example.com:8443', 'https://api.example.com']) {
    assert.notEqual(providerEndpointOrigin('openai', endpoint), origin);
  }
  assert.equal(providerEndpointOrigin('openai', ''), new URL(PROVIDER_PRESETS.openai.endpoint).origin);
  assert.equal(providerEndpointOrigin('anthropic', ''), new URL(PROVIDER_PRESETS.anthropic.endpoint).origin);
  for (const invalid of ['https://', 'not a URL', 'file:///tmp/provider']) {
    assert.equal(providerEndpointOrigin('openai', invalid), '');
  }
});

test('model discovery uses the configured origin, protocol credentials and user-entered model namespace', () => {
  const { buildModelsRequest, modelIdsFromResponse } = require('./github-ai-changelog.user.js');
  const request = buildModelsRequest({ type: 'openai', endpoint: 'https://proxy.example/api/v1?region=us', apiKey: 'Bearer example' });
  assert.equal(request.url, 'https://proxy.example/api/v1/models?region=us');
  assert.equal(request.headers.Authorization, 'Bearer example');
  const claude = buildModelsRequest({ type: 'anthropic', endpoint: 'https://proxy.example/v1/messages', apiKey: 'example' });
  assert.equal(claude.url, 'https://proxy.example/v1/models?limit=1000');
  assert.equal(claude.headers['x-api-key'], 'example');
  assert.equal(claude.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(modelIdsFromResponse('{"data":[null,{"id":"vendor/model"},{"id":"vendor/model"},{"id":99}]}'), ['vendor/model']);
  assert.throws(() => modelIdsFromResponse('{"error":"unexpected"}'), /模型列表/);
  assert.deepEqual(buildModelsRequest({ endpoint: 'http://localhost:11434/v1' }).headers, {});
});

test('input estimate covers actual system and user prompts after diff selection', () => {
  const options = { owner: 'example', repo: 'repo', base: 'v1', head: 'v2', language: 'zh-CN' };
  const data = { files: [{ filename: 'feature.js', patch: '+ 新内容' }], commits: [] };
  const full = buildChangelogPromptContext(data, options);
  const baseline = buildChangelogPromptContext(data, { ...options, commitsOnly: true, customPrompt: '精简' });
  for (const result of [full, baseline]) {
    assert.equal(result.stats.promptChars, result.systemPrompt.length + result.userPrompt.length);
    assert.equal(result.stats.estimatedTokens, Math.ceil(Buffer.byteLength(result.systemPrompt + result.userPrompt) / 4));
  }
  assert.match(full.userPrompt, /新内容/);
  assert.doesNotMatch(baseline.userPrompt, /新内容/);
});

test('cache validation binds both endpoints to full SHAs and separates paginated coverage', () => {
  const { compareRevision, readCachedRevision } = require('./github-ai-changelog.user.js');
  const base = 'b'.repeat(40);
  const head = 'd'.repeat(40);
  const response = { base_commit: { sha: base }, commits: [{ sha: 'a'.repeat(40) }, { sha: head }] };
  assert.equal(compareRevision('v1', 'main'), '');
  assert.equal(compareRevision(base.toUpperCase(), head), base + '...' + head);
  assert.equal(compareRevision('v1', 'main', response), compareRevision(base, head));
  assert.equal(compareRevision('v1', 'main', { ...response, commits: [{ sha: '1234567' }] }), '');
  assert.equal(compareRevision('v1', 'main', { base_commit: { sha: base }, commits: [], status: 'identical' }), base + '...' + base);
  assert.equal(compareRevision('v1', 'main', { base_commit: { sha: base }, commits: [], status: 'behind', merge_base_commit: { sha: head } }), base + '...' + head);
  const revision = base + '...' + head;
  assert.equal(readCachedRevision({ revision }), revision);
  for (const invalid of [undefined, [revision], 12, {}, base, base + '...abc', revision + '...extra']) {
    assert.equal(readCachedRevision({ revision: invalid }), '');
  }
  const args = ['acme', 'repo', 'v1', 'main', 'service', 'en', true];
  assert.notEqual(buildCacheKey(...args), buildCacheKey(...args, { allCommits: true }));
});

test('flow templates validate fixed node slots and serialize only normalized labels and predefined edges', () => {
  const { normalizeFlowDiagram, flowEdges, flowchartMermaid } = require('./github-ai-changelog.user.js');
  const samples = ['Read [v2] "settings"', 'literal `code` #quot; &amp; &#34;', 'C# & C++\nversion | 2'];
  const normalized = normalizeFlowDiagram({ kind: 'sequence', labels: samples });
  assert.deepEqual(normalized.labels, [samples[0], samples[1], 'C# & C++ version | 2']);
  assert.deepEqual(normalizeFlowDiagram(normalized), normalized);
  const special = normalizeFlowDiagram({ kind: 'sequence', labels: ['**title** or _title_', '$$fee$$ / $5', '&copy / %%{init}'] });
  assert.deepEqual(special.labels, ['**title** or _title_', '$$fee$$ / $5', '&copy / %%{init}']);
  const plain = { kind: 'sequence', labels: ['Read', 'Save', 'Finish'] };
  assert.deepEqual(flowchartMermaid(plain, 'en').split('\n'), [
    'flowchart TD', ...plain.labels.map((label, index) => `  n${index}["${label}"]`), '  n0 --> n1', '  n1 --> n2'
  ]);
  for (const [kind, count] of [['sequence', 3], ['beforeAfter', 4], ['decision', 4]]) {
    const labels = ['起点', 'end', '保存 😀', '关闭'].slice(0, count);
    for (const language of ['zh-CN', 'zh-TW', 'en']) {
      const source = flowchartMermaid({ kind, labels }, language);
      assert.equal(source.split('\n').length, 1 + count + flowEdges(kind, language).length);
      for (const edge of flowEdges(kind, language)) assert.ok(edge.from < count && edge.to < count);
    }
    assert.equal(flowchartMermaid({ kind, labels: labels.slice(1) }, 'en'), '');
  }
  for (const kind of ['unknown', 'toString', ['sequence']]) {
    assert.equal(normalizeFlowDiagram({ kind, labels: samples }), null);
  }
  for (const label of [undefined, 5, '', '   ', '\u200d', '\ud800', '\u0000', '\u202e', '🦋'.repeat(49)]) {
    assert.equal(normalizeFlowDiagram({ kind: 'sequence', labels: ['开始', label, '完成'] }), null);
  }
  assert.ok(normalizeFlowDiagram({kind:'sequence', labels:['开始','🦋'.repeat(48),'完成']}));
});

test('flow labels retain literal values in the report, cache and text-only Release', () => {
  const { compileChangelogReport, extractReleaseNotes, restoreCachedChangelog } = require('./github-ai-changelog.user.js');
  const sha = '3'.repeat(40);
  const context = { grounding: { language: 'en', validShas: [sha] } };
  const build = labels => {
    const entry = { detail: 'Updated workflow', commits: [sha], flow: { kind: 'sequence', labels } };
    return compileChangelogReport(parseAndValidateChangelog(JSON.stringify({ sections: { features: [entry] } }), context.grounding), context);
  };
  const labels = ['Set CACHE_DIR', 'Read C:\\data\\cache', 'Run `git`'];
  const report = build(labels);
  assert.deepEqual(report.flowDiagram.labels, labels);
  const restored = restoreCachedChangelog({
    markdown: report.markdown,
    stats: { commitLinks: report.commitLinks, flowDiagram: report.flowDiagram }
  });
  assert.deepEqual(restored, { markdown: report.markdown, flowDiagram: report.flowDiagram });
  const release = extractReleaseNotes(report.markdown, report.flowDiagram, false);
  const steps = text => parseMarkdownAst(text).find(block => block.type === 'paragraph'
    && block.children.some(token => token.text.includes(' → '))).children.filter(token => token.type === 'code').map(token => token.text);
  assert.deepEqual(steps(release), labels);
  assert.doesNotMatch(release, /flowchart TD/);
  const fallback = build(['Start', 'Read <tag> and `key`', 'Finish']);
  assert.equal(fallback.flowDiagram, null);
  assert.deepEqual(steps(fallback.markdown), ['Start', 'Read <tag> and `key`', 'Finish']);
  assert.doesNotMatch(fallback.markdown, /flowchart TD/);
});

test('a flow must cite a unique actual commit and a completed report admits at most one', () => {
  const flow = { kind: 'beforeAfter', labels: ['start', 'old step', 'new step', 'end'] };
  const valid = 'a111111' + '1'.repeat(33);
  const other = 'a111111' + '2'.repeat(33);
  const entry = commits => ({ detail: 'A documented process change', commits, flow });
  const parse = (items, validShas) => parseAndValidateChangelog(
    JSON.stringify({ summary: 'Summary', sections: { features: items } }), { validShas }
  ).sections.features;
  const actual = parse([entry(['a111111']), entry(['a111111' + '3'.repeat(33)]), entry([valid]), entry([other])], [valid, other]);
  assert.deepEqual(actual.map(row => Boolean(row.flow)), [false, false, true, false]);
  assert.deepEqual(actual[2].flow, flow);
  assert.deepEqual(actual.map(row => row.detail), Array(4).fill('A documented process change'));
  assert.equal(parse([entry(['a111111'])], [])[0].flow, undefined);
  assert.equal(parse([entry(['a111111'])], ['a111111'])[0].flow, undefined);
  assert.equal(parse([entry(['any text ' + valid])], [valid])[0].flow, undefined);
  for (const language of ['en', 'zh-CN', 'zh-TW']) {
    const { systemPrompt } = buildChangelogPromptContext({}, { language });
    for (const kind of ['sequence', 'decision', 'beforeAfter']) assert.ok(systemPrompt.includes(kind));
  }
});

test('the primary prompt example produces a cited flow in each language and input mode', () => {
  const { compileChangelogReport } = require('./github-ai-changelog.user.js');
  const sha = '431abc0' + '1'.repeat(33);
  const data = {
    commits: [{ sha, commit: { message: 'Validate input before saving, then notify the user' } }],
    files: [{ filename: 'save.js', patch: '+validate(); save(); notify();' }]
  };
  for (const language of ['zh-CN', 'zh-TW', 'en']) {
    for (const commitsOnly of [true, false]) {
      const context = buildChangelogPromptContext(data, { language, commitsOnly });
      const example = JSON.parse(extractJsonObjectText(context.systemPrompt));
      const candidates = Object.values(example.sections).flat().filter(entry => entry.flow);
      const mode = `${language}, commitsOnly=${commitsOnly}`;
      assert.equal(candidates.length, 1, mode);
      const [entry] = candidates;
      assert.ok(Array.isArray(entry.commits) && entry.commits.length > 0, mode);
      entry.commits = [sha.slice(0, 7)];
      const doc = parseAndValidateChangelog(JSON.stringify(example), context.grounding);
      const { flowDiagram } = compileChangelogReport(doc, context);
      assert.equal(flowDiagram?.citation.sha, sha, mode);
      assert.deepEqual(flowDiagram.labels, entry.flow.labels, mode);
      assert.match(context.userPrompt.trimEnd().split(/\n\s*\n/).at(-1), /\bflow\b/, mode);
    }
  }
});

test('flow diagnostics describe the actual disposition without exposing model text', () => {
  const { compileChangelogReport } = require('./github-ai-changelog.user.js');
  const sha = 'a'.repeat(40);
  const grounding = { validShas: [sha] };
  const privateText = 'private-model-text';
  const baseEntry = { detail: privateText, commits: [sha] };
  const labels = ['开始', privateText, '完成'];
  const flow = { kind: 'sequence', labels };
  const reportFor = (sections, extra = {}) => {
    const response = JSON.stringify({ summary: privateText, sections, ...extra });
    return compileChangelogReport(parseAndValidateChangelog(response, grounding), { grounding });
  };
  for (const [entry, expected] of [
    [baseEntry, /没有提供流程图字段/],
    [{ ...baseEntry, flow: { kind: privateText, labels } }, /流程类型无效/],
    [{ ...baseEntry, flow: { kind: 'beforeAfter', labels } }, /节点数量与流程类型不符/],
    [{ ...baseEntry, flow: { ...flow, labels: ['开始', ' ', privateText] } }, /节点标签须/],
    [{ ...baseEntry, flow, commits: ['bbbbbbb'] }, /缺少能唯一匹配本次对比的提交引用/],
    [{ ...baseEntry, flow: { ...flow, labels: ['开始', '<b>' + privateText, '完成'] } }, /已保留文字步骤/],
    [{ flow, commits: [sha] }, /缺少变更说明/]
  ]) {
    const report = reportFor({ features: [entry] });
    assert.equal(report.flowDiagram, null);
    assert.match(report.flowDiagnostic, expected);
    assert.ok(!report.flowDiagnostic.includes(privateText));
    assert.ok(!report.markdown.includes(report.flowDiagnostic));
  }
  assert.match(reportFor({ features: [baseEntry] }, { flow }).flowDiagnostic, /须放在具体变更条目内/);
  const invalid = { ...baseEntry, flow: { kind: '', labels }, commits: [] };
  const nested = reportFor([{ category: 'fixes', items: [invalid, invalid] }]);
  assert.match(nested.flowDiagnostic, /流程类型无效.*提交引用/);
  assert.equal(nested.flowDiagnostic.match(/流程类型无效/g).length, 1);
  const valid = reportFor({ features: [invalid, { ...baseEntry, flow }] });
  assert.ok(valid.flowDiagram);
  assert.match(valid.flowDiagnostic, /已生成/);
  const fallback = compileChangelogReport(parseAndValidateChangelog(privateText));
  assert.match(fallback.flowDiagnostic, /未能解析为结构化变更日志/);
  assert.ok(!fallback.flowDiagnostic.includes(privateText));
});

test('the final flow, Release text, citations and restored report agree on the same Markdown', () => {
  const { compileChangelogReport, extractReleaseNotes, linkReportCommits, restoreCachedChangelog } = require('./github-ai-changelog.user.js');
  const sha = '1'.repeat(40);
  const flow = { kind: 'beforeAfter', labels: ['选择范围', '重新获取', '使用预估', '完成报告'] };
  const entries = [
    { detail: '减少重复请求', commits: [sha], flow },
    { detail: '保留独立提交引用', commits: [sha] }
  ];
  const context = { grounding: { owner: 'repo', repo: 'sample', language: 'zh-CN', validShas: [sha] } };
  const doc = parseAndValidateChangelog(JSON.stringify({ summary: '新流程\r\n可复用快照', sections: { fixes: entries } }), context.grounding);
  const report = compileChangelogReport(doc, context);
  const diagrams = text => parseMarkdownAst(text).filter(block => block.type === 'codeblock' && block.lang === 'mermaid');
  const fullGraph = diagrams(report.markdown);
  assert.equal(fullGraph.length, 1);
  assert.equal(report.markdown.indexOf('```mermaid'), report.flowDiagram.offset);
  assert.match(report.markdown.slice(report.flowDiagram.offset), /^\x60{3}mermaid\nflowchart TD/);
  assert.equal(report.commitLinks.length, 2);
  const linked = linkReportCommits(report.markdown, report.commitLinks, 'repo/sample');
  assert.equal(linked.split('https://github.com/repo/sample/commit/' + sha).length - 1, 2);
  assert.deepEqual(diagrams(linked), fullGraph);
  const cached = restoreCachedChangelog({ markdown: report.markdown, stats: { flowDiagram: report.flowDiagram, commitLinks: report.commitLinks } });
  assert.deepEqual(cached, { markdown: report.markdown, flowDiagram: report.flowDiagram });
  assert.deepEqual(diagrams(extractReleaseNotes(cached.markdown, cached.flowDiagram)), fullGraph);
  const textOnly = extractReleaseNotes(cached.markdown, cached.flowDiagram, false);
  assert.deepEqual(diagrams(textOnly), []);
  assert.match(textOnly, /升级前.*重新获取.*升级后.*使用预估/);
  assert.match(textOnly, /保留独立提交引用/);
  assert.doesNotMatch(textOnly, /flowchart TD/);
  const missingEvidence = restoreCachedChangelog({ markdown: report.markdown, stats: { flowDiagram: report.flowDiagram } });
  assert.equal(missingEvidence.flowDiagram, null);
  assert.deepEqual(diagrams(missingEvidence.markdown), []);
  assert.deepEqual(diagrams(compileChangelogReport(doc, context, { isStreaming: true }).markdown), []);
});

test('old cache, corrupt flow metadata and ordinary model code stay readable without an active diagram', () => {
  const { compileChangelogReport, restoreCachedChangelog } = require('./github-ai-changelog.user.js');
  const example = ['```mermaid', 'flowchart TD', '  A --> B', '```'].join('\n');
  const markdown = '步骤说明\n\n' + example;
  for (const flowDiagram of [undefined, { kind: 'unknown', language: 'en', labels: [], offset: 6 },
    { kind: 'sequence', language: 'en', labels: ['A', 'B', 'C'], offset: markdown.indexOf('```') }]) {
    const restored = restoreCachedChangelog({ markdown, stats: { flowDiagram } });
    assert.equal(restored.flowDiagram, null);
    assert.match(restored.markdown, /步骤说明/);
    assert.equal(parseMarkdownAst(restored.markdown).find(block => block.type === 'codeblock').lang, 'text');
  }
  const fallback = parseAndValidateChangelog(example);
  const report = compileChangelogReport(fallback);
  assert.equal(report.flowDiagram, null);
  const literal = parseMarkdownAst(report.markdown).find(block => block.type === 'codeblock');
  assert.deepEqual(literal, { type: 'codeblock', lang: 'text', text: 'flowchart TD\n  A --> B' });
});

test('fallback and cached Markdown preserve inline code and nested examples while deactivating diagram blocks', () => {
  const { compileChangelogReport, restoreCachedChangelog } = require('./github-ai-changelog.user.js');
  const inline = 'The installer uses ```C:\\data\\cache``` and ```A&B``` by default.';
  const sample = ['~~~~markdown', '```mermaid', 'example contents', '```', '~~~~'].join('\n');
  const raw = [inline, '', sample, '', '> - ```mermaid', '>   diagram contents', '>   ```'].join('\n');
  const expected = raw.replace('> - ```mermaid', '> - ```text');
  const report = compileChangelogReport(parseAndValidateChangelog(raw));
  assert.equal(extractReleaseNotes(report.markdown), expected);
  assert.equal(restoreCachedChangelog({ markdown: raw }).markdown, expected);
  assert.equal(extractReleaseNotes(report.markdown, null, false), expected);
  const cases = [
    [['    ```mermaid', '    literal indented example', '    ```'], ['```mermaid', 'external diagram', '```']],
    [['  ~~~~md', '```mermaid', '  ~~~~'], ['```mermaid', 'external diagram', '```']],
    [['> ~~~~md', '>```mermaid', '> ~~~~'], ['>```mermaid', '> external diagram', '> ```']],
    [['- Example', '', '  ~~~~md', '   ```mermaid', '  ~~~~'], ['  ```mermaid', '  external diagram', '  ```']],
    [['> - ~~~~md', '>  ', '>   ```mermaid', '>   ~~~~'], ['```mermaid', 'external diagram', '```']]
  ];
  for (const [ordinary, diagram] of cases) {
    const original = [...ordinary, '', ...diagram].join('\n');
    const expectedLines = [...ordinary, '', diagram[0].replace('mermaid', 'text'), ...diagram.slice(1)];
    assert.equal(restoreCachedChangelog({ markdown: original }).markdown, expectedLines.join('\n'));
  }
  const indentBeforeFence = '    ```mermaid\n    literal source\n\n```text\nseparate block\n```';
  assert.deepEqual(parseMarkdownAst(indentBeforeFence), [
    { type: 'codeblock', lang: '', text: '```mermaid\nliteral source' },
    { type: 'codeblock', lang: 'text', text: 'separate block' }
  ]);
});

test('structured code examples retain their language and body in full and Release Markdown', () => {
  const { compileChangelogReport } = require('./github-ai-changelog.user.js');
  for (const language of ['json', 'javascript', 'diff', 'c++']) {
    const code = '{ "offline": true }';
    const example = ['~~~' + language, code, '~~~'].join('\n');
    const report = compileChangelogReport(parseAndValidateChangelog(JSON.stringify({
      summary: 'Configuration changed', sections: { fixes: [{ detail: 'Example:\n' + example }] }
    })));
    for (const markdown of [report.markdown, extractReleaseNotes(report.markdown)]) {
      assert.ok(markdown.includes(example), language);
      assert.deepEqual(parseMarkdownAst(markdown).filter(block => block.type === 'codeblock'), [{ type: 'codeblock', lang: language, text: code }]);
    }
  }
});

test('structured prose isolates code examples and raw HTML from the verified flow and later sections', () => {
  const { compileChangelogReport, extractReleaseNotes, flowchartMermaid } = require('./github-ai-changelog.user.js');
  const sha = 'a'.repeat(40);
  const context = { grounding: { owner: 'acme', repo: 'app', language: 'en', validShas: [sha] } };
  const flow = { kind: 'sequence', labels: ['Start', 'Save', 'Finish'] };
  const unclosed = 'Example\n```mermaid\nflowchart LR';
  const nested = 'Before\n~~~~text\n```mermaid\nnot a graph\n```\n~~~\n~~~~\nAfter';
  for (const field of ['summary', 'title', 'detail']) {
    for (const sample of [unclosed, nested, '~~~text\nunterminated', '<pre>unclosed', '<!-- unclosed']) {
      const entry = { title: 'Verified issue', detail: 'A complete change', commits: [sha], flow };
      const data = { summary: 'Summary', sections: { features: [entry], fixes: [{ detail: 'Later changes' }] } };
      (field === 'summary' ? data : entry)[field] = sample;
      const doc = parseAndValidateChangelog(JSON.stringify(data), context.grounding);
      const report = compileChangelogReport(doc, context);
      for (const markdown of [report.markdown, extractReleaseNotes(report.markdown, report.flowDiagram)]) {
        assert.doesNotMatch(markdown, /<pre>|<!--/);
        const blocks = parseMarkdownAst(markdown);
        const diagrams = blocks.filter(block => block.type === 'codeblock' && block.lang === 'mermaid');
        assert.deepEqual(diagrams.map(block => block.text), [flowchartMermaid(flow, 'en')]);
        assert.ok(blocks.some(block => block.type === 'ul' && JSON.stringify(block.items).includes('Later changes')));
      }
    }
  }
});
