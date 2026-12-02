import type {
  Agent,
  AgentRun,
  AgentSkill,
  Approval,
  AuditEvent,
  AuditVerifyResult,
  AuthStatus,
  AutonomousMandate,
  BrainResponsibility,
  BrainSession,
  BudgetLimit,
  CapabilityActivationSnapshot,
  CapabilityRegistryEntry,
  ClosedLoopWorkflow,
  CollaborationArtifact,
  CollaborationArtifactKind,
  ContinuousEngineeringReport,
  DaemonRuntimeState,
  DecisionChallenge,
  DetectedTechnology,
  EngineeringVertical,
  EvidenceKind,
  EvidenceReference,
  ExecutionWorkspace,
  GovernanceDecision,
  GovernancePolicy,
  HerdrCliProfile,
  HerdrRoutingRecommendation,
  HerdrRuntimeStatus,
  HerdrSession,
  HerdrStructuredEvidence,
  Incident,
  IndexStatus,
  IntegrationId,
  IntegrationPublic,
  IntelligenceQueryResult,
  KnowledgeDocument,
  MandateAutonomyMode,
  MandateCheckScope,
  MemoryEntry,
  ModelBenchmarkRun,
  ModelComparisonReport,
  ModelRole,
  ModelRoute,
  ModelRouteResolution,
  OrchestrationMode,
  OrchestrationPlan,
  Organization,
  OverviewSummary,
  PolicyEvaluationResult,
  PortfolioReadinessReport,
  PortfolioSignal,
  Project,
  ProjectContextBundle,
  ProjectIntelligenceIndex,
  Repository,
  ReviewReport,
  RiskLevel,
  Role,
  SchedulerConfig,
  Task,
  TaskPriority,
  Team,
  TeamNotification,
  TelemetrySpan,
  UserPublic,
} from '../../../shared/commandCenter';

// Session Bearer token is held strictly in memory (never written to localStorage/sessionStorage).
let memoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  memoryToken = token;
}

export function getSessionToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed (HTTP ${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return parsed as T;
}

export const api = {
  getAuthStatus: () => request<AuthStatus>('/auth/status'),
  claimWorkspace: (body: { email: string; name: string; password: string; organizationName?: string }) =>
    request<{ token: string; expiresAt: number; user: UserPublic }>('/auth/claim', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; expiresAt: number; user: UserPublic }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  getMe: () => request<{ user: UserPublic; organization: Organization; teams: Team[] }>('/auth/me'),

  getOverview: () => request<OverviewSummary>('/overview'),

  getProjects: () => request<{ projects: Project[] }>('/projects'),
  createProject: (body: { name: string; key?: string; description?: string; environment?: Project['environment'] }) =>
    request<{ project: Project }>('/projects', { method: 'POST', body: JSON.stringify(body) }),
  updateProject: (id: string, body: Partial<Pick<Project, 'name' | 'description' | 'status' | 'environment'>>) =>
    request<{ project: Project }>(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  addProjectMember: (projectId: string, userId: string) =>
    request<{ project: Project }>(`/projects/${encodeURIComponent(projectId)}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),
  removeProjectMember: (projectId: string, userId: string) =>
    request<{ project: Project }>(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getRepositories: () => request<{ repositories: Repository[] }>('/repositories'),
  connectRepository: (body: { fullName: string; projectId: string }) =>
    request<{ repository: Repository }>('/repositories', { method: 'POST', body: JSON.stringify(body) }),
  syncRepository: (id: string) =>
    request<{ repository: Repository }>(`/repositories/${encodeURIComponent(id)}/sync`, { method: 'POST' }),
  disconnectRepository: (id: string) =>
    request<{ ok: boolean }>(`/repositories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getTasks: () => request<{ tasks: Task[] }>('/tasks'),
  createTask: (body: Record<string, unknown>) =>
    request<{ task: Task }>('/tasks', { method: 'POST', body: JSON.stringify(body) }),
  updateTask: (id: string, body: Record<string, unknown>) =>
    request<{ task: Task }>(`/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getAgents: () => request<{ agents: Agent[] }>('/agents'),
  registerAgent: (body: Record<string, unknown>) =>
    request<{ agent: Agent }>('/agents', { method: 'POST', body: JSON.stringify(body) }),
  updateAgent: (id: string, body: Record<string, unknown>) =>
    request<{ agent: Agent }>(`/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteAgent: (id: string) =>
    request<{ ok: boolean }>(`/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getRuns: () => request<{ runs: AgentRun[] }>('/runs'),
  dispatchRun: (body: Record<string, unknown>) =>
    request<{ run: AgentRun }>('/runs', { method: 'POST', body: JSON.stringify(body) }),
  stopRun: (id: string) =>
    request<{ run: AgentRun }>(`/runs/${encodeURIComponent(id)}/stop`, { method: 'POST' }),

  getApprovals: () => request<{ approvals: Approval[] }>('/approvals'),
  createApproval: (body: Record<string, unknown>) =>
    request<{ approval: Approval }>('/approvals', { method: 'POST', body: JSON.stringify(body) }),
  decideApproval: (id: string, body: { decision: 'approved' | 'rejected'; note?: string }) =>
    request<{ approval: Approval }>(`/approvals/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getIncidents: () => request<{ incidents: Incident[] }>('/incidents'),
  createIncident: (body: Record<string, unknown>) =>
    request<{ incident: Incident }>('/incidents', { method: 'POST', body: JSON.stringify(body) }),
  updateIncident: (id: string, body: Record<string, unknown>) =>
    request<{ incident: Incident }>(`/incidents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),

  getNotifications: () => request<{ notifications: TeamNotification[] }>('/notifications'),
  updateNotification: (id: string, body: { read?: boolean; archived?: boolean }) =>
    request<{ notification: TeamNotification }>(`/notifications/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  markAllNotificationsRead: () => request<{ ok: boolean }>('/notifications/mark-all-read', { method: 'POST' }),

  getDocuments: () => request<{ documents: KnowledgeDocument[] }>('/documents'),
  createDocument: (body: Record<string, unknown>) =>
    request<{ document: KnowledgeDocument }>('/documents', { method: 'POST', body: JSON.stringify(body) }),
  updateDocument: (id: string, body: Record<string, unknown>) =>
    request<{ document: KnowledgeDocument }>(`/documents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteDocument: (id: string) =>
    request<{ ok: boolean }>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getIntegrations: () => request<{ integrations: IntegrationPublic[] }>('/integrations'),
  configureIntegration: (id: IntegrationId, body: { endpointUrl?: string; secret?: string }) =>
    request<{ integration: IntegrationPublic }>(`/integrations/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  testIntegration: (id: IntegrationId) =>
    request<{ ok: boolean; integration: IntegrationPublic }>(`/integrations/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),
  disconnectIntegration: (id: IntegrationId) =>
    request<{ integration: IntegrationPublic }>(`/integrations/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
    }),

  getTeam: () => request<{ organization: Organization; teams: Team[]; members: UserPublic[] }>('/team/members'),
  addMember: (body: { email: string; name: string; password: string; role: Role }) =>
    request<{ member: UserPublic }>('/team/members', { method: 'POST', body: JSON.stringify(body) }),
  updateMember: (id: string, body: { role?: Role; status?: 'active' | 'suspended' }) =>
    request<{ member: UserPublic }>(`/team/members/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  getPolicies: () => request<{ policies: GovernancePolicy[] }>('/policies'),
  createPolicy: (body: Record<string, unknown>) =>
    request<{ policy: GovernancePolicy }>('/policies', { method: 'POST', body: JSON.stringify(body) }),
  deletePolicy: (id: string) =>
    request<{ ok: boolean }>(`/policies/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getBudgets: () => request<{ budgets: BudgetLimit[] }>('/budgets'),
  createBudget: (body: Record<string, unknown>) =>
    request<{ budget: BudgetLimit }>('/budgets', { method: 'POST', body: JSON.stringify(body) }),
  deleteBudget: (id: string) =>
    request<{ ok: boolean }>(`/budgets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getAuditLogs: () => request<{ auditLogs: AuditEvent[] }>('/audit-logs'),
  verifyAuditChain: () => request<AuditVerifyResult>('/audit-logs/verify'),

  // Phase 8 — Engineering Verticals
  getVerticals: () => request<{ verticals: EngineeringVertical[] }>('/verticals'),
  getVertical: (id: string) =>
    request<{
      vertical: EngineeringVertical;
      linkedAgents: Agent[];
      linkedTasks: Task[];
      linkedPlans: OrchestrationPlan[];
      linkedMemories: MemoryEntry[];
    }>(`/verticals/${encodeURIComponent(id)}`),
  createVertical: (body: Record<string, unknown>) =>
    request<{ vertical: EngineeringVertical }>('/verticals', { method: 'POST', body: JSON.stringify(body) }),
  updateVertical: (id: string, body: Record<string, unknown>) =>
    request<{ vertical: EngineeringVertical }>(`/verticals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteVertical: (id: string) =>
    request<{ ok: boolean }>(`/verticals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Phase 8 — Central Brain & Orchestration
  getBrainContext: (projectId?: string) =>
    request<{ context: ProjectContextBundle }>(
      projectId ? `/brain/context?projectId=${encodeURIComponent(projectId)}` : '/brain/context',
    ),
  getBrainSessions: () => request<{ sessions: BrainSession[] }>('/brain/sessions'),
  createBrainSession: (body: { title?: string; projectId?: string }) =>
    request<{ session: BrainSession }>('/brain/sessions', { method: 'POST', body: JSON.stringify(body) }),
  deleteBrainSession: (id: string) =>
    request<{ ok: boolean }>(`/brain/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendBrainMessage: (
    sessionId: string,
    body: { content: string; projectId?: string; modeHint?: OrchestrationMode; createTasks?: boolean },
  ) =>
    request<{
      session: BrainSession;
      plan: OrchestrationPlan;
      approval: Approval | null;
      memoriesUsed: MemoryEntry[];
      modelResolution: ModelRouteResolution;
    }>(`/brain/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getBrainPlans: () => request<{ plans: OrchestrationPlan[] }>('/brain/plans'),
  executeBrainPlan: (planId: string, stepId?: string) =>
    request<{ plan: OrchestrationPlan; dispatchedRuns: AgentRun[]; runtimeNotice: string }>(
      `/brain/plans/${encodeURIComponent(planId)}/execute`,
      { method: 'POST', body: JSON.stringify({ stepId }) },
    ),
  attachPlanEvidence: (
    planId: string,
    body: { kind: EvidenceKind; title: string; summary: string; url?: string; stepId?: string },
  ) =>
    request<{ plan: OrchestrationPlan; evidence: EvidenceReference }>(
      `/brain/plans/${encodeURIComponent(planId)}/evidence`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  completeBrainPlan: (planId: string) =>
    request<{ plan: OrchestrationPlan; memoryEntry: MemoryEntry }>(
      `/brain/plans/${encodeURIComponent(planId)}/complete`,
      { method: 'POST' },
    ),

  // Phase 8 — Central Structured Brain Memory
  getMemoryEntries: (params?: { type?: string; projectId?: string; verticalId?: string; includeInvalidated?: boolean; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set('type', params.type);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.verticalId) qs.set('verticalId', params.verticalId);
    if (params?.includeInvalidated) qs.set('includeInvalidated', 'true');
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ entries: MemoryEntry[] }>(`/memory${suffix}`);
  },
  createMemoryEntry: (body: Record<string, unknown>) =>
    request<{ entry: MemoryEntry }>('/memory', { method: 'POST', body: JSON.stringify(body) }),
  updateMemoryEntry: (id: string, body: Record<string, unknown>) =>
    request<{ entry: MemoryEntry; supersededEntry?: MemoryEntry }>(`/memory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  invalidateMemoryEntry: (id: string, reason: string) =>
    request<{ entry: MemoryEntry }>(`/memory/${encodeURIComponent(id)}/invalidate`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Phase 8 — Configurable Model Router
  getModelRoutes: () => request<{ routes: ModelRoute[] }>('/model-routes'),
  createModelRoute: (body: Record<string, unknown>) =>
    request<{ route: ModelRoute }>('/model-routes', { method: 'POST', body: JSON.stringify(body) }),
  updateModelRoute: (id: string, body: Record<string, unknown>) =>
    request<{ route: ModelRoute }>(`/model-routes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteModelRoute: (id: string) =>
    request<{ ok: boolean }>(`/model-routes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resolveModelRoute: (body: { verticalIds?: string[]; taskTypes?: string[]; complexity?: string; requireTools?: boolean }) =>
    request<ModelRouteResolution>('/model-routes/resolve', { method: 'POST', body: JSON.stringify(body) }),

  // Phase 9 — Project Intelligence & Incremental Indexing
  getProjectIntelligence: (projectId: string) =>
    request<{
      project: { id: string; key: string; name: string };
      repositories: Array<{
        id: string;
        fullName: string;
        provider: 'github' | 'local';
        localPath?: string;
        defaultBranch: string;
        indexStatus: IndexStatus;
        lastIndexedAt?: string;
        indexedCommitSha?: string;
      }>;
      indexes: ProjectIntelligenceIndex[];
      summary: {
        indexedRepositoryCount: number;
        totalFilesIndexed: number;
        totalSymbols: number;
        totalApiEndpoints: number;
        totalDatabaseSchemas: number;
        totalTestSuites: number;
        totalDebtFindings: number;
        totalSecurityFindings: number;
        technologies: DetectedTechnology[];
      };
    }>(`/projects/${encodeURIComponent(projectId)}/intelligence`),
  attachLocalRepository: (body: { projectId: string; localPath?: string; useWorkspaceRoot?: boolean; name?: string }) =>
    request<{ repository: Repository; alreadyAttached?: boolean }>('/repositories/attach-local', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  indexRepository: (repositoryId: string, excludePatterns?: string[]) =>
    request<{ repository: Repository; index: ProjectIntelligenceIndex; memoryEntry: MemoryEntry }>(
      `/repositories/${encodeURIComponent(repositoryId)}/index`,
      { method: 'POST', body: JSON.stringify({ excludePatterns }) },
    ),
  queryProjectIntelligence: (projectId: string, question: string) =>
    request<IntelligenceQueryResult>(`/projects/${encodeURIComponent(projectId)}/intelligence/query`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  // Phase 9 — Multi-Agent Parallel Execution, Workspaces, Collaboration, Review & Delivery
  getSchedulerStatus: () =>
    request<{ config: SchedulerConfig; activeConcurrentSteps: number; availableCapacity: number }>('/brain/scheduler'),
  updateSchedulerConfig: (body: Partial<SchedulerConfig>) =>
    request<{ config: SchedulerConfig }>('/brain/scheduler', { method: 'PATCH', body: JSON.stringify(body) }),
  scheduleBrainPlan: (planId: string) =>
    request<{
      plan: OrchestrationPlan;
      scheduledCount: number;
      skipped: Array<{ stepId: string; reason: string }>;
      workspaces: ExecutionWorkspace[];
      dispatchedRuns: AgentRun[];
    }>(`/brain/plans/${encodeURIComponent(planId)}/schedule`, { method: 'POST' }),
  pauseBrainPlan: (planId: string) =>
    request<{ plan: OrchestrationPlan }>(`/brain/plans/${encodeURIComponent(planId)}/pause`, { method: 'POST' }),
  resumeBrainPlan: (planId: string) =>
    request<{ plan: OrchestrationPlan }>(`/brain/plans/${encodeURIComponent(planId)}/resume`, { method: 'POST' }),
  cancelBrainPlan: (planId: string) =>
    request<{ plan: OrchestrationPlan }>(`/brain/plans/${encodeURIComponent(planId)}/cancel`, { method: 'POST' }),
  retryPlanStep: (planId: string, stepId: string) =>
    request<{ plan: OrchestrationPlan }>(
      `/brain/plans/${encodeURIComponent(planId)}/steps/${encodeURIComponent(stepId)}/retry`,
      { method: 'POST' },
    ),
  getPlanWorkspaces: (planId: string) =>
    request<{ workspaces: ExecutionWorkspace[] }>(`/brain/plans/${encodeURIComponent(planId)}/workspaces`),
  getWorkspaceDiff: (workspaceId: string) =>
    request<{ workspace: ExecutionWorkspace; changedFiles: string[]; diff: string; status: string; error?: string }>(
      `/brain/workspaces/${encodeURIComponent(workspaceId)}/diff`,
    ),
  cleanupWorkspace: (workspaceId: string) =>
    request<{ workspace: ExecutionWorkspace }>(`/brain/workspaces/${encodeURIComponent(workspaceId)}`, { method: 'DELETE' }),
  createPlanArtifact: (
    planId: string,
    body: { kind: CollaborationArtifactKind; title: string; summary: string; verticalId?: string; stepId?: string; filePaths?: string[] },
  ) =>
    request<{ plan: OrchestrationPlan; artifact: CollaborationArtifact }>(
      `/brain/plans/${encodeURIComponent(planId)}/artifacts`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  getPlanReviews: (planId: string) =>
    request<{ reviews: ReviewReport[] }>(`/brain/plans/${encodeURIComponent(planId)}/reviews`),
  runPlanReview: (planId: string) =>
    request<{ plan: OrchestrationPlan; review: ReviewReport }>(
      `/brain/plans/${encodeURIComponent(planId)}/review`,
      { method: 'POST' },
    ),
  decideReview: (reviewId: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
    request<{ review: ReviewReport; plan?: OrchestrationPlan }>(
      `/brain/reviews/${encodeURIComponent(reviewId)}/decide`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  deliverBrainPlan: (planId: string, body?: { createPullRequest?: boolean; headBranch?: string; prTitle?: string }) =>
    request<{ plan: OrchestrationPlan; prUrl?: string; prWarning?: string }>(
      `/brain/plans/${encodeURIComponent(planId)}/deliver`,
      { method: 'POST', body: JSON.stringify(body ?? {}) },
    ),

  // Phase 10 — Engineering Governor, Policy Authority, Agent Skills, Capability Registry, SBOM & Benchmark
  getGovernorSummary: () =>
    request<{
      decisions: GovernanceDecision[];
      skills: AgentSkill[];
      capabilities: CapabilityRegistryEntry[];
      modelRoutes: ModelRoute[];
      continuousReports: ContinuousEngineeringReport[];
      benchmarkRuns: ModelBenchmarkRun[];
      telemetrySpans: TelemetrySpan[];
      metrics: {
        totalDecisions: number;
        awaitingApproval: number;
        challengedDecisions: number;
        approvedSkills: number;
        quarantinedSkills: number;
        connectedCapabilities: number;
        totalCapabilities: number;
        totalTraces: number;
      };
    }>('/governor/summary'),
  evaluatePolicyProposal: (body: {
    actorType: 'human' | 'brain' | 'model' | 'agent' | 'continuous_engineering';
    responsibility: BrainResponsibility;
    riskLevel: RiskLevel;
    actionType: string;
    destructive: boolean;
    budgetLimitUsd: number;
    requestedTools: string[];
    requestedSkillSlugs?: string[];
    projectId?: string;
  }) =>
    request<{ evaluation: PolicyEvaluationResult }>('/governor/policy/evaluate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createGovernorDecision: (body: {
    title: string;
    objective: string;
    responsibility: BrainResponsibility;
    priority: TaskPriority;
    scope?: string;
    projectId?: string;
    budgetLimitUsd: number;
    riskLevel: RiskLevel;
    destructive: boolean;
    requestedTools: string[];
    requestedSkillSlugs?: string[];
    proposedBy?: 'human' | 'brain' | 'model' | 'continuous_engineering';
    proposedByModelId?: string;
  }) =>
    request<{ decision: GovernanceDecision }>('/governor/decisions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  authorizeGovernorDecision: (decisionId: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
    request<{ decision: GovernanceDecision }>(`/governor/decisions/${encodeURIComponent(decisionId)}/authorize`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  challengeGovernorDecision: (
    decisionId: string,
    body: { verticalId: string; category: DecisionChallenge['category']; severity: DecisionChallenge['severity']; objection: string; requiredAction: string },
  ) =>
    request<{ decision: GovernanceDecision; challenge: DecisionChallenge }>(
      `/governor/decisions/${encodeURIComponent(decisionId)}/challenge`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  resolveDecisionChallenge: (decisionId: string, challengeId: string, resolutionNote: string) =>
    request<{ decision: GovernanceDecision; challenge: DecisionChallenge }>(
      `/governor/decisions/${encodeURIComponent(decisionId)}/challenges/${encodeURIComponent(challengeId)}/resolve`,
      { method: 'POST', body: JSON.stringify({ resolutionNote }) },
    ),
  ingestAgentSkill: (body: {
    slug: string;
    name: string;
    description?: string;
    version?: string;
    category?: string;
    sourceType?: 'local_skill_md' | 'remote_mcp_extension';
    sourceUrl?: string;
    markdownBody: string;
  }) =>
    request<{ skill: AgentSkill }>('/governor/skills/ingest', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewAgentSkill: (skillId: string, decision: 'approve' | 'quarantine' | 'deprecate') =>
    request<{ skill: AgentSkill }>(`/governor/skills/${encodeURIComponent(skillId)}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  proposeSkillUpdate: (skillId: string, body: { proposedVersion: string; rationale: string; markdownDelta: string }) =>
    request<{ skill: AgentSkill }>(`/governor/skills/${encodeURIComponent(skillId)}/propose-update`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  decideSkillUpdate: (skillId: string, decision: 'approve' | 'reject') =>
    request<{ skill: AgentSkill }>(`/governor/skills/${encodeURIComponent(skillId)}/decide-update`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  updateCapabilityToolPolicy: (capId: string, toolName: string, body: { allowedByPolicy?: boolean; requiresApproval?: boolean }) =>
    request<{ capability: CapabilityRegistryEntry }>(
      `/governor/capabilities/${encodeURIComponent(capId)}/tools/${encodeURIComponent(toolName)}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  runContinuousEngineeringScan: (body?: { projectId?: string; createDecisions?: boolean }) =>
    request<{ report: ContinuousEngineeringReport; createdDecisions: GovernanceDecision[] }>('/governor/continuous/scan', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  updateModelRoleRoute: (
    routeId: string,
    body: { endpointUrl?: string; modelId?: string; toolCallParser?: string; enabled?: boolean; maxReasoningLoops?: number },
  ) =>
    request<{ route: ModelRoute }>(`/governor/model-roles/${encodeURIComponent(routeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  runAutCirBenchmark: (routeId?: string) =>
    request<{ benchmarkRun: ModelBenchmarkRun }>('/governor/benchmarks/run', {
      method: 'POST',
      body: JSON.stringify({ routeId }),
    }),

  // Phase 11 — Live Autonomous Engineering (Capabilities, Model Comparison, Mandates, Closed-Loop, Daemon)
  getAutonomousOverview: () =>
    request<{
      latestCapabilities: CapabilityActivationSnapshot | null;
      capabilityHistoryCount: number;
      otlpConfig: { endpointUrl: string; credentialSource: 'vault' | 'env' | 'none' };
      modelRoutes: Array<ModelRoute & { hasSecret?: boolean; secretSource?: 'vault' | 'env' | 'none' }>;
      modelComparisons: ModelComparisonReport[];
      mandates: AutonomousMandate[];
      signals: PortfolioSignal[];
      workflows: ClosedLoopWorkflow[];
      daemonState: DaemonRuntimeState & { processedIdempotencyKeysCount: number };
      readiness: PortfolioReadinessReport;
      defaultMandatePrompt: string;
    }>('/autonomous/overview'),
  probeLiveCapabilities: () =>
    request<{ snapshot: CapabilityActivationSnapshot }>('/autonomous/capabilities/probe', { method: 'POST' }),
  updateCapabilityCredentials: (body: {
    targetType: 'model_route' | 'otlp';
    routeId?: string;
    endpointUrl?: string;
    modelId?: string;
    apiKey?: string;
    otlpEndpoint?: string;
    otlpAuthHeader?: string;
  }) =>
    request<{ route?: ModelRoute; otlpConfig?: { endpointUrl: string; credentialSource: string } }>(
      '/autonomous/capabilities/credentials',
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  addModelCandidate: (body: {
    name: string;
    modelId: string;
    role: ModelRole;
    endpointUrl?: string;
    apiKey?: string;
    toolCallParser?: string;
  }) =>
    request<{ route: ModelRoute }>('/autonomous/models/candidates', { method: 'POST', body: JSON.stringify(body) }),
  compareModelsForRole: (body: { targetRole: ModelRole; routeIds?: string[]; autoSelect?: boolean }) =>
    request<{ report: ModelComparisonReport; benchmarkRuns: ModelBenchmarkRun[] }>('/autonomous/models/compare', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createAutonomousMandate: (body: {
    repositoryId: string;
    title?: string;
    mandatePrompt?: string;
    autonomyMode?: MandateAutonomyMode;
    intervalSeconds?: number;
    maxCycleBudgetUsd?: number;
    checks?: MandateCheckScope[];
  }) =>
    request<{ mandate: AutonomousMandate }>('/autonomous/mandates', { method: 'POST', body: JSON.stringify(body) }),
  updateAutonomousMandate: (
    id: string,
    body: { status?: 'active' | 'paused'; autonomyMode?: MandateAutonomyMode; intervalSeconds?: number; maxCycleBudgetUsd?: number; resetBudget?: boolean },
  ) =>
    request<{ mandate: AutonomousMandate }>(`/autonomous/mandates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteAutonomousMandate: (id: string) =>
    request<{ ok: boolean }>(`/autonomous/mandates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runMandateCycleNow: (id: string) =>
    request<{ mandate: AutonomousMandate; newSignals: PortfolioSignal[]; workflows: ClosedLoopWorkflow[]; resumedCount: number; summary: string }>(
      `/autonomous/mandates/${encodeURIComponent(id)}/run`,
      { method: 'POST' },
    ),
  authorizeClosedLoopWorkflow: (id: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
    request<{ workflow: ClosedLoopWorkflow }>(`/autonomous/workflows/${encodeURIComponent(id)}/authorize`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  retryClosedLoopWorkflow: (id: string) =>
    request<{ workflow: ClosedLoopWorkflow }>(`/autonomous/workflows/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),
  controlAutonomousDaemon: (body: { enabled?: boolean; tickIntervalSeconds?: number; action?: 'tick'; forceDue?: boolean }) =>
    request<{
      daemonState: DaemonRuntimeState & { processedIdempotencyKeysCount: number };
      tickResult: {
        tickAt: string;
        mandatesEvaluated: number;
        newSignalsDetected: number;
        workflowsLaunched: number;
        workflowsResumed: number;
        errors: string[];
      } | null;
    }>('/autonomous/daemon/control', { method: 'POST', body: JSON.stringify(body) }),
  triggerCrashRecovery: () =>
    request<{
      recovery: { recoveredIds: string[]; exhaustedIds: string[]; summary: string };
      daemonState: DaemonRuntimeState & { processedIdempotencyKeysCount: number };
    }>('/autonomous/daemon/recover', { method: 'POST' }),

  // Phase 11 — Herdr Multi-CLI Execution Fabric (Replaceable Provider + Vertical Agent Bindings)
  getHerdrStatus: () =>
    request<{
      runtime: HerdrRuntimeStatus;
      catalog: HerdrCliProfile[];
      sessions: HerdrSession[];
      registeredAgents: Agent[];
      verticalCliBindings: Record<string, string>;
      architecture: {
        brain: string;
        controlPlane: string;
        executionFabric: Array<{ id: string; name: string; role: string; replaceable: boolean }>;
      };
    }>('/autonomous/herdr/status'),
  bindVerticalToHerdrCli: (verticalId: string, cliId: string) =>
    request<{ verticalId: string; cliId: string; verticalCliBindings: Record<string, string> }>(
      '/autonomous/herdr/vertical-binding',
      { method: 'PATCH', body: JSON.stringify({ verticalId, cliId }) },
    ),
  registerHerdrCliAgent: (cliId: string) =>
    request<{ agent: Agent; alreadyRegistered: boolean }>('/autonomous/herdr/register-cli', {
      method: 'POST',
      body: JSON.stringify({ cliId }),
    }),
  routePlanToHerdr: (planId: string, spawnSessions: boolean) =>
    request<{ planId: string; recommendations: HerdrRoutingRecommendation[]; createdSessions: HerdrSession[] }>(
      '/autonomous/herdr/route-plan',
      { method: 'POST', body: JSON.stringify({ planId, spawnSessions }) },
    ),
  spawnHerdrSession: (body: {
    cliId: string;
    projectId?: string;
    repositoryId?: string;
    verticalId?: string;
    planId?: string;
    title?: string;
    initialPrompt?: string;
  }) =>
    request<{ session: HerdrSession }>('/autonomous/herdr/sessions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  sendHerdrSessionPrompt: (sessionId: string, prompt: string) =>
    request<{ session: HerdrSession; dispatch: { ok: boolean; notInstalled?: boolean; detail: string } }>(
      `/autonomous/herdr/sessions/${encodeURIComponent(sessionId)}/send`,
      { method: 'POST', body: JSON.stringify({ prompt }) },
    ),
  captureHerdrSessionOutput: (sessionId: string) =>
    request<{ session: HerdrSession; captureOk: boolean; notInstalled: boolean }>(
      `/autonomous/herdr/sessions/${encodeURIComponent(sessionId)}/capture`,
      { method: 'POST' },
    ),
  collectHerdrSessionEvidence: (sessionId: string, planId?: string) =>
    request<{ session: HerdrSession; evidence: HerdrStructuredEvidence }>(
      `/autonomous/herdr/sessions/${encodeURIComponent(sessionId)}/collect-evidence`,
      { method: 'POST', body: JSON.stringify({ planId }) },
    ),
  stopHerdrSession: (sessionId: string) =>
    request<{ session: HerdrSession }>(`/autonomous/herdr/sessions/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
    }),
};
