import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type {
  AgentRun,
  Approval,
  BrainEvent,
  BrainMessage,
  BrainSession,
  EngineeringVertical,
  EvidenceKind,
  EvidenceReference,
  MemoryEntry,
  MemoryScope,
  MemoryStatus,
  MemoryType,
  ModelRoute,
  ModelRouteProvider,
  OrchestrationMode,
  Permission,
  Project,
  Task,
} from '../../shared/commandCenter';
import { dispatchOpenHandsRun } from '../integrations/openhands';
import { redactSecrets, sanitizeHttpUrl } from '../security';
import type { CommandCenterStore, StoredUser } from '../store';
import {
  buildOrchestrationPlan,
  buildProjectContext,
  canCompletePlan,
  checkBudgetAllowance,
  classifyBrainRequest,
  detectProjectFromPrompt,
  formatModeLabel,
  retrieveScopedMemory,
  selectBestAgentForVertical,
  selectModelRoute,
} from './engine';
import { buildStepContextPackage } from '../execution/scheduler';
import { answerIntelligenceQuestion } from '../intelligence/indexer';

export interface AuthedBrainRequest extends Request {
  autcirUser?: StoredUser;
  autcirToken?: string;
}

export interface BrainRouterHelpers {
  requirePerm: (perm: Permission, resourceType: string) => (req: AuthedBrainRequest, res: Response, next: NextFunction) => void;
  canAccessProject: (user: StoredUser, project: Project) => boolean;
  canAccessProjectId: (user: StoredUser, projectId?: string) => boolean;
  denyProjectAccess: (user: StoredUser, res: Response, resourceType: string, resourceId: string, projectId?: string) => void;
}

const VALID_MEMORY_TYPES: readonly MemoryType[] = [
  'organization',
  'project',
  'repository',
  'architecture',
  'engineering_decision',
  'technical_debt',
  'agent',
  'run_history',
  'operational_knowledge',
  'user_preference',
];

const VALID_MEMORY_SCOPES: readonly MemoryScope[] = ['organization', 'project', 'repository', 'vertical'];
const VALID_MEMORY_STATUSES: readonly MemoryStatus[] = ['active', 'approved_decision', 'invalidated'];
const VALID_EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'test_run',
  'pr',
  'commit',
  'ci_workflow',
  'security_scan',
  'audit_log',
  'document',
  'manual_verification',
];
const VALID_ROUTE_PROVIDERS: readonly ModelRouteProvider[] = [
  'openhands',
  'eros',
  'mcp',
  'openai_compatible',
  'anthropic_compatible',
  'gemini_compatible',
];
const VALID_MODES: readonly OrchestrationMode[] = ['system1_direct', 'system2_coordinated', 'system3_supervised'];

function str(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function strArr(value: unknown, maxItems = 30, maxLen = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, maxLen))
    .slice(0, maxItems);
}

function paramStr(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createBrainRouter(store: CommandCenterStore, helpers: BrainRouterHelpers): Router {
  const router = express.Router();
  const { requirePerm, canAccessProject, canAccessProjectId, denyProjectAccess } = helpers;

  // In-memory SSE subscribers keyed by sessionId + idempotency cache (bounded to 500 keys)
  const sseSubscribers = new Map<string, Set<Response>>();
  const idempotencyCache = new Map<string, { status: number; payload: unknown }>();

  const emitBrainEvent = (sessionId: string, event: BrainEvent): void => {
    const subs = sseSubscribers.get(sessionId);
    if (!subs || subs.size === 0) return;
    const frame = `event: brain_event\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of subs) {
      try {
        res.write(frame);
      } catch {
        subs.delete(res);
      }
    }
  };

  const recordIdempotency = (key: string, status: number, payload: unknown): void => {
    if (idempotencyCache.size >= 500) {
      const first = idempotencyCache.keys().next().value;
      if (first) idempotencyCache.delete(first);
    }
    idempotencyCache.set(key, { status, payload });
  };

  // ===========================================================================
  // 1. Engineering Verticals Registry (12 Core + Custom Verticals)
  // ===========================================================================

  router.get('/verticals', requirePerm('read', 'vertical'), (_req, res) => {
    res.json({ verticals: store.getState().verticals });
  });

  router.get('/verticals/:id', requirePerm('read', 'vertical'), (req: AuthedBrainRequest, res) => {
    const id = paramStr(req.params.id);
    const state = store.getState();
    const vertical = state.verticals.find((v) => v.id === id);
    if (!vertical) {
      res.status(404).json({ error: 'Engineering vertical not found' });
      return;
    }
    const user = req.autcirUser!;
    const linkedAgents = state.agents.filter(
      (a) => a.assignedVerticalIds.includes(vertical.id) && canAccessProjectId(user, a.assignedProjectId),
    );
    const linkedTasks = state.tasks.filter(
      (t) => t.verticalId === vertical.id && canAccessProjectId(user, t.projectId),
    );
    const linkedPlans = state.orchestrationPlans.filter(
      (p) => p.involvedVerticalIds.includes(vertical.id) && canAccessProjectId(user, p.projectId),
    );
    const linkedMemories = state.memoryEntries.filter(
      (m) => m.verticalId === vertical.id && m.status !== 'invalidated' && canAccessProjectId(user, m.projectId),
    );
    res.json({
      vertical,
      linkedAgents,
      linkedTasks,
      linkedPlans,
      linkedMemories,
    });
  });

  router.post('/verticals', requirePerm('governance:write', 'vertical'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const name = str(req.body?.name, 100);
    const mission = str(req.body?.mission, 800);
    if (name.length < 2 || mission.length < 10) {
      res.status(400).json({ error: 'Vertical name (>=2 chars) and mission (>=10 chars) are required' });
      return;
    }
    const state = store.getState();
    const nextNum = state.verticals.length + 1;
    const code = str(req.body?.code, 10).toUpperCase() || `V${String(nextNum).padStart(2, '0')}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'custom';
    const ts = nowIso();

    const rawCaps = Array.isArray(req.body?.capabilities) ? req.body.capabilities : [];
    const capabilities = rawCaps
      .filter((c: unknown): c is { name: string; description?: string } => Boolean(c && typeof (c as { name?: unknown }).name === 'string'))
      .slice(0, 12)
      .map((c: { name: string; description?: string }) => ({
        id: `cap-${randomUUID().slice(0, 6)}`,
        name: str(c.name, 100),
        description: str(c.description, 300),
      }));

    const vertical: EngineeringVertical = {
      id: `${code.toLowerCase()}-${slug}-${randomUUID().slice(0, 4)}`,
      code,
      name,
      mission,
      status: req.body?.status === 'paused' ? 'paused' : 'active',
      isCore: false,
      canBlockHighRisk: Boolean(req.body?.canBlockHighRisk),
      capabilities: capabilities.length > 0 ? capabilities : [{ id: `cap-${randomUUID().slice(0, 6)}`, name: 'Domain Execution', description: mission.slice(0, 160) }],
      operatingInstructions: str(req.body?.operatingInstructions, 2000) || 'Follow workspace RBAC, evidence, and approval policies.',
      authorizedTools: strArr(req.body?.authorizedTools, 20, 80),
      accessibleRepositoryIds: strArr(req.body?.accessibleRepositoryIds, 50, 64),
      configuredModelRouteIds: strArr(req.body?.configuredModelRouteIds, 10, 64),
      operationalLimits: {
        maxConcurrentRuns: Math.min(20, Math.max(1, Number(req.body?.operationalLimits?.maxConcurrentRuns ?? 2))),
        maxCostPerRunUsd: Math.min(500, Math.max(1, Number(req.body?.operationalLimits?.maxCostPerRunUsd ?? 5))),
        requireReviewOnDiff: req.body?.operationalLimits?.requireReviewOnDiff !== false,
        allowProductionMutation: Boolean(req.body?.operationalLimits?.allowProductionMutation),
      },
      completionCriteria: strArr(req.body?.completionCriteria, 10, 240),
      escalationRules: strArr(req.body?.escalationRules, 10, 240),
      routingKeywords: strArr(req.body?.routingKeywords, 30, 60),
      createdAt: ts,
      updatedAt: ts,
    };

    state.verticals.push(vertical);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'vertical:create',
      resourceType: 'vertical',
      resourceId: vertical.id,
      outcome: 'success',
      details: `Registered custom engineering vertical ${vertical.code} (${vertical.name})`,
    });
    res.status(201).json({ vertical });
  });

  router.patch('/verticals/:id', requirePerm('governance:write', 'vertical'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const vertical = store.getState().verticals.find((v) => v.id === id);
    if (!vertical) {
      res.status(404).json({ error: 'Engineering vertical not found' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) vertical.name = str(req.body.name, 100);
    if (typeof req.body?.mission === 'string' && req.body.mission.trim().length >= 5) vertical.mission = str(req.body.mission, 800);
    if (req.body?.status === 'active' || req.body?.status === 'paused') vertical.status = req.body.status;
    if (typeof req.body?.operatingInstructions === 'string') {
      vertical.operatingInstructions = str(req.body.operatingInstructions, 2000);
    }
    if (Array.isArray(req.body?.authorizedTools)) vertical.authorizedTools = strArr(req.body.authorizedTools, 25, 80);
    if (Array.isArray(req.body?.accessibleRepositoryIds)) {
      vertical.accessibleRepositoryIds = strArr(req.body.accessibleRepositoryIds, 50, 64);
    }
    if (Array.isArray(req.body?.configuredModelRouteIds)) {
      vertical.configuredModelRouteIds = strArr(req.body.configuredModelRouteIds, 10, 64);
    }
    if (Array.isArray(req.body?.completionCriteria)) {
      vertical.completionCriteria = strArr(req.body.completionCriteria, 12, 240);
    }
    if (Array.isArray(req.body?.escalationRules)) {
      vertical.escalationRules = strArr(req.body.escalationRules, 12, 240);
    }
    if (Array.isArray(req.body?.routingKeywords)) {
      vertical.routingKeywords = strArr(req.body.routingKeywords, 40, 60);
    }
    if (req.body?.operationalLimits && typeof req.body.operationalLimits === 'object') {
      const lim = req.body.operationalLimits as Record<string, unknown>;
      if (lim.maxConcurrentRuns !== undefined) {
        vertical.operationalLimits.maxConcurrentRuns = Math.min(20, Math.max(1, Number(lim.maxConcurrentRuns) || 2));
      }
      if (lim.maxCostPerRunUsd !== undefined) {
        vertical.operationalLimits.maxCostPerRunUsd = Math.min(500, Math.max(1, Number(lim.maxCostPerRunUsd) || 5));
      }
      if (typeof lim.requireReviewOnDiff === 'boolean') {
        vertical.operationalLimits.requireReviewOnDiff = lim.requireReviewOnDiff;
      }
      if (typeof lim.allowProductionMutation === 'boolean') {
        vertical.operationalLimits.allowProductionMutation = lim.allowProductionMutation;
      }
    }
    vertical.updatedAt = nowIso();
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'vertical:update',
      resourceType: 'vertical',
      resourceId: vertical.id,
      outcome: 'success',
      details: `Updated engineering vertical ${vertical.code} (${vertical.name})`,
    });
    res.json({ vertical });
  });

  router.delete('/verticals/:id', requirePerm('governance:write', 'vertical'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const idx = state.verticals.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Engineering vertical not found' });
      return;
    }
    if (state.verticals[idx].isCore) {
      res.status(400).json({ error: 'Core engineering verticals (V01–V12) cannot be deleted; pause or edit them instead.' });
      return;
    }
    const [removed] = state.verticals.splice(idx, 1);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'vertical:delete',
      resourceType: 'vertical',
      resourceId: removed.id,
      outcome: 'success',
      details: `Deleted custom engineering vertical ${removed.code} (${removed.name})`,
    });
    res.json({ ok: true });
  });

  // ===========================================================================
  // 2. Central Brain — Context, Sessions, 12-Step Orchestration & Plans
  // ===========================================================================

  router.get('/brain/context', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const state = store.getState();
    const projectId = str(req.query?.projectId, 64) || undefined;
    let project: Project | null = null;
    if (projectId) {
      const found = state.projects.find((p) => p.id === projectId);
      if (!found) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      if (!canAccessProject(user, found)) {
        denyProjectAccess(user, res, 'brain_context', found.id, found.id);
        return;
      }
      project = found;
    }
    const context = buildProjectContext({
      project,
      repositories: state.repositories,
      tasks: state.tasks,
      runs: state.runs,
      incidents: state.incidents,
      documents: state.documents,
      memoryEntries: state.memoryEntries,
      policies: state.policies,
      projectIndexes: state.projectIndexes,
      canAccessProjectId: (pid) => canAccessProjectId(user, pid),
    });
    res.json({ context });
  });

  router.get('/brain/sessions', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const sessions = store.getState().brainSessions.filter((s) => canAccessProjectId(user, s.projectId));
    res.json({ sessions });
  });

  router.post('/brain/sessions', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const projectId = str(req.body?.projectId, 64) || undefined;
    if (projectId && !canAccessProjectId(user, projectId)) {
      denyProjectAccess(user, res, 'brain_session', 'new', projectId);
      return;
    }
    const ts = nowIso();
    const session: BrainSession = {
      id: `brn-${randomUUID().slice(0, 8)}`,
      title: str(req.body?.title, 120) || 'New Engineering Session',
      projectId,
      createdByUserId: user.id,
      createdByName: user.name,
      status: 'active',
      messages: [],
      createdAt: ts,
      updatedAt: ts,
    };
    store.getState().brainSessions.unshift(session);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'brain:session_create',
      resourceType: 'brain_session',
      resourceId: session.id,
      outcome: 'success',
      details: `Started Brain session "${session.title}"${projectId ? ` (project=${projectId})` : ''}`,
    });
    res.status(201).json({ session });
  });

  router.get('/brain/sessions/:id', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const id = paramStr(req.params.id);
    const session = store.getState().brainSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Brain session not found' });
      return;
    }
    if (!canAccessProjectId(req.autcirUser!, session.projectId)) {
      denyProjectAccess(req.autcirUser!, res, 'brain_session', session.id, session.projectId);
      return;
    }
    res.json({ session });
  });

  router.delete('/brain/sessions/:id', requirePerm('tasks:write', 'brain'), (req: AuthedBrainRequest, res) => {
    const id = paramStr(req.params.id);
    const state = store.getState();
    const idx = state.brainSessions.findIndex((s) => s.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Brain session not found' });
      return;
    }
    const session = state.brainSessions[idx];
    if (!canAccessProjectId(req.autcirUser!, session.projectId)) {
      denyProjectAccess(req.autcirUser!, res, 'brain_session', session.id, session.projectId);
      return;
    }
    state.brainSessions.splice(idx, 1);
    store.appendAudit({
      actorUserId: req.autcirUser!.id,
      actorEmail: req.autcirUser!.email,
      actorRole: req.autcirUser!.role,
      action: 'brain:session_delete',
      resourceType: 'brain_session',
      resourceId: session.id,
      outcome: 'success',
      details: `Deleted Brain session "${session.title}"`,
    });
    res.json({ ok: true });
  });

  // Live SSE Event Stream for a Brain Session
  router.get('/brain/sessions/:id/events', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const id = paramStr(req.params.id);
    const session = store.getState().brainSessions.find((s) => s.id === id);
    if (!session) {
      res.status(404).json({ error: 'Brain session not found' });
      return;
    }
    if (!canAccessProjectId(req.autcirUser!, session.projectId)) {
      denyProjectAccess(req.autcirUser!, res, 'brain_session', session.id, session.projectId);
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`event: connected\ndata: ${JSON.stringify({ sessionId: id, timestamp: nowIso() })}\n\n`);

    let set = sseSubscribers.get(id);
    if (!set) {
      set = new Set();
      sseSubscribers.set(id, set);
    }
    set.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${nowIso()}\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseSubscribers.get(id)?.delete(res);
    });
  });

  // Send a prompt to the Central Brain -> runs the 12-step orchestration workflow
  router.post('/brain/sessions/:id/messages', requirePerm('tasks:write', 'brain'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const sessionId = paramStr(req.params.id);
    const idempotencyKey = str(req.headers['idempotency-key'], 120);
    if (idempotencyKey) {
      const cached = idempotencyCache.get(`${user.id}:${sessionId}:${idempotencyKey}`);
      if (cached) {
        res.status(cached.status).json(cached.payload);
        return;
      }
    }

    const state = store.getState();
    const session = state.brainSessions.find((s) => s.id === sessionId);
    if (!session) {
      res.status(404).json({ error: 'Brain session not found' });
      return;
    }
    if (!canAccessProjectId(user, session.projectId)) {
      denyProjectAccess(user, res, 'brain_session', session.id, session.projectId);
      return;
    }

    const promptRaw = str(req.body?.content, 4000);
    if (promptRaw.length < 3) {
      res.status(400).json({ error: 'Message content must be at least 3 characters' });
      return;
    }
    const prompt = redactSecrets(promptRaw);
    const explicitProjectId = str(req.body?.projectId, 64) || session.projectId;
    const modeHint: OrchestrationMode | undefined = VALID_MODES.includes(req.body?.modeHint) ? req.body.modeHint : undefined;

    if (explicitProjectId && !canAccessProjectId(user, explicitProjectId)) {
      denyProjectAccess(user, res, 'project', explicitProjectId, explicitProjectId);
      return;
    }

    const accessibleProjects = state.projects.filter((p) => canAccessProject(user, p));
    const accessibleRepos = state.repositories.filter((r) => canAccessProjectId(user, r.projectId));

    // Step 2: Explicit or automatic project detection
    let project: Project | null = explicitProjectId
      ? accessibleProjects.find((p) => p.id === explicitProjectId) ?? null
      : detectProjectFromPrompt(prompt, accessibleProjects, accessibleRepos);

    if (project && !session.projectId) {
      session.projectId = project.id;
    }

    // Step 4 & 5: Classify verticals, risk level, Security V04 policy gate, System 1/2/3 mode
    const classification = classifyBrainRequest(prompt, state.verticals, state.policies, modeHint);

    // Step 3: Retrieve strictly project-scoped Central Brain Memory (zero cross-project contamination)
    const relevantMemories = retrieveScopedMemory(state.memoryEntries, {
      projectId: project?.id,
      verticalIds: classification.involvedVerticalIds,
      query: prompt,
      canAccessProjectId: (pid) => canAccessProjectId(user, pid),
      limit: 10,
    });

    // Model Router resolution (configured routes only — never fabricated)
    const modelResolution = selectModelRoute(state.modelRoutes, {
      verticalIds: classification.involvedVerticalIds,
      taskTypes: classification.taskTypes,
      complexity: classification.complexity,
      requireTools: classification.mode !== 'system1_direct',
    });

    // Step 6: If System 3 / high-risk, automatically create a formal pending human Approval
    let createdApproval: Approval | undefined;
    const ts = nowIso();
    if (classification.risk.requiresHumanApproval) {
      createdApproval = {
        id: `apr-${randomUUID().slice(0, 8)}`,
        type: classification.risk.approvalType,
        title: `[Brain System 3] ${prompt.slice(0, 88)}`,
        requesterName: `AutCir Brain (for ${user.name})`,
        requesterType: 'agent',
        projectId: project?.id,
        resource: project ? `${project.key} (${project.environment})` : 'workspace',
        riskLevel: classification.risk.riskLevel,
        context: `Security Vertical V04 intercepted high-risk orchestration request. Involved verticals: ${classification.involvedVerticalIds.join(', ')}.`,
        rationale: classification.risk.reasons.join('; '),
        evidence: [],
        status: 'pending',
        createdAt: ts,
      };
      state.approvals.unshift(createdApproval);
      store.addNotification({
        source: 'approval',
        severity: classification.risk.riskLevel === 'critical' ? 'critical' : 'warning',
        title: `Brain System 3 approval required: ${createdApproval.title}`,
        body: createdApproval.rationale,
        projectId: project?.id,
        entityType: 'approval',
        entityId: createdApproval.id,
        mentionedUserIds: [],
      });
    }

    // Build explicit parallel DAG plan & 12-step timeline
    const accessibleAgents = state.agents.filter((a) => canAccessProjectId(user, a.assignedProjectId));
    const { plan, events } = buildOrchestrationPlan({
      sessionId: session.id,
      project,
      prompt,
      classification,
      verticals: state.verticals,
      agents: accessibleAgents,
      memoriesUsed: relevantMemories,
      modelResolution,
      createdBy: user.email,
      approvalId: createdApproval?.id,
    });

    // Enrich every step with a structured, minimal, domain-scoped ContextPackage backed by Project Intelligence
    const scopedIndexes = state.projectIndexes.filter((idx) =>
      project ? idx.projectId === project.id : canAccessProjectId(user, idx.projectId),
    );
    const scopedProjectRepos = accessibleRepos.filter((r) => (project ? r.projectId === project.id : true));
    for (const step of plan.steps) {
      const vertical = state.verticals.find((v) => v.id === step.verticalId);
      step.contextPackage = buildStepContextPackage({
        plan,
        step,
        vertical,
        project,
        repositories: scopedProjectRepos,
        indexes: scopedIndexes,
        memories: relevantMemories,
        policies: state.policies,
      });
    }

    // Query live Project Intelligence whenever indexed repositories exist for this project
    const intelligenceHit = scopedIndexes.length > 0 ? answerIntelligenceQuestion(scopedIndexes, prompt) : null;

    // Optionally create tracked engineering tasks for delegated steps when scoped to a project
    if (project && req.body?.createTasks === true) {
      for (const step of plan.steps) {
        const key = store.nextTaskKey(project.key);
        const task: Task = {
          id: `tsk-${randomUUID().slice(0, 8)}`,
          key,
          title: step.title.slice(0, 190),
          description: `Delegated by Central Brain plan ${plan.id}.\nObjective: ${plan.objective}`,
          projectId: project.id,
          status: step.status === 'awaiting_approval' || step.status === 'blocked' ? 'blocked' : 'todo',
          priority: plan.riskLevel === 'critical' ? 'critical' : plan.riskLevel === 'high' ? 'high' : 'medium',
          assigneeAgentId: step.assignedAgentId,
          dependencyTaskIds: [],
          blockedReason: step.status === 'awaiting_approval' ? 'Awaiting System 3 human approval' : undefined,
          linkedRunIds: [],
          verticalId: step.verticalId,
          planId: plan.id,
          evidence: [],
          events: [{ id: `tev-${randomUUID().slice(0, 6)}`, timestamp: ts, actor: 'AutCir Brain', summary: `Created from plan ${plan.id}` }],
          createdBy: user.id,
          createdAt: ts,
          updatedAt: ts,
        };
        state.tasks.unshift(task);
        step.taskId = task.id;
      }
    }

    state.orchestrationPlans.unshift(plan);

    // Append user message and structured Brain response to persistent session
    const userMessage: BrainMessage = {
      id: `msg-${randomUUID().slice(0, 8)}`,
      role: 'user',
      content: prompt,
      createdAt: ts,
      authorName: user.name,
    };

    const verticalLabels = plan.involvedVerticalIds
      .map((vid) => {
        const v = state.verticals.find((item) => item.id === vid);
        return v ? `${v.code} ${v.name}` : vid;
      })
      .join(', ');

    const brainSummaryLines = [
      `Orchestration Mode: ${formatModeLabel(plan.mode)} (Risk: ${plan.riskLevel.toUpperCase()})`,
      `Project Scope: ${project ? `${project.key} — ${project.name} (${project.environment})` : 'Workspace-wide (select a project to bind repositories & tasks)'}`,
      `Involved Verticals (${plan.involvedVerticalIds.length}): ${verticalLabels}`,
      `Scoped Memory Retrieved: ${relevantMemories.length} entr${relevantMemories.length === 1 ? 'y' : 'ies'}`,
      intelligenceHit
        ? `Project Intelligence (${intelligenceHit.provenance.map((p) => `${p.repositoryFullName}@${p.commitSha}`).join(', ')}): ${intelligenceHit.matchedFiles.length > 0 ? `Relevant files -> ${intelligenceHit.matchedFiles.slice(0, 5).join(', ')}` : `${scopedIndexes.reduce((s, i) => s + i.filesIndexed, 0)} indexed files, ${scopedIndexes.reduce((s, i) => s + i.apiCatalog.length, 0)} APIs`}`
        : 'Project Intelligence: Not indexed yet (index repository in Projects -> Project Intelligence for live code awareness)',
      `Model Router: ${modelResolution.selected ? `${modelResolution.selected.name} (${modelResolution.selected.provider}/${modelResolution.selected.modelId})` : 'No configured model route (configure in Governance -> Model Router)'}`,
      plan.securityPolicyGate.required
        ? `SECURITY GATE ACTIVE (V04): Automatic execution is BLOCKED pending human approval (${createdApproval?.id}). Agents cannot self-approve.`
        : `Plan ${plan.id} ready with ${plan.steps.length} parallel-DAG step(s). Schedule steps, run automated review, and attach verifiable evidence before delivery.`,
    ];

    const brainMessage: BrainMessage = {
      id: `msg-${randomUUID().slice(0, 8)}`,
      role: 'brain',
      content: brainSummaryLines.join('\n'),
      createdAt: ts,
      authorName: 'AutCir Central Brain',
      planId: plan.id,
      involvedVerticalIds: plan.involvedVerticalIds,
      mode: plan.mode,
      stage: plan.stage,
      events,
    };

    session.messages.push(userMessage, brainMessage);
    if (session.messages.length === 2 && session.title === 'New Engineering Session') {
      session.title = prompt.slice(0, 64) + (prompt.length > 64 ? '...' : '');
    }
    session.activePlanId = plan.id;
    session.updatedAt = ts;

    for (const ev of events) {
      emitBrainEvent(session.id, ev);
    }

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'brain:plan_create',
      resourceType: 'orchestration_plan',
      resourceId: plan.id,
      outcome: 'success',
      details: `Brain created ${plan.mode} plan ${plan.id} (risk=${plan.riskLevel}, verticals=${plan.involvedVerticalIds.join(',')}${createdApproval ? `, approval=${createdApproval.id}` : ''})`,
    });

    const payload = {
      session,
      plan,
      approval: createdApproval ?? null,
      memoriesUsed: relevantMemories,
      modelResolution,
    };
    if (idempotencyKey) {
      recordIdempotency(`${user.id}:${sessionId}:${idempotencyKey}`, 201, payload);
    }
    res.status(201).json(payload);
  });

  // Plans listing & inspection
  router.get('/brain/plans', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const plans = store.getState().orchestrationPlans.filter((p) => canAccessProjectId(user, p.projectId));
    res.json({ plans });
  });

  router.get('/brain/plans/:id', requirePerm('read', 'brain'), (req: AuthedBrainRequest, res) => {
    const id = paramStr(req.params.id);
    const plan = store.getState().orchestrationPlans.find((p) => p.id === id);
    if (!plan) {
      res.status(404).json({ error: 'Orchestration plan not found' });
      return;
    }
    if (!canAccessProjectId(req.autcirUser!, plan.projectId)) {
      denyProjectAccess(req.autcirUser!, res, 'orchestration_plan', plan.id, plan.projectId);
      return;
    }
    res.json({ plan });
  });

  // Execute an authorized orchestration plan (strictly enforces System 3 human approval + budget limits + real OpenHands dispatch)
  router.post('/brain/plans/:id/execute', requirePerm('runs:manage', 'orchestration_plan'), async (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const plan = state.orchestrationPlans.find((p) => p.id === id);
    if (!plan) {
      res.status(404).json({ error: 'Orchestration plan not found' });
      return;
    }
    if (!canAccessProjectId(user, plan.projectId)) {
      denyProjectAccess(user, res, 'orchestration_plan', plan.id, plan.projectId);
      return;
    }

    // 1. Enforce Security Vertical V04 / System 3 human approval gate
    if (plan.securityPolicyGate.required) {
      const approval = state.approvals.find((a) => a.id === plan.securityPolicyGate.approvalId);
      if (!approval || approval.status !== 'approved') {
        store.appendAudit({
          actorUserId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'brain:plan_execute',
          resourceType: 'orchestration_plan',
          resourceId: plan.id,
          outcome: 'denied',
          details: `Blocked execution of System 3 plan ${plan.id}: approval status is "${approval?.status ?? 'missing'}"`,
        });
        res.status(403).json({
          error: `Execution blocked by Security Vertical V04: human approval is ${approval?.status ?? 'missing'}.`,
        });
        return;
      }
      plan.securityPolicyGate.blocked = false;
    }

    // 2. Enforce monthly budget limits
    const budgetCheck = checkBudgetAllowance(state.budgets, plan.projectId);
    if (!budgetCheck.allowed) {
      store.appendAudit({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'brain:plan_execute',
        resourceType: 'orchestration_plan',
        resourceId: plan.id,
        outcome: 'denied',
        details: `Blocked execution of plan ${plan.id}: budget "${budgetCheck.exceededBudget?.scopeName}" exceeded`,
      });
      res.status(403).json({
        error: `Execution blocked: monthly budget "${budgetCheck.exceededBudget?.scopeName}" ($${budgetCheck.exceededBudget?.monthlyLimitUsd}) has been exceeded.`,
      });
      return;
    }

    const ts = nowIso();
    plan.stage = 'execution';
    plan.updatedAt = ts;

    // Select the first eligible step (respecting dependencies) and attempt REAL dispatch if OpenHands is connected
    const targetStepId = str(req.body?.stepId, 64);
    const step = targetStepId
      ? plan.steps.find((s) => s.id === targetStepId)
      : plan.steps.find((s) => s.status !== 'completed') ?? plan.steps[0];

    const dispatchedRuns: AgentRun[] = [];
    let runtimeNotice = 'Authorized for engineering execution. No external OpenHands runtime is currently connected; record verifiable evidence after completing the step.';

    if (step) {
      // Unblock steps once approval passed
      for (const s of plan.steps) {
        if (s.status === 'awaiting_approval' || s.status === 'blocked') {
          s.status = s.id === step.id ? 'ready' : 'pending';
        }
      }

      const agent = step.assignedAgentId
        ? state.agents.find((a) => a.id === step.assignedAgentId)
        : selectBestAgentForVertical(step.verticalId, state.agents, plan.projectId);

      if (agent && agent.provider === 'openhands') {
        const ohInt = state.integrations.find((i) => i.id === 'openhands');
        const endpoint = agent.endpointUrl || ohInt?.endpointUrl;
        if (endpoint) {
          const ohKey = store.getIntegrationSecret('openhands');
          const repo = state.repositories.find((r) => r.projectId === plan.projectId);
          const dispatch = await dispatchOpenHandsRun(endpoint, ohKey, {
            prompt: `${step.title}\n\nPlan objective: ${plan.objective}`,
            repository: repo?.fullName,
            branch: repo?.defaultBranch,
          });
          const run: AgentRun = {
            id: `run-${randomUUID().slice(0, 8)}`,
            externalRunId: dispatch.externalRunId,
            projectId: plan.projectId,
            repositoryId: repo?.id,
            branch: repo?.defaultBranch,
            agentId: agent.id,
            taskId: step.taskId,
            provider: 'openhands',
            status: dispatch.ok ? 'running' : 'failed',
            summary: `[Brain ${plan.id}] ${step.title}`,
            startedAt: ts,
            endedAt: dispatch.ok ? undefined : ts,
            costUsd: 0,
            workspaceUrl: dispatch.workspaceUrl,
            events: [
              {
                id: `rev-${randomUUID().slice(0, 6)}`,
                timestamp: ts,
                level: dispatch.ok ? 'info' : 'error',
                step: 'brain_dispatch',
                message: dispatch.ok
                  ? `Dispatched real OpenHands run ${dispatch.externalRunId ?? ''}`
                  : redactSecrets(dispatch.error ?? 'OpenHands dispatch failed'),
              },
            ],
            logs: [dispatch.ok ? 'Dispatched via Central Brain to OpenHands Agent Server.' : redactSecrets(dispatch.error ?? 'OpenHands dispatch failed')],
            evidence: [],
            triggeredBy: user.email,
          };
          state.runs.unshift(run);
          dispatchedRuns.push(run);
          step.runId = run.id;
          step.startedAt = ts;
          step.status = dispatch.ok ? 'running' : 'failed';
          step.outputSummary = dispatch.ok
            ? `Real OpenHands run ${run.id} active.`
            : `OpenHands dispatch failed: ${redactSecrets(dispatch.error ?? 'unknown error')}`;
          runtimeNotice = step.outputSummary;
        } else {
          step.status = 'review_required';
          step.startedAt = ts;
          step.outputSummary = 'Authorized — OpenHands Agent Server is NOT CONNECTED (configure in Governance -> Integrations) or execute manually and attach evidence.';
          runtimeNotice = step.outputSummary;
        }
      } else {
        step.status = 'review_required';
        step.startedAt = ts;
        step.outputSummary = agent
          ? `Authorized for ${agent.name} (${agent.provider}, adapter=${agent.adapterStatus}). Attach verifiable evidence to complete.`
          : 'Authorized for manual/external execution (no connected agent assigned). Attach verifiable evidence to complete.';
        runtimeNotice = step.outputSummary;
      }
    }

    // Track model route usage count if a configured route was selected
    if (plan.modelRouteUsed) {
      const route = state.modelRoutes.find((r) => r.id === plan.modelRouteUsed?.routeId);
      if (route) {
        route.totalRequests += 1;
        route.updatedAt = ts;
      }
    }

    const execEvent: BrainEvent = {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 8,
      stage: 'execution',
      status: dispatchedRuns.some((r) => r.status === 'failed') ? 'error' : 'active',
      title: '8. Authorized execution triggered',
      detail: runtimeNotice,
      verticalId: step?.verticalId,
      agentId: step?.assignedAgentId,
    };
    emitBrainEvent(plan.sessionId, execEvent);

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'brain:plan_execute',
      resourceType: 'orchestration_plan',
      resourceId: plan.id,
      outcome: 'success',
      details: `Triggered execution for plan ${plan.id}: ${runtimeNotice}`,
    });

    res.json({ plan, dispatchedRuns, runtimeNotice });
  });

  // Attach verifiable evidence to a plan or step
  router.post('/brain/plans/:id/evidence', requirePerm('tasks:write', 'orchestration_plan'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const plan = store.getState().orchestrationPlans.find((p) => p.id === id);
    if (!plan) {
      res.status(404).json({ error: 'Orchestration plan not found' });
      return;
    }
    if (!canAccessProjectId(user, plan.projectId)) {
      denyProjectAccess(user, res, 'orchestration_plan', plan.id, plan.projectId);
      return;
    }

    const title = str(req.body?.title, 180);
    const summary = redactSecrets(str(req.body?.summary, 1000));
    const kind: EvidenceKind = VALID_EVIDENCE_KINDS.includes(req.body?.kind) ? req.body.kind : 'test_run';
    const stepId = str(req.body?.stepId, 64) || undefined;

    if (title.length < 3 || summary.length < 3) {
      res.status(400).json({ error: 'Evidence title and verifiable summary are required (>=3 chars)' });
      return;
    }

    const ts = nowIso();
    const state = store.getState();
    const defaultCommitSha = plan.projectId
      ? state.projectIndexes.find((i) => i.projectId === plan.projectId)?.commitSha.slice(0, 12)
      : undefined;
    const ref: EvidenceReference = {
      id: `evd-${randomUUID().slice(0, 8)}`,
      kind,
      title,
      summary,
      url: sanitizeHttpUrl(str(req.body?.url, 300)),
      runId: str(req.body?.runId, 64) || undefined,
      commitSha: str(req.body?.commitSha, 64) || defaultCommitSha,
      verifiedBy: user.email,
      verifiedAt: ts,
    };

    if (stepId) {
      const step = plan.steps.find((s) => s.id === stepId);
      if (!step) {
        res.status(404).json({ error: 'Orchestration step not found' });
        return;
      }
      step.evidence.push(ref);
      step.status = 'completed';
      step.completedAt = ts;
      if (!ref.runId && step.runId) ref.runId = step.runId;

      // Unlock downstream parallel DAG steps whose prerequisites are now all completed
      const stepMap = new Map(plan.steps.map((s) => [s.id, s]));
      for (const candidate of plan.steps) {
        if (candidate.status === 'pending') {
          if (candidate.dependsOnStepIds.every((depId) => stepMap.get(depId)?.status === 'completed')) {
            candidate.status = 'ready';
          }
        }
      }
    }
    plan.evidence.push(ref);
    plan.stage = 'review';
    plan.updatedAt = ts;

    emitBrainEvent(plan.sessionId, {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 9,
      stage: 'review',
      status: 'completed',
      title: '9. Verifiable evidence attached',
      detail: `[${ref.kind}] ${ref.title} — verified by ${user.email}`,
    });

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'brain:evidence_attach',
      resourceType: 'orchestration_plan',
      resourceId: plan.id,
      outcome: 'success',
      details: `Attached ${ref.kind} evidence "${ref.title}" to plan ${plan.id}`,
    });

    res.status(201).json({ plan, evidence: ref });
  });

  // Mark plan completed — strictly enforces verifiable evidence + human approval
  router.post('/brain/plans/:id/complete', requirePerm('tasks:write', 'orchestration_plan'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const plan = state.orchestrationPlans.find((p) => p.id === id);
    if (!plan) {
      res.status(404).json({ error: 'Orchestration plan not found' });
      return;
    }
    if (!canAccessProjectId(user, plan.projectId)) {
      denyProjectAccess(user, res, 'orchestration_plan', plan.id, plan.projectId);
      return;
    }

    const gate = canCompletePlan(plan, state.approvals);
    if (!gate.ok) {
      store.appendAudit({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'brain:plan_complete',
        resourceType: 'orchestration_plan',
        resourceId: plan.id,
        outcome: 'denied',
        details: gate.reason || 'Completion gate rejected',
      });
      res.status(400).json({ error: gate.reason });
      return;
    }

    const ts = nowIso();
    plan.stage = 'completion';
    if (!plan.deliveryState || plan.deliveryState === 'in_progress') {
      plan.deliveryState = 'completed';
    }
    plan.completedAt = ts;
    plan.updatedAt = ts;
    for (const step of plan.steps) {
      if (step.status !== 'completed') {
        step.status = 'completed';
        step.completedAt = ts;
      }
    }

    // Step 11: Record traceable engineering decision / run_history in Central Brain Memory
    const memoryEntry: MemoryEntry = {
      id: `mem-${randomUUID().slice(0, 8)}`,
      type: 'run_history',
      title: `Completed Plan: ${plan.title}`,
      content: redactSecrets(
        `Mode: ${formatModeLabel(plan.mode)}. Verticals: ${plan.involvedVerticalIds.join(', ')}. Evidence count: ${plan.evidence.length}. Verified by ${user.email}.`,
      ),
      scope: plan.projectId ? 'project' : 'organization',
      projectId: plan.projectId,
      verticalId: plan.involvedVerticalIds[0],
      source: `brain_plan:${plan.id}`,
      author: user.email,
      confidence: 1,
      version: 1,
      status: 'active',
      evidenceRefs: plan.evidence.map((e) => `${e.kind}:${e.title}`),
      createdAt: ts,
      updatedAt: ts,
    };
    state.memoryEntries.unshift(memoryEntry);

    // Append completion message to session
    const session = state.brainSessions.find((s) => s.id === plan.sessionId);
    if (session) {
      session.messages.push({
        id: `msg-${randomUUID().slice(0, 8)}`,
        role: 'brain',
        content: `Plan ${plan.id} completed and verified with ${plan.evidence.length} evidence reference(s). Recorded outcome in Central Brain Memory (${memoryEntry.id}).`,
        createdAt: ts,
        authorName: 'AutCir Central Brain',
        planId: plan.id,
        involvedVerticalIds: plan.involvedVerticalIds,
        mode: plan.mode,
        stage: 'completion',
      });
      session.updatedAt = ts;
    }

    emitBrainEvent(plan.sessionId, {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 12,
      stage: 'completion',
      status: 'completed',
      title: '12. Verified completion & memory updated',
      detail: `Plan ${plan.id} closed with ${plan.evidence.length} verifiable evidence item(s) and memory entry ${memoryEntry.id}.`,
    });

    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'brain:plan_complete',
      resourceType: 'orchestration_plan',
      resourceId: plan.id,
      outcome: 'success',
      details: `Completed orchestration plan ${plan.id} with ${plan.evidence.length} evidence ref(s); recorded memory ${memoryEntry.id}`,
    });

    res.json({ plan, memoryEntry });
  });

  // ===========================================================================
  // 3. Central Structured Brain Memory (10 Types, Versioning, Immutability)
  // ===========================================================================

  router.get('/memory', requirePerm('read', 'memory'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const typeFilter = str(req.query?.type, 40);
    const projectIdFilter = str(req.query?.projectId, 64);
    const verticalIdFilter = str(req.query?.verticalId, 64);
    const includeInvalidated = req.query?.includeInvalidated === 'true';
    const q = str(req.query?.q, 160).toLowerCase();

    if (projectIdFilter && !canAccessProjectId(user, projectIdFilter)) {
      denyProjectAccess(user, res, 'memory', 'list', projectIdFilter);
      return;
    }

    const entries = store.getState().memoryEntries.filter((entry) => {
      if (!canAccessProjectId(user, entry.projectId)) return false;
      if (!includeInvalidated && entry.status === 'invalidated') return false;
      if (typeFilter && entry.type !== typeFilter) return false;
      if (projectIdFilter && entry.projectId !== projectIdFilter) return false;
      if (verticalIdFilter && entry.verticalId !== verticalIdFilter) return false;
      if (q && !`${entry.title} ${entry.content} ${entry.source}`.toLowerCase().includes(q)) return false;
      return true;
    });

    res.json({ entries });
  });

  router.post('/memory', requirePerm('docs:write', 'memory'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const title = str(req.body?.title, 180);
    const contentRaw = str(req.body?.content, 8000);
    const type: MemoryType = VALID_MEMORY_TYPES.includes(req.body?.type) ? req.body.type : 'operational_knowledge';
    const scope: MemoryScope = VALID_MEMORY_SCOPES.includes(req.body?.scope) ? req.body.scope : 'organization';
    const projectId = str(req.body?.projectId, 64) || undefined;
    const repositoryId = str(req.body?.repositoryId, 64) || undefined;
    const verticalId = str(req.body?.verticalId, 64) || undefined;
    const source = str(req.body?.source, 160) || `manual:${user.email}`;
    const status: MemoryStatus =
      req.body?.status === 'approved_decision' ? 'approved_decision' : 'active';
    const confidence = Math.min(1, Math.max(0, Number(req.body?.confidence ?? 0.9)));

    if (title.length < 3 || contentRaw.length < 5) {
      res.status(400).json({ error: 'Memory title (>=3 chars) and content (>=5 chars) are required' });
      return;
    }
    if (projectId && !canAccessProjectId(user, projectId)) {
      denyProjectAccess(user, res, 'memory', 'new', projectId);
      return;
    }

    const ts = nowIso();
    const entry: MemoryEntry = {
      id: `mem-${randomUUID().slice(0, 8)}`,
      type,
      title,
      content: redactSecrets(contentRaw),
      scope: projectId ? (repositoryId ? 'repository' : 'project') : scope,
      projectId,
      repositoryId,
      verticalId,
      source,
      author: user.email,
      confidence: Number.isFinite(confidence) ? confidence : 0.9,
      version: 1,
      status,
      evidenceRefs: strArr(req.body?.evidenceRefs, 20, 200),
      createdAt: ts,
      updatedAt: ts,
    };

    store.getState().memoryEntries.unshift(entry);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'memory:create',
      resourceType: 'memory',
      resourceId: entry.id,
      outcome: 'success',
      details: `Created ${entry.type} memory "${entry.title}" (status=${entry.status}, scope=${entry.scope})`,
    });
    res.status(201).json({ entry });
  });

  // Update memory entry — STRICT immutability rule for approved_decision (requires explicit supersede: true)
  router.patch('/memory/:id', requirePerm('docs:write', 'memory'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const existing = state.memoryEntries.find((m) => m.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Memory entry not found' });
      return;
    }
    if (!canAccessProjectId(user, existing.projectId)) {
      denyProjectAccess(user, res, 'memory', existing.id, existing.projectId);
      return;
    }

    // Immutability check: approved decisions can NEVER be silently overwritten!
    if (existing.status === 'approved_decision') {
      if (req.body?.supersede !== true) {
        store.appendAudit({
          actorUserId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'memory:overwrite_blocked',
          resourceType: 'memory',
          resourceId: existing.id,
          outcome: 'denied',
          details: `Blocked silent overwrite of approved decision "${existing.title}" (v${existing.version})`,
        });
        res.status(409).json({
          error:
            'Approved engineering decisions cannot be silently overwritten. Pass supersede: true to create a new versioned entry.',
        });
        return;
      }

      const ts = nowIso();
      const nextEntry: MemoryEntry = {
        ...existing,
        id: `mem-${randomUUID().slice(0, 8)}`,
        title: typeof req.body?.title === 'string' && req.body.title.trim().length >= 3 ? str(req.body.title, 180) : existing.title,
        content:
          typeof req.body?.content === 'string' && req.body.content.trim().length >= 5
            ? redactSecrets(str(req.body.content, 8000))
            : existing.content,
        source: str(req.body?.source, 160) || `supersede:${existing.id}`,
        author: user.email,
        version: existing.version + 1,
        status: VALID_MEMORY_STATUSES.includes(req.body?.status) ? req.body.status : 'approved_decision',
        supersedesId: existing.id,
        supersededById: undefined,
        createdAt: ts,
        updatedAt: ts,
      };
      existing.supersededById = nextEntry.id;
      existing.status = 'invalidated';
      existing.invalidationReason = `Superseded by ${nextEntry.id} (v${nextEntry.version}) by ${user.email}`;
      existing.updatedAt = ts;
      state.memoryEntries.unshift(nextEntry);

      store.appendAudit({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'memory:supersede',
        resourceType: 'memory',
        resourceId: nextEntry.id,
        outcome: 'success',
        details: `Superseded approved decision ${existing.id} (v${existing.version}) with ${nextEntry.id} (v${nextEntry.version})`,
      });
      res.status(201).json({ entry: nextEntry, supersededEntry: existing });
      return;
    }

    if (typeof req.body?.title === 'string' && req.body.title.trim().length >= 3) existing.title = str(req.body.title, 180);
    if (typeof req.body?.content === 'string' && req.body.content.trim().length >= 5) {
      existing.content = redactSecrets(str(req.body.content, 8000));
    }
    if (req.body?.status === 'active' || req.body?.status === 'approved_decision') {
      existing.status = req.body.status;
    }
    if (req.body?.confidence !== undefined) {
      const c = Number(req.body.confidence);
      if (Number.isFinite(c)) existing.confidence = Math.min(1, Math.max(0, c));
    }
    existing.version += 1;
    existing.updatedAt = nowIso();
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'memory:update',
      resourceType: 'memory',
      resourceId: existing.id,
      outcome: 'success',
      details: `Updated memory "${existing.title}" to v${existing.version} (status=${existing.status})`,
    });
    res.json({ entry: existing });
  });

  router.post('/memory/:id/invalidate', requirePerm('docs:write', 'memory'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const entry = store.getState().memoryEntries.find((m) => m.id === id);
    if (!entry) {
      res.status(404).json({ error: 'Memory entry not found' });
      return;
    }
    if (!canAccessProjectId(user, entry.projectId)) {
      denyProjectAccess(user, res, 'memory', entry.id, entry.projectId);
      return;
    }
    entry.status = 'invalidated';
    entry.invalidationReason = str(req.body?.reason, 300) || `Marked obsolete by ${user.email}`;
    entry.updatedAt = nowIso();
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'memory:invalidate',
      resourceType: 'memory',
      resourceId: entry.id,
      outcome: 'success',
      details: `Invalidated memory "${entry.title}": ${entry.invalidationReason}`,
    });
    res.json({ entry });
  });

  // ===========================================================================
  // 4. Configurable Model Router (Zero Hardcoded Model Leaderboards)
  // ===========================================================================

  router.get('/model-routes', requirePerm('read', 'model_route'), (_req, res) => {
    res.json({ routes: store.getState().modelRoutes });
  });

  router.post('/model-routes', requirePerm('governance:write', 'model_route'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const name = str(req.body?.name, 100);
    const modelId = str(req.body?.modelId, 120);
    const provider: ModelRouteProvider = VALID_ROUTE_PROVIDERS.includes(req.body?.provider)
      ? req.body.provider
      : 'openhands';

    if (name.length < 2 || modelId.length < 2) {
      res.status(400).json({ error: 'Route name and model identifier are required' });
      return;
    }

    const state = store.getState();
    const providerIntegration = state.integrations.find((i) => i.id === provider);
    const configured =
      typeof req.body?.configured === 'boolean'
        ? req.body.configured
        : Boolean(providerIntegration && providerIntegration.status === 'connected');

    const route: ModelRoute = {
      id: `mrt-${randomUUID().slice(0, 8)}`,
      name,
      provider,
      modelId,
      verticalIds: strArr(req.body?.verticalIds, 20, 64),
      taskTypes: strArr(req.body?.taskTypes, 20, 40),
      complexity:
        req.body?.complexity === 'low' || req.body?.complexity === 'medium' || req.body?.complexity === 'high'
          ? req.body.complexity
          : 'any',
      costTier:
        req.body?.costTier === 'low' || req.body?.costTier === 'high' ? req.body.costTier : 'medium',
      latencyTier:
        req.body?.latencyTier === 'fast' || req.body?.latencyTier === 'deep' ? req.body.latencyTier : 'balanced',
      contextWindowTokens: Math.min(2_000_000, Math.max(4096, Number(req.body?.contextWindowTokens ?? 128000))),
      supportsTools: req.body?.supportsTools !== false,
      fallbackRouteId: str(req.body?.fallbackRouteId, 64) || undefined,
      enabled: req.body?.enabled !== false,
      priority: Math.min(100, Math.max(1, Number(req.body?.priority ?? 10))),
      configured,
      totalRequests: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      updatedAt: nowIso(),
    };

    state.modelRoutes.push(route);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'model_route:create',
      resourceType: 'model_route',
      resourceId: route.id,
      outcome: 'success',
      details: `Created model route "${route.name}" (${route.provider}/${route.modelId}, configured=${route.configured})`,
    });
    res.status(201).json({ route });
  });

  router.patch('/model-routes/:id', requirePerm('governance:write', 'model_route'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const route = store.getState().modelRoutes.find((r) => r.id === id);
    if (!route) {
      res.status(404).json({ error: 'Model route not found' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) route.name = str(req.body.name, 100);
    if (typeof req.body?.modelId === 'string' && req.body.modelId.trim().length >= 2) route.modelId = str(req.body.modelId, 120);
    if (typeof req.body?.enabled === 'boolean') route.enabled = req.body.enabled;
    if (typeof req.body?.configured === 'boolean') route.configured = req.body.configured;
    if (typeof req.body?.supportsTools === 'boolean') route.supportsTools = req.body.supportsTools;
    if (Array.isArray(req.body?.verticalIds)) route.verticalIds = strArr(req.body.verticalIds, 20, 64);
    if (Array.isArray(req.body?.taskTypes)) route.taskTypes = strArr(req.body.taskTypes, 20, 40);
    if ('fallbackRouteId' in (req.body ?? {})) route.fallbackRouteId = str(req.body.fallbackRouteId, 64) || undefined;
    if (req.body?.priority !== undefined) route.priority = Math.min(100, Math.max(1, Number(req.body.priority) || 10));
    route.updatedAt = nowIso();
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'model_route:update',
      resourceType: 'model_route',
      resourceId: route.id,
      outcome: 'success',
      details: `Updated model route "${route.name}" (enabled=${route.enabled}, configured=${route.configured})`,
    });
    res.json({ route });
  });

  router.delete('/model-routes/:id', requirePerm('governance:write', 'model_route'), (req: AuthedBrainRequest, res) => {
    const user = req.autcirUser!;
    const id = paramStr(req.params.id);
    const state = store.getState();
    const idx = state.modelRoutes.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Model route not found' });
      return;
    }
    const [removed] = state.modelRoutes.splice(idx, 1);
    store.appendAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'model_route:delete',
      resourceType: 'model_route',
      resourceId: removed.id,
      outcome: 'success',
      details: `Deleted model route "${removed.name}"`,
    });
    res.json({ ok: true });
  });

  router.post('/model-routes/resolve', requirePerm('read', 'model_route'), (req: AuthedBrainRequest, res) => {
    const resolution = selectModelRoute(store.getState().modelRoutes, {
      verticalIds: strArr(req.body?.verticalIds, 10, 64),
      taskTypes: strArr(req.body?.taskTypes, 10, 40),
      complexity:
        req.body?.complexity === 'low' || req.body?.complexity === 'medium' || req.body?.complexity === 'high'
          ? req.body.complexity
          : undefined,
      requireTools: Boolean(req.body?.requireTools),
      preferLowCost: Boolean(req.body?.preferLowCost),
    });
    res.json(resolution);
  });

  return router;
}
