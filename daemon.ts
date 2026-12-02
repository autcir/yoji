/**
 * AutCir Engineering Governor — Standalone Headless Autonomous Daemon
 *
 * Runs continuously in the background even when the Electron desktop UI is closed.
 * Shares the atomic persisted state (`data/autcir-state.json`), enforces non-bypassable
 * Policy Engine gates, performs startup crash-recovery reconciliation, and executes
 * permanent repository mandates on schedule.
 *
 * Usage:
 *   npm run daemon
 *   AUTCIR_DAEMON_TICK_SECONDS=60 tsx daemon.ts
 */

import { AutonomousGovernorDaemon } from './src/server/autonomous/daemon';
import { CommandCenterStore } from './src/server/store';

async function main(): Promise<void> {
  const store = new CommandCenterStore();
  const state = store.getState();

  const envTick = Number(process.env.AUTCIR_DAEMON_TICK_SECONDS);
  if (Number.isFinite(envTick) && envTick >= 15) {
    state.daemonState.tickIntervalSeconds = Math.floor(envTick);
  }
  state.daemonState.enabled = true;
  store.save();

  const daemon = new AutonomousGovernorDaemon(store, 'headless_daemon');
  daemon.start();

  console.log(
    `[AutCir Autonomous Governor Daemon] Started headless worker (pid=${process.pid}, tick=${state.daemonState.tickIntervalSeconds}s, activeMandates=${state.autonomousMandates.filter((m) => m.status === 'active').length})`,
  );

  // Run an immediate startup cycle so mandates are evaluated without waiting a full interval
  const initial = await daemon.tickOnce('headless-daemon@autcir.internal', false);
  console.log(
    `[AutCir Autonomous Governor Daemon] Startup tick complete: mandates=${initial.mandatesEvaluated}, signals=${initial.newSignalsDetected}, workflows=${initial.workflowsLaunched}, resumed=${initial.workflowsResumed}`,
  );

  const shutdown = (signal: string): void => {
    console.log(`[AutCir Autonomous Governor Daemon] Received ${signal}, stopping cleanly...`);
    daemon.stop();
    store.save();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main();
