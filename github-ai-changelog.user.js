// ==UserScript==
// @name         GitHub AI Changelog
// @namespace    https://github.com/zhaobozhen/github_commit_compare_script
// @version      0.4.0
// @description  在 GitHub 仓库页提供入口，对比任意两个 Commit 或 Tag 并通过自定义 AI 服务生成人类可读的变更日志
// @author       zhaobozhen
// @match        https://github.com/*
// @run-at       document-end
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @connect      api.github.com
// @connect      api.openai.com
// @connect      api.deepseek.com
// @connect      api.anthropic.com
// @connect      openrouter.ai
// @connect      generativelanguage.googleapis.com
// @connect      integrate.api.nvidia.com
// @connect      api.siliconflow.cn
// @connect      dashscope.aliyuncs.com
// @connect      ark.cn-beijing.volces.com
// @connect      open.bigmodel.cn
// @connect      api.moonshot.cn
// @connect      api.groq.com
// @connect      api.mistral.ai
// @connect      api.x.ai
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  const PREFS_STORE_NAME = 'githubAiChangelogPrefsV1';
  const CACHE_STORE_NAME = 'githubAiChangelogCacheV8';
  // V7 could rewrite literal paths and cache reports under the wrong language.
  const LEGACY_TEXT_CACHE_STORE_NAME = 'githubAiChangelogCacheV6';
  const MAX_CACHE_ENTRIES = 20;
  const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const DEFAULT_MAX_PATCH_CHARS = 36000;
  const TRIGGER_HOST_ID = 'gh-ai-changelog-trigger-host';
  const FLOATING_HOST_ID = 'gh-ai-changelog-floating-host';
  const DRAWER_HOST_ID = 'gh-ai-changelog-drawer-host';

  const NON_REPO_TOP_SEGMENTS = new Set([
    'about',
    'account',
    'advisories',
    'apps',
    'assets',
    'codespaces',
    'collections',
    'contact',
    'copilot',
    'customer-stories',
    'dashboard',
    'edu',
    'enterprise',
    'events',
    'explore',
    'features',
    'fluidicon.svg',
    'gist',
    'images',
    'import',
    'issues',
    'join',
    'login',
    'logout',
    'marketplace',
    'mobile',
    'new',
    'notifications',
    'organizations',
    'orgs',
    'packages',
    'password_reset',
    'pricing',
    'pulls',
    'readme',
    'resources',
    'search',
    'security',
    'sessions',
    'settings',
    'signup',
    'site',
    'solutions',
    'sponsors',
    'stars',
    'team',
    'topics',
    'trending',
    'users',
    'watching'
  ]);

  const NOISE_BASENAMES = new Set([
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lockb',
    'bun.lock',
    'cargo.lock',
    'podfile.lock',
    'gemfile.lock',
    'composer.lock',
    'poetry.lock',
    'uv.lock',
    'go.sum',
    'flake.lock',
    'mix.lock',
    'packages.lock.json',
    'pipfile.lock'
  ]);

  const NOISE_SUFFIXES = [
    '.min.js',
    '.min.css',
    '.js.map',
    '.css.map',
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.ico',
    '.woff',
    '.woff2',
    '.ttf',
    '.eot',
    '.otf',
    '.pdf',
    '.zip',
    '.tar',
    '.gz',
    '.jar',
    '.apk',
    '.ipa',
    '.exe',
    '.dll',
    '.so',
    '.dylib',
    '.wasm',
    '.mp4',
    '.mp3',
    '.wav',
    '.mov'
  ];

  const CHANGELOG_SECTION_ORDER = [
    'breaking',
    'features',
    'fixes',
    'performance',
    'refactoring',
    'chore'
  ];

  const CHANGELOG_SECTION_LABELS = {
    'zh-CN': {
      breaking: '破坏性变更（Breaking Changes）',
      features: '新增功能（Features）',
      fixes: '问题修复（Bug Fixes）',
      performance: '性能优化（Performance）',
      refactoring: '重构与代码整理（Refactoring）',
      chore: '文档、构建与依赖（Docs & Chore）'
    },
    'zh-TW': {
      breaking: '破壞性變更（Breaking Changes）',
      features: '新增功能（Features）',
      fixes: '問題修復（Bug Fixes）',
      performance: '效能優化（Performance）',
      refactoring: '重構與程式碼整理（Refactoring）',
      chore: '文件、建置與相依性（Docs & Chore）'
    },
    en: {
      breaking: 'Breaking Changes',
      features: 'Features',
      fixes: 'Bug Fixes',
      performance: 'Performance',
      refactoring: 'Refactoring',
      chore: 'Docs & Chore'
    }
  };

  const SECTION_KEY_ALIASES = {
    breaking: 'breaking',
    breakingchange: 'breaking',
    breakingchanges: 'breaking',
    incompatible: 'breaking',
    破坏性变更: 'breaking',
    重大变更: 'breaking',
    破坏性: 'breaking',
    不兼容: 'breaking',
    feature: 'features',
    features: 'features',
    feat: 'features',
    newfeature: 'features',
    newfeatures: 'features',
    enhancement: 'features',
    enhancements: 'features',
    新增功能: 'features',
    新功能: 'features',
    功能: 'features',
    特性: 'features',
    新增: 'features',
    新特性: 'features',
    功能更新: 'features',
    fix: 'fixes',
    fixes: 'fixes',
    bugfix: 'fixes',
    bugfixes: 'fixes',
    bug: 'fixes',
    bugs: 'fixes',
    hotfix: 'fixes',
    问题修复: 'fixes',
    修复: 'fixes',
    缺陷修复: 'fixes',
    缺陷: 'fixes',
    bug修复: 'fixes',
    perf: 'performance',
    performance: 'performance',
    optimization: 'performance',
    optimizations: 'performance',
    speed: 'performance',
    性能优化: 'performance',
    性能: 'performance',
    优化: 'performance',
    refactor: 'refactoring',
    refactoring: 'refactoring',
    cleanup: 'refactoring',
    codecleanup: 'refactoring',
    重构: 'refactoring',
    重构与代码整理: 'refactoring',
    整理: 'refactoring',
    代码重构: 'refactoring',
    chore: 'chore',
    chores: 'chore',
    docs: 'chore',
    doc: 'chore',
    documentation: 'chore',
    build: 'chore',
    ci: 'chore',
    deps: 'chore',
    dependencies: 'chore',
    dependency: 'chore',
    tool: 'chore',
    tools: 'chore',
    docschore: 'chore',
    other: 'chore',
    misc: 'chore',
    文档: 'chore',
    构建: 'chore',
    依赖: 'chore',
    其他: 'chore',
    杂项: 'chore',
    文档构建与依赖: 'chore',
    文档与构建: 'chore'
  };

  const PROVIDER_PRESETS = {
    openrouterFree: {
      name: 'OpenRouter (Free)',
      type: 'openai',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      model: 'openrouter/free',
      hint: '免费层预设：在 openrouter.ai 免费创建 API Key 后填入即可使用。'
    },
    gemini: {
      name: 'Google Gemini',
      type: 'openai',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: 'gemini-3.8-flash',
      hint: '免费层预设：在 aistudio.google.com 免费获取 Gemini API Key 后填入。'
    },
    groq: {
      name: 'Groq',
      type: 'openai',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'llama-3.3-70b-versatile',
      hint: '免费层预设：在 console.groq.com 免费注册并创建 API Key 后填入。'
    },
    siliconflowFree: {
      name: '硅基流动 (Free)',
      type: 'openai',
      endpoint: 'https://api.siliconflow.cn/v1/chat/completions',
      model: 'Qwen/Qwen2.5-7B-Instruct',
      hint: '免费层预设：在 siliconflow.cn 创建 API Key 后可使用免费模型（如 Qwen/Qwen2.5-7B-Instruct）。'
    },
    openai: {
      name: 'OpenAI',
      type: 'openai',
      endpoint: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini'
    },
    deepseek: {
      name: 'DeepSeek',
      type: 'openai',
      endpoint: 'https://api.deepseek.com/v1/chat/completions',
      model: 'deepseek-chat'
    },
    anthropic: {
      name: 'Anthropic Claude',
      type: 'anthropic',
      endpoint: 'https://api.anthropic.com/v1/messages',
      model: 'claude-sonnet-4-5'
    },
    ollama: {
      name: 'Ollama (Local)',
      type: 'openai',
      endpoint: 'http://localhost:11434/v1/chat/completions',
      model: 'qwen2.5-coder:14b',
      hint: '本地运行无需 API Key，需先在本机启动 Ollama 服务。'
    }
  };

  function safeDecodeURIComponent(value) {
    try {
      return decodeURIComponent(value);
    } catch (_err) {
      return value;
    }
  }

  function parseGitHubRepoUrl(urlString, options = {}) {
    let parsed;
    try {
      parsed = new URL(urlString, 'https://github.com');
    } catch (_err) {
      return null;
    }

    if (parsed.hostname !== 'github.com') {
      return null;
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) {
      return null;
    }

    const owner = safeDecodeURIComponent(segments[0]);
    const repo = safeDecodeURIComponent(segments[1]);
    const slugPattern = /^[A-Za-z0-9._-]+$/;

    if (NON_REPO_TOP_SEGMENTS.has(owner.toLowerCase())) {
      return null;
    }
    if (!slugPattern.test(owner) || !slugPattern.test(repo) || owner.startsWith('.')) {
      return null;
    }
    if (options.isNotFoundPage) {
      return null;
    }

    let compareBase = '';
    let compareHead = '';
    if (segments[2] === 'compare' && segments.length >= 4) {
      const rawCompareSpec = segments.slice(3).join('/');
      const dotSeparator = rawCompareSpec.includes('...') ? '...' : rawCompareSpec.includes('..') ? '..' : null;
      if (dotSeparator) {
        const sepIndex = rawCompareSpec.indexOf(dotSeparator);
        compareBase = safeDecodeURIComponent(rawCompareSpec.slice(0, sepIndex));
        compareHead = safeDecodeURIComponent(rawCompareSpec.slice(sepIndex + dotSeparator.length));
      } else {
        compareHead = safeDecodeURIComponent(rawCompareSpec);
      }
    }

    // GitHub also links directly to a commit from a pull request's Commits tab.
    const commitDetail = segments.length === 4 && segments[2] === 'commit';
    const pullCommitDetail = segments.length === 6 && segments[2] === 'pull'
      && /^[1-9]\d*$/.test(segments[3]) && ['changes', 'commits'].includes(segments[4]);
    const commitSha = (commitDetail || pullCommitDetail) && segments.at(-1);
    return {
      owner,
      repo,
      repoFullName: `${owner}/${repo}`,
      compareBase,
      compareHead,
      ...(/^[a-f0-9]{7,40}$/i.test(commitSha || '') ? { commitSha: commitSha.toLowerCase() } : {})
    };
  }

  function buildCompareApiUrl(owner, repo, base, head) {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    const encBase = encodeURIComponent(base.trim());
    const encHead = encodeURIComponent(head.trim());
    return `https://api.github.com/repos/${encOwner}/${encRepo}/compare/${encBase}...${encHead}`;
  }

  async function loadSingleCommitComparison(owner, repo, sha, requestPage) {
    if (typeof sha !== 'string' || !/^[a-f0-9]{7,40}$/i.test(sha)) {
      throw new Error('当前提交的 SHA 无效。');
    }
    const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`;
    const fullSha = /^[a-f0-9]{40}$/i;
    const files = [];
    const filenames = new Set();
    let head = sha.toLowerCase();
    let commit;
    let parents;
    for (let page = 1; ; page++) {
      // Only the presence of rel=next matters. Build the authenticated URL locally and pin the full SHA.
      const url = `${endpoint}/${head}?per_page=100` + (page > 1 ? `&page=${page}` : '');
      const response = await requestPage(url);
      if (response.status !== 200) {
        throw new Error(formatGitHubError(response.status, response.responseText, response.responseHeaders));
      }
      const data = JSON.parse(response.responseText);
      if (typeof data?.sha !== 'string' || !fullSha.test(data.sha)
        || !data.sha.toLowerCase().startsWith(head) || !Array.isArray(data.files)) {
        throw new Error('GitHub 返回的文件清单与当前提交不匹配。');
      }
      if (page === 1) {
        if (typeof data.commit?.message !== 'string' || !Array.isArray(data.parents)
          || !data.parents.every(parent => typeof parent?.sha === 'string' && fullSha.test(parent.sha))) {
          throw new Error('GitHub 返回的提交说明或父提交信息无效。');
        }
        head = data.sha.toLowerCase();
        commit = data.commit;
        parents = data.parents;
      }
      for (const file of data.files) {
        if (typeof file?.filename !== 'string' || !file.filename || filenames.has(file.filename)) {
          throw new Error('GitHub 返回了无效或重复的提交文件。');
        }
        filenames.add(file.filename);
        files.push(file);
      }
      if (files.length > 3000) throw new Error('GitHub 返回的文件数量超过提交接口上限。');
      if (files.length === 3000 || !/^link:[^\r\n]*;\s*rel="next"/im.test(response.responseHeaders || '')) break;
      if (!data.files.length || page >= 30) throw new Error('GitHub 提交文件分页不完整，请重试。');
    }
    const base = parents[0]?.sha.toLowerCase() || '空树';
    return {
      base,
      head,
      compareData: {
        singleCommit: true,
        parentCount: parents.length,
        ...(parents.length ? { base_commit: { sha: base } } : {}),
        total_commits: 1,
        commits: [{ sha: head, commit }],
        files,
        filesTruncated: files.length === 3000
      }
    };
  }

  async function completeCompareCommits(compareData, pinnedCompareUrl, requestPage, onProgress) {
    const total = compareData?.total_commits;
    if (!Number.isSafeInteger(total) || !Array.isArray(compareData.commits) || compareData.commits.length > total) {
      throw new Error('GitHub 返回的对比提交数量无效，请重新获取对比范围。');
    }
    if (compareData.commits.length === total) return compareData;

    const commitsBySha = new Map();
    const pageUrl = new URL(pinnedCompareUrl);
    const pageSize = 100;
    pageUrl.searchParams.set('per_page', String(pageSize));
    // The unpaginated list may omit early commits, so rebuild in page order from page 1.
    for (let page = 1; commitsBySha.size < total; page += 1) {
      pageUrl.searchParams.set('page', String(page));
      const result = await requestPage(pageUrl.href);
      const rows = result?.commits;
      if (!Array.isArray(rows) || rows.length > pageSize || result.total_commits !== total) {
        throw new Error('GitHub 提交分页与原对比范围不一致，请重新获取对比范围。');
      }
      const previousCount = commitsBySha.size;
      for (const entry of rows) {
        if (typeof entry?.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(entry.sha)) {
          throw new Error('GitHub 提交分页缺少有效的完整 SHA，请重新获取对比范围。');
        }
        commitsBySha.set(entry.sha.toLowerCase(), entry);
      }
      const count = commitsBySha.size;
      if (count > total || count === previousCount || (rows.length < pageSize && count < total)) {
        throw new Error(`GitHub 提交分页覆盖异常（${count} / ${total}），请重试或缩小对比范围。`);
      }
      onProgress?.(count, total);
    }
    if (!compareData.commits.every(entry => commitsBySha.has(String(entry?.sha).toLowerCase()))) {
      throw new Error('GitHub 分页缺少原对比中的提交，请重新获取对比范围。');
    }
    return { ...compareData, commits: Array.from(commitsBySha.values()) };
  }

  function buildLatestReleaseApiUrl(owner, repo) {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    return `https://api.github.com/repos/${encOwner}/${encRepo}/releases/latest`;
  }

  async function resolveReleaseRange(owner, repo, request) {
    const repoUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const [metadata, release] = await Promise.all([
      request(repoUrl),
      request(buildLatestReleaseApiUrl(owner, repo))
    ]);
    function readJson(response) {
      if (response.status !== 200) {
        throw new Error(formatGitHubError(response.status, response.responseText, response.responseHeaders));
      }
      return JSON.parse(response.responseText);
    }
    const head = readJson(metadata)?.default_branch;
    if (typeof head !== 'string' || !head.trim()) {
      throw new Error('无法读取仓库默认分支，请手动选择 Head。');
    }
    const fallback = release.status === 404;
    const base = fallback
      ? readJson(await request(`${repoUrl}/tags?per_page=1`))?.[0]?.name
      : readJson(release)?.tag_name;
    if (typeof base !== 'string' || !base.trim()) {
      throw new Error(fallback ? '仓库没有可用的 Release 或 Tag，请手动选择 Base。' : '无法读取正式版的 Tag，请手动选择 Base。');
    }
    return { base, head, fallback };
  }

  function buildRefsApiUrls(owner, repo) {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    return {
      tagsUrl: `https://api.github.com/repos/${encOwner}/${encRepo}/tags?per_page=100`,
      branchesUrl: `https://api.github.com/repos/${encOwner}/${encRepo}/branches?per_page=40`
    };
  }

  function buildWebRefsUrls(owner, repo) {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    return {
      tagsUrl: `https://github.com/${encOwner}/${encRepo}/refs?type=tag`,
      branchesUrl: `https://github.com/${encOwner}/${encRepo}/refs?type=branch`
    };
  }

  function parseGitHubRefsPayload(rawText) {
    try {
      const parsed = JSON.parse(rawText || '');
      if (parsed && Array.isArray(parsed.refs)) {
        return parsed.refs.filter((name) => typeof name === 'string' && name.length > 0);
      }
      if (Array.isArray(parsed)) {
        return parsed
          .map((entry) => (entry && typeof entry.name === 'string' ? entry.name : ''))
          .filter(Boolean);
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  async function loadRepoRefLists(previous, forceRefresh, loadKind) {
    const next = { ...previous, errors: { ...previous?.errors } };
    const retryFailed = Object.keys(next.errors).length > 0;
    await Promise.all(['tags', 'branches'].map(async (kind) => {
      if (Array.isArray(next[kind]) && !next.errors[kind] && (!forceRefresh || retryFailed)) return;
      try {
        next[kind] = await loadKind(kind);
        delete next.errors[kind];
      } catch (error) {
        next.errors[kind] = error.message || '请求失败';
      }
    }));
    return next;
  }

  function initialRepoRange(repo, saved) {
    if (repo.compareBase || repo.compareHead) {
      return { base: repo.compareBase || '', head: repo.compareHead || '' };
    }
    if (typeof saved?.base === 'string' && saved.base && typeof saved.head === 'string' && saved.head) {
      return { base: saved.base, head: saved.head };
    }
    return { base: '', head: '' };
  }

  function reportMatchesRange(report, repoFullName, base, head) {
    return Boolean(report && repoFullName
      && report.repoFullName.toLowerCase() === repoFullName.toLowerCase()
      && report.base === base.trim() && report.head === head.trim());
  }

  function reportRangeWarning(report, repoFullName, base, head, singleCommit = false) {
    if (!report) return '';
    if (!reportMatchesRange(report, repoFullName, base, head)) {
      return `当前显示的是 ${report.repoFullName}（${report.base} → ${report.head}）的报告。请为所选范围生成日志后再复制 Release 正文。`;
    }
    if (Boolean(report.singleCommit) !== Boolean(singleCommit)) {
      return '当前报告的分析方式与所选范围不同，请重新生成后再复制 Release 正文。';
    }
    if (!report.revision || !report.latestRevision || report.revision === report.latestRevision) return '';
    const latest = report.latestRevision.split('...');
    const changes = [];
    for (const [index, sha] of report.revision.split('...').entries()) {
      if (sha === latest[index]) continue;
      const length = sha.slice(0, 7) === latest[index].slice(0, 7) ? 40 : 7;
      changes.push(`${index === 0 ? report.base : report.head} 已从 ${sha.slice(0, length)} 更新到 ${latest[index].slice(0, length)}`);
    }
    return `${changes.join('；')}。当前显示旧报告，请重新生成后再复制 Release 正文。`;
  }

  function isNoiseFile(filename) {
    if (!filename || typeof filename !== 'string') {
      return false;
    }
    const normalized = filename.trim().toLowerCase();
    const lastSlash = normalized.lastIndexOf('/');
    const basename = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
    if (NOISE_BASENAMES.has(basename)) {
      return true;
    }
    return NOISE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
  }

  function detectBrowserLanguage(overrideLocale) {
    if (typeof overrideLocale === 'string' && overrideLocale.trim()) {
      return overrideLocale.trim();
    }
    if (typeof navigator !== 'undefined') {
      const navLang = navigator.language || (Array.isArray(navigator.languages) && navigator.languages[0]) || '';
      if (typeof navLang === 'string' && navLang.trim()) {
        return navLang.trim();
      }
    }
    return 'en';
  }

  function resolveOutputLanguage(languageSetting = 'auto', browserLangOverride = '') {
    if (languageSetting === 'zh-CN') {
      return {
        setting: 'zh-CN',
        templateLocale: 'zh-CN',
        localeCode: 'zh-CN',
        aiLanguageName: 'Simplified Chinese (简体中文)'
      };
    }
    if (languageSetting === 'zh-TW') {
      return {
        setting: 'zh-TW',
        templateLocale: 'zh-TW',
        localeCode: 'zh-TW',
        aiLanguageName: 'Traditional Chinese (繁體中文)'
      };
    }
    if (languageSetting === 'en') {
      return {
        setting: 'en',
        templateLocale: 'en',
        localeCode: 'en',
        aiLanguageName: 'English'
      };
    }

    const rawBrowser = detectBrowserLanguage(browserLangOverride);
    const lower = rawBrowser.toLowerCase();
    if (/^zh(?:[-_](?:tw|hk|mo|hant))\b/.test(lower)) {
      return {
        setting: 'auto',
        templateLocale: 'zh-TW',
        localeCode: rawBrowser,
        aiLanguageName: 'Traditional Chinese (繁體中文)'
      };
    }
    if (/^zh\b/.test(lower)) {
      return {
        setting: 'auto',
        templateLocale: 'zh-CN',
        localeCode: rawBrowser,
        aiLanguageName: 'Simplified Chinese (简体中文)'
      };
    }
    if (/^en\b/.test(lower)) {
      return {
        setting: 'auto',
        templateLocale: 'en',
        localeCode: rawBrowser,
        aiLanguageName: 'English'
      };
    }
    return {
      setting: 'auto',
      templateLocale: 'en',
      localeCode: rawBrowser,
      aiLanguageName: rawBrowser
    };
  }

  function fileDiffPriority(filename) {
    const lower = String(filename || '').trim().toLowerCase();
    if (/(?:^|\/)(?:test|tests|__tests__|spec|specs|fixtures?|__snapshots__)(?:\/|$)|\.(?:test|spec)\.[^.]+$/i.test(lower)) {
      return 2;
    }
    if (/(?:^|\/)(?:docs?|\.github)(?:\/|$)|\.(?:md|mdx|txt|yml|yaml|toml|properties)$/i.test(lower) || /gradle|package\.json$/i.test(lower)) {
      return 1;
    }
    return 0;
  }

  function compactPatchText(patch) {
    return String(patch || '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n \n(?: \n)+/g, '\n \n');
  }

  function buildChangelogPromptContext(compareData, options = {}) {
    const owner = options.owner || '';
    const repo = options.repo || '';
    const base = options.base || '';
    const head = options.head || '';
    const resolvedLanguage = resolveOutputLanguage(options.language || 'auto', options.browserLanguage);
    const language = resolvedLanguage.templateLocale;
    const customPrompt = (options.customPrompt || '').trim();
    const commitsOnly = Boolean(options.commitsOnly);
    const maxPatchChars = Number.isFinite(Number(options.maxPatchChars)) && Number(options.maxPatchChars) > 0
      ? Math.floor(Number(options.maxPatchChars))
      : DEFAULT_MAX_PATCH_CHARS;

    const commits = Array.isArray(compareData && compareData.commits) ? compareData.commits : [];
    const files = Array.isArray(compareData && compareData.files) ? compareData.files : [];
    const totalCommits = Number.isFinite(compareData && compareData.total_commits)
      ? compareData.total_commits
      : commits.length;

    const commitsTruncated = totalCommits > commits.length;
    const singleCommit = compareData?.singleCommit === true;
    const filesTruncated = singleCommit ? compareData.filesTruncated : files.length >= 300;

    let totalAdditions = 0;
    let totalDeletions = 0;
    for (const fileItem of files) {
      totalAdditions += Number(fileItem.additions || 0);
      totalDeletions += Number(fileItem.deletions || 0);
    }

    const commitLines = commits.map((commitEntry) => {
      const sha = String(commitEntry.sha || '').slice(0, 7) || 'unknown';
      const rawMessage = String((commitEntry.commit && commitEntry.commit.message) || '').trim();
      const lines = rawMessage.split(/\r?\n/);
      const subject = lines[0] || '(no message)';
      if (commitsOnly && lines.length > 1) {
        const bodyLines = lines
          .slice(1)
          .filter((line) => !/^(?:Signed-off-by|Co-authored-by|Reviewed-by|Acked-by|Change-Id):/i.test(line.trim()));
        const bodyPreview = bodyLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 160);
        if (bodyPreview) {
          return `- ${sha} ${subject} — ${bodyPreview}`;
        }
      }
      return `- ${sha} ${subject}`;
    });

    const filteredNoiseFiles = [];
    const noPatchFiles = [];
    const patchCandidates = [];
    const fileMetaByName = new Map();

    for (const fileItem of files) {
      const filename = String(fileItem.filename || '');
      const status = String(fileItem.status || 'modified');
      const additions = Number(fileItem.additions || 0);
      const deletions = Number(fileItem.deletions || 0);
      const noise = isNoiseFile(filename);
      const hasPatch = typeof fileItem.patch === 'string' && fileItem.patch.length > 0;

      if (noise) {
        filteredNoiseFiles.push(filename);
      } else if (!hasPatch) {
        noPatchFiles.push(filename);
        const renameSuffix = fileItem.previous_filename ? ` <- ${fileItem.previous_filename}` : '';
        fileMetaByName.set(filename, `- [${status}] ${filename}${renameSuffix} (+${additions}/-${deletions})`);
      } else if (!commitsOnly) {
        const compactedPatch = compactPatchText(fileItem.patch);
        patchCandidates.push({
          filename,
          status,
          additions,
          deletions,
          priority: fileDiffPriority(filename),
          patch: compactedPatch
        });
      } else {
        const renameSuffix = fileItem.previous_filename ? ` <- ${fileItem.previous_filename}` : '';
        fileMetaByName.set(filename, `- [${status}] ${filename}${renameSuffix} (+${additions}/-${deletions})`);
      }
    }

    const includedPatches = [];
    const omittedPatchFiles = [];
    let usedPatchChars = 0;

    if (!commitsOnly && patchCandidates.length > 0) {
      // Allocate diff budget to source files first, then shorter patches within each priority tier.
      const sorted = [...patchCandidates].sort(
        (left, right) => (left.priority - right.priority) || (left.patch.length - right.patch.length)
      );
      let remainingBudget = maxPatchChars;
      for (let index = 0; index < sorted.length; index += 1) {
        const candidate = sorted[index];
        const remainingCount = sorted.length - index;
        if (remainingBudget < 200) {
          omittedPatchFiles.push(candidate.filename);
          fileMetaByName.set(
            candidate.filename,
            `- [${candidate.status}] ${candidate.filename} (+${candidate.additions}/-${candidate.deletions})`
          );
          continue;
        }
        const fairShare = Math.max(1800, Math.floor(remainingBudget / remainingCount));
        const limit = Math.min(remainingBudget, fairShare);
        let snippet = candidate.patch;
        let truncatedPatch = false;
        if (snippet.length > limit) {
          snippet = `${snippet.slice(0, limit)}\n... [diff truncated at ${limit} chars]`;
          truncatedPatch = true;
        }
        usedPatchChars += snippet.length;
        remainingBudget = Math.max(0, remainingBudget - snippet.length);
        includedPatches.push({
          filename: candidate.filename,
          status: candidate.status,
          truncated: truncatedPatch,
          patch: snippet
        });
      }
    }

    let systemLines;
    if (resolvedLanguage.templateLocale === 'zh-CN') {
      systemLines = [
        '你是资深发布经理。依据提供的提交与 Diff 生成面向用户的【简体中文】变更日志。',
        '语言约束：summary、title、detail 必须全部使用【简体中文】，即使原始提交为英文也须意译为自然中文。',
        '仅输出单个合法 JSON 对象（禁用 Markdown 围栏与多余文字），Schema：'
          + '{"summary":"用 2 到 3 句简体中文概括本次核心变更","sections":{"breaking":[],"features":[{"title":"简短标题(<=12字)","detail":"1句说明行为变化与影响","commits":["abc1234"],"flow":{"kind":"sequence","labels":["触发条件","执行步骤","结果"]}}],"fixes":[],"performance":[],"refactoring":[],"chore":[]}}',
        '归类与质量：1) sections 严禁全部留空！根据提交说明和已提供的 Diff 提取 1 到 5 条变更（通常放入 features、fixes 或 chore）；2) 将关联提交合并为一条主题变更，禁止逐条复读 commit；3) 仅保留真实改变行为/构建的内容，忽略纯格式化/无意义琐碎改动；4) 禁止罗列类名、符号名、文件路径、Markdown 标题或统计信息；5) commits 仅引用输入中的真实短 SHA，严禁编造。'
      ];
    } else if (resolvedLanguage.templateLocale === 'zh-TW') {
      systemLines = [
        '你是資深發布經理。依據提供的提交與 Diff 產生面向使用者的【繁體中文】變更日誌。',
        '語言約束：summary、title、detail 必須全部使用【繁體中文】，即使原始提交為英文也須意譯為自然中文。',
        '僅輸出單個合法 JSON 物件（禁用 Markdown 圍欄與多餘文字），Schema：'
          + '{"summary":"用 2 到 3 句繁體中文概括本次核心變更","sections":{"breaking":[],"features":[{"title":"簡短標題(<=12字)","detail":"1句說明行為變化與影響","commits":["abc1234"],"flow":{"kind":"sequence","labels":["觸發條件","執行步驟","結果"]}}],"fixes":[],"performance":[],"refactoring":[],"chore":[]}}',
        '歸類與品質：1) sections 嚴禁全部留空！依據提交說明與已提供的 Diff 提取 1 到 5 條變更（通常放入 features、fixes 或 chore）；2) 將關聯提交合併為一條主題變更，禁止逐條複讀 commit；3) 僅保留真實改變行為/建置的內容，忽略無意義瑣碎改動；4) 禁止羅列類別名、符號名、檔案路徑、Markdown 標題或統計資訊；5) commits 僅引用輸入中的真實短 SHA，嚴禁編造。'
      ];
    } else {
      systemLines = [
        `Release changelog generator. Summarize the GitHub compare data strictly in ${resolvedLanguage.aiLanguageName}.`,
        `Return ONLY one valid JSON object (no code fences or prose): {"summary":"2-3 concise sentences","sections":{"breaking":[],"features":[{"title":"Short title","detail":"1 sentence on behavior and impact","commits":["abc1234"],"flow":{"kind":"sequence","labels":["Trigger","Action","Outcome"]}}],"fixes":[],"performance":[],"refactoring":[],"chore":[]}}`,
        `Rules: 1) Do NOT leave all sections empty; extract 1-5 concrete changes from the commit messages and any supplied diffs. 2) Merge related commits into cohesive entries instead of parroting raw commit subjects. 3) Cite only real short SHAs from Commits; never invent changes. 4) Do NOT list class names, symbol names, file paths, headings, or stats. 5) Translate all text into natural ${resolvedLanguage.aiLanguageName}.`
      ];
    }
    if (resolvedLanguage.templateLocale === 'zh-CN') {
      systemLines.push('挑选条目时，先找明确改变步骤顺序、升级前后路径或判断分支的提交。若有，选证据最完整的一项，在该条目内填写 flow 和对应的真实短 SHA。仅有提交摘要时也按此规则判断。sequence 填 3 个依次发生的步骤；beforeAfter 填起点、旧步骤、新步骤、终点；decision 填起点、判断、是的结果、否的结果。每个节点及其连接都须有输入依据；用实际行为替换示例标签，每个标签不超过 48 字，detail 独立说明变化。全篇最多一张图；没有完整证据则省略 flow。');
    } else if (resolvedLanguage.templateLocale === 'zh-TW') {
      systemLines.push('挑選條目時，先找明確改變步驟順序、升級前後路徑或判斷分支的提交。若有，選證據最完整的一項，在該條目內填寫 flow 和對應的真實短 SHA。僅有提交摘要時也依此規則判斷。sequence 填 3 個依序發生的步驟；beforeAfter 填起點、舊步驟、新步驟、終點；decision 填起點、判斷、是的結果、否的結果。每個節點及其連線都須有輸入依據；以實際行為替換範例標籤，每個標籤不超過 48 字，detail 須獨立說明變化。整篇最多一張圖；沒有完整依據則省略 flow。');
    } else {
      systemLines.push('When selecting entries, look for changes to a sequence, an upgrade path or a decision. If present, include the best-supported one with flow and the real short commit SHAs on that entry. Commit messages alone can supply this evidence. For sequence give three ordered steps. For beforeAfter give start, old step, new step, end. For decision give start, question, yes outcome, no outcome. Ground every node and connection in the input. Replace the sample labels with actual behavior in the output language, at most 48 characters each. Explain the change independently in detail. Include at most one flow and omit it if no complete path is supported.');
    }
    if (customPrompt) {
      systemLines.push(`Extra instruction: ${customPrompt}`);
    }

    const boundaryNotes = [];
    if (singleCommit) {
      const baseline = compareData.parentCount === 0 ? 'the empty tree (initial commit)'
        : compareData.parentCount > 1 ? 'its first parent (merge commit)' : 'its parent';
      boundaryNotes.push(`Analyze only the selected commit relative to ${baseline}. Cite the selected commit.`);
    }
    if (commitsTruncated) {
      boundaryNotes.push(`Commits capped by API: ${commits.length}/${totalCommits}`);
    }
    if (filesTruncated) {
      boundaryNotes.push(`Files capped by API: ${files.length}`);
    }
    if (commitsOnly) {
      boundaryNotes.push('Commits-only mode (diffs omitted)');
    } else if (omittedPatchFiles.length > 0 || includedPatches.some((item) => item.truncated)) {
      boundaryNotes.push(`Diff budget: ${includedPatches.filter((item) => item.truncated).length} truncated, ${omittedPatchFiles.length} omitted`);
    }

    const summaryHeader = `Repo: ${owner}/${repo} | ${base}...${head} | Commits: ${commits.length}/${totalCommits} | Files: ${files.length} (+${totalAdditions}/-${totalDeletions})${filteredNoiseFiles.length ? ` | Filtered noise: ${filteredNoiseFiles.length}` : ''}`;
    const userSections = [
      boundaryNotes.length > 0 ? `${summaryHeader}\nBoundaries: ${boundaryNotes.join('; ')}` : summaryHeader
    ];

    userSections.push(`Commits (${commitLines.length}):\n${commitLines.length ? commitLines.join('\n') : '(none)'}`);

    const unpatchedLines = [...fileMetaByName.values()];
    if (unpatchedLines.length > 0) {
      const previewLines = unpatchedLines.slice(0, 40);
      const overflowNote = unpatchedLines.length > 40 ? `\n- ... (+${unpatchedLines.length - 40} more files)` : '';
      userSections.push(`Other Changed Files (${unpatchedLines.length}):\n${previewLines.join('\n')}${overflowNote}`);
    }

    if (includedPatches.length > 0) {
      const diffBlocks = includedPatches.map((item) => `### ${item.filename} [${item.status}]${item.truncated ? ' (truncated)' : ''}\n${item.patch}`);
      userSections.push(`Diffs (${includedPatches.length}, ${usedPatchChars} chars):\n${diffBlocks.join('\n\n')}`);
    }

    if (resolvedLanguage.templateLocale === 'zh-CN') {
      userSections.push('最终输出提醒：仅返回合法 JSON，sections 严禁全部留空。summary、title、detail 和节点标签必须全部使用简体中文，不要在变更描述中罗列类名或文件路径。检查有证据的流程变化是否已在对应条目填入 flow 和 commits；证据不足则只写文字。');
    } else if (resolvedLanguage.templateLocale === 'zh-TW') {
      userSections.push('最終輸出提醒：僅回傳合法 JSON，sections 嚴禁全部留空。summary、title、detail 和節點標籤必須全部使用繁體中文，不要在變更描述中羅列類別名稱或檔案路徑。檢查有依據的流程變化是否已在對應條目填入 flow 和 commits；依據不足則只寫文字。');
    } else {
      userSections.push(`FINAL OUTPUT REMINDER: Return only valid JSON. Do not leave all sections empty. Write summary, title, detail and node labels strictly in ${resolvedLanguage.aiLanguageName}, and do not list class names or file paths. Check that a supported workflow change has flow and commits on the same entry. Omit flow if the steps lack evidence.`);
    }

    const systemPrompt = systemLines.join('\n\n');
    const userPrompt = userSections.join('\n\n');
    const promptChars = systemPrompt.length + userPrompt.length;
    const encoder = new TextEncoder();
    const estimatedTokens = Math.ceil((encoder.encode(systemPrompt).length + encoder.encode(userPrompt).length) / 4);
    return {
      systemPrompt,
      userPrompt,
      grounding: {
        owner,
        repo,
        base,
        head,
        language,
        localeCode: resolvedLanguage.localeCode,
        validShas: commits.map((commitEntry) => String(commitEntry.sha || '').toLowerCase()).filter(Boolean)
      },
      stats: {
        ...(singleCommit ? { singleCommit: { base, head, parentCount: compareData.parentCount } } : {}),
        promptChars,
        estimatedTokens,
        totalCommits,
        returnedCommits: commits.length,
        commitsTruncated,
        listedFiles: files.length,
        filesTruncated,
        totalAdditions,
        totalDeletions,
        filteredNoiseCount: filteredNoiseFiles.length,
        noPatchCount: noPatchFiles.length,
        includedPatchCount: includedPatches.length,
        omittedPatchCount: omittedPatchFiles.length,
        partiallyTruncatedPatchCount: includedPatches.filter((item) => item.truncated).length,
        usedPatchChars,
        commitsOnly
      }
    };
  }

  function createEmptySections() {
    return {
      breaking: [],
      features: [],
      fixes: [],
      performance: [],
      refactoring: [],
      chore: []
    };
  }

  function normalizeSectionKey(rawKey) {
    const compact = String(rawKey || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_&-]+/g, '');
    return SECTION_KEY_ALIASES[compact] || 'chore';
  }

  function extractJsonObjectText(rawText) {
    const source = String(rawText || '').trim();
    if (!source) {
      return '';
    }
    let candidate = source;
    const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source);
    if (fenceMatch) {
      candidate = fenceMatch[1].trim();
    } else {
      const embeddedFenceMatch = /```json\s*([\s\S]*?)\s*```/i.exec(source);
      if (embeddedFenceMatch) {
        candidate = embeddedFenceMatch[1].trim();
      }
    }
    const firstBrace = candidate.indexOf('{');
    if (firstBrace < 0) {
      return '';
    }
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = firstBrace; index < candidate.length; index += 1) {
      const char = candidate[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          return candidate.slice(firstBrace, index + 1);
        }
      }
    }
    return '';
  }

  function stripTrailingCommas(jsonText) {
    let output = '';
    let inString = false;
    let escaped = false;
    for (let index = 0; index < jsonText.length; index += 1) {
      const char = jsonText[index];
      if (inString) {
        output += char;
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
        output += char;
        continue;
      }
      if (char === ',') {
        let lookahead = index + 1;
        while (lookahead < jsonText.length && /\s/.test(jsonText[lookahead])) {
          lookahead += 1;
        }
        if (jsonText[lookahead] === '}' || jsonText[lookahead] === ']') {
          continue;
        }
      }
      output += char;
    }
    return output;
  }

  function normalizeCommitRefs(rawCommits, validShas) {
    const list = Array.isArray(rawCommits)
      ? rawCommits
      : typeof rawCommits === 'string'
        ? rawCommits.split(/[\s,;]+/)
        : [];
    const hasWhitelist = Array.isArray(validShas) && validShas.length > 0;
    const normalized = [];
    const seen = new Set();
    let droppedCount = 0;
    let hasVerifiedCommit = false;

    for (const rawItem of list) {
      const cleaned = String(rawItem || '').trim().replace(/^[`#([{]+|[`)\]}]+$/g, '').toLowerCase();
      if (!cleaned) {
        continue;
      }
      const shaMatch = /\b([0-9a-f]{5,40})\b/.exec(cleaned);
      if (!shaMatch) {
        droppedCount += 1;
        continue;
      }
      const token = shaMatch[1];
      let resolved = token.slice(0, 7);
      if (hasWhitelist) {
        const matches = validShas.filter((sha) => sha.startsWith(token));
        if (!matches.length) {
          droppedCount += 1;
          continue;
        }
        if (cleaned === token && matches.length === 1 && /^[a-f0-9]{40}$/.test(matches[0])) {
          hasVerifiedCommit = true;
        }
        const shortSha = matches[0].slice(0, 7);
        // Preserve the supplied prefix if shortening it would select another commit.
        const ambiguousShortSha = matches.length > 1 || validShas.some((sha) => sha !== matches[0] && sha.startsWith(shortSha));
        resolved = ambiguousShortSha ? token : shortSha;
      }
      if (!seen.has(resolved)) {
        seen.add(resolved);
        normalized.push(resolved);
      }
    }
    return { commits: normalized, droppedCount, hasVerifiedCommit };
  }

  function normalizeModuleRefs(rawModules) {
    const list = Array.isArray(rawModules)
      ? rawModules
      : typeof rawModules === 'string'
        ? rawModules.split(/[,;]+/)
        : [];
    const normalized = [];
    const seen = new Set();
    for (const rawItem of list) {
      const cleaned = String(rawItem || '').trim().replace(/^`|`$/g, '');
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        normalized.push(cleaned);
        if (normalized.length >= 4) {
          break;
        }
      }
    }
    return normalized;
  }

  const FLOW_NODE_COUNTS = { sequence: 3, beforeAfter: 4, decision: 4 };
  const FLOW_ISSUES = {
    placement: 'flow 须放在具体变更条目内',
    emptyEntry: '带有 flow 的条目缺少变更说明',
    kind: '流程类型无效（支持 sequence、beforeAfter、decision）',
    count: '节点数量与流程类型不符（顺序流程 3 个，其他类型 4 个）',
    label: '节点标签须为 1 至 48 个字符的可显示文本',
    citation: '条目缺少能唯一匹配本次对比的提交引用'
  };
  function normalizeFlowDiagram(flow, issues) {
    function reject(issue) {
      issues?.add(issue);
      return null;
    }
    if (!flow || typeof flow.kind !== 'string' || !Object.hasOwn(FLOW_NODE_COUNTS, flow.kind)) return reject('kind');
    if (!Array.isArray(flow.labels) || flow.labels.length !== FLOW_NODE_COUNTS[flow.kind]) return reject('count');
    const labels = [];
    for (const rawLabel of flow.labels) {
      if (typeof rawLabel !== 'string') return reject('label');
      const text = rawLabel.replace(/\s+/gu, ' ').trim();
      // Reject invisible-only labels, XML-invalid characters and directional overrides.
      if (!text || !/[^\p{M}\p{Cf}\s]/u.test(text) || /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/u.test(text)
        || [...text].length > 48) return reject('label');
      labels.push(text);
    }
    return { kind: flow.kind, labels };
  }

  function flowEdges(kind, language) {
    const before = language === 'en' ? 'Before' : language === 'zh-TW' ? '升級前' : '升级前';
    const after = language === 'en' ? 'After' : language === 'zh-TW' ? '升級後' : '升级后';
    switch (kind) {
      case 'sequence': return [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: '' }];
      case 'beforeAfter': return [
        { from: 0, to: 1, label: before }, { from: 0, to: 2, label: after },
        { from: 1, to: 3, label: '' }, { from: 2, to: 3, label: '' }
      ];
      case 'decision': return [
        { from: 0, to: 1, label: '' },
        { from: 1, to: 2, label: language === 'en' ? 'Yes' : '是' },
        { from: 1, to: 3, label: language === 'en' ? 'No' : '否' }
      ];
      default: return [];
    }
  }

  function flowchartMermaid(flow, language) {
    const diagram = normalizeFlowDiagram(flow);
    if (!diagram) return '';
    const lines = ['flowchart TD'];
    for (const [index, label] of diagram.labels.entries()) {
      // Mermaid 10 HTML labels interpret these even after decoding numeric entities.
      if (/<[a-z!/?]|&(?:[a-z]|#)|fa[bklrs]?:fa-[\w-]+/i.test(label)) return '';
      // Use Mermaid's Markdown strings for escaped labels. Its v10 SVG text renderer
      // displays entities in ordinary quoted strings as literal character codes.
      const simple = /^[\p{L}\p{M}\p{N}]+(?:(?:[ ./_-]|:?\\)[\p{L}\p{M}\p{N}]+)*$/u.test(label);
      const encoded = simple ? label : label.replace(/[!-/:-@\[-`{-~]/gu, mark => '#' + mark.charCodeAt(0) + ';');
      const literal = encoded === label ? label : '`' + encoded + '`';
      lines.push(`  n${index}["${literal}"]`);
    }
    for (const { from, to, label } of flowEdges(diagram.kind, language)) {
      lines.push(`  n${from} -->${label ? '|' + label + '|' : ''} n${to}`);
    }
    return lines.join('\n');
  }

  function normalizeSectionEntry(rawEntry, validShas, flowIssues) {
    if (typeof rawEntry === 'string') {
      const text = rawEntry.trim().replace(/^[-*+]\s+/, '');
      if (!text) {
        return [];
      }
      if (text.includes('\n- ') || text.includes('\n* ')) {
        const lines = text.split(/\r?\n/).map((l) => l.trim().replace(/^[-*+]\s+/, '')).filter(Boolean);
        return lines.map((line) => ({
          entry: { title: '', detail: line, commits: [], modules: [] },
          droppedShasCount: 0
        }));
      }
      return [{ entry: { title: '', detail: text, commits: [], modules: [] }, droppedShasCount: 0 }];
    }
    if (!rawEntry || typeof rawEntry !== 'object') {
      return [];
    }
    const hasFlowField = Object.hasOwn(rawEntry, 'flow');
    const nestedItems = rawEntry.items || rawEntry.entries || rawEntry.changes || rawEntry.list;
    if (Array.isArray(nestedItems) && nestedItems.length > 0) {
      if (hasFlowField) flowIssues?.add('placement');
      const unrolled = [];
      for (const subItem of nestedItems) {
        unrolled.push(...normalizeSectionEntry(subItem, validShas, flowIssues));
      }
      return unrolled;
    }
    let title = String(rawEntry.title || rawEntry.name || '').trim();
    let detail = String(
      rawEntry.detail
      || rawEntry.description
      || rawEntry.desc
      || rawEntry.content
      || rawEntry.text
      || rawEntry.message
      || rawEntry.body
      || rawEntry.summary
      || ''
    ).trim();
    if (title && !detail) {
      detail = title;
      title = '';
    } else if (title && detail && title === detail) {
      title = '';
    }
    if (!title && !detail) {
      if (hasFlowField) flowIssues?.add('emptyEntry');
      return [];
    }
    const shaResult = normalizeCommitRefs(rawEntry.commits || rawEntry.commit || rawEntry.shas || rawEntry.sha, validShas);
    const modules = normalizeModuleRefs(rawEntry.modules || rawEntry.files || rawEntry.scope);
    const flow = hasFlowField && normalizeFlowDiagram(rawEntry.flow, flowIssues);
    if (hasFlowField && !shaResult.hasVerifiedCommit) flowIssues?.add('citation');
    return [{
      entry: {
        title,
        detail,
        commits: shaResult.commits,
        modules,
        ...(flow && shaResult.hasVerifiedCommit ? { flow } : {})
      },
      droppedShasCount: shaResult.droppedCount
    }];
  }

  function parseAndValidateChangelog(rawOutput, grounding = {}) {
    const validShas = Array.isArray(grounding.validShas) ? grounding.validShas : [];
    const jsonText = extractJsonObjectText(rawOutput);
    if (jsonText) {
      try {
        const parsed = JSON.parse(stripTrailingCommas(jsonText));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const summary = String(parsed.summary || parsed.overview || parsed.executive_summary || '').trim();
          const sections = createEmptySections();
          const flowIssues = new Set();
          let droppedShasCount = 0;
          let itemCount = 0;
          let hasFlow = false;

          const appendEntryList = (bucketKey, entryList) => {
            for (const item of entryList) {
              if (item.entry.flow) {
                if (hasFlow) delete item.entry.flow;
                hasFlow = true;
              }
              sections[bucketKey].push(item.entry);
              droppedShasCount += item.droppedShasCount;
              itemCount += 1;
            }
          };

          const source = parsed.sections || parsed.changes || parsed.categories || parsed.changelog || parsed;
          if (Object.hasOwn(parsed, 'flow') || Object.hasOwn(source, 'flow')) flowIssues.add('placement');

          if (Array.isArray(source)) {
            for (const group of source) {
              if (!group || typeof group !== 'object') {
                continue;
              }
              const catName = group.category || group.name || group.section || group.type || group.group || '';
              const bucketKey = normalizeSectionKey(catName);
              const entries = normalizeSectionEntry(group, validShas, flowIssues);
              appendEntryList(bucketKey, entries);
            }
          } else if (source && typeof source === 'object') {
            for (const [rawKey, rawVal] of Object.entries(source)) {
              if (['summary', 'overview', 'executive_summary'].includes(rawKey)) {
                continue;
              }
              const bucketKey = normalizeSectionKey(rawKey);
              if (Array.isArray(rawVal)) {
                for (const rawItem of rawVal) {
                  appendEntryList(bucketKey, normalizeSectionEntry(rawItem, validShas, flowIssues));
                }
              } else if (typeof rawVal === 'string') {
                const lines = rawVal.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                for (const line of lines) {
                  appendEntryList(bucketKey, normalizeSectionEntry(line, validShas, flowIssues));
                }
              } else if (rawVal && typeof rawVal === 'object') {
                appendEntryList(bucketKey, normalizeSectionEntry(rawVal, validShas, flowIssues));
              }
            }
          }

          if (summary || itemCount > 0) {
            return {
              isStructured: true,
              summary,
              sections,
              fallbackBody: '',
              meta: {
                itemCount,
                droppedShasCount,
                ...(flowIssues.size ? { flowIssues: [...flowIssues] } : {})
              }
            };
          }
        }
      } catch (_err) {
        // Fall through to unstructured fallback below.
      }
    }

    const fallbackText = String(rawOutput || '').trim();
    const wrapper = /^```(?:markdown|md|json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(fallbackText);
    const cleanedFallback = wrapper ? wrapper[1].trim() : fallbackText;

    return {
      isStructured: false,
      summary: '',
      sections: createEmptySections(),
      fallbackBody: cleanedFallback,
      meta: {
        itemCount: 0,
        droppedShasCount: 0
      }
    };
  }

  function decodePartialJsonString(source, startQuoteIndex) {
    let result = '';
    let escaped = false;
    for (let index = startQuoteIndex + 1; index < source.length; index += 1) {
      const char = source[index];
      if (escaped) {
        escaped = false;
        if (char === 'n') {
          result += '\n';
        } else if (char === 'r') {
          result += '\r';
        } else if (char === 't') {
          result += '\t';
        } else if (char === 'u') {
          const hex = source.slice(index + 1, index + 5);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            result += String.fromCharCode(Number.parseInt(hex, 16));
            index += 4;
          }
        } else {
          result += char;
        }
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') {
        break;
      }
      result += char;
    }
    return result;
  }

  function extractPartialChangelogDoc(partialJsonText, validShas) {
    const sections = createEmptySections();
    let summary = '';
    const summaryMatch = /"(?:summary|overview|executive_summary)"\s*:\s*"/.exec(partialJsonText);
    if (summaryMatch) {
      summary = decodePartialJsonString(partialJsonText, summaryMatch.index + summaryMatch[0].length - 1).trim();
    }

    let inString = false;
    let escaped = false;
    let braceDepth = 0;
    let lastString = '';
    let currentStringStart = -1;
    let pendingKey = '';
    let activeSectionKey = '';
    let arrayBracketDepth = 0;
    let itemBraceDepth = 0;
    let itemStartIndex = -1;

    for (let index = 0; index < partialJsonText.length; index += 1) {
      const char = partialJsonText[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
          lastString = partialJsonText.slice(currentStringStart + 1, index);
        }
        continue;
      }

      if (char === '"') {
        inString = true;
        currentStringStart = index;
        continue;
      }

      if (char === ':' && (braceDepth === 1 || braceDepth === 2) && arrayBracketDepth === 0) {
        pendingKey = lastString;
        continue;
      }

      if (char === '[' && pendingKey && arrayBracketDepth === 0 && (braceDepth === 1 || braceDepth === 2)) {
        if (!['summary', 'overview', 'executive_summary', 'sections'].includes(pendingKey)) {
          activeSectionKey = normalizeSectionKey(pendingKey);
          arrayBracketDepth = 1;
          itemBraceDepth = 0;
        }
        pendingKey = '';
        continue;
      }

      if (arrayBracketDepth > 0) {
        if (char === '{') {
          if (itemBraceDepth === 0) {
            itemStartIndex = index;
          }
          itemBraceDepth += 1;
        } else if (char === '}') {
          itemBraceDepth -= 1;
          if (itemBraceDepth === 0 && itemStartIndex >= 0 && activeSectionKey) {
            const itemSlice = partialJsonText.slice(itemStartIndex, index + 1);
            try {
              const parsedItem = JSON.parse(stripTrailingCommas(itemSlice));
              const normalized = normalizeSectionEntry(parsedItem, validShas);
              if (Array.isArray(normalized)) {
                for (const subItem of normalized) {
                  sections[activeSectionKey].push(subItem.entry);
                }
              }
            } catch (_err) {
              // Ignore malformed partial object while streaming.
            }
            itemStartIndex = -1;
          }
        } else if (char === '[' && itemBraceDepth === 0) {
          arrayBracketDepth += 1;
        } else if (char === ']' && itemBraceDepth === 0) {
          arrayBracketDepth -= 1;
          if (arrayBracketDepth === 0) {
            activeSectionKey = '';
          }
        }
        continue;
      }

      if (char === '{') {
        braceDepth += 1;
        pendingKey = '';
      } else if (char === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        pendingKey = '';
      } else if (!/\s/.test(char)) {
        pendingKey = '';
      }
    }

    return {
      isStructured: true,
      summary,
      sections,
      fallbackBody: '',
      meta: { itemCount: 0, droppedShasCount: 0 }
    };
  }

  // Only the compiler may add an active Mermaid fence to an exported report.
  function neutralizeMermaidFences(markdown) {
    if (!/`{3}|~{3}/.test(markdown)) return markdown;
    // Retain original line endings: cached citations use character offsets.
    const lines = markdown.split(/(\r\n|\r|\n)/);
    const quotePrefix = /^ {0,3}> ?/;
    const listPrefix = /^( {0,3})([-+*]|\d{1,9}[.)])( +|$)/;
    const containers = []; // Each entry is a blockquote or a list item's continuation indent.
    let activeFence = '';
    let inParagraph = false;
    let htmlEnd = null;
    for (let index = 0; index < lines.length; index += 2) {
      const line = lines[index];
      let padding = 0;
      let content = line.replace(/\t/g, (_, offset) => {
        const width = 4 - (offset + padding) % 4;
        padding += width - 1;
        return ' '.repeat(width);
      });
      let depth = 0;
      for (const container of containers) {
        if (container === 'quote') {
          const quote = quotePrefix.exec(content);
          if (!quote) break;
          content = content.slice(quote[0].length);
        } else {
          if (!content.startsWith(' '.repeat(container)) && content.trim()) break;
          content = content.slice(container);
        }
        depth++;
      }
      if (depth !== containers.length) {
        containers.length = depth;
        activeFence = '';
        htmlEnd = null;
        inParagraph = false;
      }
      if (activeFence) {
        if (closesCodeFence(content, activeFence)) activeFence = '';
        continue;
      }
      // Consume any newly opened containers. Four spaces outside a list are literal code.
      while (!htmlEnd) {
        const quote = quotePrefix.exec(content);
        if (quote) {
          containers.push('quote');
          content = content.slice(quote[0].length);
        } else {
          const list = listPrefix.exec(content);
          if (!list || (inParagraph && /^\d/.test(list[2]) && Number.parseInt(list[2], 10) !== 1)) break;
          const indent = list[1].length + list[2].length + (list[3].length >= 1 && list[3].length <= 4 ? list[3].length : 1);
          containers.push(indent);
          content = content.slice(indent);
        }
        inParagraph = false;
      }
      const blockLine = content.replace(/^ {0,3}/, '');
      htmlEnd ||= markdownHtmlBlockEnd(blockLine, inParagraph);
      if (htmlEnd) {
        if (htmlEnd.test(blockLine)) htmlEnd = null;
        inParagraph = false;
        continue;
      }
      const opening = CODE_FENCE_START.exec(blockLine);
      if (!opening) {
        inParagraph = Boolean(blockLine.trim()) && !/^(?: |#{1,6}(?: |$)|[-*_]{3,}$)/.test(blockLine);
        continue;
      }
      const [, marker, info] = opening;
      const language = info.trim().split(/\s+/, 1)[0];
      if (/^mermaid\b/i.test(language) || /[&\\]/.test(language) || /^\{[^}]*\bmermaid\b/i.test(info.trim())) {
        lines[index] = line.slice(0, line.indexOf(marker[0])) + marker + 'text';
      }
      activeFence = marker;
      inParagraph = false;
    }
    return lines.join('');
  }

  // Fences in raw HTML examples have no effect on subsequent Markdown block boundaries.
  function markdownHtmlBlockEnd(line, inParagraph) {
    if (line[0] !== '<') return null;
    if (/^<(?:pre|script|style|textarea)(?=[ >]|$)/i.test(line)) return /<\/(?:pre|script|style|textarea)>/i;
    if (line.startsWith('<!--')) return /-->/;
    if (line.startsWith('<?')) return /\?>/;
    if (line.startsWith('<![CDATA[')) return /\]\]>/;
    if (/^<![A-Za-z]/.test(line)) return />/;
    if (/^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?: |\/?>|$)/i.test(line)) return /^ *$/;
    if (!inParagraph && (/^<\/[A-Za-z][A-Za-z\d-]* *> *$/.test(line)
      || /^<[A-Za-z][A-Za-z\d-]*(?: +[A-Za-z_:][\w.:-]*(?: *= *(?:"[^"]*"|'[^']*'|[^ '"=<>`]+))?)* *\/?> *$/.test(line))) return /^ *$/;
    return null;
  }

  // A backtick in the info string rules out a backtick fence (including inline code spans).
  const CODE_FENCE_START = /^(`{3,}(?!`)(?=[^`]*$)|~{3,})([\s\S]*)$/;
  const EXAMPLE_LANGUAGES = new Set((
    'bash c c# c++ clojure cmake cpp cs csharp css csv dart diff dockerfile go graphql groovy haskell html ini '
    + 'java javascript js json jsonc jsx kotlin kt lua markdown md objc objective-c perl php plaintext powershell '
    + 'properties py python r rb ruby rs rust scala scss sh shell sql swift text toml ts tsx typescript xml yaml yml zsh'
  ).split(' '));

  function closesCodeFence(line, marker) {
    const closing = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
    return Boolean(closing && closing[1][0] === marker[0] && closing[1].length >= marker.length);
  }

  const CODE_INDENT = /^(?: {4}| {0,3}\t)/;

  function readIndentedCode(lines, start) {
    const body = [];
    let index = start;
    while (index < lines.length && (!lines[index].trim() || CODE_INDENT.test(lines[index]))) {
      body.push(lines[index++].replace(CODE_INDENT, ''));
    }
    while (body.length && !body[body.length - 1].trim()) body.pop();
    return { text: body.join('\n'), next: index };
  }

  function structuredProse(value, allowBlocks = true) {
    const source = String(value || '').replace(/\r\n?/g, '\n');
    const escapeText = line => line.replace(/(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)|`{3,}|~{3,}|</g, (token, codeTicks, codeText) => {
      if (token === '<') return '&lt;';
      if (/^`{3,}$/.test(token)) return '&#96;'.repeat(token.length);
      if (/^~{3,}$/.test(token)) return '&#126;'.repeat(token.length);
      // Surrounding Markdown can change which backtick starts a code span.
      if (codeTicks && /<[a-z!/?]/i.test(codeText)) return codeText.replace(/</g, '&lt;').replace(/`/g, '&#96;');
      return token;
    });
    if (!allowBlocks) return escapeText(source.replace(/\n/g, ' '));
    const lines = source.split('\n');
    const output = [];
    for (let index = 0; index < lines.length; index++) {
      if (CODE_INDENT.test(lines[index]) && lines[index].trim() && (index === 0 || !lines[index - 1].trim())) {
        const code = readIndentedCode(lines, index);
        // Lift the example out of the enclosing report list without exposing any literal fences inside it.
        const runs = code.text.match(/^ {0,3}~{3,}/gm) || [];
        const marker = '~'.repeat(runs.reduce((length, run) => Math.max(length, run.trim().length + 1), 3));
        output.push('', '', marker, code.text, marker, '', '');
        index = code.next - 1;
        continue;
      }
      const opening = CODE_FENCE_START.exec(lines[index].replace(/^ {0,3}/, ''));
      if (!opening) {
        output.push(escapeText(lines[index]));
        continue;
      }
      // Bound model-supplied examples to their field even when the closer is missing.
      const marker = opening[1];
      const language = opening[2].trim();
      output.push('', '', marker + (!language || EXAMPLE_LANGUAGES.has(language.toLowerCase()) ? language : 'text'));
      while (++index < lines.length && !closesCodeFence(lines[index], marker)) {
        output.push(lines[index]);
      }
      output.push(marker, '', '');
    }
    return output.join('\n');
  }

  function flowMarkdownBlock(flow) {
    const source = flowchartMermaid(flow, flow?.language);
    return source ? '```mermaid\n' + source + '\n```' : '';
  }

  function flowDescription(flow) {
    // Model labels are literal text, including Markdown punctuation and paths.
    const labels = flow.labels.map(label => {
      const runs = label.match(/`+/g) || [];
      const marker = '`'.repeat(1 + Math.max(0, ...runs.map(run => run.length)));
      const padding = label.startsWith('`') || label.endsWith('`') ? ' ' : '';
      return marker + padding + label + padding + marker;
    });
    if (flow.kind === 'sequence') return labels.join(' → ');
    const [start, next, third, last] = labels;
    const branches = flowEdges(flow.kind, flow.language).filter(edge => edge.label);
    const paths = flow.kind === 'decision' ? [[third], [last]] : [[next, last], [third, last]];
    const prefix = flow.kind === 'decision' ? start + ' → ' + next : start;
    const separator = flow.language === 'en' ? ': ' : '：';
    return prefix + ' — ' + branches.map((edge, index) =>
      edge.label + separator + paths[index].join(' → ')).join(' / ');
  }

  function matchingFlowBlock(markdown, flow) {
    if (!Number.isInteger(flow?.offset) || flow.offset < 1 || markdown[flow.offset - 1] !== '\n') return '';
    if (!['en', 'zh-CN', 'zh-TW'].includes(flow.language)) return '';
    const block = flowMarkdownBlock(flow);
    if (!block || !markdown.startsWith(block, flow.offset)) return '';
    const end = flow.offset + block.length;
    return end === markdown.length || markdown[end] === '\n' ? block : '';
  }

  // Validate cached metadata and its exact fence before making it available to the preview or exports.
  function restoreCachedChangelog(entry) {
    const markdown = entry.markdown;
    const flow = entry.stats?.flowDiagram;
    const block = matchingFlowBlock(markdown, flow);
    if (block && reportCitationLabel(markdown, flow.citation) && flow.citation.offset < flow.offset
      && Array.isArray(entry.stats?.commitLinks)
      && entry.stats.commitLinks.some(link => link?.offset === flow.citation.offset && link.sha === flow.citation.sha)) {
      const prefix = markdown.slice(0, flow.offset);
      const suffix = markdown.slice(flow.offset + block.length);
      if (prefix === neutralizeMermaidFences(prefix) && suffix === neutralizeMermaidFences(suffix)) {
        return { markdown, flowDiagram: flow };
      }
    }
    return { markdown: neutralizeMermaidFences(markdown), flowDiagram: null };
  }

  function compileChangelogReport(doc, context = {}, options = {}) {
    const grounding = context.grounding || {};
    const stats = context.stats || {};
    const owner = grounding.owner || options.owner || '';
    const repo = grounding.repo || options.repo || '';
    const base = grounding.base || options.base || '';
    const head = grounding.head || options.head || '';
    const rawLang = grounding.language || options.language || 'zh-CN';
    const language = rawLang === 'zh-TW' ? 'zh-TW' : rawLang === 'en' ? 'en' : 'zh-CN';
    const isStreaming = Boolean(options.isStreaming);

    const labels = CHANGELOG_SECTION_LABELS[language];
    let markdown = '';
    const commitLinks = [];
    let flowDiagram = null;
    const flowIssues = new Set(doc?.meta?.flowIssues);
    let hasTextFlow = false;
    function appendLine(line) {
      if (markdown) markdown += '\n';
      markdown += neutralizeMermaidFences(line);
    }

    if (stats.singleCommit) {
      const text = language === 'en'
        ? ['Commit analysis', 'Parent', 'First parent', 'Initial commit (empty tree)', 'Files changed']
        : language === 'zh-TW'
          ? ['提交分析', '父提交', '第一父提交', '首次提交（空樹）', '變更檔案']
          : ['提交分析', '父提交', '第一父提交', '首次提交（空树）', '变更文件'];
      const [title, parent, firstParent, root, files] = text;
      const basis = stats.singleCommit.parentCount === 0 ? root
        : `${stats.singleCommit.parentCount > 1 ? firstParent : parent} \`${base.slice(0, 7)}\``;
      appendLine(`# ${title} · ${owner}/${repo} @ ${head.slice(0, 7)}`);
      appendLine('');
      appendLine(`> ${basis} · ${files} \`${stats.listedFiles}\` (\`+${stats.totalAdditions}\` / \`-${stats.totalDeletions}\`)`);
    } else if (language === 'en') {
      appendLine(`# Changelog: ${owner}/${repo} (${base} -> ${head})`);
      appendLine('');
      appendLine(
        `> Range: \`${base}\` ... \`${head}\` · Commits: \`${stats.returnedCommits ?? 0}\`${stats.commitsTruncated ? ` / \`${stats.totalCommits}\`` : ''} · Files changed: \`${stats.listedFiles ?? 0}\` (\`+${stats.totalAdditions ?? 0}\` / \`-${stats.totalDeletions ?? 0}\`)`
      );
    } else if (language === 'zh-TW') {
      appendLine(`# 變更日誌：${owner}/${repo} (${base} → ${head})`);
      appendLine('');
      appendLine(
        `> 對比範圍：\`${base}\` ... \`${head}\` · 提交：\`${stats.returnedCommits ?? 0}\`${stats.commitsTruncated ? ` / \`${stats.totalCommits}\`` : ''} 次 · 變更檔案：\`${stats.listedFiles ?? 0}\` 個（\`+${stats.totalAdditions ?? 0}\` / \`-${stats.totalDeletions ?? 0}\`）`
      );
    } else {
      appendLine(`# 变更日志：${owner}/${repo} (${base} → ${head})`);
      appendLine('');
      appendLine(
        `> 对比范围：\`${base}\` ... \`${head}\` · 提交：\`${stats.returnedCommits ?? 0}\`${stats.commitsTruncated ? ` / \`${stats.totalCommits}\`` : ''} 次 · 变更文件：\`${stats.listedFiles ?? 0}\` 个（\`+${stats.totalAdditions ?? 0}\` / \`-${stats.totalDeletions ?? 0}\`）`
      );
    }

    if (doc && doc.isStructured) {
      appendLine('');
      appendLine(language === 'en' ? '## Summary' : language === 'zh-TW' ? '## 概覽' : '## 概览');
      appendLine(
        structuredProse(doc.summary) || (
          isStreaming
            ? (language === 'en' ? 'Generating summary...' : language === 'zh-TW' ? '正在產生概覽...' : '正在生成概览...')
            : (language === 'en' ? 'No summary provided.' : language === 'zh-TW' ? '暫無概覽說明。' : '暂无概览说明。')
        )
      );

      let renderedItems = 0;
      for (const sectionKey of CHANGELOG_SECTION_ORDER) {
        const items = Array.isArray(doc.sections && doc.sections[sectionKey]) ? doc.sections[sectionKey] : [];
        if (items.length === 0) {
          continue;
        }
        appendLine('');
        appendLine(`## ${labels[sectionKey]}`);
        for (const item of items) {
          if (!item) {
            continue;
          }
          const title = structuredProse(item.title, false);
          const detail = structuredProse(item.detail);
          if (title && detail) {
            appendLine(language === 'en'
              ? `- **${title}**: ${detail}`
              : `- **${title}**：${detail}`);
          } else if (title) {
            appendLine(`- **${title}**`);
          } else {
            appendLine(`- ${detail}`);
          }
          const previousLinkCount = commitLinks.length;
          if (item.commits?.length) {
            markdown += language === 'en' ? ' (' : '（';
            for (const [index, sha] of item.commits.entries()) {
              if (index) markdown += ' · ';
              if (!isStreaming) {
                const matches = grounding.validShas?.filter((fullSha) => fullSha.startsWith(sha));
                if (matches?.length === 1 && /^[0-9a-f]{40}$/.test(matches[0])) {
                  commitLinks.push({ offset: markdown.length, sha: matches[0] });
                }
              }
              markdown += '`' + sha + '`';
            }
            markdown += language === 'en' ? ')' : '）';
          }
          if (!isStreaming && !flowDiagram && item.flow) {
            const hasCitation = commitLinks.length > previousLinkCount;
            if (!hasCitation) flowIssues.add('citation');
            const flow = hasCitation && normalizeFlowDiagram(item.flow, flowIssues);
            if (flow) {
              const candidate = { ...flow, language, citation: commitLinks[previousLinkCount] };
              // A plain explanation travels with the image even in readers without Mermaid support.
              appendLine('');
              appendLine(flowDescription(candidate));
              hasTextFlow = true;
              const block = flowMarkdownBlock(candidate);
              if (block) {
                appendLine('');
                flowDiagram = { ...candidate, offset: markdown.length + 1 };
                markdown += '\n' + block;
              }
              appendLine('');
            }
          }
          renderedItems += 1;
        }
      }

      if (!isStreaming && !doc.summary && renderedItems === 0) {
        appendLine('');
        appendLine(language === 'en'
          ? '_No structured changelog entries were extracted for this range._'
          : language === 'zh-TW'
            ? '_本次對比未擷取到可歸類的有效變更項目。_'
            : '_本次对比未提取到可归类的有效变更条目。_');
      } else if (!isStreaming && renderedItems === 0 && !(stats.singleCommit && stats.listedFiles === 0)) {
        appendLine('');
        appendLine(language === 'en'
          ? '_No specific category entries were extracted by the model (click "Regenerate" or try another model in Settings)._'
          : language === 'zh-TW'
            ? '_本次對比模型未提煉出分類變更項目（可點擊「重新產生」或在設定中切換模型）。_'
            : '_本次对比模型未提炼出分类变更条目（可点击「重新生成」或在设置中切换模型）。_');
      }
    } else {
      appendLine('');
      if (!isStreaming) {
        appendLine(language === 'en'
          ? '> Format Note: Model output did not match strict JSON; wrapped into the standard framework.'
          : language === 'zh-TW'
            ? '> 格式說明：模型未按嚴格 JSON 輸出，已按標準框架兜底排版。'
            : '> 格式说明：模型未按严格 JSON 输出，已按标准框架兜底排版。');
        appendLine('');
      }
      if (doc && doc.fallbackBody) {
        appendLine(doc.fallbackBody);
      }
    }

    if (!isStreaming) {
      const scopeParts = [];
      if (stats.commitsTruncated) {
        scopeParts.push(language === 'en'
          ? `GitHub Compare API capped returned commits at ${stats.returnedCommits} of ${stats.totalCommits}`
          : language === 'zh-TW'
            ? `GitHub Compare API 單次回傳 ${stats.returnedCommits} / ${stats.totalCommits} 筆提交`
            : `GitHub Compare API 单次返回 ${stats.returnedCommits} / ${stats.totalCommits} 条提交`);
      }
      if (stats.filesTruncated) {
        scopeParts.push(language === 'en'
          ? `file listing reached the ${stats.listedFiles}-file API limit`
          : language === 'zh-TW'
            ? `變更檔案清單達到 API ${stats.listedFiles} 個檔案上限`
            : `变更文件列表达到 API ${stats.listedFiles} 个文件上限`);
      }
      if (stats.commitsOnly) {
        scopeParts.push(language === 'en'
          ? 'generated in commits-only mode (code diffs omitted)'
          : language === 'zh-TW'
            ? '本次為僅 Commit 摘要模式（未讀取程式碼 Diff）'
            : '本次为仅 Commit 摘要模式（未读取代码 Diff）');
      } else if (stats.omittedPatchCount > 0 || stats.partiallyTruncatedPatchCount > 0) {
        scopeParts.push(language === 'en'
          ? `included ${stats.includedPatchCount} code diffs under budget (${stats.partiallyTruncatedPatchCount} truncated, ${stats.omittedPatchCount} omitted)`
          : language === 'zh-TW'
            ? `依預算納入 ${stats.includedPatchCount} 個程式碼 Diff（截斷 ${stats.partiallyTruncatedPatchCount} 個、省略 ${stats.omittedPatchCount} 個）`
            : `按预算纳入 ${stats.includedPatchCount} 个代码 Diff（截断 ${stats.partiallyTruncatedPatchCount} 个、省略 ${stats.omittedPatchCount} 个）`);
      } else {
        scopeParts.push(language === 'en'
          ? `based on all ${stats.returnedCommits ?? 0} commits and ${stats.includedPatchCount ?? 0} non-noise code diffs`
          : language === 'zh-TW'
            ? `基於介面回傳的全部 ${stats.returnedCommits ?? 0} 筆提交與 ${stats.includedPatchCount ?? 0} 個非雜訊程式碼 Diff`
            : `基于接口返回的全部 ${stats.returnedCommits ?? 0} 条提交与 ${stats.includedPatchCount ?? 0} 个非噪声代码 Diff`);
      }
      appendLine('');
      appendLine('---');
      appendLine('');
      appendLine(language === 'en'
        ? `> Scope Note: ${scopeParts.join('; ')}.`
        : language === 'zh-TW'
          ? `> 資料範圍說明：${scopeParts.join('；')}。`
          : `> 数据范围说明：${scopeParts.join('；')}。`);
    }

    let flowDiagnostic = '可用变更条目中没有提供流程图字段 flow。';
    if (isStreaming) {
      flowDiagnostic = '流程图将在生成结束后校验。';
    } else if (flowDiagram) {
      flowDiagnostic = '流程图已生成，提交引用已核对。';
    } else if (!doc?.isStructured) {
      flowDiagnostic = '流程图已跳过，模型响应未能解析为结构化变更日志。';
    } else if (hasTextFlow) {
      flowDiagnostic = '流程图标签无法安全导出为 Mermaid，已保留文字步骤。';
    } else if (flowIssues.size) {
      const reasons = Object.entries(FLOW_ISSUES).filter(([key]) => flowIssues.has(key)).map(([, reason]) => reason);
      if (reasons.length) flowDiagnostic = '流程图校验未通过：' + reasons.join('；') + '。';
    }
    return { markdown, commitLinks, flowDiagram, flowDiagnostic };
  }

  function compileCanonicalChangelog(doc, context, options) {
    return compileChangelogReport(doc, context, options).markdown;
  }

  function reportCitationLabel(markdown, citation) {
    if (!Number.isInteger(citation?.offset) || citation.offset < 0
      || typeof citation.sha !== 'string' || !/^[0-9a-f]{40}$/.test(citation.sha)) return '';
    const label = /^`([0-9a-f]{5,40})`/.exec(markdown.slice(citation.offset, citation.offset + 42));
    return label && citation.sha.startsWith(label[1]) ? label[1] : '';
  }

  function linkReportCommits(markdown, commitLinks, repoFullName) {
    if (!Array.isArray(commitLinks) || !commitLinks.length || !/^[\w.-]+\/[\w.-]+$/.test(repoFullName || '')) {
      return markdown;
    }
    const fragments = [];
    let cursor = 0;
    for (const citation of commitLinks) {
      const label = reportCitationLabel(markdown, citation);
      if (!label || citation.offset < cursor) continue;
      fragments.push(markdown.slice(cursor, citation.offset), `[${label}](https://github.com/${repoFullName}/commit/${citation.sha})`);
      cursor = citation.offset + label.length + 2;
    }
    return fragments.join('') + markdown.slice(cursor);
  }

  function extractReleaseNotes(markdownText, flowDiagram = null, includeFlow = true) {
    let source = String(markdownText || '');
    if (!includeFlow) {
      const block = matchingFlowBlock(source, flowDiagram);
      if (block) {
        const before = source.slice(0, flowDiagram.offset).trimEnd();
        const after = source.slice(flowDiagram.offset + block.length).trimStart();
        source = before + '\n\n' + after;
      } else {
        source = neutralizeMermaidFences(source);
      }
    }
    const lines = source.split(/\r?\n/);
    let start = 0;
    while (start < lines.length && !lines[start].trim()) {
      start += 1;
    }
    if (start < lines.length && /^#\s+/.test(lines[start])) {
      start += 1;
      while (start < lines.length && !lines[start].trim()) {
        start += 1;
      }
    }
    if (start < lines.length && /^>\s?/.test(lines[start])) {
      while (start < lines.length && /^>\s?/.test(lines[start])) {
        start += 1;
      }
      while (start < lines.length && !lines[start].trim()) {
        start += 1;
      }
    }
    if (start < lines.length && /^>\s*(?:Format Note|格式說明|格式说明)/i.test(lines[start])) {
      while (start < lines.length && /^>\s?/.test(lines[start])) {
        start += 1;
      }
      while (start < lines.length && !lines[start].trim()) {
        start += 1;
      }
    }

    let end = lines.length;
    while (end > start && !lines[end - 1].trim()) {
      end -= 1;
    }
    for (let index = end - 1; index >= start; index -= 1) {
      if (lines[index].trim() !== '---') {
        continue;
      }
      const tail = lines.slice(index + 1, end).filter((line) => line.trim());
      if (tail.length > 0 && tail.every((line) => /^>\s?/.test(line))) {
        end = index;
        while (end > start && !lines[end - 1].trim()) {
          end -= 1;
        }
        break;
      }
    }

    const body = lines.slice(start, end).join('\n').trim();
    return body || source.trim();
  }

  function extractStreamingChangelogPreview(rawText, context = {}) {
    const stripped = String(rawText || '').replace(/^\s*```(?:json|markdown|md)?\s*/i, '');
    if (!stripped.trim()) {
      return '';
    }
    const braceIndex = stripped.indexOf('{');
    if (braceIndex >= 0 && braceIndex <= 200 && !stripped.slice(0, braceIndex).includes('#')) {
      const validShas = context.grounding && Array.isArray(context.grounding.validShas)
        ? context.grounding.validShas
        : [];
      const partialDoc = extractPartialChangelogDoc(stripped.slice(braceIndex), validShas);
      return compileCanonicalChangelog(partialDoc, context, { isStreaming: true });
    }
    if (stripped.trim().length < 16) {
      return '';
    }
    return compileCanonicalChangelog(
      {
        isStructured: false,
        summary: '',
        sections: createEmptySections(),
        fallbackBody: stripped.replace(/\s*```\s*$/, '').trim()
      },
      context,
      { isStreaming: true }
    );
  }

  function normalizeEndpoint(type, rawEndpoint) {
    const trimmed = String(rawEndpoint || '').trim().replace(/\/+$/, '');
    if (!trimmed) {
      return type === 'anthropic'
        ? PROVIDER_PRESETS.anthropic.endpoint
        : PROVIDER_PRESETS.openai.endpoint;
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_err) {
      return trimmed;
    }

    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (type === 'anthropic') {
      if (pathname.endsWith('/messages')) {
        return trimmed;
      }
      parsed.pathname = pathname + (/\/v\d+$/.test(pathname) ? '/messages' : '/v1/messages');
      return parsed.href;
    }

    if (pathname.endsWith('/chat/completions')) {
      return trimmed;
    }
    if (/\/(v\d+(?:beta\d*)?|beta|openai|openai\/v\d+)$/i.test(pathname)) {
      parsed.pathname = pathname + '/chat/completions';
    } else {
      parsed.pathname = pathname + '/v1/chat/completions';
    }
    return parsed.href;
  }

  function providerEndpointOrigin(type, rawEndpoint) {
    try {
      const url = new URL(normalizeEndpoint(type, rawEndpoint));
      return ['http:', 'https:'].includes(url.protocol) ? url.origin : '';
    } catch {
      return '';
    }
  }

  function isLocalOrPrivateEndpoint(endpointUrl) {
    try {
      const host = new URL(endpointUrl).hostname.toLowerCase();
      return (
        host === 'localhost'
        || host === '127.0.0.1'
        || host === '::1'
        || host === '[::1]'
        || host.endsWith('.local')
        || /^10\./.test(host)
        || /^192\.168\./.test(host)
        || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      );
    } catch (_err) {
      return false;
    }
  }

  function normalizeProviderConfig(rawConfig) {
    const type = rawConfig && rawConfig.type === 'anthropic' ? 'anthropic' : 'openai';
    const rawKey = String((rawConfig && rawConfig.apiKey) || '').trim().replace(/^Bearer\s+/i, '').trim();
    return {
      id: String((rawConfig && rawConfig.id) || `provider_${Date.now()}`),
      name: String((rawConfig && rawConfig.name) || (type === 'anthropic' ? 'Anthropic' : 'OpenAI')).trim(),
      type,
      endpoint: normalizeEndpoint(type, rawConfig && rawConfig.endpoint),
      apiKey: rawKey,
      model: String((rawConfig && rawConfig.model) || '').trim()
    };
  }

  function providerHeaders(provider) {
    if (!provider.endpoint) {
      throw new Error('AI 服务 Endpoint 不能为空');
    }
    if (!/^https?:\/\//i.test(provider.endpoint)) {
      throw new Error('AI 服务 Endpoint 必须以 http:// 或 https:// 开头');
    }
    if (!provider.apiKey && !isLocalOrPrivateEndpoint(provider.endpoint)) {
      throw new Error('请填写 AI 服务的 API Key');
    }

    const headers = {};
    if (provider.type === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01';
      if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    } else if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }
    return headers;
  }

  function buildModelsRequest(draft) {
    const provider = normalizeProviderConfig(draft);
    const headers = providerHeaders(provider);
    const url = new URL(provider.endpoint);
    url.pathname = url.pathname.replace(/\/(?:chat\/completions|messages)\/?$/, '/models');
    if (provider.type === 'anthropic') url.searchParams.set('limit', '1000');
    return { url: url.href, headers };
  }

  function modelIdsFromResponse(responseText) {
    const rows = JSON.parse(responseText).data;
    if (!Array.isArray(rows)) throw new Error('服务未返回有效的模型列表，可手动输入模型名称。');
    return [...new Set(rows.map(row => row?.id).filter(id => typeof id === 'string' && id.trim()))];
  }

  function buildAiRequest(rawProvider, systemPrompt, userPrompt, options = {}) {
    const provider = normalizeProviderConfig(rawProvider);
    if (!provider.model) throw new Error('AI 模型名称不能为空');
    const headers = { ...providerHeaders(provider), 'Content-Type': 'application/json' };
    const stream = options.stream !== false;
    const maxTokens = Number.isFinite(options.maxTokens) ? options.maxTokens : 4096;

    if (provider.type === 'anthropic') {
      return {
        url: provider.endpoint,
        headers,
        body: JSON.stringify({
          model: provider.model,
          max_tokens: maxTokens,
          stream,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }]
        })
      };
    }

    const payload = {
      model: provider.model,
      stream,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
    if (/^https:\/\/integrate\.api\.nvidia\.com\b/i.test(provider.endpoint) && /deepseek-v4/i.test(provider.model)) {
      payload.chat_template_kwargs = { enable_thinking: true, thinking: true };
    }

    return {
      url: provider.endpoint,
      headers,
      body: JSON.stringify(payload)
    };
  }

  function extractNonStreamText(providerType, parsedJson) {
    if (!parsedJson || typeof parsedJson !== 'object') {
      return { text: '', error: '' };
    }
    if (parsedJson.error) {
      return { text: '', error: describeProviderError(parsedJson.error) };
    }
    if (providerType === 'anthropic') {
      if (Array.isArray(parsedJson.content)) {
        const text = parsedJson.content
          .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('');
        return { text, error: '' };
      }
      return { text: '', error: '' };
    }

    const firstChoice = Array.isArray(parsedJson.choices) ? parsedJson.choices[0] : null;
    if (firstChoice && firstChoice.message && typeof firstChoice.message.content === 'string') {
      return { text: firstChoice.message.content, error: '' };
    }
    if (firstChoice && typeof firstChoice.text === 'string') {
      return { text: firstChoice.text, error: '' };
    }
    return { text: '', error: '' };
  }

  function incompleteOutputReason(reason) {
    if (['length', 'max_tokens', 'model_context_window_exceeded'].includes(reason)) {
      return '模型输出达到长度上限，日志不完整。请缩小对比范围或切换模型后重试。';
    }
    if (['content_filter', 'refusal'].includes(reason)) return '服务中止了输出，日志不完整。';
    return '';
  }

  function parseAiResponseChunk(providerType, rawText, previousCursor = 0, isFinal = false) {
    const source = typeof rawText === 'string' ? rawText : '';
    const cursor = Math.max(0, Math.min(previousCursor, source.length));

    // Non-SSE JSON responses (errors or providers ignoring stream=true) are parsed once complete.
    if (cursor === 0 && source.trimStart().startsWith('{')) {
      if (!isFinal) {
        return { cursor: 0, textDelta: '', reasoningDelta: '', done: false, errorMessage: '' };
      }
      try {
        const parsed = JSON.parse(source);
        const extracted = extractNonStreamText(providerType, parsed);
        return {
          cursor: source.length,
          textDelta: extracted.text,
          reasoningDelta: '',
          done: true,
          errorMessage: extracted.error || incompleteOutputReason(parsed?.stop_reason || parsed?.choices?.[0]?.finish_reason)
        };
      } catch {
        return {
          cursor: source.length,
          textDelta: '',
          reasoningDelta: '',
          done: true,
          errorMessage: 'AI 返回了无法解析的 JSON，请核对接口协议或重新生成。'
        };
      }
    }

    let endLimit = source.length;
    if (!isFinal) {
      const lastNewline = source.lastIndexOf('\n');
      if (lastNewline < cursor) {
        return { cursor, textDelta: '', reasoningDelta: '', done: false, errorMessage: '' };
      }
      endLimit = lastNewline + 1;
    }

    const slice = source.slice(cursor, endLimit);
    const lines = slice.split(/\r?\n/);
    let textDelta = '';
    let reasoningDelta = '';
    let done = false;
    let errorMessage = '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || line.startsWith('event:')) {
        continue;
      }
      if (!line.startsWith('data:')) {
        continue;
      }
      const payload = line.slice(5).trim();
      if (!payload) {
        continue;
      }
      if (payload === '[DONE]') {
        done = true;
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch (_err) {
        errorMessage = '部分响应数据无法解析，日志不完整。请重新生成。';
        continue;
      }
      if (!parsed || typeof parsed !== 'object') {
        errorMessage = '服务返回了无效的响应数据，请检查接口协议。';
        continue;
      }

      if (parsed.error) {
        errorMessage = describeProviderError(parsed.error);
        continue;
      }

      if (providerType === 'anthropic') {
        errorMessage ||= incompleteOutputReason(parsed.delta?.stop_reason);
        if (parsed.type === 'content_block_delta' && parsed.delta) {
          if (parsed.delta.type === 'text_delta' && typeof parsed.delta.text === 'string') {
            textDelta += parsed.delta.text;
          } else if (parsed.delta.type === 'thinking_delta' && typeof parsed.delta.thinking === 'string') {
            reasoningDelta += parsed.delta.thinking;
          }
        } else if (parsed.type === 'message_stop') {
          done = true;
        }
        continue;
      }

      const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null;
      errorMessage ||= incompleteOutputReason(choice?.finish_reason);
      if (choice?.finish_reason === 'stop') done = true;
      if (choice && choice.delta) {
        if (typeof choice.delta.content === 'string') {
          textDelta += choice.delta.content;
        }
        if (typeof choice.delta.reasoning_content === 'string') {
          reasoningDelta += choice.delta.reasoning_content;
        }
      } else if (choice && choice.message && typeof choice.message.content === 'string') {
        textDelta += choice.message.content;
      }
    }

    return {
      cursor: endLimit,
      textDelta,
      reasoningDelta,
      done,
      errorMessage
    };
  }

  function sanitizeSafeHttpUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  function parseInlineTokens(text) {
    const tokens = [];
    // An inline code span closes at a run of exactly as many backticks as its opener.
    const pattern = /(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\)/g;
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ type: 'text', text: text.slice(lastIndex, match.index) });
      }
      const segment = match[0];
      if (match[1]) {
        const literal = match[2].replace(/\n/g, ' ');
        const hasPadding = literal.startsWith(' ') && literal.endsWith(' ') && /[^ ]/.test(literal);
        tokens.push({ type: 'code', text: hasPadding ? literal.slice(1, -1) : literal });
      } else if (segment.startsWith('**') && segment.endsWith('**')) {
        tokens.push({ type: 'strong', children: parseInlineTokens(segment.slice(2, -2)) });
      } else if (segment.startsWith('~~') && segment.endsWith('~~')) {
        tokens.push({ type: 'del', children: parseInlineTokens(segment.slice(2, -2)) });
      } else if (segment.startsWith('*') && segment.endsWith('*')) {
        tokens.push({ type: 'em', children: parseInlineTokens(segment.slice(1, -1)) });
      } else if (segment.startsWith('[')) {
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(segment);
        const safeHref = linkMatch ? sanitizeSafeHttpUrl(linkMatch[2].trim()) : null;
        if (linkMatch && safeHref) {
          tokens.push({ type: 'link', text: linkMatch[1], href: safeHref });
        } else {
          tokens.push({ type: 'text', text: segment });
        }
      }
      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < text.length) {
      tokens.push({ type: 'text', text: text.slice(lastIndex) });
    }
    return tokens;
  }

  function parseMarkdownAst(markdownText) {
    const lines = String(markdownText || '').replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];
      const trimmed = line.trim();

      if (!trimmed) {
        index += 1;
        continue;
      }

      if (CODE_INDENT.test(line)) {
        const code = readIndentedCode(lines, index);
        blocks.push({ type: 'codeblock', lang: '', text: code.text });
        index = code.next;
        continue;
      }
      const fence = CODE_FENCE_START.exec(line.replace(/^ {0,3}/, ''));
      if (fence) {
        const lang = fence[2].trim();
        const codeLines = [];
        index += 1;
        while (index < lines.length && !closesCodeFence(lines[index], fence[1])) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) {
          index += 1;
        }
        blocks.push({ type: 'codeblock', lang, text: codeLines.join('\n') });
        continue;
      }

      const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
      if (headingMatch) {
        blocks.push({
          type: 'heading',
          level: headingMatch[1].length,
          children: parseInlineTokens(headingMatch[2])
        });
        index += 1;
        continue;
      }

      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        blocks.push({ type: 'hr' });
        index += 1;
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        while (index < lines.length && lines[index].trim().startsWith('>')) {
          quoteLines.push(lines[index].trim().replace(/^>\s?/, ''));
          index += 1;
        }
        blocks.push({ type: 'blockquote', children: parseInlineTokens(quoteLines.join('\n')) });
        continue;
      }

      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (index < lines.length && /^[-*+]\s+/.test(lines[index].trim())) {
          items.push(parseInlineTokens(lines[index].trim().replace(/^[-*+]\s+/, '')));
          index += 1;
        }
        blocks.push({ type: 'ul', items });
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
          items.push(parseInlineTokens(lines[index].trim().replace(/^\d+\.\s+/, '')));
          index += 1;
        }
        blocks.push({ type: 'ol', items });
        continue;
      }

      const paraLines = [];
      while (index < lines.length) {
        const current = lines[index].trim();
        if (
          !current
          || CODE_FENCE_START.test(lines[index].replace(/^ {0,3}/, ''))
          || /^(#{1,6})\s+/.test(current)
          || /^([-*_])\1{2,}$/.test(current)
          || current.startsWith('>')
          || /^[-*+]\s+/.test(current)
          || /^\d+\.\s+/.test(current)
        ) {
          break;
        }
        paraLines.push(lines[index]);
        index += 1;
      }
      blocks.push({ type: 'paragraph', children: parseInlineTokens(paraLines.join('\n')) });
    }

    return blocks;
  }

  function hashString(value) {
    const text = String(value || '');
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  }

  function buildCacheKey(owner, repo, base, head, providerId, language, commitsOnly, options = {}) {
    const provider = options.provider || {};
    const providerType = String(provider.type || options.providerType || '').trim();
    const endpoint = String(provider.endpoint || options.endpoint || '').trim();
    const model = String(provider.model || options.model || '').trim();
    const maxPatchChars = Number.isFinite(Number(options.maxPatchChars))
      ? Math.floor(Number(options.maxPatchChars))
      : DEFAULT_MAX_PATCH_CHARS;
    const customPrompt = String(options.customPrompt || '').trim();
    return [
      'v2',
      owner,
      repo,
      base.trim(),
      head.trim(),
      providerId,
      language,
      commitsOnly ? 'commits' : 'diff',
      `${providerType}|${endpoint}|${model}`,
      String(maxPatchChars),
      hashString(customPrompt)
    ].concat(options.singleCommit ? ['single-commit'] : options.allCommits ? ['all-commits'] : []).join('::');
  }

  function isCacheEntryFresh(entry, now = Date.now()) {
    if (!entry || typeof entry.markdown !== 'string' || !entry.markdown || !Number.isFinite(Number(entry.updatedAt))) {
      return false;
    }
    return Number(now) - Number(entry.updatedAt) < CACHE_TTL_MS;
  }

  function readCachedRevision(entry) {
    const revision = entry?.revision;
    return typeof revision === 'string' && /^[0-9a-f]{40}\.\.\.[0-9a-f]{40}$/.test(revision) ? revision : '';
  }

  // The unpaginated Compare response ends with the latest commit of the comparison.
  function compareRevision(base, head, compareData) {
    const baseSha = compareData?.base_commit?.sha || base;
    // When the head is an ancestor of the base, it is the merge base and has no commits in this range.
    const commonHead = compareData?.status === 'identical' ? baseSha
      : compareData?.status === 'behind' ? compareData.merge_base_commit?.sha : '';
    const headSha = compareData?.commits?.at(-1)?.sha || commonHead || head;
    return /^[a-f0-9]{40}$/i.test(baseSha) && /^[a-f0-9]{40}$/i.test(headSha)
      ? `${baseSha.toLowerCase()}...${headSha.toLowerCase()}` : '';
  }

  function formatCacheAge(updatedAt, now = Date.now()) {
    const age = Number(now) - Number(updatedAt);
    if (!Number.isFinite(age) || age < 0) {
      return '刚刚';
    }
    const minutes = Math.floor(age / 60000);
    if (minutes < 1) {
      return '刚刚';
    }
    if (minutes < 60) {
      return `${minutes} 分钟前`;
    }
    const hours = Math.floor(minutes / 60);
    return `${hours} 小时前`;
  }

  function pruneCacheEntries(cacheMap, maxEntries = MAX_CACHE_ENTRIES) {
    const entries = Object.entries(cacheMap || {});
    if (entries.length <= maxEntries) {
      return Object.fromEntries(entries);
    }
    entries.sort((left, right) => (right[1].updatedAt || 0) - (left[1].updatedAt || 0));
    return Object.fromEntries(entries.slice(0, maxEntries));
  }

  function parseRateLimitHeaders(rawHeaders) {
    const headersText = String(rawHeaders || '');
    const remainingMatch = /^x-ratelimit-remaining:\s*(\d+)/im.exec(headersText);
    const resetMatch = /^x-ratelimit-reset:\s*(\d+)/im.exec(headersText);
    return {
      remaining: remainingMatch ? Number(remainingMatch[1]) : null,
      resetEpochSeconds: resetMatch ? Number(resetMatch[1]) : null
    };
  }

  function formatRateLimitTime(resetEpochSeconds) {
    if (!Number.isFinite(resetEpochSeconds)) {
      return '';
    }
    try {
      return new Date(resetEpochSeconds * 1000).toLocaleTimeString();
    } catch (_err) {
      return '';
    }
  }

  function formatGitHubError(status, responseText, rawHeaders) {
    let apiMessage = '';
    try {
      const parsed = JSON.parse(responseText || '{}');
      apiMessage = parsed.message || '';
    } catch (_err) {
      apiMessage = '';
    }
    const rate = parseRateLimitHeaders(rawHeaders);
    const resetTime = formatRateLimitTime(rate.resetEpochSeconds);

    if (status === 401) {
      return 'GitHub Token 无效或已过期，请在设置中更新 Token。';
    }
    if (status === 403 || status === 429) {
      if (rate.remaining === 0) {
        return `GitHub API 速率限制已耗尽${resetTime ? `（预计 ${resetTime} 重置）` : ''}。可在设置中添加只读 GitHub Token 将限额提升至 5000 次/小时。`;
      }
      return `GitHub 拒绝访问 (HTTP ${status})${apiMessage ? `: ${apiMessage}` : ''}`;
    }
    if (status === 404) {
      return '未找到对应仓库或对比引用（Commit / Tag / 分支）。若这是私有仓库，请在设置中配置具备只读权限的 GitHub Token。';
    }
    if (status === 422) {
      return `对比参数无效 (HTTP 422)${apiMessage ? `: ${apiMessage}` : ''}`;
    }
    return `GitHub API 请求失败 (HTTP ${status})${apiMessage ? `: ${apiMessage}` : ''}`;
  }

  function describeProviderError(error) {
    if (typeof error === 'string') return error.trim();
    const fields = [error?.message, error?.code, error?.type].filter(value => typeof value === 'string' && value.trim());
    return [...new Set(fields)].join(' · ') || '服务返回了错误。';
  }

  function extractAiErrorMessage(responseText) {
    const raw = String(responseText || '').trim();
    if (!raw.startsWith('{')) {
      return '';
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) return describeProviderError(parsed.error);
      if (parsed && typeof parsed.message === 'string') {
        return parsed.message.trim();
      }
    } catch {
      return '';
    }
    return '';
  }

  function formatAiError(status, responseText, provider = {}, streamErrorMessage = '') {
    const raw = String(responseText || '').trimStart();
    const isHtml = /^<(?:!doctype\s+html|html|head|body)\b/i.test(raw);
    const isPlainHttpError = status >= 400 && !/^(?:[\[{<:]|(?:data|event|id|retry):)/.test(raw);
    const providerError = status >= 400 || !streamErrorMessage ? extractAiErrorMessage(raw) : '';
    const message = String(streamErrorMessage || providerError).trim();
    const haystack = [message, providerError, isPlainHttpError ? raw.slice(0, 2000) : ''].join(' ').toLowerCase();
    const providerName = String(provider.name || 'AI 服务').trim();
    const model = String(provider.model || '').trim();
    const modelLabel = model ? `模型 "${model}"` : '当前模型';
    const prefix = `[${providerName}] `;
    const detail = message ? `：${message}` : '';
    const httpLabel = status >= 400 ? `（HTTP ${status}）` : '';

    if (status === 402 || /payment required|insufficient[ _-](?:credit|quota|balance)|billing_hard_limit|余额不足/.test(haystack)) {
      return `${prefix}账号额度不足或需要付费${httpLabel}，请检查服务商账单与额度。`;
    }

    if (status === 401 || /(?:invalid|incorrect|missing).{0,20}(?:api key|token)|unauthorized|authentication failed/.test(haystack)) {
      return `${prefix}API Key 无效或没有权限，请在设置中重新填写 Key。`;
    }
    if (status === 403) {
      if (/quota|billing|balance|insufficient_quota|额度|余额/.test(haystack)) {
        return `${prefix}账号额度不足或未开通计费，请检查服务商后台。`;
      }
      return `${prefix}请求被拒绝（HTTP 403）${detail}，请确认 Key 权限或服务商策略。`;
    }
    if (status === 404 || /(?:model|engine).{0,40}(?:not found|not exist|does not exist|unknown)|no such model|invalid model/.test(haystack)) {
      return `${prefix}找不到 ${modelLabel} 或接口地址，请核对模型名与 Endpoint。`;
    }
    if (status === 429 || /rate limit|too many requests|quota|限流|请求过多|额度/.test(haystack)) {
      return `${prefix}触发限流或额度用尽，请稍后重试，或在设置中切换服务/模型。`;
    }
    if (status === 413 || /request (?:entity|body) too large|payload too large/.test(haystack)) {
      return `${prefix}请求体过大。可在设置中降低「Diff 字符预算」，或勾选「仅基于 Commit 摘要」。`;
    }
    if (/context.{0,30}(?:length|window|token)|maximum context|too many tokens|reduce the length|prompt.{0,20}too long|input.{0,20}too long|token.{0,20}(?:limit|maximum|exceed)|上下文/.test(haystack)) {
      return `${prefix}输入超过${modelLabel}的上下文上限。可在设置中降低「Diff 字符预算」，或勾选「仅基于 Commit 摘要」。`;
    }
    if (isHtml) {
      return `${prefix}接口返回了 HTML 页面而不是 AI 响应，通常是 Endpoint 写错、代理拦截或需要先登录。`;
    }
    if (status === 400) {
      return `${prefix}请求参数被拒绝（HTTP 400）${detail}，请核对模型名、接口协议与请求格式。`;
    }
    if (status >= 500) {
      return `${prefix}服务端错误（HTTP ${status}）${detail}，请稍后重试或切换服务。`;
    }
    if (message) {
      return `${prefix}${message}`;
    }
    return `${prefix}请求失败（HTTP ${status}）`;
  }

  function validateAiCompletion(response, provider, finalChunk, streamError, receivedStop) {
    const errorMessage = finalChunk.errorMessage || streamError;
    if (response.status < 200 || response.status >= 300 || errorMessage) {
      throw new Error(formatAiError(response.status, response.responseText, provider, errorMessage));
    }
    if (!receivedStop && !finalChunk.done) {
      throw new Error(formatAiError(response.status, response.responseText, provider, '响应提前结束，未收到完成标记。请重新生成。'));
    }
  }

  function createDefaultSettings() {
    return {
      activeProviderId: '',
      providers: [],
      language: 'auto',
      languageExplicit: false,
      maxPatchChars: DEFAULT_MAX_PATCH_CHARS,
      customPrompt: '',
      githubToken: ''
    };
  }

  function loadSettings() {
    try {
      const raw = GM_getValue(PREFS_STORE_NAME, null);
      if (!raw || typeof raw !== 'object') {
        return createDefaultSettings();
      }
      const providers = Array.isArray(raw.providers)
        ? raw.providers.map((item) => ({
            id: String(item.id || ''),
            name: String(item.name || ''),
            type: item.type === 'anthropic' ? 'anthropic' : 'openai',
            endpoint: String(item.endpoint || ''),
            apiKey: String(item.apiKey || ''),
            model: String(item.model || '')
          }))
        : [];
      const activeProviderId = providers.some((item) => item.id === raw.activeProviderId)
        ? raw.activeProviderId
        : (providers[0] ? providers[0].id : '');
      const allowedLanguages = new Set(['auto', 'zh-CN', 'zh-TW', 'en']);
      const languageExplicit = raw.languageExplicit === true;
      const language = languageExplicit && allowedLanguages.has(raw.language) ? raw.language : 'auto';
      return {
        activeProviderId,
        providers,
        language,
        languageExplicit,
        maxPatchChars: Number.isFinite(Number(raw.maxPatchChars)) && Number(raw.maxPatchChars) > 0
          ? Math.floor(Number(raw.maxPatchChars))
          : DEFAULT_MAX_PATCH_CHARS,
        customPrompt: String(raw.customPrompt || ''),
        githubToken: String(raw.githubToken || '')
      };
    } catch (_err) {
      return createDefaultSettings();
    }
  }

  function saveSettings(settings) {
    GM_setValue(PREFS_STORE_NAME, settings);
  }

  function loadCache(storeName = CACHE_STORE_NAME) {
    try {
      const raw = GM_getValue(storeName, {});
      return raw && typeof raw === 'object' ? raw : {};
    } catch (_err) {
      return {};
    }
  }

  function saveCacheEntry(cacheKey, entry) {
    const current = loadCache();
    current[cacheKey] = {
      markdown: entry.markdown,
      stats: entry.stats,
      revision: entry.revision,
      etag: entry.etag,
      updatedAt: Date.now()
    };
    GM_setValue(CACHE_STORE_NAME, pruneCacheEntries(current));
  }

  function gmFetchText(options) {
    let settled = false;
    let reqHandle = null;
    const promise = new Promise((resolve, reject) => {
      reqHandle = GM_xmlhttpRequest({
        method: options.method || 'GET',
        url: options.url,
        headers: options.headers || {},
        data: options.data,
        timeout: options.timeout || 90000,
        onprogress(event) {
          if (!settled && options.onProgress && typeof event.responseText === 'string') {
            options.onProgress(event.responseText, event);
          }
        },
        onload(response) {
          if (settled) {
            return;
          }
          settled = true;
          resolve(response);
        },
        onerror(err) {
          if (settled) {
            return;
          }
          settled = true;
          const detail = err && (err.error || err.statusText || (err.status ? `HTTP ${err.status}` : ''));
          reject(new Error(detail
            ? `网络请求失败（${detail}），请检查 Endpoint、本地代理或 Tampermonkey 跨域授权`
            : '网络请求失败，请检查接口地址、代理网络，或确认是否允许了 Tampermonkey 跨域授权窗口'));
        },
        ontimeout() {
          if (settled) {
            return;
          }
          settled = true;
          const timeoutErr = new Error('请求超时，请检查网络连接、代理设置或减小 Diff 字符预算');
          timeoutErr.isTimeout = true;
          reject(timeoutErr);
        },
        onabort() {
          if (settled) {
            return;
          }
          settled = true;
          const abortErr = new Error('已取消生成');
          abortErr.isAbort = true;
          reject(abortErr);
        }
      });
    });
    return {
      promise,
      abort() {
        if (!settled && reqHandle && typeof reqHandle.abort === 'function') {
          reqHandle.abort();
        }
      }
    };
  }

  function isDarkThemeActive() {
    if (typeof document === 'undefined') {
      return false;
    }
    const mode = document.documentElement.dataset.colorMode;
    if (mode === 'dark') {
      return true;
    }
    if (mode === 'light') {
      return false;
    }
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function applyShadowStyles(shadowRoot, cssText) {
    if (typeof CSSStyleSheet !== 'undefined' && 'adoptedStyleSheets' in shadowRoot) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        shadowRoot.adoptedStyleSheets = [sheet];
        return;
      } catch (_err) {
        // Fall back to <style> inside Shadow DOM if adoptedStyleSheets fails.
      }
    }
    const styleNode = document.createElement('style');
    styleNode.textContent = cssText;
    shadowRoot.appendChild(styleNode);
  }

  function createEl(tagName, props = {}, children = []) {
    const element = document.createElement(tagName);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) {
        continue;
      }
      if (key === 'className') {
        element.className = value;
      } else if (key === 'text') {
        element.textContent = value;
      } else if (key === 'dataset') {
        for (const [dataKey, dataVal] of Object.entries(value)) {
          element.dataset[dataKey] = dataVal;
        }
      } else if (key in element && key !== 'list') {
        element[key] = value;
      } else {
        element.setAttribute(key, value === true ? '' : String(value));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) {
        continue;
      }
      element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return element;
  }

  function renderInlineTokensToNode(parentNode, tokens) {
    for (const token of tokens) {
      if (token.type === 'text') {
        parentNode.appendChild(document.createTextNode(token.text.replace(/&lt;|&#96;|&#126;/g,
          entity => ({ '&lt;': '<', '&#96;': '`', '&#126;': '~' })[entity])));
      } else if (token.type === 'code') {
        const codeEl = document.createElement('code');
        codeEl.textContent = token.text;
        parentNode.appendChild(codeEl);
      } else if (token.type === 'strong') {
        const strongEl = document.createElement('strong');
        renderInlineTokensToNode(strongEl, token.children);
        parentNode.appendChild(strongEl);
      } else if (token.type === 'em') {
        const emEl = document.createElement('em');
        renderInlineTokensToNode(emEl, token.children);
        parentNode.appendChild(emEl);
      } else if (token.type === 'del') {
        const delEl = document.createElement('del');
        renderInlineTokensToNode(delEl, token.children);
        parentNode.appendChild(delEl);
      } else if (token.type === 'link') {
        const linkEl = document.createElement('a');
        linkEl.href = token.href;
        linkEl.target = '_blank';
        linkEl.rel = 'noopener noreferrer';
        linkEl.textContent = token.text;
        parentNode.appendChild(linkEl);
      }
    }
  }

  function createFlowFigure(flow, language) {
    const rows = {
      sequence: [[0], [1], [2]],
      decision: [[0], [1], [2, 3]],
      beforeAfter: [[0], [1, 2], [3]]
    }[flow.kind];
    const edges = flowEdges(flow.kind, language);
    const description = edges.map(({ from, to, label }) =>
      [flow.labels[from], label, flow.labels[to]].filter(Boolean).join(' → ')).join(' / ');
    const figure = createEl('figure', { className: 'flow-figure', role: 'img', 'aria-label': description });
    const svgNamespace = 'http://www.w3.org/2000/svg';
    for (const [index, row] of rows.entries()) {
      if (index > 0) {
        const previous = rows[index - 1];
        const connector = document.createElementNS(svgNamespace, 'svg');
        connector.setAttribute('class', 'flow-connector');
        connector.setAttribute('viewBox', '0 0 100 22');
        connector.setAttribute('preserveAspectRatio', 'none');
        connector.setAttribute('aria-hidden', 'true');
        for (const { from, to } of edges.filter(edge => row.includes(edge.to))) {
          const start = 100 * (previous.indexOf(from) + 0.5) / previous.length;
          const end = 100 * (row.indexOf(to) + 0.5) / row.length;
          const line = document.createElementNS(svgNamespace, 'path');
          line.setAttribute('d', `M ${start} 0 V 11 H ${end} V 22`);
          connector.appendChild(line);
        }
        figure.appendChild(connector);
      }
      const stage = createEl('div', { className: 'flow-row' });
      for (const position of row) {
        const branch = edges.find(edge => edge.to === position && edge.label);
        const node = createEl('div', { className: 'flow-node' });
        if (branch) node.appendChild(createEl('span', { className: 'flow-branch', text: branch.label }));
        node.appendChild(document.createTextNode(flow.labels[position]));
        stage.appendChild(node);
      }
      figure.appendChild(stage);
    }
    return figure;
  }

  function renderMarkdownSafely(container, markdownText, flowDiagram = null) {
    container.replaceChildren();
    const blocks = parseMarkdownAst(markdownText);
    if (blocks.length === 0) {
      return;
    }
    const flow = normalizeFlowDiagram(flowDiagram);
    let flowBlock;
    if (flow) {
      const source = flowchartMermaid(flow, flowDiagram.language);
      const candidates = blocks.filter(block => block.type === 'codeblock' && block.lang === 'mermaid' && block.text === source);
      if (candidates.length === 1 && markdownText.includes('```mermaid\n' + source + '\n```')) {
        flowBlock = candidates[0];
      }
    }
    const fragment = document.createDocumentFragment();
    for (const block of blocks) {
      if (block.type === 'heading') {
        const tagName = `h${Math.min(6, Math.max(1, block.level))}`;
        const headingEl = document.createElement(tagName);
        renderInlineTokensToNode(headingEl, block.children);
        fragment.appendChild(headingEl);
      } else if (block === flowBlock) {
        try {
          fragment.appendChild(createFlowFigure(flow, flowDiagram.language));
        } catch {
          // The report already contains the same steps as text.
        }
      } else if (block.type === 'codeblock') {
        const preEl = document.createElement('pre');
        const codeEl = document.createElement('code');
        codeEl.textContent = block.text;
        preEl.appendChild(codeEl);
        fragment.appendChild(preEl);
      } else if (block.type === 'hr') {
        fragment.appendChild(document.createElement('hr'));
      } else if (block.type === 'blockquote') {
        const quoteEl = document.createElement('blockquote');
        renderInlineTokensToNode(quoteEl, block.children);
        fragment.appendChild(quoteEl);
      } else if (block.type === 'ul' || block.type === 'ol') {
        const listEl = document.createElement(block.type);
        for (const itemTokens of block.items) {
          const liEl = document.createElement('li');
          renderInlineTokensToNode(liEl, itemTokens);
          listEl.appendChild(liEl);
        }
        fragment.appendChild(listEl);
      } else if (block.type === 'paragraph') {
        const paraEl = document.createElement('p');
        renderInlineTokensToNode(paraEl, block.children);
        fragment.appendChild(paraEl);
      }
    }
    container.appendChild(fragment);
  }

  function createStrandsOrb() {
    function svgElement(tag, attributes, children = []) {
      const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      element.append(...children);
      return element;
    }
    function gradient(tag, attributes, stops) {
      return svgElement(tag, attributes, stops.map(([offset, color, opacity = 1]) =>
        svgElement('stop', { offset, 'stop-color': color, 'stop-opacity': opacity })));
    }
    const path = (d, fill) => svgElement('path', { d, fill });
    const disc = { cx: 50, cy: 50, r: 49 };
    const defs = svgElement('defs', {}, [
      svgElement('clipPath', { id: 'orb-disc' }, [svgElement('circle', disc)]),
      svgElement('filter', { id: 'orb-frost', x: '-15%', y: '-60%', width: '130%', height: '220%' }, [
        svgElement('feGaussianBlur', { stdDeviation: 1.05 })
      ]),
      gradient('radialGradient', { id: 'orb-glass', cx: '.43', cy: '.36', r: '.66' }, [
        [0, 'var(--glass-center)'], ['77%', 'var(--glass-body)'],
        ['94%', 'var(--glass-rim)'], [1, 'var(--glass-edge)']
      ]),
      gradient('linearGradient', { id: 'orb-warm', x2: '.1', y2: '1' }, [
        [0, '#d95b56'], ['37%', '#dd6359'], ['72%', '#ffa24c', .93], [1, '#ffe0b3', .64]
      ]),
      gradient('linearGradient', { id: 'orb-cool', x2: '.85', y2: '.32' }, [
        [0, '#193d9b'], ['18%', '#3569fa'], ['40%', '#93f1ff', .84],
        ['62%', '#ffe0b3', .76], ['85%', '#588fff'], [1, '#3569fa', .30]
      ]),
      gradient('linearGradient', { id: 'orb-core' }, [
        [0, '#ffa24c', .82], ['26%', '#ffe0b3'], ['48%', 'var(--strand-core)'],
        ['70%', '#c0ddff', .95], [1, '#6a93ff', .40]
      ]),
      gradient('radialGradient', { id: 'orb-bloom' }, [
        [0, 'var(--strand-core)', .95], ['38%', '#ffdbba', .78], ['73%', '#a2bffc', .3], [1, '#8eabf8', 0]
      ])
    ]);
    const warm = svgElement('g', { class: 'strand-warm' }, [
      path('M-7 49 C14 60 26 47 39 40 S62 33 76 44 Q88 52 107 47 C84 54 68 47 52 50 S12 60 -7 51Z', '#d95b565e'),
      path('M-7 49 C15 59 24 47 40 40 S61 37 76 45 Q90 52 107 47 C85 55 71 48 54 52 S14 58 -7 51Z', 'url(#orb-warm)')
    ]);
    const cool = svgElement('g', { class: 'strand-cool' }, [
      svgElement('ellipse', { cx: 49, cy: 55, rx: 50, ry: 9, fill: 'url(#orb-bloom)' }),
      path('M-5 61 C14 43 27 61 41 60 S69 44 82 46 Q95 49 105 42 C91 56 81 48 68 55 S38 68 23 59 Q8 53 -5 65Z', 'url(#orb-cool)'),
      path('M-6 60 C17 44 27 63 43 61 C62 59 71 46 86 47 Q97 47 105 43 C87 54 75 47 62 56 S29 65 19 58 Q8 53 -6 62Z', '#93f1ff5c')
    ]);
    const seam = svgElement('g', { class: 'strand-core' }, [
      path('M-6 52 Q9 46 26 51 C47 57 54 49 71 49 S92 53 106 46 C89 58 72 50 56 54 S27 56 17 53 Q6 49 -6 56Z', 'url(#orb-core)')
    ]);
    return svgElement('svg', { class: 'strands-orb', viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false' }, [
      defs, svgElement('circle', { ...disc, fill: 'url(#orb-glass)' }),
      svgElement('g', { 'clip-path': 'url(#orb-disc)' }, [
        svgElement('g', { filter: 'url(#orb-frost)' }, [warm, cool, seam])
      ]),
      svgElement('path', { d: 'M5 35 A47 47 0 0 1 43 3 M96 62 A47 47 0 0 1 88 78',
        stroke: 'var(--glass-glint)', opacity: .42, 'stroke-width': 1.1, fill: 'none', 'stroke-linecap': 'round' })
    ]);
  }

  const STRANDS_CSS = `
    .strands-orb {
      --glass-center: #f7f8fb; --glass-body: #eaebf0;
      --glass-rim: #d5d7dd; --glass-edge: #f1eff0;
      --glass-glint: #fff; --strand-core: #ffedc6;
    }
    :host([data-theme="dark"]) .strands-orb {
      --glass-center: #101015; --glass-body: #0a0b0e;
      --glass-rim: #1d1e24; --glass-edge: #777781;
      --glass-glint: #96959b; --strand-core: #fffff1;
    }
    @media (prefers-reduced-motion: no-preference) {
      :host([data-generating]) .strands-orb g[class] { transform-origin: 50px 51px; }
      :host([data-generating]) .strand-warm { animation: strand-warm 3.7s ease-in-out infinite alternate; }
      :host([data-generating]) .strand-cool { animation: strand-cool 2.9s ease-in-out infinite alternate; }
      :host([data-generating]) .strand-core { animation: strand-core 3.3s ease-in-out infinite alternate; }
      :host([data-drawer-open]) .strands-orb g[class] { animation-play-state: paused; }
      @keyframes strand-warm {
        from { transform: translateX(-3px) rotate(-1deg) scale(1.06, 1.18); }
        to { transform: translateX(5px) rotate(2deg) scale(1.1, .43); }
      }
      @keyframes strand-cool {
        from { transform: translateX(2px) scale(1.03, 1.1); }
        to { transform: translateX(-3px) scale(1.08, -.9); }
      }
      @keyframes strand-core {
        from { transform: rotate(-1.5deg) scaleY(.8); }
        to { transform: rotate(1.8deg) scaleY(1.18); }
      }
    }
  `;

  const TRIGGER_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      vertical-align: middle;
      --gh-btn-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      --gh-btn-font-size: 12px;
      --gh-btn-font-weight: 500;
      --gh-btn-line-height: 20px;
      --gh-btn-height: 28px;
      --gh-btn-radius: 6px;
      --gh-btn-border-width: 1px;
      --gh-btn-border-style: solid;
      --gh-btn-padding-inline: 10px;
    }
    :host(.is-floating) {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483630;
    }
    .btn-trigger {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: var(--gh-btn-height);
      padding-inline: var(--gh-btn-padding-inline);
      font-family: var(--gh-btn-font-family);
      font-size: var(--gh-btn-font-size);
      font-weight: var(--gh-btn-font-weight);
      line-height: var(--gh-btn-line-height);
      border-radius: var(--gh-btn-radius);
      border: var(--gh-btn-border-width) var(--gh-btn-border-style) var(--border);
      background: var(--bg);
      color: var(--fg);
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .btn-trigger:hover { background: var(--bg-hover); border-color: var(--border-hover); }
    .btn-trigger:active { transform: scale(0.97); }
    @media (prefers-reduced-motion: reduce) {
      .btn-trigger { transition: none; transform: none; }
    }
    .btn-trigger.floating {
      --orb-size: 44px;
      position: relative;
      box-sizing: border-box;
      min-inline-size: var(--orb-size);
      max-inline-size: 12em;
      overflow: hidden;
      height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2);
      font-size: 13px;
      font-weight: 500;
    }
    .floating .trigger-caption {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
    }
    .floating .strands-orb {
      pointer-events: none;
      position: absolute;
      inset-inline-end: -1px;
      top: 50%;
      width: var(--orb-size);
      height: var(--orb-size);
      opacity: 0;
      transform: translateY(-50%) scale(.72);
    }
    :host([data-generating]) .floating {
      max-inline-size: var(--orb-size);
      height: var(--orb-size);
      padding-inline: 0;
      background: transparent;
      border-color: transparent;
      box-shadow: 0 2px 7px rgba(31, 35, 40, .18);
    }
    :host([data-generating]) .trigger-caption { opacity: 0; transform: translateX(8px); }
    :host([data-generating]) .strands-orb { opacity: 1; transform: translateY(-50%) scale(1); }
    .floating:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    @media (prefers-reduced-motion: no-preference) {
      .btn-trigger.floating {
        transition: max-inline-size .36s cubic-bezier(.22, 1, .36, 1), height .28s ease,
          padding-inline .32s ease, box-shadow .28s ease, background-color .24s ease, border-color .24s ease;
      }
      .floating .strands-orb, .floating .trigger-caption { transition: opacity .2s ease, transform .28s ease; }
    }
    ${STRANDS_CSS}
    .spark { color: var(--accent); font-size: 13px; line-height: 1; }
    :host([data-theme="light"]) {
      --bg: var(--gh-btn-bg, #f6f8fa);
      --bg-hover: var(--gh-btn-hover-bg, #eff2f5);
      --fg: var(--gh-btn-fg, #1f2328);
      --border: var(--gh-btn-border, rgba(31, 35, 40, 0.15));
      --border-hover: var(--gh-btn-hover-border, rgba(31, 35, 40, 0.25));
      --accent: #0969da;
    }
    :host([data-theme="dark"]) {
      --bg: var(--gh-btn-bg, #21262d);
      --bg-hover: var(--gh-btn-hover-bg, #30363d);
      --fg: var(--gh-btn-fg, #e6edf3);
      --border: var(--gh-btn-border, rgba(240, 246, 252, 0.14));
      --border-hover: var(--gh-btn-hover-border, rgba(240, 246, 252, 0.28));
      --accent: #58a6ff;
    }
  `;

  const DRAWER_CSS = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      font-size: 14px;
      line-height: 1.5;
    }
    :host([data-theme="light"]) {
      --surface: #ffffff;
      --surface-subtle: #f6f8fa;
      --surface-hover: #eef1f4;
      --fg: #1f2328;
      --fg-muted: #59636e;
      --border: #d1d9e0;
      --control-bg: #f6f8fa;
      --control-bg-hover: #eff2f5;
      --overlay-bg: #ffffff;
      --overlay-shadow: 0 0 0 1px rgba(209, 217, 224, 0.65), 0 6px 12px -3px rgba(37, 41, 46, 0.04), 0 6px 18px 0 rgba(37, 41, 46, 0.12);
      --accent: #0969da;
      --accent-fg: #ffffff;
      --accent-hover: #0757b8;
      --danger: #cf222e;
      --warn-bg: #fff8c5;
      --warn-border: #d4a72c;
      --warn-fg: #6a4d00;
      --ok-bg: #dafbe1;
      --ok-fg: #1a7f37;
      --code-bg: #eff1f3;
      --shadow: 0 12px 36px rgba(31, 35, 40, 0.22);
    }
    :host([data-theme="dark"]) {
      --surface: #0d1117;
      --surface-subtle: #161b22;
      --surface-hover: #21262d;
      --fg: #e6edf3;
      --fg-muted: #9198a1;
      --border: #30363d;
      --control-bg: #21262d;
      --control-bg-hover: #30363d;
      --overlay-bg: #161b22;
      --overlay-shadow: 0 0 0 1px #30363d, 0 8px 24px rgba(1, 4, 9, 0.65);
      --accent: #2f81f7;
      --accent-fg: #ffffff;
      --accent-hover: #388bfd;
      --danger: #f85149;
      --warn-bg: rgba(187, 128, 9, 0.16);
      --warn-border: rgba(210, 153, 34, 0.45);
      --warn-fg: #e3b341;
      --ok-bg: rgba(46, 160, 67, 0.16);
      --ok-fg: #3fb950;
      --code-bg: rgba(110, 118, 129, 0.25);
      --shadow: 0 12px 40px rgba(0, 0, 0, 0.65);
    }
    * { box-sizing: border-box; }
    .backdrop {
      position: fixed;
      inset: 0;
      margin: 0;
      padding: 0;
      border: 0;
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      color: inherit;
      font: inherit;
      z-index: 2147483640;
      background: rgba(0, 0, 0, 0.45);
      display: flex;
      justify-content: flex-end;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 180ms;
    }
    .backdrop.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
    }
    .backdrop:not([open]) { display: none; }
    @supports (transition-behavior: allow-discrete) {
      .backdrop:not([open]) {
        transition: opacity 180ms ease, visibility 0s linear 180ms, display 180ms allow-discrete, overlay 180ms allow-discrete;
      }
    }
    .backdrop::backdrop { background: transparent; }
    .drawer {
      width: min(760px, 100vw);
      height: 100vh;
      background: var(--surface);
      color: var(--fg);
      border-left: 1px solid var(--border);
      box-shadow: var(--shadow);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      opacity: 0;
      transform: translate3d(28px, 0, 0);
      will-change: transform, opacity;
      transition: transform 180ms cubic-bezier(0.4, 0, 1, 1), opacity 160ms ease;
    }
    .backdrop.open .drawer {
      opacity: 1;
      transform: translate3d(0, 0, 0);
      transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
    }
    @media (prefers-reduced-motion: reduce) {
      .backdrop, .backdrop:not([open]), .drawer { transition: none !important; transform: none !important; }
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      background: var(--surface-subtle);
    }
    .title-wrap { min-width: 0; }
    .title {
      font-size: 15px;
      font-weight: 600;
      margin: 0;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .repo-badge {
      font-size: 12px;
      font-weight: 500;
      color: var(--fg-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      display: block;
    }
    .header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .provider-select { width: auto; min-width: 132px; max-width: 190px; }
    @media (max-width: 480px) {
      .header { flex-direction: column; align-items: stretch; gap: 8px; padding: 10px 14px; }
      .header-actions .provider-select { flex: 1; min-width: 0; max-width: none; }
      .header-actions .gh-overlay.align-right { left: 0; right: auto; }
    }
    .body {
      flex: 1;
      overflow-y: auto;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .stack-grow { flex: 1; }
    .hidden { display: none !important; }
    .card {
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
    }
    .compare-grid {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      gap: 8px;
      align-items: end;
    }
    @media (max-width: 600px) {
      .compare-grid { grid-template-columns: 1fr; }
      .swap-btn { justify-self: start; }
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: var(--fg-muted);
      margin-bottom: 4px;
    }
    input[type="text"], input[type="password"], input[type="number"], select, textarea {
      width: 100%;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      font: inherit;
      font-size: 13px;
    }
    textarea { min-height: 70px; resize: vertical; }
    input:focus, select:focus, textarea:focus {
      outline: 2px solid var(--accent);
      outline-offset: -1px;
    }
    .secret-row { display: flex; align-items: center; gap: 6px; }
    .secret-row input { flex: 1; }
    .secret-masked { -webkit-text-security: disc; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover:not(:disabled) { background: var(--surface-hover); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      background: var(--accent);
      border-color: transparent;
      color: var(--accent-fg);
    }
    .btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
    .btn-danger { color: var(--danger); }
    .btn-sm { padding: 4px 9px; font-size: 12px; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .mt-8 { margin-top: 8px; }
    .mt-10 { margin-top: 10px; }
    .mb-8 { margin-bottom: 8px; }
    .section-title { display: block; margin-bottom: 8px; font-weight: 600; }
    .checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      font-size: 12px;
      font-weight: 500;
      color: var(--fg-muted);
      cursor: pointer;
    }
    .checkbox-label input { width: auto; }
    .banner {
      padding: 9px 12px;
      border-radius: 6px;
      font-size: 12.5px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
    }
    .banner.warn {
      background: var(--warn-bg);
      border-color: var(--warn-border);
      color: var(--warn-fg);
    }
    .banner.error {
      border-color: var(--danger);
      color: var(--danger);
    }
    .banner.ok {
      background: var(--ok-bg);
      color: var(--ok-fg);
    }
    .banner.loading {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--fg-muted);
    }
    .diagnostics > summary {
      width: fit-content;
      padding-block: 3px;
      color: var(--fg-muted);
      font-size: 13px;
      cursor: pointer;
    }
    .diagnostics > summary:hover { color: var(--fg); }
    .diagnostics :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .ai-thinking-row {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .ai-spark-pulse {
      color: var(--accent);
      font-size: 13px;
      line-height: 1;
      flex-shrink: 0;
      animation: gh-ai-spark 1.8s ease-in-out infinite;
    }
    .ai-shimmer-text {
      background: linear-gradient(90deg, var(--fg-muted) 0%, var(--fg) 45%, var(--fg-muted) 90%);
      background-size: 200% 100%;
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      animation: gh-ai-shimmer 2s linear infinite;
    }
    .ai-dots {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }
    .ai-dot {
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: var(--accent);
      opacity: 0.35;
      animation: gh-ai-dot 1.2s ease-in-out infinite;
    }
    .ai-dot:nth-child(2) { animation-delay: 0.2s; }
    .ai-dot:nth-child(3) { animation-delay: 0.4s; }
    .thinking-state {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 10px 4px;
    }
    .thinking-head {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 13px;
      font-weight: 500;
    }
    .skeleton-stack { display: flex; flex-direction: column; gap: 9px; }
    .skeleton-line {
      height: 11px;
      border-radius: 6px;
      background: linear-gradient(90deg, var(--surface-subtle) 0%, var(--surface-hover) 50%, var(--surface-subtle) 100%);
      background-size: 200% 100%;
      animation: gh-ai-shimmer 1.8s ease-in-out infinite;
    }
    .skeleton-line.w-78 { width: 78%; }
    .skeleton-line.w-94 { width: 94%; }
    .skeleton-line.w-56 { width: 56%; }
    @keyframes gh-ai-spark {
      0%, 100% { opacity: 0.55; transform: scale(0.92); }
      50% { opacity: 1; transform: scale(1.08); }
    }
    @keyframes gh-ai-shimmer {
      0% { background-position: 100% 0; }
      100% { background-position: -100% 0; }
    }
    @keyframes gh-ai-dot {
      0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
      40% { opacity: 1; transform: translateY(-2px); }
    }
    @media (prefers-reduced-motion: reduce) {
      .ai-spark-pulse, .ai-dot, .skeleton-line { animation: none !important; }
      .ai-shimmer-text { animation: none !important; background: none; color: var(--fg-muted); -webkit-text-fill-color: currentColor; }
    }
    .stats-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12px;
      color: var(--fg-muted);
    }
    .stat-pill {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--surface-subtle);
      border: 1px solid var(--border);
    }
    .output-box {
      flex: 1;
      min-height: 220px;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px 18px;
      background: var(--surface);
      overflow-wrap: anywhere;
    }
    .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 {
      margin: 14px 0 8px;
      line-height: 1.3;
      font-weight: 600;
    }
    .markdown-body h1:first-child, .markdown-body h2:first-child, .markdown-body h3:first-child { margin-top: 0; }
    .markdown-body p { margin: 8px 0; }
    .markdown-body ul, .markdown-body ol { margin: 8px 0; padding-left: 22px; }
    .markdown-body li { margin: 4px 0; }
    .markdown-body code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 85%;
      padding: 2px 5px;
      border-radius: 4px;
      background: var(--code-bg);
    }
    .markdown-body pre {
      margin: 10px 0;
      padding: 10px 12px;
      border-radius: 6px;
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      overflow-x: auto;
    }
    .markdown-body pre code { padding: 0; background: transparent; font-size: 12px; }
    .flow-figure {
      max-width: 32rem;
      margin: 12px auto;
      padding: 12px 4px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface-subtle);
    }
    .flow-row {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      justify-items: center;
    }
    .flow-node {
      position: relative;
      width: min(calc(100% - 8px), 18rem);
      display: grid;
      align-content: center;
      gap: 2px;
      padding: 6px 8px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      color: var(--fg);
      font-size: 13px;
      line-height: 1.45;
      text-align: center;
      overflow-wrap: anywhere;
    }
    .flow-connector { width: 100%; height: 22px; display: block; }
    .flow-connector path { fill: none; stroke: var(--fg-muted); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
    .flow-row:not(:first-child) .flow-node::before {
      content: '';
      position: absolute;
      bottom: calc(100% + 1px);
      left: 50%;
      transform: translateX(-50%);
      border: 4px solid transparent;
      border-top: 6px solid var(--fg-muted);
      border-bottom: 0;
    }
    .flow-branch { color: var(--fg-muted); font-size: 12px; font-weight: 600; }
    .markdown-body blockquote {
      margin: 8px 0;
      padding: 2px 12px;
      border-left: 3px solid var(--border);
      color: var(--fg-muted);
    }
    .markdown-body a { color: var(--accent); text-decoration: none; }
    .markdown-body a:hover { text-decoration: underline; }
    .raw-pre {
      margin: 0;
      white-space: pre-wrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12.5px;
    }
    .diagnostic-output {
      margin: 6px 0 8px;
      padding: 8px 10px;
      max-height: min(36vh, 18rem);
      overflow: auto;
      overflow-wrap: anywhere;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface-subtle);
    }
    .provider-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      margin-bottom: 6px;
    }
    .provider-meta { min-width: 0; }
    .provider-title { font-weight: 600; font-size: 13px; }
    .provider-sub { font-size: 12px; color: var(--fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    @media (max-width: 600px) { .form-grid { grid-template-columns: 1fr; } }
    .hint { font-size: 11.5px; color: var(--fg-muted); margin-top: 4px; }
    .hint-inline { margin-top: 0; }
    .empty-state { color: var(--fg-muted); text-align: center; padding: 36px 16px; font-size: 13px; }
    .gh-menu-wrap { position: relative; }
    .gh-select-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      height: 32px;
      padding: 0 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--control-bg);
      color: var(--fg);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }
    .gh-select-btn:hover { background: var(--control-bg-hover); }
    .gh-select-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: -1px; }
    .gh-select-sm .gh-select-btn { height: 28px; padding: 0 8px; font-size: 12px; }
    .gh-select-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
    .gh-chevron { width: 16px; height: 16px; flex-shrink: 0; fill: var(--fg-muted); }
    .gh-overlay {
      position: absolute;
      top: calc(100% + 6px);
      left: 0;
      min-width: 100%;
      z-index: 30;
      border-radius: 12px;
      background: var(--overlay-bg);
      box-shadow: var(--overlay-shadow);
      padding: 6px;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, -4px, 0) scale(0.985);
      transform-origin: top center;
      transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 140ms;
    }
    .gh-overlay.align-right { left: auto; right: 0; }
    .gh-overlay.open-up {
      top: auto;
      bottom: calc(100% + 6px);
      transform-origin: bottom center;
      transform: translate3d(0, 4px, 0) scale(0.985);
    }
    .gh-overlay.is-open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translate3d(0, 0, 0) scale(1);
      transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1), transform 150ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
    }
    .gh-select-overlay { min-width: max(100%, 210px); max-width: 300px; max-height: 240px; overflow-y: auto; }
    .gh-ref-overlay { width: min(330px, 86vw); padding: 0; overflow: hidden; }
    .gh-ref-control {
      display: flex;
      align-items: center;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      overflow: hidden;
      transition: border-color 0.15s ease;
    }
    .gh-ref-control:focus-within { outline: 2px solid var(--accent); outline-offset: -1px; }
    .gh-ref-control input.gh-ref-input {
      flex: 1;
      min-width: 0;
      height: 30px;
      border: none;
      border-radius: 0;
      background: transparent;
      padding: 4px 8px;
      outline: none;
    }
    .gh-ref-toggle {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 30px;
      border: none;
      border-left: 1px solid var(--border);
      background: var(--control-bg);
      color: var(--fg-muted);
      cursor: pointer;
      flex-shrink: 0;
    }
    .gh-ref-toggle:hover { background: var(--control-bg-hover); color: var(--fg); }
    .gh-ref-header {
      padding: 8px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .gh-segmented {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 4px;
      padding: 2px;
      border-radius: 6px;
      background: var(--surface-subtle);
      border: 1px solid var(--border);
    }
    .gh-seg-btn {
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--fg-muted);
      font: inherit;
      font-size: 11.5px;
      font-weight: 500;
      padding: 3px 6px;
      cursor: pointer;
      white-space: nowrap;
    }
    .gh-seg-btn:hover { color: var(--fg); }
    .gh-seg-btn.is-active {
      background: var(--surface);
      color: var(--fg);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    .gh-ref-filter {
      height: 28px;
      padding: 4px 8px;
      font-size: 12.5px;
    }
    .gh-ref-list {
      max-height: 230px;
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .gh-action-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 6px 8px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--fg);
      font: inherit;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }
    .gh-action-item:hover { background: var(--surface-hover); }
    .gh-action-item.is-selected { font-weight: 600; background: var(--surface-subtle); }
    .gh-item-check { width: 16px; height: 16px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; }
    .gh-item-check svg { width: 14px; height: 14px; fill: var(--fg); }
    .gh-item-icon { width: 14px; height: 14px; flex-shrink: 0; fill: var(--fg-muted); }
    .gh-item-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gh-item-badge {
      font-size: 11px;
      color: var(--fg-muted);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 0 6px;
      line-height: 18px;
      flex-shrink: 0;
    }
    .gh-empty-list { padding: 14px 8px; text-align: center; font-size: 12px; color: var(--fg-muted); }
    @media (prefers-reduced-motion: reduce) {
      .gh-overlay { transition: none !important; transform: none !important; }
    }
  `;

  function initBrowserApp() {
    const state = {
      repo: null,
      settings: loadSettings(),
      refsByRepo: new Map(),
      refsRequest: null,
      viewMode: 'main',
      outputMode: 'rendered',
      editingProviderId: null,
      providerKeyOrigin: '',
      markdown: '',
      stats: null,
      isGenerating: false,
      isEstimating: false,
      activeRequest: null,
      lastRange: null,
      recoverableReport: null,
      rangeLookup: null,
      estimate: null,
      estimateGeneration: 0,
      repoSession: 0,
      diagnosticLines: [],
      lastHref: '',
      lastTheme: ''
    };

    let drawerElements = null;
    let mountObserverTimer = null;
    const openMenus = new Set();

    function syncDiagnosticLog(els = drawerElements) {
      if (!els) return;
      const lines = state.diagnosticLines;
      els.diagnosticCopyBtn.disabled = els.diagnosticClearBtn.disabled = !lines.length;
      if (els.diagnosticDetails.open || !lines.length) {
        els.diagnosticOutput.textContent = lines.length ? lines.join('\n') : '暂无调试日志。';
      }
    }

    // Callers provide fixed messages and counts only. API bodies and errors can contain private data.
    function logDiagnostic(message) {
      const lines = state.diagnosticLines;
      if (lines.length >= 100) lines.shift();
      lines.push(`[${new Date().toLocaleTimeString('en-GB')}] ${message}`);
      syncDiagnosticLog();
    }

    function clearDiagnosticLog() {
      state.diagnosticLines.length = 0;
      syncDiagnosticLog();
    }

    function syncThemeFromBrowser() {
      syncThemeAttributes();
    }

    function watchThemeChanges() {
      if (window.matchMedia) {
        const themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
        if (typeof themeQuery.addEventListener === 'function') {
          themeQuery.addEventListener('change', () => {
            syncThemeFromBrowser();
            window.setTimeout(syncThemeFromBrowser, 0);
          });
        } else if (typeof themeQuery.addListener === 'function') {
          themeQuery.addListener(() => {
            syncThemeFromBrowser();
            window.setTimeout(syncThemeFromBrowser, 0);
          });
        }
      }
    }

    function readGitHubButtonStyle(sourceButton) {
      if (!sourceButton || typeof window.getComputedStyle !== 'function') {
        return {};
      }
      const computed = window.getComputedStyle(sourceButton);
      const styleValue = (property) => computed.getPropertyValue(property).trim();
      const borderColor = styleValue('border-top-color') || styleValue('border-color');
      return {
        '--gh-btn-font-family': styleValue('font-family'),
        '--gh-btn-font-size': styleValue('font-size'),
        '--gh-btn-font-weight': styleValue('font-weight'),
        '--gh-btn-line-height': styleValue('line-height'),
        '--gh-btn-height': styleValue('height'),
        '--gh-btn-radius': styleValue('border-top-left-radius') || styleValue('border-radius'),
        '--gh-btn-border-width': styleValue('border-top-width') || styleValue('border-width'),
        '--gh-btn-border-style': styleValue('border-top-style') || styleValue('border-style'),
        '--gh-btn-padding-inline': styleValue('padding-left'),
        '--gh-btn-bg': styleValue('background-color'),
        '--gh-btn-fg': styleValue('color'),
        '--gh-btn-border': borderColor
      };
    }

    function isEnabledStyleReference(element) {
      if (!element || element.disabled
        || element.getAttribute('aria-disabled') === 'true'
        || element.getAttribute('data-loading') === 'true') {
        return false;
      }
      if (typeof window.getComputedStyle === 'function') {
        return window.getComputedStyle(element).cursor !== 'not-allowed';
      }
      return true;
    }

    function findStyleReference(host) {
      const listItem = host.closest('li[data-gh-ai-changelog="1"]');
      const siblings = listItem && listItem.parentElement
        ? [...listItem.parentElement.children].slice(1)
        : [];
      const siblingButtons = siblings.flatMap((sibling) => [
        ...sibling.querySelectorAll('button, a[data-component="Button"], a[role="button"], summary')
      ]);
      const actionButtons = [...document.querySelectorAll(
        'ul[data-testid="repo-header-actions"] button, ul[data-testid="repo-header-actions"] a[data-component="Button"], #repository-container-header ul.pagehead-actions button, ul.pagehead-actions button'
      )];
      return [...siblingButtons, ...actionButtons].find(isEnabledStyleReference) || null;
    }

    function syncInlineTriggerStyle() {
      const host = document.getElementById(TRIGGER_HOST_ID);
      if (!host || !host.shadowRoot) {
        return;
      }
      const reference = findStyleReference(host);
      if (!reference) {
        return;
      }
      const variables = readGitHubButtonStyle(reference);
      variables['--gh-btn-hover-bg'] = variables['--gh-btn-bg'];
      variables['--gh-btn-hover-border'] = variables['--gh-btn-border'];
      for (const [name, value] of Object.entries(variables)) {
        if (value) {
          host.style.setProperty(name, value);
        }
      }
    }

    function createOcticonSvg(pathData, className = '') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      if (className) {
        svg.setAttribute('class', className);
      }
      const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('d', pathData);
      svg.appendChild(pathEl);
      return svg;
    }

    const ICON_CHEVRON = 'M4.427 7.427l3.396 3.396a.25.25 0 00.354 0l3.396-3.396A.25.25 0 0011.396 7H4.604a.25.25 0 00-.177.427z';
    const ICON_CHECK = 'M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z';
    const ICON_TAG = 'M1 7.775V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.026 5.026a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.752 1.752 0 0 1 1 7.775Zm1.5 0c0 .066.026.13.073.177l6.25 6.25a.25.25 0 0 0 .354 0l5.025-5.025a.25.25 0 0 0 0-.354l-6.25-6.25a.25.25 0 0 0-.177-.073H2.75a.25.25 0 0 0-.25.25ZM6 5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z';
    const ICON_BRANCH = 'M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z';

    function closeAllMenus(exceptMenu = null) {
      let closedAny = false;
      for (const menu of [...openMenus]) {
        if (menu !== exceptMenu && menu.isOpen()) {
          menu.close();
          closedAny = true;
        }
      }
      return closedAny;
    }

    function createPrimerSelect(config = {}) {
      let optionsList = Array.isArray(config.options) ? config.options : [];
      let currentValue = '';
      const changeListeners = [];

      const wrap = createEl('div', {
        className: `gh-menu-wrap${config.compact ? ' gh-select-sm' : ''}${config.className ? ` ${config.className}` : ''}`
      });
      const labelSpan = createEl('span', { className: 'gh-select-label' });
      const triggerBtn = createEl('button', {
        type: 'button',
        id: config.id || '',
        className: 'gh-select-btn',
        'aria-haspopup': 'listbox',
        'aria-expanded': 'false',
        'aria-label': config.ariaLabel || ''
      }, [labelSpan, createOcticonSvg(ICON_CHEVRON, 'gh-chevron')]);
      const overlay = createEl('div', {
        className: `gh-overlay gh-select-overlay${config.alignRight ? ' align-right' : ''}`,
        role: 'listbox'
      });
      wrap.appendChild(triggerBtn);
      wrap.appendChild(overlay);

      function syncLabel() {
        const matched = optionsList.find((opt) => opt.value === currentValue) || optionsList[0];
        labelSpan.textContent = matched ? matched.label : '';
      }

      function renderItems() {
        overlay.replaceChildren();
        for (const opt of optionsList) {
          const selected = opt.value === currentValue;
          const checkWrap = createEl('span', { className: 'gh-item-check' });
          if (selected) {
            checkWrap.appendChild(createOcticonSvg(ICON_CHECK));
          }
          const itemBtn = createEl('button', {
            type: 'button',
            className: `gh-action-item${selected ? ' is-selected' : ''}`,
            role: 'option',
            'aria-selected': selected ? 'true' : 'false'
          }, [checkWrap, createEl('span', { className: 'gh-item-text', text: opt.label })]);
          itemBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            const changed = currentValue !== opt.value;
            currentValue = opt.value;
            syncLabel();
            renderItems();
            controller.close();
            triggerBtn.focus();
            if (changed) {
              for (const listener of changeListeners) {
                listener();
              }
            }
          });
          overlay.appendChild(itemBtn);
        }
      }

      const controller = {
        element: wrap,
        isOpen() {
          return overlay.classList.contains('is-open');
        },
        open() {
          closeAllMenus(controller);
          renderItems();
          const rect = triggerBtn.getBoundingClientRect();
          const shouldFlipUp = typeof window !== 'undefined' && rect.bottom + 240 > window.innerHeight && rect.top > 200;
          overlay.classList.toggle('open-up', shouldFlipUp);
          overlay.classList.add('is-open');
          triggerBtn.setAttribute('aria-expanded', 'true');
          openMenus.add(controller);
        },
        close() {
          overlay.classList.remove('is-open');
          triggerBtn.setAttribute('aria-expanded', 'false');
          openMenus.delete(controller);
        },
        setOptions(nextOptions, preferredValue) {
          optionsList = Array.isArray(nextOptions) ? nextOptions : [];
          if (preferredValue !== undefined && optionsList.some((opt) => opt.value === preferredValue)) {
            currentValue = preferredValue;
          } else if (!optionsList.some((opt) => opt.value === currentValue)) {
            currentValue = optionsList[0] ? optionsList[0].value : '';
          }
          syncLabel();
          if (controller.isOpen()) {
            renderItems();
          }
        },
        addEventListener(eventName, handler) {
          if (eventName === 'change' && typeof handler === 'function') {
            changeListeners.push(handler);
          }
        },
        get value() {
          return currentValue;
        },
        set value(nextVal) {
          const normalized = String(nextVal ?? '');
          if (optionsList.some((opt) => opt.value === normalized)) {
            currentValue = normalized;
          } else if (optionsList[0]) {
            currentValue = optionsList[0].value;
          } else {
            currentValue = '';
          }
          syncLabel();
          if (controller.isOpen()) {
            renderItems();
          }
        }
      };

      triggerBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (controller.isOpen()) {
          controller.close();
        } else {
          controller.open();
        }
      });

      controller.setOptions(optionsList, config.value);
      return controller;
    }

    function createRefPicker(config = {}) {
      let refsData = { tags: [], branches: [], errors: {} };
      let activeTab = 'tags';

      const wrap = createEl('div', { className: 'gh-menu-wrap' });
      const inputEl = createEl('input', {
        type: 'text',
        id: config.id || '',
        className: 'gh-ref-input',
        autocomplete: 'off',
        spellcheck: false,
        placeholder: config.placeholder || 'Tag / Commit SHA / 分支'
      });
      const toggleBtn = createEl('button', {
        type: 'button',
        className: 'gh-ref-toggle',
        'aria-label': '选择 Tag 或分支',
        'aria-expanded': 'false'
      }, [createOcticonSvg(ICON_CHEVRON, 'gh-chevron')]);
      const controlBox = createEl('div', { className: 'gh-ref-control' }, [inputEl, toggleBtn]);

      const tagsTabBtn = createEl('button', { type: 'button', className: 'gh-seg-btn is-active', text: 'Tags (0)' });
      const branchesTabBtn = createEl('button', { type: 'button', className: 'gh-seg-btn', text: 'Branches (0)' });
      const allTabBtn = createEl('button', { type: 'button', className: 'gh-seg-btn', text: '全部' });
      const filterInput = createEl('input', {
        type: 'text',
        className: 'gh-ref-filter',
        autocomplete: 'off',
        spellcheck: false,
        placeholder: '筛选 Tag / 分支...'
      });
      const listEl = createEl('div', { className: 'gh-ref-list', role: 'listbox' });
      const overlay = createEl('div', {
        className: `gh-overlay gh-ref-overlay${config.alignRight ? ' align-right' : ''}`
      }, [
        createEl('div', { className: 'gh-ref-header' }, [
          createEl('div', { className: 'gh-segmented' }, [tagsTabBtn, branchesTabBtn, allTabBtn]),
          filterInput
        ]),
        listEl
      ]);

      wrap.appendChild(controlBox);
      wrap.appendChild(overlay);

      function syncTabs() {
        tagsTabBtn.textContent = `Tags (${refsData.errors.tags && !refsData.tags.length ? '—' : refsData.tags.length})`;
        branchesTabBtn.textContent = `Branches (${refsData.errors.branches && !refsData.branches.length ? '—' : refsData.branches.length})`;
        tagsTabBtn.classList.toggle('is-active', activeTab === 'tags');
        branchesTabBtn.classList.toggle('is-active', activeTab === 'branches');
        allTabBtn.classList.toggle('is-active', activeTab === 'all');
      }

      function renderList(filterQuery = '') {
        syncTabs();
        listEl.replaceChildren();
        const queryLower = filterQuery.trim().toLowerCase();
        const currentVal = inputEl.value.trim();
        const sourceItems = [];

        if (activeTab === 'tags' || activeTab === 'all') {
          for (const name of refsData.tags) {
            sourceItems.push({ name, kind: 'Tag' });
          }
        }
        if (activeTab === 'branches' || activeTab === 'all') {
          for (const name of refsData.branches) {
            sourceItems.push({ name, kind: 'Branch' });
          }
        }

        const filtered = queryLower
          ? sourceItems.filter((item) => item.name.toLowerCase().includes(queryLower))
          : sourceItems;

        if (filtered.length === 0) {
          const emptyText = sourceItems.length === 0
            ? '暂无可选 Tag 或分支，可直接输入 Commit SHA'
            : '无匹配结果，可直接关闭使用已输入的 Commit SHA';
          listEl.appendChild(createEl('div', { className: 'gh-empty-list', text: emptyText }));
          return;
        }

        for (const item of filtered) {
          const selected = item.name === currentVal;
          const checkWrap = createEl('span', { className: 'gh-item-check' });
          if (selected) {
            checkWrap.appendChild(createOcticonSvg(ICON_CHECK));
          }
          const iconSvg = createOcticonSvg(item.kind === 'Tag' ? ICON_TAG : ICON_BRANCH, 'gh-item-icon');
          const textSpan = createEl('span', { className: 'gh-item-text', text: item.name });
          const children = [checkWrap, iconSvg, textSpan];
          if (activeTab === 'all') {
            children.push(createEl('span', { className: 'gh-item-badge', text: item.kind }));
          }
          const rowBtn = createEl('button', {
            type: 'button',
            className: `gh-action-item${selected ? ' is-selected' : ''}`,
            role: 'option',
            'aria-selected': selected ? 'true' : 'false'
          }, children);
          rowBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            inputEl.value = item.name;
            inputEl.dispatchEvent(new Event('change'));
            controller.close();
            inputEl.focus();
          });
          listEl.appendChild(rowBtn);
        }
      }

      const controller = {
        element: wrap,
        input: inputEl,
        isOpen() {
          return overlay.classList.contains('is-open');
        },
        open(initialFilter = '') {
          closeAllMenus(controller);
          if (refsData.tags.length === 0 && refsData.branches.length > 0 && activeTab === 'tags') {
            activeTab = 'branches';
          }
          filterInput.value = initialFilter;
          renderList(filterInput.value);
          overlay.classList.add('is-open');
          toggleBtn.setAttribute('aria-expanded', 'true');
          openMenus.add(controller);
        },
        close() {
          overlay.classList.remove('is-open');
          toggleBtn.setAttribute('aria-expanded', 'false');
          openMenus.delete(controller);
        },
        setRefs(nextRefs) {
          refsData = {
            tags: Array.isArray(nextRefs && nextRefs.tags) ? nextRefs.tags : [],
            branches: Array.isArray(nextRefs && nextRefs.branches) ? nextRefs.branches : [],
            errors: nextRefs?.errors || {}
          };
          if (refsData.tags.length > 0 && activeTab === 'branches' && refsData.branches.length === 0) {
            activeTab = 'tags';
          }
          if (controller.isOpen()) {
            renderList(filterInput.value);
          }
        },
        get value() {
          return inputEl.value;
        },
        set value(nextVal) {
          inputEl.value = String(nextVal ?? '');
          if (controller.isOpen()) {
            renderList(filterInput.value);
          }
        }
      };

      overlay.addEventListener('click', (event) => {
        event.stopPropagation();
      });
      inputEl.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!controller.isOpen()) {
          controller.open('');
        }
      });
      inputEl.addEventListener('input', () => {
        if (!controller.isOpen()) {
          controller.open(inputEl.value);
        } else {
          filterInput.value = inputEl.value;
          renderList(filterInput.value);
        }
      });
      inputEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === 'Tab') {
          controller.close();
        }
      });
      toggleBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (controller.isOpen()) {
          controller.close();
        } else {
          controller.open('');
          filterInput.focus();
        }
      });
      filterInput.addEventListener('input', () => {
        renderList(filterInput.value);
      });
      tagsTabBtn.addEventListener('click', () => {
        activeTab = 'tags';
        renderList(filterInput.value);
      });
      branchesTabBtn.addEventListener('click', () => {
        activeTab = 'branches';
        renderList(filterInput.value);
      });
      allTabBtn.addEventListener('click', () => {
        activeTab = 'all';
        renderList(filterInput.value);
      });

      return controller;
    }

    function syncThemeAttributes() {
      const theme = isDarkThemeActive() ? 'dark' : 'light';
      for (const hostId of [TRIGGER_HOST_ID, FLOATING_HOST_ID, DRAWER_HOST_ID]) {
        const host = document.getElementById(hostId);
        if (host) {
          host.setAttribute('data-theme', theme);
        }
      }
      state.lastTheme = theme;
      syncInlineTriggerStyle();
    }

    function ensureDrawer() {
      if (drawerElements && document.body.contains(drawerElements.host)) {
        return drawerElements;
      }
      const existing = document.getElementById(DRAWER_HOST_ID);
      if (existing) {
        existing.remove();
      }

      const host = document.createElement('div');
      host.id = DRAWER_HOST_ID;
      const shadow = host.attachShadow({ mode: 'open' });
      applyShadowStyles(shadow, DRAWER_CSS);

      const repoBadge = createEl('span', { className: 'repo-badge' });
      const headerProviderSelect = createPrimerSelect({
        id: 'header-provider-select',
        className: 'provider-select',
        ariaLabel: '当前 AI 服务',
        compact: true,
        alignRight: true,
        options: [{ value: '', label: '未配置 AI 服务' }]
      });
      const toggleSettingsBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '设置' });
      const closeBtn = createEl('button', { type: 'button', className: 'btn btn-sm', 'aria-label': '关闭', text: '✕' });

      const baseInput = createRefPicker({
        id: 'base-input',
        placeholder: 'Tag / Commit SHA / 分支'
      });
      const swapRefsBtn = createEl('button', {
        type: 'button',
        className: 'btn btn-sm swap-btn',
        title: '交换起止版本',
        text: '⇄'
      });
      const headInput = createRefPicker({
        id: 'head-input',
        placeholder: 'Tag / Commit SHA / 分支',
        alignRight: true
      });
      const generateBtn = createEl('button', { type: 'button', className: 'btn btn-primary', text: '生成变更日志' });
      const estimateBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '预估输入', title: '根据 GitHub 对比数据预估输入大小' });
      const estimateHint = createEl('div', { className: 'hint hidden', role: 'status' });
      const regenerateBtn = createEl('button', { type: 'button', className: 'btn hidden', text: '重新生成' });
      const restoreReportBtn = createEl('button', { type: 'button', className: 'btn btn-sm hidden', text: '恢复上次完整报告' });
      const abortBtn = createEl('button', { type: 'button', className: 'btn btn-danger hidden', text: '停止生成' });
      const latestTagBtn = createEl('button', {
        type: 'button',
        className: 'btn btn-sm',
        disabled: true,
        title: '使用 GitHub 最新正式版的 Tag；没有正式版时使用列表首个 Tag',
        text: '最新正式版 → 默认分支'
      });
      const refreshRefsBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '刷新引用' });
      const commitsOnlyCheckbox = createEl('input', { type: 'checkbox' });
      const allCommitsCheckbox = createEl('input', { type: 'checkbox' });
      const refsHint = createEl('div', { className: 'hint', text: '正在读取仓库 Tags 与分支...' });
      const statusBanner = createEl('div', { className: 'banner hidden' });
      const diagnosticOutput = createEl('pre', {
        className: 'raw-pre diagnostic-output', role: 'region', 'aria-label': '调试日志内容',
        tabIndex: 0, text: '暂无调试日志。'
      });
      const diagnosticCopyBtn = createEl('button', { type: 'button', className: 'btn btn-sm', disabled: true, text: '复制日志' });
      const diagnosticClearBtn = createEl('button', { type: 'button', className: 'btn btn-sm', disabled: true, text: '清空日志' });
      const diagnosticDetails = createEl('details', { className: 'diagnostics' }, [
        createEl('summary', { text: '调试日志' }),
        diagnosticOutput,
        createEl('div', { className: 'row' }, [diagnosticCopyBtn, diagnosticClearBtn])
      ]);
      const statsBar = createEl('div', { className: 'stats-bar hidden' });
      const reportRangeHint = createEl('div', { className: 'banner warn hidden', role: 'status' });
      const modeRenderedBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '渲染视图' });
      const modeRawBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: 'Markdown 原文' });
      const copyBtn = createEl('button', { type: 'button', className: 'btn btn-sm', disabled: true, text: '复制 Markdown' });
      const includeReleaseFlow = createEl('input', { type: 'checkbox', checked: true });
      const releaseFlowOption = createEl('label', { className: 'checkbox-label hidden' }, [
        includeReleaseFlow, 'Release 正文包含流程图'
      ]);
      const releaseCopyBtn = createEl('button', {
        type: 'button',
        className: 'btn btn-sm',
        disabled: true,
        title: '去掉标题、范围引用和 Scope Note，适合直接粘贴到 GitHub Release',
        text: '复制 Release 正文'
      });
      const downloadBtn = createEl('button', {
        type: 'button',
        className: 'btn btn-sm',
        disabled: true,
        title: '下载完整 Markdown 报告',
        text: '下载 .md'
      });
      const emptyState = createEl('div', {
        className: 'empty-state',
        text: '选择两个 Commit、Tag 或分支后点击「生成变更日志」。'
      });
      const thinkingState = createEl('div', { className: 'thinking-state hidden' }, [
        createEl('div', { className: 'thinking-head' }, [
          createEl('span', { className: 'ai-spark-pulse', text: '✦' }),
          createEl('span', { className: 'ai-shimmer-text', text: 'AI 正在梳理提交与代码变更' }),
          createEl('span', { className: 'ai-dots', 'aria-hidden': 'true' }, [
            createEl('span', { className: 'ai-dot' }),
            createEl('span', { className: 'ai-dot' }),
            createEl('span', { className: 'ai-dot' })
          ])
        ]),
        createEl('div', { className: 'skeleton-stack', 'aria-hidden': 'true' }, [
          createEl('div', { className: 'skeleton-line w-78' }),
          createEl('div', { className: 'skeleton-line w-94' }),
          createEl('div', { className: 'skeleton-line w-56' })
        ])
      ]);
      const renderedOutput = createEl('div', { className: 'markdown-body hidden' });
      const rawOutput = createEl('pre', { className: 'raw-pre hidden' });

      const mainView = createEl('div', { className: 'stack stack-grow' }, [
        createEl('div', { className: 'card' }, [
          createEl('div', { className: 'compare-grid' }, [
            createEl('div', {}, [
              createEl('label', { htmlFor: 'base-input', text: 'Base（旧版本 / 起点）' }),
              baseInput.element
            ]),
            swapRefsBtn,
            createEl('div', {}, [
              createEl('label', { htmlFor: 'head-input', text: 'Head（新版本 / 终点）' }),
              headInput.element
            ])
          ]),
          createEl('div', { className: 'row-between mt-10' }, [
            createEl('div', { className: 'row' }, [generateBtn, regenerateBtn, abortBtn, restoreReportBtn, estimateBtn, latestTagBtn, refreshRefsBtn]),
            createEl('label', { className: 'checkbox-label' }, [
              commitsOnlyCheckbox,
              '仅基于 Commit 摘要（跳过 Diff）'
            ]),
            createEl('label', { className: 'checkbox-label', title: '按需分页读取提交，可能增加 GitHub 请求和 AI 输入量' }, [
              allCommitsCheckbox,
              '超过 250 条时补齐提交'
            ])
          ]),
          refsHint,
          estimateHint
        ]),
        statusBanner,
        diagnosticDetails,
        statsBar,
        createEl('div', { className: 'row-between' }, [
          createEl('div', { className: 'row' }, [modeRenderedBtn, modeRawBtn]),
          createEl('div', { className: 'row' }, [copyBtn, releaseCopyBtn, downloadBtn, releaseFlowOption])
        ]),
        reportRangeHint,
        createEl('div', { className: 'output-box' }, [emptyState, thinkingState, renderedOutput, rawOutput])
      ]);

      const newProviderBtn = createEl('button', { type: 'button', className: 'btn btn-sm btn-primary', text: '+ 添加 AI 服务' });
      const providersList = createEl('div');
      const editorTitle = createEl('strong', { text: '添加 AI 服务' });
      const provName = createEl('input', { type: 'text', id: 'prov-name', placeholder: '例如：DeepSeek' });
      const provType = createPrimerSelect({
        id: 'prov-type',
        ariaLabel: '协议类型',
        alignRight: true,
        options: [
          { value: 'openai', label: 'OpenAI Compatible (/chat/completions)' },
          { value: 'anthropic', label: 'Anthropic Messages (/v1/messages)' }
        ]
      });
      const provEndpoint = createEl('input', {
        type: 'text',
        id: 'prov-endpoint',
        placeholder: 'https://api.openai.com/v1/chat/completions'
      });
      const provModel = createEl('input', {
        type: 'text',
        id: 'prov-model',
        placeholder: 'gpt-4o-mini / deepseek-chat'
      });
      const loadModelsBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '读取模型' });
      const modelSelect = createEl('select', { className: 'hidden', 'aria-label': '可用模型' });
      const provKey = createEl('input', {
        type: 'text',
        id: 'prov-key',
        className: 'secret-masked',
        autocomplete: 'off',
        spellcheck: false,
        'data-1p-ignore': 'true',
        'data-lpignore': 'true',
        placeholder: '填写 API Key（仅保存在本地油猴存储）'
      });
      const toggleProvKeyBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '显示' });
      const saveProviderBtn = createEl('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '保存服务' });
      const testProviderBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '测试连接' });
      const cancelProviderBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '取消' });
      const providerTestBanner = createEl('div', { className: 'banner hidden mt-8' });

      const presetButtons = [
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'openrouterFree' }, text: 'OpenRouter (Free)' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'gemini' }, text: 'Gemini' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'groq' }, text: 'Groq' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'siliconflowFree' }, text: '硅基流动 (Free)' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'openai' }, text: 'OpenAI' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'deepseek' }, text: 'DeepSeek' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'anthropic' }, text: 'Claude' }),
        createEl('button', { type: 'button', className: 'btn btn-sm', dataset: { preset: 'ollama' }, text: 'Ollama' })
      ];

      const providerEditor = createEl('div', { className: 'card hidden' }, [
        createEl('div', { className: 'mb-8' }, [editorTitle]),
        createEl('div', { className: 'row mb-8' }, presetButtons),
        createEl('div', { className: 'form-grid' }, [
          createEl('div', {}, [createEl('label', { htmlFor: 'prov-name', text: '服务名称' }), provName]),
          createEl('div', {}, [createEl('label', { htmlFor: 'prov-type', text: '协议类型' }), provType.element]),
          createEl('div', {}, [createEl('label', { htmlFor: 'prov-endpoint', text: 'API Endpoint' }), provEndpoint]),
          createEl('div', {}, [
            createEl('label', { htmlFor: 'prov-model', text: '模型名称' }),
            createEl('div', { className: 'secret-row' }, [provModel, loadModelsBtn]),
            modelSelect
          ])
        ]),
        createEl('div', { className: 'mt-8' }, [
          createEl('label', { htmlFor: 'prov-key', text: 'API Key' }),
          createEl('div', { className: 'secret-row' }, [provKey, toggleProvKeyBtn])
        ]),
        createEl('div', { className: 'row mt-10' }, [saveProviderBtn, testProviderBtn, cancelProviderBtn]),
        providerTestBanner
      ]);

      const prefLanguage = createPrimerSelect({
        id: 'pref-language',
        ariaLabel: '输出语言',
        options: [
          { value: 'auto', label: `跟随浏览器语言（自动 · ${detectBrowserLanguage()}）` },
          { value: 'zh-CN', label: '简体中文' },
          { value: 'zh-TW', label: '繁體中文' },
          { value: 'en', label: 'English' }
        ]
      });
      const prefBudget = createEl('input', {
        type: 'number',
        id: 'pref-budget',
        min: '4000',
        max: '200000',
        step: '2000'
      });
      const prefGithubToken = createEl('input', {
        type: 'text',
        id: 'pref-github-token',
        className: 'secret-masked',
        autocomplete: 'off',
        spellcheck: false,
        'data-1p-ignore': 'true',
        'data-lpignore': 'true',
        placeholder: '可选只读 PAT（用于私有库或突破 60 次/小时限流）'
      });
      const toggleGithubTokenBtn = createEl('button', { type: 'button', className: 'btn btn-sm', text: '显示' });
      const prefCustomPrompt = createEl('textarea', {
        id: 'pref-custom-prompt',
        placeholder: '例如：突出对 Android 兼容性的影响，列出具体模块名'
      });
      const savePrefsBtn = createEl('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '保存偏好设置' });
      const prefsSavedHint = createEl('span', { className: 'hint hint-inline' });

      const settingsView = createEl('div', { className: 'stack hidden' }, [
        createEl('div', { className: 'card' }, [
          createEl('div', { className: 'row-between mb-8' }, [
            createEl('strong', { text: '已配置的 AI 服务' }),
            newProviderBtn
          ]),
          providersList
        ]),
        providerEditor,
        createEl('div', { className: 'card' }, [
          createEl('strong', { className: 'section-title', text: '生成偏好与 GitHub 访问' }),
          createEl('div', { className: 'form-grid' }, [
            createEl('div', {}, [createEl('label', { htmlFor: 'pref-language', text: '输出语言' }), prefLanguage.element]),
            createEl('div', {}, [createEl('label', { htmlFor: 'pref-budget', text: 'Diff 字符预算' }), prefBudget])
          ]),
          createEl('div', { className: 'mt-8' }, [
            createEl('label', { htmlFor: 'pref-github-token', text: '可选 GitHub Token（只读 PAT）' }),
            createEl('div', { className: 'secret-row' }, [prefGithubToken, toggleGithubTokenBtn])
          ]),
          createEl('div', { className: 'mt-8' }, [
            createEl('label', { htmlFor: 'pref-custom-prompt', text: '自定义补充提示词（可选）' }),
            prefCustomPrompt
          ]),
          createEl('div', { className: 'row mt-10' }, [savePrefsBtn, prefsSavedHint])
        ])
      ]);

      const backdrop = createEl('dialog', { className: 'backdrop', 'aria-modal': 'true', 'aria-label': 'GitHub AI Changelog' }, [
        createEl('div', { className: 'drawer' }, [
          createEl('div', { className: 'header' }, [
            createEl('div', { className: 'title-wrap' }, [
              createEl('h2', { className: 'title', text: '✦ AI 变更日志' }),
              repoBadge
            ]),
            createEl('div', { className: 'header-actions' }, [
              headerProviderSelect.element,
              toggleSettingsBtn,
              closeBtn
            ])
          ]),
          createEl('div', { className: 'body' }, [mainView, settingsView])
        ])
      ]);

      shadow.appendChild(backdrop);
      document.body.appendChild(host);

      drawerElements = {
        host,
        shadow,
        backdrop,
        repoBadge,
        headerProviderSelect,
        toggleSettingsBtn,
        closeBtn,
        mainView,
        settingsView,
        baseInput,
        headInput,
        swapRefsBtn,
        refsHint,
        generateBtn,
        estimateBtn,
        estimateHint,
        regenerateBtn,
        restoreReportBtn,
        abortBtn,
        latestTagBtn,
        refreshRefsBtn,
        commitsOnlyCheckbox,
        allCommitsCheckbox,
        statusBanner,
        diagnosticDetails,
        diagnosticOutput,
        diagnosticCopyBtn,
        diagnosticClearBtn,
        statsBar,
        modeRenderedBtn,
        modeRawBtn,
        copyBtn,
        releaseCopyBtn,
        includeReleaseFlow,
        releaseFlowOption,
        reportRangeHint,
        downloadBtn,
        emptyState,
        thinkingState,
        renderedOutput,
        rawOutput,
        newProviderBtn,
        providersList,
        providerEditor,
        editorTitle,
        provName,
        provType,
        provEndpoint,
        provModel,
        modelSelect,
        loadModelsBtn,
        provKey,
        toggleProvKeyBtn,
        saveProviderBtn,
        testProviderBtn,
        cancelProviderBtn,
        providerTestBanner,
        prefLanguage,
        prefBudget,
        prefGithubToken,
        toggleGithubTokenBtn,
        prefCustomPrompt,
        savePrefsBtn,
        prefsSavedHint
      };

      bindDrawerEvents(drawerElements);
      syncThemeAttributes();
      return drawerElements;
    }

    function setBanner(bannerEl, text, kind = 'info') {
      bannerEl.setAttribute('aria-live', kind === 'loading' ? 'off' : 'polite');
      if (!text) {
        bannerEl.className = 'banner hidden';
        bannerEl.replaceChildren();
        return;
      }
      if (kind === 'loading') {
        bannerEl.className = 'banner loading';
        bannerEl.replaceChildren(
          createEl('span', { className: 'ai-thinking-row' }, [
            createEl('span', { className: 'ai-spark-pulse', text: '✦' }),
            createEl('span', { className: 'ai-shimmer-text', text }),
            createEl('span', { className: 'ai-dots', 'aria-hidden': 'true' }, [
              createEl('span', { className: 'ai-dot' }),
              createEl('span', { className: 'ai-dot' }),
              createEl('span', { className: 'ai-dot' })
            ])
          ])
        );
        return;
      }
      bannerEl.className = `banner ${kind === 'warn' || kind === 'error' || kind === 'ok' ? kind : ''}`.trim();
      bannerEl.textContent = text;
    }

    function renderStats(statsBar, stats) {
      statsBar.replaceChildren();
      if (!stats) {
        statsBar.classList.add('hidden');
        return;
      }
      const pills = [
        `${stats.returnedCommits}${stats.commitsTruncated ? ` / ${stats.totalCommits}` : ''} commits`,
        `${stats.listedFiles} files (+${stats.totalAdditions}/-${stats.totalDeletions})`,
        stats.commitsOnly
          ? '仅 Commit 模式'
          : `已纳入 ${stats.includedPatchCount} 个 Patch${stats.filteredNoiseCount ? ` · 已过滤 ${stats.filteredNoiseCount} 个噪声文件` : ''}`
      ];
      if (Number.isFinite(stats.estimatedTokens)) pills.push(`输入 ${stats.promptChars} 字符 · 约 ${stats.estimatedTokens} tokens`);
      for (const label of pills) {
        const span = document.createElement('span');
        span.className = 'stat-pill';
        span.textContent = label;
        statsBar.appendChild(span);
      }
      statsBar.classList.remove('hidden');
    }

    function syncExportControls(els) {
      const report = state.lastRange;
      els.restoreReportBtn.classList.toggle('hidden', state.isGenerating || !state.recoverableReport);
      const canExport = Boolean(state.markdown && report && !state.isGenerating);
      const notice = reportRangeWarning(report, state.repo?.repoFullName, els.baseInput.value, els.headInput.value,
        state.repo?.commitSha && !els.rangeEdited);
      els.copyBtn.disabled = !canExport;
      els.releaseCopyBtn.disabled = !canExport || Boolean(notice);
      els.releaseFlowOption.classList.toggle('hidden', !canExport || !state.stats?.flowDiagram);
      els.includeReleaseFlow.disabled = els.releaseCopyBtn.disabled;
      els.downloadBtn.disabled = !canExport;
      if (els.reportRangeHint.textContent !== notice) els.reportRangeHint.textContent = notice;
      els.reportRangeHint.classList.toggle('hidden', !notice);
    }

    function discardEstimate(els) {
      state.estimateGeneration++;
      state.estimate = null;
      if (els) {
        els.generateBtn.textContent = '生成变更日志';
        els.estimateHint.textContent = '';
        els.estimateHint.classList.add('hidden');
      }
    }

    function setCompareRange(els, base, head) {
      if (els.baseInput.value !== base || els.headInput.value !== head) discardEstimate(els);
      els.baseInput.value = base;
      els.headInput.value = head;
      syncExportControls(els);
    }

    function updateOutputView() {
      const els = ensureDrawer();
      const hasMarkdown = Boolean(state.markdown);
      const showThinking = state.isGenerating && !state.isEstimating && !hasMarkdown;
      els.estimateBtn.disabled = state.isGenerating || !state.repo;
      syncExportControls(els);
      els.regenerateBtn.classList.toggle('hidden', !hasMarkdown || state.isGenerating);
      els.emptyState.classList.toggle('hidden', hasMarkdown || showThinking);
      els.thinkingState.classList.toggle('hidden', !showThinking);

      if (state.outputMode === 'raw') {
        els.modeRawBtn.classList.add('btn-primary');
        els.modeRenderedBtn.classList.remove('btn-primary');
        els.renderedOutput.classList.add('hidden');
        els.rawOutput.classList.toggle('hidden', !hasMarkdown);
        els.rawOutput.textContent = state.markdown;
      } else {
        els.modeRenderedBtn.classList.add('btn-primary');
        els.modeRawBtn.classList.remove('btn-primary');
        els.rawOutput.classList.add('hidden');
        els.renderedOutput.classList.toggle('hidden', !hasMarkdown);
        if (hasMarkdown) {
          const preview = linkReportCommits(state.markdown, state.stats?.commitLinks, state.lastRange?.repoFullName);
          renderMarkdownSafely(els.renderedOutput, preview, state.lastRange ? state.stats?.flowDiagram : null);
        } else {
          els.renderedOutput.replaceChildren();
        }
      }
    }

    function syncProviderSelects() {
      const els = ensureDrawer();
      const selectEl = els.headerProviderSelect;
      if (state.settings.providers.length === 0) {
        selectEl.setOptions([{ value: '', label: '未配置 AI 服务' }], '');
        return;
      }
      selectEl.setOptions(
        state.settings.providers.map((provider) => ({
          value: provider.id,
          label: `${provider.name} (${provider.model})`
        })),
        state.settings.activeProviderId
      );
    }

    function renderProvidersList() {
      const els = ensureDrawer();
      const container = els.providersList;
      container.replaceChildren();

      if (state.settings.providers.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'hint';
        empty.textContent = '尚未添加任何 AI 服务，请点击右上角「+ 添加 AI 服务」。';
        container.appendChild(empty);
        return;
      }

      for (const provider of state.settings.providers) {
        const item = document.createElement('div');
        item.className = 'provider-item';

        const meta = document.createElement('div');
        meta.className = 'provider-meta';
        const title = document.createElement('div');
        title.className = 'provider-title';
        title.textContent = provider.id === state.settings.activeProviderId
          ? `${provider.name}（当前使用）`
          : provider.name;
        const sub = document.createElement('div');
        sub.className = 'provider-sub';
        sub.textContent = `${provider.type} · ${provider.model} · ${provider.endpoint}`;
        meta.appendChild(title);
        meta.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'row';

        if (provider.id !== state.settings.activeProviderId) {
          const useBtn = document.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'btn btn-sm';
          useBtn.textContent = '设为当前';
          useBtn.addEventListener('click', () => {
            state.settings.activeProviderId = provider.id;
            saveSettings(state.settings);
            syncProviderSelects();
            renderProvidersList();
          });
          actions.appendChild(useBtn);
        }

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-sm';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', () => openProviderEditor(provider));
        actions.appendChild(editBtn);

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn btn-sm btn-danger';
        deleteBtn.textContent = '删除';
        deleteBtn.addEventListener('click', () => {
          state.settings.providers = state.settings.providers.filter((entry) => entry.id !== provider.id);
          if (state.settings.activeProviderId === provider.id) {
            state.settings.activeProviderId = state.settings.providers[0] ? state.settings.providers[0].id : '';
          }
          saveSettings(state.settings);
          syncProviderSelects();
          renderProvidersList();
        });
        actions.appendChild(deleteBtn);

        item.appendChild(meta);
        item.appendChild(actions);
        container.appendChild(item);
      }
    }

    function openProviderEditor(existingProvider) {
      const els = ensureDrawer();
      clearModelChoices(els);
      state.editingProviderId = existingProvider ? existingProvider.id : null;
      els.editorTitle.textContent = existingProvider ? '编辑 AI 服务' : '添加 AI 服务';
      els.provName.value = existingProvider ? existingProvider.name : '';
      els.provType.value = existingProvider ? existingProvider.type : 'openai';
      els.provEndpoint.value = existingProvider ? existingProvider.endpoint : '';
      els.provModel.value = existingProvider ? existingProvider.model : '';
      els.provKey.value = existingProvider ? existingProvider.apiKey : '';
      state.providerKeyOrigin = providerEndpointOrigin(els.provType.value, els.provEndpoint.value);
      els.provKey.classList.add('secret-masked');
      els.toggleProvKeyBtn.textContent = '显示';
      els.providerEditor.classList.remove('hidden');
    }

    function syncSettingsView() {
      const els = ensureDrawer();
      els.prefLanguage.value = state.settings.language;
      els.prefBudget.value = String(state.settings.maxPatchChars);
      els.prefGithubToken.value = state.settings.githubToken;
      els.prefGithubToken.classList.add('secret-masked');
      els.toggleGithubTokenBtn.textContent = '显示';
      els.prefCustomPrompt.value = state.settings.customPrompt;
      els.prefsSavedHint.textContent = '';
      renderProvidersList();
    }

    function switchView(mode) {
      closeAllMenus();
      const els = ensureDrawer();
      state.viewMode = mode;
      const isSettings = mode === 'settings';
      els.mainView.classList.toggle('hidden', isSettings);
      els.settingsView.classList.toggle('hidden', !isSettings);
      els.toggleSettingsBtn.textContent = isSettings ? '返回对比' : '设置';
      if (isSettings) {
        syncSettingsView();
        if (state.settings.providers.length === 0) {
          openProviderEditor(null);
        }
      } else {
        resetProviderFeedback(els);
      }
    }

    function buildGitHubHeaders() {
      const headers = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      };
      if (state.settings.githubToken) {
        headers.Authorization = `Bearer ${state.settings.githubToken}`;
      }
      return headers;
    }

    async function fetchRepoRefs(forceRefresh = false) {
      const repo = state.repo;
      if (!repo) return;
      const els = ensureDrawer();
      const cached = state.refsByRepo.get(repo.repoFullName);
      const request = Symbol();
      state.refsRequest = request;
      if (cached && !forceRefresh && !Object.keys(cached.errors).length) {
        populateRefsDatalist(cached);
        return;
      }
      els.refsHint.textContent = '正在读取仓库引用…';
      const webUrls = buildWebRefsUrls(repo.owner, repo.repo);
      const apiUrls = buildRefsApiUrls(repo.owner, repo.repo);
      const headers = buildGitHubHeaders();
      const refsData = await loadRepoRefLists(cached, forceRefresh, async (kind) => {
        const urlKey = kind + 'Url';
        if (typeof fetch === 'function') {
          try {
            const response = await fetch(webUrls[urlKey], { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
            const names = response.ok && parseGitHubRefsPayload(await response.text());
            if (Array.isArray(names)) return names;
          } catch {
          }
        }
        const response = await gmFetchText({ url: apiUrls[urlKey], headers, timeout: 20000 }).promise;
        if (response.status < 200 || response.status >= 300) {
          throw new Error(formatGitHubError(response.status, response.responseText, response.responseHeaders));
        }
        const names = parseGitHubRefsPayload(response.responseText);
        if (!names) throw new Error('引用列表格式无效');
        return names;
      });
      if (state.refsRequest !== request || state.repo?.repoFullName !== repo.repoFullName) return;
      state.refsByRepo.set(repo.repoFullName, refsData);
      populateRefsDatalist(refsData);
    }

    function populateRefsDatalist(refsData) {
      const els = ensureDrawer();
      els.baseInput.setRefs(refsData);
      els.headInput.setRefs(refsData);
      const { tags = [], branches = [], errors } = refsData;
      if (!els.rangeEdited && !state.rangeLookup && !els.baseInput.value && !els.headInput.value) {
        if (tags.length >= 2) {
          setCompareRange(els, tags[1], tags[0]);
        } else if (tags.length === 1 && branches.length) {
          setCompareRange(els, tags[0], branches[0]);
        }
      }
      const descriptions = Object.entries({ tags: 'Tag', branches: '分支' }).map(([kind, label]) => {
        if (errors[kind]) {
          const retained = refsData[kind] ? `（保留上次 ${refsData[kind].length} 个）` : '';
          return `${label}加载失败${retained}：${errors[kind]}`;
        }
        return `${label} ${refsData[kind].length} 个`;
      });
      const failed = Object.keys(errors).length > 0;
      els.refreshRefsBtn.textContent = failed ? '重试失败引用' : '刷新引用';
      els.refsHint.textContent = descriptions.join('；') + '。也可手动输入引用。';
    }

    function initializeRange(els, repo) {
      const context = JSON.stringify([repo.repoFullName, repo.compareBase, repo.compareHead, repo.commitSha]);
      if (els.rangeContext === context) return;
      els.rangeContext = context;
      els.rangeEdited = false;
      els.allCommitsCheckbox.disabled = Boolean(repo.commitSha);
      els.baseInput.input.placeholder = repo.commitSha ? '自动使用第一父提交' : els.headInput.input.placeholder;
      if (repo.commitSha) {
        setCompareRange(els, '', repo.commitSha);
        return;
      }
      const saved = GM_getValue(rangeStorageKey(repo.repoFullName), null);
      const range = initialRepoRange(repo, saved);
      setCompareRange(els, range.base, range.head);
    }

    function rangeStorageKey(repoFullName) {
      return 'githubAiChangelogRangeV1:' + repoFullName.toLowerCase();
    }

    function rememberSuccessfulRange(repoFullName, base, head, revision, singleCommit) {
      state.recoverableReport = null;
      state.lastRange = { repoFullName, base, head, revision, singleCommit: Boolean(singleCommit) };
      if (!singleCommit) GM_setValue(rangeStorageKey(repoFullName), { base, head });
    }

    function setGeneratingState(isGenerating) {
      const els = ensureDrawer();
      if (isGenerating && !state.isEstimating && state.lastRange && state.markdown) {
        state.recoverableReport = { range: state.lastRange, markdown: state.markdown, stats: state.stats };
      }
      state.isGenerating = isGenerating;
      syncFloatingTrigger();
      els.generateBtn.disabled = isGenerating || !state.repo;
      els.latestTagBtn.disabled = isGenerating || !state.repo;
      els.regenerateBtn.classList.toggle('hidden', isGenerating || !state.markdown);
      els.abortBtn.classList.toggle('hidden', !isGenerating);
      updateOutputView();
    }

    async function runGenerate(bypassCache = false, estimateOnly = false) {
      if (!state.repo || state.isGenerating) {
        return;
      }
      const els = ensureDrawer();
      state.rangeLookup = null;
      const repoFullName = state.repo.repoFullName;
      const singleSha = !els.rangeEdited && state.repo.commitSha;
      let base = els.baseInput.value.trim();
      let head = els.headInput.value.trim();

      const repoSession = state.repoSession;
      const log = message => {
        if (state.repoSession === repoSession) logDiagnostic(message);
      };
      const startedAt = Date.now();
      log(estimateOnly ? '开始预估输入' : bypassCache ? '开始重新生成（跳过报告缓存）' : '开始生成变更日志');
      if (!singleSha && (!base || !head)) {
        log('范围检查失败：缺少 Base 或 Head');
        setBanner(els.statusBanner, '请同时填写 Base 与 Head（Commit SHA、Tag 或分支名）。', 'warn');
        return;
      }
      if (base === head) {
        log('范围检查失败：Base 与 Head 相同');
        setBanner(els.statusBanner, 'Base 与 Head 不能相同，请选择两个不同的提交或标签。', 'warn');
        return;
      }

      const activeProvider = state.settings.providers.find(
        (entry) => entry.id === state.settings.activeProviderId
      );
      if (!activeProvider && !estimateOnly) {
        log('配置检查失败：尚未选择 AI 服务');
        setBanner(els.statusBanner, '请先在设置中至少配置一个 AI 服务。', 'warn');
        switchView('settings');
        openProviderEditor(null);
        return;
      }

      const commitsOnly = els.commitsOnlyCheckbox.checked;
      const allCommits = !singleSha && els.allCommitsCheckbox.checked;
      const { owner, repo } = state.repo;
      const { language, maxPatchChars, customPrompt } = state.settings;
      const browserLanguage = detectBrowserLanguage();
      const snapshot = !estimateOnly && !bypassCache ? state.estimate : null;
      discardEstimate(els);
      const estimateGeneration = state.estimateGeneration;
      const cacheKey = estimateOnly ? '' : buildCacheKey(
        owner,
        repo,
        singleSha ? '' : base,
        singleSha || head,
        activeProvider.id,
        snapshot?.promptContext.grounding.localeCode ?? resolveOutputLanguage(language, browserLanguage).localeCode,
        commitsOnly,
        {
          provider: activeProvider,
          singleCommit: Boolean(singleSha),
          allCommits,
          maxPatchChars,
          customPrompt
        }
      );

      const cachedEntry = cacheKey && !bypassCache
        ? loadCache()[cacheKey] ?? loadCache(LEGACY_TEXT_CACHE_STORE_NAME)[cacheKey] : null;
      const freshCache = isCacheEntryFresh(cachedEntry);
      const cachedRevision = readCachedRevision(cachedEntry);
      const cachedCommit = cachedEntry?.stats?.singleCommit;
      function useCommitRange(range) {
        base = range.base;
        head = range.head;
        // Resolving a parent completes the selected range. A user edit while loading takes precedence.
        if (!els.rangeEdited) {
          els.baseInput.value = base;
          els.headInput.value = head;
          syncExportControls(els);
        }
      }
      function showCachedReport() {
        const restored = restoreCachedChangelog(cachedEntry);
        log(cachedCommit && cachedEntry.stats.listedFiles === 0 ? '命中报告缓存，此提交没有文件变更'
          : restored.flowDiagram ? '命中报告缓存，已恢复流程图'
          : '命中报告缓存，报告无可恢复的流程图。可重新生成以记录模型输出的检查结果。');
        state.markdown = restored.markdown;
        state.stats = cachedEntry.stats ? {
          ...cachedEntry.stats,
          flowDiagram: restored.flowDiagram,
          commitLinks: restored.markdown === cachedEntry.markdown ? cachedEntry.stats.commitLinks : []
        } : null;
        rememberSuccessfulRange(repoFullName, base, head, compareRevision(base, head) || cachedRevision, singleSha);
        renderStats(els.statsBar, state.stats);
        updateOutputView();
        setBanner(
          els.statusBanner,
          `已命中本地缓存结果（缓存于 ${formatCacheAge(cachedEntry.updatedAt)}），可点击「重新生成」向 AI 重新请求。`,
          'ok'
        );
      }
      if (freshCache && singleSha && singleSha.length === 40 && cachedCommit?.head === singleSha
        && (cachedCommit.base === '空树' || /^[a-f0-9]{40}$/.test(cachedCommit.base))) {
        useCommitRange(cachedCommit);
        showCachedReport();
        return;
      }
      if (!singleSha && freshCache && compareRevision(base, head)) {
        showCachedReport();
        return;
      }
      if (!estimateOnly && !bypassCache) {
        log(freshCache ? '找到报告缓存，正在核对版本' : cachedEntry ? '报告缓存已过期' : '未找到报告缓存');
      }

      state.isEstimating = estimateOnly;
      setGeneratingState(true);
      if (!estimateOnly) {
        state.markdown = '';
        state.stats = null;
        state.lastRange = null;
        renderStats(els.statsBar, null);
      }
      updateOutputView();

      let progressTimer = null;
      let phaseText = singleSha ? '正在读取当前提交及其文件变更' : `正在拉取 ${base}...${head} 的 GitHub 对比数据`;
      let phaseKind = 'loading';
      let receivedChars = 0;
      let stage = singleSha ? 'GitHub 提交详情' : 'GitHub 对比';
      const formatElapsed = () => {
        const totalSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
      };
      const renderProgress = () => {
        if (!state.isGenerating || state.repoSession !== repoSession) {
          return;
        }
        const pieces = [phaseText, formatElapsed()];
        if (receivedChars > 0) {
          pieces.push(`已接收 ${receivedChars} 字符`);
        }
        const text = pieces.join(' · ');
        const shimmerText = phaseKind === 'loading'
          ? els.statusBanner.querySelector('.ai-shimmer-text')
          : null;
        if (shimmerText) {
          shimmerText.textContent = text;
          return;
        }
        setBanner(els.statusBanner, text, phaseKind);
      };
      const setPhase = (text, kind = 'loading') => {
        phaseText = text;
        phaseKind = kind;
        renderProgress();
      };
      progressTimer = setInterval(renderProgress, 1000);
      const staleCacheNote = cachedEntry?.markdown && !freshCache ? '本地缓存已过期，' : '';
      setPhase(snapshot ? '正在使用本次预估的数据' : staleCacheNote + phaseText);
      log(snapshot ? '复用本次预估的对比数据' : singleSha ? '正在读取当前提交的变更' : '正在读取 GitHub 对比数据');

      try {
        let revision = snapshot?.revision;
        let etag = snapshot?.etag;
        let compareData;
        const headers = buildGitHubHeaders();
        async function requestCompare(url, requestHeaders = headers) {
          const request = gmFetchText({ url, headers: requestHeaders, timeout: 45000 });
          state.activeRequest = request;
          const response = await request.promise;
          if (state.repoSession !== repoSession) throw new Error('仓库已切换');
          log(`${stage} · HTTP ${Number(response.status)}`);
          if (response.status !== 304 && (response.status < 200 || response.status >= 300)) {
            throw new Error(formatGitHubError(response.status, response.responseText, response.responseHeaders));
          }
          return response;
        }
        if (singleSha && !snapshot) {
          const result = await loadSingleCommitComparison(owner, repo, singleSha, requestCompare);
          if (state.repoSession !== repoSession) return;
          useCommitRange(result);
          compareData = result.compareData;
          revision = compareRevision(base, head);
          const parents = compareData.parentCount;
          log(parents === 0 ? '首次提交：以空树为基准' : parents > 1 ? '合并提交：以第一父提交为基准' : '以当前提交的父提交为基准');
        } else if (!snapshot) {
          const validationTag = freshCache && cachedRevision && cachedEntry.etag;
          const compareRes = await requestCompare(buildCompareApiUrl(owner, repo, base, head),
            validationTag ? { ...headers, 'If-None-Match': validationTag } : headers);
          if (compareRes.status === 304 && validationTag) {
            showCachedReport();
            return;
          }
          compareData = JSON.parse(compareRes.responseText);
          revision = compareRevision(base, head, compareData);
          const priorReport = state.lastRange || state.recoverableReport?.range;
          if (revision && reportMatchesRange(priorReport, repoFullName, base, head)) {
            priorReport.latestRevision = revision;
          }
          if (compareData.total_commits === 0 && !compareData.files?.length) {
            log('对比结果为空');
            throw new Error(`${base} 与 ${head} 之间没有差异（total_commits = 0）。请检查起止顺序是否正确。`);
          }
          etag = /^etag:[ \t]*([^\r\n]+)/im.exec(compareRes.responseHeaders || '')?.[1].trim();
        }
        if (freshCache && (singleSha ? cachedCommit?.base === base && cachedCommit?.head === head
          : revision && cachedRevision === revision)) {
          showCachedReport();
          return;
        }
        if (allCommits && compareData && compareData.total_commits > compareData.commits?.length) {
          stage = 'GitHub 提交分页';
          if (!revision) throw new Error('无法确定对比两端的提交 SHA，请重新选择范围后再补齐提交。');
          const [baseSha, headSha] = revision.split('...');
          const pinnedUrl = buildCompareApiUrl(owner, repo, baseSha, headSha);
          setPhase(`正在分页读取 ${compareData.total_commits} 条提交`);
          compareData = await completeCompareCommits(compareData, pinnedUrl,
            async url => JSON.parse((await requestCompare(url)).responseText),
            (received, total) => setPhase(`正在分页读取提交（${received}/${total}）`));
        }
        stage = '输入预估';
        const promptContext = snapshot?.promptContext || buildChangelogPromptContext(compareData, {
          owner, repo, base, head, language, browserLanguage, maxPatchChars, customPrompt, commitsOnly
        });
        const stats = promptContext.stats;
        const diffSummary = stats.commitsOnly ? '仅使用提交摘要'
          : `采用 ${stats.includedPatchCount} 个 Diff（截短 ${stats.partiallyTruncatedPatchCount}，省略 ${stats.omittedPatchCount}）`;
        log(`输入：提交 ${stats.returnedCommits}/${stats.totalCommits}，${stats.listedFiles} 个文件，${diffSummary}，约 ${stats.estimatedTokens} tokens`);
        if (estimateOnly) {
          if (estimateGeneration !== state.estimateGeneration) {
            log('预估失效：范围或偏好已更改');
            setBanner(els.statusBanner, '范围或生成偏好已更改，请重新预估。', 'info');
            return;
          }
          const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          state.estimate = { promptContext, revision, etag };
          els.estimateHint.textContent = `${time} 预估 · ${base} → ${head} · 提交 ${stats.returnedCommits}/${stats.totalCommits} · 文件 ${stats.listedFiles}${stats.filesTruncated ? '（已达接口上限）' : ''} · ${diffSummary} · 输入 ${stats.promptChars} 字符，粗估 ${stats.estimatedTokens} tokens。`;
          log('预估完成');
          els.estimateHint.classList.remove('hidden');
          els.generateBtn.textContent = '按本次预估生成';
          setBanner(els.statusBanner, '');
          return;
        }

        state.stats = promptContext.stats;
        renderStats(els.statsBar, promptContext.stats);

        function saveReport(report) {
          stage = '报告保存';
          state.markdown = report.markdown;
          state.stats = { ...stats, commitLinks: report.commitLinks, flowDiagram: report.flowDiagram };
          rememberSuccessfulRange(repoFullName, base, head, revision, singleSha);
          updateOutputView();
          saveCacheEntry(cacheKey, { markdown: state.markdown, stats: state.stats, revision, etag });
          log(`生成完成，用时 ${formatElapsed()}`);
        }
        if (singleSha && stats.listedFiles === 0) {
          log('该提交没有文件变更，跳过 AI 请求');
          const locale = promptContext.grounding.language;
          const summary = locale === 'en' ? 'This commit has no file changes.'
            : locale === 'zh-TW' ? '此提交沒有檔案變更。' : '该提交没有文件变更。';
          saveReport(compileChangelogReport({ isStructured: true, summary }, promptContext));
          setBanner(els.statusBanner, '该提交没有文件变更。', 'ok');
          return;
        }

        const warnings = [];
        if (promptContext.stats.commitsTruncated) {
          warnings.push(`Commit 数量 (${promptContext.stats.totalCommits}) 超过 GitHub Compare API 单次 250 条上限，仅能覆盖接口返回部分。`);
        }
        if (promptContext.stats.filesTruncated) {
          warnings.push(`变更文件清单达到 GitHub ${singleSha ? '提交详情接口的 3000' : 'Compare API 的 300'} 项上限，可能还有其他文件。`);
        }
        if (promptContext.stats.omittedPatchCount > 0 || promptContext.stats.partiallyTruncatedPatchCount > 0) {
          warnings.push(`已按字符预算裁剪 Diff（省略 ${promptContext.stats.omittedPatchCount} 个、截短 ${promptContext.stats.partiallyTruncatedPatchCount} 个）。`);
        }
        if (warnings.length > 0) {
          setPhase(`正在调用 ${activeProvider.name} 生成中（${warnings.length} 条范围提示）`);
        } else {
          setPhase(`正在通过 ${activeProvider.name} (${activeProvider.model}) 生成变更日志`);
        }

        stage = 'AI 请求';
        log(`调用 AI（${activeProvider.type === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}协议）`);
        const aiRequestSpec = buildAiRequest(activeProvider, promptContext.systemPrompt, promptContext.userPrompt, {
          stream: true
        });

        let parseCursor = 0;
        let rawAiOutput = '';
        let streamError = '';
        let receivedStop = false;
        let renderedReasoningNotice = false;
        let pendingRenderTimer = null;

        const scheduleOutputRender = () => {
          if (pendingRenderTimer) {
            return;
          }
          pendingRenderTimer = setTimeout(() => {
            pendingRenderTimer = null;
            updateOutputView();
          }, 80);
        };

        const aiReq = gmFetchText({
          method: 'POST',
          url: aiRequestSpec.url,
          headers: aiRequestSpec.headers,
          data: aiRequestSpec.body,
          timeout: 120000,
          onProgress(rawChunkText) {
            if (state.repoSession !== repoSession) return;
            const chunk = parseAiResponseChunk(activeProvider.type, rawChunkText, parseCursor, false);
            parseCursor = chunk.cursor;
            receivedStop ||= chunk.done;
            if (chunk.errorMessage) {
              streamError = chunk.errorMessage;
              setPhase(`AI 接口返回错误：${chunk.errorMessage}`, 'error');
            }
            if (chunk.reasoningDelta && !state.markdown && !renderedReasoningNotice) {
              renderedReasoningNotice = true;
              setPhase(`${activeProvider.name} 正在深度思考中`);
            }
            if (chunk.textDelta) {
              receivedChars += chunk.textDelta.length;
              rawAiOutput += chunk.textDelta;
              const preview = extractStreamingChangelogPreview(rawAiOutput, promptContext);
              if (preview) {
                state.markdown = preview;
                scheduleOutputRender();
              }
            }
          }
        });
        state.activeRequest = aiReq;
        const aiRes = await aiReq.promise;

        if (pendingRenderTimer) {
          clearTimeout(pendingRenderTimer);
          pendingRenderTimer = null;
        }
        if (state.repoSession !== repoSession) return;

        const finalChunk = parseAiResponseChunk(activeProvider.type, aiRes.responseText || '', parseCursor, true);
        if (finalChunk.textDelta) {
          receivedChars += finalChunk.textDelta.length;
          rawAiOutput += finalChunk.textDelta;
        }

        log(`AI 响应 · HTTP ${Number(aiRes.status)} · 正文 ${receivedChars} 字符`);
        if (aiRes.status >= 200 && aiRes.status < 300) {
          if (finalChunk.errorMessage || streamError) log('AI 响应包含错误');
          else if (!receivedStop && !finalChunk.done) log('AI 响应缺少完成标记');
        }
        validateAiCompletion(aiRes, activeProvider, finalChunk, streamError, receivedStop);
        if (!rawAiOutput.trim()) {
          throw new Error('AI 服务未返回有效文本内容，请检查模型名称与接口协议是否匹配。');
        }

        stage = '报告解析';
        const validatedChangelog = parseAndValidateChangelog(rawAiOutput, promptContext.grounding);
        if (!validatedChangelog.isStructured) {
          warnings.push('模型未按 JSON 契约返回，已启用标准框架兜底排版。');
        }
        const report = compileChangelogReport(validatedChangelog, promptContext);
        log(report.flowDiagnostic);
        saveReport(report);
        if (warnings.length > 0) {
          setBanner(els.statusBanner, `生成完成（提示：${warnings.join(' ')}）`, 'warn');
        } else {
          setBanner(els.statusBanner, '变更日志生成完成。', 'ok');
        }
      } catch (err) {
        if (progressTimer) {
          clearInterval(progressTimer);
          progressTimer = null;
        }
        if (state.repoSession !== repoSession) return;
        log(`${stage}${err?.isAbort ? '已取消' : err?.isTimeout ? '超时' : err instanceof SyntaxError ? '失败：无法解析数据' : '失败'}`);
        if (err && err.isAbort) {
          setBanner(els.statusBanner, '已停止生成。', 'warn');
        } else {
          setBanner(els.statusBanner, err && err.message ? err.message : '生成失败', 'error');
        }
      } finally {
        if (progressTimer) {
          clearInterval(progressTimer);
          progressTimer = null;
        }
        if (state.repoSession === repoSession) {
          state.activeRequest = null;
          state.isEstimating = false;
          setGeneratingState(false);
        }
      }
    }

    function resetProviderFeedback(els) {
      const request = els.providerRequest;
      els.providerRequest = null;
      request?.abort();
      els.loadModelsBtn.disabled = false;
      setBanner(els.providerTestBanner, '');
    }

    function clearModelChoices(els) {
      resetProviderFeedback(els);
      els.modelSelect.replaceChildren();
      els.modelSelect.classList.add('hidden');
    }

    function syncProviderKeyOrigin(els) {
      const origin = providerEndpointOrigin(els.provType.value, els.provEndpoint.value);
      if (els.provKey.value && (!origin || origin !== state.providerKeyOrigin)) {
        els.provKey.value = '';
        setBanner(els.providerTestBanner, '服务地址已更改，已清空原 API Key。新服务如需认证，请重新填写。', 'warn');
      }
      state.providerKeyOrigin = origin;
    }

    function readProviderDraft(els) {
      syncProviderKeyOrigin(els);
      return {
        name: els.provName.value.trim(),
        type: els.provType.value,
        endpoint: els.provEndpoint.value.trim(),
        model: els.provModel.value.trim(),
        apiKey: els.provKey.value.trim()
      };
    }

    async function loadModelChoices(els) {
      clearModelChoices(els);
      const draft = readProviderDraft(els);
      let request;
      try {
        if (!draft.endpoint) throw new Error('请先填写 API Endpoint。');
        request = gmFetchText({ ...buildModelsRequest(draft), timeout: 15000 });
        els.providerRequest = request;
        els.loadModelsBtn.disabled = true;
        setBanner(els.providerTestBanner, '正在读取可用模型…', 'loading');
        const response = await request.promise;
        if (els.providerRequest !== request) return;
        if (response.status < 200 || response.status >= 300) {
          throw new Error(formatAiError(response.status, response.responseText));
        }
        const ids = modelIdsFromResponse(response.responseText);
        if (!ids.length) throw new Error('服务返回的模型列表为空。');
        els.modelSelect.append(createEl('option', { value: '', text: '选择可用模型…' }));
        for (const id of ids) els.modelSelect.append(createEl('option', { value: id, text: id }));
        if (ids.includes(els.provModel.value)) els.modelSelect.value = els.provModel.value;
        els.modelSelect.classList.remove('hidden');
        setBanner(els.providerTestBanner, `已读取 ${ids.length} 个模型。`, 'ok');
      } catch (err) {
        if (!request || els.providerRequest === request) {
          setBanner(els.providerTestBanner, `读取模型失败：${err.message} 可手动填写模型名称。`, 'warn');
        }
      } finally {
        if (els.providerRequest === request) {
          els.providerRequest = null;
          els.loadModelsBtn.disabled = false;
        }
      }
    }

    async function testProviderConnection() {
      const els = ensureDrawer();
      resetProviderFeedback(els);
      let request = null;
      const draft = readProviderDraft(els);
      draft.name ||= 'Test';
      try {
        const spec = buildAiRequest(draft, 'Reply with OK.', 'OK', { stream: true, maxTokens: 64 });
        const targetHost = (() => {
          try { return new URL(spec.url).host; } catch (_err) { return spec.url; }
        })();
        setBanner(
          els.providerTestBanner,
          `正在流式探测 ${targetHost}（若弹出 Tampermonkey 授权窗口请点击「始终允许」）`,
          'loading'
        );
        let streamCursor = 0;
        let streamText = '';
        let sawReasoning = false;
        request = gmFetchText({
          method: 'POST',
          url: spec.url,
          headers: spec.headers,
          data: spec.body,
          timeout: 45000,
          onProgress(rawChunkText) {
            if (els.providerRequest !== request) return;
            const chunk = parseAiResponseChunk(draft.type === 'anthropic' ? 'anthropic' : 'openai', rawChunkText, streamCursor, false);
            streamCursor = chunk.cursor;
            if (chunk.textDelta) {
              streamText += chunk.textDelta;
              setBanner(els.providerTestBanner, `已收到模型响应流：${streamText.trim().slice(0, 40)}`, 'loading');
            } else if (chunk.reasoningDelta && !sawReasoning) {
              sawReasoning = true;
              setBanner(els.providerTestBanner, '模型正在思考中，等待输出', 'loading');
            }
          }
        });
        els.providerRequest = request;
        let res;
        try {
          res = await request.promise;
        } catch (firstErr) {
          if (els.providerRequest !== request) return;
          if (firstErr && firstErr.isTimeout && draft.type === 'openai' && /\/chat\/completions(\?.*)?$/.test(spec.url)) {
            setBanner(els.providerTestBanner, '聊天接口超时，正在探测 /models 诊断权限与网络', 'loading');
            try {
              request = gmFetchText({ ...buildModelsRequest(draft), timeout: 8000 });
              els.providerRequest = request;
              const modelsRes = await request.promise;
              if (els.providerRequest !== request) return;
              if (modelsRes.status >= 200 && modelsRes.status < 300) {
                const modelIds = modelIdsFromResponse(modelsRes.responseText);
                const matched = modelIds.includes(draft.model);
                if (modelIds.length > 0 && !matched) {
                  const samples = modelIds.filter((name) => /deepseek/i.test(name)).slice(0, 4);
                  const sampleList = (samples.length ? samples : modelIds.slice(0, 4)).join(', ');
                  throw new Error(`/models 返回 200 但未找到模型 "${draft.model}"（可用示例：${sampleList}）`);
                }
                throw new Error('GET /models 返回 200（网络与 Key 有效），但 POST /chat/completions 在 45s 内超时无返回；若为 NVIDIA 个人账号请确认已在控制台开通 Public API Endpoints 推理权限，或尝试其他模型/服务商。');
              }
              throw new Error(`聊天接口超时，且探测 /models 返回 HTTP ${modelsRes.status}`);
            } catch (diagErr) {
              if (diagErr && diagErr.message && diagErr.message !== firstErr.message) {
                throw diagErr;
              }
            }
          }
          throw firstErr;
        }
        if (els.providerRequest !== request) return;
        const parsed = parseAiResponseChunk(draft.type === 'anthropic' ? 'anthropic' : 'openai', res.responseText || '', 0, true);
        if (res.status < 200 || res.status >= 300 || parsed.errorMessage) {
          const diagnostic = parsed.errorMessage || extractAiErrorMessage(res.responseText);
          const jwtHint = /Invalid JWT serialization/i.test(diagnostic)
            ? '（请点「显示」核对 API Key 是否有效且未被浏览器自动填充为登录密码）'
            : '';
          throw new Error(`${formatAiError(res.status, res.responseText, draft, parsed.errorMessage)}${jwtHint}`);
        }
        const preview = (parsed.textDelta || streamText || (parsed.reasoningDelta || sawReasoning ? '(收到推理输出)' : '')).trim().slice(0, 60);
        if (!parsed.done || !preview) {
          throw new Error(formatAiError(res.status, res.responseText, draft, '未收到完整且有效的模型响应，请核对 Endpoint 与协议。'));
        }
        setBanner(els.providerTestBanner, `连接成功：模型返回 "${preview}"`, 'ok');
      } catch (err) {
        if (els.providerRequest === request) {
          setBanner(els.providerTestBanner, `连接失败：${err.message}`, 'error');
        }
      } finally {
        if (els.providerRequest === request) els.providerRequest = null;
      }
    }

    function bindDrawerEvents(els) {
      syncDiagnosticLog(els);
      els.diagnosticDetails.addEventListener('toggle', () => syncDiagnosticLog(els));
      els.diagnosticClearBtn.addEventListener('click', clearDiagnosticLog);
      els.closeBtn.addEventListener('click', closeDrawer);
      els.shadow.addEventListener('click', (event) => {
        const insideMenu = event.composedPath().some(
          (node) => node && node.classList && node.classList.contains('gh-menu-wrap')
        );
        if (!insideMenu) {
          closeAllMenus();
        }
      });
      els.backdrop.addEventListener('click', (event) => {
        if (event.target === els.backdrop) {
          closeDrawer();
        }
      });
      els.backdrop.addEventListener('cancel', (event) => {
        event.preventDefault();
        const menuTrigger = els.backdrop.querySelector('[aria-expanded="true"]');
        if (closeAllMenus()) {
          menuTrigger?.focus();
        } else {
          closeDrawer();
        }
      });
      els.backdrop.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab') return;
        const tabbable = [...els.backdrop.querySelectorAll('button, input, textarea, select, a[href], [tabindex]')]
          .filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length && !node.closest('.gh-overlay:not(.is-open)'));
        const first = tabbable[0];
        const last = tabbable[tabbable.length - 1];
        if (first && els.shadow.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      });

      els.toggleSettingsBtn.addEventListener('click', () => {
        switchView(state.viewMode === 'settings' ? 'main' : 'settings');
      });

      els.headerProviderSelect.addEventListener('change', () => {
        state.settings.activeProviderId = els.headerProviderSelect.value;
        saveSettings(state.settings);
      });

      function useManualRange() {
        if (!els.rangeEdited && state.repo?.commitSha && els.baseInput.value === '空树') {
          els.baseInput.value = '';
        }
        els.rangeEdited = true;
        els.baseInput.input.placeholder = els.headInput.input.placeholder;
        els.allCommitsCheckbox.disabled = false;
      }

      els.swapRefsBtn.addEventListener('click', () => {
        useManualRange();
        setCompareRange(els, els.headInput.value, els.baseInput.value);
      });

      for (const picker of [els.baseInput, els.headInput]) {
        const onEdit = () => {
          useManualRange();
          discardEstimate(els);
          syncExportControls(els);
        };
        picker.input.addEventListener('input', onEdit);
        picker.input.addEventListener('change', onEdit);
      }

      els.latestTagBtn.addEventListener('click', async () => {
        if (!state.repo || state.isGenerating || state.rangeLookup) {
          return;
        }
        const lookup = Symbol();
        state.rangeLookup = lookup;
        const previousBase = els.baseInput.value;
        const previousHead = els.headInput.value;
        const headers = buildGitHubHeaders();
        setBanner(els.statusBanner, '正在读取最新正式版和默认分支…', 'loading');
        try {
          const range = await resolveReleaseRange(state.repo.owner, state.repo.repo, (url) =>
            gmFetchText({ url, headers, timeout: 20000 }).promise);
          if (state.rangeLookup !== lookup) return;
          if (previousBase !== els.baseInput.value || previousHead !== els.headInput.value) {
            setBanner(els.statusBanner, '已保留手动选择的范围。', 'info');
            return;
          }
          useManualRange();
          setCompareRange(els, range.base, range.head);
          const note = range.fallback ? '未找到正式版，使用列表首个 Tag。' : '';
          setBanner(els.statusBanner, `${note}已填入 ${range.base} → ${range.head}。`, range.fallback ? 'warn' : 'info');
        } catch (err) {
          if (state.rangeLookup === lookup) setBanner(els.statusBanner, err.message, 'warn');
        } finally {
          if (state.rangeLookup === lookup) state.rangeLookup = null;
        }
      });

      els.refreshRefsBtn.addEventListener('click', () => fetchRepoRefs(true));
      els.generateBtn.addEventListener('click', () => runGenerate(false));
      els.estimateBtn.addEventListener('click', () => runGenerate(false, true));
      els.commitsOnlyCheckbox.addEventListener('change', () => discardEstimate(els));
      els.allCommitsCheckbox.addEventListener('change', () => discardEstimate(els));
      els.regenerateBtn.addEventListener('click', () => runGenerate(true));
      els.restoreReportBtn.addEventListener('click', () => {
        const report = state.recoverableReport;
        if (state.isGenerating || !report || report.range.repoFullName !== state.repo?.repoFullName) return;
        state.markdown = report.markdown;
        state.stats = report.stats;
        state.lastRange = report.range;
        state.recoverableReport = null;
        renderStats(els.statsBar, state.stats);
        updateOutputView();
        setBanner(els.statusBanner, `已恢复上次完整报告（${report.range.base} → ${report.range.head}）。`, els.releaseCopyBtn.disabled ? 'warn' : 'ok');
        els.regenerateBtn.focus();
      });
      els.abortBtn.addEventListener('click', () => {
        if (state.activeRequest) {
          state.activeRequest.abort();
        }
      });

      els.modeRenderedBtn.addEventListener('click', () => {
        state.outputMode = 'rendered';
        updateOutputView();
      });
      els.modeRawBtn.addEventListener('click', () => {
        state.outputMode = 'raw';
        updateOutputView();
      });

      const copyTextToClipboard = async (text) => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return;
        }
        if (typeof GM_setClipboard === 'function') {
          GM_setClipboard(text);
          return;
        }
        throw new Error('浏览器未提供剪贴板权限');
      };
      const copyWithFeedback = async (button, text, defaultLabel) => {
        try {
          await copyTextToClipboard(text);
        } catch (_err) {
          if (typeof GM_setClipboard !== 'function') {
            return;
          }
          GM_setClipboard(text);
        }
        button.textContent = '已复制 ✓';
        setTimeout(() => {
          button.textContent = defaultLabel;
        }, 1600);
      };
      const sanitizeFilenamePart = (value) => {
        const cleaned = String(value || '').trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
        return cleaned || 'range';
      };
      const buildDownloadFilename = () => {
        const range = state.lastRange;
        if (range.singleCommit) return `${sanitizeFilenamePart(range.repoFullName)}-commit-${range.head}.md`;
        return `${sanitizeFilenamePart(range.repoFullName)}-${sanitizeFilenamePart(range.base)}-to-${sanitizeFilenamePart(range.head)}.md`;
      };

      els.diagnosticCopyBtn.addEventListener('click', () => {
        if (state.diagnosticLines.length) {
          void copyWithFeedback(els.diagnosticCopyBtn, state.diagnosticLines.join('\n'), '复制日志');
        }
      });
      els.copyBtn.addEventListener('click', () => {
        if (els.copyBtn.disabled) {
          return;
        }
        void copyWithFeedback(els.copyBtn, state.markdown, '复制 Markdown');
      });

      els.releaseCopyBtn.addEventListener('click', () => {
        if (els.releaseCopyBtn.disabled) {
          return;
        }
        void copyWithFeedback(els.releaseCopyBtn, extractReleaseNotes(state.markdown, state.stats?.flowDiagram, els.includeReleaseFlow.checked), '复制 Release 正文');
      });

      els.downloadBtn.addEventListener('click', () => {
        if (els.downloadBtn.disabled) {
          return;
        }
        const blob = new Blob([state.markdown], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = buildDownloadFilename();
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });

      els.newProviderBtn.addEventListener('click', () => openProviderEditor(null));
      els.loadModelsBtn.addEventListener('click', () => loadModelChoices(els));
      els.modelSelect.addEventListener('change', () => {
        resetProviderFeedback(els);
        if (els.modelSelect.value) els.provModel.value = els.modelSelect.value;
      });
      els.provName.addEventListener('input', () => resetProviderFeedback(els));
      els.provModel.addEventListener('input', () => {
        resetProviderFeedback(els);
        els.modelSelect.value = els.provModel.value;
      });
      els.provType.addEventListener('change', () => {
        clearModelChoices(els);
        syncProviderKeyOrigin(els);
      });
      els.provEndpoint.addEventListener('input', () => clearModelChoices(els));
      els.provEndpoint.addEventListener('change', () => syncProviderKeyOrigin(els));
      els.provKey.addEventListener('input', () => {
        clearModelChoices(els);
        state.providerKeyOrigin = providerEndpointOrigin(els.provType.value, els.provEndpoint.value);
      });
      els.cancelProviderBtn.addEventListener('click', () => {
        clearModelChoices(els);
        els.providerEditor.classList.add('hidden');
      });

      els.providerEditor.querySelectorAll('[data-preset]').forEach((presetBtn) => {
        presetBtn.addEventListener('click', () => {
          const preset = PROVIDER_PRESETS[presetBtn.dataset.preset];
          if (!preset) {
            return;
          }
          clearModelChoices(els);
          els.provName.value = preset.name;
          els.provType.value = preset.type;
          els.provEndpoint.value = preset.endpoint;
          els.provModel.value = preset.model;
          setBanner(els.providerTestBanner, preset.hint || '', 'info');
          syncProviderKeyOrigin(els);
        });
      });

      els.saveProviderBtn.addEventListener('click', () => {
        resetProviderFeedback(els);
        const candidate = normalizeProviderConfig({
          id: state.editingProviderId || `prov_${Date.now()}`,
          ...readProviderDraft(els)
        });
        if (!candidate.name || !candidate.endpoint || !candidate.model) {
          setBanner(els.providerTestBanner, '请填写服务名称、Endpoint 和模型名称。', 'warn');
          return;
        }
        const existingIndex = state.settings.providers.findIndex((entry) => entry.id === candidate.id);
        if (existingIndex >= 0) {
          state.settings.providers[existingIndex] = candidate;
        } else {
          state.settings.providers.push(candidate);
        }
        if (!state.settings.activeProviderId) {
          state.settings.activeProviderId = candidate.id;
        }
        saveSettings(state.settings);
        syncProviderSelects();
        renderProvidersList();
        els.providerEditor.classList.add('hidden');
      });

      els.testProviderBtn.addEventListener('click', testProviderConnection);
      els.toggleProvKeyBtn.addEventListener('click', () => {
        const masked = els.provKey.classList.toggle('secret-masked');
        els.toggleProvKeyBtn.textContent = masked ? '显示' : '隐藏';
      });
      els.toggleGithubTokenBtn.addEventListener('click', () => {
        const masked = els.prefGithubToken.classList.toggle('secret-masked');
        els.toggleGithubTokenBtn.textContent = masked ? '显示' : '隐藏';
      });

      els.savePrefsBtn.addEventListener('click', () => {
        discardEstimate(els);
        const parsedBudget = Number(els.prefBudget.value);
        const chosenLang = els.prefLanguage.value;
        state.settings.language = ['auto', 'zh-CN', 'zh-TW', 'en'].includes(chosenLang) ? chosenLang : 'auto';
        state.settings.languageExplicit = true;
        state.settings.maxPatchChars = Number.isFinite(parsedBudget) && parsedBudget >= 4000
          ? Math.floor(parsedBudget)
          : DEFAULT_MAX_PATCH_CHARS;
        state.settings.githubToken = els.prefGithubToken.value.trim();
        state.settings.customPrompt = els.prefCustomPrompt.value.trim();
        saveSettings(state.settings);
        els.prefsSavedHint.textContent = '偏好设置已保存';
      });
    }

    function detectNotFoundPage() {
      const title = typeof document !== 'undefined' ? (document.title || '') : '';
      return /^Page not found\b/i.test(title) || Boolean(document.querySelector('.error-404'));
    }

    function openDrawer(initialTab = 'main', analyzePageCommit = false) {
      if (!document.body) {
        return;
      }
      syncRepoMount();
      const els = ensureDrawer();
      syncThemeAttributes();
      if (state.repo) {
        els.repoBadge.textContent = state.repo.repoFullName;
        els.generateBtn.disabled = state.isGenerating;
        els.latestTagBtn.disabled = state.isGenerating;
        if (analyzePageCommit && state.repo.commitSha && !state.isGenerating && els.rangeEdited) {
          els.rangeContext = null;
        }
        initializeRange(els, state.repo);
        if (!state.isGenerating && !state.markdown && !state.recoverableReport) {
          if (state.settings.providers.length === 0) {
            setBanner(els.statusBanner, '首次使用请先点击右上角「设置」添加一个 AI 服务配置。', 'info');
          } else {
            setBanner(els.statusBanner, '');
          }
        }
      } else {
        els.repoBadge.textContent = '非仓库页面（可先配置全局设置）';
        els.generateBtn.disabled = true;
        els.latestTagBtn.disabled = true;
        els.refsHint.textContent = '打开任意 GitHub 仓库页面后即可读取 Tags 与分支。';
        if (initialTab === 'main') {
          setBanner(
            els.statusBanner,
            '当前页面不是 GitHub 仓库页面。请进入任意仓库（如 github.com/owner/repo）后再对比，或点击右上角「设置」先配置 AI 服务。',
            'warn'
          );
        }
      }
      syncProviderSelects();
      switchView(initialTab);
      updateOutputView();
      if (!els.backdrop.open) {
        els.backdrop.showModal();
        syncFloatingTrigger();
        void els.backdrop.offsetWidth;
        els.backdrop.classList.add('open');
        (initialTab === 'settings' ? els.newProviderBtn : els.baseInput.input).focus({ preventScroll: true });
      }
      if (state.repo) {
        fetchRepoRefs(false);
        if (analyzePageCommit && state.repo.commitSha && !state.isGenerating) {
          void runGenerate(false);
        }
      }
    }

    function closeDrawer() {
      closeAllMenus();
      if (drawerElements?.backdrop.open) {
        resetProviderFeedback(drawerElements);
        drawerElements.backdrop.classList.remove('open');
        drawerElements.backdrop.close();
        syncFloatingTrigger();
      }
    }

    function syncFloatingTrigger(host = document.getElementById(FLOATING_HOST_ID) || document.getElementById(TRIGGER_HOST_ID)) {
      const button = host?.shadowRoot?.querySelector('button');
      if (!button) return;
      const generating = state.isGenerating && !state.isEstimating;
      const caption = state.repo?.commitSha ? '分析当前提交' : 'AI Changelog';
      const label = button.querySelector('.trigger-label');
      if (label.textContent !== caption) label.textContent = caption;
      if (host.id === FLOATING_HOST_ID) {
        const dialog = drawerElements?.backdrop;
        host.toggleAttribute('data-generating', generating);
        host.toggleAttribute('data-drawer-open', Boolean(dialog?.open && dialog.isConnected));
      }
      button.setAttribute('aria-busy', String(generating));
      button.setAttribute('aria-label', generating ? 'AI Changelog 正在生成，查看进度' : caption);
      button.title = generating ? '正在生成变更日志，点击查看进度' : caption;
    }

    function createTriggerShadowButton(isFloating) {
      const host = document.createElement('div');
      host.id = isFloating ? FLOATING_HOST_ID : TRIGGER_HOST_ID;
      if (isFloating) {
        host.className = 'is-floating';
      }
      host.setAttribute('data-theme', isDarkThemeActive() ? 'dark' : 'light');
      const shadow = host.attachShadow({ mode: 'open' });
      applyShadowStyles(shadow, TRIGGER_CSS);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = isFloating ? 'btn-trigger floating' : 'btn-trigger';
      const spark = document.createElement('span');
      spark.className = 'spark';
      spark.textContent = '✦';
      const label = document.createElement('span');
      label.className = 'trigger-label';
      if (isFloating) {
        button.append(createEl('span', { className: 'trigger-caption' }, [spark, label]), createStrandsOrb());
      } else {
        button.append(spark, label);
      }
      button.addEventListener('click', () => openDrawer('main', true));

      shadow.appendChild(button);
      syncFloatingTrigger(host);
      return host;
    }

    function unmountTriggers() {
      const existingInline = document.getElementById(TRIGGER_HOST_ID);
      if (existingInline) {
        const parentLi = existingInline.closest('li[data-gh-ai-changelog="1"]');
        if (parentLi) {
          parentLi.remove();
        } else {
          existingInline.remove();
        }
      }
      const existingFloating = document.getElementById(FLOATING_HOST_ID);
      if (existingFloating) {
        existingFloating.remove();
      }
    }

    function syncRepoMount() {
      if (state.lastHref !== window.location.href) state.rangeLookup = null;
      const parsedRepo = parseGitHubRepoUrl(window.location.href, {
        isNotFoundPage: detectNotFoundPage()
      });

      const repoChanged = state.repo?.repoFullName !== parsedRepo?.repoFullName;
      const commitChanged = state.repo?.commitSha !== parsedRepo?.commitSha;
      state.repo = parsedRepo;
      if (repoChanged) {
        clearDiagnosticLog();
        state.refsRequest = null;
        if (drawerElements) {
          drawerElements.baseInput.setRefs({});
          drawerElements.headInput.setRefs({});
          drawerElements.refreshRefsBtn.textContent = '刷新引用';
          drawerElements.refsHint.textContent = parsedRepo ? '正在读取仓库引用…' : '打开仓库页面后即可选择引用。';
          drawerElements.repoBadge.textContent = parsedRepo?.repoFullName || '非仓库页面';
        }
      }
      if (repoChanged || commitChanged) {
        state.repoSession++;
        state.activeRequest?.abort();
        state.activeRequest = null;
        state.isEstimating = false;
        state.isGenerating = false;
        discardEstimate(drawerElements);
        state.recoverableReport = null;
        state.markdown = '';
        state.stats = null;
        state.lastRange = null;
        if (drawerElements) {
          drawerElements.rangeContext = null;
          setBanner(drawerElements.statusBanner, '');
          renderStats(drawerElements.statsBar, null);
          setGeneratingState(false);
        }
      }

      if (!parsedRepo) {
        unmountTriggers();
        state.lastHref = window.location.href;
        return;
      }

      if (drawerElements) {
        initializeRange(drawerElements, parsedRepo);
        if (repoChanged && drawerElements.backdrop.classList.contains('open')) fetchRepoRefs(false);
      }

      const actionsList = document.querySelector(
        'ul[data-testid="repo-header-actions"], #repository-container-header ul.pagehead-actions, ul.pagehead-actions'
      );
      const actionsVisible = Boolean(actionsList && actionsList.offsetParent !== null);

      if (actionsVisible) {
        const existingFloating = document.getElementById(FLOATING_HOST_ID);
        if (existingFloating) {
          existingFloating.remove();
        }
        const existingInline = document.getElementById(TRIGGER_HOST_ID);
        if (!existingInline) {
          const listItem = document.createElement('li');
          listItem.setAttribute('data-gh-ai-changelog', '1');
          listItem.appendChild(createTriggerShadowButton(false));
          actionsList.prepend(listItem);
        } else {
          const parentLi = existingInline.closest('li[data-gh-ai-changelog="1"]');
          if (parentLi && actionsList.firstElementChild !== parentLi) {
            actionsList.prepend(parentLi);
          }
        }
      } else {
        const existingInline = document.getElementById(TRIGGER_HOST_ID);
        if (existingInline) {
          const parentLi = existingInline.closest('li[data-gh-ai-changelog="1"]');
          if (parentLi) {
            parentLi.remove();
          } else {
            existingInline.remove();
          }
        }
        if (!document.getElementById(FLOATING_HOST_ID) && document.body) {
          document.body.appendChild(createTriggerShadowButton(true));
        }
      }

      syncFloatingTrigger();
      syncThemeAttributes();
      state.lastHref = window.location.href;
    }

    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('打开 AI 变更日志', () => openDrawer('main'));
      GM_registerMenuCommand('配置 AI 服务与偏好', () => openDrawer('settings'));
    }

    watchThemeChanges();
    syncRepoMount();
    document.addEventListener('turbo:load', syncRepoMount);
    document.addEventListener('turbo:render', syncRepoMount);
    window.addEventListener('popstate', syncRepoMount);

    if (document.body && typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => {
        if (mountObserverTimer) {
          return;
        }
        mountObserverTimer = setTimeout(() => {
          mountObserverTimer = null;
          syncInlineTriggerStyle();
          const urlChanged = state.lastHref !== window.location.href;
          const themeChanged = state.lastTheme !== (isDarkThemeActive() ? 'dark' : 'light');
          const inlineHost = document.getElementById(TRIGGER_HOST_ID);
          const inlineParent = inlineHost && inlineHost.closest('li[data-gh-ai-changelog="1"]');
          const inlineNotLeftmost = Boolean(
            inlineParent && inlineParent.parentElement && inlineParent.parentElement.firstElementChild !== inlineParent
          );
          const missingTrigger = Boolean(
            state.repo
            && !inlineHost
            && !document.getElementById(FLOATING_HOST_ID)
          );
          if (urlChanged || themeChanged || missingTrigger || inlineNotLeftmost) {
            syncRepoMount();
          }
        }, 160);
      });
      observer.observe(document, {
        attributes: true,
        attributeFilter: ['data-color-mode', 'color-mode', 'aria-disabled', 'disabled', 'data-loading'],
        childList: true,
        subtree: true
      });
    }
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    initBrowserApp();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      PROVIDER_PRESETS,
      CHANGELOG_SECTION_ORDER,
      detectBrowserLanguage,
      resolveOutputLanguage,
      parseGitHubRepoUrl,
      buildCompareApiUrl,
      loadSingleCommitComparison,
      completeCompareCommits,
      buildLatestReleaseApiUrl,
      resolveReleaseRange,
      buildRefsApiUrls,
      buildWebRefsUrls,
      parseGitHubRefsPayload,
      loadRepoRefLists,
      initialRepoRange,
      reportMatchesRange,
      reportRangeWarning,
      isNoiseFile,
      buildChangelogPromptContext,
      normalizeSectionKey,
      normalizeFlowDiagram,
      flowEdges,
      flowchartMermaid,
      extractJsonObjectText,
      parseAndValidateChangelog,
      extractStreamingChangelogPreview,
      compileCanonicalChangelog,
      compileChangelogReport,
      linkReportCommits,
      extractReleaseNotes,
      restoreCachedChangelog,
      normalizeEndpoint,
      providerEndpointOrigin,
      normalizeProviderConfig,
      buildModelsRequest,
      modelIdsFromResponse,
      buildAiRequest,
      parseAiResponseChunk,
      sanitizeSafeHttpUrl,
      parseMarkdownAst,
      buildCacheKey,
      compareRevision,
      readCachedRevision,
      isCacheEntryFresh,
      formatCacheAge,
      pruneCacheEntries,
      parseRateLimitHeaders,
      formatGitHubError,
      formatAiError,
      validateAiCompletion
    };
  }
})();
