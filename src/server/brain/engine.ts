import { randomUUID } from 'node:crypto';
import type {
  Agent,
  Approval,
  BrainEvent,
  BrainWorkflowStage,
  BudgetLimit,
  EngineeringVertical,
  EvidenceReference,
  GovernancePolicy,
  Incident,
  KnowledgeDocument,
  MemoryEntry,
  ModelRoute,
  ModelRouteResolution,
  OrchestrationMode,
  OrchestrationPlan,
  OrchestrationStep,
  Project,
  ProjectContextBundle,
  ProjectIntelligenceIndex,
  Repository,
  RiskLevel,
  Task,
  AgentRun,
} from '../../shared/commandCenter';
import { wireParallelDagDependencies } from '../execution/scheduler';

export interface HighRiskAssessment {
  riskLevel: RiskLevel;
  reasons: string[];
  requiresHumanApproval: boolean;
  securityPolicyBlocked: boolean;
  approvalType: Approval['type'];
}

export interface BrainClassification {
  involvedVerticalIds: string[];
  mode: OrchestrationMode;
  risk: HighRiskAssessment;
  taskTypes: string[];
  complexity: 'low' | 'medium' | 'high';
}

interface HighRiskPattern {
  regex: RegExp;
  reason: string;
  severity: 'high' | 'critical';
  approvalType: Approval['type'];
  requiredVerticals: string[];
}

const HIGH_RISK_PATTERNS: HighRiskPattern[] = [
  {
    regex: /\b(deploy\s+(to\s+)?prod(uction)?|production\s+deploy|prod\s+rollout|release\s+to\s+prod|push\s+to\s+production|promote\s+to\s+prod)\b/i,
    reason: 'Production deployment or live rollout requested',
    severity: 'critical',
    approvalType: 'deployment',
    requiredVerticals: ['v04-security', 'v05-devops', 'v12-release'],
  },
  {
    regex: /\b(secret|api[\s_-]?key|credential|private[\s_-]?key|vault|rotate\s+key|modify\s+secret|change\s+secret|jwt\s+secret|encryption\s+key)\b/i,
    reason: 'Secret, credential, or cryptographic key modification detected',
    severity: 'critical',
    approvalType: 'access_change',
    requiredVerticals: ['v04-security'],
  },
  {
    regex: /\b(drop\s+table|truncate\s+table|delete\s+data|purge\s+database|wipe\s+db|destructive\s+migration|rm\s+-rf|delete\s+all\s+records)\b/i,
    reason: 'Destructive data deletion or irreversible schema operation detected',
    severity: 'critical',
    approvalType: 'critical_file_edit',
    requiredVerticals: ['v04-security', 'v06-database'],
  },
  {
    regex: /\b(modify\s+polic(y|ies)|disable\s+rbac|bypass\s+approval|change\s+permission|escalate\s+role|grant\s+admin|policy\s+change|security\s+polic(y|ies))\b/i,
    reason: 'Governance policy or RBAC security boundary modification detected',
    severity: 'critical',
    approvalType: 'policy_change',
    requiredVerticals: ['v04-security'],
  },
  {
    regex: /\b(firewall|iam\s+role|dns\s+record|kubernetes\s+cluster|terraform\s+apply|network\s+policy|load\s+balancer|critical\s+infra(structure)?)\b/i,
    reason: 'Critical infrastructure or network boundary change detected',
    severity: 'high',
    approvalType: 'deployment',
    requiredVerticals: ['v04-security', 'v05-devops'],
  },
  {
    regex: /\b(force[\s_-]?push|reset\s+--hard|delete\s+branch\s+main|rewrite\s+history|delete\s+repository|archive\s+repo)\b/i,
    reason: 'Destructive repository operation detected',
    severity: 'critical',
    approvalType: 'critical_file_edit',
    requiredVerticals: ['v04-security', 'v09-code-review'],
  },
];

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Automatically detects the target project from the prompt text by checking
 * project keys, project names, and connected repository fullNames/names.
 */
export function detectProjectFromPrompt(
  prompt: string,
  accessibleProjects: Project[],
  accessibleRepositories: Repository[],
): Project | null {
  const normalized = prompt.toLowerCase();

  // 1. Exact repository slug match (owner/repo) or repo name match
  for (const repo of accessibleRepositories) {
    if (
      normalized.includes(repo.fullName.toLowerCase()) ||
      (repo.name.length >= 3 && new RegExp(`\\b${escapeRegExp(repo.name.toLowerCase())}\\b`).test(normalized))
    ) {
      const matched = accessibleProjects.find((p) => p.id === repo.projectId);
      if (matched) return matched;
    }
  }

  // 2. Project key match (word boundary, case-insensitive) or full project name match
  for (const project of accessibleProjects) {
    const keyLower = project.key.toLowerCase();
    const nameLower = project.name.toLowerCase();
    if (
      (keyLower.length >= 2 && new RegExp(`\\b${escapeRegExp(keyLower)}\\b`).test(normalized)) ||
      (nameLower.length >= 3 && normalized.includes(nameLower))
    ) {
      return project;
    }
  }

  // 3. If the workspace has exactly one active accessible project, select it transparently
  const activeProjects = accessibleProjects.filter((p) => p.status === 'active');
  if (activeProjects.length === 1) {
    return activeProjects[0];
  }

  return null;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Classifies an engineering prompt into involved verticals, risk level,
 * Security Vertical V04 policy verdict, and Orchestration Mode (System 1 / 2 / 3).
 */
export function classifyBrainRequest(
  prompt: string,
  verticals: EngineeringVertical[],
  policies: GovernancePolicy[],
  explicitModeHint?: OrchestrationMode,
): BrainClassification {
  const activeVerticals = verticals.filter((v) => v.status === 'active');
  const lower = prompt.toLowerCase();

  const scores = new Map<string, number>();
  for (const v of activeVerticals) {
    let score = 0;
    for (const kw of v.routingKeywords) {
      const kwLower = kw.toLowerCase().trim();
      if (!kwLower) continue;
      if (kwLower.includes(' ')) {
        if (lower.includes(kwLower)) score += 3;
      } else if (new RegExp(`\\b${escapeRegExp(kwLower)}\\b`).test(lower)) {
        score += 2;
      }
    }
    if (lower.includes(v.name.toLowerCase()) || lower.includes(v.code.toLowerCase())) {
      score += 4;
    }
    if (score > 0) {
      scores.set(v.id, score);
    }
  }

  // Evaluate high-risk triggers & Security Vertical (V04) blocking rules
  const highRiskReasons: string[] = [];
  let maxRisk: RiskLevel = 'low';
  let approvalType: Approval['type'] = 'plan';

  for (const pattern of HIGH_RISK_PATTERNS) {
    if (pattern.regex.test(prompt)) {
      highRiskReasons.push(pattern.reason);
      if (pattern.severity === 'critical') {
        maxRisk = 'critical';
        approvalType = pattern.approvalType;
      } else if (maxRisk !== 'critical') {
        maxRisk = 'high';
        approvalType = pattern.approvalType;
      }
      for (const reqV of pattern.requiredVerticals) {
        if (activeVerticals.some((v) => v.id === reqV)) {
          scores.set(reqV, (scores.get(reqV) ?? 0) + 5);
        }
      }
    }
  }

  // Enforce active governance policies matching approvalType
  const enforcingPolicies = policies.filter(
    (p) => p.enforcement === 'enforce' && p.requireApprovalFor.includes(approvalType),
  );
  const securityVertical = activeVerticals.find((v) => v.id === 'v04-security' || v.canBlockHighRisk);
  const requiresHumanApproval =
    highRiskReasons.length > 0 ||
    explicitModeHint === 'system3_supervised' ||
    (maxRisk === 'high' || maxRisk === 'critical');

  if (requiresHumanApproval && securityVertical) {
    scores.set(securityVertical.id, Math.max(scores.get(securityVertical.id) ?? 0, 5));
    if (highRiskReasons.length === 0 && explicitModeHint === 'system3_supervised') {
      highRiskReasons.push('Operator explicitly requested System 3 Supervised Execution with human approval gate');
      maxRisk = 'high';
    }
    if (enforcingPolicies.length > 0) {
      highRiskReasons.push(`Enforced by governance policy: ${enforcingPolicies.map((p) => p.name).join(', ')}`);
    }
  }

  // Sort matched verticals by score descending, cap to most relevant (max 6)
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
    .slice(0, 6);

  // Default fallback if prompt is generic engineering request
  if (ranked.length === 0) {
    const fallback = activeVerticals.find((v) => v.id === 'v01-architecture') ?? activeVerticals[0];
    if (fallback) ranked.push(fallback.id);
  }

  // Add QA verification automatically for multi-vertical or code-changing plans
  const hasCodeVertical = ranked.some((id) =>
    ['v02-backend', 'v03-frontend', 'v05-devops', 'v06-database'].includes(id),
  );
  if (hasCodeVertical && !ranked.includes('v07-qa') && activeVerticals.some((v) => v.id === 'v07-qa')) {
    if (ranked.length >= 2 || requiresHumanApproval || /\b(implement|build|add|fix|migrate|refactor|create)\b/i.test(prompt)) {
      ranked.push('v07-qa');
    }
  }

  // Determine Orchestration Mode (System 3 can NEVER be downgraded by a user hint)
  let mode: OrchestrationMode;
  if (requiresHumanApproval) {
    mode = 'system3_supervised';
  } else if (explicitModeHint === 'system2_coordinated' || ranked.length >= 2 || prompt.length > 180) {
    mode = 'system2_coordinated';
    if (maxRisk === 'low') maxRisk = 'medium';
  } else {
    mode = 'system1_direct';
  }

  const complexity: 'low' | 'medium' | 'high' =
    mode === 'system3_supervised' || ranked.length >= 4
      ? 'high'
      : mode === 'system2_coordinated' || ranked.length >= 2
        ? 'medium'
        : 'low';

  const taskTypes = Array.from(
    new Set(
      ranked.map((id) => {
        if (id.includes('architecture')) return 'architecture';
        if (id.includes('backend')) return 'backend';
        if (id.includes('frontend')) return 'frontend';
        if (id.includes('security')) return 'security';
        if (id.includes('devops')) return 'devops';
        if (id.includes('database')) return 'database';
        if (id.includes('qa')) return 'testing';
        if (id.includes('ai')) return 'orchestration';
        if (id.includes('review')) return 'code_review';
        if (id.includes('product')) return 'ux';
        if (id.includes('documentation')) return 'documentation';
        if (id.includes('release')) return 'release';
        return 'engineering';
      }),
    ),
  );

  return {
    involvedVerticalIds: ranked,
    mode,
    risk: {
      riskLevel: maxRisk,
      reasons: highRiskReasons,
      requiresHumanApproval,
      securityPolicyBlocked: Boolean(requiresHumanApproval && securityVertical?.canBlockHighRisk),
      approvalType,
    },
    taskTypes,
    complexity,
  };
}

/**
 * Selects the best authorized agent for a vertical without forcing the user to pick manually.
 * Priority: (1) OpenHands, (2) MCP, (3) EROS/configured BFF agents.
 * Strictly ignores claude_code / codex (NOT IMPLEMENTED) and respects project/repo permissions.
 */
export function selectBestAgentForVertical(
  verticalId: string,
  agents: Agent[],
  projectId?: string,
  repositoryId?: string,
): Agent | null {
  const providerPriority: Record<Agent['provider'], number> = {
    openhands: 1,
    herdr: 2,
    mcp: 3,
    eros: 4,
    claude_code: 99,
    codex: 99,
  };

  const eligible = agents.filter((agent) => {
    if (agent.provider === 'claude_code' || agent.provider === 'codex') return false;
    if (agent.adapterStatus === 'not_implemented' || agent.availability === 'not_implemented') return false;
    if (agent.projectPermissions.length > 0 && projectId && !agent.projectPermissions.includes(projectId)) {
      return false;
    }
    if (agent.assignedProjectId && projectId && agent.assignedProjectId !== projectId && agent.projectPermissions.length === 0) {
      return false;
    }
    if (agent.repositoryPermissions.length > 0 && repositoryId && !agent.repositoryPermissions.includes(repositoryId)) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const aAssigned = a.assignedVerticalIds.includes(verticalId) ? 0 : 1;
    const bAssigned = b.assignedVerticalIds.includes(verticalId) ? 0 : 1;
    if (aAssigned !== bAssigned) return aAssigned - bAssigned;

    const aAvail = a.availability === 'available' && a.adapterStatus === 'connected' ? 0 : a.availability === 'available' ? 1 : 2;
    const bAvail = b.availability === 'available' && b.adapterStatus === 'connected' ? 0 : b.availability === 'available' ? 1 : 2;
    if (aAvail !== bAvail) return aAvail - bAvail;

    const aPri = providerPriority[a.provider] ?? 50;
    const bPri = providerPriority[b.provider] ?? 50;
    if (aPri !== bPri) return aPri - bPri;

    return a.totalCostUsd - b.totalCostUsd;
  });

  return eligible[0] ?? null;
}

/**
 * Selects a configured Model Route from the backend registry with controlled fallback.
 * Never fabricates or ranks unconfigured external models.
 */
export function selectModelRoute(
  routes: ModelRoute[],
  criteria: {
    verticalIds?: string[];
    taskTypes?: string[];
    complexity?: 'low' | 'medium' | 'high';
    requireTools?: boolean;
    preferLowCost?: boolean;
  },
): ModelRouteResolution {
  const configuredEnabled = routes.filter((r) => r.enabled && r.configured);
  if (configuredEnabled.length === 0) {
    return {
      selected: null,
      fallbackChain: [],
      reason: 'No configured & enabled model routes in Governance -> Model Router. Register and configure a real provider route first.',
    };
  }

  const scored = configuredEnabled
    .filter((r) => !criteria.requireTools || r.supportsTools)
    .map((route) => {
      let score = Math.max(0, 100 - route.priority);
      if (criteria.verticalIds && criteria.verticalIds.length > 0) {
        const matchesVertical = route.verticalIds.some((id) => criteria.verticalIds!.includes(id));
        if (matchesVertical) score += 40;
        else if (route.verticalIds.length === 0) score += 10; // wildcard route
      }
      if (criteria.taskTypes && criteria.taskTypes.length > 0) {
        const matchesTask = route.taskTypes.some((t) => criteria.taskTypes!.includes(t));
        if (matchesTask) score += 25;
      }
      if (criteria.complexity) {
        if (route.complexity === criteria.complexity) score += 20;
        else if (route.complexity === 'any') score += 8;
      }
      if (criteria.preferLowCost) {
        if (route.costTier === 'low') score += 15;
        else if (route.costTier === 'medium') score += 5;
      }
      return { route, score };
    })
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      selected: null,
      fallbackChain: [],
      reason: 'No configured model route satisfies the required tool support constraints.',
    };
  }

  const primary = scored[0].route;
  const fallbackChain: ModelRoute[] = [];
  const visited = new Set<string>([primary.id]);
  let nextId = primary.fallbackRouteId;
  while (nextId && !visited.has(nextId)) {
    const candidate = configuredEnabled.find((r) => r.id === nextId);
    if (!candidate) break;
    fallbackChain.push(candidate);
    visited.add(candidate.id);
    nextId = candidate.fallbackRouteId;
  }

  return {
    selected: primary,
    fallbackChain,
    reason: `Selected configured route "${primary.name}" (${primary.provider}/${primary.modelId}) matching complexity=${criteria.complexity ?? 'any'}.`,
  };
}

/**
 * Retrieves Central Brain Memory strictly respecting project scope and excluding invalidated records.
 * Guarantees zero cross-project memory contamination.
 */
export function retrieveScopedMemory(
  entries: MemoryEntry[],
  options: {
    projectId?: string;
    verticalIds?: string[];
    query?: string;
    canAccessProjectId: (projectId?: string) => boolean;
    limit?: number;
  },
): MemoryEntry[] {
  const tokens = (options.query ?? '')
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((t) => t.length >= 3);

  const visible = entries.filter((entry) => {
    if (entry.status === 'invalidated') return false;
    if (!options.canAccessProjectId(entry.projectId)) return false;
    // Strict project isolation: when working inside project P, include org-wide memory (no projectId)
    // and memory belonging to project P, NEVER memory from a different project Q.
    if (options.projectId && entry.projectId && entry.projectId !== options.projectId) {
      return false;
    }
    return true;
  });

  const scored = visible.map((entry) => {
    let score = entry.status === 'approved_decision' ? 25 : 10;
    if (options.projectId && entry.projectId === options.projectId) score += 20;
    if (options.verticalIds && entry.verticalId && options.verticalIds.includes(entry.verticalId)) {
      score += 18;
    }
    const haystack = `${entry.title} ${entry.content} ${entry.type}`.toLowerCase();
    for (const token of tokens) {
      if (haystack.includes(token)) score += 6;
    }
    score += Math.round(entry.confidence * 5);
    return { entry, score };
  });

  scored.sort((a, b) => b.score - a.score || b.entry.updatedAt.localeCompare(a.entry.updatedAt));
  return scored.slice(0, options.limit ?? 12).map((s) => s.entry);
}

/**
 * Assembles a concise, structured project context bundle without dumping full repository trees.
 */
export function buildProjectContext(params: {
  project: Project | null;
  repositories: Repository[];
  tasks: Task[];
  runs: AgentRun[];
  incidents: Incident[];
  documents: KnowledgeDocument[];
  memoryEntries: MemoryEntry[];
  policies: GovernancePolicy[];
  projectIndexes?: ProjectIntelligenceIndex[];
  canAccessProjectId: (projectId?: string) => boolean;
}): ProjectContextBundle {
  const {
    project,
    repositories,
    tasks,
    runs,
    incidents,
    documents,
    memoryEntries,
    policies,
    projectIndexes = [],
    canAccessProjectId,
  } = params;

  const scopedRepos = repositories.filter((r) =>
    project ? r.projectId === project.id : canAccessProjectId(r.projectId),
  );
  const scopedIndexes = projectIndexes.filter((idx) =>
    project ? idx.projectId === project.id : canAccessProjectId(idx.projectId),
  );
  const scopedTasks = tasks.filter((t) =>
    project ? t.projectId === project.id : canAccessProjectId(t.projectId),
  );
  const scopedRuns = runs.filter((r) =>
    project ? r.projectId === project.id : canAccessProjectId(r.projectId),
  );
  const scopedIncidents = incidents.filter((i) =>
    project ? i.projectId === project.id : canAccessProjectId(i.projectId),
  );
  const scopedDocs = documents.filter((d) =>
    project ? d.projectId === project.id : canAccessProjectId(d.projectId),
  );
  const scopedMemory = retrieveScopedMemory(memoryEntries, {
    projectId: project?.id,
    canAccessProjectId,
    limit: 20,
  });

  const techStackSet = new Set<string>();
  const openPullRequests: ProjectContextBundle['openPullRequests'] = [];
  for (const repo of scopedRepos) {
    if (repo.snapshot?.language) techStackSet.add(repo.snapshot.language);
    if (repo.snapshot?.pullRequests) {
      for (const pr of repo.snapshot.pullRequests) {
        if (pr.state === 'open') {
          openPullRequests.push({
            repoFullName: repo.fullName,
            number: pr.number,
            title: pr.title,
            author: pr.author,
            url: pr.url,
          });
        }
      }
    }
  }
  for (const idx of scopedIndexes) {
    for (const tech of idx.technologies) {
      techStackSet.add(tech.name);
    }
  }

  const intelligenceSummary: ProjectContextBundle['intelligenceSummary'] =
    scopedIndexes.length > 0
      ? {
          indexedRepositories: scopedIndexes.length,
          totalFilesIndexed: scopedIndexes.reduce((s, i) => s + i.filesIndexed, 0),
          totalApiEndpoints: scopedIndexes.reduce((s, i) => s + i.apiCatalog.length, 0),
          totalDatabaseSchemas: scopedIndexes.reduce((s, i) => s + i.databaseCatalog.length, 0),
          totalTestSuites: scopedIndexes.reduce((s, i) => s + i.testCatalog.length, 0),
          architectureNodes: Array.from(
            new Set(scopedIndexes.flatMap((i) => i.architecture.nodes.map((n) => n.name))),
          ).slice(0, 12),
          provenance: scopedIndexes.map((i) => ({
            repositoryFullName: i.repositoryFullName,
            branch: i.branch,
            commitSha: i.commitSha.slice(0, 12),
            indexedAt: i.indexedAt,
            status: i.status,
          })),
        }
      : undefined;

  return {
    project: project
      ? {
          id: project.id,
          key: project.key,
          name: project.name,
          description: project.description,
          environment: project.environment,
          status: project.status,
        }
      : null,
    repositories: scopedRepos.map((r) => ({
      id: r.id,
      fullName: r.fullName,
      defaultBranch: r.defaultBranch,
      language: r.snapshot?.language ?? null,
      syncStatus: r.syncStatus,
      indexStatus: r.indexStatus,
      indexedCommitSha: r.indexedCommitSha,
    })),
    techStack: Array.from(techStackSet),
    intelligenceSummary,
    activeTasks: scopedTasks
      .filter((t) => t.status !== 'done')
      .slice(0, 10)
      .map((t) => ({ id: t.id, key: t.key, title: t.title, status: t.status, priority: t.priority, verticalId: t.verticalId })),
    openPullRequests: openPullRequests.slice(0, 10),
    recentRuns: scopedRuns.slice(0, 8).map((r) => ({
      id: r.id,
      provider: r.provider,
      status: r.status,
      summary: r.summary,
      costUsd: r.costUsd,
    })),
    activeIncidents: scopedIncidents
      .filter((i) => i.status !== 'resolved')
      .slice(0, 6)
      .map((i) => ({ id: i.id, title: i.title, severity: i.severity, status: i.status })),
    adrs: scopedDocs
      .filter((d) => d.category === 'adr')
      .slice(0, 8)
      .map((d) => ({ id: d.id, title: d.title, updatedAt: d.updatedAt })),
    technicalDebt: scopedMemory
      .filter((m) => m.type === 'technical_debt')
      .slice(0, 6)
      .map((m) => ({ id: m.id, title: m.title, content: m.content })),
    securityConstraints: policies
      .filter((p) => p.enforcement === 'enforce')
      .map((p) => `${p.name}: ${p.description}`),
    recentDecisions: scopedMemory
      .filter((m) => m.type === 'engineering_decision' || m.status === 'approved_decision')
      .slice(0, 8)
      .map((m) => ({ id: m.id, title: m.title, version: m.version, status: m.status, updatedAt: m.updatedAt })),
    scopedMemoryCount: scopedMemory.length,
  };
}

/**
 * Checks whether any active monthly budget limit has been exceeded for the org or project.
 */
export function checkBudgetAllowance(
  budgets: BudgetLimit[],
  projectId?: string,
  agentId?: string,
): { allowed: boolean; exceededBudget?: BudgetLimit } {
  for (const budget of budgets) {
    const matches =
      budget.scope === 'organization' ||
      (budget.scope === 'project' && projectId && budget.scopeId === projectId) ||
      (budget.scope === 'agent' && agentId && budget.scopeId === agentId);
    if (matches && (budget.status === 'exceeded' || budget.spentUsd >= budget.monthlyLimitUsd)) {
      return { allowed: false, exceededBudget: budget };
    }
  }
  return { allowed: true };
}

/**
 * Enforces the Phase 8 completion rule:
 * A plan CANNOT be marked completed without verifiable evidence AND approved human gates.
 */
export function canCompletePlan(
  plan: OrchestrationPlan,
  approvals: Approval[],
): { ok: boolean; reason?: string } {
  if (plan.securityPolicyGate.required) {
    const approval = approvals.find((a) => a.id === plan.securityPolicyGate.approvalId);
    if (!approval || approval.status !== 'approved') {
      return {
        ok: false,
        reason: `System 3 human approval (${approval?.status ?? 'missing'}) is required before completion.`,
      };
    }
  }

  const allEvidence: EvidenceReference[] = [
    ...plan.evidence,
    ...plan.steps.flatMap((s) => s.evidence),
  ];
  if (allEvidence.length === 0) {
    return {
      ok: false,
      reason: 'Completion blocked: attach at least one verifiable evidence reference (test run, PR, CI workflow, commit, or security scan).',
    };
  }

  return { ok: true };
}

/**
 * Builds an explicit OrchestrationPlan with ordered steps, real dependencies,
 * auto-selected agents, and a structured 12-step BrainEvent timeline.
 */
export function buildOrchestrationPlan(params: {
  sessionId: string;
  project: Project | null;
  prompt: string;
  classification: BrainClassification;
  verticals: EngineeringVertical[];
  agents: Agent[];
  memoriesUsed: MemoryEntry[];
  modelResolution: ModelRouteResolution;
  createdBy: string;
  approvalId?: string;
}): { plan: OrchestrationPlan; events: BrainEvent[] } {
  const {
    sessionId,
    project,
    prompt,
    classification,
    verticals,
    agents,
    memoriesUsed,
    modelResolution,
    createdBy,
    approvalId,
  } = params;

  const ts = nowIso();
  const planId = `pln-${randomUUID().slice(0, 8)}`;

  // Order verticals logically: Architecture -> Security -> Data/Backend/Frontend/DevOps -> Review -> QA -> Docs/Release
  const phaseOrder: Record<string, number> = {
    'v01-architecture': 1,
    'v10-product-ux': 2,
    'v04-security': 3,
    'v06-database': 4,
    'v02-backend': 5,
    'v03-frontend': 6,
    'v08-ai-agents': 7,
    'v05-devops': 8,
    'v09-code-review': 9,
    'v07-qa': 10,
    'v11-documentation': 11,
    'v12-release': 12,
  };

  const orderedVerticalIds = [...classification.involvedVerticalIds].sort(
    (a, b) => (phaseOrder[a] ?? 50) - (phaseOrder[b] ?? 50),
  );

  const steps: OrchestrationStep[] = [];

  orderedVerticalIds.forEach((verticalId, idx) => {
    const vertical = verticals.find((v) => v.id === verticalId);
    const agent = selectBestAgentForVertical(verticalId, agents, project?.id);
    const stepId = `stp-${randomUUID().slice(0, 6)}`;
    const isSecurityGateStep = verticalId === 'v04-security' && classification.risk.requiresHumanApproval;

    steps.push({
      id: stepId,
      order: idx + 1,
      title: vertical
        ? `${vertical.code} ${vertical.name}: ${describeStepForVertical(vertical.id, prompt)}`
        : `Execute vertical ${verticalId}`,
      verticalId,
      assignedAgentId: agent?.id,
      dependsOnStepIds: [],
      priority: classification.risk.riskLevel === 'critical' ? 'critical' : classification.risk.riskLevel === 'high' ? 'high' : 'medium',
      riskLevel: classification.risk.riskLevel,
      executionMode: classification.mode,
      status: 'pending',
      approvalId: isSecurityGateStep ? approvalId : undefined,
      retryCount: 0,
      maxRetries: 2,
      evidence: [],
      outputSummary: agent
        ? `Auto-assigned to ${agent.name} (${agent.provider}, adapter=${agent.adapterStatus})`
        : 'No connected agent registered for this vertical yet (register OpenHands or MCP agent to auto-dispatch)',
    });
  });

  // Wire genuine parallelizable DAG lanes (Lane 0: Arch/UX/Sec -> Lane 1: Backend/DB/Frontend/DevOps -> Lane 2: QA/Review -> Lane 3: Docs/Release)
  wireParallelDagDependencies(steps, classification.risk.requiresHumanApproval);

  const stage: BrainWorkflowStage = classification.risk.requiresHumanApproval ? 'approval' : 'planning';

  const plan: OrchestrationPlan = {
    id: planId,
    sessionId,
    projectId: project?.id,
    title: prompt.trim().slice(0, 96) + (prompt.trim().length > 96 ? '...' : ''),
    objective: prompt.trim(),
    mode: classification.mode,
    riskLevel: classification.risk.riskLevel,
    stage,
    deliveryState: 'in_progress',
    paused: false,
    involvedVerticalIds: orderedVerticalIds,
    securityPolicyGate: {
      required: classification.risk.requiresHumanApproval,
      blocked: classification.risk.requiresHumanApproval,
      reason: classification.risk.reasons.join('; ') || undefined,
      approvalId,
    },
    steps,
    artifacts: [],
    evidence: [],
    modelRouteUsed: modelResolution.selected
      ? {
          routeId: modelResolution.selected.id,
          name: modelResolution.selected.name,
          provider: modelResolution.selected.provider,
          modelId: modelResolution.selected.modelId,
        }
      : undefined,
    estimatedCostUsd: 0,
    actualCostUsd: 0,
    createdBy,
    createdAt: ts,
    updatedAt: ts,
  };

  const verticalNames = orderedVerticalIds
    .map((id) => {
      const v = verticals.find((item) => item.id === id);
      return v ? `${v.code} ${v.name}` : id;
    })
    .join(', ');

  const assignedAgentsCount = steps.filter((s) => Boolean(s.assignedAgentId)).length;

  // Explicit structured 12-step Brain workflow timeline
  const events: BrainEvent[] = [
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 1,
      stage: 'planning',
      status: 'completed',
      title: '1. Request received & parsed',
      detail: `Captured engineering request (${classification.complexity} complexity, ${classification.taskTypes.join(', ')}).`,
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 2,
      stage: 'planning',
      status: project ? 'completed' : 'warning',
      title: '2. Project identification',
      detail: project
        ? `Scoped to project ${project.key} (${project.name} · ${project.environment}).`
        : 'No project matched automatically — operating in workspace-wide context until a project is selected.',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 3,
      stage: 'planning',
      status: 'completed',
      title: '3. Central Memory retrieval',
      detail: `Retrieved ${memoriesUsed.length} RBAC-scoped memory entr${memoriesUsed.length === 1 ? 'y' : 'ies'} with zero cross-project leakage.`,
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 4,
      stage: 'planning',
      status: 'completed',
      title: '4. Verticals selected',
      detail: `Assigned ${orderedVerticalIds.length} vertical(s): ${verticalNames}.`,
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 5,
      stage: 'planning',
      status: classification.risk.requiresHumanApproval ? 'blocked' : 'completed',
      title: '5. Operational plan & risk assessment',
      detail: `Mode=${formatModeLabel(classification.mode)} · Risk=${classification.risk.riskLevel.toUpperCase()} · ${steps.length} dependency-ordered step(s).`,
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 6,
      stage: 'approval',
      status: classification.risk.requiresHumanApproval ? 'blocked' : 'completed',
      title: '6. Security & approval verification',
      detail: classification.risk.requiresHumanApproval
        ? `V04 Security Policy Gate blocked automatic execution: ${classification.risk.reasons.join('; ')}. Human approval required (agents cannot self-approve).`
        : 'Low/medium risk verified against active governance policies; no mandatory human gate triggered.',
      verticalId: 'v04-security',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 7,
      stage: 'execution',
      status: classification.risk.requiresHumanApproval ? 'blocked' : assignedAgentsCount > 0 ? 'active' : 'warning',
      title: '7. Agent delegation & model routing',
      detail:
        `${assignedAgentsCount}/${steps.length} step(s) matched to registered agents. ` +
        (modelResolution.selected
          ? `Model route: ${modelResolution.selected.name} (${modelResolution.selected.provider}/${modelResolution.selected.modelId}).`
          : 'No configured model route yet (configure in Governance -> Model Router).'),
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 8,
      stage: 'execution',
      status: classification.risk.requiresHumanApproval ? 'blocked' : 'active',
      title: '8. Execution monitoring',
      detail: classification.risk.requiresHumanApproval
        ? 'Execution paused awaiting human approval decision.'
        : 'Ready for authorized execution via OpenHands / MCP runtime or manual engineering execution.',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 9,
      stage: 'review',
      status: 'active',
      title: '9. Results & evidence collection',
      detail: 'Awaiting verifiable outputs (test run, PR, CI workflow, commit, or security scan).',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 10,
      stage: 'review',
      status: 'active',
      title: '10. Verification & review gate',
      detail: 'Completion strictly blocked until evidence is verified and attached.',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 11,
      stage: 'completion',
      status: 'active',
      title: '11. Central Memory update',
      detail: 'Engineering decisions and outcomes will be recorded in Central Memory upon verified completion.',
    },
    {
      id: `bev-${randomUUID().slice(0, 6)}`,
      timestamp: ts,
      stepNumber: 12,
      stage: 'completion',
      status: 'active',
      title: '12. Structured operational summary',
      detail: 'Final evidence-backed completion report pending execution and verification.',
    },
  ];

  return { plan, events };
}

function describeStepForVertical(verticalId: string, prompt: string): string {
  const short = prompt.trim().slice(0, 68);
  switch (verticalId) {
    case 'v01-architecture':
      return `Validate contracts, system boundaries & ADR impact for "${short}"`;
    case 'v02-backend':
      return `Design & implement server/BFF API logic for "${short}"`;
    case 'v03-frontend':
      return `Implement responsive UI & state workflows for "${short}"`;
    case 'v04-security':
      return `Audit RBAC, secrets, policies & high-risk gate for "${short}"`;
    case 'v05-devops':
      return `Verify CI/CD pipeline, build & deployment rollout for "${short}"`;
    case 'v06-database':
      return `Validate schema integrity & reversible migration safety for "${short}"`;
    case 'v07-qa':
      return `Run unit/API/E2E verification & attach test evidence`;
    case 'v08-ai-agents':
      return `Coordinate configured agent adapters & model routing`;
    case 'v09-code-review':
      return `Review diffs, typing, maintainability & technical debt`;
    case 'v10-product-ux':
      return `Validate operator workflow ergonomics & state clarity`;
    case 'v11-documentation':
      return `Update ADRs, runbooks & Central Brain Memory provenance`;
    case 'v12-release':
      return `Verify release readiness, incidents & rollback controls`;
    default:
      return `Execute domain checklist for "${short}"`;
  }
}

export function formatModeLabel(mode: OrchestrationMode): string {
  if (mode === 'system1_direct') return 'System 1 · Direct Execution';
  if (mode === 'system2_coordinated') return 'System 2 · Coordinated Execution';
  return 'System 3 · Supervised Execution';
}
