# AutCir DevOps Command Center — Integration Map

Every integration is modular, server-side authenticated, SSRF-guarded, auditable, and strictly honest about its runtime status (`connected`, `unconfigured`, `error`, `not_implemented`). No mock payloads are returned as live integration data.

---

## Priority 0 (Core Operational Integrations — Implemented)

### 1. EROS Control Plane (`src/server/integrations/eros.ts`)
- **Contract**: Versioned REST API (`/api/v1/*`, configurable base URL via `EROS_API_URL` or encrypted vault config).
- **Auth**: Bearer token (`EROS_API_TOKEN` or encrypted vault secret), never exposed to renderer.
- **Capabilities**:
  - Health check (`GET /health` or `GET /api/v1/health`) with latency & status code.
  - Live fetch/sync for Projects, Tasks, Agents, Runs, Approvals, Policies, Budgets when configured.
  - Explicit `unconfigured` status when `EROS_API_URL` is absent.
- **Security**: SSRF guard (blocks link-local/cloud metadata endpoints; allows localhost/private URLs only if `AUTCIR_ALLOW_PRIVATE_URLS=true` for self-hosted EROS dev clusters), request timeout, retry-safe error reporting.

### 2. GitHub REST API (`src/server/integrations/github.ts`)
- **Contract**: Official GitHub REST API (`https://api.github.com`, header `X-GitHub-Api-Version: 2022-11-28`).
- **Auth**: Optional Personal Access Token / Fine-Grained Token (`GITHUB_TOKEN` or encrypted server-side vault secret). Works unauthenticated for public repositories (60 req/hr) and authenticated for private/public repositories (5,000 req/hr).
- **Capabilities**:
  - Health check & token verification (`GET /user` when authenticated, `GET /rate_limit` otherwise).
  - Full repository sync (`owner/repo`): repository metadata, branches, recent commits, open/closed pull requests with review status, open issues, GitHub Actions workflow runs (CI/CD status & failed checks), and latest releases.
  - Rate-limit header inspection (`x-ratelimit-remaining`, `x-ratelimit-reset`) surfaced cleanly in UI.
- **Security**: Strict `owner/repo` regex validation, timeout enforcement, zero token leakage into logs or API responses.

### 3. OpenHands Agent Server (`src/server/integrations/openhands.ts`)
- **Contract**: OpenHands HTTP API (`OPENHANDS_API_URL` + optional `OPENHANDS_API_KEY`).
- **Capabilities**:
  - Health check (`GET /api/options/config` or `/health`).
  - Fetch remote conversations/runs and dispatch new run / stop run commands on authorized user action.
  - Explicit `unconfigured` status when no endpoint is configured.

---

## Priority 1 (Extended Engineering Integrations)

### 4. MCP Servers — Streamable HTTP (`src/server/integrations/mcp.ts`)
- **Contract**: Model Context Protocol JSON-RPC 2.0 over Streamable HTTP (`initialize`, `tools/list`).
- **Auth**: Optional server-side Bearer header.
- **Capabilities**: Connection test, server capabilities discovery, tool inventory listing, error/timeout handling, disconnect & audit logging.
- **Security**: SSRF URL validation, non-redirect fetch, response byte cap.

### 5. Claude Code & OpenAI Codex Agent Adapters
- **Status**: **`NOT IMPLEMENTED`** (explicitly declared in Integration Registry and Agents UI).
- **Design**: Shared adapter contract (`src/shared/agentAdapter.ts` + server adapter registry) prepared so external CLI/API runners can be plugged in without modifying core UI or executing untrusted local shell processes from the browser.

### 6. CI/CD Pipelines
- **Implementation**: Surfaced via real **GitHub Actions** workflow runs & check statuses per connected repository; extensible to external EROS pipeline runners.

---

## Priority 2 (Ecosystem & Alerting)

### 7. Slack Notifications / Incident Alerts
- **Contract**: Configurable Slack Incoming Webhook / Bot API via server-side encrypted token (`SLACK_BOT_TOKEN` / webhook URL). Existing HMAC webhook verification in `convex/slackEvents.ts` preserved for upstream compatibility.
- **Status**: Configurable connector with health test and explicit `unconfigured` state when no credential is set.

### 8. Monitoring & Cloud Providers
- **Status**: **`NOT IMPLEMENTED`** (reserved adapter contract for Prometheus/Grafana/Datadog/GCP/AWS telemetry ingestion via EROS Control Plane).

---

## Standard Integration Lifecycle Controls
Every configured integration exposes:
1. **Connection Status**: `connected` | `unconfigured` | `error` | `not_implemented`
2. **Authentication**: Server-side encrypted secret storage or environment variable (`process.env`)
3. **Health Check**: On-demand live connectivity probe with latency & HTTP diagnostics
4. **Permissions**: RBAC-gated (`owner`, `admin`, `devops` for mutations; `observer` read-only status without secrets)
5. **Error, Timeout & Rate-Limit Handling**: Bounded timeouts (`AbortController`), structured error codes, GitHub rate-limit visibility
6. **Disconnect / Secret Purge**: Immediately removes encrypted credentials and records an immutable audit event.
