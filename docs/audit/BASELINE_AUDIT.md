# AutCir DevOps Command Center — Phase 0 Baseline Audit

**Upstream Repository**: `firecrawl/yoji` (`yoji@0.1.4`)  
**Target Product**: AutCir DevOps Command Center (AutCir / EROS Ecosystem)  
**Audit Date**: 2026-12-01  
**Verification Policy**: Every statement below is derived from direct inspection of repository files and actual command execution. Any item that could not be verified in the current environment is explicitly labeled `NOT VERIFIED`.

---

## 1. Real State of the Codebase

### Runtime & Tooling Inventory
- **Application Name / Version**: `yoji@0.1.4` (`package.json`)
- **Desktop Framework**: Electron `45.5.x`, `electron-vite` `5.0`, `electron-builder`
- **Frontend Stack**: React `19.3`, TypeScript `7.0.2`, Vite `7.3.7`, TipTap `3.32` (rich text/Markdown docs), `lucide-react`, `marked`, `pdfjs-dist`, `heic-to`
- **Backend Stack**: Convex (`convex/` directory, 100+ files, single-owner document database + HTTP actions + crons)
- **Test Framework**: Vitest `5.0.3` (337 test files, 3,362 tests)
- **Container Environment Observed**:
  - Node.js `v22.23.5` (Note: `package.json` declares `engines.node: ">=24"`)
  - `npm` and `bun` (`v1.4.4`) installed; `pnpm` is NOT installed
  - No `.git` directory present in workspace checkout

### Baseline Quality Gate Results (Observed)
| Check | Status | Observed Result |
| :--- | :--- | :--- |
| `npm run typecheck` | **PASSED** | 0 errors across `tsconfig.node.json`, `tsconfig.web.json`, `convex` |
| `npx vitest run` | **PARTIAL PASS** | 332/337 files passed (3,355/3,362 tests passed, 1 skipped). 6 failures: `scripts/licenses.test.ts` & `scripts/notices.test.ts` (missing `pnpm` binary), `scripts/releaseVersion.test.ts` (top-level version line regex mismatch), `src/main/fileStorage.test.ts` & `src/renderer/src/captainWindow.test.ts` (3 timeouts under parallel worker saturation) |
| `bun audit` | **COMPLETED** | 1 moderate vulnerability: `minimatch` (`GHSA-g3hv-75wg-m249`) via `electron-builder > dmg-builder > app-builder-lib > @electron/universal > @electron/asar > minimatch` |
| `npm run leakcheck` | **NOT VERIFIED** | Fails with `fatal: not a git repository` (`scripts/leakcheck.mjs` invokes `git`) |
| `npm run licenses:check` | **NOT VERIFIED** | Fails with `Error: spawnSync pnpm ENOENT` (`pnpm` unavailable) |
| `npm run dev -- --port 3000 --host 0.0.0.0` | **FAILED** | `CACError: Unknown option '--port'` because `"dev"` executes `electron-vite dev` rather than a web/BFF server |
| Electron packaged app / macOS Keychain runtime | **NOT VERIFIED** | Headless Linux container without display server or macOS Keychain |

---

## 2. Reusable Capabilities to Keep

The upstream Yoji codebase contains mature, production-grade desktop and security primitives that MUST be preserved:

1. **Electron Hardening Shell (`src/main/`)**:
   - `windows.ts`: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `navigateOnDragDrop: false`, `devTools: !app.isPackaged`.
   - `guard.ts`: Strict IPC frame validation (`isAppFrame(e.senderFrame)`), navigation/redirect/webview blocking, 16 stripped Chromium/Node debug flags in packaged builds, URL protocol allowlist (`http:`, `https:`, `mailto:`), upload host allowlist.
   - `appProtocol.ts` & `csp.ts`: Custom `app://` protocol with resolved path-traversal confinement and strict CSP (`default-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`).
   - `session.ts` & `config.ts`: Main-process secret storage via `safeStorage` (macOS Keychain / Windows DPAPI / Linux libsecret) keeping refresh tokens outside the renderer.
   - `scripts/fuses.mjs`: Verifies Electron fuses (`RunAsNode=0`, `EnableCookieEncryption=1`, `OnlyLoadAppFromAsar=1`, etc.).
   - System tray, global shortcuts, native desktop notifications, auto-update scaffolding (`electron-updater`).
2. **Security Patterns (`convex/tokens.ts`, `convex/net.ts`, `convex/fileProxy.ts`, `convex/slackEvents.ts`)**:
   - AES-256-GCM authenticated encryption at rest with AAD binding and key rotation (`tokens.ts`).
   - SSRF host/IP/redirect/byte-limit guard (`net.ts`).
   - Constant-time HMAC verification (`slackEvents.ts`, `fileProxy.ts`).
3. **UI & Shared Primitives (`src/shared/`, `src/renderer/src/`)**:
   - `src/shared/agentAdapter.ts`: Clean adapter interface boundary for external agent runtimes.
   - `src/renderer/src/keyboard.ts`, `Tabs.tsx`, `tabsModel.ts`: Keyboard-first command & tab chrome patterns.
   - `Documents` TipTap/Markdown foundation for ADRs, runbooks, and incident postmortems.
   - `convex/adapters/mcp.ts` & `convex/pulls.ts`: Reference patterns for MCP JSON-RPC and GitHub PR verification.

---

## 3. Features to Deprecate / De-Prioritize / Remove

To respect non-negotiable Rule #5 (no code deletion before verifying dependencies and tests) and Rule #6 (no destructive migrations), upstream personal-productivity features are decoupled from the active AutCir Command Center UX first while preserving legacy Convex test suites until full EROS cutover:

- **Personal Calendar-First Workflow & Google Calendar Session Mirroring** (`convex/sessions.ts`, `convex/mirror.ts`, `convex/providers/google.ts`): Out of scope for DevOps Command Center home workflow; retained behind legacy Convex modules until decommissioned in Phase 6+ post-EROS migration.
- **Personal Asana Inbox** (`convex/providers/asana.ts`, personal triage queues): Replaced by multi-repo Engineering Tasks, GitHub PRs/Issues, CI/CD alerts, and EROS Approvals.
- **Single-Owner Pairing Setup Gate** (`src/renderer/src/Setup.tsx`, `convex/pairing.ts`): Replaced by team-capable RBAC authentication and first-run admin bootstrap.
- **Upstream Branding & Trademarks**: Per `TRADEMARKS.md`, all user-facing `Yoji` and `Capy` brand names, titles, icons, and metadata are replaced with **AutCir DevOps Command Center**.

---

## 4. Technical Debt

1. **Web Preview & Dev Server Mismatch**: `package.json` `"dev"` binds strictly to `electron-vite dev`, breaking standard `--port 3000 --host 0.0.0.0` web startup and leaving plain browser users trapped on `Setup.tsx` (`webConfig()` returns `convexUrl: ''`).
2. **No `lint` Script**: `package.json` lacks a `"lint"` script for standardized CI/build lint validation.
3. **Node Version / Package Manager Drift**: `engines.node` requires `>=24` while runtime is Node `22.23.5`; scripts (`licenses.mjs`, `notices.mjs`) hard-spawn `pnpm` even when lockfile/runtime uses `bun`/`npm`.
4. **Personal Productivity Schema Coupling**: `convex/schema.ts` couples task identifiers (`YJ-N`), personal calendar blocks, and single-user preferences directly into core tables without `orgId`, `teamId`, `projectId`, `repositoryId`, or `role`.
5. **Monolithic Renderer Styles**: `src/renderer/src/styles.css` mixes legacy Yoji calendar/chat themes without an enterprise DevOps dual-theme design token system.

---

## 5. Architectural Issues

1. **Single-Owner Lock-in**: `convex/auth.ts` (`beforeSessionCreation`) and `convex/lib.ts` (`isOwner`/`requireOwner`) intentionally reject any second user on a deployment. This makes multi-user teams, RBAC, human-in-the-loop approvals by role, and accountability impossible without a new Control Plane/BFF layer.
2. **Convex vs EROS Control Plane Mismatch**: EROS requires versioned HTTP APIs backed by PostgreSQL owning Projects, Repositories, Tasks/Dependencies, Agent Registry, Runs, Approvals, Policies, Budgets, Decisions, Evidence, and immutable Audit Logs. Treating Convex as primary source of truth would create dual sources of truth.
3. **No Dedicated Supervision vs Execution Boundary**: Upstream Capy chat blends conversation with implicit agent control; AutCir requires strict separation where AutCir Command Center supervises, inspects, and approves while OpenHands / EROS / MCP execute.
4. **Absence of Audit Trail & Governance Entities**: No immutable audit log, no policy/budget entities, no approval workflow with backend authorization checks.

---

## 6. Security Issues & Posture

### Strengths (Verified)
- Strong Electron sandbox/contextIsolation/IPC allowlist/CSP/fuses.
- Strong encryption-at-rest (`convex/tokens.ts`) and SSRF guard (`convex/net.ts`).

### Findings to Remediate / Track
1. **No Multi-User RBAC or Approval Authorization**: Single-owner check cannot differentiate `Observer`, `Developer`, `Reviewer`, `DevOps`, `Tech Lead`, `Admin`, and `Owner`.
2. **Transitive Dependency Vulnerability (Moderate)**: `minimatch` ReDoS (`GHSA-g3hv-75wg-m249`) in `electron-builder` packaging chain (`bun audit`). Not exposed at runtime in renderer/BFF, tracked for upstream `electron-builder` upgrade.
3. **DNS Rebinding Limitation in Fetch-Only Guards**: Documented in `convex/net.ts` — URL validation checks hostname/literal IPs before `fetch`, which cannot pin resolved DNS IPs inside standard `fetch`. Mitigated in Node BFF by strict HTTPS + private-range/metadata blocking + explicit allowlisting + non-redirect fetching on sensitive calls.
4. **CSP vs External Assets**: `src/main/csp.ts` enforces `font-src 'self'`. Adding unbundled external font CDNs would violate CSP; typography must rely on local bundled assets and clean system stacks.
5. **Secret Leak Verification (`npm run leakcheck`)**: `NOT VERIFIED` via script due to missing `.git`; manual codebase secret scan required on every change.

---

## 7. Compatibility Analysis with EROS Ecosystem

| EROS Capability | Current Yoji State | Compatibility Verdict | Target Strategy |
| :--- | :--- | :--- | :--- |
| Versioned Control Plane API (`/api/v1/*`) | Absent (Convex RPC only) | Incompatible directly | Introduce BFF + EROS API v1 client adapter (`server.ts` + `src/server/integrations/eros.ts`) |
| PostgreSQL Domain Model | Convex NoSQL tables | Incompatible as primary DB | EROS Control Plane owns canonical PostgreSQL records; local BFF persistence acts solely as standalone workspace store when `EROS_API_URL` is unconfigured — never dual source of truth |
| Projects & Repositories | Flat `projects` + PR link table | Partial | Full Project + GitHub Repository entities with live GitHub REST API sync |
| Multi-user RBAC & Approvals | Single-owner only | Incompatible | 7-role RBAC matrix + backend-enforced approval decisions + immutable audit log |
| Agent Execution (OpenHands / MCP) | Capy adapter + MCP adapter | Reusable pattern | Externalize execution via OpenHands Agent Server, EROS Control Plane, and MCP Streamable HTTP adapters; declare Claude Code / Codex explicitly `NOT IMPLEMENTED` until runtime exists |
| Desktop Shell (Electron) | Electron 45 + hardening | Fully Compatible | Retain Electron main/preload/fuses/shortcuts/notifications alongside Web BFF |

---

## 8. Migration Plan Summary

1. **Preserve** Electron security shell, existing Convex code/tests (no destructive deletion), and reusable shared contracts.
2. **Introduce** Express + Vite BFF (`server.ts`, port `3000`) providing versioned `/api/v1/*` APIs, RBAC authentication, AES-256-GCM encrypted server-side integration secrets, SSRF-protected outbound HTTP clients, and real EROS/GitHub/OpenHands/MCP adapters.
3. **Replace** renderer entry experience with the **AutCir DevOps Command Center** (Overview, Projects, Repositories, Tasks, Agents, Runs, Approvals, Inbox, Documents, Team/Integrations/Governance) with complete dark & light design system.
4. **Connect** EROS Control Plane when `EROS_API_URL` is configured, delegating canonical entities to EROS without duplicating control-plane logic.

---

## 9. Prioritized Implementation Sequence

- **P0 (Critical Foundation & Dev Server Fix)**:
  - Fix `package.json` `"dev"` crash (`server.ts` on port `3000`), add `"lint"` and `"build"` scripts, keep Electron scripts (`dev:electron`, `build:electron`).
  - Phase 0 & Phase 1 architecture/security docs.
  - Server-side Auth + 7-role RBAC + AES-256-GCM secret vault + SSRF guard + immutable Audit Log.
  - Versioned `/api/v1/*` BFF + real GitHub REST API, EROS Control Plane v1, and OpenHands Agent Server adapters.
  - Core Command Center UI: Auth Gate, Navigation Shell, Overview, Projects, Repositories, Tasks, Agents, Runs, Approvals, Inbox, Documents, Team & Governance.
- **P1 (Operational Extensions)**:
  - Real MCP Streamable HTTP JSON-RPC (`initialize`, `tools/list`, health check) adapter.
  - Explicit adapter slots for Claude Code & Codex (`NOT IMPLEMENTED` status, contract-ready).
  - Markdown Document workspace with ADR/Runbook/Incident templates and source-of-truth attribution.
  - Keyboard shortcuts (`⌘K` Command Palette, `N` Quick Action, `⌘\` Sidebar toggle, `G` navigation).
- **P2 (Extended Ecosystem & Hardening)**:
  - Slack/Monitoring/Cloud integration connectors & webhook verification surfaces.
  - Full automated Vitest security & integration suite + typecheck + production build verification.

---

## 10. Quality Gates

1. **Zero Dev Server Startup Errors**: `server.ts` boots cleanly on `0.0.0.0:3000` with Vite middleware.
2. **Zero Fake Telemetry**: No fabricated GitHub PRs, commits, CI runs, or live agent metrics; disconnected integrations display explicit `Unconfigured` / `Disconnected` / `Error` states.
3. **Backend-Enforced Security**: Every mutation validates Bearer token, RBAC permission, input schema, SSRF rules, and writes an immutable audit event; zero secrets in code/logs/renderer/localStorage.
4. **Verification Gates**:
   - `npm run typecheck` -> 0 errors
   - `npm run lint` -> 0 errors
   - `npm run build` -> clean bundle
   - `npx vitest run src/server/` -> 100% pass on all new security, store, RBAC, and integration tests
   - Existing Yoji test suite untouched and not weakened.
