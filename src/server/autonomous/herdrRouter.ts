import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type {
  Agent,
  HerdrSession,
  Permission,
  Project,
} from '../../shared/commandCenter';
import { createTelemetrySpan, evaluateGovernanceProposal } from '../governor/policyEngine';
import {
  buildHerdrPlanRouting,
  captureHerdrPaneOutput,
  extractStructuredEvidenceFromTerminal,
  getHerdrCliCatalog,
  probeHerdrRuntime,
  sendPromptToHerdrPane,
  spawnHerdrPane,
  stopHerdrPane,
} from '../integrations/herdr';
import { redactSecrets } from '../security';
import type { CommandCenterStore, StoredUser } from '../store';

interface AuthedHerdrRequest extends Request {
  autcirUser?: StoredUser;
}

export interface HerdrRouterHelpers {
  requirePerm: (perm: Permission, resourceType: string) => (req: AuthedHerdrRequest, res: Response, next: NextFunction) => void;
  canAccessProject: (user: StoredUser, project: Project) => boolean;
  canAccessProjectId: (user: StoredUser, projectId?: string) => boolean;
  denyProjectAccess: (user: StoredUser, res: Response, resourceType: string, resourceId: string, projectId?: string) => void;
}

function str(value: unknown, maxLen = 2000): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function paramStr(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createHerdrFabricRouter(store: CommandCenterStore, helpers: HerdrRouterHelpers): Router {
  const router = express.Router();
  const { requirePerm, canAccessProjectId, denyProjectAccess } = helpers;

  function recordSpan(
    name: string,
    status: 'ok' | 'error' | 'blocked',
    startedAtMs: number,
    attributes: Record<string, string | number | boolean>,
  ): void {
    const span = createTelemetrySpan({
      name,
      component: 'herdr_fabric',
      status,
      startedAtMs,
      attributes,
    });
    const state = store.getState();
    state.telemetrySpans.unshift(span);
    if (state.telemetrySpans.length > 400) state.telemetrySpans.length = 400;
    store.save();
  }

  // 1. Live Herdr runtime status, 13-CLI capability matrix, sessions & registered Herdr agents
  router.get('/autonomous/herdr/status', requirePerm('read', 'herdr_fabric'), async (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const state = store.getState();
    const runtime = await probeHerdrRuntime();
    const catalog = getHerdrCliCatalog();
    const sessions = state.herdrSessions.filter((s) => canAccessProjectId(user, s.projectId));
    const registeredAgents = state.agents.filter((a) => a.provider === 'herdr');

    res.json({
      runtime,
      catalog,
      sessions,
      registeredAgents,
      verticalCliBindings: state.verticalCliBindings,
      architecture: {
        brain: 'Central Brain + Engineering Governor (decides, plans, assigns, verifies)',
        controlPlane: 'EROS Control Plane + Policy Engine (policy, approvals, budgets, tasks, evidence)',
        executionFabric: [
          { id: 'herdr', name: 'Herdr Multi-CLI Runtime', role: 'Persistent CLI panes & terminal sessions', replaceable: true },
          { id: 'openhands', name: 'OpenHands Agent Server', role: 'Sandboxed remote coding agent SDK', replaceable: true },
          { id: 'mcp', name: 'MCP Streamable HTTP', role: 'Governed external tool protocol', replaceable: true },
          { id: 'github', name: 'GitHub REST & Actions', role: 'Repositories, PRs & CI/CD pipelines', replaceable: true },
        ],
      },
    });
  });

  // 1b. Bind any Vertical Agent (V01..V12) to a Herdr CLI Engine
  router.patch('/autonomous/herdr/vertical-binding', requirePerm('governance:write', 'herdr_fabric'), (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const verticalId = str(req.body?.verticalId, 60);
    const cliId = str(req.body?.cliId, 60);
    const state = store.getState();

    const vertical = state.verticals.find((v) => v.id === verticalId);
    if (!vertical) {
      res.status(404).json({ error: `Vertical agent "${verticalId}" not found` });
      return;
    }
    const profile = getHerdrCliCatalog().find((c) => c.id === cliId);
    if (!profile) {
      res.status(400).json({ error: `Unknown Herdr CLI "${cliId}"` });
      return;
    }

    state.verticalCliBindings[verticalId] = cliId;
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'herdr:bind_vertical_cli',
      resourceType: 'vertical',
      resourceId: verticalId,
      outcome: 'success',
      details: `Bound vertical agent ${vertical.code} (${vertical.name}) -> Herdr CLI ${profile.name} (${profile.supportTier})`,
    });
    store.save();

    res.json({ verticalId, cliId, verticalCliBindings: state.verticalCliBindings });
  });

  // 2. Register a Herdr CLI into the Unified Agent Registry (so Brain & Governor can assign work to it)
  router.post('/autonomous/herdr/register-cli', requirePerm('runs:manage', 'agent'), async (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const cliId = str(req.body?.cliId, 60);
    const catalog = getHerdrCliCatalog();
    const profile = catalog.find((c) => c.id === cliId);
    if (!profile) {
      res.status(404).json({ error: `Unknown Herdr CLI profile "${cliId}"` });
      return;
    }

    const state = store.getState();
    const existing = state.agents.find((a) => a.provider === 'herdr' && a.model === profile.id);
    if (existing) {
      res.json({ agent: existing, alreadyRegistered: true });
      return;
    }

    const runtime = await probeHerdrRuntime();
    const isOperational = runtime.installed && profile.binaryInstalledLocally;
    const ts = nowIso();
    const agent: Agent = {
      id: `agt-herdr-${profile.id}`,
      name: `${profile.name} (Herdr)`,
      type: profile.recommendedVerticalIds.includes('v04-security') || profile.recommendedVerticalIds.includes('v09-code-review')
        ? 'review'
        : profile.recommendedVerticalIds.includes('v05-devops')
          ? 'devops'
          : 'coding',
      provider: 'herdr',
      status: isOperational ? 'idle' : 'offline',
      adapterStatus: isOperational ? 'connected' : 'unconfigured',
      availability: isOperational ? 'available' : 'offline',
      model: profile.id,
      capabilities: [...profile.defaultCapabilities, `herdr:${profile.supportTier}`],
      supportedTools: ['herdr.spawn_pane', 'herdr.send_prompt', 'herdr.capture_output', 'git.diff'],
      assignedVerticalIds: [...profile.recommendedVerticalIds],
      projectPermissions: [],
      repositoryPermissions: [],
      usage: { totalTokens: 0, totalInputTokens: 0, totalOutputTokens: 0 },
      totalCostUsd: 0,
      totalRuns: 0,
      createdAt: ts,
      updatedAt: ts,
    };

    state.agents.unshift(agent);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'herdr:register_cli_agent',
      resourceType: 'agent',
      resourceId: agent.id,
      outcome: 'success',
      details: `Registered ${profile.name} in Unified Agent Registry via Herdr Execution Fabric (tier=${profile.supportTier}, operational=${isOperational})`,
    });
    store.save();

    res.status(201).json({ agent, alreadyRegistered: false });
  });

  // 3. Route a Central Brain OrchestrationPlan to parallel Herdr CLIs (e.g., Backend->Claude Code, Frontend->Codex, Security->OpenCode)
  router.post('/autonomous/herdr/route-plan', requirePerm('runs:manage', 'herdr_fabric'), async (req: AuthedHerdrRequest, res) => {
    const started = Date.now();
    const user = req.autcirUser!;
    const state = store.getState();
    const planId = str(req.body?.planId, 80);
    const spawnSessions = Boolean(req.body?.spawnSessions);

    const plan = state.orchestrationPlans.find((p) => p.id === planId);
    if (!plan) {
      res.status(404).json({ error: 'Orchestration plan not found' });
      return;
    }
    if (plan.projectId && !canAccessProjectId(user, plan.projectId)) {
      denyProjectAccess(user, res, 'herdr_fabric', plan.id, plan.projectId);
      return;
    }

    const recommendations = buildHerdrPlanRouting(plan);
    const createdSessions: HerdrSession[] = [];

    if (spawnSessions) {
      const catalog = getHerdrCliCatalog();
      const repo = plan.projectId
        ? state.repositories.find((r) => r.projectId === plan.projectId && r.provider === 'local' && r.localPath)
        : undefined;
      const cwd = repo?.localPath && existsSync(resolve(repo.localPath)) ? resolve(repo.localPath) : process.cwd();

      for (const rec of recommendations.slice(0, 6)) {
        const profile = catalog.find((c) => c.id === rec.recommendedCliId) ?? catalog[0];
        const paneId = `autcir-${plan.id.slice(-4)}-${rec.stepId.slice(-4)}-${profile.id.slice(0, 8)}`.replace(/[^a-zA-Z0-9._-]/g, '-');
        const prompt = `[AutCir Plan ${plan.id} / ${rec.verticalId}] ${rec.stepTitle}\nObjective: ${plan.objective}`;

        const spawnRes = spawnHerdrPane({
          paneId,
          cliBinary: profile.binary,
          workingDirectory: cwd,
          initialPrompt: prompt,
        });

        const ts = nowIso();
        const session: HerdrSession = {
          id: `hs-${randomUUID().slice(0, 8)}`,
          paneId,
          cliId: profile.id,
          cliName: profile.name,
          supportTier: profile.supportTier,
          executionMode: spawnRes.executionMode,
          projectId: plan.projectId,
          repositoryId: repo?.id,
          repositoryFullName: repo?.fullName,
          workingDirectory: cwd,
          verticalId: rec.verticalId,
          planId: plan.id,
          stepId: rec.stepId,
          title: `${rec.stepTitle} (${profile.name})`,
          state: spawnRes.state,
          lastPrompt: prompt,
          terminalBuffer: [
            { timestamp: ts, stream: 'system', text: `[Herdr Fabric] Routed ${rec.verticalId} -> ${profile.name} (${profile.supportTier})` },
            { timestamp: ts, stream: 'prompt', text: `$ ${profile.binary} :: ${rec.stepTitle}` },
            { timestamp: ts, stream: spawnRes.ok ? 'stdout' : 'system', text: redactSecrets(spawnRes.output) },
          ],
          createdBy: user.email,
          createdAt: ts,
          updatedAt: ts,
        };
        state.herdrSessions.unshift(session);
        createdSessions.push(session);
      }

      if (state.herdrSessions.length > 120) state.herdrSessions.length = 120;
      store.appendAudit({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'herdr:route_plan',
        resourceType: 'orchestration_plan',
        resourceId: plan.id,
        outcome: 'success',
        details: `Routed plan ${plan.id} to ${createdSessions.length} Herdr CLI session(s)`,
      });
      recordSpan('herdr.route_plan', 'ok', started, { planId: plan.id, sessions: createdSessions.length });
    }

    res.json({ planId: plan.id, recommendations, createdSessions });
  });

  // 4. Spawn a single Herdr CLI session (policy-governed)
  router.post('/autonomous/herdr/sessions', requirePerm('runs:manage', 'herdr_session'), (req: AuthedHerdrRequest, res) => {
    const started = Date.now();
    const user = req.autcirUser!;
    const state = store.getState();

    const cliId = str(req.body?.cliId, 60);
    const catalog = getHerdrCliCatalog();
    const profile = catalog.find((c) => c.id === cliId);
    if (!profile) {
      res.status(400).json({ error: `Unsupported Herdr CLI "${cliId}"` });
      return;
    }

    const projectId = str(req.body?.projectId, 80) || undefined;
    if (projectId && !canAccessProjectId(user, projectId)) {
      denyProjectAccess(user, res, 'herdr_session', projectId, projectId);
      return;
    }

    const repositoryId = str(req.body?.repositoryId, 80) || undefined;
    const repo = repositoryId ? state.repositories.find((r) => r.id === repositoryId) : undefined;
    const verticalId = str(req.body?.verticalId, 60) || profile.recommendedVerticalIds[0];
    const planId = str(req.body?.planId, 80) || undefined;
    const title = str(req.body?.title, 160) || `${profile.name} Session (${verticalId || 'engineering'})`;
    const initialPrompt = str(req.body?.initialPrompt, 3000) || undefined;

    // Non-bypassable Phase 10 Policy Engine check before spawning a CLI execution pane
    const policyEval = evaluateGovernanceProposal(
      {
        actorType: 'brain',
        responsibility: 'DELEGATE',
        riskLevel: 'medium',
        actionType: `herdr_spawn:${profile.id}`,
        destructive: false,
        budgetLimitUsd: 10,
        requestedTools: [],
        projectId,
      },
      {
        policies: state.policies,
        budgets: state.budgets,
        capabilities: state.capabilities,
        skills: state.agentSkills,
      },
    );
    if (policyEval.verdict === 'deny') {
      res.status(403).json({ error: `Blocked by Policy Engine: ${policyEval.reasons.join(' ')}`, policyEval });
      return;
    }

    // Confine working directory to attached local repo or current workspace root
    const cwd = repo?.provider === 'local' && repo.localPath && existsSync(resolve(repo.localPath))
      ? resolve(repo.localPath)
      : process.cwd();

    const paneId = `herdr-${profile.id.slice(0, 10)}-${randomUUID().slice(0, 6)}`.replace(/[^a-zA-Z0-9._-]/g, '-');
    const spawnRes = spawnHerdrPane({
      paneId,
      cliBinary: profile.binary,
      workingDirectory: cwd,
      initialPrompt,
    });

    const ts = nowIso();
    const session: HerdrSession = {
      id: `hs-${randomUUID().slice(0, 8)}`,
      paneId,
      cliId: profile.id,
      cliName: profile.name,
      supportTier: profile.supportTier,
      executionMode: spawnRes.executionMode,
      projectId,
      repositoryId: repo?.id,
      repositoryFullName: repo?.fullName,
      workingDirectory: cwd,
      verticalId,
      planId,
      title,
      state: spawnRes.state,
      lastPrompt: initialPrompt,
      terminalBuffer: [
        { timestamp: ts, stream: 'system', text: `[Herdr Fabric] Session ${paneId} · CLI=${profile.name} (${profile.supportTier}) · cwd=${cwd}` },
        ...(initialPrompt ? [{ timestamp: ts, stream: 'prompt' as const, text: redactSecrets(initialPrompt) }] : []),
        { timestamp: ts, stream: spawnRes.ok ? 'stdout' : 'system', text: redactSecrets(spawnRes.output) },
      ],
      createdBy: user.email,
      createdAt: ts,
      updatedAt: ts,
    };

    state.herdrSessions.unshift(session);
    if (state.herdrSessions.length > 120) state.herdrSessions.length = 120;

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'herdr:session_spawn',
      resourceType: 'herdr_session',
      resourceId: session.id,
      outcome: 'success',
      details: `Created Herdr session ${session.paneId} (${profile.name}, mode=${session.executionMode}, state=${session.state})`,
    });
    recordSpan(`herdr.spawn:${profile.id}`, spawnRes.ok ? 'ok' : 'blocked', started, {
      cliId: profile.id,
      executionMode: session.executionMode,
      supportTier: profile.supportTier,
    });

    res.status(201).json({ session });
  });

  // 5. Send prompt to a Herdr pane
  router.post('/autonomous/herdr/sessions/:id/send', requirePerm('runs:manage', 'herdr_session'), (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const session = store.getState().herdrSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Herdr session not found' });
      return;
    }
    if (session.projectId && !canAccessProjectId(user, session.projectId)) {
      denyProjectAccess(user, res, 'herdr_session', session.id, session.projectId);
      return;
    }
    const prompt = str(req.body?.prompt, 4000);
    if (!prompt) {
      res.status(400).json({ error: 'Prompt text is required' });
      return;
    }

    const sendRes = sendPromptToHerdrPane(session.paneId, prompt);
    const ts = nowIso();
    session.lastPrompt = redactSecrets(prompt);
    session.terminalBuffer.push({ timestamp: ts, stream: 'prompt', text: redactSecrets(prompt) });
    session.terminalBuffer.push({
      timestamp: ts,
      stream: sendRes.ok ? 'stdout' : 'system',
      text: redactSecrets(sendRes.detail),
    });
    if (session.terminalBuffer.length > 300) {
      session.terminalBuffer = session.terminalBuffer.slice(-300);
    }
    if (sendRes.ok) session.state = 'running';
    session.updatedAt = ts;
    store.save();

    res.json({ session, dispatch: sendRes });
  });

  // 6. Capture / poll terminal output from Herdr pane
  router.post('/autonomous/herdr/sessions/:id/capture', requirePerm('read', 'herdr_session'), (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const session = store.getState().herdrSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Herdr session not found' });
      return;
    }
    if (session.projectId && !canAccessProjectId(user, session.projectId)) {
      denyProjectAccess(user, res, 'herdr_session', session.id, session.projectId);
      return;
    }

    const cap = captureHerdrPaneOutput(session.paneId);
    const ts = nowIso();
    if (cap.ok) {
      for (const line of cap.lines) {
        session.terminalBuffer.push({ timestamp: ts, stream: 'stdout', text: redactSecrets(line) });
      }
      if (cap.stateHint) session.state = cap.stateHint;
    } else if (cap.error) {
      session.terminalBuffer.push({ timestamp: ts, stream: 'system', text: redactSecrets(cap.error) });
    }
    if (session.terminalBuffer.length > 300) {
      session.terminalBuffer = session.terminalBuffer.slice(-300);
    }
    session.updatedAt = ts;
    store.save();

    res.json({ session, captureOk: cap.ok, notInstalled: Boolean(cap.notInstalled) });
  });

  // 7. Extract structured output & attach verifiable evidence to linked Brain Plan
  router.post('/autonomous/herdr/sessions/:id/collect-evidence', requirePerm('runs:manage', 'herdr_session'), (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const session = state.herdrSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Herdr session not found' });
      return;
    }
    if (session.projectId && !canAccessProjectId(user, session.projectId)) {
      denyProjectAccess(user, res, 'herdr_session', session.id, session.projectId);
      return;
    }

    const evidence = extractStructuredEvidenceFromTerminal(session.terminalBuffer);
    const targetPlanId = str(req.body?.planId, 80) || session.planId;
    if (targetPlanId) {
      const plan = state.orchestrationPlans.find((p) => p.id === targetPlanId);
      if (plan && (!plan.projectId || canAccessProjectId(user, plan.projectId))) {
        const evId = `ev-${randomUUID().slice(0, 6)}`;
        plan.evidence.push({
          id: evId,
          kind: 'audit_log',
          title: `Herdr CLI Output (${session.cliName} / ${session.paneId})`,
          summary: evidence.summary,
          verifiedBy: user.email,
          verifiedAt: nowIso(),
        });
        evidence.attachedToPlanId = plan.id;
        evidence.attachedEvidenceId = evId;
      }
    }

    session.structuredEvidence = evidence;
    session.updatedAt = nowIso();
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'herdr:collect_evidence',
      resourceType: 'herdr_session',
      resourceId: session.id,
      outcome: 'success',
      details: `${evidence.summary}${evidence.attachedToPlanId ? ` (attached to plan ${evidence.attachedToPlanId})` : ''}`,
    });
    store.save();

    res.json({ session, evidence });
  });

  // 8. Stop a Herdr pane cleanly
  router.post('/autonomous/herdr/sessions/:id/stop', requirePerm('runs:manage', 'herdr_session'), (req: AuthedHerdrRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const session = store.getState().herdrSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Herdr session not found' });
      return;
    }
    if (session.projectId && !canAccessProjectId(user, session.projectId)) {
      denyProjectAccess(user, res, 'herdr_session', session.id, session.projectId);
      return;
    }

    const stopRes = stopHerdrPane(session.paneId);
    const ts = nowIso();
    session.state = 'stopped';
    session.stoppedAt = ts;
    session.updatedAt = ts;
    session.terminalBuffer.push({ timestamp: ts, stream: 'system', text: redactSecrets(stopRes.detail) });

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'herdr:session_stop',
      resourceType: 'herdr_session',
      resourceId: session.id,
      outcome: 'success',
      details: `Stopped Herdr session ${session.paneId} (${session.cliName})`,
    });
    store.save();

    res.json({ session });
  });

  return router;
}
