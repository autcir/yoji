import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  AutonomousMandate,
  CapabilityActivationSnapshot,
  ClosedLoopWorkflow,
  PortfolioReadinessReport,
  PortfolioSignal,
  Repository,
} from '../../shared/commandCenter';
import { runContinuousEngineeringScan } from '../governor/continuousEngineering';
import { syncGitHubRepository } from '../integrations/github';
import type { CommandCenterStore } from '../store';
import { runInstalledScannerOnRepo } from './capabilityActivation';

function nowIso(): string {
  return new Date().toISOString();
}

export function buildSignalFingerprint(
  repositoryFullName: string,
  source: string,
  title: string,
  evidenceFile?: string,
): string {
  return createHash('sha256')
    .update(`${repositoryFullName.toLowerCase()}|${source}|${title.toLowerCase().trim()}|${(evidenceFile || '').toLowerCase()}`)
    .digest('hex')
    .slice(0, 20);
}

/**
 * Inspects a repository bound to a permanent AutonomousMandate using ONLY real data sources:
 * - GitHub REST API live sync (CI workflow failures, high-priority/security issues) if GitHub repo
 * - Real CycloneDX 1.5 SBOM + Continuous Engineering findings on local repo path (or workspace root)
 * - Real OSV-Scanner & Trivy execution if installed locally
 * - Indexed Project Intelligence drift, security findings, and test gaps
 * Deduplicates signals deterministically by fingerprint so repeated polling never spams.
 */
export async function scanRepositoryForMandate(
  store: CommandCenterStore,
  mandate: AutonomousMandate,
): Promise<{
  newSignals: PortfolioSignal[];
  existingOpenCount: number;
  summary: string;
}> {
  const state = store.getState();
  const repo = state.repositories.find((r) => r.id === mandate.repositoryId);
  if (!repo) {
    return {
      newSignals: [],
      existingOpenCount: 0,
      summary: `Repository ${mandate.repositoryFullName} is no longer attached.`,
    };
  }

  const detectedRaw: Array<Omit<PortfolioSignal, 'id' | 'fingerprint' | 'status' | 'detectedAt'>> = [];

  // 1. Live GitHub CI/CD & Issue monitoring (when repository is GitHub-backed)
  if (repo.provider === 'github' && mandate.checks.includes('ci_pipeline')) {
    const ghToken = store.getIntegrationSecret('github');
    const syncRes = await syncGitHubRepository(repo.fullName, ghToken);
    if (syncRes.ok && syncRes.snapshot) {
      repo.snapshot = syncRes.snapshot;
      repo.lastSyncedAt = nowIso();
      repo.syncStatus = 'synced';

      const failedWorkflows = syncRes.snapshot.workflowRuns.filter(
        (w) => w.conclusion === 'failure' || w.conclusion === 'timed_out',
      );
      for (const wf of failedWorkflows.slice(0, 3)) {
        detectedRaw.push({
          mandateId: mandate.id,
          projectId: mandate.projectId,
          repositoryId: repo.id,
          repositoryFullName: repo.fullName,
          source: 'github_ci',
          severity: 'high',
          title: `CI pipeline failure: ${wf.name} on ${wf.branch || repo.defaultBranch}`,
          detail: `GitHub Actions workflow "${wf.name}" (commit ${wf.commitSha}) concluded with "${wf.conclusion}". Investigate logs and remediate regression.`,
          recommendedVerticalId: 'v05-devops',
          requiresProtectedOperation: false,
        });
      }

      const secIssues = syncRes.snapshot.issues.filter((iss) =>
        iss.labels.some((l) => /security|cve|bug|critical|p0|p1/i.test(l)),
      );
      for (const iss of secIssues.slice(0, 3)) {
        const isSec = iss.labels.some((l) => /security|cve/i.test(l));
        detectedRaw.push({
          mandateId: mandate.id,
          projectId: mandate.projectId,
          repositoryId: repo.id,
          repositoryFullName: repo.fullName,
          source: 'github_issue',
          severity: isSec ? 'critical' : 'high',
          title: `GitHub #${iss.number}: ${iss.title}`,
          detail: `Open labeled issue [${iss.labels.join(', ')}] in ${repo.fullName} requires autonomous engineering triage and fix.`,
          recommendedVerticalId: isSec ? 'v04-security' : 'v02-backend',
          requiresProtectedOperation: isSec,
        });
      }
    }
  }

  // 2. Local Repository SBOM, Dependency, Security, Drift & Quality checks
  const rootDir = resolveRepositoryRootForScan(repo);
  if (rootDir && (mandate.checks.includes('sbom') || mandate.checks.includes('dependencies') || mandate.checks.includes('security') || mandate.checks.includes('architecture_drift') || mandate.checks.includes('quality'))) {
    const ceReport = runContinuousEngineeringScan({
      rootDir,
      repositoryFullName: repo.fullName,
      projectId: mandate.projectId,
      projectIndexes: state.projectIndexes.filter((idx) => idx.repositoryId === repo.id),
    });
    state.continuousReports.unshift(ceReport);
    if (state.continuousReports.length > 25) state.continuousReports.length = 25;

    for (const f of ceReport.findings) {
      if (f.category === 'dependency' && !mandate.checks.includes('dependencies') && !mandate.checks.includes('sbom')) continue;
      if (f.category === 'security' && !mandate.checks.includes('security')) continue;
      if (f.category === 'drift' && !mandate.checks.includes('architecture_drift')) continue;
      if ((f.category === 'test_gap' || f.category === 'tech_debt') && !mandate.checks.includes('quality')) continue;

      const sourceMap: Record<string, PortfolioSignal['source']> = {
        dependency: 'sbom_dependency',
        security: 'osv_scanner',
        secret: 'osv_scanner',
        drift: 'architecture_drift',
        test_gap: 'quality_gate',
        tech_debt: 'quality_gate',
      };
      detectedRaw.push({
        mandateId: mandate.id,
        projectId: mandate.projectId,
        repositoryId: repo.id,
        repositoryFullName: repo.fullName,
        source: sourceMap[f.category] ?? 'quality_gate',
        severity: f.severity,
        title: f.title,
        detail: f.detail,
        evidenceFile: f.evidenceFile,
        recommendedVerticalId: f.recommendedVerticalId,
        requiresProtectedOperation: f.severity === 'critical' || f.category === 'security',
      });
    }

    // 3. Real OSV-Scanner & Trivy execution if installed on host
    if (mandate.checks.includes('security')) {
      for (const bin of ['osv-scanner', 'trivy'] as const) {
        const scanOut = runInstalledScannerOnRepo(bin, rootDir);
        if (scanOut.executed) {
          for (const vf of scanOut.findings.slice(0, 5)) {
            detectedRaw.push({
              mandateId: mandate.id,
              projectId: mandate.projectId,
              repositoryId: repo.id,
              repositoryFullName: repo.fullName,
              source: bin === 'osv-scanner' ? 'osv_scanner' : 'trivy',
              severity: vf.severity,
              title: vf.title,
              detail: `Detected by live ${bin} scan in ${vf.packageName}${vf.filePath ? ` (${vf.filePath})` : ''}.`,
              evidenceFile: vf.filePath,
              recommendedVerticalId: 'v04-security',
              requiresProtectedOperation: vf.severity === 'critical' || vf.severity === 'high',
            });
          }
        }
      }
    }
  }

  // Deduplicate against already tracked signals via deterministic fingerprint
  const newSignals: PortfolioSignal[] = [];
  const ts = nowIso();
  for (const raw of detectedRaw) {
    const fingerprint = buildSignalFingerprint(raw.repositoryFullName, raw.source, raw.title, raw.evidenceFile);
    const existing = state.portfolioSignals.find(
      (s) => s.fingerprint === fingerprint && s.status !== 'resolved' && s.status !== 'ignored',
    );
    if (existing) continue;

    const signal: PortfolioSignal = {
      id: `sig-${randomUUID().slice(0, 8)}`,
      fingerprint,
      ...raw,
      status: 'open',
      detectedAt: ts,
    };
    state.portfolioSignals.unshift(signal);
    newSignals.push(signal);
  }

  if (state.portfolioSignals.length > 300) {
    state.portfolioSignals.length = 300;
  }

  const existingOpenCount = state.portfolioSignals.filter(
    (s) => s.repositoryId === repo.id && (s.status === 'open' || s.status === 'workflow_active'),
  ).length;

  return {
    newSignals,
    existingOpenCount,
    summary: `Scanned ${repo.fullName}: ${newSignals.length} new signal(s), ${existingOpenCount} active signal(s) total.`,
  };
}

function resolveRepositoryRootForScan(repo: Repository): string | null {
  if (repo.provider === 'local' && repo.localPath) {
    const abs = resolve(repo.localPath);
    if (existsSync(abs)) return abs;
  }
  return null;
}

/**
 * Ingests an external webhook event (GitHub push/workflow_run/issues or EROS event) into the
 * Portfolio Signal queue so the Autonomous Governor reacts continuously even while Electron is closed.
 */
export function ingestWebhookPortfolioSignal(
  store: CommandCenterStore,
  input: {
    source: 'github_webhook' | 'eros_event';
    repositoryFullName: string;
    eventName: string;
    severity?: 'low' | 'medium' | 'high' | 'critical';
    title: string;
    detail: string;
  },
): PortfolioSignal {
  const state = store.getState();
  const repo = state.repositories.find(
    (r) => r.fullName.toLowerCase() === input.repositoryFullName.toLowerCase(),
  );
  const mandate = repo
    ? state.autonomousMandates.find((m) => m.repositoryId === repo.id && m.status === 'active')
    : undefined;

  const fingerprint = buildSignalFingerprint(
    input.repositoryFullName || 'workspace',
    input.source,
    `${input.eventName}:${input.title}`,
  );
  const existing = state.portfolioSignals.find((s) => s.fingerprint === fingerprint && s.status !== 'resolved');
  if (existing) return existing;

  const sev = input.severity ?? (input.eventName.includes('fail') || input.eventName.includes('alert') ? 'high' : 'medium');
  const signal: PortfolioSignal = {
    id: `sig-${randomUUID().slice(0, 8)}`,
    fingerprint,
    mandateId: mandate?.id,
    projectId: repo?.projectId ?? mandate?.projectId,
    repositoryId: repo?.id,
    repositoryFullName: repo?.fullName ?? input.repositoryFullName,
    source: input.source,
    severity: sev,
    title: input.title,
    detail: input.detail,
    recommendedVerticalId: input.eventName.includes('security') ? 'v04-security' : 'v05-devops',
    requiresProtectedOperation: sev === 'critical',
    status: 'open',
    detectedAt: nowIso(),
  };
  state.portfolioSignals.unshift(signal);
  if (state.portfolioSignals.length > 300) state.portfolioSignals.length = 300;
  store.save();
  return signal;
}

/**
 * Computes the honest Portfolio Autonomous Readiness gate.
 * Explicitly refuses to declare the portfolio autonomously managed until:
 * 1. At least 2 distinct repositories have completed verified closed-loop workflows,
 * 2. A live inference endpoint is connected & verified,
 * 3. Live vulnerability scanners (OSV-Scanner or Trivy) are connected,
 * 4. Continuous headless/background daemon ticks are active.
 */
export function computePortfolioReadiness(params: {
  mandates: AutonomousMandate[];
  workflows: ClosedLoopWorkflow[];
  latestCapabilities?: CapabilityActivationSnapshot;
  daemonTicks: number;
}): PortfolioReadinessReport {
  const { mandates, workflows, latestCapabilities, daemonTicks } = params;
  const activeMandates = mandates.filter((m) => m.status === 'active');
  const managedRepos = new Set(mandates.map((m) => m.repositoryId));
  const completedWorkflows = workflows.filter((w) => w.currentStage === 'completed' || w.currentStage === 'memory_updated');
  const verifiedRepos = new Set(completedWorkflows.map((w) => w.repositoryId));

  const checks = latestCapabilities?.checks ?? [];
  const liveInferenceReady = checks.some((c) => c.category === 'inference' && c.status === 'connected');
  const liveScannersReady = checks.some((c) => c.category === 'security_scanner' && c.status === 'connected');
  const liveExecutionReady = checks.some((c) => c.id === 'cap-int-openhands' && c.status === 'connected');
  const liveGithubAuth = checks.some((c) => c.id === 'cap-int-github' && c.status === 'connected');

  const criteria = [
    {
      id: 'multi_repo_mandates',
      label: 'Multi-repository permanent mandates (>= 2 repos)',
      met: managedRepos.size >= 2,
      detail: `${managedRepos.size} repository(ies) currently under permanent Governor mandate.`,
    },
    {
      id: 'multi_repo_closed_loop',
      label: 'Verified closed-loop completion across >= 2 repositories',
      met: verifiedRepos.size >= 2,
      detail: `${verifiedRepos.size} repository(ies) with completed closed-loop cycles (${completedWorkflows.length} total completed).`,
    },
    {
      id: 'live_inference',
      label: 'Live remote inference server (vLLM/SGLang) verified',
      met: liveInferenceReady,
      detail: liveInferenceReady
        ? 'Connected and live-probed inference endpoint active.'
        : 'Not connected yet — Inkling-2-Mini remains candidate only.',
    },
    {
      id: 'live_scanners',
      label: 'Live vulnerability scanner CLI (OSV-Scanner or Trivy)',
      met: liveScannersReady,
      detail: liveScannersReady
        ? 'Live vulnerability scanner binary verified operational.'
        : 'Not installed locally — relying on manifest SBOM + static analysis.',
    },
    {
      id: 'live_execution_and_pr',
      label: 'Live OpenHands Agent Server + Authenticated GitHub PAT',
      met: liveExecutionReady && liveGithubAuth,
      detail: `OpenHands=${liveExecutionReady ? 'connected' : 'unconfigured'}, GitHub PAT=${liveGithubAuth ? 'authenticated' : 'missing'}.`,
    },
    {
      id: 'daemon_continuity',
      label: 'Continuous background daemon operational continuity',
      met: daemonTicks > 0,
      detail: `${daemonTicks} autonomous daemon tick(s) recorded.`,
    },
  ];

  const allMet = criteria.every((c) => c.met);
  let status: PortfolioReadinessReport['status'];
  let summary: string;

  if (allMet) {
    status = 'multi_repo_verified';
    summary = `Portfolio autonomy verified across ${verifiedRepos.size} repositories with live inference, scanners, execution, and continuous daemon ticks.`;
  } else if (verifiedRepos.size >= 1) {
    status = 'pilot_single_repo';
    summary = `Pilot closed-loop continuity proven on ${verifiedRepos.size} repository(ies), but full AutCir portfolio autonomy is NOT yet declared until multi-repo verification and live external integrations are all connected.`;
  } else {
    status = 'not_yet_proven';
    summary = 'Portfolio autonomy is not yet proven. Attach a repository, assign a permanent mandate, connect live capabilities, and verify closed-loop execution.';
  }

  return {
    status,
    managedRepositoriesCount: managedRepos.size,
    activeMandatesCount: activeMandates.length,
    verifiedRepositoriesCount: verifiedRepos.size,
    completedClosedLoopsCount: completedWorkflows.length,
    liveCapabilitiesConnected: latestCapabilities?.connectedCount ?? 0,
    liveCapabilitiesTotal: latestCapabilities?.totalCount ?? 0,
    liveInferenceReady,
    liveScannersReady,
    criteria,
    summary,
  };
}
