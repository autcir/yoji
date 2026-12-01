import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ExecutionWorkspace, Repository } from '../../shared/commandCenter';
import { redactSecrets } from '../security';

const WORKTREE_ROOT = join(tmpdir(), 'autcir-worktrees');

function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'task';
}

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000,
    });
    return { ok: true, stdout: stdout.trim(), stderr: '' };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: typeof e.stdout === 'string' ? e.stdout.trim() : '',
      stderr: typeof e.stderr === 'string' ? e.stderr.trim() : e.message || 'git command failed',
    };
  }
}

/**
 * Creates a genuinely isolated Git worktree + dedicated branch for a task step
 * so parallel agents/operators NEVER mutate the same working tree concurrently.
 * Uses strictly argv-based execFileSync (zero shell interpolation).
 */
export function createIsolatedWorkspace(params: {
  planId: string;
  stepId: string;
  projectId?: string;
  repository?: Repository;
  hasOpenHandsRuntime?: boolean;
}): ExecutionWorkspace {
  const { planId, stepId, projectId, repository, hasOpenHandsRuntime } = params;
  const ts = new Date().toISOString();
  const id = `wks-${randomUUID().slice(0, 8)}`;
  const branchName = `autcir/${sanitizeSlug(planId)}-${sanitizeSlug(stepId)}`;

  if (!repository?.localPath) {
    return {
      id,
      planId,
      stepId,
      projectId,
      repositoryId: repository?.id,
      repositoryFullName: repository?.fullName,
      mode: hasOpenHandsRuntime ? 'openhands_sandbox' : 'no_local_repo_attached',
      branchName,
      status: hasOpenHandsRuntime ? 'active' : 'created',
      changedFiles: [],
      error: hasOpenHandsRuntime
        ? undefined
        : 'No local git repository path attached; workspace isolation delegated to external runner or attach a local repository path.',
      createdAt: ts,
      updatedAt: ts,
    };
  }

  const repoPath = resolve(repository.localPath);
  const headRes = runGit(repoPath, ['rev-parse', 'HEAD']);
  if (!headRes.ok || !headRes.stdout) {
    return {
      id,
      planId,
      stepId,
      projectId,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      mode: 'git_worktree',
      branchName,
      status: 'failed',
      changedFiles: [],
      error: `Target path is not a valid Git repository with commits: ${redactSecrets(headRes.stderr)}`,
      createdAt: ts,
      updatedAt: ts,
    };
  }

  if (!existsSync(WORKTREE_ROOT)) {
    mkdirSync(WORKTREE_ROOT, { recursive: true });
  }
  const worktreePath = join(WORKTREE_ROOT, `${sanitizeSlug(planId)}-${sanitizeSlug(stepId)}-${id.slice(4)}`);

  // Create isolated worktree on a dedicated branch from current HEAD
  const addRes = runGit(repoPath, ['worktree', 'add', '-b', branchName, worktreePath, headRes.stdout]);
  if (!addRes.ok) {
    // If branch already exists from a previous retry, attach worktree with unique suffix
    const retryBranch = `${branchName}-${id.slice(4, 8)}`;
    const retryRes = runGit(repoPath, ['worktree', 'add', '-b', retryBranch, worktreePath, headRes.stdout]);
    if (!retryRes.ok) {
      return {
        id,
        planId,
        stepId,
        projectId,
        repositoryId: repository.id,
        repositoryFullName: repository.fullName,
        mode: 'git_worktree',
        branchName: retryBranch,
        baseCommitSha: headRes.stdout,
        status: 'failed',
        changedFiles: [],
        error: redactSecrets(retryRes.stderr || addRes.stderr),
        createdAt: ts,
        updatedAt: ts,
      };
    }
    return {
      id,
      planId,
      stepId,
      projectId,
      repositoryId: repository.id,
      repositoryFullName: repository.fullName,
      mode: 'git_worktree',
      branchName: retryBranch,
      worktreePath,
      baseCommitSha: headRes.stdout,
      status: 'active',
      changedFiles: [],
      createdAt: ts,
      updatedAt: ts,
    };
  }

  return {
    id,
    planId,
    stepId,
    projectId,
    repositoryId: repository.id,
    repositoryFullName: repository.fullName,
    mode: 'git_worktree',
    branchName,
    worktreePath,
    baseCommitSha: headRes.stdout,
    status: 'active',
    changedFiles: [],
    createdAt: ts,
    updatedAt: ts,
  };
}

/**
 * Inspects real git status & unified diff inside an isolated worktree.
 */
export function inspectWorkspaceDiff(workspace: ExecutionWorkspace): {
  changedFiles: string[];
  diff: string;
  status: ExecutionWorkspace['status'];
  error?: string;
} {
  if (workspace.mode !== 'git_worktree' || !workspace.worktreePath) {
    return {
      changedFiles: workspace.changedFiles,
      diff: workspace.diffPreview || '',
      status: workspace.status,
      error: workspace.mode === 'openhands_sandbox'
        ? 'Workspace is managed inside external OpenHands sandbox.'
        : 'No local git worktree active for this step.',
    };
  }
  if (!existsSync(workspace.worktreePath)) {
    return {
      changedFiles: workspace.changedFiles,
      diff: workspace.diffPreview || '',
      status: 'cleaned',
    };
  }

  const statusRes = runGit(workspace.worktreePath, ['status', '--porcelain']);
  const changedFiles = statusRes.ok
    ? statusRes.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => line.slice(2).trim().replace(/^->\s*/, ''))
    : [];

  const diffTracked = runGit(workspace.worktreePath, ['diff', 'HEAD']);
  const diffText = redactSecrets((diffTracked.stdout || '').slice(0, 24_000));

  return {
    changedFiles,
    diff: diffText,
    status: changedFiles.length > 0 ? 'diff_ready' : 'active',
  };
}

/**
 * Cleans up an isolated git worktree and deletes its temporary branch safely.
 */
export function cleanupIsolatedWorkspace(
  workspace: ExecutionWorkspace,
  repository?: Repository,
): { ok: boolean; error?: string } {
  if (workspace.mode !== 'git_worktree' || !workspace.worktreePath) {
    workspace.status = 'cleaned';
    workspace.updatedAt = new Date().toISOString();
    return { ok: true };
  }

  const repoPath = repository?.localPath ? resolve(repository.localPath) : null;
  if (repoPath && existsSync(repoPath)) {
    runGit(repoPath, ['worktree', 'remove', '--force', workspace.worktreePath]);
    runGit(repoPath, ['branch', '-D', workspace.branchName]);
  } else if (existsSync(workspace.worktreePath)) {
    rmSync(workspace.worktreePath, { recursive: true, force: true });
  }

  workspace.status = 'cleaned';
  workspace.updatedAt = new Date().toISOString();
  return { ok: true };
}
