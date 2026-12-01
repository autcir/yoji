# AutCir DevOps Command Center — Target Architecture

## 1. Architectural Vision

**AutCir DevOps Command Center** is the daily operational cockpit for the AutCir engineering and DevOps team. It transforms the upstream `firecrawl/yoji` personal Electron app into a multi-user, RBAC-governed desktop & web console integrated with the **EROS Control Plane** and external agent execution runtimes.

Core separation of responsibilities:
1. **AutCir Command Center (Desktop Electron + Web UI)**: Visualization, operational awareness, human-in-the-loop approvals, task/incident triage, documentation, and governance supervision.
2. **AutCir BFF (`server.ts` — `/api/v1/*`)**: Versioned API gateway, RBAC enforcement, encrypted server-side credential vault, SSRF-protected outbound integration proxy, immutable audit logging, and standalone local control-plane store when EROS is not yet connected.
3. **EROS Control Plane (External — PostgreSQL + Versioned API)**: Canonical source of truth in production for Projects, Repositories, Tasks/Dependencies, Agent Registry, Runs, Approvals, Policies, Budgets, Decisions, Evidence, and Events.
4. **Execution Runtimes (External — OpenHands Agent Server, MCP Servers, CI/CD)**: Sole owners of code execution, container sandboxes, tool invocation, and repository mutations. AutCir never executes untrusted agent code inside Electron.

---

## 2. System Topology

```text
+-------------------------------------------------------------------+
|  AutCir Desktop (Electron 45 — sandbox, contextIsolation, fuses)  |
|  or Web Client (React 19 + TypeScript + Vite)                     |
|  - In-memory Bearer session token (never persisted to localStorage)|
|  - Command Center UI (10 Operational Views + Command Palette)     |
+---------------------------------+---------------------------------+
                                  | HTTPS / HTTP (/api/v1/*)
                                  v
+-------------------------------------------------------------------+
|  AutCir BFF & Local Gateway (Express + tsx — server.ts :3000)     |
|  - Auth & 7-Role RBAC Middleware                                  |
|  - AES-256-GCM Secret Vault (server-only, never sent to client)   |
|  - SSRF URL Guard & Rate-Limit / Retry Handler                    |
|  - Immutable Audit Log                                            |
|  - Schema-Versioned Local Store (active only if EROS unconfigured)|
+--------+-------------------+-------------------+------------------+
         |                   |                   |
         v                   v                   v
+----------------+  +------------------+  +------------------------+
| EROS Control   |  | GitHub REST API  |  | Execution Runtimes     |
| Plane (v1 API) |  | (v2022-11-28)    |  | - OpenHands Agent Srv  |
| PostgreSQL DB  |  | Repos/PRs/CI/Rel |  | - MCP Streamable HTTP  |
+----------------+  +------------------+  | - Claude/Codex (stub)  |
                                          +------------------------+
```

---

## 3. Data Ownership Matrix (Single Source of Truth)

To eliminate dual sources of truth, every domain entity has exactly ONE authoritative owner depending on integration mode:

| Entity | Authoritative Owner (EROS Connected) | Authoritative Owner (Standalone Workspace Mode) | Cached / Read-Through Source |
| :--- | :--- | :--- | :--- |
| Organization, Teams, Users, Roles | EROS Control Plane (PostgreSQL) | AutCir BFF Store (`data/autcir-state.json`) | Never duplicated in Convex |
| Projects & Environments | EROS Control Plane | AutCir BFF Store | — |
| Repositories, Branches, Commits, PRs, Issues, CI, Releases | GitHub (live via REST API) + EROS metadata | GitHub (live via REST API) + BFF link metadata | Last-synced snapshot with timestamp & rate-limit metadata |
| Tasks & Dependencies | EROS Control Plane | AutCir BFF Store | Cross-linked to GitHub PRs & Runs |
| Agent Registry | EROS Control Plane / Runtime discovery | AutCir BFF Store | Live health probe from OpenHands / MCP |
| Runs, Event Stream, Costs, Evidence | Execution Runtime (OpenHands) -> EROS | Execution Runtime / BFF Run Ledger | Streamed / fetched via BFF |
| Approvals & Human Decisions | EROS Control Plane | AutCir BFF Store | Immutable Audit Log |
| Policies & Budgets | EROS Control Plane | AutCir BFF Store | — |
| Documents (ADR / Runbook / Incident Report) | EROS or Git Repository (attributed via `sourceOfTruth`) | AutCir BFF Store (`sourceOfTruth: 'local'`) | Markdown content + repo/task links |
| Audit Log | EROS Control Plane (append-only) | AutCir BFF Store (append-only) | Never editable/deletable via API |
| Legacy Personal Data (Calendar/Asana) | Deprecated (legacy Convex adapter only) | Not loaded in Command Center | Retained on disk solely for backward compatibility |

---

## 4. Convex Disposition Decision

- **Decision**: **Do NOT use Convex as the primary AutCir DevOps database, and do NOT destructively delete `convex/` in Phase 1–5.**
- **Rationale**:
  1. Upstream `convex/` enforces single-owner access (`requireOwner`), uses NoSQL tables coupled to personal productivity (`sessions`, `mirror`, `capy`), and conflicts with EROS's multi-user PostgreSQL + RBAC architecture.
  2. Deleting `convex/` prematurely would break 100+ upstream unit tests and violate Rule #5 and Rule #6.
  3. Instead, `convex/` is isolated as a legacy/optional personal-sync module while all AutCir Command Center functionality operates exclusively through the versioned `/api/v1/*` contract aligned 1:1 with EROS PostgreSQL entities.

---

## 5. Desktop Shell Compatibility

- **Web / AI Studio Preview**: `npm run dev` launches `tsx server.ts` serving both `/api/v1/*` and Vite React middleware on `0.0.0.0:3000`.
- **Electron Desktop**: `npm run dev:electron` and `npm run build:electron` remain intact. The Electron renderer connects to the configured AutCir BFF / EROS API URL while retaining `sandbox: true`, `contextIsolation: true`, IPC allowlists, global shortcuts, system tray, and native desktop notifications.
