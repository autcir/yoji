import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '../shared/commandCenter';
import { createApiRouter } from './api';
import { CommandCenterStore } from './store';

describe('AutCir /api/v1 Independent Verification Suite (Gates 2, 3, 4)', () => {
  let tmpDir: string;
  let store: CommandCenterStore;
  let server: Server;
  let baseUrl: string;

  async function apiCall(
    path: string,
    options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    return fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  }

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'autcir-test-'));
    store = new CommandCenterStore(join(tmpDir, 'state.json'));
    const app = express();
    app.use('/api/v1', createApiRouter(store));
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
  });

  afterEach(async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    delete process.env.EROS_WEBHOOK_SECRET;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces full 7-role RBAC matrix across domains and rejects unauthorized actions', async () => {
    // 1. Unauthenticated access must return 401
    expect((await apiCall('/overview')).status).toBe(401);

    // 2. Claim initial owner account
    const claimRes = await apiCall('/auth/claim', {
      method: 'POST',
      body: {
        email: 'owner@autcir.dev',
        name: 'Lead Owner',
        password: 'Owner-Password-2026!',
        organizationName: 'AutCir Ops',
      },
    });
    expect(claimRes.status).toBe(201);
    const owner = (await claimRes.json()) as { token: string; user: { id: string; role: Role } };

    // 3. Second claim must fail with 409
    const secondClaim = await apiCall('/auth/claim', {
      method: 'POST',
      body: { email: 'attacker@autcir.dev', name: 'Attacker', password: 'Attacker-Password-2026!' },
    });
    expect(secondClaim.status).toBe(409);

    // 4. Create one user for each of the remaining 6 roles
    const roles: Role[] = ['admin', 'tech_lead', 'developer', 'devops', 'reviewer', 'observer'];
    const tokens: Record<Role, string> = {
      owner: owner.token,
      admin: '',
      tech_lead: '',
      developer: '',
      devops: '',
      reviewer: '',
      observer: '',
    };
    const userIds: Record<Role, string> = {
      owner: owner.user.id,
      admin: '',
      tech_lead: '',
      developer: '',
      devops: '',
      reviewer: '',
      observer: '',
    };

    for (const role of roles) {
      const addRes = await apiCall('/team/members', {
        method: 'POST',
        token: owner.token,
        body: {
          email: `${role}@autcir.dev`,
          name: `${role} User`,
          password: `${role}-StrongPass-2026!`,
          role,
        },
      });
      expect(addRes.status).toBe(201);
      const { member } = (await addRes.json()) as { member: { id: string } };
      userIds[role] = member.id;

      const loginRes = await apiCall('/auth/login', {
        method: 'POST',
        body: { email: `${role}@autcir.dev`, password: `${role}-StrongPass-2026!` },
      });
      expect(loginRes.status).toBe(200);
      const loginData = (await loginRes.json()) as { token: string };
      tokens[role] = loginData.token;
    }

    // Create a shared project with all users as members to test pure role permissions
    const projRes = await apiCall('/projects', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Shared Core',
        key: 'CORE',
        memberIds: Object.values(userIds),
      },
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Projects:write -> owner, admin, tech_lead, devops allowed; developer, reviewer, observer denied (403)
    expect((await apiCall('/projects', { method: 'POST', token: tokens.admin, body: { name: 'Admin P' } })).status).toBe(201);
    expect((await apiCall('/projects', { method: 'POST', token: tokens.tech_lead, body: { name: 'TL P' } })).status).toBe(201);
    expect((await apiCall('/projects', { method: 'POST', token: tokens.devops, body: { name: 'DevOps P' } })).status).toBe(201);
    expect((await apiCall('/projects', { method: 'POST', token: tokens.developer, body: { name: 'Dev P' } })).status).toBe(403);
    expect((await apiCall('/projects', { method: 'POST', token: tokens.reviewer, body: { name: 'Rev P' } })).status).toBe(403);
    expect((await apiCall('/projects', { method: 'POST', token: tokens.observer, body: { name: 'Obs P' } })).status).toBe(403);

    // Tasks:write -> developer allowed; reviewer & observer denied (403)
    expect((await apiCall('/tasks', { method: 'POST', token: tokens.developer, body: { title: 'Dev Task', projectId: project.id } })).status).toBe(201);
    expect((await apiCall('/tasks', { method: 'POST', token: tokens.reviewer, body: { title: 'Rev Task', projectId: project.id } })).status).toBe(403);
    expect((await apiCall('/tasks', { method: 'POST', token: tokens.observer, body: { title: 'Obs Task', projectId: project.id } })).status).toBe(403);

    // Approvals:request & approvals:decide -> developer can request, CANNOT decide; reviewer & devops CAN decide; observer CANNOT request or decide
    expect((await apiCall('/approvals', { method: 'POST', token: tokens.observer, body: { title: 'Obs', resource: 'x', projectId: project.id } })).status).toBe(403);
    const aprRes = await apiCall('/approvals', {
      method: 'POST',
      token: tokens.developer,
      body: { type: 'deployment', title: 'Deploy v2', resource: 'prod-cluster', projectId: project.id },
    });
    expect(aprRes.status).toBe(201);
    const { approval } = (await aprRes.json()) as { approval: { id: string } };
    expect((await apiCall(`/approvals/${approval.id}/decide`, { method: 'POST', token: tokens.developer, body: { decision: 'approved' } })).status).toBe(403);
    expect((await apiCall(`/approvals/${approval.id}/decide`, { method: 'POST', token: tokens.observer, body: { decision: 'approved' } })).status).toBe(403);
    expect((await apiCall(`/approvals/${approval.id}/decide`, { method: 'POST', token: tokens.reviewer, body: { decision: 'approved', note: 'LGTM' } })).status).toBe(200);

    // Integrations:write -> owner, admin, devops allowed; tech_lead, developer, reviewer, observer denied
    expect((await apiCall('/integrations/eros', { method: 'PUT', token: tokens.devops, body: { endpointUrl: 'https://eros.example.com' } })).status).toBe(200);
    expect((await apiCall('/integrations/eros', { method: 'PUT', token: tokens.tech_lead, body: { endpointUrl: 'https://eros.example.com' } })).status).toBe(403);
    expect((await apiCall('/integrations/eros', { method: 'PUT', token: tokens.developer, body: { endpointUrl: 'https://eros.example.com' } })).status).toBe(403);

    // Governance:write (policies/budgets/members) -> owner & admin only; devops/tech_lead/developer/reviewer/observer denied
    expect((await apiCall('/policies', { method: 'POST', token: tokens.admin, body: { name: 'Prod Guard' } })).status).toBe(201);
    expect((await apiCall('/policies', { method: 'POST', token: tokens.devops, body: { name: 'Denied Pol' } })).status).toBe(403);
    expect((await apiCall('/policies', { method: 'POST', token: tokens.tech_lead, body: { name: 'Denied Pol' } })).status).toBe(403);

    // Audit:read -> owner, admin, tech_lead, devops, reviewer allowed; developer & observer denied
    expect((await apiCall('/audit-logs', { token: tokens.reviewer })).status).toBe(200);
    expect((await apiCall('/audit-logs', { token: tokens.developer })).status).toBe(403);
    expect((await apiCall('/audit-logs', { token: tokens.observer })).status).toBe(403);

    // NOT IMPLEMENTED adapters return 501 explicitly
    expect((await apiCall('/integrations/claude_code', { method: 'PUT', token: owner.token, body: { endpointUrl: 'https://x.example.com' } })).status).toBe(501);
    expect((await apiCall('/integrations/codex/test', { method: 'POST', token: owner.token })).status).toBe(501);
    expect((await apiCall('/integrations/monitoring/test', { method: 'POST', token: owner.token })).status).toBe(501);
  });

  it('prevents cross-project IDOR access by resource ID until user is explicitly assigned to the project', async () => {
    const claimRes = await apiCall('/auth/claim', {
      method: 'POST',
      body: { email: 'owner@autcir.dev', name: 'Owner', password: 'Owner-Password-2026!' },
    });
    const { token: ownerToken } = (await claimRes.json()) as { token: string };

    const addDev = await apiCall('/team/members', {
      method: 'POST',
      token: ownerToken,
      body: { email: 'dev@autcir.dev', name: 'Dev', password: 'Dev-Password-2026!', role: 'developer' },
    });
    const { member: devUser } = (await addDev.json()) as { member: { id: string } };
    const loginDev = await apiCall('/auth/login', {
      method: 'POST',
      body: { email: 'dev@autcir.dev', password: 'Dev-Password-2026!' },
    });
    const { token: devToken } = (await loginDev.json()) as { token: string };

    // Project A includes Dev; Project B is restricted to Owner only
    const projARes = await apiCall('/projects', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Project Alpha', key: 'ALPHA', memberIds: [devUser.id] },
    });
    const { project: projA } = (await projARes.json()) as { project: { id: string } };

    const projBRes = await apiCall('/projects', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Secret Beta', key: 'BETA' },
    });
    const { project: projB } = (await projBRes.json()) as { project: { id: string } };

    // Owner creates Task, Document, Incident, and Approval inside Project B
    const taskBRes = await apiCall('/tasks', {
      method: 'POST',
      token: ownerToken,
      body: { title: 'Confidential Beta Task', projectId: projB.id },
    });
    const { task: taskB } = (await taskBRes.json()) as { task: { id: string } };

    const docBRes = await apiCall('/documents', {
      method: 'POST',
      token: ownerToken,
      body: { title: 'Confidential Beta ADR', projectId: projB.id, contentMarkdown: '# Top Secret' },
    });
    const { document: docB } = (await docBRes.json()) as { document: { id: string } };

    // Developer list endpoints MUST only see Project A (not Project B, not Task B, not Doc B)
    const devProjects = (await (await apiCall('/projects', { token: devToken })).json()) as { projects: Array<{ id: string }> };
    expect(devProjects.projects.map((p) => p.id)).toEqual([projA.id]);

    const devTasks = (await (await apiCall('/tasks', { token: devToken })).json()) as { tasks: Array<{ id: string }> };
    expect(devTasks.tasks).toHaveLength(0);

    // Direct ID guessing (IDOR) on Project B and its resources MUST return 403
    expect((await apiCall(`/projects/${projB.id}`, { token: devToken })).status).toBe(403);
    expect((await apiCall(`/tasks/${taskB.id}`, { token: devToken })).status).toBe(403);
    expect((await apiCall(`/tasks/${taskB.id}`, { method: 'PATCH', token: devToken, body: { status: 'done' } })).status).toBe(403);
    expect((await apiCall(`/tasks/${taskB.id}`, { method: 'DELETE', token: devToken })).status).toBe(403);
    expect((await apiCall(`/documents/${docB.id}`, { token: devToken })).status).toBe(403);
    expect((await apiCall('/tasks', { method: 'POST', token: devToken, body: { title: 'Injected', projectId: projB.id } })).status).toBe(403);

    // After Owner assigns Dev to Project B, Dev gains authorized access
    const assignRes = await apiCall(`/projects/${projB.id}/members`, {
      method: 'POST',
      token: ownerToken,
      body: { userId: devUser.id },
    });
    expect(assignRes.status).toBe(200);
    expect((await apiCall(`/projects/${projB.id}`, { token: devToken })).status).toBe(200);
    expect((await apiCall(`/tasks/${taskB.id}`, { token: devToken })).status).toBe(200);
  });

  it('enforces brute-force login lockout, HMAC webhook verification, secret masking, and tamper-evident audit hash chain', async () => {
    const claimRes = await apiCall('/auth/claim', {
      method: 'POST',
      body: { email: 'admin@autcir.dev', name: 'Admin', password: 'Admin-Password-2026!' },
    });
    const { token } = (await claimRes.json()) as { token: string };

    // 1. Brute-force lockout after 5 consecutive bad password attempts
    for (let i = 0; i < 4; i += 1) {
      const bad = await apiCall('/auth/login', {
        method: 'POST',
        body: { email: 'admin@autcir.dev', password: `wrong-pass-${i}` },
      });
      expect(bad.status).toBe(401);
    }
    const fifth = await apiCall('/auth/login', {
      method: 'POST',
      body: { email: 'admin@autcir.dev', password: 'wrong-pass-4' },
    });
    expect(fifth.status).toBe(429);
    expect(fifth.headers.get('retry-after')).toBeTruthy();

    // 2. SSRF blocked & secret never leaked in integration response
    expect(
      (await apiCall('/integrations/eros', { method: 'PUT', token, body: { endpointUrl: 'http://169.254.169.254/latest/meta-data' } })).status,
    ).toBe(400);
    const validInt = await apiCall('/integrations/eros', {
      method: 'PUT',
      token,
      body: { endpointUrl: 'https://eros.autcir.example', secret: 'eros_super_secret_token_999' },
    });
    expect(validInt.status).toBe(200);
    const validIntText = await validInt.text();
    expect(validIntText).not.toContain('eros_super_secret_token_999');
    expect(validIntText).toContain('"hasSecret":true');

    // 3. Webhook HMAC verification: 503 when unset, 401 on bad signature, 200 on valid signature
    expect((await apiCall('/webhooks/github', { method: 'POST', body: { action: 'opened' } })).status).toBe(503);
    process.env.GITHUB_WEBHOOK_SECRET = 'gh_whsec_test_12345';
    const rawPayload = JSON.stringify({ action: 'opened', number: 42 });
    const badWh = await fetch(`${baseUrl}/webhooks/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000' },
      body: rawPayload,
    });
    expect(badWh.status).toBe(401);
    const goodSig = `sha256=${createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET).update(rawPayload).digest('hex')}`;
    const goodWh = await fetch(`${baseUrl}/webhooks/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': goodSig, 'X-GitHub-Event': 'pull_request' },
      body: rawPayload,
    });
    expect(goodWh.status).toBe(200);

    // 4. Audit hash chain verifies cleanly, then detects tampering immediately
    const verifyOk = (await (await apiCall('/audit-logs/verify', { token })).json()) as { valid: boolean; totalEvents: number };
    expect(verifyOk.valid).toBe(true);
    expect(verifyOk.totalEvents).toBeGreaterThan(3);

    // Tamper directly with an audit entry in store
    const targetEntry = store.getState().auditLogs[1];
    targetEntry.details = 'TAMPERED BY ATTACKER';
    const verifyBroken = (await (await apiCall('/audit-logs/verify', { token })).json()) as {
      valid: boolean;
      brokenAtId?: string;
    };
    expect(verifyBroken.valid).toBe(false);
    expect(verifyBroken.brokenAtId).toBe(targetEntry.id);
  });
});
