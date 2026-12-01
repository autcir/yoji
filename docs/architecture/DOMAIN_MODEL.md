# AutCir DevOps Command Center — Domain Model

All entities below are defined to align directly with the **EROS Control Plane PostgreSQL schema** and versioned `/api/v1/*` REST payloads. Every identifier is a stable UUID/string ID and every timestamp is ISO-8601 UTC.

---

## 1. Identity, Organization & RBAC

### `Organization`
- `id`, `name`, `slug`, `createdAt`, `updatedAt`

### `Team`
- `id`, `organizationId`, `name`, `slug`, `description`, `memberIds[]`, `createdAt`

### `User`
- `id`, `organizationId`, `email`, `name`, `role: Role`, `teamIds[]`, `status: 'active' | 'invited' | 'suspended'`, `createdAt`, `lastLoginAt`

### `Role` (7 Canonical Roles)
1. `owner` — Full organizational control, billing/budget limits, role assignment, integration secrets, approvals, audit access.
2. `admin` — Workspace administration, team/member management, integrations, policies, approvals, audit access.
3. `tech_lead` — Project/repo management, architecture approvals, PR/plan approvals, task/run management.
4. `developer` — Create/update tasks, trigger allowed agent runs, request approvals, author docs/ADRs.
5. `devops` — Manage deployments, incidents, CI/CD, runbooks, infrastructure approvals, retry/stop runs.
6. `reviewer` — Review PRs, approve/reject code & plan approvals, inspect runs & evidence.
7. `observer` — Read-only visibility across dashboards, projects, repos, runs, docs, and non-sensitive status.

---

## 2. Engineering Work & Repositories

### `Project`
- `id`, `organizationId`, `key` (e.g. `EROS`, `AUTCIR`), `name`, `description`, `status: 'active' | 'paused' | 'archived'`, `environment: 'production' | 'staging' | 'development'`, `ownerId`, `memberIds[]`, `repositoryIds[]`, `createdAt`, `updatedAt`

### `Repository`
- `id`, `projectId`, `provider: 'github'`, `owner`, `name`, `fullName` (`owner/name`), `defaultBranch`, `visibility: 'public' | 'private'`, `url`, `syncStatus: 'idle' | 'syncing' | 'synced' | 'error'`, `lastSyncedAt`, `lastSyncError`, `rateLimitRemaining`, `snapshot: RepositorySnapshot | null`
- `RepositorySnapshot` (strictly populated from real GitHub REST API responses):
  - `stars`, `openIssuesCount`, `branches[]`, `recentCommits[]`, `pullRequests[]` (with review state, draft, author, branch, URL), `issues[]`, `workflowRuns[]` (CI/CD status, conclusion, branch, commit SHA, URL), `releases[]`

### `Task`
- `id`, `key` (e.g. `AUT-101`), `title`, `description`, `projectId`, `repositoryId?`, `status: 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done'`, `priority: 'critical' | 'high' | 'medium' | 'low'`, `assigneeUserId?`, `assigneeAgentId?`, `dependencyTaskIds[]`, `blockedReason?`, `blockedBy?`, `dueDate?`, `linkedPrUrl?`, `linkedRunIds[]`, `evidence[]`, `events[]`, `createdBy`, `createdAt`, `updatedAt`

---

## 3. Agent Supervision & Execution Ledger

### `Agent`
- `id`, `name`, `type: 'coding' | 'devops' | 'review' | 'mcp' | 'orchestrator'`, `provider: 'openhands' | 'eros' | 'mcp' | 'claude_code' | 'codex'`, `adapterStatus: 'connected' | 'unconfigured' | 'error' | 'not_implemented'`, `model`, `capabilities[]`, `status: 'idle' | 'running' | 'awaiting_approval' | 'error' | 'offline'`, `assignedProjectId?`, `assignedTaskId?`, `currentRunId?`, `endpointUrl?`, `lastActivityAt?`, `lastError?`, `totalCostUsd`, `totalRuns`

### `AgentRun`
- `id`, `externalRunId?`, `projectId?`, `repositoryId?`, `branch?`, `agentId`, `taskId?`, `provider`, `status: 'queued' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'stopped'`, `summary`, `startedAt`, `endedAt?`, `durationMs?`, `costUsd?`, `prUrl?`, `workspaceUrl?`, `events[]` (`timestamp`, `level`, `message`, `step?`), `logs[]`, `evidence[]`, `triggeredBy`

---

## 4. Human-in-the-Loop Governance & Operations

### `Approval`
- `id`, `type: 'plan' | 'pull_request' | 'critical_file_edit' | 'deployment' | 'access_change' | 'policy_change'`, `title`, `requesterName`, `requesterType: 'user' | 'agent'`, `projectId?`, `repositoryId?`, `runId?`, `taskId?`, `resource`, `riskLevel: 'low' | 'medium' | 'high' | 'critical'`, `context`, `rationale`, `evidence[]`, `deadline?`, `status: 'pending' | 'approved' | 'rejected' | 'expired'`, `decidedByUserId?`, `decidedByName?`, `decisionNote?`, `decidedAt?`, `createdAt`

### `Incident`
- `id`, `title`, `severity: 'sev1' | 'sev2' | 'sev3' | 'sev4'`, `status: 'open' | 'investigating' | 'mitigated' | 'resolved'`, `projectId?`, `repositoryId?`, `commanderUserId?`, `summary`, `impact`, `timeline[]`, `createdAt`, `updatedAt`, `resolvedAt?`

### `Document`
- `id`, `title`, `category: 'adr' | 'runbook' | 'incident_report' | 'deployment_notes' | 'checklist'`, `sourceOfTruth: 'eros' | 'repository' | 'local'`, `sourceUrl?`, `projectId?`, `repositoryId?`, `linkedTaskIds[]`, `contentMarkdown`, `authorName`, `updatedByName`, `createdAt`, `updatedAt`

### `Notification`
- `id`, `source: 'github' | 'cicd' | 'agent' | 'eros' | 'incident' | 'approval' | 'system'`, `severity: 'info' | 'warning' | 'critical'`, `title`, `body`, `projectId?`, `entityType?`, `entityId?`, `assignedUserId?`, `mentionedUserIds[]`, `read: boolean`, `archived: boolean`, `createdAt`

### `Policy` & `Budget`
- `Policy`: `id`, `name`, `category`, `enforcement: 'enforce' | 'audit' | 'disabled'`, `description`, `requireApprovalFor[]`, `updatedBy`, `updatedAt`
- `Budget`: `id`, `scope: 'organization' | 'project' | 'agent'`, `scopeId?`, `scopeName`, `monthlyLimitUsd`, `spentUsd`, `alertThresholdPct`, `status: 'healthy' | 'warning' | 'exceeded'`, `updatedAt`

### `AuditEvent` (Immutable, Append-Only)
- `id`, `timestamp`, `actorUserId`, `actorEmail`, `actorRole`, `action`, `resourceType`, `resourceId`, `outcome: 'success' | 'denied' | 'error'`, `details` (sanitized; never stores secrets/tokens)
