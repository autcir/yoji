import type {
  GitBranchSummary,
  GitCommitSummary,
  GitIssueSummary,
  GitPullRequestSummary,
  GitReleaseSummary,
  GitWorkflowRunSummary,
  RepositorySnapshot,
} from '../../shared/commandCenter';
import { redactSecrets, validateGitHubRepoSlug } from '../security';
import { safeFetchWithRetry } from './httpClient';

const GITHUB_API_BASE = 'https://api.github.com';
const TIMEOUT_MS = 12_000;

interface FetchResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  rateLimitRemaining?: number;
}

async function githubFetch<T>(path: string, token: string | null): Promise<FetchResult<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AutCir-DevOps-Command-Center/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await safeFetchWithRetry(`${GITHUB_API_BASE}${path}`, {
    method: 'GET',
    headers,
    timeoutMs: TIMEOUT_MS,
    maxRetries: 2,
  });

  const rl = res.headers?.get('x-ratelimit-remaining') ?? null;
  const rateLimitRemaining = rl !== null && !Number.isNaN(Number(rl)) ? Number(rl) : undefined;

  if (!res.ok) {
    let message = res.status ? `GitHub API error (${res.status})` : res.error || 'Network error calling GitHub API';
    if (res.text) {
      try {
        const body = JSON.parse(res.text) as { message?: string };
        if (body.message) message = `${message}: ${body.message}`;
      } catch {
        // Ignore parse failure on error body.
      }
    }
    return { ok: false, status: res.status, error: redactSecrets(message), rateLimitRemaining };
  }

  try {
    const data = JSON.parse(res.text || '{}') as T;
    return { ok: true, status: res.status, data, rateLimitRemaining };
  } catch {
    return { ok: false, status: res.status, error: 'Invalid JSON received from GitHub API', rateLimitRemaining };
  }
}

export async function checkGitHubHealth(token: string | null): Promise<{
  ok: boolean;
  latencyMs: number;
  rateLimitRemaining?: number;
  identity?: string;
  error?: string;
}> {
  const started = Date.now();
  if (token) {
    const userRes = await githubFetch<{ login?: string }>('/user', token);
    return {
      ok: userRes.ok,
      latencyMs: Date.now() - started,
      rateLimitRemaining: userRes.rateLimitRemaining,
      identity: userRes.data?.login,
      error: userRes.error,
    };
  }
  const rlRes = await githubFetch<{ resources?: { core?: { remaining?: number } } }>('/rate_limit', null);
  return {
    ok: rlRes.ok,
    latencyMs: Date.now() - started,
    rateLimitRemaining: rlRes.data?.resources?.core?.remaining ?? rlRes.rateLimitRemaining,
    identity: 'unauthenticated (public repos only)',
    error: rlRes.error,
  };
}

export async function syncGitHubRepository(
  slug: string,
  token: string | null,
): Promise<{
  ok: boolean;
  defaultBranch?: string;
  visibility?: 'public' | 'private';
  htmlUrl?: string;
  rateLimitRemaining?: number;
  snapshot?: RepositorySnapshot;
  error?: string;
}> {
  const parsed = validateGitHubRepoSlug(slug);
  if (!parsed) return { ok: false, error: 'Repository must be in owner/repo format' };

  const repoPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}`;
  const repoRes = await githubFetch<{
    description: string | null;
    stargazers_count: number;
    open_issues_count: number;
    language: string | null;
    pushed_at: string | null;
    default_branch: string;
    private: boolean;
    html_url: string;
  }>(repoPath, token);

  if (!repoRes.ok || !repoRes.data) {
    return {
      ok: false,
      rateLimitRemaining: repoRes.rateLimitRemaining,
      error: repoRes.error || 'Failed to read repository metadata from GitHub',
    };
  }

  const [branchesRes, commitsRes, prsRes, issuesRes, runsRes, releasesRes] = await Promise.all([
    githubFetch<Array<{ name: string; commit: { sha: string }; protected: boolean }>>(`${repoPath}/branches?per_page=15`, token),
    githubFetch<Array<{ sha: string; commit: { message: string; author?: { name?: string; date?: string } }; html_url: string }>>(`${repoPath}/commits?per_page=10`, token),
    githubFetch<Array<{ number: number; title: string; state: string; draft: boolean; user?: { login?: string }; head?: { ref?: string }; base?: { ref?: string }; updated_at: string; html_url: string; merged_at?: string | null }>>(`${repoPath}/pulls?state=all&per_page=15`, token),
    githubFetch<Array<{ number: number; title: string; state: string; user?: { login?: string }; labels?: Array<{ name?: string }>; updated_at: string; html_url: string; pull_request?: unknown }>>(`${repoPath}/issues?state=open&per_page=15`, token),
    githubFetch<{ workflow_runs?: Array<{ id: number; name?: string; status?: string; conclusion?: string | null; head_branch?: string; head_sha?: string; updated_at?: string; html_url?: string }> }>(`${repoPath}/actions/runs?per_page=10`, token),
    githubFetch<Array<{ id: number; tag_name: string; name?: string; draft: boolean; prerelease: boolean; published_at?: string; html_url: string }>>(`${repoPath}/releases?per_page=5`, token),
  ]);

  const branches: GitBranchSummary[] = (branchesRes.data ?? []).map((b) => ({
    name: b.name,
    sha: b.commit.sha.slice(0, 7),
    protected: Boolean(b.protected),
  }));

  const recentCommits: GitCommitSummary[] = (commitsRes.data ?? []).map((c) => ({
    sha: c.sha.slice(0, 7),
    message: (c.commit.message || '').split('\n')[0],
    author: c.commit.author?.name || 'unknown',
    date: c.commit.author?.date || '',
    url: c.html_url,
  }));

  const pullRequests: GitPullRequestSummary[] = (prsRes.data ?? []).map((pr) => ({
    number: pr.number,
    title: pr.title,
    state: pr.merged_at ? 'merged' : pr.state === 'open' ? 'open' : 'closed',
    draft: Boolean(pr.draft),
    author: pr.user?.login || 'unknown',
    headRef: pr.head?.ref || '',
    baseRef: pr.base?.ref || '',
    updatedAt: pr.updated_at,
    url: pr.html_url,
  }));

  const issues: GitIssueSummary[] = (issuesRes.data ?? [])
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      state: i.state,
      author: i.user?.login || 'unknown',
      labels: (i.labels ?? []).map((l) => l.name || '').filter(Boolean),
      updatedAt: i.updated_at,
      url: i.html_url,
    }));

  const workflowRuns: GitWorkflowRunSummary[] = (runsRes.data?.workflow_runs ?? []).map((w) => ({
    id: w.id,
    name: w.name || 'Workflow',
    status: w.status || 'unknown',
    conclusion: w.conclusion ?? null,
    branch: w.head_branch || '',
    commitSha: (w.head_sha || '').slice(0, 7),
    updatedAt: w.updated_at || '',
    url: w.html_url || repoRes.data!.html_url,
  }));

  const releases: GitReleaseSummary[] = (releasesRes.data ?? []).map((r) => ({
    id: r.id,
    tagName: r.tag_name,
    name: r.name || r.tag_name,
    draft: Boolean(r.draft),
    prerelease: Boolean(r.prerelease),
    publishedAt: r.published_at || '',
    url: r.html_url,
  }));

  const rateLimitRemaining =
    releasesRes.rateLimitRemaining ??
    runsRes.rateLimitRemaining ??
    repoRes.rateLimitRemaining;

  return {
    ok: true,
    defaultBranch: repoRes.data.default_branch,
    visibility: repoRes.data.private ? 'private' : 'public',
    htmlUrl: repoRes.data.html_url,
    rateLimitRemaining,
    snapshot: {
      description: repoRes.data.description || '',
      stars: repoRes.data.stargazers_count,
      openIssuesCount: repoRes.data.open_issues_count,
      language: repoRes.data.language,
      pushedAt: repoRes.data.pushed_at,
      branches,
      recentCommits,
      pullRequests,
      issues,
      workflowRuns,
      releases,
    },
  };
}

export async function fetchGitHubRepoTree(
  slug: string,
  branch: string,
  token: string | null,
): Promise<{
  ok: boolean;
  commitSha?: string;
  entries?: Array<{ path: string; type: string; sha: string; size?: number }>;
  error?: string;
}> {
  const parsed = validateGitHubRepoSlug(slug);
  if (!parsed) return { ok: false, error: 'Invalid owner/repo slug' };
  const repoPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}`;
  const ref = encodeURIComponent(branch || 'main');
  const res = await githubFetch<{
    sha?: string;
    tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
  }>(`${repoPath}/git/trees/${ref}?recursive=1`, token);

  if (!res.ok || !res.data?.tree) {
    return { ok: false, error: res.error || 'Failed to read GitHub Git Tree' };
  }
  return {
    ok: true,
    commitSha: res.data.sha,
    entries: res.data.tree,
  };
}

export async function fetchGitHubFileContent(
  slug: string,
  filePath: string,
  ref: string,
  token: string | null,
): Promise<{ ok: boolean; content?: string; error?: string }> {
  const parsed = validateGitHubRepoSlug(slug);
  if (!parsed) return { ok: false, error: 'Invalid owner/repo slug' };
  const encodedPath = filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const path = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;
  const res = await githubFetch<{ content?: string; encoding?: string }>(path, token);
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || 'Failed to fetch GitHub file content' };
  }
  if (res.data.encoding === 'base64' && typeof res.data.content === 'string') {
    const decoded = Buffer.from(res.data.content.replace(/\n/g, ''), 'base64').toString('utf8');
    return { ok: true, content: decoded };
  }
  return { ok: true, content: res.data.content || '' };
}

export async function createGitHubPullRequest(
  slug: string,
  token: string | null,
  input: { title: string; body: string; head: string; base: string },
): Promise<{ ok: boolean; prUrl?: string; number?: number; error?: string }> {
  if (!token) {
    return { ok: false, error: 'GitHub token with repo pull-request write scope is required to create a PR' };
  }
  const parsed = validateGitHubRepoSlug(slug);
  if (!parsed) return { ok: false, error: 'Invalid owner/repo slug' };

  const res = await safeFetchWithRetry(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}/pulls`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'AutCir-DevOps-Command-Center/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${token}`,
      },
      timeoutMs: TIMEOUT_MS,
      maxRetries: 0,
      body: JSON.stringify(input),
    },
  );
  if (!res.ok) {
    return {
      ok: false,
      error: redactSecrets(res.status ? `GitHub PR creation failed (HTTP ${res.status})` : res.error || 'GitHub PR creation failed'),
    };
  }
  try {
    const data = JSON.parse(res.text || '{}') as { html_url?: string; number?: number };
    return { ok: true, prUrl: data.html_url, number: data.number };
  } catch {
    return { ok: true };
  }
}

