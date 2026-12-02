import { randomUUID } from 'node:crypto';
import type {
  AgentSkill,
  BrainResponsibility,
  BudgetLimit,
  CapabilityRegistryEntry,
  GovernancePolicy,
  PolicyEvaluationResult,
  PolicyVerdict,
  RiskLevel,
  TelemetrySpan,
} from '../../shared/commandCenter';

function nowIso(): string {
  return new Date().toISOString();
}

export interface GovernancePolicyInput {
  actorType: 'human' | 'brain' | 'model' | 'agent' | 'continuous_engineering';
  responsibility: BrainResponsibility;
  riskLevel: RiskLevel;
  actionType: string;
  destructive: boolean;
  budgetLimitUsd: number;
  requestedTools: string[];
  requestedSkillSlugs?: string[];
  projectId?: string;
}

/**
 * Server-side OPA-compatible Decision & Policy Authority.
 * Models reason and propose; this Policy Engine enforces rules, budgets, tool allowlists,
 * skill trust boundaries, and human approval requirements independently of any LLM.
 */
export function evaluateGovernanceProposal(
  input: GovernancePolicyInput,
  context: {
    policies: GovernancePolicy[];
    budgets: BudgetLimit[];
    capabilities: CapabilityRegistryEntry[];
    skills: AgentSkill[];
  },
): PolicyEvaluationResult {
  const matchedRules: string[] = [];
  const reasons: string[] = [];
  let verdict: PolicyVerdict = 'allow';
  let requiresHumanApproval = false;

  const escalate = (next: PolicyVerdict): void => {
    if (next === 'deny') {
      verdict = 'deny';
    } else if (next === 'require_approval' && verdict !== 'deny') {
      verdict = 'require_approval';
      requiresHumanApproval = true;
    }
  };

  // Rule 1: Models and agents NEVER hold direct administrative authority over destructive operations
  if (input.destructive && (input.actorType === 'model' || input.actorType === 'agent')) {
    matchedRules.push('OPA-AUTCIR-001:model_no_direct_destructive_authority');
    reasons.push('Models/agents cannot execute destructive operations directly; requires sandbox isolation and explicit human authorization.');
    escalate('require_approval');
  } else if (input.destructive) {
    matchedRules.push('OPA-AUTCIR-002:destructive_requires_human_gate');
    reasons.push('Destructive action requires explicit human approval and rollback evidence.');
    escalate('require_approval');
  }

  // Rule 2: Verify requested skills are approved and never quarantined (prompt-injection protection)
  for (const slug of input.requestedSkillSlugs ?? []) {
    const skill = context.skills.find((s) => s.slug === slug);
    if (!skill) {
      matchedRules.push('OPA-AUTCIR-003:unknown_skill_blocked');
      reasons.push(`Skill "${slug}" is not registered in the AutCir Skills Catalog.`);
      escalate('deny');
    } else if (skill.trustStatus === 'quarantined' || !skill.injectionScan.safe) {
      matchedRules.push('OPA-AUTCIR-004:quarantined_skill_blocked');
      reasons.push(`Skill "${slug}" is quarantined or failed prompt-injection inspection.`);
      escalate('deny');
    } else if (skill.trustStatus !== 'approved') {
      matchedRules.push('OPA-AUTCIR-005:unapproved_skill_gate');
      reasons.push(`Skill "${slug}" is "${skill.trustStatus}" and must be approved before execution.`);
      escalate('require_approval');
    }
  }

  // Rule 3: Server-side Capability & Tool allowlist check (never trust model-read tool descriptions)
  const allTools = context.capabilities.flatMap((cap) =>
    cap.tools.map((tool) => ({ cap, tool })),
  );
  for (const toolName of input.requestedTools) {
    const found = allTools.find((entry) => entry.tool.name === toolName);
    if (!found) {
      // Allow internal governor/policy/review pseudo-tools registered in built-in skills
      const inApprovedSkill = context.skills.some(
        (s) => s.trustStatus === 'approved' && s.allowedTools.includes(toolName),
      );
      if (!inApprovedSkill) {
        matchedRules.push('OPA-AUTCIR-006:unregistered_tool_denied');
        reasons.push(`Tool "${toolName}" is not registered in the AutCir Capability Registry.`);
        escalate('deny');
      }
      continue;
    }

    if (found.cap.status === 'quarantined') {
      matchedRules.push('OPA-AUTCIR-007:quarantined_provider_denied');
      reasons.push(`Provider "${found.cap.providerName}" is quarantined and blocked by policy.`);
      escalate('deny');
    }
    if (!found.tool.allowedByPolicy || !found.tool.descriptionSafe) {
      matchedRules.push('OPA-AUTCIR-008:tool_policy_denied');
      reasons.push(`Tool "${toolName}" (${found.tool.sideEffects}) is explicitly denied by Policy Engine.`);
      escalate('deny');
    }
    if (
      input.projectId &&
      !found.cap.allowedProjects.includes('*') &&
      !found.cap.allowedProjects.includes(input.projectId)
    ) {
      matchedRules.push('OPA-AUTCIR-009:tool_project_scope_denied');
      reasons.push(`Provider "${found.cap.providerName}" is not allowlisted for project ${input.projectId}.`);
      escalate('deny');
    }
    if (found.tool.requiresApproval || found.tool.sideEffects === 'destructive' || found.tool.sideEffects === 'write_infra') {
      matchedRules.push('OPA-AUTCIR-010:privileged_tool_requires_approval');
      reasons.push(`Tool "${toolName}" (${found.tool.sideEffects}, risk=${found.tool.riskLevel}) requires human approval.`);
      escalate('require_approval');
    }
  }

  // Rule 4: Risk threshold & active workspace GovernancePolicies
  const hasApprovalPolicy = context.policies.some((p) => p.enforcement === 'enforce');
  if (input.riskLevel === 'high' || input.riskLevel === 'critical') {
    matchedRules.push('OPA-AUTCIR-011:high_risk_human_gate');
    reasons.push(`Risk level "${input.riskLevel}" requires explicit human approval before execution.`);
    escalate('require_approval');
  } else if (hasApprovalPolicy && input.responsibility === 'COMMAND' && input.actorType === 'model') {
    matchedRules.push('OPA-AUTCIR-012:model_command_supervision');
    reasons.push('Model-proposed COMMAND decision requires Governor / human authorization.');
    escalate('require_approval');
  }

  // Rule 5: Budget limit check against active workspace/project budgets
  for (const budget of context.budgets) {
    const scopeMatches =
      budget.scope === 'organization' ||
      (budget.scope === 'project' && input.projectId && budget.scopeId === input.projectId);
    if (!scopeMatches) continue;
    const projected = budget.spentUsd + Math.max(0, input.budgetLimitUsd);
    if (projected > budget.monthlyLimitUsd) {
      matchedRules.push('OPA-AUTCIR-013:budget_hard_stop_denied');
      reasons.push(
        `Projected spend ($${projected.toFixed(2)}) exceeds monthly budget "${budget.scopeName}" ($${budget.monthlyLimitUsd.toFixed(2)}).`,
      );
      escalate('deny');
    } else if (projected > budget.monthlyLimitUsd * (budget.alertThresholdPct / 100)) {
      matchedRules.push('OPA-AUTCIR-014:budget_threshold_approval');
      reasons.push(
        `Projected spend ($${projected.toFixed(2)}) crosses ${budget.alertThresholdPct}% threshold of "${budget.scopeName}".`,
      );
      escalate('require_approval');
    }
  }

  if (matchedRules.length === 0) {
    matchedRules.push('OPA-AUTCIR-000:compliant_default_allow');
    reasons.push('Proposal satisfies all active policy, budget, skill-trust, and tool-scope rules.');
  }

  return {
    verdict,
    matchedRules,
    reasons,
    requiresHumanApproval,
    selfApprovalBlocked: true,
    opaInput: {
      actorType: input.actorType,
      responsibility: input.responsibility,
      riskLevel: input.riskLevel,
      actionType: input.actionType,
      destructive: input.destructive,
      budgetLimitUsd: input.budgetLimitUsd,
      requestedTools: input.requestedTools,
      projectId: input.projectId,
    },
    evaluatedAt: nowIso(),
  };
}

export function createTelemetrySpan(input: {
  traceId?: string;
  parentSpanId?: string;
  name: string;
  component: TelemetrySpan['component'];
  status: TelemetrySpan['status'];
  startedAtMs: number;
  attributes?: Record<string, string | number | boolean>;
}): TelemetrySpan {
  const endedAtMs = Date.now();
  return {
    traceId: input.traceId ?? randomUUID().replace(/-/g, ''),
    spanId: randomUUID().replace(/-/g, '').slice(0, 16),
    parentSpanId: input.parentSpanId,
    name: input.name,
    component: input.component,
    status: input.status,
    durationMs: Math.max(0, endedAtMs - input.startedAtMs),
    attributes: input.attributes ?? {},
    startedAt: new Date(input.startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
  };
}
