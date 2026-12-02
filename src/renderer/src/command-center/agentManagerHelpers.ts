import type {
  Approval,
  ClosedLoopWorkflow,
  EngineeringVertical,
  HerdrCliProfile,
  HerdrSession,
  OrchestrationPlan,
  OrchestrationStep,
  PortfolioSignal,
  Repository,
} from '../../../shared/commandCenter';

export type StatusTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

export interface WorkspaceMissionItem {
  id: string;
  kind: 'workflow' | 'plan';
  title: string;
  status: string;
  subtitle: string;
  timestamp: string;
  repositoryId?: string;
}

export interface WorkspaceGroup {
  id: string;
  name: string;
  repositoryId?: string;
  provider?: string;
  missions: WorkspaceMissionItem[];
}

export interface InboxSummary {
  attentionCount: number;
  awaitingWorkflows: ClosedLoopWorkflow[];
  pendingApprovals: Approval[];
  recentSignals: PortfolioSignal[];
}

export interface SlashWorkflowItem {
  command: string;
  title: string;
  description: string;
  mode: 'planning' | 'fast' | 'action';
  actionId?: 'spawn_squad' | 'probe' | 'mandate';
  verticalId?: string;
  templatePrompt?: string;
}

export interface MentionItem {
  id: string;
  kind: 'vertical' | 'cli' | 'repo';
  token: string;
  label: string;
  meta: string;
}

export interface ComposerTrigger {
  kind: '@' | '/';
  query: string;
  startIndex: number;
}

export interface ExecutionLaneGroup {
  lane: number;
  steps: OrchestrationStep[];
}

export interface ArtifactComment {
  id: string;
  targetKey: string;
  targetLabel: string;
  author: string;
  body: string;
  createdAt: string;
  sentToAgent: boolean;
}

export interface PlanArtifactSection {
  key: string;
  heading: string;
  badge?: string;
  lines: string[];
}

export const SLASH_WORKFLOWS: SlashWorkflowItem[] = [
  {
    command: '/plan',
    title: 'Multi-Vertical Rollout Plan',
    description: 'Decompose a feature across Central Brain DAG and dispatch parallel Herdr CLIs',
    mode: 'planning',
    templatePrompt:
      'Design and implement an end-to-end feature across backend API, frontend UI, database migration, and automated regression tests.',
  },
  {
    command: '/squad',
    title: 'Launch 3-Agent Parallel Squad',
    description: 'Spawn V02 Backend, V03 Frontend, and V04 Security side-by-side on Herdr CLIs',
    mode: 'action',
    actionId: 'spawn_squad',
  },
  {
    command: '/security-audit',
    title: 'Security, RBAC & SBOM Audit',
    description: 'Route V04 Security to verify auth guards, secret hygiene, and CycloneDX SBOM findings',
    mode: 'planning',
    verticalId: 'v04-security',
    templatePrompt:
      'Audit authentication middleware, RBAC enforcement across all /api/v1 endpoints, secret redaction, and CycloneDX SBOM vulnerabilities.',
  },
  {
    command: '/ci-triage',
    title: 'CI/CD Pipeline Triage',
    description: 'Diagnose flaky builds, failing tests, and deployment bottlenecks with V05 DevOps',
    mode: 'planning',
    verticalId: 'v05-devops',
    templatePrompt:
      'Inspect failing CI checks, dependency drift, and build pipeline latency, then produce a verified remediation plan.',
  },
  {
    command: '/release-check',
    title: 'Release Readiness & Rollback Gate',
    description: 'Run V12 Release verification checklist, smoke checks, and rollback validation',
    mode: 'planning',
    verticalId: 'v12-release',
    templatePrompt:
      'Verify release readiness across unit tests, production bundle integrity, SBOM compliance, and zero-downtime rollback strategy.',
  },
  {
    command: '/probe',
    title: 'Live 9-Service Capability Probe',
    description: 'Check vLLM/SGLang, OSV-Scanner, Trivy, OTLP, Herdr, EROS, GitHub, and OpenHands',
    mode: 'action',
    actionId: 'probe',
  },
  {
    command: '/mandate',
    title: 'Assign Permanent Repo Mandate',
    description: 'Configure continuous Governor monitoring and closed-loop execution for a repository',
    mode: 'action',
    actionId: 'mandate',
  },
];

export function toneForStatus(status: string): StatusTone {
  if (
    [
      'connected',
      'completed',
      'verified',
      'memory_updated',
      'pr_created',
      'pr_ready',
      'promoted_active',
      'multi_repo_verified',
      'idle',
      'running',
      'active',
      'full_session_resume',
      'live_herdr_cli',
      'ok',
      'approved',
      'ready',
    ].includes(status)
  ) {
    return 'ok';
  }
  if (
    [
      'awaiting_authorization',
      'awaiting_input',
      'waiting',
      'degraded',
      'unconfigured',
      'local_only',
      'pilot_single_repo',
      'blocked_no_live_benchmark',
      'tie_requires_human',
      'paused',
      'terminal_state_only',
      'runtime_unavailable',
      'pending',
    ].includes(status)
  ) {
    return 'warn';
  }
  if (
    [
      'failed',
      'unreachable',
      'not_installed',
      'halted_budget',
      'blocked_policy_failure',
      'not_yet_proven',
      'stopped',
      'rejected',
      'blocked',
    ].includes(status)
  ) {
    return 'danger';
  }
  return 'info';
}

export function humanStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

export function formatRelativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return 'now';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function detectComposerTrigger(text: string): ComposerTrigger | null {
  if (!text) return null;
  const trimmedStart = text.trimStart();
  if (trimmedStart.startsWith('/') && !trimmedStart.includes(' ')) {
    const startIndex = text.indexOf('/');
    return {
      kind: '/',
      query: trimmedStart.slice(1).toLowerCase(),
      startIndex,
    };
  }
  const match = text.match(/(?:^|\s)@([^\s]*)$/);
  if (match) {
    const atIndex = text.lastIndexOf('@');
    return {
      kind: '@',
      query: (match[1] || '').toLowerCase(),
      startIndex: atIndex,
    };
  }
  return null;
}

export function filterSlashWorkflows(query: string): SlashWorkflowItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_WORKFLOWS;
  return SLASH_WORKFLOWS.filter(
    (item) =>
      item.command.toLowerCase().includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q),
  );
}

export function filterMentions(
  query: string,
  verticals: EngineeringVertical[],
  clis: HerdrCliProfile[],
  repositories: Repository[],
): MentionItem[] {
  const q = query.trim().toLowerCase();
  const items: MentionItem[] = [
    ...repositories.map((r) => ({
      id: r.id,
      kind: 'repo' as const,
      token: `@${r.fullName}`,
      label: r.fullName,
      meta: `Repository · ${r.provider}`,
    })),
    ...verticals.map((v) => ({
      id: v.id,
      kind: 'vertical' as const,
      token: `@${v.code}-${v.name.split(/\s+/)[0]}`,
      label: `${v.code} · ${v.name}`,
      meta: 'Specialist Vertical Agent',
    })),
    ...clis.map((c) => ({
      id: c.id,
      kind: 'cli' as const,
      token: `@${c.id}`,
      label: c.name,
      meta: c.supportsSessionResume ? 'Herdr CLI · Session Resume' : 'Herdr CLI · Terminal State',
    })),
  ];

  if (!q) return items.slice(0, 10);
  return items
    .filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.token.toLowerCase().includes(q) ||
        item.meta.toLowerCase().includes(q),
    )
    .slice(0, 10);
}

export function groupPlanStepsByLane(steps: OrchestrationStep[]): ExecutionLaneGroup[] {
  const map = new Map<number, OrchestrationStep[]>();
  for (const step of steps) {
    const lane = typeof step.lane === 'number' ? step.lane : step.order;
    const list = map.get(lane) ?? [];
    list.push(step);
    map.set(lane, list);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([lane, laneSteps]) => ({ lane, steps: laneSteps }));
}

export function buildPlanArtifactSections(
  plan: OrchestrationPlan | null,
  workflow: ClosedLoopWorkflow | null,
  verticalCliBindings: Record<string, string>,
  cliById: Map<string, HerdrCliProfile>,
): PlanArtifactSection[] {
  const sections: PlanArtifactSection[] = [];
  if (workflow) {
    sections.push({
      key: `wf-overview-${workflow.id}`,
      heading: '01. Autonomous Closed-Loop Mandate',
      badge: humanStatus(workflow.currentStage),
      lines: [
        `Objective: ${workflow.title}`,
        `Repository: ${workflow.repositoryFullName}`,
        `Idempotency Key: ${workflow.idempotencyKey}`,
        `Policy Gate Approval: ${workflow.approvalId || 'Not required / cleared'}`,
        `Pull Request State: ${humanStatus(workflow.pullRequestStatus)}`,
      ],
    });
    if (workflow.stageHistory.length > 0) {
      sections.push({
        key: `wf-stages-${workflow.id}`,
        heading: '02. Verified Stage Progression',
        badge: `${workflow.stageHistory.length} stages`,
        lines: workflow.stageHistory.map(
          (st, idx) =>
            `${String(idx + 1).padStart(2, '0')}. [${st.status}] ${humanStatus(st.stage)} (${st.actor}) — ${st.summary}`,
        ),
      });
    }
  }

  if (plan) {
    sections.push({
      key: `plan-objective-${plan.id}`,
      heading: workflow ? '03. Central Brain Orchestration Plan' : '01. Implementation Objective',
      badge: humanStatus(plan.deliveryState || plan.stage),
      lines: [
        `Plan ID: ${plan.id}`,
        `Objective: ${plan.objective}`,
        `Delegated Verticals: ${plan.steps.length} specialist step(s) across parallel DAG lanes`,
      ],
    });

    const lanes = groupPlanStepsByLane(plan.steps);
    for (const laneGroup of lanes) {
      sections.push({
        key: `plan-lane-${plan.id}-${laneGroup.lane}`,
        heading: `Lane ${laneGroup.lane} · Parallel Execution Track`,
        badge: `${laneGroup.steps.length} agent${laneGroup.steps.length === 1 ? '' : 's'}`,
        lines: laneGroup.steps.map((s) => {
          const cliId = verticalCliBindings[s.verticalId] || 'claude-code';
          const cliName = cliById.get(cliId)?.name || cliId;
          const deps = s.dependsOnStepIds.length > 0 ? ` (after ${s.dependsOnStepIds.join(', ')})` : '';
          return `[${s.verticalId} -> ${cliName}] ${s.title} · risk=${s.riskLevel || 'low'}${deps}`;
        }),
      });
    }
  }

  return sections;
}

export function starterPromptsForVertical(vertical?: EngineeringVertical): Array<{ label: string; prompt: string }> {
  const name = vertical?.name || 'Engineering';
  const code = vertical?.code || 'V02';
  if (code === 'V04' || name.toLowerCase().includes('security')) {
    return [
      {
        label: 'Security & SBOM Audit',
        prompt: 'Audit authentication middleware, RBAC boundaries, and generate CycloneDX SBOM vulnerability findings.',
      },
      {
        label: 'Secret & Injection Scan',
        prompt: 'Inspect all API routes for input validation gaps, command execution safety, and credential redaction.',
      },
      {
        label: 'Policy Compliance Gate',
        prompt: 'Verify protected operations enforce non-bypassable human authorization gates before execution.',
      },
    ];
  }
  if (code === 'V03' || name.toLowerCase().includes('frontend')) {
    return [
      {
        label: 'Responsive & A11y Pass',
        prompt: 'Audit desktop and mobile layouts, keyboard navigation, contrast ratios, and eliminate UI overflow.',
      },
      {
        label: 'State & Error Boundaries',
        prompt: 'Verify loading, empty, and error states across views and confirm zero unhandled promise rejections.',
      },
      {
        label: 'Design System Alignment',
        prompt: 'Align light and dark surface tokens, tabular numerals, and hairline pane dividers across modules.',
      },
    ];
  }
  return [
    {
      label: `Plan & Build (${code})`,
      prompt: `Analyze the active repository as ${code} ${name}, propose an implementation plan, and prepare verified changes with tests.`,
    },
    {
      label: 'Multi-Agent Parallel Rollout',
      prompt: 'Implement refresh-token authentication with backend API routes, database schema migration, frontend UI, and QA regression tests.',
    },
    {
      label: 'Diagnose & Harden CI/CD',
      prompt: 'Inspect failing tests, dependency drift, and CI/CD reliability bottlenecks, then produce a verified remediation plan.',
    },
  ];
}

export function computeInboxSummary(
  workflows: ClosedLoopWorkflow[],
  approvals: Approval[],
  signals: PortfolioSignal[],
): InboxSummary {
  const awaitingWorkflows = workflows.filter((w) => w.currentStage === 'awaiting_authorization');
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const recentSignals = [...signals].slice(0, 10);
  return {
    attentionCount: awaitingWorkflows.length + pendingApprovals.length,
    awaitingWorkflows,
    pendingApprovals,
    recentSignals,
  };
}

export function groupMissionsByWorkspace(
  repositories: Repository[],
  workflows: ClosedLoopWorkflow[],
  plans: OrchestrationPlan[],
  filterQuery = '',
): WorkspaceGroup[] {
  const q = filterQuery.trim().toLowerCase();

  const matchesQuery = (text: string): boolean => !q || text.toLowerCase().includes(q);

  const groups: WorkspaceGroup[] = repositories.map((repo) => ({
    id: `repo:${repo.id}`,
    name: repo.fullName,
    repositoryId: repo.id,
    provider: repo.provider,
    missions: [],
  }));

  const generalGroup: WorkspaceGroup = {
    id: 'workspace:autcir',
    name: 'AutCir Workspace',
    missions: [],
  };

  const repoById = new Map(groups.map((g) => [g.repositoryId!, g]));
  const repoByFullName = new Map(groups.map((g) => [g.name.toLowerCase(), g]));

  for (const wf of workflows) {
    const searchable = `${wf.title} ${wf.repositoryFullName} ${wf.currentStage}`;
    if (!matchesQuery(searchable)) continue;
    const item: WorkspaceMissionItem = {
      id: wf.id,
      kind: 'workflow',
      title: wf.title,
      status: wf.currentStage,
      subtitle: `${wf.stageHistory.length} steps`,
      timestamp: wf.updatedAt || wf.createdAt,
      repositoryId: wf.repositoryId,
    };
    const target =
      (wf.repositoryId ? repoById.get(wf.repositoryId) : undefined) ??
      repoByFullName.get(wf.repositoryFullName.toLowerCase()) ??
      generalGroup;
    target.missions.push(item);
  }

  for (const p of plans) {
    const searchable = `${p.objective} ${p.id} ${p.stage}`;
    if (!matchesQuery(searchable)) continue;
    const item: WorkspaceMissionItem = {
      id: p.id,
      kind: 'plan',
      title: p.objective,
      status: p.stage,
      subtitle: `${p.steps.length} verticals`,
      timestamp: p.updatedAt || p.createdAt,
    };
    const matchingRepo = p.projectId
      ? repositories.find((r) => r.projectId === p.projectId)
      : undefined;
    const target = (matchingRepo ? repoById.get(matchingRepo.id) : undefined) ?? generalGroup;
    target.missions.push(item);
  }

  for (const g of [...groups, generalGroup]) {
    g.missions.sort((a, b) => Date.parse(b.timestamp || '0') - Date.parse(a.timestamp || '0'));
  }

  const visibleRepos = groups.filter((g) => !q || matchesQuery(g.name) || g.missions.length > 0);
  if (generalGroup.missions.length > 0 || visibleRepos.length === 0) {
    return [...visibleRepos, generalGroup];
  }
  return visibleRepos;
}

export function buildEvidenceLogLines(sessions: HerdrSession[]): Array<{ paneId: string; cliName: string; summary: string; lines: string[] }> {
  return sessions.map((s) => ({
    paneId: s.paneId,
    cliName: s.cliName,
    summary: s.structuredEvidence?.summary || `State: ${humanStatus(s.state)} · ${s.terminalBuffer.length} buffered lines`,
    lines: s.terminalBuffer.slice(-8).map((l) => `[${l.stream}] ${l.text}`),
  }));
}
