import { randomUUID } from 'node:crypto';
import type {
  ExecutionWorkspace,
  OrchestrationPlan,
  ProjectIntelligenceIndex,
  ReviewFinding,
  ReviewReport,
} from '../../shared/commandCenter';
import { inspectWorkspaceDiff } from './workspace';

/**
 * Runs structured automated verification across all step workspaces & evidence:
 * - Collects real git diffs & changed files
 * - Detects multi-agent overlapping file conflicts
 * - Scans diffs for secret leaks, unsafe patterns, and missing test updates
 * - Always enforces `selfApprovalBlocked: true` so agents can never self-approve
 */
export function runAutomatedPlanReview(params: {
  plan: OrchestrationPlan;
  workspaces: ExecutionWorkspace[];
  indexes: ProjectIntelligenceIndex[];
}): ReviewReport {
  const { plan, workspaces, indexes } = params;
  const ts = new Date().toISOString();
  const planWorkspaces = workspaces.filter((w) => w.planId === plan.id);

  const fileTouchers = new Map<string, string[]>();
  const checkedFilesSet = new Set<string>();
  const findings: ReviewFinding[] = [];

  for (const ws of planWorkspaces) {
    const inspected = inspectWorkspaceDiff(ws);
    ws.changedFiles = inspected.changedFiles;
    if (inspected.diff) {
      ws.diffPreview = inspected.diff;
    }
    ws.status = inspected.status;
    ws.updatedAt = ts;

    for (const file of inspected.changedFiles) {
      checkedFilesSet.add(file);
      const list = fileTouchers.get(file) ?? [];
      list.push(`${ws.stepId} (${ws.branchName})`);
      fileTouchers.set(file, list);
    }

    // Check unified diff for security regressions
    if (inspected.diff) {
      const addedLines = inspected.diff
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'));
      for (const line of addedLines) {
        if (/(ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/.test(line)) {
          findings.push({
            id: `rf-${randomUUID().slice(0, 6)}`,
            severity: 'error',
            category: 'security',
            summary: `Potential secret/token added in workspace ${ws.branchName} (redacted).`,
          });
        }
        if (/\beval\s*\(|dangerouslySetInnerHTML/.test(line)) {
          findings.push({
            id: `rf-${randomUUID().slice(0, 6)}`,
            severity: 'error',
            category: 'security',
            summary: `Unsafe execution/XSS pattern detected in diff for ${ws.branchName}.`,
          });
        }
      }
    }
  }

  // Detect file edit conflicts between parallel step workspaces
  const conflicts: string[] = [];
  for (const [file, touchers] of fileTouchers.entries()) {
    if (touchers.length > 1) {
      const msg = `Concurrent edit conflict on "${file}" touched by: ${touchers.join(' & ')}`;
      conflicts.push(msg);
      findings.push({
        id: `rf-${randomUUID().slice(0, 6)}`,
        severity: 'error',
        category: 'conflict',
        filePath: file,
        summary: msg,
      });
    }
  }

  const checkedFiles = Array.from(checkedFilesSet);

  // Check if source files changed without accompanying test file changes
  const changedSourceFiles = checkedFiles.filter(
    (f) => /\.(ts|tsx|js|jsx|py|rs)$/.test(f) && !f.includes('.test.') && !f.includes('.spec.'),
  );
  const changedTestFiles = checkedFiles.filter((f) => f.includes('.test.') || f.includes('.spec.'));
  if (changedSourceFiles.length > 0 && changedTestFiles.length === 0) {
    findings.push({
      id: `rf-${randomUUID().slice(0, 6)}`,
      severity: 'warning',
      category: 'testing',
      summary: `${changedSourceFiles.length} source file(s) modified with no test file changes detected.`,
    });
  }

  // Verify evidence presence
  const totalEvidence = plan.evidence.length + plan.steps.reduce((sum, s) => sum + s.evidence.length, 0);
  if (totalEvidence === 0) {
    findings.push({
      id: `rf-${randomUUID().slice(0, 6)}`,
      severity: 'warning',
      category: 'testing',
      summary: 'No verifiable execution evidence attached yet (attach test run, CI workflow, commit, or PR before final delivery).',
    });
  } else {
    findings.push({
      id: `rf-${randomUUID().slice(0, 6)}`,
      severity: 'info',
      category: 'testing',
      summary: `${totalEvidence} verifiable evidence reference(s) recorded across plan and steps.`,
    });
  }

  // Architecture index cross-check
  if (indexes.length > 0) {
    const highSec = indexes.flatMap((i) => i.securityFindings).filter((f) => f.severity === 'high');
    if (highSec.length > 0) {
      findings.push({
        id: `rf-${randomUUID().slice(0, 6)}`,
        severity: 'warning',
        category: 'architecture',
        summary: `Project Intelligence reports ${highSec.length} high-severity static security finding(s) in indexed repo.`,
      });
    }
  }

  const hasBlockingErrors = findings.some((f) => f.severity === 'error');
  const reviewerVerticalIds = ['v09-code-review', 'v04-security', 'v07-qa'];

  return {
    id: `rev-${randomUUID().slice(0, 8)}`,
    planId: plan.id,
    projectId: plan.projectId,
    reviewerVerticalIds,
    checkedFiles,
    conflicts,
    findings,
    status: hasBlockingErrors ? 'changes_requested' : 'verified_ready_for_human',
    selfApprovalBlocked: true,
    createdAt: ts,
  };
}
