import type {
  Agent,
  BudgetLimit,
  ContextPackage,
  EngineeringVertical,
  GovernancePolicy,
  MemoryEntry,
  OrchestrationPlan,
  OrchestrationStep,
  Project,
  ProjectIntelligenceIndex,
  Repository,
  SchedulerConfig,
} from '../../shared/commandCenter';
import { checkBudgetAllowance, selectBestAgentForVertical } from '../brain/engine';

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  maxConcurrentAgents: 3,
  defaultTimeoutMs: 120_000,
  maxRetries: 2,
  backoffBaseMs: 2_000,
};

/**
 * Assigns each vertical to its true parallel execution lane:
 * - Lane 0: Architecture (V01), Product/UX (V10), Security Policy Gate (V04)
 * - Lane 1 (parallelizable): Database (V06), Backend (V02), Frontend (V03), AI/Agents (V08), DevOps (V05)
 * - Lane 2 (parallelizable): Code Review (V09), QA (V07)
 * - Lane 3: Documentation (V11), Release (V12)
 */
export function getVerticalExecutionLane(verticalId: string): number {
  if (verticalId === 'v01-architecture' || verticalId === 'v10-product-ux' || verticalId === 'v04-security') {
    return 0;
  }
  if (
    verticalId === 'v06-database' ||
    verticalId === 'v02-backend' ||
    verticalId === 'v03-frontend' ||
    verticalId === 'v08-ai-agents' ||
    verticalId === 'v05-devops'
  ) {
    return 1;
  }
  if (verticalId === 'v09-code-review' || verticalId === 'v07-qa') {
    return 2;
  }
  return 3;
}

/**
 * Re-links step dependencies into a genuine parallelizable DAG:
 * steps within the same lane run concurrently and depend only on completed steps
 * from the immediately preceding populated lane.
 */
export function wireParallelDagDependencies(
  steps: OrchestrationStep[],
  requiresHumanApproval: boolean,
): OrchestrationStep[] {
  const lanes = new Map<number, OrchestrationStep[]>();
  for (const step of steps) {
    const lane = getVerticalExecutionLane(step.verticalId);
    step.lane = lane;
    const list = lanes.get(lane) ?? [];
    list.push(step);
    lanes.set(lane, list);
  }

  const sortedLaneNumbers = [...lanes.keys()].sort((a, b) => a - b);
  let prevLaneStepIds: string[] = [];

  for (let i = 0; i < sortedLaneNumbers.length; i += 1) {
    const laneSteps = lanes.get(sortedLaneNumbers[i]) ?? [];
    for (const step of laneSteps) {
      step.dependsOnStepIds = [...prevLaneStepIds];
      if (requiresHumanApproval) {
        const isSecurity = step.verticalId === 'v04-security';
        step.status = isSecurity ? 'awaiting_approval' : 'blocked';
      } else {
        step.status = prevLaneStepIds.length === 0 ? 'ready' : 'pending';
      }
    }
    prevLaneStepIds = laneSteps.map((s) => s.id);
  }

  return steps;
}

/**
 * Builds a structured, minimal, domain-scoped ContextPackage for a single execution step.
 * Never dumps raw full chat history or unrelated project memories.
 */
export function buildStepContextPackage(params: {
  plan: OrchestrationPlan;
  step: OrchestrationStep;
  vertical?: EngineeringVertical;
  project: Project | null;
  repositories: Repository[];
  indexes: ProjectIntelligenceIndex[];
  memories: MemoryEntry[];
  policies: GovernancePolicy[];
}): ContextPackage {
  const { plan, step, vertical, project, repositories, indexes, memories, policies } = params;
  const projectSummary = project
    ? `${project.key} (${project.name}) · env=${project.environment} · ${project.description || 'Active project'}`
    : 'Workspace-wide scope (no specific project attached)';

  const primaryIndex = indexes[0];
  const repoContext =
    repositories.length > 0
      ? repositories
          .slice(0, 3)
          .map((r) => `${r.fullName} (branch=${r.defaultBranch}${r.indexedCommitSha ? `, commit=${r.indexedCommitSha.slice(0, 10)}` : ''})`)
          .join('; ')
      : 'No repository attached yet';

  // Pick architecture nodes competent for this step's vertical
  const relevantNodes = indexes
    .flatMap((idx) => idx.architecture.nodes)
    .filter((n) => n.competentVerticalIds.includes(step.verticalId))
    .slice(0, 6);

  const relevantFiles = Array.from(
    new Set(
      relevantNodes.flatMap((n) => n.mainFiles).concat(
        indexes
          .flatMap((idx) => idx.files)
          .filter((f) => {
            if (step.verticalId === 'v04-security') return /security|auth|rbac|policy/i.test(f.path);
            if (step.verticalId === 'v06-database') return f.kind === 'schema' || /store|db|schema|migrat/i.test(f.path);
            if (step.verticalId === 'v07-qa') return f.kind === 'test';
            if (step.verticalId === 'v03-frontend') return f.language === 'tsx' || f.path.includes('renderer');
            if (step.verticalId === 'v02-backend') return f.path.includes('server/') || f.path.includes('api');
            return false;
          })
          .slice(0, 8)
          .map((f) => f.path),
      ),
    ),
  ).slice(0, 12);

  const depTitles = step.dependsOnStepIds
    .map((id) => plan.steps.find((s) => s.id === id))
    .filter((s): s is OrchestrationStep => Boolean(s))
    .map((s) => `${s.title} (${s.status})`);

  const approvedDecisions = memories
    .filter((m) => m.status === 'approved_decision' || m.type === 'engineering_decision')
    .slice(0, 5)
    .map((m) => `[v${m.version}] ${m.title}: ${m.content.slice(0, 140)}`);

  const constraints = [
    ...(vertical?.escalationRules ?? []).slice(0, 3),
    vertical ? `Max concurrent runs for ${vertical.code}: ${vertical.operationalLimits.maxConcurrentRuns}` : '',
    vertical ? `Max cost per run: $${vertical.operationalLimits.maxCostPerRunUsd}` : '',
  ].filter(Boolean);

  const securityPolicy = policies
    .filter((p) => p.enforcement === 'enforce')
    .map((p) => `${p.name}: ${p.description}`);

  return {
    stepId: step.id,
    verticalId: step.verticalId,
    projectSummary,
    repositoryContext: repoContext,
    taskSpec: `${step.title}\nObjective: ${plan.objective}`,
    relevantArchitectureNodes: relevantNodes.map((n) => `${n.name} (${n.kind})`),
    relevantFiles,
    dependencies: depTitles,
    approvedDecisions,
    constraints,
    securityPolicy,
    expectedOutput: vertical?.completionCriteria.join('; ') || 'Verifiable diff, test evidence, and completion summary.',
    indexedCommitSha: primaryIndex?.commitSha.slice(0, 12),
    generatedAt: new Date().toISOString(),
  };
}

export interface ScheduleDecision {
  eligibleSteps: Array<{ step: OrchestrationStep; agent: Agent | null; reason: string }>;
  skipped: Array<{ stepId: string; reason: string }>;
  activeCount: number;
  capacityRemaining: number;
}

/**
 * Evaluates a plan's DAG and selects up to `maxConcurrentAgents` ready steps
 * whose dependencies are ALL completed, checking agent availability, permissions, and budget.
 */
export function selectReadyStepsToSchedule(params: {
  plan: OrchestrationPlan;
  allPlans: OrchestrationPlan[];
  agents: Agent[];
  budgets: BudgetLimit[];
  config: SchedulerConfig;
  repositoryId?: string;
}): ScheduleDecision {
  const { plan, allPlans, agents, budgets, config, repositoryId } = params;

  const currentlyRunningAcrossWorkspace = allPlans
    .flatMap((p) => p.steps)
    .filter((s) => s.status === 'running' || s.status === 'assigned').length;

  const capacityRemaining = Math.max(0, config.maxConcurrentAgents - currentlyRunningAcrossWorkspace);
  const eligibleSteps: ScheduleDecision['eligibleSteps'] = [];
  const skipped: ScheduleDecision['skipped'] = [];

  if (plan.paused) {
    return {
      eligibleSteps: [],
      skipped: [{ stepId: '*', reason: 'Plan execution is paused by operator' }],
      activeCount: currentlyRunningAcrossWorkspace,
      capacityRemaining,
    };
  }

  const budgetCheck = checkBudgetAllowance(budgets, plan.projectId);
  if (!budgetCheck.allowed) {
    return {
      eligibleSteps: [],
      skipped: [{ stepId: '*', reason: `Budget "${budgetCheck.exceededBudget?.scopeName}" exceeded` }],
      activeCount: currentlyRunningAcrossWorkspace,
      capacityRemaining: 0,
    };
  }

  // Promote pending steps whose dependencies are all completed -> ready
  const stepById = new Map(plan.steps.map((s) => [s.id, s]));
  for (const step of plan.steps) {
    if (step.status === 'pending') {
      const depsComplete = step.dependsOnStepIds.every((depId) => stepById.get(depId)?.status === 'completed');
      if (depsComplete) {
        step.status = 'ready';
      }
    }
  }

  const readySteps = plan.steps.filter((s) => s.status === 'ready');
  const claimedAgentIds = new Set<string>();

  for (const step of readySteps) {
    if (eligibleSteps.length >= capacityRemaining) {
      skipped.push({
        stepId: step.id,
        reason: `Concurrency limit reached (maxConcurrentAgents=${config.maxConcurrentAgents})`,
      });
      continue;
    }

    const availablePool = agents.filter((a) => !claimedAgentIds.has(a.id));
    const agent =
      (step.assignedAgentId ? availablePool.find((a) => a.id === step.assignedAgentId) : null) ??
      selectBestAgentForVertical(step.verticalId, availablePool, plan.projectId, repositoryId);

    if (agent) {
      const agentBudget = checkBudgetAllowance(budgets, plan.projectId, agent.id);
      if (!agentBudget.allowed) {
        skipped.push({ stepId: step.id, reason: `Agent ${agent.name} budget exhausted` });
        continue;
      }
      claimedAgentIds.add(agent.id);
      eligibleSteps.push({
        step,
        agent,
        reason: `Assigned to ${agent.name} (${agent.provider}, adapter=${agent.adapterStatus})`,
      });
    } else {
      eligibleSteps.push({
        step,
        agent: null,
        reason: 'No connected agent available for this vertical — authorized for supervised/manual execution in isolated workspace',
      });
    }
  }

  return {
    eligibleSteps,
    skipped,
    activeCount: currentlyRunningAcrossWorkspace,
    capacityRemaining,
  };
}
