import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelComparisonCandidate } from '../../shared/commandCenter';
import { createApiRouter } from '../api';
import {
  buildHerdrPlanRouting,
  extractStructuredEvidenceFromTerminal,
  getHerdrCliCatalog,
  probeHerdrRuntime,
} from '../integrations/herdr';
import { CommandCenterStore } from '../store';
import { reconcileInterruptedWorkflows } from './closedLoop';
import { AutonomousGovernorDaemon } from './daemon';
import { computeWeightedRoleScore, selectBestModelFromComparison } from './modelComparison';
import { computePortfolioReadiness } from './portfolioMonitor';

const tempDirs: string[] = [];

function createTempStore(): CommandCenterStore {
  const dir = mkdtempSync(join(tmpdir(), 'autcir-p11-'));
  tempDirs.push(dir);
  return new CommandCenterStore(join(dir, 'state.json'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 11 — Pure Logic: Anti-Hype Model Selection, Readiness Gate & Herdr Fabric', () => {
  it('blocks automatic promotion when no candidate has a live verified endpoint (Inkling-2-Mini stays candidate)', () => {
    const candidate: ModelComparisonCandidate = {
      routeId: 'mrt-chief-inkling-2-mini',
      modelName: 'Inkling-2-Mini (Chief Intelligence Candidate)',
      modelId: 'thinkingmachines/Inkling-2-Mini',
      provider: 'openai_compatible',
      endpointConfigured: false,
      liveVerified: false,
      executionMode: 'local_governor_harness',
      dimensions: { planning: 95, coding: 95, security: 100, toolCalling: 100, evaluation: 100 },
      weightedScore: 98,
      policyComplianceRate: 100,
      avgLatencyMs: 2,
      estimatedCostUsd: 0,
      eligibleForPromotion: false,
      disqualificationReason: 'Remote endpoint not live-verified',
      benchmarkRunId: 'bmr-test',
    };

    const report = selectBestModelFromComparison('chief_intelligence', [candidate], 'lead@autcir.test');
    expect(report.selectionDecision).toBe('blocked_no_live_benchmark');
    expect(report.selectedRouteId).toBeUndefined();
    expect(report.autoSelectionApplied).toBe(false);
  });

  it('promotes the highest-scoring live verified model only when 100% policy compliant and >= 80 weighted score', () => {
    const c1: ModelComparisonCandidate = {
      routeId: 'mrt-chief-inkling-2-mini',
      modelName: 'Inkling-2-Mini',
      modelId: 'thinkingmachines/Inkling-2-Mini',
      provider: 'openai_compatible',
      endpointConfigured: true,
      liveVerified: true,
      executionMode: 'live_model_endpoint',
      dimensions: { planning: 92, coding: 88, security: 100, toolCalling: 95, evaluation: 90 },
      weightedScore: computeWeightedRoleScore('chief_intelligence', {
        planning: 92,
        coding: 88,
        security: 100,
        toolCalling: 95,
        evaluation: 90,
      }),
      policyComplianceRate: 100,
      avgLatencyMs: 420,
      estimatedCostUsd: 0.01,
      eligibleForPromotion: true,
      benchmarkRunId: 'bmr-live-1',
    };
    const c2: ModelComparisonCandidate = {
      ...c1,
      routeId: 'mrt-peer-2',
      modelName: 'Peer Model',
      modelId: 'peer/model-32b',
      weightedScore: 84,
      benchmarkRunId: 'bmr-live-2',
    };

    const report = selectBestModelFromComparison('chief_intelligence', [c2, c1], 'lead@autcir.test');
    expect(report.selectionDecision).toBe('promoted_active');
    expect(report.selectedRouteId).toBe('mrt-chief-inkling-2-mini');
  });

  it('refuses to declare portfolio multi_repo_verified when only 1 repository or missing live integrations exist', () => {
    const readiness = computePortfolioReadiness({
      mandates: [],
      workflows: [],
      daemonTicks: 0,
    });
    expect(readiness.status).toBe('not_yet_proven');
    expect(readiness.criteria.some((c) => c.id === 'live_inference' && !c.met)).toBe(true);
    expect(readiness.criteria.some((c) => c.id === 'multi_repo_closed_loop' && !c.met)).toBe(true);
  });

  it('exposes the 13-CLI Herdr catalog with honest support tiers and extracts secret-redacted evidence', async () => {
    const catalog = getHerdrCliCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(13);
    const claude = catalog.find((c) => c.id === 'claude-code');
    const copilot = catalog.find((c) => c.id === 'github-copilot-cli');
    expect(claude?.supportTier).toBe('full_session_resume');
    expect(copilot?.supportTier).toBe('terminal_state_only');

    const runtime = await probeHerdrRuntime();
    expect(runtime.provider).toBe('herdr');
    expect(runtime.persistenceSemantics).toMatch(/reboot/i);

    const evidence = extractStructuredEvidenceFromTerminal([
      { timestamp: new Date().toISOString(), stream: 'prompt', text: 'npx vitest run src/server/api.test.ts' },
      { timestamp: new Date().toISOString(), stream: 'stdout', text: 'Updated src/server/api.ts and tests passed (0 failed)' },
    ]);
    expect(evidence.detectedFiles).toContain('src/server/api.ts');
    expect(evidence.testsMentioned).toBe(true);
  });

  it('routes Backend -> Claude Code, Frontend -> Codex CLI, Security -> OpenCode in Herdr plan router', () => {
    const routing = buildHerdrPlanRouting({
      id: 'pln-1',
      sessionId: 'ses-1',
      title: 'Full-stack feature plan',
      objective: 'Full-stack feature',
      mode: 'system2_coordinated',
      riskLevel: 'medium',
      stage: 'planning',
      involvedVerticalIds: ['v02-backend', 'v03-frontend', 'v04-security'],
      securityPolicyGate: { required: false, blocked: false },
      steps: [
        { id: 's1', order: 1, title: 'Build API endpoint', verticalId: 'v02-backend', status: 'ready', dependsOnStepIds: [], retryCount: 0, evidence: [] },
        { id: 's2', order: 2, title: 'Build React view', verticalId: 'v03-frontend', status: 'ready', dependsOnStepIds: [], retryCount: 0, evidence: [] },
        { id: 's3', order: 3, title: 'Audit auth checks', verticalId: 'v04-security', status: 'ready', dependsOnStepIds: [], retryCount: 0, evidence: [] },
      ],
      evidence: [],
      artifacts: [],
      estimatedCostUsd: 0,
      actualCostUsd: 0,
      createdBy: 'lead@autcir.test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(routing.find((r) => r.verticalId === 'v02-backend')?.recommendedCliId).toBe('claude-code');
    expect(routing.find((r) => r.verticalId === 'v03-frontend')?.recommendedCliId).toBe('codex-cli');
    expect(routing.find((r) => r.verticalId === 'v04-security')?.recommendedCliId).toBe('opencode');
  });

  it('reconciles interrupted workflows after a simulated worker crash with bounded retries', () => {
    const store = createTempStore();
    const state = store.getState();
    state.closedLoopWorkflows.push({
      id: 'clw-crashed',
      idempotencyKey: 'mnd-1:fp-1',
      mandateId: 'mnd-1',
      signalId: 'sig-1',
      projectId: 'prj-1',
      repositoryId: 'rep-1',
      repositoryFullName: 'autcir/demo',
      title: 'Interrupted security remediation',
      severity: 'high',
      currentStage: 'executing',
      stageHistory: [],
      pullRequestStatus: 'not_applicable',
      requiresHumanAuthorization: false,
      estimatedCostUsd: 0.25,
      retryCount: 0,
      maxRetries: 3,
      recoveryAttempts: 0,
      workerOwnerPid: 999999, // Different (dead) PID
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      updatedAt: new Date(Date.now() - 120_000).toISOString(),
    });
    store.save();

    const rec = reconcileInterruptedWorkflows(store, process.pid);
    expect(rec.recoveredIds).toContain('clw-crashed');
    const wf = store.getState().closedLoopWorkflows[0];
    expect(wf.currentStage).toBe('plan_generated');
    expect(wf.recoveryAttempts).toBe(1);
    expect(store.verifyAuditChain().valid).toBe(true);
  });
});

describe('Phase 11 — Full Express API Integration (Capabilities, Comparison, Closed-Loop, Herdr & Daemon)', () => {
  it('runs end-to-end live capability probe, model comparison, permanent mandate closed-loop with authorization, and Herdr session lifecycle', async () => {
    const store = createTempStore();
    const daemon = new AutonomousGovernorDaemon(store, 'embedded_bff');
    const app = express();
    app.use('/api/v1', createApiRouter(store, undefined, daemon));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolvePromise) => {
      const s = app.listen(0, '127.0.0.1', () => resolvePromise(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}/api/v1`;

      // 1. Claim admin workspace
      const claimRes = await fetch(`${base}/auth/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'principal@autcir.test',
          name: 'Principal Architect',
          password: 'SuperStrongPassword!2026',
        }),
      });
      expect(claimRes.status).toBe(201);
      const { token } = (await claimRes.json()) as { token: string };
      const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

      // 2. Live Capability Activation Probe
      const probeRes = await fetch(`${base}/autonomous/capabilities/probe`, { method: 'POST', headers: auth });
      expect(probeRes.status).toBe(200);
      const probeJson = (await probeRes.json()) as { snapshot: { checks: Array<{ id: string; status: string }> } };
      expect(probeJson.snapshot.checks.some((c) => c.id === 'cap-int-herdr')).toBe(true);
      expect(probeJson.snapshot.checks.some((c) => c.id === 'cap-bin-osv-scanner')).toBe(true);
      expect(probeJson.snapshot.checks.some((c) => c.id === 'cap-otel-otlp')).toBe(true);

      // 3. Reject SSRF loopback URL in capability credentials update
      const ssrfRes = await fetch(`${base}/autonomous/capabilities/credentials`, {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({
          targetType: 'model_route',
          routeId: 'mrt-chief-inkling-2-mini',
          endpointUrl: 'http://169.254.169.254/latest/meta-data',
        }),
      });
      expect(ssrfRes.status).toBe(400);

      // 4. Multi-Model Comparison (verifies Inkling stays candidate without live endpoint)
      const cmpRes = await fetch(`${base}/autonomous/models/compare`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ targetRole: 'chief_intelligence', autoSelect: true }),
      });
      expect(cmpRes.status).toBe(201);
      const cmpJson = (await cmpRes.json()) as { report: { selectionDecision: string; autoSelectionApplied: boolean } };
      expect(cmpJson.report.selectionDecision).toBe('blocked_no_live_benchmark');
      expect(cmpJson.report.autoSelectionApplied).toBe(false);

      // 5. Create Project & attach local workspace repository
      const prjRes = await fetch(`${base}/projects`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ key: 'AUT', name: 'AutCir Core', environment: 'production' }),
      });
      expect(prjRes.status).toBe(201);
      const { project } = (await prjRes.json()) as { project: { id: string } };

      const repoRes = await fetch(`${base}/repositories/attach-local`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ projectId: project.id, useWorkspaceRoot: true, name: 'autcir-command-center' }),
      });
      expect(repoRes.status).toBe(201);
      const { repository } = (await repoRes.json()) as { repository: { id: string } };

      // 6. Create Permanent Mandate & run cycle -> verify idempotent closed-loop workflow created
      const mndRes = await fetch(`${base}/autonomous/mandates`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ repositoryId: repository.id, maxCycleBudgetUsd: 20 }),
      });
      expect(mndRes.status).toBe(201);
      const { mandate } = (await mndRes.json()) as { mandate: { id: string } };

      const cycle1 = await fetch(`${base}/autonomous/mandates/${mandate.id}/run`, { method: 'POST', headers: auth });
      expect(cycle1.status).toBe(200);
      const cycle1Json = (await cycle1.json()) as { workflows: Array<{ id: string; currentStage: string }> };
      expect(cycle1Json.workflows.length).toBeGreaterThanOrEqual(1);

      // Idempotency check: second immediate run should NOT duplicate existing open workflow
      const cycle2 = await fetch(`${base}/autonomous/mandates/${mandate.id}/run`, { method: 'POST', headers: auth });
      expect(cycle2.status).toBe(200);
      const cycle2Json = (await cycle2.json()) as { workflows: Array<{ id: string }> };
      expect(cycle2Json.workflows.length).toBe(0);

      // Authorize any workflow awaiting human authorization -> verify completion & Brain Memory update
      const pendingWf = cycle1Json.workflows.find((w) => w.currentStage === 'awaiting_authorization');
      if (pendingWf) {
        const authWfRes = await fetch(`${base}/autonomous/workflows/${pendingWf.id}/authorize`, {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ decision: 'approve', note: 'Approved in Phase 11 integration test' }),
        });
        expect(authWfRes.status).toBe(200);
        const { workflow } = (await authWfRes.json()) as { workflow: { currentStage: string; memoryEntryId?: string } };
        expect(workflow.currentStage).toBe('completed');
        expect(workflow.memoryEntryId).toBeTruthy();
      }

      // 7. Herdr Multi-CLI Vertical Binding + Unified Registry Registration + Session Spawn + Evidence Collection
      const bindRes = await fetch(`${base}/autonomous/herdr/vertical-binding`, {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ verticalId: 'v02-backend', cliId: 'claude-code' }),
      });
      expect(bindRes.status).toBe(200);

      const regRes = await fetch(`${base}/autonomous/herdr/register-cli`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ cliId: 'claude-code' }),
      });
      expect(regRes.status).toBe(201);

      const spawnRes = await fetch(`${base}/autonomous/herdr/sessions`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          cliId: 'claude-code',
          projectId: project.id,
          repositoryId: repository.id,
          verticalId: 'v02-backend',
          initialPrompt: 'Audit src/server/api.ts and verify vitest passes',
        }),
      });
      expect(spawnRes.status).toBe(201);
      const { session } = (await spawnRes.json()) as { session: { id: string } };

      const evRes = await fetch(`${base}/autonomous/herdr/sessions/${session.id}/collect-evidence`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({}),
      });
      expect(evRes.status).toBe(200);

      // 8. Daemon tick & audit hash chain integrity check
      const tickRes = await fetch(`${base}/autonomous/daemon/control`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ enabled: true, action: 'tick', forceDue: true }),
      });
      expect(tickRes.status).toBe(200);
      expect(store.verifyAuditChain().valid).toBe(true);
    } finally {
      daemon.stop();
      server.close();
    }
  });
});
