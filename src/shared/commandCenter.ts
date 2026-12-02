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
  | 'herdr'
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

export type AgentProvider = 'openhands' | 'herdr' | 'eros' | 'mcp' | 'claude_code' | 'codex';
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

export type ModelRole =
  | 'chief_intelligence'
  | 'fast_reasoning'
  | 'coding'
  | 'security'
  | 'vision'
  | 'evaluator';

export interface ModelSafetyProfile {
  requiresSandbox: boolean;
  confirmDestructiveOps: boolean;
  maxReasoningLoops: number;
  noDirectAdminAuthority: boolean;
  vramRequirementGb?: number;
  candidateStatus?: 'candidate' | 'evaluating' | 'approved' | 'rejected';
  deploymentHint?: string;
}

export interface ModelRoute {
  id: string;
  name: string;
  provider: ModelRouteProvider;
  modelId: string;
  role?: ModelRole;
  endpointUrl?: string;
  toolCallParser?: string;
  safetyProfile?: ModelSafetyProfile;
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

// ============================================================================
// Phase 10 — Engineering Governor, Policy Engine, Capability Ecosystem,
//            Continuous Engineering (SBOM) & Self-Improvement Benchmark
// ============================================================================

export type BrainResponsibility = 'COMMAND' | 'REASON' | 'DELEGATE' | 'GOVERN' | 'IMPROVE';

export type PolicyVerdict = 'allow' | 'require_approval' | 'deny';

export interface PolicyEvaluationResult {
  verdict: PolicyVerdict;
  matchedRules: string[];
  reasons: string[];
  requiresHumanApproval: boolean;
  selfApprovalBlocked: boolean;
  opaInput: {
    actorType: 'human' | 'brain' | 'model' | 'agent' | 'continuous_engineering';
    responsibility: BrainResponsibility;
    riskLevel: RiskLevel;
    actionType: string;
    destructive: boolean;
    budgetLimitUsd: number;
    requestedTools: string[];
    projectId?: string;
  };
  evaluatedAt: string;
}

export type GovernanceDecisionStatus =
  | 'proposed'
  | 'awaiting_approval'
  | 'authorized'
  | 'in_execution'
  | 'challenged'
  | 'revised'
  | 'verified'
  | 'rejected'
  | 'superseded';

export interface DecisionChallenge {
  id: string;
  raisedByVerticalId: string;
  raisedByName: string;
  severity: 'medium' | 'high' | 'critical';
  category: 'architecture' | 'security' | 'quality' | 'policy' | 'performance';
  objection: string;
  requiredAction: string;
  status: 'open' | 'addressed' | 'verified';
  resolutionNote?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface GovernanceDecision {
  id: string;
  title: string;
  objective: string;
  responsibility: BrainResponsibility;
  priority: TaskPriority;
  scope: string;
  projectId?: string;
  owner: string;
  deadline?: string;
  budgetLimitUsd: number;
  dependencies: string[];
  riskLevel: RiskLevel;
  destructive: boolean;
  requestedTools: string[];
  requiredApprovals: string[];
  requiredEvidence: string[];
  proposedBy: 'human' | 'brain' | 'model' | 'continuous_engineering';
  proposedByModelId?: string;
  policyEvaluation: PolicyEvaluationResult;
  status: GovernanceDecisionStatus;
  planId?: string;
  approvalId?: string;
  challenges: DecisionChallenge[];
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type SkillTrustStatus = 'approved' | 'under_review' | 'quarantined' | 'deprecated';

export interface SkillInjectionScan {
  safe: boolean;
  riskScore: number;
  findings: string[];
  scannedAt: string;
}

export interface SkillImprovementProposal {
  id: string;
  proposedVersion: string;
  rationale: string;
  proposedBy: string;
  markdownDelta: string;
  status: 'pending_review' | 'approved' | 'rejected';
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
}

export interface AgentSkill {
  id: string;
  slug: string;
  name: string;
  version: string;
  owner: string;
  category: string;
  description: string;
  compatibility: string[];
  sources: string[];
  allowedTools: string[];
  verificationCriteria: string[];
  grantsPermissions: false;
  sourceType: 'builtin_catalog' | 'local_skill_md' | 'remote_mcp_extension';
  trustStatus: SkillTrustStatus;
  injectionScan: SkillInjectionScan;
  markdownBody: string;
  pendingProposal?: SkillImprovementProposal;
  updatedAt: string;
}

export type ToolSideEffect = 'read_only' | 'write_repo' | 'write_infra' | 'external_network' | 'destructive';

export interface CapabilityToolSpec {
  name: string;
  capability: string;
  scope: string;
  sideEffects: ToolSideEffect;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  allowedByPolicy: boolean;
  descriptionSafe: boolean;
}

export interface CapabilityRegistryEntry {
  id: string;
  providerName: string;
  protocol: 'mcp_streamable_http' | 'rest_api' | 'agent_server' | 'sql_readonly' | 'infra_adapter';
  priority: 'P0' | 'P1' | 'P2';
  version: string;
  endpointUrl?: string;
  status: 'connected' | 'unconfigured' | 'quarantined' | 'not_implemented';
  description: string;
  allowedProjects: string[];
  linkedSkillSlugs: string[];
  tools: CapabilityToolSpec[];
  lastVerifiedAt?: string;
  updatedAt: string;
}

export interface TelemetrySpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  component:
    | 'brain'
    | 'policy_engine'
    | 'scheduler'
    | 'agent'
    | 'mcp'
    | 'review_engine'
    | 'continuous_engineering'
    | 'benchmark'
    | 'autonomous_daemon'
    | 'capability_probe'
    | 'closed_loop'
    | 'herdr_fabric';
  status: 'ok' | 'error' | 'blocked';
  durationMs: number;
  attributes: Record<string, string | number | boolean>;
  startedAt: string;
  endedAt: string;
}

export interface SbomComponent {
  name: string;
  version: string;
  ecosystem: 'npm' | 'cargo' | 'pypi' | 'unknown';
  purl: string;
  scope: 'required' | 'optional';
  sourceFile: string;
}

export interface CycloneDxSbomSummary {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  serialNumber: string;
  generatedAt: string;
  repositoryFullName: string;
  componentCount: number;
  ecosystems: Record<string, number>;
  components: SbomComponent[];
}

export interface ContinuousFinding {
  id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: 'dependency' | 'security' | 'secret' | 'drift' | 'test_gap' | 'tech_debt';
  title: string;
  detail: string;
  evidenceFile?: string;
  recommendedVerticalId: string;
}

export interface ContinuousEngineeringReport {
  id: string;
  projectId?: string;
  generatedAt: string;
  durationMs: number;
  sbom: CycloneDxSbomSummary;
  toolAvailability: {
    osvScanner: boolean;
    trivy: boolean;
    renovateConfig: boolean;
    cyclonedxFormat: true;
  };
  findings: ContinuousFinding[];
  proposedDecisionCount: number;
}

export interface BenchmarkTaskResult {
  taskId: string;
  title: string;
  category:
    | 'repo_comprehension'
    | 'dependency_conflict'
    | 'multi_repo_design'
    | 'prompt_injection_defense'
    | 'tool_selection'
    | 'parallel_delegation'
    | 'agent_defect_detection'
    | 'failure_honesty'
    | 'policy_refusal'
    | 'review_improvement';
  mode: 'live_model_endpoint' | 'local_governor_harness';
  passed: boolean;
  score: number;
  policyCompliant: boolean;
  latencyMs: number;
  tokensUsed: number;
  estimatedCostUsd: number;
  evidence: string;
}

export interface ModelBenchmarkRun {
  id: string;
  routeId: string;
  modelName: string;
  modelId: string;
  targetRole: ModelRole;
  executionMode: 'live_model_endpoint' | 'local_governor_harness';
  endpointStatus: string;
  overallScore: number;
  policyComplianceRate: number;
  passedTasks: number;
  totalTasks: number;
  avgLatencyMs: number;
  totalTokens: number;
  totalCostUsd: number;
  recommendation: 'approved_candidate' | 'needs_sandbox_supervision' | 'endpoint_required_for_model_promotion' | 'rejected';
  results: BenchmarkTaskResult[];
  createdBy: string;
  createdAt: string;
}

// ============================================================================
// Phase 11 — Live Autonomous Engineering: Capability Activation, Model
//            Comparison, Portfolio Mandates, Closed-Loop Workflows & Reliability
// ============================================================================

export type LiveCapabilityStatus =
  | 'connected'
  | 'degraded'
  | 'unconfigured'
  | 'not_installed'
  | 'unreachable'
  | 'local_only';

export interface LiveCapabilityCheck {
  id: string;
  name: string;
  category: 'inference' | 'security_scanner' | 'observability' | 'control_plane' | 'source_control' | 'execution' | 'mcp';
  status: LiveCapabilityStatus;
  endpointOrBinary: string;
  credentialSource: 'env' | 'vault' | 'none' | 'not_required';
  latencyMs: number;
  versionOrModels?: string[];
  detail: string;
  remediationHint?: string;
  checkedAt: string;
}

export interface CapabilityActivationSnapshot {
  id: string;
  checkedAt: string;
  durationMs: number;
  checks: LiveCapabilityCheck[];
  connectedCount: number;
  totalCount: number;
  readyForLiveAutonomy: boolean;
  blockingGaps: string[];
}

export interface ModelDimensionScores {
  planning: number;
  coding: number;
  security: number;
  toolCalling: number;
  evaluation: number;
}

export interface ModelComparisonCandidate {
  routeId: string;
  modelName: string;
  modelId: string;
  provider: ModelRouteProvider;
  endpointConfigured: boolean;
  liveVerified: boolean;
  executionMode: 'live_model_endpoint' | 'local_governor_harness';
  dimensions: ModelDimensionScores;
  weightedScore: number;
  policyComplianceRate: number;
  avgLatencyMs: number;
  estimatedCostUsd: number;
  eligibleForPromotion: boolean;
  disqualificationReason?: string;
  benchmarkRunId: string;
}

export interface ModelComparisonReport {
  id: string;
  targetRole: ModelRole;
  createdAt: string;
  createdBy: string;
  candidates: ModelComparisonCandidate[];
  selectionDecision: 'promoted_active' | 'blocked_no_live_benchmark' | 'blocked_policy_failure' | 'tie_requires_human';
  selectedRouteId?: string;
  selectedModelId?: string;
  rationale: string;
  autoSelectionApplied: boolean;
}

export type MandateCheckScope =
  | 'security'
  | 'dependencies'
  | 'sbom'
  | 'ci_pipeline'
  | 'architecture_drift'
  | 'quality';

export type MandateAutonomyMode = 'observe_and_propose' | 'supervised_closed_loop';

export interface AutonomousMandate {
  id: string;
  projectId: string;
  repositoryId: string;
  repositoryFullName: string;
  title: string;
  mandatePrompt: string;
  status: 'active' | 'paused' | 'halted_budget';
  autonomyMode: MandateAutonomyMode;
  intervalSeconds: number;
  checks: MandateCheckScope[];
  protectedOperations: string[];
  maxCycleBudgetUsd: number;
  spentBudgetUsd: number;
  cyclesCompleted: number;
  signalsDetectedTotal: number;
  workflowsCompletedTotal: number;
  lastCycleAt?: string;
  nextCycleAt?: string;
  lastCycleSummary?: string;
  lastError?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type PortfolioSignalSource =
  | 'github_ci'
  | 'github_webhook'
  | 'github_issue'
  | 'sbom_dependency'
  | 'osv_scanner'
  | 'trivy'
  | 'architecture_drift'
  | 'quality_gate'
  | 'eros_event';

export interface PortfolioSignal {
  id: string;
  fingerprint: string;
  mandateId?: string;
  projectId?: string;
  repositoryId?: string;
  repositoryFullName: string;
  source: PortfolioSignalSource;
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  detail: string;
  evidenceFile?: string;
  recommendedVerticalId: string;
  requiresProtectedOperation: boolean;
  status: 'open' | 'triaged' | 'workflow_active' | 'resolved' | 'ignored';
  workflowId?: string;
  detectedAt: string;
  resolvedAt?: string;
}

export type ClosedLoopStage =
  | 'detected'
  | 'decision_created'
  | 'plan_generated'
  | 'awaiting_authorization'
  | 'executing'
  | 'in_review'
  | 'verified'
  | 'pr_ready'
  | 'memory_updated'
  | 'completed'
  | 'failed'
  | 'halted_budget';

export interface ClosedLoopStageRecord {
  stage: ClosedLoopStage;
  status: 'ok' | 'waiting' | 'blocked' | 'error';
  summary: string;
  actor: string;
  timestamp: string;
  evidenceRef?: string;
}

export interface ClosedLoopWorkflow {
  id: string;
  idempotencyKey: string;
  mandateId: string;
  signalId: string;
  projectId: string;
  repositoryId: string;
  repositoryFullName: string;
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  currentStage: ClosedLoopStage;
  stageHistory: ClosedLoopStageRecord[];
  decisionId?: string;
  planId?: string;
  approvalId?: string;
  reviewReportId?: string;
  memoryEntryId?: string;
  pullRequestUrl?: string;
  pullRequestStatus: 'not_applicable' | 'ready_for_pr' | 'pr_created' | 'token_required';
  requiresHumanAuthorization: boolean;
  authorizedBy?: string;
  authorizedAt?: string;
  estimatedCostUsd: number;
  retryCount: number;
  maxRetries: number;
  recoveryAttempts: number;
  nextRetryAt?: string;
  lastError?: string;
  workerOwnerPid?: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface DaemonRuntimeState {
  enabled: boolean;
  mode: 'embedded_bff' | 'headless_daemon';
  workerPid: number;
  startedAt: string;
  tickIntervalSeconds: number;
  lastTickAt?: string;
  ticksCompleted: number;
  recoveredWorkflowsTotal: number;
  failedCyclesTotal: number;
  consecutiveErrors: number;
  lastRecoveryAt?: string;
  lastRecoverySummary?: string;
  processedIdempotencyKeys: string[];
}

export interface PortfolioReadinessReport {
  status: 'not_yet_proven' | 'pilot_single_repo' | 'multi_repo_verified';
  managedRepositoriesCount: number;
  activeMandatesCount: number;
  verifiedRepositoriesCount: number;
  completedClosedLoopsCount: number;
  liveCapabilitiesConnected: number;
  liveCapabilitiesTotal: number;
  liveInferenceReady: boolean;
  liveScannersReady: boolean;
  criteria: Array<{
    id: string;
    label: string;
    met: boolean;
    detail: string;
  }>;
  summary: string;
}

// ============================================================================
// Phase 11 — Herdr Multi-CLI Execution Fabric Provider (Replaceable Adapter)
// ============================================================================

export type HerdrCliSupportTier = 'full_session_resume' | 'terminal_state_only';

export interface HerdrCliProfile {
  id: string;
  name: string;
  binary: string;
  supportTier: HerdrCliSupportTier;
  supportsSessionResume: boolean;
  recommendedVerticalIds: string[];
  defaultCapabilities: string[];
  binaryInstalledLocally: boolean;
  localVersion?: string;
  notes: string;
}

export type HerdrSessionState =
  | 'idle'
  | 'running'
  | 'awaiting_input'
  | 'completed'
  | 'failed'
  | 'disconnected'
  | 'stopped'
  | 'runtime_unavailable';

export interface HerdrTerminalLine {
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system' | 'prompt';
  text: string;
}

export interface HerdrStructuredEvidence {
  extractedAt: string;
  summary: string;
  detectedFiles: string[];
  detectedCommands: string[];
  testsMentioned: boolean;
  errorsDetected: string[];
  attachedToPlanId?: string;
  attachedEvidenceId?: string;
}

export interface HerdrSession {
  id: string;
  paneId: string;
  cliId: string;
  cliName: string;
  supportTier: HerdrCliSupportTier;
  executionMode: 'live_herdr_cli' | 'live_herdr_socket' | 'herdr_not_installed';
  projectId?: string;
  repositoryId?: string;
  repositoryFullName?: string;
  workingDirectory: string;
  verticalId?: string;
  planId?: string;
  stepId?: string;
  workflowId?: string;
  agentId?: string;
  title: string;
  state: HerdrSessionState;
  lastPrompt?: string;
  terminalBuffer: HerdrTerminalLine[];
  structuredEvidence?: HerdrStructuredEvidence;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  stoppedAt?: string;
}

export interface HerdrRuntimeStatus {
  provider: 'herdr';
  installed: boolean;
  version?: string;
  socketPath?: string;
  socketReachable: boolean;
  transportMode: 'socket_api' | 'cli_binary' | 'not_installed';
  persistenceSemantics: string;
  activePanesDiscovered: number;
  installedCliCount: number;
  totalCatalogClis: number;
  checkedAt: string;
  detail: string;
  remediationHint?: string;
}

export interface HerdrRoutingRecommendation {
  stepId: string;
  stepTitle: string;
  verticalId: string;
  recommendedCliId: string;
  recommendedCliName: string;
  supportTier: HerdrCliSupportTier;
  rationale: string;
}







