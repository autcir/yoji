import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type {
  Agent,
  AgentRun,
  AgentSkill,
  Approval,
  AuditEvent,
  AuditVerifyResult,
  AutonomousMandate,
  BrainSession,
  BudgetLimit,
  CapabilityActivationSnapshot,
  CapabilityRegistryEntry,
  ClosedLoopWorkflow,
  ContinuousEngineeringReport,
  DaemonRuntimeState,
  EngineeringVertical,
  ExecutionWorkspace,
  GovernanceDecision,
  GovernancePolicy,
  HerdrSession,
  Incident,
  IntegrationId,
  IntegrationPublic,
  IntegrationStatus,
  KnowledgeDocument,
  MemoryEntry,
  ModelBenchmarkRun,
  ModelComparisonReport,
  ModelRoute,
  OrchestrationPlan,
  Organization,
  PortfolioSignal,
  Project,
  ProjectIntelligenceIndex,
  Repository,
  ReviewReport,
  Role,
  SchedulerConfig,
  Task,
  Team,
  TeamNotification,
  TelemetrySpan,
  UserPublic,
} from '../shared/commandCenter';
import { createDefaultVerticals } from './brain/verticals';
import { DEFAULT_SCHEDULER_CONFIG } from './execution/scheduler';
import { createDefaultModelRoleRoutes } from './governor/benchmarkHarness';
import { createDefaultAgentSkills, createDefaultCapabilities } from './governor/skillsCatalog';
import { computeAuditHash, hashPassword, redactSecrets, sealSecret, unsealSecret } from './security';

export interface StoredUser extends UserPublic {
  passwordHash: string;
}

export interface StoredIntegration {
  id: IntegrationId;
  name: string;
  tier: 'P0' | 'P1' | 'P2';
  description: string;
  status: IntegrationStatus;
  endpointUrl?: string;
  sealedSecret?: string;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  lastError?: string;
  capabilities: string[];
  discoveredTools?: string[];
  rateLimitRemaining?: number;
}

export interface PersistedState {
  schemaVersion: 1;
  organization: Organization;
  teams: Team[];
  users: StoredUser[];
  projects: Project[];
  repositories: Repository[];
  tasks: Task[];
  taskCounter: number;
  agents: Agent[];
  runs: AgentRun[];
  approvals: Approval[];
  incidents: Incident[];
  documents: KnowledgeDocument[];
  notifications: TeamNotification[];
  policies: GovernancePolicy[];
  budgets: BudgetLimit[];
  integrations: StoredIntegration[];
  auditLogs: AuditEvent[];
  verticals: EngineeringVertical[];
  brainSessions: BrainSession[];
  orchestrationPlans: OrchestrationPlan[];
  memoryEntries: MemoryEntry[];
  modelRoutes: ModelRoute[];
  projectIndexes: ProjectIntelligenceIndex[];
  workspaces: ExecutionWorkspace[];
  reviewReports: ReviewReport[];
  schedulerConfig: SchedulerConfig;
  governanceDecisions: GovernanceDecision[];
  agentSkills: AgentSkill[];
  capabilities: CapabilityRegistryEntry[];
  telemetrySpans: TelemetrySpan[];
  continuousReports: ContinuousEngineeringReport[];
  benchmarkRuns: ModelBenchmarkRun[];
  // Phase 11 — Live Autonomous Engineering & Herdr Multi-CLI Execution Fabric
  capabilitySnapshots: CapabilityActivationSnapshot[];
  modelComparisonReports: ModelComparisonReport[];
  autonomousMandates: AutonomousMandate[];
  portfolioSignals: PortfolioSignal[];
  closedLoopWorkflows: ClosedLoopWorkflow[];
  daemonState: DaemonRuntimeState;
  herdrSessions: HerdrSession[];
  verticalCliBindings: Record<string, string>;
  sealedModelSecrets: Record<string, string>;
  otlpConfig: {
    endpointUrl?: string;
    sealedAuthHeader?: string;
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function defaultIntegrations(): StoredIntegration[] {
  const erosUrl = process.env.EROS_API_URL?.trim() || undefined;
  const ohUrl = process.env.OPENHANDS_API_URL?.trim() || undefined;
  const hasGithubToken = Boolean(process.env.GITHUB_TOKEN?.trim());
  return [
    {
      id: 'eros',
      name: 'EROS Control Plane',
      tier: 'P0',
      description: 'Versioned PostgreSQL control plane for canonical projects, tasks, runs, policies, budgets, and approvals.',
      status: erosUrl ? 'connected' : 'unconfigured',
      endpointUrl: erosUrl,
      capabilities: ['projects', 'tasks', 'runs', 'approvals', 'policies', 'budgets', 'audit'],
    },
    {
      id: 'github',
      name: 'GitHub REST API',
      tier: 'P0',
      description: 'Live repository metadata, branches, commits, pull requests, issues, Actions CI/CD workflows, and releases.',
      status: hasGithubToken ? 'connected' : 'connected',
      endpointUrl: 'https://api.github.com',
      capabilities: ['repositories', 'pull_requests', 'commits', 'issues', 'actions_ci', 'releases'],
    },
    {
      id: 'openhands',
      name: 'OpenHands Agent Server',
      tier: 'P0',
      description: 'External coding & DevOps agent execution server. AutCir supervises and approves without running code locally.',
      status: ohUrl ? 'connected' : 'unconfigured',
      endpointUrl: ohUrl,
      capabilities: ['dispatch_run', 'stop_run', 'event_stream', 'health_check'],
    },
    {
      id: 'herdr',
      name: 'Herdr Multi-CLI Execution Fabric',
      tier: 'P0',
      description: 'Replaceable multi-CLI agent runtime & persistent terminal multiplexer (Claude Code, Codex CLI, OpenCode, Gemini CLI, etc.).',
      status: 'unconfigured',
      endpointUrl: process.env.HERDR_SOCKET_PATH?.trim() || undefined,
      capabilities: ['multi_cli_panes', 'session_resume', 'prompt_dispatch', 'terminal_capture', 'evidence_extraction'],
    },
    {
      id: 'mcp',
      name: 'MCP Server (Streamable HTTP)',
      tier: 'P1',
      description: 'Model Context Protocol JSON-RPC 2.0 server discovery and tool catalog.',
      status: 'unconfigured',
      capabilities: ['initialize', 'tools_list', 'health_check'],
    },
    {
      id: 'claude_code',
      name: 'Claude Code Adapter',
      tier: 'P1',
      description: 'External Claude Code CLI/runner supervision adapter. Contract prepared; runtime execution bridge not yet implemented.',
      status: 'not_implemented',
      capabilities: ['adapter_contract_only'],
    },
    {
      id: 'codex',
      name: 'Codex Adapter',
      tier: 'P1',
      description: 'External Codex agent runner adapter. Contract prepared; runtime execution bridge not yet implemented.',
      status: 'not_implemented',
      capabilities: ['adapter_contract_only'],
    },
    {
      id: 'slack',
      name: 'Slack Operations Alerts',
      tier: 'P2',
      description: 'Incident and approval alerting via server-side Slack Incoming Webhook or Bot Token.',
      status: 'unconfigured',
      capabilities: ['incident_alerts', 'approval_notifications'],
    },
    {
      id: 'monitoring',
      name: 'Monitoring & Cloud Telemetry',
      tier: 'P2',
      description: 'Prometheus/Grafana/Cloud telemetry ingestion via EROS Control Plane. Not yet implemented.',
      status: 'not_implemented',
      capabilities: ['adapter_contract_only'],
    },
  ];
}

function createEmptyState(): PersistedState {
  const ts = nowIso();
  const orgId = 'org-autcir';
  return {
    schemaVersion: 1,
    organization: {
      id: orgId,
      name: 'AutCir Engineering',
      slug: 'autcir',
      createdAt: ts,
      updatedAt: ts,
    },
    teams: [
      {
        id: 'team-platform',
        organizationId: orgId,
        name: 'Core Platform & DevOps',
        slug: 'core-platform',
        description: 'Primary engineering, release, and infrastructure operations team.',
        memberIds: [],
        createdAt: ts,
      },
    ],
    users: [],
    projects: [],
    repositories: [],
    tasks: [],
    taskCounter: 100,
    agents: [],
    runs: [],
    approvals: [],
    incidents: [],
    documents: [],
    notifications: [],
    policies: [
      {
        id: 'pol-prod-approval',
        name: 'Production Deployment Human Approval',
        category: 'deployment',
        enforcement: 'enforce',
        description: 'Requires explicit approval from Owner, Admin, Tech Lead, DevOps, or Reviewer before production rollout.',
        requireApprovalFor: ['deployment', 'critical_file_edit'],
        updatedBy: 'system',
        updatedAt: ts,
      },
      {
        id: 'pol-access-governance',
        name: 'RBAC & Policy Change Review',
        category: 'security',
        enforcement: 'enforce',
        description: 'All access escalations and policy modifications are logged immutably and require governance review.',
        requireApprovalFor: ['access_change', 'policy_change'],
        updatedBy: 'system',
        updatedAt: ts,
      },
    ],
    budgets: [],
    integrations: defaultIntegrations(),
    auditLogs: [],
    verticals: createDefaultVerticals(ts),
    brainSessions: [],
    orchestrationPlans: [],
    memoryEntries: [],
    modelRoutes: createDefaultModelRoleRoutes(),
    projectIndexes: [],
    workspaces: [],
    reviewReports: [],
    schedulerConfig: { ...DEFAULT_SCHEDULER_CONFIG },
    governanceDecisions: [],
    agentSkills: createDefaultAgentSkills(),
    capabilities: createDefaultCapabilities(),
    telemetrySpans: [],
    continuousReports: [],
    benchmarkRuns: [],
    capabilitySnapshots: [],
    modelComparisonReports: [],
    autonomousMandates: [],
    portfolioSignals: [],
    closedLoopWorkflows: [],
    daemonState: {
      enabled: process.env.AUTCIR_AUTONOMOUS_DAEMON_ENABLED === 'true',
      mode: 'embedded_bff',
      workerPid: process.pid,
      startedAt: ts,
      tickIntervalSeconds: Math.max(15, Number(process.env.AUTCIR_DAEMON_TICK_SECONDS || 60) || 60),
      ticksCompleted: 0,
      recoveredWorkflowsTotal: 0,
      failedCyclesTotal: 0,
      consecutiveErrors: 0,
      processedIdempotencyKeys: [],
    },
    herdrSessions: [],
    verticalCliBindings: {
      'v01-architecture': 'gemini-cli',
      'v02-backend': 'claude-code',
      'v03-frontend': 'codex-cli',
      'v04-security': 'opencode',
      'v05-devops': 'github-copilot-cli',
      'v06-database': 'claude-code',
      'v07-qa': 'codex-cli',
      'v08-ai-agents': 'gemini-cli',
      'v09-code-review': 'opencode',
      'v10-product-ux': 'cursor-agent',
      'v11-documentation': 'gemini-cli',
      'v12-release': 'github-copilot-cli',
    },
    sealedModelSecrets: {},
    otlpConfig: {},
  };
}

function normalizeAgent(raw: Agent): Agent {
  const isNotImpl = raw.provider === 'claude_code' || raw.provider === 'codex' || raw.adapterStatus === 'not_implemented';
  return {
    ...raw,
    supportedTools: Array.isArray(raw.supportedTools) ? raw.supportedTools : [],
    assignedVerticalIds: Array.isArray(raw.assignedVerticalIds) ? raw.assignedVerticalIds : [],
    projectPermissions: Array.isArray(raw.projectPermissions) ? raw.projectPermissions : [],
    repositoryPermissions: Array.isArray(raw.repositoryPermissions) ? raw.repositoryPermissions : [],
    availability:
      raw.availability ??
      (isNotImpl ? 'not_implemented' : raw.adapterStatus === 'connected' ? 'available' : 'offline'),
    usage: raw.usage ?? { totalTokens: 0, totalInputTokens: 0, totalOutputTokens: 0 },
  };
}

export class CommandCenterStore {
  private readonly filePath: string;
  private state: PersistedState;

  constructor(customPath?: string) {
    this.filePath = customPath ?? resolve(process.cwd(), 'data', 'autcir-state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (existsSync(this.filePath)) {
        const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedState>;
        if (parsed && parsed.schemaVersion === 1 && parsed.organization) {
          const base = createEmptyState();
          const mergedIntegrations = base.integrations.map((def) => {
            const existing = parsed.integrations?.find((i) => i.id === def.id);
            return existing ? { ...def, ...existing } : def;
          });
          const mergedVerticals =
            Array.isArray(parsed.verticals) && parsed.verticals.length > 0
              ? parsed.verticals
              : base.verticals;
          const normalizedAgents = Array.isArray(parsed.agents) ? parsed.agents.map(normalizeAgent) : [];
          return {
            ...base,
            ...parsed,
            agents: normalizedAgents,
            integrations: mergedIntegrations,
            verticals: mergedVerticals,
            brainSessions: Array.isArray(parsed.brainSessions) ? parsed.brainSessions : [],
            orchestrationPlans: Array.isArray(parsed.orchestrationPlans) ? parsed.orchestrationPlans : [],
            memoryEntries: Array.isArray(parsed.memoryEntries) ? parsed.memoryEntries : [],
            modelRoutes:
              Array.isArray(parsed.modelRoutes) && parsed.modelRoutes.length > 0
                ? parsed.modelRoutes
                : base.modelRoutes,
            projectIndexes: Array.isArray(parsed.projectIndexes) ? parsed.projectIndexes : [],
            workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
            reviewReports: Array.isArray(parsed.reviewReports) ? parsed.reviewReports : [],
            schedulerConfig: parsed.schedulerConfig
              ? { ...DEFAULT_SCHEDULER_CONFIG, ...parsed.schedulerConfig }
              : { ...DEFAULT_SCHEDULER_CONFIG },
            governanceDecisions: Array.isArray(parsed.governanceDecisions) ? parsed.governanceDecisions : [],
            agentSkills:
              Array.isArray(parsed.agentSkills) && parsed.agentSkills.length > 0
                ? parsed.agentSkills
                : base.agentSkills,
            capabilities:
              Array.isArray(parsed.capabilities) && parsed.capabilities.length > 0
                ? parsed.capabilities
                : base.capabilities,
            telemetrySpans: Array.isArray(parsed.telemetrySpans) ? parsed.telemetrySpans : [],
            continuousReports: Array.isArray(parsed.continuousReports) ? parsed.continuousReports : [],
            benchmarkRuns: Array.isArray(parsed.benchmarkRuns) ? parsed.benchmarkRuns : [],
            capabilitySnapshots: Array.isArray(parsed.capabilitySnapshots) ? parsed.capabilitySnapshots : [],
            modelComparisonReports: Array.isArray(parsed.modelComparisonReports) ? parsed.modelComparisonReports : [],
            autonomousMandates: Array.isArray(parsed.autonomousMandates) ? parsed.autonomousMandates : [],
            portfolioSignals: Array.isArray(parsed.portfolioSignals) ? parsed.portfolioSignals : [],
            closedLoopWorkflows: Array.isArray(parsed.closedLoopWorkflows) ? parsed.closedLoopWorkflows : [],
            daemonState: parsed.daemonState
              ? {
                  ...base.daemonState,
                  ...parsed.daemonState,
                  processedIdempotencyKeys: Array.isArray(parsed.daemonState.processedIdempotencyKeys)
                    ? parsed.daemonState.processedIdempotencyKeys
                    : [],
                }
              : base.daemonState,
            herdrSessions: Array.isArray(parsed.herdrSessions) ? parsed.herdrSessions : [],
            verticalCliBindings:
              parsed.verticalCliBindings && typeof parsed.verticalCliBindings === 'object'
                ? { ...base.verticalCliBindings, ...parsed.verticalCliBindings }
                : base.verticalCliBindings,
            sealedModelSecrets:
              parsed.sealedModelSecrets && typeof parsed.sealedModelSecrets === 'object'
                ? parsed.sealedModelSecrets
                : {},
            otlpConfig:
              parsed.otlpConfig && typeof parsed.otlpConfig === 'object' ? parsed.otlpConfig : {},
          };
        }
      }
    } catch {
      // Fall back to fresh empty state if unreadable; do not crash boot.
    }
    const fresh = createEmptyState();
    this.persist(fresh);
    return fresh;
  }

  private persist(next: PersistedState = this.state): void {
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(tmp, this.filePath);
  }

  save(): void {
    this.persist(this.state);
  }

  getState(): PersistedState {
    return this.state;
  }

  toPublicUser(u: StoredUser): UserPublic {
    return {
      id: u.id,
      organizationId: u.organizationId,
      email: u.email,
      name: u.name,
      role: u.role,
      teamIds: u.teamIds,
      status: u.status,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    };
  }

  getEnvSecretForIntegration(id: IntegrationId): string | null {
    if (id === 'eros') return process.env.EROS_API_TOKEN?.trim() || null;
    if (id === 'github') return process.env.GITHUB_TOKEN?.trim() || null;
    if (id === 'openhands') return process.env.OPENHANDS_API_KEY?.trim() || null;
    if (id === 'slack') return process.env.SLACK_BOT_TOKEN?.trim() || process.env.SLACK_WEBHOOK_URL?.trim() || null;
    return null;
  }

  getIntegrationSecret(id: IntegrationId): string | null {
    const entry = this.state.integrations.find((i) => i.id === id);
    if (entry?.sealedSecret) {
      const unsealed = unsealSecret(entry.sealedSecret, `integration:${id}`);
      if (unsealed) return unsealed;
    }
    return this.getEnvSecretForIntegration(id);
  }

  setIntegrationSecret(id: IntegrationId, secret: string | null): void {
    const entry = this.state.integrations.find((i) => i.id === id);
    if (!entry) return;
    if (secret && secret.trim()) {
      entry.sealedSecret = sealSecret(secret.trim(), `integration:${id}`);
    } else {
      delete entry.sealedSecret;
    }
    this.save();
  }

  // Phase 11 — Sealed server-side credentials for Model Routes & OTLP Collector
  getModelRouteSecret(routeId: string): string | null {
    const sealed = this.state.sealedModelSecrets[routeId];
    if (sealed) {
      const unsealed = unsealSecret(sealed, `model_route:${routeId}`);
      if (unsealed) return unsealed;
    }
    if (routeId === 'mrt-chief-inkling-2-mini') {
      return process.env.INKLING_VLLM_API_KEY?.trim() || null;
    }
    return null;
  }

  getModelRouteSecretSource(routeId: string): 'vault' | 'env' | 'none' {
    const sealed = this.state.sealedModelSecrets[routeId];
    if (sealed && unsealSecret(sealed, `model_route:${routeId}`)) return 'vault';
    if (routeId === 'mrt-chief-inkling-2-mini' && process.env.INKLING_VLLM_API_KEY?.trim()) return 'env';
    return 'none';
  }

  setModelRouteSecret(routeId: string, secret: string | null): void {
    if (secret && secret.trim()) {
      this.state.sealedModelSecrets[routeId] = sealSecret(secret.trim(), `model_route:${routeId}`);
    } else {
      delete this.state.sealedModelSecrets[routeId];
    }
    this.save();
  }

  getOtlpEndpoint(): string | null {
    return this.state.otlpConfig.endpointUrl?.trim() || process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || null;
  }

  getOtlpAuthHeader(): string | null {
    const sealed = this.state.otlpConfig.sealedAuthHeader;
    if (sealed) {
      const unsealed = unsealSecret(sealed, 'observability:otlp');
      if (unsealed) return unsealed;
    }
    return process.env.OTEL_EXPORTER_OTLP_HEADERS?.trim() || null;
  }

  getOtlpCredentialSource(): 'vault' | 'env' | 'none' {
    const sealed = this.state.otlpConfig.sealedAuthHeader;
    if (sealed && unsealSecret(sealed, 'observability:otlp')) return 'vault';
    if (process.env.OTEL_EXPORTER_OTLP_HEADERS?.trim()) return 'env';
    return 'none';
  }

  setOtlpConfig(endpointUrl?: string, authHeader?: string): void {
    if (endpointUrl !== undefined) {
      const cleaned = endpointUrl.trim();
      if (cleaned) this.state.otlpConfig.endpointUrl = cleaned;
      else delete this.state.otlpConfig.endpointUrl;
    }
    if (authHeader !== undefined) {
      const cleaned = authHeader.trim();
      if (cleaned) this.state.otlpConfig.sealedAuthHeader = sealSecret(cleaned, 'observability:otlp');
      else delete this.state.otlpConfig.sealedAuthHeader;
    }
    this.save();
  }

  toPublicIntegration(item: StoredIntegration): IntegrationPublic {
    const hasVault = Boolean(item.sealedSecret && unsealSecret(item.sealedSecret, `integration:${item.id}`));
    const hasEnv = Boolean(this.getEnvSecretForIntegration(item.id));
    return {
      id: item.id,
      name: item.name,
      tier: item.tier,
      description: item.description,
      status: item.status,
      endpointUrl: item.endpointUrl,
      hasSecret: hasVault || hasEnv,
      secretSource: hasVault ? 'vault' : hasEnv ? 'env' : 'none',
      lastCheckedAt: item.lastCheckedAt,
      lastLatencyMs: item.lastLatencyMs,
      lastError: item.lastError,
      capabilities: item.capabilities,
      discoveredTools: item.discoveredTools,
      rateLimitRemaining: item.rateLimitRemaining,
    };
  }

  getPublicIntegrations(): IntegrationPublic[] {
    return this.state.integrations.map((i) => this.toPublicIntegration(i));
  }

  createUser(input: { email: string; name: string; password: string; role: Role }): StoredUser {
    const ts = nowIso();
    const user: StoredUser = {
      id: `usr-${randomUUID().slice(0, 8)}`,
      organizationId: this.state.organization.id,
      email: input.email.trim().toLowerCase(),
      name: input.name.trim(),
      role: input.role,
      teamIds: this.state.teams[0] ? [this.state.teams[0].id] : [],
      status: 'active',
      createdAt: ts,
      passwordHash: hashPassword(input.password),
    };
    this.state.users.push(user);
    if (this.state.teams[0] && !this.state.teams[0].memberIds.includes(user.id)) {
      this.state.teams[0].memberIds.push(user.id);
    }
    this.save();
    return user;
  }

  nextTaskKey(projectKey?: string): string {
    this.state.taskCounter += 1;
    const prefix = (projectKey || 'AUT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'AUT';
    return `${prefix}-${this.state.taskCounter}`;
  }

  appendAudit(entry: Omit<AuditEvent, 'id' | 'timestamp' | 'prevHash' | 'entryHash'>): AuditEvent {
    const prevHash = this.state.auditLogs[0]?.entryHash ?? 'GENESIS';
    const base: Omit<AuditEvent, 'entryHash'> = {
      id: `aud-${randomUUID().slice(0, 10)}`,
      timestamp: nowIso(),
      ...entry,
      details: redactSecrets(entry.details),
      prevHash,
    };
    const event: AuditEvent = {
      ...base,
      entryHash: computeAuditHash(base, prevHash),
    };
    this.state.auditLogs.unshift(event);
    // Keep up to 2000 audit entries in local store without dropping recent history.
    if (this.state.auditLogs.length > 2000) {
      this.state.auditLogs.length = 2000;
    }
    this.save();
    return event;
  }

  verifyAuditChain(): AuditVerifyResult {
    const logs = this.state.auditLogs;
    if (logs.length === 0) {
      return { valid: true, totalEvents: 0 };
    }
    for (let i = logs.length - 1; i >= 0; i -= 1) {
      const current = logs[i];
      if (!current.prevHash || !current.entryHash) {
        return { valid: false, totalEvents: logs.length, brokenAtId: current.id };
      }
      if (i === logs.length - 1) {
        if (logs.length < 2000 && current.prevHash !== 'GENESIS') {
          return { valid: false, totalEvents: logs.length, brokenAtId: current.id };
        }
      } else {
        const older = logs[i + 1];
        if (current.prevHash !== older.entryHash) {
          return { valid: false, totalEvents: logs.length, brokenAtId: current.id };
        }
      }
      const expected = computeAuditHash(current, current.prevHash);
      if (expected !== current.entryHash) {
        return { valid: false, totalEvents: logs.length, brokenAtId: current.id };
      }
    }
    return { valid: true, totalEvents: logs.length };
  }

  addNotification(input: Omit<TeamNotification, 'id' | 'createdAt' | 'read' | 'archived'>): TeamNotification {
    const item: TeamNotification = {
      id: `ntf-${randomUUID().slice(0, 8)}`,
      createdAt: nowIso(),
      read: false,
      archived: false,
      ...input,
    };
    this.state.notifications.unshift(item);
    if (this.state.notifications.length > 500) {
      this.state.notifications.length = 500;
    }
    this.save();
    return item;
  }
}
