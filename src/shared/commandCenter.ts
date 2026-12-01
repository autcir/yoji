export type Role =
  | 'owner'
  | 'admin'
  | 'tech_lead'
  | 'developer'
  | 'devops'
  | 'reviewer'
  | 'observer';

export type Permission =
  | 'read'
  | 'projects:write'
  | 'repos:write'
  | 'repos:sync'
  | 'tasks:write'
  | 'runs:manage'
  | 'approvals:request'
  | 'approvals:decide'
  | 'incidents:write'
  | 'docs:write'
  | 'integrations:write'
  | 'governance:write'
  | 'audit:read';

export type IntegrationId =
  | 'eros'
  | 'github'
  | 'openhands'
  | 'mcp'
  | 'claude_code'
  | 'codex'
  | 'slack'
  | 'monitoring';

export type IntegrationStatus = 'connected' | 'unconfigured' | 'error' | 'not_implemented';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export interface Team {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string;
  memberIds: string[];
  createdAt: string;
}

export interface UserPublic {
  id: string;
  organizationId: string;
  email: string;
  name: string;
  role: Role;
  teamIds: string[];
  status: 'active' | 'invited' | 'suspended';
  createdAt: string;
  lastLoginAt?: string;
}

export interface Project {
  id: string;
  organizationId: string;
  key: string;
  name: string;
  description: string;
  status: 'active' | 'paused' | 'archived';
  environment: 'production' | 'staging' | 'development';
  ownerId: string;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface GitBranchSummary {
  name: string;
  sha: string;
  protected: boolean;
}

export interface GitCommitSummary {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitPullRequestSummary {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  author: string;
  headRef: string;
  baseRef: string;
  updatedAt: string;
  url: string;
  reviewDecision?: string;
}

export interface GitIssueSummary {
  number: number;
  title: string;
  state: string;
  author: string;
  labels: string[];
  updatedAt: string;
  url: string;
}

export interface GitWorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  commitSha: string;
  updatedAt: string;
  url: string;
}

export interface GitReleaseSummary {
  id: number;
  tagName: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string;
  url: string;
}

export interface RepositorySnapshot {
  description: string;
  stars: number;
  openIssuesCount: number;
  language: string | null;
  pushedAt: string | null;
  branches: GitBranchSummary[];
  recentCommits: GitCommitSummary[];
  pullRequests: GitPullRequestSummary[];
  issues: GitIssueSummary[];
  workflowRuns: GitWorkflowRunSummary[];
  releases: GitReleaseSummary[];
}

export type IndexStatus =
  | 'not_indexed'
  | 'queued'
  | 'indexing'
  | 'indexed'
  | 'stale'
  | 'failed'
  | 'partial';

export interface Repository {
  id: string;
  projectId: string;
  provider: 'github' | 'local';
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  visibility: 'public' | 'private';
  url: string;
  localPath?: string;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedAt?: string;
  lastSyncError?: string;
  rateLimitRemaining?: number;
  indexStatus?: IndexStatus;
  lastIndexedAt?: string;
  indexedCommitSha?: string;
  snapshot: RepositorySnapshot | null;
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done';
export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';

export interface TaskEvent {
  id: string;
  timestamp: string;
  actor: string;
  summary: string;
}

export interface Task {
  id: string;
  key: string;
  title: string;
  description: string;
  projectId: string;
  repositoryId?: string;
  verticalId?: string;
  planId?: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeUserId?: string;
  assigneeAgentId?: string;
  dependencyTaskIds: string[];
  blockedReason?: string;
  blockedBy?: string;
  dueDate?: string;
  linkedPrUrl?: string;
  linkedRunIds: string[];
  evidence: string[];
  events: TaskEvent[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type AgentProvider = 'openhands' | 'eros' | 'mcp' | 'claude_code' | 'codex';
export type AgentType = 'coding' | 'devops' | 'review' | 'mcp' | 'orchestrator';
export type AgentRuntimeStatus = 'idle' | 'running' | 'awaiting_approval' | 'error' | 'offline';
export type AgentAvailability = 'available' | 'busy' | 'degraded' | 'offline' | 'not_implemented';

export interface AgentUsageMetrics {
  totalTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  avgLatencyMs?: number;
}

export interface Agent {
  id: string;
  name: string;
  type: AgentType;
  provider: AgentProvider;
  adapterStatus: IntegrationStatus;
  model: string;
  capabilities: string[];
  supportedTools: string[];
  assignedVerticalIds: string[];
  projectPermissions: string[];
  repositoryPermissions: string[];
  availability: AgentAvailability;
  usage: AgentUsageMetrics;
  status: AgentRuntimeStatus;
  assignedProjectId?: string;
  assignedTaskId?: string;
  currentRunId?: string;
  endpointUrl?: string;
  lastActivityAt?: string;
  lastError?: string;
  totalCostUsd: number;
  totalRuns: number;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'queued' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'stopped';

export interface RunEvent {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  step?: string;
}

export interface AgentRun {
  id: string;
  externalRunId?: string;
  projectId?: string;
  repositoryId?: string;
  branch?: string;
  agentId: string;
  taskId?: string;
  provider: AgentProvider;
  status: RunStatus;
  summary: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  costUsd: number;
  prUrl?: string;
  workspaceUrl?: string;
  events: RunEvent[];
  logs: string[];
  evidence: string[];
  triggeredBy: string;
}

export type ApprovalType =
  | 'plan'
  | 'pull_request'
  | 'critical_file_edit'
  | 'deployment'
  | 'access_change'
  | 'policy_change';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface Approval {
  id: string;
  type: ApprovalType;
  title: string;
  requesterName: string;
  requesterType: 'user' | 'agent';
  projectId?: string;
  repositoryId?: string;
  runId?: string;
  taskId?: string;
  resource: string;
  riskLevel: RiskLevel;
  context: string;
  rationale: string;
  evidence: string[];
  deadline?: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  decidedByUserId?: string;
  decidedByName?: string;
  decisionNote?: string;
  decidedAt?: string;
  createdAt: string;
}

export type IncidentSeverity = 'sev1' | 'sev2' | 'sev3' | 'sev4';
export type IncidentStatus = 'open' | 'investigating' | 'mitigated' | 'resolved';

export interface IncidentTimelineEntry {
  id: string;
  timestamp: string;
  actor: string;
  note: string;
}

export interface Incident {
  id: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  projectId?: string;
  repositoryId?: string;
  commanderUserId?: string;
  summary: string;
  impact: string;
  timeline: IncidentTimelineEntry[];
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export type DocumentCategory =
  | 'adr'
  | 'runbook'
  | 'incident_report'
  | 'deployment_notes'
  | 'checklist';

export type DocumentSourceOfTruth = 'eros' | 'repository' | 'local';

export interface KnowledgeDocument {
  id: string;
  title: string;
  category: DocumentCategory;
  sourceOfTruth: DocumentSourceOfTruth;
  sourceUrl?: string;
  projectId?: string;
  repositoryId?: string;
  linkedTaskIds: string[];
  contentMarkdown: string;
  authorName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export type NotificationSource =
  | 'github'
  | 'cicd'
  | 'agent'
  | 'eros'
  | 'incident'
  | 'approval'
  | 'system';

export interface TeamNotification {
  id: string;
  source: NotificationSource;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  projectId?: string;
  entityType?: 'task' | 'run' | 'approval' | 'incident' | 'repository' | 'document';
  entityId?: string;
  assignedUserId?: string;
  mentionedUserIds: string[];
  read: boolean;
  archived: boolean;
  createdAt: string;
}

export interface GovernancePolicy {
  id: string;
  name: string;
  category: string;
  enforcement: 'enforce' | 'audit' | 'disabled';
  description: string;
  requireApprovalFor: ApprovalType[];
  updatedBy: string;
  updatedAt: string;
}

export interface BudgetLimit {
  id: string;
  scope: 'organization' | 'project' | 'agent';
  scopeId?: string;
  scopeName: string;
  monthlyLimitUsd: number;
  spentUsd: number;
  alertThresholdPct: number;
  status: 'healthy' | 'warning' | 'exceeded';
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: Role | 'system';
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: 'success' | 'denied' | 'error';
  details: string;
  prevHash?: string;
  entryHash?: string;
}

export interface AuditVerifyResult {
  valid: boolean;
  totalEvents: number;
  brokenAtId?: string;
}

export interface IntegrationPublic {
  id: IntegrationId;
  name: string;
  tier: 'P0' | 'P1' | 'P2';
  description: string;
  status: IntegrationStatus;
  endpointUrl?: string;
  hasSecret: boolean;
  secretSource: 'none' | 'env' | 'vault';
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  lastError?: string;
  capabilities: string[];
  discoveredTools?: string[];
  rateLimitRemaining?: number;
}

export interface AuthStatus {
  claimed: boolean;
  passcodeEnabled: boolean;
  organizationName: string;
  erosConfigured: boolean;
  ephemeralEncryptionKey: boolean;
}

export interface OverviewSummary {
  counts: {
    activeProjects: number;
    connectedRepositories: number;
    openTasks: number;
    blockedTasks: number;
    activeRuns: number;
    failedRuns: number;
    pendingApprovals: number;
    openPullRequests: number;
    failedWorkflows: number;
    activeIncidents: number;
    unreadNotifications: number;
  };
  integrations: IntegrationPublic[];
  pendingApprovals: Approval[];
  activeIncidents: Incident[];
  recentRuns: AgentRun[];
  blockedTasks: Task[];
  openPullRequests: Array<GitPullRequestSummary & { repoFullName: string; repositoryId: string }>;
  recentDeployments: Array<GitWorkflowRunSummary & { repoFullName: string; repositoryId: string }>;
  recentAudit: AuditEvent[];
}

// ============================================================================
// Phase 8 — Central Brain, 12 Engineering Verticals, Structured Memory & Router
// ============================================================================

export interface VerticalCapability {
  id: string;
  name: string;
  description: string;
}

export interface VerticalOperationalLimits {
  maxConcurrentRuns: number;
  maxCostPerRunUsd: number;
  requireReviewOnDiff: boolean;
  allowProductionMutation: boolean;
}

export interface EngineeringVertical {
  id: string;
  code: string;
  name: string;
  mission: string;
  status: 'active' | 'paused';
  isCore: boolean;
  canBlockHighRisk: boolean;
  capabilities: VerticalCapability[];
  operatingInstructions: string;
  authorizedTools: string[];
  accessibleRepositoryIds: string[];
  configuredModelRouteIds: string[];
  operationalLimits: VerticalOperationalLimits;
  completionCriteria: string[];
  escalationRules: string[];
  routingKeywords: string[];
  createdAt: string;
  updatedAt: string;
}

export type MemoryType =
  | 'organization'
  | 'project'
  | 'repository'
  | 'architecture'
  | 'engineering_decision'
  | 'technical_debt'
  | 'agent'
  | 'run_history'
  | 'operational_knowledge'
  | 'user_preference';

export type MemoryScope = 'organization' | 'project' | 'repository' | 'vertical';
export type MemoryStatus = 'active' | 'approved_decision' | 'invalidated';

export interface MemoryEntry {
  id: string;
  type: MemoryType;
  title: string;
  content: string;
  scope: MemoryScope;
  projectId?: string;
  repositoryId?: string;
  verticalId?: string;
  source: string;
  author: string;
  confidence: number;
  version: number;
  status: MemoryStatus;
  supersededById?: string;
  supersedesId?: string;
  invalidationReason?: string;
  evidenceRefs: string[];
  createdAt: string;
  updatedAt: string;
}

export type EvidenceKind =
  | 'test_run'
  | 'pr'
  | 'commit'
  | 'ci_workflow'
  | 'security_scan'
  | 'audit_log'
  | 'document'
  | 'manual_verification';

export interface EvidenceReference {
  id: string;
  kind: EvidenceKind;
  title: string;
  summary: string;
  url?: string;
  runId?: string;
  commitSha?: string;
  verifiedBy: string;
  verifiedAt: string;
}

export type OrchestrationMode = 'system1_direct' | 'system2_coordinated' | 'system3_supervised';

export type BrainWorkflowStage = 'planning' | 'execution' | 'review' | 'approval' | 'completion' | 'blocked';

export type PlanDeliveryState = 'in_progress' | 'completed' | 'verified' | 'approved' | 'delivered';

export type OrchestrationStepStatus =
  | 'pending'
  | 'ready'
  | 'assigned'
  | 'running'
  | 'awaiting_approval'
  | 'waiting_approval'
  | 'review_required'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'cancelled';

export interface ContextPackage {
  stepId: string;
  verticalId: string;
  projectSummary: string;
  repositoryContext: string;
  taskSpec: string;
  relevantArchitectureNodes: string[];
  relevantFiles: string[];
  dependencies: string[];
  approvedDecisions: string[];
  constraints: string[];
  securityPolicy: string[];
  expectedOutput: string;
  indexedCommitSha?: string;
  generatedAt: string;
}

export type CollaborationArtifactKind =
  | 'handoff'
  | 'finding'
  | 'architecture_decision'
  | 'code_change'
  | 'evidence'
  | 'review_comment'
  | 'dependency_update'
  | 'completion_report';

export interface CollaborationArtifact {
  id: string;
  planId: string;
  stepId?: string;
  verticalId: string;
  agentId?: string;
  kind: CollaborationArtifactKind;
  title: string;
  summary: string;
  filePaths: string[];
  createdBy: string;
  createdAt: string;
}

export interface OrchestrationStep {
  id: string;
  order: number;
  lane?: number;
  title: string;
  verticalId: string;
  assignedAgentId?: string;
  dependsOnStepIds: string[];
  priority?: TaskPriority;
  riskLevel?: RiskLevel;
  executionMode?: OrchestrationMode;
  status: OrchestrationStepStatus;
  runId?: string;
  taskId?: string;
  approvalId?: string;
  workspaceId?: string;
  retryCount?: number;
  maxRetries?: number;
  nextRetryAt?: string;
  contextPackage?: ContextPackage;
  evidence: EvidenceReference[];
  outputSummary?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface OrchestrationPlan {
  id: string;
  sessionId: string;
  projectId?: string;
  title: string;
  objective: string;
  mode: OrchestrationMode;
  riskLevel: RiskLevel;
  stage: BrainWorkflowStage;
  deliveryState?: PlanDeliveryState;
  paused?: boolean;
  involvedVerticalIds: string[];
  securityPolicyGate: {
    required: boolean;
    blocked: boolean;
    reason?: string;
    approvalId?: string;
  };
  steps: OrchestrationStep[];
  artifacts?: CollaborationArtifact[];
  reviewReportId?: string;
  prUrl?: string;
  evidence: EvidenceReference[];
  modelRouteUsed?: {
    routeId: string;
    name: string;
    provider: ModelRouteProvider;
    modelId: string;
  };
  estimatedCostUsd: number;
  actualCostUsd: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface BrainEvent {
  id: string;
  timestamp: string;
  stepNumber: number;
  stage: BrainWorkflowStage;
  status: 'completed' | 'active' | 'warning' | 'blocked' | 'error';
  title: string;
  detail: string;
  verticalId?: string;
  agentId?: string;
}

export interface BrainMessage {
  id: string;
  role: 'user' | 'brain';
  content: string;
  createdAt: string;
  authorName: string;
  planId?: string;
  involvedVerticalIds?: string[];
  mode?: OrchestrationMode;
  stage?: BrainWorkflowStage;
  events?: BrainEvent[];
}

export interface BrainSession {
  id: string;
  title: string;
  projectId?: string;
  createdByUserId: string;
  createdByName: string;
  status: 'active' | 'archived';
  messages: BrainMessage[];
  activePlanId?: string;
  createdAt: string;
  updatedAt: string;
}

export type ModelRouteProvider =
  | 'openhands'
  | 'eros'
  | 'mcp'
  | 'openai_compatible'
  | 'anthropic_compatible'
  | 'gemini_compatible';

export interface ModelRoute {
  id: string;
  name: string;
  provider: ModelRouteProvider;
  modelId: string;
  verticalIds: string[];
  taskTypes: string[];
  complexity: 'low' | 'medium' | 'high' | 'any';
  costTier: 'low' | 'medium' | 'high';
  latencyTier: 'fast' | 'balanced' | 'deep';
  contextWindowTokens: number;
  supportsTools: boolean;
  fallbackRouteId?: string;
  enabled: boolean;
  priority: number;
  configured: boolean;
  totalRequests: number;
  totalTokens: number;
  totalCostUsd: number;
  updatedAt: string;
}

export interface ModelRouteResolution {
  selected: ModelRoute | null;
  fallbackChain: ModelRoute[];
  reason: string;
}

export interface ProjectContextBundle {
  project: {
    id: string;
    key: string;
    name: string;
    description: string;
    environment: Project['environment'];
    status: Project['status'];
  } | null;
  repositories: Array<{
    id: string;
    fullName: string;
    defaultBranch: string;
    language: string | null;
    syncStatus: Repository['syncStatus'];
    indexStatus?: IndexStatus;
    indexedCommitSha?: string;
  }>;
  techStack: string[];
  intelligenceSummary?: {
    indexedRepositories: number;
    totalFilesIndexed: number;
    totalApiEndpoints: number;
    totalDatabaseSchemas: number;
    totalTestSuites: number;
    architectureNodes: string[];
    provenance: Array<{ repositoryFullName: string; branch: string; commitSha: string; indexedAt: string; status: IndexStatus }>;
  };
  activeTasks: Array<{
    id: string;
    key: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    verticalId?: string;
  }>;
  openPullRequests: Array<{
    repoFullName: string;
    number: number;
    title: string;
    author: string;
    url: string;
  }>;
  recentRuns: Array<{
    id: string;
    provider: AgentProvider;
    status: RunStatus;
    summary: string;
    costUsd: number;
  }>;
  activeIncidents: Array<{
    id: string;
    title: string;
    severity: IncidentSeverity;
    status: IncidentStatus;
  }>;
  adrs: Array<{ id: string; title: string; updatedAt: string }>;
  technicalDebt: Array<{ id: string; title: string; content: string }>;
  securityConstraints: string[];
  recentDecisions: Array<{ id: string; title: string; version: number; status: MemoryStatus; updatedAt: string }>;
  scopedMemoryCount: number;
}

// ============================================================================
// Phase 9 — Project Intelligence, Multi-Agent Execution, Workspaces & Review
// ============================================================================

export type TechnologyCategory =
  | 'language'
  | 'framework'
  | 'runtime'
  | 'database'
  | 'infra'
  | 'ci'
  | 'protocol'
  | 'testing'
  | 'build';

export interface DetectedTechnology {
  name: string;
  category: TechnologyCategory;
  evidenceFile: string;
  evidenceDetail: string;
  confidence: number;
}

export interface IndexedSymbol {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'component' | 'route' | 'table' | 'struct' | 'trait';
  line: number;
  exported: boolean;
}

export interface IndexedFileEntry {
  path: string;
  sha256: string;
  sizeBytes: number;
  language: string;
  kind: 'source' | 'test' | 'config' | 'doc' | 'schema' | 'infra';
  symbols: IndexedSymbol[];
  imports: string[];
  lastModifiedAt?: string;
}

export interface ApiEndpointEntry {
  method: string;
  path: string;
  filePath: string;
  line: number;
  framework: string;
  authProtected?: boolean;
}

export interface DatabaseSchemaEntry {
  name: string;
  kind: 'table' | 'collection' | 'model' | 'store_entity';
  filePath: string;
  fields: string[];
  engine: string;
}

export interface TestMappingEntry {
  testFile: string;
  framework: string;
  coveredFiles: string[];
  testCount: number;
}

export type ArchitectureNodeKind =
  | 'application'
  | 'service'
  | 'module'
  | 'package'
  | 'library'
  | 'api'
  | 'database'
  | 'external_integration';

export interface ArchitectureNode {
  id: string;
  name: string;
  kind: ArchitectureNodeKind;
  description: string;
  mainFiles: string[];
  apis: string[];
  tests: string[];
  competentVerticalIds: string[];
  lastModifiedAt?: string;
}

export interface ArchitectureEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  relation: 'calls' | 'imports' | 'persists_to' | 'integrates_with' | 'builds_with' | 'tests';
  evidenceFile: string;
  evidenceDetail: string;
}

export interface TechnicalDebtFinding {
  id: string;
  severity: 'low' | 'medium' | 'high';
  filePath: string;
  line?: number;
  summary: string;
}

export interface ProjectIntelligenceIndex {
  id: string;
  projectId: string;
  repositoryId: string;
  repositoryFullName: string;
  sourceType: 'local_git' | 'github_api';
  branch: string;
  commitSha: string;
  workingTreeDirty?: boolean;
  status: IndexStatus;
  version: number;
  excludePatterns: string[];
  indexedAt: string;
  durationMs: number;
  filesIndexed: number;
  filesSkippedIncremental: number;
  partialErrors: string[];
  technologies: DetectedTechnology[];
  directories: Array<{ path: string; kind: string; fileCount: number }>;
  files: IndexedFileEntry[];
  apiCatalog: ApiEndpointEntry[];
  databaseCatalog: DatabaseSchemaEntry[];
  testCatalog: TestMappingEntry[];
  configFiles: string[];
  architecture: {
    nodes: ArchitectureNode[];
    edges: ArchitectureEdge[];
  };
  technicalDebtFindings: TechnicalDebtFinding[];
  securityFindings: TechnicalDebtFinding[];
}

export interface IntelligenceQueryResult {
  answer: string;
  matchedFiles: string[];
  matchedApis: ApiEndpointEntry[];
  matchedNodes: ArchitectureNode[];
  provenance: Array<{
    repositoryFullName: string;
    branch: string;
    commitSha: string;
    indexedAt: string;
    status: IndexStatus;
  }>;
}

export type WorkspaceMode = 'git_worktree' | 'openhands_sandbox' | 'no_local_repo_attached';
export type WorkspaceStatus = 'created' | 'active' | 'diff_ready' | 'cleaned' | 'failed';

export interface ExecutionWorkspace {
  id: string;
  planId: string;
  stepId: string;
  projectId?: string;
  repositoryId?: string;
  repositoryFullName?: string;
  mode: WorkspaceMode;
  branchName: string;
  worktreePath?: string;
  baseCommitSha?: string;
  status: WorkspaceStatus;
  changedFiles: string[];
  diffPreview?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewFinding {
  id: string;
  severity: 'info' | 'warning' | 'error';
  category: 'conflict' | 'security' | 'testing' | 'architecture' | 'diff';
  filePath?: string;
  summary: string;
}

export type ReviewStatus =
  | 'pending_review'
  | 'changes_requested'
  | 'verified_ready_for_human'
  | 'human_approved'
  | 'rejected';

export interface ReviewReport {
  id: string;
  planId: string;
  projectId?: string;
  reviewerVerticalIds: string[];
  checkedFiles: string[];
  conflicts: string[];
  findings: ReviewFinding[];
  status: ReviewStatus;
  selfApprovalBlocked: boolean;
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface SchedulerConfig {
  maxConcurrentAgents: number;
  defaultTimeoutMs: number;
  maxRetries: number;
  backoffBaseMs: number;
}





