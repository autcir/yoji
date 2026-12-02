import type { AutonomousMandate, ClosedLoopWorkflow, PortfolioSignal } from '../../shared/commandCenter';
import { createTelemetrySpan } from '../governor/policyEngine';
import type { CommandCenterStore } from '../store';
import {
  advanceClosedLoopExecution,
  launchClosedLoopForSignal,
  reconcileInterruptedWorkflows,
} from './closedLoop';
import { scanRepositoryForMandate } from './portfolioMonitor';

function nowIso(): string {
  return new Date().toISOString();
}

export interface DaemonTickSummary {
  tickAt: string;
  mandatesEvaluated: number;
  newSignalsDetected: number;
  workflowsLaunched: number;
  workflowsResumed: number;
  errors: string[];
}

/**
 * Executes a single autonomous Governor cycle for one specific mandate:
 * 1. Scans the repository for real signals (GitHub CI/issues, SBOM, OSV/Trivy, AST drift, quality)
 * 2. Launches idempotent Closed-Loop Workflows for open high/medium/critical signals (bounded per cycle)
 * 3. Resumes any crash-recovered workflows ready past their retry backoff
 */
export async function runMandateCycle(
  store: CommandCenterStore,
  mandate: AutonomousMandate,
  actorEmail = 'daemon@autcir.internal',
): Promise<{
  newSignals: PortfolioSignal[];
  workflows: ClosedLoopWorkflow[];
  resumedCount: number;
  summary: string;
}> {
  const started = Date.now();
  const state = store.getState();

  const scan = await scanRepositoryForMandate(store, mandate);
  const workflows: ClosedLoopWorkflow[] = [];

  // Resume any recovered workflows whose backoff window elapsed
  let resumedCount = 0;
  const nowMs = Date.now();
  for (const wf of state.closedLoopWorkflows) {
    if (
      wf.mandateId === mandate.id &&
      wf.currentStage === 'plan_generated' &&
      wf.recoveryAttempts > 0 &&
      (!wf.nextRetryAt || Date.parse(wf.nextRetryAt) <= nowMs)
    ) {
      await advanceClosedLoopExecution(store, wf, mandate, actorEmail);
      resumedCount += 1;
    }
  }

  // Pick up to 2 highest-severity open signals for this mandate per cycle
  const sevRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
  const openSignals = state.portfolioSignals
    .filter((s) => s.repositoryId === mandate.repositoryId && s.status === 'open')
    .sort((a, b) => (sevRank[b.severity] ?? 0) - (sevRank[a.severity] ?? 0))
    .slice(0, 2);

  for (const sig of openSignals) {
    if (mandate.status !== 'active') break;
    const { workflow, deduplicated } = await launchClosedLoopForSignal({
      store,
      mandate,
      signal: sig,
      actorEmail,
    });
    if (!deduplicated) workflows.push(workflow);
  }

  const ts = nowIso();
  mandate.cyclesCompleted += 1;
  mandate.signalsDetectedTotal += scan.newSignals.length;
  mandate.lastCycleAt = ts;
  mandate.nextCycleAt = new Date(Date.now() + mandate.intervalSeconds * 1000).toISOString();
  mandate.lastCycleSummary = `${scan.summary} Launched ${workflows.length} closed-loop workflow(s), resumed ${resumedCount}.`;
  mandate.updatedAt = ts;

  const span = createTelemetrySpan({
    name: `autonomous.mandate_cycle:${mandate.repositoryFullName}`,
    component: 'autonomous_daemon',
    status: mandate.status === 'halted_budget' ? 'blocked' : 'ok',
    startedAtMs: started,
    attributes: {
      mandateId: mandate.id,
      newSignals: scan.newSignals.length,
      workflowsLaunched: workflows.length,
      resumedCount,
    },
  });
  state.telemetrySpans.unshift(span);
  if (state.telemetrySpans.length > 400) state.telemetrySpans.length = 400;

  store.save();
  return {
    newSignals: scan.newSignals,
    workflows,
    resumedCount,
    summary: mandate.lastCycleSummary,
  };
}

/**
 * Continuous Autonomous Governor Worker.
 * Runs either embedded inside the BFF Express server OR as an independent headless daemon (`daemon.ts`)
 * so AutCir repositories remain continuously monitored and governed even when the Electron UI is closed.
 */
export class AutonomousGovernorDaemon {
  private timer: NodeJS.Timeout | null = null;
  private runningTick = false;

  constructor(
    private readonly store: CommandCenterStore,
    private readonly mode: 'embedded_bff' | 'headless_daemon',
  ) {}

  start(): void {
    const state = this.store.getState();
    state.daemonState.mode = this.mode;
    state.daemonState.workerPid = process.pid;
    state.daemonState.startedAt = nowIso();

    // Always run startup crash-recovery reconciliation before scheduling new ticks
    reconcileInterruptedWorkflows(this.store, process.pid);

    const intervalMs = Math.max(15_000, (state.daemonState.tickIntervalSeconds || 60) * 1000);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.store.getState().daemonState.enabled) {
        void this.tickOnce('daemon@autcir.internal');
      }
    }, intervalMs);
    this.timer.unref();
    this.store.save();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tickOnce(actorEmail = 'daemon@autcir.internal', forceDue = false): Promise<DaemonTickSummary> {
    const ts = nowIso();
    if (this.runningTick) {
      return {
        tickAt: ts,
        mandatesEvaluated: 0,
        newSignalsDetected: 0,
        workflowsLaunched: 0,
        workflowsResumed: 0,
        errors: ['Previous autonomous daemon tick is still in progress'],
      };
    }

    this.runningTick = true;
    const errors: string[] = [];
    let mandatesEvaluated = 0;
    let newSignalsDetected = 0;
    let workflowsLaunched = 0;
    let workflowsResumed = 0;

    try {
      const state = this.store.getState();
      state.daemonState.workerPid = process.pid;
      state.daemonState.lastTickAt = ts;
      state.daemonState.ticksCompleted += 1;

      const nowMs = Date.now();
      const dueMandates = state.autonomousMandates.filter((m) => {
        if (m.status !== 'active') return false;
        if (forceDue || !m.nextCycleAt) return true;
        return Date.parse(m.nextCycleAt) <= nowMs;
      });

      for (const mandate of dueMandates) {
        try {
          const res = await runMandateCycle(this.store, mandate, actorEmail);
          mandatesEvaluated += 1;
          newSignalsDetected += res.newSignals.length;
          workflowsLaunched += res.workflows.length;
          workflowsResumed += res.resumedCount;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Mandate cycle error';
          mandate.lastError = msg;
          errors.push(`${mandate.repositoryFullName}: ${msg}`);
          state.daemonState.failedCyclesTotal += 1;
        }
      }

      if (errors.length === 0) {
        state.daemonState.consecutiveErrors = 0;
      } else {
        state.daemonState.consecutiveErrors += 1;
      }
      this.store.save();
    } finally {
      this.runningTick = false;
    }

    return {
      tickAt: ts,
      mandatesEvaluated,
      newSignalsDetected,
      workflowsLaunched,
      workflowsResumed,
      errors,
    };
  }
}
