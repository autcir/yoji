import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiRouter } from '../api';
import { SessionManager } from '../security';
import { CommandCenterStore } from '../store';
import { analyzeSourceFile, detectTechnologiesFromFiles } from './codeAnalyzer';
import { answerIntelligenceQuestion, scanLocalRepository } from './indexer';
import { cleanupIsolatedWorkspace, createIsolatedWorkspace, inspectWorkspaceDiff } from '../execution/workspace';
import { runAutomatedPlanReview } from '../execution/review';
import type { Repository } from '../../shared/commandCenter';

function initSampleMultiLanguageGitRepo(dir: string): void {
  mkdirSync(join(dir, 'src/server'), { recursive: true });
  mkdirSync(join(dir, 'src/renderer'), { recursive: true });
  mkdirSync(join(dir, 'services/py'), { recursive: true });
  mkdirSync(join(dir, 'crates/core/src'), { recursive: true });
  mkdirSync(join(dir, 'db/migrations'), { recursive: true });
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  mkdirSync(join(dir, 'infra'), { recursive: true });

  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'sample-polyglot-app',
      dependencies: { react: '^19.0.0', express: '^5.0.0', pg: '^8.12.0', redis: '^4.7.0' },
      devDependencies: { typescript: '^5.8.0', vitest: '^3.0.0' },
    }),
  );
  writeFileSync(
    join(dir, 'src/server/authRouter.ts'),
    `import express from 'express';
export interface AuthSession { userId: string; role: string; }
export function createAuthRouter() {
  const router = express.Router();
  router.post('/auth/refresh', (req, res) => res.json({ ok: true }));
  router.get('/auth/me', (req, res) => res.json({ ok: true }));
  return router;
}
// TODO: add sliding session rotation metric
`,
  );
  writeFileSync(
    join(dir, 'src/server/authRouter.test.ts'),
    `import { describe, it, expect } from 'vitest';
import { createAuthRouter } from './authRouter';
describe('authRouter', () => {
  it('mounts refresh endpoint', () => { expect(createAuthRouter).toBeDefined(); });
  it('mounts profile endpoint', () => { expect(true).toBe(true); });
});
`,
  );
  writeFileSync(
    join(dir, 'src/renderer/LoginPanel.tsx'),
    `import React from 'react';
export function LoginPanel() { return <form>Sign In</form>; }
`,
  );
  writeFileSync(join(dir, 'services/py/requirements.txt'), 'fastapi==0.115.0\npsycopg[binary]==3.2.0\n');
  writeFileSync(
    join(dir, 'services/py/main.py'),
    `from fastapi import FastAPI
app = FastAPI()
@app.get("/v1/health")
async def health():
    return {"status": "ok"}
`,
  );
  writeFileSync(join(dir, 'crates/core/Cargo.toml'), '[package]\nname = "core"\nversion = "0.1.0"\n[dependencies]\nsqlx = "0.8"\n');
  writeFileSync(join(dir, 'crates/core/src/lib.rs'), 'pub struct EngineConfig { pub workers: usize }\npub fn boot_engine() -> bool { true }\n');
  writeFileSync(
    join(dir, 'db/migrations/001_init.sql'),
    'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, role TEXT NOT NULL);\n',
  );
  writeFileSync(join(dir, 'Dockerfile'), 'FROM node:22-alpine\nWORKDIR /app\n');
  writeFileSync(join(dir, 'docker-compose.yml'), 'services:\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7\n');
  writeFileSync(join(dir, 'infra/main.tf'), 'resource "null_resource" "cluster" {}\n');
  writeFileSync(join(dir, '.github/workflows/ci.yml'), 'name: CI\non: [push]\n');
  writeFileSync(
    join(dir, 'openapi.yaml'),
    'openapi: 3.1.0\npaths:\n  /v1/projects:\n    get:\n      summary: List projects\n',
  );

  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@autcir.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'AutCir Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'Initial polyglot commit'], { cwd: dir, stdio: 'ignore' });
}

describe('Phase 9 — Project Intelligence, Incremental Indexing, Parallel DAG, Workspaces & Review Engine', () => {
  let tempDir: string;
  let sampleRepoDir: string;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;
  let store: CommandCenterStore;
  let ownerToken: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'autcir-phase9-'));
    sampleRepoDir = join(tempDir, 'sample-repo');
    mkdirSync(sampleRepoDir, { recursive: true });
    initSampleMultiLanguageGitRepo(sampleRepoDir);

    store = new CommandCenterStore(join(tempDir, 'state.json'));
    const app = express();
    app.use('/api/v1', createApiRouter(store, new SessionManager()));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}/api/v1`;
        resolve();
      });
    });

    const claimRes = await fetch(`${baseUrl}/auth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@autcir.dev',
        name: 'AutCir Owner',
        password: 'StrongPassword#2026',
        organizationName: 'AutCir Phase9 Lab',
      }),
    });
    const claimBody = (await claimRes.json()) as { token: string };
    ownerToken = claimBody.token;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('analyzes TypeScript AST, Python FastAPI, Rust, SQL, OpenAPI and detects real technologies from file evidence', () => {
    const tsOut = analyzeSourceFile({
      relPath: 'src/server/authRouter.ts',
      content: `import express from 'express';\nexport interface AuthSession { id: string }\nexport function boot() { const router = express.Router(); router.post('/auth/refresh', (_req, res) => res.json({})); }\n`,
      sizeBytes: 180,
    });
    expect(tsOut.entry.symbols.some((s) => s.name === 'AuthSession' && s.kind === 'interface')).toBe(true);
    expect(tsOut.entry.symbols.some((s) => s.name === 'boot' && s.exported)).toBe(true);
    expect(tsOut.apis.some((a) => a.method === 'POST' && a.path === '/auth/refresh')).toBe(true);

    const fileContents = new Map<string, string>([
      ['package.json', JSON.stringify({ dependencies: { react: '^19', express: '^5', redis: '^4' }, devDependencies: { typescript: '^5' } })],
      ['crates/core/Cargo.toml', '[dependencies]\nsqlx = "0.8"'],
      ['services/py/requirements.txt', 'fastapi==0.115.0'],
      ['Dockerfile', 'FROM node:22'],
      ['docker-compose.yml', 'services:\n  db:\n    image: postgres:16'],
    ]);
    const techs = detectTechnologiesFromFiles(fileContents, [
      'package.json',
      'crates/core/Cargo.toml',
      'services/py/requirements.txt',
      'Dockerfile',
      'docker-compose.yml',
      'infra/main.tf',
      '.github/workflows/ci.yml',
      'openapi.yaml',
    ]);
    const names = techs.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Node.js',
        'TypeScript',
        'React',
        'Rust / Cargo',
        'Python',
        'FastAPI',
        'PostgreSQL',
        'Redis',
        'Docker',
        'Docker Compose',
        'Terraform',
        'GitHub Actions',
        'OpenAPI',
      ]),
    );
  });

  it('performs real incremental Git indexing (SHA-256 cache hits on unchanged files, re-parses only modified file)', () => {
    const fakeRepo: Repository = {
      id: 'repo-unit-1',
      projectId: 'prj-unit-1',
      provider: 'local',
      owner: 'local',
      name: 'sample-repo',
      fullName: 'local/sample-repo',
      defaultBranch: 'main',
      visibility: 'private',
      url: `file://${sampleRepoDir}`,
      localPath: sampleRepoDir,
      syncStatus: 'synced',
      snapshot: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const first = scanLocalRepository({ repository: fakeRepo, localPath: sampleRepoDir });
    expect(first.status).toBe('indexed');
    expect(first.commitSha.length).toBeGreaterThanOrEqual(7);
    expect(first.filesIndexed).toBeGreaterThanOrEqual(10);
    expect(first.filesSkippedIncremental).toBe(0);
    expect(first.apiCatalog.some((a) => a.path === '/auth/refresh')).toBe(true);
    expect(first.apiCatalog.some((a) => a.path === '/v1/health' && a.framework === 'FastAPI')).toBe(true);
    expect(first.apiCatalog.some((a) => a.path === '/v1/projects' && a.framework === 'OpenAPI')).toBe(true);
    expect(first.databaseCatalog.some((d) => d.name === 'users')).toBe(true);
    expect(first.testCatalog.some((t) => t.testFile.endsWith('authRouter.test.ts'))).toBe(true);
    expect(first.architecture.nodes.length).toBeGreaterThanOrEqual(3);
    expect(first.architecture.edges.length).toBeGreaterThanOrEqual(2);

    // Second scan without edits must skip ALL files via SHA-256 hash cache
    const second = scanLocalRepository({ repository: fakeRepo, localPath: sampleRepoDir, previousIndex: first });
    expect(second.version).toBe(2);
    expect(second.filesSkippedIncremental).toBe(first.filesIndexed);

    // Modify 1 file and confirm only that 1 file is re-parsed
    writeFileSync(
      join(sampleRepoDir, 'src/renderer/LoginPanel.tsx'),
      `import React from 'react';\nexport function LoginPanel() { return <form>Updated Sign In</form>; }\n`,
    );
    const third = scanLocalRepository({ repository: fakeRepo, localPath: sampleRepoDir, previousIndex: second });
    expect(third.filesSkippedIncremental).toBe(third.filesIndexed - 1);

    // Query intelligence with commit SHA provenance
    const qa = answerIntelligenceQuestion([third], 'Dove si trova autenticazione refresh token?');
    expect(qa.matchedFiles.some((f) => f.includes('authRouter.ts'))).toBe(true);
    expect(qa.provenance[0].commitSha).toBe(third.commitSha.slice(0, 12));
  });

  it('creates isolated Git worktrees, detects multi-agent file conflicts in Review Engine, blocks self-approval, and cleans up safely', () => {
    const repo: Repository = {
      id: 'repo-wt',
      projectId: 'prj-wt',
      provider: 'local',
      owner: 'local',
      name: 'sample-repo',
      fullName: 'local/sample-repo',
      defaultBranch: 'main',
      visibility: 'private',
      url: `file://${sampleRepoDir}`,
      localPath: sampleRepoDir,
      syncStatus: 'synced',
      snapshot: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const wsA = createIsolatedWorkspace({ planId: 'pln-conf', stepId: 'stp-a', projectId: 'prj-wt', repository: repo });
    const wsB = createIsolatedWorkspace({ planId: 'pln-conf', stepId: 'stp-b', projectId: 'prj-wt', repository: repo });
    expect(wsA.mode).toBe('git_worktree');
    expect(wsB.mode).toBe('git_worktree');
    expect(wsA.worktreePath).not.toBe(wsB.worktreePath);
    expect(wsA.branchName).not.toBe(wsB.branchName);

    // Simulate two parallel agents editing the same file in separate isolated worktrees
    writeFileSync(join(wsA.worktreePath!, 'src/server/authRouter.ts'), '// edit from agent A\n');
    writeFileSync(join(wsB.worktreePath!, 'src/server/authRouter.ts'), '// edit from agent B\n');

    const diffA = inspectWorkspaceDiff(wsA);
    expect(diffA.changedFiles).toContain('src/server/authRouter.ts');
    expect(diffA.diff).toContain('+ // edit from agent A'.replace('+ ', '+'));

    const review = runAutomatedPlanReview({
      plan: {
        id: 'pln-conf',
        sessionId: 'brn-1',
        projectId: 'prj-wt',
        title: 'Conflict test',
        objective: 'Conflict test',
        mode: 'system2_coordinated',
        riskLevel: 'medium',
        stage: 'review',
        involvedVerticalIds: ['v02-backend', 'v04-security'],
        securityPolicyGate: { required: false, blocked: false },
        steps: [],
        evidence: [],
        estimatedCostUsd: 0,
        actualCostUsd: 0,
        createdBy: 'owner@autcir.dev',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      workspaces: [wsA, wsB],
      indexes: [],
    });

    expect(review.selfApprovalBlocked).toBe(true);
    expect(review.conflicts.length).toBe(1);
    expect(review.status).toBe('changes_requested');

    cleanupIsolatedWorkspace(wsA, repo);
    cleanupIsolatedWorkspace(wsB, repo);
    expect(wsA.status).toBe('cleaned');
    expect(wsB.status).toBe('cleaned');
  });

  it('executes full Phase 9 API lifecycle: attach-local -> incremental index -> Brain parallel DAG -> schedule -> review -> human approve -> deliver', async () => {
    const authHeaders = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' };

    // 1. Create Project
    const projRes = await fetch(`${baseUrl}/projects`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'AutCir Core', key: 'CORE', environment: 'staging' }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // 2. Attach local git repo
    const attachRes = await fetch(`${baseUrl}/repositories/attach-local`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: project.id, localPath: sampleRepoDir }),
    });
    expect(attachRes.status).toBe(201);
    const { repository } = (await attachRes.json()) as { repository: { id: string } };

    // 3. Index repository via API
    const idxRes = await fetch(`${baseUrl}/repositories/${repository.id}/index`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(idxRes.status).toBe(200);
    const { index } = (await idxRes.json()) as { index: { commitSha: string; filesIndexed: number } };
    expect(index.filesIndexed).toBeGreaterThan(5);

    // 4. Verify Brain Context includes Project Intelligence provenance
    const ctxRes = await fetch(`${baseUrl}/brain/context?projectId=${project.id}`, { headers: authHeaders });
    expect(ctxRes.status).toBe(200);
    const { context } = (await ctxRes.json()) as { context: { intelligenceSummary?: { totalFilesIndexed: number } } };
    expect(context.intelligenceSummary?.totalFilesIndexed).toBe(index.filesIndexed);

    // 5. Create Brain session & send multi-vertical prompt -> produces parallel DAG + ContextPackages
    const sesRes = await fetch(`${baseUrl}/brain/sessions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: project.id, title: 'Phase 9 DAG Test' }),
    });
    const { session } = (await sesRes.json()) as { session: { id: string } };

    const msgRes = await fetch(`${baseUrl}/brain/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        content: 'Implement backend API endpoint, database schema migration, frontend UI panel, and QA tests for refresh token',
        projectId: project.id,
      }),
    });
    expect(msgRes.status).toBe(201);
    const { plan } = (await msgRes.json()) as {
      plan: {
        id: string;
        steps: Array<{ id: string; lane?: number; dependsOnStepIds: string[]; contextPackage?: { indexedCommitSha?: string } }>;
      };
    };
    expect(plan.steps.length).toBeGreaterThanOrEqual(3);
    // Verify Lane 1 steps exist in parallel (share the same prerequisite array instead of linear chaining)
    const lane1 = plan.steps.filter((s) => s.lane === 1);
    expect(lane1.length).toBeGreaterThanOrEqual(2);
    expect(lane1[0].dependsOnStepIds).toEqual(lane1[1].dependsOnStepIds);
    expect(plan.steps[0].contextPackage?.indexedCommitSha).toBe(index.commitSha.slice(0, 12));

    // 6. Schedule ready steps -> provisions isolated Git worktree workspaces
    const schedRes = await fetch(`${baseUrl}/brain/plans/${plan.id}/schedule`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(schedRes.status).toBe(200);
    const schedData = (await schedRes.json()) as { scheduledCount: number; workspaces: Array<{ id: string; mode: string }> };
    expect(schedData.scheduledCount).toBeGreaterThanOrEqual(1);
    expect(schedData.workspaces[0].mode).toBe('git_worktree');

    // 7. Attach verifiable evidence & run automated review
    const evRes = await fetch(`${baseUrl}/brain/plans/${plan.id}/evidence`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'test_run', title: 'Phase 9 vitest', summary: 'All tests passed' }),
    });
    expect(evRes.status).toBe(201);

    const revRes = await fetch(`${baseUrl}/brain/plans/${plan.id}/review`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(revRes.status).toBe(201);
    const { review } = (await revRes.json()) as { review: { id: string; status: string; selfApprovalBlocked: boolean } };
    expect(review.selfApprovalBlocked).toBe(true);
    expect(review.status).toBe('verified_ready_for_human');

    // 8. Human approves review & delivers plan
    const decRes = await fetch(`${baseUrl}/brain/reviews/${review.id}/decide`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ decision: 'approve', note: 'Verified clean' }),
    });
    expect(decRes.status).toBe(200);

    const delivRes = await fetch(`${baseUrl}/brain/plans/${plan.id}/deliver`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(delivRes.status).toBe(200);
    const delivData = (await delivRes.json()) as { plan: { deliveryState: string } };
    expect(delivData.plan.deliveryState).toBe('delivered');

    // Cleanup worktrees created during API test
    for (const ws of schedData.workspaces) {
      await fetch(`${baseUrl}/brain/workspaces/${ws.id}`, { method: 'DELETE', headers: authHeaders });
    }

    // Verify SHA-256 audit hash chain integrity
    const auditVerify = await fetch(`${baseUrl}/audit-logs/verify`, { headers: authHeaders });
    const auditData = (await auditVerify.json()) as { valid: boolean };
    expect(auditData.valid).toBe(true);
  });
});
